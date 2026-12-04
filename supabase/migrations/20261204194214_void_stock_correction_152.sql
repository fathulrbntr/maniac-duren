-- Owner can correct a void's stock disposition without repeating its refund.
-- Apply after 151. Existing requests and completed transactions are preserved.
begin;
set local lock_timeout='10s';
select pg_catalog.pg_advisory_xact_lock(71031,1102);

do $$begin
 if not exists(select from public.md_pos_schema_versions where version=151) or
    to_regprocedure('md_supply.cashier_void_mutate(text,jsonb)') is null then
  raise exception 'Pasang patch sampai 151 sebelum koreksi stok void 152';
 end if;
end $$;

-- Keep the original requester choice in the audit. Only the authenticated owner
-- decision may override it, before the established void engine runs atomically.
do $patch$
declare definition text:=replace(pg_get_functiondef('md_supply.cashier_void_mutate(text,jsonb)'::regprocedure),E'\r\n',E'\n');
 old_fragment text:=$old$void_details:=a.details||jsonb_build_object('decisionEventId',eid);$old$;
 new_fragment text:=$new$void_details:=a.details||jsonb_build_object('decisionEventId',eid);
  if decision='approved' and payload ? 'returnStock' then
   if jsonb_typeof(payload->'returnStock') is distinct from 'boolean' then
    raise exception 'Pilih kondisi barang setelah void';
   end if;
   void_details:=void_details||jsonb_build_object(
    'requestedReturnStock',coalesce(a.details->'requestedReturnStock',a.details->'returnStock'),
    'returnStock',payload->'returnStock');
  end if;$new$;
begin
 if strpos(definition,new_fragment)=0 then
  if strpos(definition,old_fragment)=0 then raise exception 'Mesin persetujuan void tidak sesuai untuk patch 152';end if;
  execute replace(definition,old_fragment,new_fragment);
 end if;
end $patch$;

create or replace function md_supply.void_stock_read(order_id uuid,operation_id uuid)
returns jsonb language plpgsql set search_path='' as $$
declare s jsonb; order_doc jsonb; acknowledgement jsonb;
begin
 perform md_supply.require_void_owner('order_void');
 s:=public.pos_read();
 select ev.details->'correction' into acknowledgement from public.md_pos_events ev
 where ev.id=operation_id and ev.action='order_void_stock_correct'
  and ev.actor=auth.uid() and ev.payload->>'orderId'=order_id::text;
 if acknowledgement is null then return s;end if;
 if not exists(select from jsonb_array_elements(s->'orders') item where item->>'id'=order_id::text) then
  select to_jsonb(o)||jsonb_build_object('cashierId',o.cashier_id,'cashierName',o.cashier_name,
   'cashierShiftId',o.cashier_shift_id,'subtotal',coalesce(o.subtotal,o.total))
  into order_doc from public.md_pos_order_runs o where o.id=order_id;
  if order_doc is not null then s:=jsonb_set(s,'{orders}',jsonb_build_array(order_doc)||coalesce(s->'orders','[]'));end if;
 end if;
 return s||jsonb_build_object('voidStockCorrection',acknowledgement);
end $$;

create or replace function public.pos_void_stock_mutate(action text,payload jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 me public.md_pos_employees%rowtype; o public.md_pos_order_runs%rowtype;
 previous public.md_pos_events%rowtype; original public.md_pos_events%rowtype;
 u public.md_pos_fruit_units%rowtype; lot public.md_pos_lots%rowtype; unit_lot public.md_pos_unit_lots%rowtype;
 eid uuid:=(payload->>'id')::uuid; target uuid:=(payload->>'orderId')::uuid;
 revision integer; old_return boolean; new_return boolean; prior_event uuid;
 dt date:=(now() at time zone 'Asia/Jakarta')::date;
 c jsonb; ln jsonb; eligible jsonb:='[]'; correction jsonb; returned jsonb;
 stock_cost numeric:=0; unknown_cost boolean:=false; direction integer; expected_state text;
 code text; codes text[]:='{}'; baseline bigint;
begin
 perform md_supply.require_operation_epoch(payload);
 perform md_supply.require_void_owner('order_void');
 select * into me from public.md_pos_employees where user_id=auth.uid() and active and role='owner';
 if me.id is null or eid is null or target is null then raise exception 'Akun owner dan ID operasi wajib';end if;
 if action is distinct from 'order_void_stock_correct' then raise exception 'Aksi koreksi stok void tidak dikenal';end if;
 if coalesce((payload->>'demo')::boolean,false) then raise exception 'Data latihan tidak boleh masuk operasional';end if;
 select * into previous from public.md_pos_events where id=eid;
 if found then
  if previous.action<>action or previous.payload is distinct from payload or previous.actor is distinct from auth.uid() then
   raise exception 'ID operasi sudah digunakan untuk data lain';
  end if;
  return md_supply.void_stock_read(target,eid);
 end if;
 select * into o from public.md_pos_order_runs where id=target for update;
 if not found or o.status<>'cancelled' or o.void_meta is null or o.payment_status='paid' then
  raise exception 'Koreksi hanya untuk transaksi yang sudah selesai void';
 end if;
 if (payload->>'storeId')::uuid is distinct from o.store_id or
    payload->>'voidEventId' is distinct from o.void_meta->>'eventId' then
  raise exception 'Referensi void atau cabang tidak sesuai';
 end if;
 perform public.pos_require('stock',o.store_id);
 revision:=coalesce((o.void_meta->>'stockCorrectionRevision')::integer,0);
 if (payload->>'expectedRevision')::integer is distinct from revision then
  raise exception 'Kondisi stok void sudah berubah. Perbarui data sebelum mengoreksi';
 end if;
 if jsonb_typeof(payload->'returnStock') is distinct from 'boolean' then raise exception 'Pilih kondisi barang setelah void';end if;
 if length(btrim(coalesce(payload->>'reason',''))) not between 3 and 300 then
  raise exception 'Alasan koreksi wajib, 3–300 karakter';
 end if;
 if payload->'physicalConfirmed' is distinct from 'true'::jsonb then
  raise exception 'Pastikan kondisi dan keberadaan barang sebelum koreksi';
 end if;
 old_return:=coalesce((o.void_meta->>'returnStock')::boolean,false);
 new_return:=(payload->>'returnStock')::boolean;
 if old_return=new_return then raise exception 'Kondisi stok sudah sesuai; tidak ada perubahan';end if;
 prior_event:=coalesce(nullif(o.void_meta->'stockCorrection'->>'eventId',''),o.void_meta->>'eventId')::uuid;
 select * into original from public.md_pos_events where id=prior_event and store_id=o.store_id;
 if not found then raise exception 'Jejak pembukuan void tidak lengkap';end if;
 direction:=case when new_return then 1 else -1 end;
 expected_state:=case when old_return then 'available' else 'waste' end;
 for c in select value from jsonb_array_elements(o.consumption) loop
  select value into ln from jsonb_array_elements(o.lines) where value->>'lineId'=c->>'lineId';
  if coalesce(ln->>'itemType','recipe')='recipe' then continue;end if;
  eligible:=eligible||jsonb_build_array(c);
 end loop;
 if jsonb_array_length(eligible)=0 then raise exception 'Tidak ada barang siap jual yang dapat dikoreksi. Bahan menu yang sudah dipakai tetap waste';end if;
 returned:=case when old_return then eligible else '[]'::jsonb end;
 if coalesce(o.void_meta->'returned','[]'::jsonb) is distinct from returned then
  raise exception 'Rincian pengembalian stok tidak sesuai. Periksa jejak transaksi sebelum koreksi';
 end if;

 -- All checks and journals share this transaction and the existing mutation lock.
 insert into public.md_pos_events(id,action,store_id,actor,employee_id,business_date,payload)
 values(eid,action,o.store_id,auth.uid(),me.id,dt,payload);
 for c in select value from jsonb_array_elements(eligible) loop
  select value into ln from jsonb_array_elements(o.lines) where value->>'lineId'=c->>'lineId';
  if ln->>'itemType'='fruit' then
   select * into lot from public.md_pos_lots where id=(c->>'lotId')::uuid for update;
   if not found or lot.store_id<>o.store_id or lot.product_id<>(c->>'productId')::uuid or lot.quality<>'ready' then
    raise exception 'Batch asal buah tidak lagi layak dikoreksi';
   end if;
   code:=nullif(ln->>'barcode','');
   if code is not null then
    if code=any(codes) then raise exception 'Barcode dalam pembukuan void terduplikasi';end if;
    codes:=array_append(codes,code);
    select * into u from public.md_pos_fruit_units where barcode=code for update;
    if not found or u.lot_id<>lot.id or u.store_id<>o.store_id or u.product_id<>lot.product_id or
       u.status<>expected_state or u.last_event<>prior_event or
       u.grams::numeric/1000 is distinct from (c->>'qty')::numeric or (c->>'pieces')::numeric is distinct from 1 then
     raise exception 'Buah sudah berubah setelah void. Koreksi tidak dapat menimpa penjualan atau proses berikutnya';
    end if;
    if md_supply.branch_holds_barcode(code,null) or exists(
     select from md_supply.outbound_items i where i.barcode=code and not i.released) then
     raise exception 'Buah telah disiapkan untuk pengiriman';
    end if;
   elsif exists(select from public.md_pos_fruit_units where lot_id=lot.id) then
    raise exception 'Identitas barcode void tidak lengkap';
   end if;
   if code is null and new_return and exists(
    select from public.md_pos_stock_journal j join public.md_pos_events ev on ev.id=j.event_id
    where j.lot_id=lot.id and j.qty>0 and j.event_id not in (prior_event,eid) and ev.at>=original.at) then
    raise exception 'Batch tanpa barcode sudah mendapat tambahan stok setelah void. Periksa stock opname atau retur agar stok tidak ganda';
   end if;
   if not new_return and (lot.kg<(c->>'qty')::numeric or lot.pieces<(c->>'pieces')::integer) then
    raise exception 'Stok asal sudah berkurang. Periksa mutasi berikutnya';
   end if;
   if code is null and not new_return and exists(
    select from public.md_pos_stock_journal j join public.md_pos_events ev on ev.id=j.event_id
    where j.lot_id=lot.id and j.event_id not in (prior_event,eid) and ev.at>=original.at) then
    raise exception 'Batch sudah memiliki mutasi sesudah void. Periksa stok sebelum koreksi';
   end if;
   update public.md_pos_lots set kg=kg+direction*(c->>'qty')::numeric,
    pieces=pieces+direction*(c->>'pieces')::integer where id=lot.id;
   if code is not null then
    perform public.pos_tracking_change(code,eid,action,lot.id,case when new_return then 'available' else 'waste' end);
   end if;
  else
   select * into unit_lot from public.md_pos_unit_lots where id=(c->>'lotId')::uuid for update;
   if not found or unit_lot.store_id<>o.store_id or unit_lot.product_id<>(c->>'productId')::uuid or
      (new_return and unit_lot.expiry is not null and unit_lot.expiry<dt) then
    raise exception 'Batch asal barang tidak lagi layak dikembalikan';
   end if;
   if new_return and exists(
    select from public.md_pos_stock_journal j join public.md_pos_events ev on ev.id=j.event_id
    where j.lot_id=unit_lot.id and j.qty>0 and j.event_id not in (prior_event,eid) and ev.at>=original.at) then
    raise exception 'Barang sudah mendapat tambahan stok setelah void. Periksa stock opname atau retur agar stok tidak ganda';
   end if;
   if not new_return then
    select max(j.id) into baseline from public.md_pos_stock_journal j where j.lot_id=unit_lot.id and j.event_id=prior_event;
    if baseline is null or exists(select from public.md_pos_stock_journal j
     where j.lot_id=unit_lot.id and j.id>baseline and j.event_id<>eid) then
     raise exception 'Barang sudah memiliki mutasi sesudah pengembalian void. Periksa stok sebelum koreksi';
    end if;
   end if;
   update public.md_pos_unit_lots set qty=qty+direction*(c->>'qty')::numeric where id=unit_lot.id;
  end if;
  unknown_cost:=unknown_cost or c->>'unitCost' is null;
  stock_cost:=stock_cost+coalesce((c->>'qty')::numeric*(c->>'unitCost')::numeric,0);
  insert into public.md_pos_stock_journal(event_id,lot_id,product_id,store_id,supplier_id,qty,pieces,unit,cost,quality)
  values(eid,(c->>'lotId')::uuid,(c->>'productId')::uuid,o.store_id,(c->>'supplierId')::uuid,
   direction*(c->>'qty')::numeric,direction*coalesce((c->>'pieces')::numeric,0),c->>'unit',
   direction*(c->>'qty')::numeric*(c->>'unitCost')::numeric,case when ln->>'itemType'='fruit' then 'ready' end);
 end loop;
 perform public.pos_check_reserved(o.store_id);
 -- Correct only the goods loss. Sale/refund amounts, drawer and CRM stay intact.
 insert into public.md_pos_money_journal(event_id,store_id,category,revenue,cost,note)
 values(eid,o.store_id,'loss',0,case when unknown_cost then null else -direction*stock_cost end,
  'Koreksi stok void '||o.id||': '||btrim(payload->>'reason'));
 correction:=jsonb_build_object('eventId',eid,'orderId',o.id,'voidEventId',o.void_meta->>'eventId',
  'revision',revision+1,'date',dt,'by',me.id,'byName',me.name,'reason',btrim(payload->>'reason'),
  'previousReturnStock',old_return,'returnStock',new_return);
 update public.md_pos_order_runs set void_meta=o.void_meta||jsonb_build_object(
  'returnStock',new_return,'returned',case when new_return then eligible else '[]'::jsonb end,
  'stockCorrectionRevision',revision+1,'stockCorrection',correction,
  'stockCorrections',coalesce(o.void_meta->'stockCorrections','[]'::jsonb)||jsonb_build_array(correction))
 where id=o.id;
 update public.md_pos_events set details=jsonb_build_object('correction',correction) where id=eid;
 return md_supply.void_stock_read(o.id,eid);
end $$;

do $$begin
 if to_regprocedure('public.pos_read_before_void_stock_152()') is null then
  alter function public.pos_read() rename to pos_read_before_void_stock_152;
 end if;
end $$;
create or replace function public.pos_read() returns jsonb
language plpgsql security definer set search_path='' as $$
declare s jsonb;
begin
 s:=public.pos_read_before_void_stock_152();
 -- Preserve the receipt engine's suppressed internal snapshots (patch 151).
 if s='{}'::jsonb then return s;end if;
 return s||jsonb_build_object('voidStockVersion',152);
end $$;
revoke all on function md_supply.void_stock_read(uuid,uuid),
 public.pos_read_before_void_stock_152() from public,anon,authenticated,service_role;
revoke all on function public.pos_void_stock_mutate(text,jsonb),public.pos_read() from public,anon,authenticated,service_role;
grant execute on function public.pos_void_stock_mutate(text,jsonb),public.pos_read() to authenticated;
insert into public.md_pos_schema_versions(version) values(152) on conflict do nothing;
notify pgrst,'reload schema';
commit;
