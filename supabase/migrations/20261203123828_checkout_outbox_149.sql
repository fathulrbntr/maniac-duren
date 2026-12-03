-- Durable client checkout outbox, compact acknowledgements and one device per outlet.
-- Apply after 148. Does not create sales, claim terminals or reset operational data.
begin;
set local lock_timeout = '10s';
select pg_catalog.pg_advisory_xact_lock(71031,1102);

do $$begin
 if to_regprocedure('md_supply.require_operation_epoch(jsonb)') is null or
    not exists(select from public.md_pos_schema_versions where version=148) then
  raise exception 'Pasang patch 142 sampai 148 sebelum checkout 149';
 end if;
end $$;

create table if not exists md_supply.checkout_terminals (
 store_id uuid primary key references public.md_pos_stores,
 terminal_id uuid not null,
 data_epoch uuid,
 claimed_by uuid not null references auth.users,
 claimed_at timestamptz not null default clock_timestamp()
);
create table if not exists md_supply.checkout_terminal_events (
 id uuid primary key,
 store_id uuid not null references public.md_pos_stores,
 actor uuid not null references auth.users,
 action text not null check(action in ('checkout_terminal_claim','checkout_terminal_release')),
 request jsonb not null,
 created_at timestamptz not null default clock_timestamp()
);
create table if not exists md_supply.checkout_operations (
 id uuid primary key,
 store_id uuid not null references public.md_pos_stores,
 actor uuid not null references auth.users,
 action text not null check(action in ('order_create','order_pay')),
 order_id uuid not null,
 request jsonb not null,
 committed_at timestamptz not null default clock_timestamp()
);
alter table md_supply.checkout_terminals enable row level security;
alter table md_supply.checkout_terminal_events enable row level security;
alter table md_supply.checkout_operations enable row level security;
revoke all on md_supply.checkout_terminals,md_supply.checkout_terminal_events,
 md_supply.checkout_operations from public,anon,authenticated;

-- Terminal IDs identify a browser installation; account/store authorization still
-- comes from the existing active employee and permission checks on every request.
create or replace function md_supply.checkout_terminal(branch uuid) returns jsonb
language sql stable set search_path='' as $$
 select jsonb_build_object('storeId',t.store_id,'terminalId',t.terminal_id,'claimedAt',t.claimed_at)
 from md_supply.checkout_terminals t,md_supply.operation_epoch e
 where t.store_id=branch and e.singleton and t.data_epoch is not distinct from e.epoch
$$;

create or replace function md_supply.require_checkout_terminal(action text,payload jsonb)
returns void language plpgsql set search_path='' as $$
declare branch uuid; terminal jsonb; context text;
begin
 if action not in ('sale','order_create','order_pay') then return;end if;
 branch:=nullif(payload->>'storeId','')::uuid;
 if action='order_pay' then
  select store_id into branch from public.md_pos_order_runs where id=(payload->>'orderId')::uuid;
 end if;
 perform public.pos_require('sell',branch);
 perform pg_catalog.pg_advisory_xact_lock(71031,1102);
 -- Lost pre-upgrade replies remain recoverable. The retained engine must still
 -- verify the exact original payload; an ID alone never establishes success.
 if exists(select from public.md_pos_events e where e.id=($2->>'id')::uuid
  and e.actor=auth.uid() and e.action=require_checkout_terminal.action) then return;end if;
 terminal:=md_supply.checkout_terminal(branch);
 if terminal is not null and terminal->>'terminalId' is distinct from payload->>'checkoutTerminalId' then
  raise exception using errcode='P0149',message='Kasir cabang ini memakai perangkat kasir utama. Gunakan perangkat tersebut atau lepaskan setelah semua transaksi tersinkron.';
 end if;
 context:=case when terminal is not null then branch::text||':'||(terminal->>'terminalId')||':'||auth.uid()::text else '' end;
 perform set_config('md_pos.checkout_terminal_context',context,true);
end $$;

-- The row guard also protects old/retained sale paths which do not call the new
-- dispatcher. Wholesale is a separate authorized invoice flow, not POS checkout.
create or replace function md_supply.checkout_sale_guard() returns trigger
language plpgsql security definer set search_path='' as $$
declare value jsonb:=to_jsonb(new); previous jsonb; terminal jsonb; transition boolean;
begin
 if tg_table_name='md_pos_sales' and value->>'wholesale_order_id' is not null then return new;end if;
 if tg_op='UPDATE' then previous:=to_jsonb(old);end if;
 transition:=tg_op='INSERT' or
  (tg_table_name='md_pos_order_runs' and value->>'payment_status'='paid' and previous->>'payment_status' is distinct from 'paid');
 if not transition then return new;end if;
 perform pg_catalog.pg_advisory_xact_lock(71031,1102);
 terminal:=md_supply.checkout_terminal(new.store_id);
 if terminal is not null and current_setting('md_pos.checkout_terminal_context',true)
  is distinct from new.store_id::text||':'||(terminal->>'terminalId')||':'||coalesce(auth.uid()::text,'') then
  raise exception using errcode='P0149',message='Gunakan perangkat kasir utama untuk mencatat penjualan cabang ini.';
 end if;
 return new;
end $$;
drop trigger if exists md_checkout_terminal_order on public.md_pos_order_runs;
create trigger md_checkout_terminal_order before insert or update on public.md_pos_order_runs
 for each row execute function md_supply.checkout_sale_guard();
drop trigger if exists md_checkout_terminal_sale on public.md_pos_sales;
create trigger md_checkout_terminal_sale before insert or update on public.md_pos_sales
 for each row execute function md_supply.checkout_sale_guard();

-- Preserve all authorization, epoch, tracking, discount, payment and shift wrappers.
do $migration$
declare item record; fn regprocedure; previous_name text; arguments text; forward text;
 auth_allowed boolean; service_allowed boolean;
begin
 for item in select * from (values
  ('pos_mutate','text,jsonb'),('pos_mutate_027','text,jsonb'),
  ('pos_cashier_mutate','text,jsonb'),('pos_mutate_service','text,jsonb,uuid')
 ) list(name,types) loop
  fn:=to_regprocedure(format('public.%I(%s)',item.name,item.types));
  if fn is null and item.name='pos_mutate_service' then continue;end if;
  if fn is null then raise exception 'RPC wajib untuk patch 149: %',item.name;end if;
  auth_allowed:=has_function_privilege('authenticated',fn,'EXECUTE');
  service_allowed:=has_function_privilege('service_role',fn,'EXECUTE');
  previous_name:=item.name||'_before_checkout_149';
  if to_regprocedure(format('public.%I(%s)',previous_name,item.types)) is null then
   execute format('alter function public.%I(%s) rename to %I',item.name,item.types,previous_name);
  end if;
  fn:=to_regprocedure(format('public.%I(%s)',previous_name,item.types));
  select pg_get_function_arguments(fn) into arguments;
  select string_agg('$'||i::text,',' order by i) into forward
   from generate_series(1,(select pronargs from pg_proc where oid=fn)) i;
  execute format('revoke all on function public.%I(%s) from public,anon,authenticated,service_role',previous_name,item.types);
  execute format($create$
   create or replace function public.%I(%s) returns jsonb
   language plpgsql security definer set search_path='' as $body$
   begin
    perform md_supply.require_operation_epoch($2);
    perform md_supply.require_checkout_terminal($1,$2);
    return public.%I(%s);
   end $body$
  $create$,item.name,arguments,previous_name,forward);
  execute format('revoke all on function public.%I(%s) from public,anon,authenticated,service_role',item.name,item.types);
  if auth_allowed then execute format('grant execute on function public.%I(%s) to authenticated',item.name,item.types);end if;
  if service_allowed then execute format('grant execute on function public.%I(%s) to service_role',item.name,item.types);end if;
 end loop;
end $migration$;

create or replace function public.pos_checkout_terminal_mutate(action text,payload jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 eid uuid:=(payload->>'id')::uuid; branch uuid:=(payload->>'storeId')::uuid;
 device uuid:=(payload->>'checkoutTerminalId')::uuid; epoch uuid;
 me public.md_pos_employees%rowtype; prior md_supply.checkout_terminal_events%rowtype; terminal jsonb;
begin
 perform md_supply.require_operation_epoch(payload);
 if action not in ('checkout_terminal_claim','checkout_terminal_release') or
  eid is null or branch is null or device is null then raise exception 'Identitas perangkat kasir tidak lengkap';end if;
 perform public.pos_require('sell',branch);
 select * into strict me from public.md_pos_employees where active and user_id=auth.uid();
 perform pg_catalog.pg_advisory_xact_lock(71031,1102);
 select e.epoch into epoch from md_supply.operation_epoch e where singleton;
 select * into prior from md_supply.checkout_terminal_events where id=eid;
 if found then
  if prior.actor<>auth.uid() or prior.action<>action or prior.request is distinct from payload then
   raise exception 'ID operasi perangkat sudah digunakan untuk data lain';end if;
 else
  terminal:=md_supply.checkout_terminal(branch);
  if terminal is not null and terminal->>'terminalId'<>device::text then
   raise exception using errcode='P0149',message='Cabang ini sudah memiliki perangkat kasir utama. Selesaikan sinkronisasi dan lepaskan dari perangkat tersebut dahulu.';
  end if;
  if action='checkout_terminal_claim' then
   perform public.pos_shift_current(branch);
   insert into md_supply.checkout_terminals(store_id,terminal_id,data_epoch,claimed_by)
   values(branch,device,epoch,auth.uid())
   on conflict(store_id) do update set terminal_id=excluded.terminal_id,data_epoch=excluded.data_epoch,
    claimed_by=excluded.claimed_by,claimed_at=clock_timestamp()
   where checkout_terminals.data_epoch is distinct from excluded.data_epoch;
  else
   -- The browser holds its shared queue lock and verifies that every saved sale
   -- is acknowledged before offering release. There is deliberately no takeover.
   delete from md_supply.checkout_terminals t where t.store_id=branch and t.terminal_id=device
    and t.data_epoch is not distinct from epoch;
  end if;
  insert into md_supply.checkout_terminal_events(id,store_id,actor,action,request)
   values(eid,branch,auth.uid(),action,payload);
 end if;
 return jsonb_build_object('checkoutTerminalDelta',true,'checkoutVersion',149,
  'operationId',eid,'action',action,'storeId',branch,'terminal',md_supply.checkout_terminal(branch),
  'dataEpoch',epoch,'me',jsonb_build_object('id',me.id,'userId',me.user_id));
end $$;

create or replace function public.pos_checkout_commit(action text,payload jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare eid uuid:=(payload->>'id')::uuid; branch uuid:=(payload->>'storeId')::uuid;
 target uuid; epoch uuid; me public.md_pos_employees%rowtype;
 prior md_supply.checkout_operations%rowtype; terminal jsonb; receipt jsonb;
 item record; recipe public.md_pos_recipes%rowtype; expected_recipe jsonb;
begin
 perform md_supply.require_operation_epoch(payload);
 if action not in ('order_create','order_pay') or eid is null or branch is null then
  raise exception 'Operasi pembayaran lokal tidak valid';end if;
 perform public.pos_require('sell',branch);
 select * into strict me from public.md_pos_employees where active and user_id=auth.uid();
 perform pg_catalog.pg_advisory_xact_lock(71031,1102);
 target:=case when action='order_create' then eid else (payload->>'orderId')::uuid end;
 select * into prior from md_supply.checkout_operations where id=eid;
 if found then
  if prior.actor<>auth.uid() or prior.action<>action or prior.request is distinct from payload then
   raise exception 'ID transaksi sudah digunakan untuk data berbeda';end if;
  target:=prior.order_id;
 else
  terminal:=md_supply.checkout_terminal(branch);
  if terminal is null or terminal->>'terminalId' is distinct from payload->>'checkoutTerminalId' then
   raise exception using errcode='P0149',message='Perangkat kasir utama belum siap. Sambungkan internet untuk menyiapkannya sebelum pembayaran.';
  end if;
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
 end if;
 select to_jsonb(o)-'cost'-'consumption'||jsonb_build_object(
  'cashierId',o.cashier_id,'cashierName',o.cashier_name,'cashierShiftId',o.cashier_shift_id)
  into receipt from public.md_pos_order_runs o where o.id=target and o.store_id=branch;
 if receipt is null then raise exception 'Transaksi tersimpan tidak ditemukan. Periksa rekonsiliasi.';end if;
 select e.epoch into epoch from md_supply.operation_epoch e where singleton;
 return jsonb_build_object('checkoutDelta',true,'checkoutVersion',149,'operationId',eid,'action',action,
  'actorId',auth.uid(),'me',jsonb_build_object('id',me.id,'userId',me.user_id),
  'dataEpoch',epoch,'order',receipt);
end $$;

do $$begin
 if to_regprocedure('public.pos_read_before_checkout_149()') is null then
  alter function public.pos_read() rename to pos_read_before_checkout_149;
 end if;
end $$;
create or replace function public.pos_read() returns jsonb
language plpgsql security definer set search_path='' as $$
declare result jsonb;
begin
 result:=public.pos_read_before_checkout_149();
 return result||jsonb_build_object('checkoutVersion',149,'checkoutTerminals',coalesce((
  select jsonb_agg(md_supply.checkout_terminal(s.id))
  from public.md_pos_stores s where public.pos_allowed('sell',s.id)
   and md_supply.checkout_terminal(s.id) is not null
 ),'[]'::jsonb));
end $$;

revoke all on function md_supply.checkout_terminal(uuid),md_supply.require_checkout_terminal(text,jsonb),
 md_supply.checkout_sale_guard(),public.pos_read_before_checkout_149()
 from public,anon,authenticated,service_role;
revoke all on function public.pos_checkout_terminal_mutate(text,jsonb),public.pos_checkout_commit(text,jsonb),
 public.pos_read() from public,anon,authenticated,service_role;
grant execute on function public.pos_checkout_terminal_mutate(text,jsonb),public.pos_checkout_commit(text,jsonb),
 public.pos_read() to authenticated;
insert into public.md_pos_schema_versions(version) values(149) on conflict do nothing;
notify pgrst,'reload schema';
commit;
