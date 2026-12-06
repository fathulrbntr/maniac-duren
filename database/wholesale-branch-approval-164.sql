-- Wholesale cabang: harga per SKU, scan oleh cabang, satu persetujuan dan pengeluaran.
begin;
set local lock_timeout='10s';
select pg_catalog.pg_advisory_xact_lock(71031,1102);

do $check$
begin
 if not exists(select from public.md_pos_schema_versions where version=163) then
  raise exception 'Pasang scan nota 163 sebelum persetujuan wholesale 164';
 end if;
end $check$;

-- The fruit batch is unknown until a branch worker scans a physical label.
create or replace function md_supply.wholesale_branch_rates(branch uuid, doc uuid, requested jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $body$
declare
 r jsonb; product uuid; lot public.md_pos_unit_lots%rowtype;
 fruits uuid[]:='{}'; units uuid[]:='{}'; result jsonb:='[]';
begin
 if jsonb_typeof(requested) is distinct from 'array' or jsonb_array_length(requested) not between 1 and 50 then
  raise exception 'Isi 1–50 baris produk wholesale';
 end if;
 for r in select value from jsonb_array_elements(requested) loop
  product:=(r->>'productId')::uuid;
  if r->>'kind'='unit' then
   lot:=md_supply.checked_outbound_unit(branch,doc,r);
   if lot.id=any(units) then raise exception 'Batch nonbuah yang sama sudah dipilih';end if;
   units:=array_append(units,lot.id);
   result:=result||jsonb_build_array(jsonb_build_object('kind','unit','productId',lot.product_id,'sourceLotId',lot.id,
      'unit',lot.unit,'qty',public.pos_unit_qty(r->>'qty',lot.unit),'price',md_supply.note_amount(r->>'price')));
  else
   if r ? 'sourceLotId' or r->>'unit' is distinct from 'kg' then
    raise exception 'Isi harga jual per kg tanpa batch. Cabang menentukan batch saat scan.';
   end if;
   if product=any(fruits) then raise exception 'Gunakan satu harga per SKU buah';end if;
   if not exists(
    select from public.md_pos_fruit_units u join public.md_pos_lots b on b.id=u.lot_id
    where u.product_id=product and u.store_id=branch and u.status='available'
      and b.product_id=product and b.store_id=branch and b.quality='ready' and b.kg>0 and b.pieces>0
      and not md_supply.branch_holds_barcode(u.barcode,null)
      and not exists(select from md_supply.outbound_items i where i.barcode=u.barcode and not i.released and i.order_id<>doc)
      and not exists(select from md_supply.receipt_line_ids l join md_supply.receipt_sessions s on s.plan_id=l.plan_id
                     where l.lot_id=u.receipt_lot_id and s.status<>'completed')
   ) then raise exception 'SKU buah tidak tersedia di cabang asal';end if;
   fruits:=array_append(fruits,product);
   result:=result||jsonb_build_array(jsonb_build_object('productId',product,'unit','kg','price',md_supply.note_amount(r->>'price')));
  end if;
 end loop;
 if exists(select from md_supply.outbound_items i join public.md_pos_fruit_units u on u.barcode=i.barcode
           where i.order_id=doc and not i.released and not (u.product_id=any(fruits))) then
  raise exception 'Minta cabang menghapus scan sebelum menghapus SKU buah';
 end if;
 return result;
end $body$;
revoke all on function md_supply.wholesale_branch_rates(uuid,uuid,jsonb) from public,anon,authenticated,service_role;

-- Keep the existing epoch, permissions, revision, replay and accounting paths.
do $install$
declare rule record; definition text;
 warehouse regprocedure:='public.pos_warehouse_mutate_before_epoch_142(text,jsonb)'::regprocedure;
begin
 for rule in select * from (values
  (warehouse,$old$is_bo boolean;$old$,$new$is_bo boolean;branch_wholesale boolean;$new$),
  (warehouse,$old$if o.id is not null and (payload->>'expectedRevision')::int is distinct from o.revision$old$,
   $new$branch_wholesale:=coalesce(o.kind,payload->>'kind')='wholesale' and
    (o.id is null or exists(select from public.md_pos_stores where id=o.source_id and location_type='store'));
  if action='outbound_save' and o.id is not null and payload->>'kind' is distinct from o.kind then
   raise exception 'Jenis dokumen tidak boleh diganti';
  end if;
  if branch_wholesale then
   if action in ('outbound_scan','outbound_scan_remove','outbound_ready') and is_bo then
    raise exception 'Gunakan akun petugas cabang untuk menyiapkan wholesale';
   end if;
   if action='outbound_save' then
    if payload ? 'fruitScans' then raise exception 'Scan dilakukan petugas cabang. Perbarui POS.';end if;
    if o.status='ready' then raise exception 'Buka ulang penyiapan sebelum mengubah nota';end if;
   elsif action='outbound_dispatch' then
    -- Only previously approved documents can still need a separate dispatch.
    perform public.pos_require('backoffice');
   elsif action='outbound_scan' then
    if jsonb_typeof(payload->'barcode') is distinct from 'string' or btrim(payload->>'barcode') !~ '^[0-9]{26}$' then
     raise exception 'Scan label buah 26 digit';
    end if;
    if exists(select from md_supply.outbound_items where order_id=oid and barcode=btrim(payload->>'barcode') and not released) then
     raise exception 'Barcode sudah ada di nota ini';
    end if;
    if md_supply.branch_holds_barcode(btrim(payload->>'barcode'),null) then raise exception 'Barcode sedang disiapkan untuk nota transfer';end if;
   end if;
   if action='outbound_issue' and (payload->'approveDispatch' is distinct from 'true'::jsonb
      or coalesce(payload->>'paymentMode','') not in ('pending','paid')) then
    raise exception 'Konfirmasi persetujuan dan pengeluaran barang di POS terbaru';
   end if;
   if action in ('outbound_ready','outbound_issue') and exists(
    select from jsonb_array_elements(o.rates) x where x->>'kind' is distinct from 'unit'
     and not exists(select from md_supply.outbound_items i join public.md_pos_fruit_units fruit_label on fruit_label.barcode=i.barcode
      where i.order_id=oid and not i.released and fruit_label.product_id::text=x->>'productId'
       and (not (x ? 'sourceLotId') or x->>'sourceLotId'=i.source_lot_id::text))
   ) then raise exception 'Cabang harus scan setiap SKU buah pada nota';end if;
  end if;
  if o.id is not null and (payload->>'expectedRevision')::int is distinct from o.revision$new$),
  (warehouse,$old$rates:=md_supply.transfer_batch_rates((payload->>'storeId')::uuid,oid,payload->>'kind',payload->'rates');$old$,
   $new$if branch_wholesale then
    rates:=md_supply.wholesale_branch_rates((payload->>'storeId')::uuid,oid,payload->'rates');
   else
    rates:=md_supply.transfer_batch_rates((payload->>'storeId')::uuid,oid,payload->>'kind',payload->'rates');
   end if;$new$),
  (warehouse,$old$if action in ('receipt_finish','receipt_reopen','receipt_expected_edit','outbound_dispatch') then return public.pos_read();end if;
 return case when pid is not null$old$,
   $new$if action='outbound_issue' and branch_wholesale then
  select * into strict o from md_supply.outbound_orders where id=oid;
  perform md_supply.dispatch_outbound(o,eid);
  return public.pos_read();
 end if;
 if action in ('receipt_finish','receipt_reopen','receipt_expected_edit','outbound_dispatch') then return public.pos_read();end if;
 return case when pid is not null$new$),
  ('public.pos_read()'::regprocedure,
   $old$'wholesaleScanVersion',163$old$,
   $new$'wholesaleScanVersion',163,'wholesaleApprovalVersion',164$new$)
 ) changes(signature,previous,replacement)
 loop
  definition:=replace(pg_get_functiondef(rule.signature),chr(13)||chr(10),chr(10));
  if strpos(definition,rule.replacement)>0 then continue;end if;
  if cardinality(string_to_array(definition,rule.previous))<>2 then
   raise exception 'Definisi % berbeda, persetujuan wholesale 164 dibatalkan',rule.signature;
  end if;
  execute replace(definition,rule.previous,rule.replacement);
 end loop;
end $install$;
insert into public.md_pos_schema_versions(version) values(164) on conflict do nothing;
notify pgrst,'reload schema';
commit;
