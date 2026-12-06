-- Append exact branch fruit labels in the same transaction as the wholesale draft.
-- Existing permissions, revision, epoch and operation replay checks run first.
begin;
set local lock_timeout='10s';
select pg_catalog.pg_advisory_xact_lock(71031,1102);

do $check$
begin
 if not exists(select from public.md_pos_schema_versions where version=162) then
  raise exception 'Pasang setoran wholesale 162 sebelum scan nota 163';
 end if;
end $check$;

create or replace function md_supply.append_wholesale_scans(doc uuid, scans jsonb)
returns void language plpgsql security invoker set search_path='' as $body$
declare
 draft md_supply.outbound_orders%rowtype;
 added integer;
begin
 select * into strict draft from md_supply.outbound_orders where id=doc for update;
 if draft.kind<>'wholesale' or draft.status<>'packing'
    or not exists(select from public.md_pos_stores where id=draft.source_id and location_type='store') then
  raise exception 'Scan hanya tersedia saat penyiapan wholesale cabang';
 end if;
 if jsonb_typeof(scans) is distinct from 'array' or jsonb_array_length(scans)=0 then
  raise exception 'Daftar scan buah tidak valid';
 end if;
 if (select count(distinct x->>'barcode') from jsonb_array_elements(scans) x)<>jsonb_array_length(scans) then
  raise exception 'Barcode kosong atau berulang pada nota';
 end if;
 -- Same lock order as branch transfers. Recheck competing reservations after waiting.
 perform 1 from public.md_pos_fruit_units u
 where u.barcode in (select x->>'barcode' from jsonb_array_elements(scans) x)
 order by u.barcode for update;
 insert into md_supply.outbound_items(order_id,barcode,source_lot_id,actor)
 select doc,u.barcode,u.lot_id,auth.uid()
 from jsonb_array_elements(scans) x
 join public.md_pos_fruit_units u on u.barcode=x->>'barcode'
 join public.md_pos_lots b on b.id=u.lot_id and b.product_id=u.product_id
 where jsonb_typeof(x->'barcode')='string'
   and u.store_id=draft.source_id and u.status='available'
   and b.store_id=draft.source_id and b.quality='ready' and b.kg>0 and b.pieces>0
   and x->>'productId'=u.product_id::text and x->>'sourceLotId'=u.lot_id::text
   and x->'grams'=to_jsonb(u.grams)
   and exists(select from jsonb_array_elements(draft.rates) r
              where r->>'kind' is distinct from 'unit' and r->>'productId'=u.product_id::text
                and r->>'sourceLotId'=u.lot_id::text)
   and not md_supply.branch_holds_barcode(u.barcode,null)
   and not exists(select from md_supply.outbound_items i where i.barcode=u.barcode and not i.released)
   and not exists(select from md_supply.receipt_line_ids l join md_supply.receipt_sessions s on s.plan_id=l.plan_id
                  where l.lot_id=u.receipt_lot_id and s.status<>'completed')
 order by u.barcode;
 get diagnostics added = row_count;
 if added<>jsonb_array_length(scans) then
  raise exception 'Barcode tidak tersedia atau tidak sesuai cabang, produk, batch, atau berat. Periksa kembali daftar scan.';
 end if;
end $body$;
revoke all on function md_supply.append_wholesale_scans(uuid,jsonb) from public,anon,authenticated,service_role;

do $install$
declare rule record; definition text;
begin
 for rule in select * from (values
  ('public.pos_warehouse_mutate_before_epoch_142(text,jsonb)'::regprocedure,
   $old$carrier=excluded.carrier,note=excluded.note;$old$,
   $new$carrier=excluded.carrier,note=excluded.note;
   if payload ? 'fruitScans' then
    if o.id is not null and o.kind<>'wholesale' then raise exception 'Dokumen asal bukan wholesale';end if;
    perform md_supply.append_wholesale_scans(oid,payload->'fruitScans');
   end if;$new$),
  ('public.pos_read()'::regprocedure,
   $old$'wholesaleDepositVersion',162$old$,
   $new$'wholesaleDepositVersion',162,'wholesaleScanVersion',163$new$)
 ) changes(signature,previous,replacement)
 loop
  definition:=replace(pg_get_functiondef(rule.signature),chr(13)||chr(10),chr(10));
  if strpos(definition,rule.replacement)>0 then continue;end if;
  if cardinality(string_to_array(definition,rule.previous))<>2 then
   raise exception 'Definisi % berbeda, scan nota 163 dibatalkan',rule.signature;
  end if;
  execute replace(definition,rule.previous,rule.replacement);
 end loop;
end $install$;
insert into public.md_pos_schema_versions(version) values(163) on conflict do nothing;
notify pgrst,'reload schema';
commit;
