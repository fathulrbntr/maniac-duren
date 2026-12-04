-- Owner approval completes a POS void atomically; cashiers can only request it.
-- Apply after 149. Does not void existing orders or reset operational data.
begin;
set local lock_timeout='10s';
select pg_catalog.pg_advisory_xact_lock(71031,1102);

do $$begin
 if not exists(select from public.md_pos_schema_versions where version=149) or
    to_regprocedure('public.pos_cashier_mutate_before_101(text,jsonb)') is null then
  raise exception 'Pasang patch checkout 149 sebelum persetujuan void 150';
 end if;
end $$;

create or replace function md_supply.require_void_owner(action text) returns void
language plpgsql set search_path='' as $$
begin
 if action in ('void','order_void','order_cancel','cashier_approval_decide') and
    not exists(select from public.md_pos_employees where user_id=auth.uid() and active and role='owner') then
  raise exception 'Hanya akun owner dapat menyetujui dan menyelesaikan void. Kasir hanya dapat mengajukan permintaan.';
 end if;
end $$;

-- The refund belongs to the requester's cash drawer. The authenticated actor of
-- both approval and reversal remains the owner; no user/session impersonation.
create or replace function md_supply.void_refund_shift(outlet uuid,void_doc jsonb)
returns uuid language plpgsql set search_path='' as $$
declare a public.md_pos_cashier_approvals%rowtype; target uuid;
begin
 if nullif(void_doc->>'approvalId','') is null then return public.pos_shift_current(outlet);end if;
 perform md_supply.require_void_owner('order_void');
 select * into a from public.md_pos_cashier_approvals where id=(void_doc->>'approvalId')::uuid;
 if not found or a.kind<>'void' or a.status<>'approved' or a.store_id<>outlet or a.expires_at<=now() then
  raise exception 'Persetujuan void tidak sesuai untuk pengembalian pembayaran';
 end if;
 select s.id into target from public.md_pos_cashier_shifts s
 join public.md_pos_employees e on e.id=s.cashier_id and e.active
 where s.store_id=outlet and s.cashier_id=a.requested_by and s.closed_at is null
 and (nullif(a.details->>'refundShiftId','') is null or s.id=(a.details->>'refundShiftId')::uuid)
 for update of s;
 if target is null then
  raise exception 'Shift kasir pengaju sudah ditutup atau tidak tersedia. Kasir harus membuka shift di cabang ini dan mengajukan void ulang.';
 end if;
 if nullif(void_doc->>'refundShiftId','') is not null and (void_doc->>'refundShiftId')::uuid<>target then
  raise exception 'Shift pengembalian pembayaran tidak sesuai permintaan void';
 end if;
 return target;
end $$;

-- Preserve the installed FIFO, net-price, payment, CRM and barcode engine. Only
-- the void executor changes from the requester to the authenticated owner.
do $patch$
declare fn regprocedure:='public.pos_cashier_mutate_before_101(text,jsonb)'::regprocedure;
 definition text:=replace(pg_get_functiondef(fn),E'\r\n',E'\n');
 old_owner text:=$old$elsif action in ('order_void','order_cancel') then
  select * into o$old$;
 new_owner text:=$new$elsif action in ('order_void','order_cancel') then
  perform md_supply.require_void_owner(action);
  select * into o$new$;
 old_binding text:=$old$or a.requested_by<>me.id or a.store_id<>st or a.details->>'orderId'<>o.id::text$old$;
 new_binding text:=$new$or a.store_id<>st or a.details->>'orderId'<>o.id::text$new$;
 old_meta text:=$old$void_meta=jsonb_build_object('eventId',eid,'date',dt,'by',me.id$old$;
 new_meta text:=$new$void_meta=jsonb_build_object('approvalId',a.id,
   'decisionEventId',a.details->'decisionEventId','requestedBy',a.requested_by,'requestedName',a.requested_name,
   'refundShiftId',case when o.payment_status='paid' then md_supply.void_refund_shift(st,jsonb_build_object('approvalId',a.id)) end,
   'eventId',eid,'date',dt,'by',me.id$new$;
begin
 if strpos(definition,new_owner)=0 then
  if strpos(definition,old_owner)=0 or strpos(definition,old_binding)=0 or strpos(definition,old_meta)=0 then
   raise exception 'Versi mesin void belum sesuai untuk patch 150';
  end if;
  execute replace(replace(replace(definition,old_owner,new_owner),old_binding,new_binding),old_meta,new_meta);
 elsif strpos(definition,new_binding)=0 or strpos(definition,new_meta)=0 then
  raise exception 'Pengaman void 150 belum lengkap';
 end if;
end $patch$;

-- Shift records continue to identify the employee whose drawer moves; approval
-- and money/stock events identify the owner who authorized that movement.
do $patch$
declare fn regprocedure; definition text; old_fragment text; new_fragment text;
begin
 fn:='public.pos_shift_guard()'::regprocedure;definition:=replace(pg_get_functiondef(fn),E'\r\n',E'\n');
 old_fragment:=$old$if refund_now and not refund_before and paid_before then perform public.pos_shift_current(new.store_id);end if;$old$;
 new_fragment:=$new$if refund_now and not refund_before and paid_before then perform md_supply.void_refund_shift(new.store_id,n->'void_meta');end if;$new$;
 if strpos(definition,new_fragment)=0 then
  if strpos(definition,old_fragment)=0 then raise exception 'Pengaman shift tidak sesuai untuk patch 150';end if;
  execute replace(definition,old_fragment,new_fragment);
 end if;
 fn:='public.pos_shift_record()'::regprocedure;definition:=replace(pg_get_functiondef(fn),E'\r\n',E'\n');
 old_fragment:=$old$if refund_now and not refund_before and paid_before then
  target:=public.pos_shift_current(new.store_id);
  select * into me from public.md_pos_employees where active and user_id=auth.uid();$old$;
 new_fragment:=$new$if refund_now and not refund_before and paid_before then
  target:=md_supply.void_refund_shift(new.store_id,n->'void_meta');
  select e.* into me from public.md_pos_employees e join public.md_pos_cashier_shifts s on s.cashier_id=e.id where s.id=target and e.active;$new$;
 if strpos(definition,new_fragment)=0 then
  if strpos(definition,old_fragment)=0 then raise exception 'Pencatatan shift tidak sesuai untuk patch 150';end if;
  execute replace(definition,old_fragment,new_fragment);
 end if;
end $patch$;

-- Normal reads intentionally bound approval history. An exact mutation replay
-- must still carry its own acknowledgement after that history is aged/evicted.
create or replace function md_supply.void_decision_read(approval_id uuid,decision_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare s jsonb; a public.md_pos_cashier_approvals%rowtype; order_doc jsonb;
begin
 perform md_supply.require_void_owner('cashier_approval_decide');
 s:=public.pos_read();
 select ap.* into a from public.md_pos_cashier_approvals ap
 join public.md_pos_events ev on ev.id=decision_id and ev.action='cashier_approval_decide'
  and ev.actor=auth.uid() and ev.payload->>'approvalId'=ap.id::text
 where ap.id=approval_id and ap.kind='void' and ap.details->>'decisionEventId'=decision_id::text;
 if not found then return s;end if;
 s:=jsonb_set(s,'{cashierApprovals}',jsonb_build_array(to_jsonb(a))||coalesce(
  (select jsonb_agg(item) from jsonb_array_elements(s->'cashierApprovals') item where item->>'id'<>a.id::text),'[]'));
 if not exists(select from jsonb_array_elements(s->'orders') item where item->>'id'=a.details->>'orderId') then
  select to_jsonb(o)||jsonb_build_object('cashierId',o.cashier_id,'cashierName',o.cashier_name,
   'cashierShiftId',o.cashier_shift_id,'subtotal',coalesce(o.subtotal,o.total),
   'customer',case when r.member_id is not null then jsonb_build_object('id',r.member_id,'name',r.member_name) end,
   'pointsEarned',coalesce(r.points,0),'pointsReversed',coalesce(r.refunded,false))
  into order_doc from public.md_pos_order_runs o
  left join public.md_pos_crm_receipts r on r.source_kind='order' and r.source_id=o.id
  where o.id=(a.details->>'orderId')::uuid and o.store_id=a.store_id;
  if order_doc is not null then s:=jsonb_set(s,'{orders}',jsonb_build_array(order_doc)||coalesce(s->'orders','[]'));end if;
 end if;
 return s;
end $$;

create or replace function md_supply.cashier_void_mutate(action text,payload jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare me public.md_pos_employees%rowtype; a public.md_pos_cashier_approvals%rowtype;
 o public.md_pos_order_runs%rowtype; previous public.md_pos_events%rowtype;
 eid uuid:=(payload->>'id')::uuid; st uuid; refund_shift uuid; child_id uuid; decision text;
 dt date:=coalesce(nullif(payload->>'date','')::date,(now() at time zone 'Asia/Jakarta')::date);
 void_details jsonb; child_payload jsonb;
begin
 perform md_supply.require_operation_epoch(payload);
 select * into me from public.md_pos_employees where user_id=auth.uid() and active;
 if not found or eid is null then raise exception 'Akun aktif dan ID operasi wajib';end if;
 if action='cashier_approval_decide' then perform md_supply.require_void_owner(action);end if;
 perform pg_catalog.pg_advisory_xact_lock(71031,1102);
 select * into previous from public.md_pos_events where id=eid;
 if found then
  if previous.action<>action or previous.payload<>payload or previous.actor<>auth.uid() then
   raise exception 'ID sudah digunakan untuk data lain';
  end if;
  if action='cashier_approval_decide' then
   return md_supply.void_decision_read((payload->>'approvalId')::uuid,eid);
  end if;
  return public.pos_read();
 end if;
 if dt>(now() at time zone 'Asia/Jakarta')::date then raise exception 'Tanggal tidak boleh di masa depan';end if;
 if action='cashier_approval_request' then
  st:=nullif(payload->>'storeId','')::uuid;
  if st is null then raise exception 'Pilih outlet';end if;
  perform public.pos_require('sell',st);
  select * into o from public.md_pos_order_runs where id=(payload->>'orderId')::uuid and store_id=st for update;
  if not found or o.status='cancelled' or o.payment_status='refunded' then raise exception 'Pesanan tidak ditemukan atau sudah void';end if;
  if length(btrim(coalesce(payload->>'reason',''))) not between 3 and 300 then raise exception 'Alasan void wajib, 3–300 karakter';end if;
  if o.payment_status='paid' then refund_shift:=public.pos_shift_current(st);end if;
  -- A request from a closed drawer cannot debit a later shift silently. Expire
  -- that stale request when its replacement is recorded in the new open shift.
  update public.md_pos_cashier_approvals old_request
   set expires_at=now(),details=old_request.details||jsonb_build_object('supersededBy',eid)
   where old_request.kind='void' and old_request.store_id=st
    and old_request.details->>'orderId'=o.id::text and old_request.status in ('pending','approved')
    and old_request.expires_at>now() and (
     (old_request.details ? 'paymentStatus' and old_request.details->>'paymentStatus' is distinct from o.payment_status)
     or (o.payment_status='paid' and not exists(
     select from public.md_pos_cashier_shifts sh join public.md_pos_employees e on e.id=sh.cashier_id and e.active
     where sh.store_id=st and sh.cashier_id=old_request.requested_by and sh.closed_at is null
      and (nullif(old_request.details->>'refundShiftId','') is null or sh.id=(old_request.details->>'refundShiftId')::uuid))));
  if exists(select from public.md_pos_cashier_approvals x where x.kind='void' and x.store_id=st
   and x.details->>'orderId'=o.id::text and x.status in ('pending','approved') and x.expires_at>now()) then
   raise exception 'Permintaan void pesanan ini masih menunggu owner. Perbarui status permintaan yang sudah ada.';
  end if;
  void_details:=jsonb_build_object('orderId',o.id,'total',o.total,'reason',btrim(payload->>'reason'),
   'returnStock',coalesce((payload->>'returnStock')::boolean,false),'paymentStatus',o.payment_status,
   'payment',o.payment,'refundRequired',o.payment_status='paid','refundShiftId',refund_shift);
  insert into public.md_pos_cashier_approvals(id,store_id,kind,requested_by,requested_name,status,details)
  values(eid,st,'void',me.id,me.name,'pending',void_details);
 elsif action='cashier_approval_decide' then
  select * into a from public.md_pos_cashier_approvals where id=(payload->>'approvalId')::uuid for update;
  if not found or a.kind<>'void' or a.status not in ('pending','approved') or a.expires_at<=now() then
   raise exception 'Permintaan sudah diproses atau kedaluwarsa';
  end if;
  st:=a.store_id;decision:=payload->>'decision';
  if decision is null or decision not in ('approved','rejected') then raise exception 'Keputusan tidak valid';end if;
  select * into o from public.md_pos_order_runs where id=(a.details->>'orderId')::uuid and store_id=st for update;
  if not found or o.status='cancelled' or o.payment_status='refunded' or o.total is distinct from (a.details->>'total')::numeric then
   raise exception 'Pesanan berubah atau sudah void. Perbarui permintaan.';
  end if;
  void_details:=a.details||jsonb_build_object('decisionEventId',eid);
  if decision='approved' then
   if o.payment_status='paid' and not coalesce((payload->>'refundConfirmed')::boolean,false) then
    raise exception 'Konfirmasi pengembalian pembayaran terlebih dahulu';
   end if;
   if a.details ? 'paymentStatus' and a.details->>'paymentStatus' is distinct from o.payment_status then
    raise exception 'Status pembayaran berubah. Kasir harus mengajukan void ulang.';
   end if;
  end if;
  update public.md_pos_cashier_approvals set status=decision,details=void_details,
   decided_by=me.id,decided_name=me.name,decided_at=now(),decision_note=left(coalesce(payload->>'note',''),300)
  where id=a.id;
  insert into public.md_pos_events(id,action,store_id,actor,employee_id,business_date,payload)
  values(eid,action,st,auth.uid(),me.id,dt,payload);
  if decision='approved' then
   if o.payment_status='paid' then
    refund_shift:=md_supply.void_refund_shift(st,jsonb_build_object('approvalId',a.id));
    update public.md_pos_cashier_approvals set details=details||jsonb_build_object('refundShiftId',refund_shift)
    where id=a.id;
   end if;
   child_id:=md5(eid::text||':void')::uuid;
   child_payload:=jsonb_build_object('id',child_id,'storeId',st,'date',dt,'orderId',o.id,
    'approvalId',a.id,'refundConfirmed',coalesce((payload->>'refundConfirmed')::boolean,false),
    'dataEpoch',payload->'dataEpoch');
   perform public.pos_mutate_027('order_void',child_payload);
  end if;
  return md_supply.void_decision_read(a.id,eid);
 else raise exception 'Aksi persetujuan void tidak dikenal';end if;
 insert into public.md_pos_events(id,action,store_id,actor,employee_id,business_date,payload)
 values(eid,action,st,auth.uid(),me.id,dt,payload);
 return public.pos_read();
end $$;

do $$begin
 if to_regprocedure('public.pos_cashier_mutate_before_void_150(text,jsonb)') is null then
  alter function public.pos_cashier_mutate(text,jsonb) rename to pos_cashier_mutate_before_void_150;
 end if;
 if to_regprocedure('public.pos_tracking_mutate_before_void_150(text,text,jsonb)') is null then
  alter function public.pos_tracking_mutate(text,text,jsonb) rename to pos_tracking_mutate_before_void_150;
 end if;
 if to_regprocedure('public.pos_read_before_void_150()') is null then
  alter function public.pos_read() rename to pos_read_before_void_150;
 end if;
end $$;

create or replace function public.pos_cashier_mutate(action text,payload jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
 perform md_supply.require_operation_epoch(payload);
 perform md_supply.require_void_owner(case when action in ('void','order_void','order_cancel') then action end);
 if (action='cashier_approval_request' and payload->>'kind'='void') or
    (action='cashier_approval_decide' and exists(select from public.md_pos_cashier_approvals
     where id=(payload->>'approvalId')::uuid and kind='void')) then
  return md_supply.cashier_void_mutate(action,payload);
 end if;
 return public.pos_cashier_mutate_before_void_150(action,payload);
end $$;

create or replace function public.pos_tracking_mutate(entry text,act text,p jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
 perform md_supply.require_void_owner(case when act in ('void','order_void','order_cancel') then act end);
 return public.pos_tracking_mutate_before_void_150(entry,act,p);
end $$;

-- Defense in depth for legacy RPCs and any future route that changes a row.
create or replace function md_supply.void_owner_row_guard() returns trigger
language plpgsql security definer set search_path='' as $$
declare n jsonb:=to_jsonb(new);o jsonb;
begin
 if tg_op='UPDATE' then o:=to_jsonb(old);end if;
 if (tg_table_name='md_pos_order_runs' and
     ((n->>'status'='cancelled' and o->>'status' is distinct from 'cancelled') or
      (n->>'payment_status'='refunded' and o->>'payment_status' is distinct from 'refunded'))) or
    (tg_table_name='md_pos_sales' and (n->>'voided')::boolean and coalesce((o->>'voided')::boolean,false)=false) then
  perform md_supply.require_void_owner('order_void');
 end if;
 return new;
end $$;
drop trigger if exists md_void_owner_order on public.md_pos_order_runs;
create trigger md_void_owner_order before insert or update on public.md_pos_order_runs
 for each row execute function md_supply.void_owner_row_guard();
drop trigger if exists md_void_owner_sale on public.md_pos_sales;
create trigger md_void_owner_sale before insert or update on public.md_pos_sales
 for each row execute function md_supply.void_owner_row_guard();

create or replace function public.pos_read() returns jsonb
language sql security definer set search_path='' as $$
 select public.pos_read_before_void_150()||jsonb_build_object('voidApprovalVersion',150)
$$;

revoke all on function public.pos_cashier_mutate(text,jsonb),public.pos_read() from public,anon,authenticated;
grant execute on function public.pos_cashier_mutate(text,jsonb),public.pos_read() to authenticated;
do $$begin
 if has_function_privilege('service_role','public.pos_cashier_mutate_before_void_150(text,jsonb)','EXECUTE') then
  grant execute on function public.pos_cashier_mutate(text,jsonb) to service_role;
 end if;
 if has_function_privilege('service_role','public.pos_read_before_void_150()','EXECUTE') then
  grant execute on function public.pos_read() to service_role;
 end if;
end $$;
revoke all on function md_supply.require_void_owner(text),md_supply.void_refund_shift(uuid,jsonb),
 md_supply.cashier_void_mutate(text,jsonb),md_supply.void_decision_read(uuid,uuid),md_supply.void_owner_row_guard(),
 public.pos_tracking_mutate(text,text,jsonb),public.pos_tracking_mutate_before_void_150(text,text,jsonb),
 public.pos_cashier_mutate_before_void_150(text,jsonb),public.pos_read_before_void_150()
 from public,anon,authenticated,service_role;
insert into public.md_pos_schema_versions(version) values(150) on conflict do nothing;
notify pgrst,'reload schema';
commit;
