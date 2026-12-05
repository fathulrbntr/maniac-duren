-- 160. Multiple online cashier devices; payment success requires a server commit.
-- Device secrets travel only in the request envelope and never enter sale/event payloads.
begin;
set local lock_timeout='10s';
select pg_catalog.pg_advisory_xact_lock(71031,1102);
do $$begin
 if not exists(select from public.md_pos_schema_versions where version=159) then
  raise exception 'Pasang patch 159 sebelum kasir online 160';
 end if;
end $$;

create table if not exists md_supply.checkout_devices (
 store_id uuid not null references public.md_pos_stores,
 terminal_id uuid not null,
 secret_hash bytea not null,
 data_epoch uuid,
 active boolean not null default true,
 claimed_by uuid not null references auth.users,
 claimed_at timestamptz not null default clock_timestamp(),
 primary key(store_id,terminal_id)
);
alter table md_supply.checkout_devices enable row level security;
revoke all on md_supply.checkout_devices from public,anon,authenticated,service_role;

-- A confirmed rejection is a terminal outcome for this operation ID. A delayed
-- duplicate cannot become a sale after stock is replenished or another tab retries.
create table if not exists md_supply.checkout_declines (
 id uuid primary key, actor uuid not null references auth.users,
 action text not null check(action in ('order_create','order_pay')),
 request jsonb not null, reason text not null,
 created_at timestamptz not null default clock_timestamp()
);
alter table md_supply.checkout_declines enable row level security;
revoke all on md_supply.checkout_declines from public,anon,authenticated,service_role;

create or replace function md_supply.checkout_device(branch uuid,device uuid) returns jsonb
language sql stable set search_path='' as $$
 select jsonb_build_object('storeId',d.store_id,'terminalId',d.terminal_id,'claimedAt',d.claimed_at)
 from md_supply.checkout_devices d,md_supply.operation_epoch e
 where d.store_id=branch and d.terminal_id=device and d.active and e.singleton
  and d.data_epoch is not distinct from e.epoch
$$;
create or replace function md_supply.require_checkout_device(branch uuid,device uuid,proof text)
returns void language plpgsql set search_path='' as $$
begin
 if device is null or proof is null or proof !~ '^[0-9a-f]{64}$' or not exists(
  select from md_supply.checkout_devices d,md_supply.operation_epoch e
  where d.store_id=branch and d.terminal_id=device and d.active and e.singleton
   and d.data_epoch is not distinct from e.epoch
   and d.secret_hash=pg_catalog.sha256(pg_catalog.convert_to(proof,'UTF8'))
 ) then
  raise exception using errcode='P0160',message='Bukti perangkat kasir tidak sesuai. Aktifkan perangkat ini saat terhubung sebelum melanjutkan.';
 end if;
end $$;

create or replace function md_supply.require_checkout_terminal(action text,payload jsonb)
returns void language plpgsql set search_path='' as $$
declare branch uuid; context text; device uuid;
begin
 if payload ? 'cashDown500' then
  if action not in ('order_create','order_pay') then raise exception 'Pembulatan tunai hanya tersedia pada pembayaran POS terbaru';end if;
  perform md_supply.cash_rounding_total(0,payload);
 end if;
 if action not in ('sale','order_create','order_pay') then return;end if;
 branch:=nullif(payload->>'storeId','')::uuid;
 if action='order_pay' then select store_id into branch from public.md_pos_order_runs where id=(payload->>'orderId')::uuid;end if;
 perform public.pos_require('sell',branch);
 perform pg_catalog.pg_advisory_xact_lock(71031,1102);
 -- Rejected operation IDs remain closed on every retained public mutation path,
 -- even if stock is replenished or a different entry point presents valid proof.
 if exists(select from md_supply.checkout_declines d where d.id=($2->>'id')::uuid) then
  raise exception using errcode='P0160',message='Permintaan pembayaran ini sudah ditolak server. Periksa keranjang sebelum membuat transaksi baru.';
 end if;
 -- The existing engine verifies the full immutable payload and actor on replay.
 if exists(select from public.md_pos_events e where e.id=($2->>'id')::uuid
  and e.actor=auth.uid() and e.action=$1) then return;end if;
 context:=branch::text||':'||auth.uid()::text||':'||(payload->>'id');
 if current_setting('md_pos.checkout_online_context',true)=context then return;end if;
 -- Retained direct-sale entry points remain online and use the same possession check.
 device:=nullif(payload->>'checkoutDeviceId','')::uuid;
 perform md_supply.require_checkout_device(branch,device,payload->>'checkoutDeviceProof');
 if payload->>'checkoutTerminalId' is distinct from device::text then
  raise exception using errcode='P0160',message='Identitas perangkat pembayaran tidak sesuai.';
 end if;
 perform set_config('md_pos.checkout_online_context',context,true);
end $$;

create or replace function md_supply.checkout_sale_guard() returns trigger
language plpgsql security definer set search_path='' as $$
declare value jsonb:=to_jsonb(new); previous jsonb; transition boolean; context text;
begin
 if tg_table_name='md_pos_sales' and value->>'wholesale_order_id' is not null then return new;end if;
 if tg_op='UPDATE' then previous:=to_jsonb(old);end if;
 transition:=tg_op='INSERT' or (tg_table_name='md_pos_order_runs' and value->>'payment_status'='paid' and previous->>'payment_status' is distinct from 'paid');
 if not transition then return new;end if;
 perform pg_catalog.pg_advisory_xact_lock(71031,1102);
 context:=current_setting('md_pos.checkout_online_context',true);
 if context is null or left(context,length(new.store_id::text||':'||coalesce(auth.uid()::text,'')||':'))
  is distinct from new.store_id::text||':'||coalesce(auth.uid()::text,'')||':' then
  raise exception using errcode='P0160',message='Gunakan kasir online yang terdaftar untuk mencatat pembayaran.';
 end if;
 return new;
end $$;

-- Strip transport-only proof before retained business engines log their payload.
do $sanitize$
declare item record; definition text; original text:='perform md_supply.require_checkout_terminal($1,$2);';
 replacement text:=$replacement$perform md_supply.require_checkout_terminal($1,$2);
    payload:=payload-'checkoutDeviceId'-'checkoutDeviceProof'; /* MD_CHECKOUT_PROOF_160 */$replacement$;
begin
 for item in select p.oid from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname='public' and p.prokind='f' and p.proname like 'pos_%' loop
  definition:=pg_get_functiondef(item.oid);
  if position(original in definition)>0 and position('MD_CHECKOUT_PROOF_160' in definition)=0 then
   execute replace(definition,original,replacement);
  end if;
 end loop;
end $sanitize$;

create or replace function public.pos_checkout_terminal_mutate(action text,payload jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 eid uuid:=(payload->>'id')::uuid; branch uuid:=(payload->>'storeId')::uuid;
 device uuid:=(payload->>'checkoutTerminalId')::uuid; epoch uuid;
 proof text:=payload->>'checkoutDeviceProof'; fingerprint bytea;
 request jsonb; existing md_supply.checkout_devices%rowtype;
 me public.md_pos_employees%rowtype; prior md_supply.checkout_terminal_events%rowtype;
begin
 perform md_supply.require_operation_epoch(payload);
 if action not in ('checkout_terminal_claim','checkout_terminal_release') or eid is null or branch is null or device is null
  or proof is null or proof !~ '^[0-9a-f]{64}$' or payload->>'checkoutDeviceId' is distinct from device::text then
  raise exception using errcode='P0160',message='Perbarui POS dan sambungkan internet untuk mengatur perangkat kasir.';
 end if;
 perform public.pos_require('sell',branch);
 select * into strict me from public.md_pos_employees where active and user_id=auth.uid();
 perform pg_catalog.pg_advisory_xact_lock(71031,1102);
 select e.epoch into epoch from md_supply.operation_epoch e where singleton;
 fingerprint:=pg_catalog.sha256(pg_catalog.convert_to(proof,'UTF8'));
 request:=(payload-'checkoutDeviceProof')||jsonb_build_object('checkoutProofHash',encode(fingerprint,'hex'));
 select * into prior from md_supply.checkout_terminal_events where id=eid;
 if found then
  if prior.actor<>auth.uid() or prior.action<>action or prior.request is distinct from request then
   raise exception 'ID operasi perangkat sudah digunakan untuk data lain';end if;
 else
  select * into existing from md_supply.checkout_devices where store_id=branch and terminal_id=device;
  -- Retain inactive rows as tombstones so release cannot let a different secret take over an ID.
  if found and existing.secret_hash is distinct from fingerprint then
   raise exception using errcode='P0160',message='Bukti perangkat kasir tidak sesuai.';
  end if;
  if action='checkout_terminal_claim' then
   perform public.pos_shift_current(branch);
   insert into md_supply.checkout_devices(store_id,terminal_id,secret_hash,data_epoch,claimed_by)
    values(branch,device,fingerprint,epoch,auth.uid())
   on conflict(store_id,terminal_id) do update set active=true,data_epoch=excluded.data_epoch,
    claimed_by=excluded.claimed_by,claimed_at=clock_timestamp();
  else
   if existing.terminal_id is null then raise exception using errcode='P0160',message='Perangkat belum terdaftar.';end if;
   update md_supply.checkout_devices set active=false where store_id=branch and terminal_id=device;
  end if;
  insert into md_supply.checkout_terminal_events(id,store_id,actor,action,request)
   values(eid,branch,auth.uid(),action,request);
 end if;
 return jsonb_build_object('checkoutTerminalDelta',true,'checkoutVersion',160,
  'operationId',eid,'action',action,'storeId',branch,'terminal',md_supply.checkout_device(branch,device),
  'dataEpoch',epoch,'me',jsonb_build_object('id',me.id,'userId',me.user_id));
end $$;

create or replace function public.pos_checkout_commit(action text,payload jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare eid uuid:=(payload->>'id')::uuid; branch uuid:=(payload->>'storeId')::uuid;
 target uuid; epoch uuid; me public.md_pos_employees%rowtype;
 prior md_supply.checkout_operations%rowtype; receipt jsonb; device uuid;
 declined md_supply.checkout_declines%rowtype; rejection text;
 clean jsonb:=payload-'checkoutDeviceId'-'checkoutDeviceProof';
 item record; recipe public.md_pos_recipes%rowtype; expected_recipe jsonb;
begin
 perform md_supply.require_operation_epoch(clean);
 if action not in ('order_create','order_pay') or eid is null or branch is null then
  raise exception 'Operasi pembayaran lokal tidak valid';end if;
 perform public.pos_require('sell',branch);
 select * into strict me from public.md_pos_employees where active and user_id=auth.uid();
 perform pg_catalog.pg_advisory_xact_lock(71031,1102);
 target:=case when action='order_create' then eid else (payload->>'orderId')::uuid end;
 select * into declined from md_supply.checkout_declines where id=eid;
 if found then
  if declined.actor<>auth.uid() or declined.action<>action or declined.request is distinct from clean then
   raise exception 'ID transaksi sudah digunakan untuk data berbeda';end if;
  return jsonb_build_object('checkoutRejected',true,'checkoutVersion',160,'operationId',eid,'action',action,
   'dataEpoch',clean->'dataEpoch','me',jsonb_build_object('id',me.id,'userId',me.user_id),'reason',declined.reason);
 end if;
 select * into prior from md_supply.checkout_operations where id=eid;
 if found then
  if prior.actor<>auth.uid() or prior.action<>action or prior.request is distinct from clean then
   raise exception 'ID transaksi sudah digunakan untuk data berbeda';end if;
  target:=prior.order_id;
 else
  device:=nullif(payload->>'checkoutDeviceId','')::uuid;
  perform md_supply.require_checkout_device(branch,device,payload->>'checkoutDeviceProof');
  if clean->'checkoutOnline'='true'::jsonb then
   if clean->>'checkoutTerminalId' is distinct from device::text then
    raise exception using errcode='P0160',message='Identitas perangkat pembayaran tidak sesuai.';
   end if;
  elsif clean ? 'checkoutOnline' or not exists(
   select from md_supply.checkout_terminals t,md_supply.operation_epoch e
   where t.store_id=branch and t.terminal_id::text=clean->>'checkoutTerminalId'
    and e.singleton and t.data_epoch is not distinct from e.epoch
  ) then
   raise exception using errcode='P0160',message='Pembayaran baru harus memakai kasir online terbaru. Catatan lama tetap disimpan untuk pemeriksaan.';
  end if;
  -- A registered online device can recover its original pre-160 queue. The old
  -- payload and shift remain exact; they are never rewritten into a new sale.
  perform set_config('md_pos.checkout_online_context',branch::text||':'||auth.uid()::text||':'||eid::text,true);
  payload:=clean;
  begin
  -- An already-committed request may arrive here after a lost legacy response.
  -- Its engine replay occurs before current shift/price validation.
  if not exists(select from public.md_pos_events where id=eid) then
   if nullif(payload->>'checkoutShiftId','') is not null and
    (payload->>'checkoutShiftId')::uuid is distinct from public.pos_shift_current(branch) then
    raise exception 'Shift transaksi berbeda. Periksa pembayaran tersimpan sebelum membukukan ke shift lain.';
   end if;
   if payload->>'payment'<>'Tunai' and payload->'paymentConfirmed' is distinct from 'true'::jsonb then
    raise exception 'Konfirmasi pembayaran non-tunai yang sudah berhasil sebelum menyimpan.';
   end if;
   if action='order_create' then
    for item in select p.id from jsonb_array_elements($2->'lines') line
     join public.md_pos_products p on p.id=(line->>'productId')::uuid where p.item_type='recipe'
    loop
     select * into recipe from public.md_pos_recipes where output_id=item.id;
     expected_recipe:=payload->'checkoutRecipeVersions'->item.id::text;
     if not found or recipe.id::text is distinct from expected_recipe->>'recipeId' or
      recipe.version is distinct from (expected_recipe->>'version')::integer then
      raise exception 'Resep berubah sejak pembayaran disimpan di kasir. Periksa transaksi sebelum diproses.';
     end if;
    end loop;
   end if;
  end if;
  perform public.pos_mutate_027(action,payload);
  if not exists(select from public.md_pos_order_runs where id=target and store_id=branch) then
   raise exception 'Hasil transaksi belum lengkap';end if;
  insert into md_supply.checkout_operations(id,store_id,actor,action,order_id,request)
   values(eid,branch,auth.uid(),action,target,payload);
  exception when raise_exception or check_violation then
   -- This subtransaction rolled back every stock/order/journal effect. Legacy
   -- paid offline records and pre-existing operation IDs remain reviewable.
   if clean->'checkoutOnline' is distinct from 'true'::jsonb or exists(select from public.md_pos_events where id=eid) then raise;end if;
   rejection:=left(SQLERRM,2000);
   insert into md_supply.checkout_declines(id,actor,action,request,reason)
    values(eid,auth.uid(),action,clean,rejection);
   return jsonb_build_object('checkoutRejected',true,'checkoutVersion',160,'operationId',eid,'action',action,
    'dataEpoch',clean->'dataEpoch','me',jsonb_build_object('id',me.id,'userId',me.user_id),'reason',rejection);
  end;
 end if;
 select to_jsonb(o)-'cost'-'consumption'||jsonb_build_object(
  'cashierId',o.cashier_id,'cashierName',o.cashier_name,'cashierShiftId',o.cashier_shift_id)
  into receipt from public.md_pos_order_runs o where o.id=target and o.store_id=branch;
 if receipt is null then raise exception 'Transaksi tersimpan tidak ditemukan. Periksa rekonsiliasi.';end if;
 select e.epoch into epoch from md_supply.operation_epoch e where singleton;
 return jsonb_build_object('checkoutDelta',true,'checkoutVersion',160,'operationId',eid,'action',action,
  'actorId',auth.uid(),'me',jsonb_build_object('id',me.id,'userId',me.user_id),
  'dataEpoch',epoch,'order',receipt);
end $$;

create or replace function md_supply.checkout_online_state(state jsonb) returns jsonb
language plpgsql stable set search_path='' as $$
begin
 if state='{}'::jsonb then return state;end if;
 return state||jsonb_build_object('checkoutVersion',160,'checkoutOnlineRequired',true,
  'checkoutTerminals',coalesce((select jsonb_agg(md_supply.checkout_device(d.store_id,d.terminal_id) order by d.store_id,d.terminal_id)
   from md_supply.checkout_devices d,md_supply.operation_epoch e where e.singleton
    and d.active and d.data_epoch is not distinct from e.epoch and public.pos_allowed('sell',d.store_id)),'[]'::jsonb));
end $$;

do $read$
declare definition text:=pg_get_functiondef('public.pos_read()'::regprocedure);
 original text:=$original$return md_supply.attendance_only_state(s||jsonb_build_object('supplyEvents',supplier_events));$original$;
 replacement text:=$replacement$-- MD_CHECKOUT_READ_160
 return md_supply.attendance_only_state(md_supply.checkout_online_state(s||jsonb_build_object('supplyEvents',supplier_events)));$replacement$;
begin
 if position('MD_CHECKOUT_READ_160' in definition)>0 then return;end if;
 if cardinality(string_to_array(definition,original))<>2 then raise exception 'Definisi pembacaan berbeda; kasir online 160 dibatalkan';end if;
 execute replace(definition,original,replacement);
end $read$;
revoke all on function md_supply.checkout_device(uuid,uuid),md_supply.require_checkout_device(uuid,uuid,text),
 md_supply.checkout_online_state(jsonb),md_supply.require_checkout_terminal(text,jsonb),md_supply.checkout_sale_guard()
 from public,anon,authenticated,service_role;
revoke all on function public.pos_checkout_terminal_mutate(text,jsonb),public.pos_checkout_commit(text,jsonb)
 from public,anon,authenticated,service_role;
grant execute on function public.pos_checkout_terminal_mutate(text,jsonb),public.pos_checkout_commit(text,jsonb) to authenticated;
insert into public.md_pos_schema_versions(version) values(160) on conflict do nothing;
notify pgrst,'reload schema';
commit;
