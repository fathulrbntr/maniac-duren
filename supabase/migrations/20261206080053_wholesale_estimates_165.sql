-- Estimates never hold stock. The existing packing/approval path posts only actuals.
begin;
set local lock_timeout='10s';
select pg_catalog.pg_advisory_xact_lock(71031,1102);

do $check$
begin
 if not exists(select from public.md_pos_schema_versions where version=164) then
  raise exception 'Pasang persetujuan wholesale 164 sebelum estimasi 165';
 end if;
end $check$;

create or replace function md_supply.wholesale_estimates(doc uuid, requested jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $body$
declare
 r jsonb; sku_id uuid; stock text; measure text; estimate numeric;
 selected uuid[]:='{}'; result jsonb:='[]';
begin
 if jsonb_typeof(requested) is distinct from 'array' or jsonb_array_length(requested) not between 1 and 50 then
  raise exception 'Isi 1–50 produk wholesale';
 end if;
 for r in select value from jsonb_array_elements(requested) loop
  sku_id:=(r->>'productId')::uuid;
  if sku_id=any(selected) then raise exception 'Gunakan satu baris per SKU';end if;
  select stock_unit into stock from public.md_pos_products where id=sku_id;
  if not found or stock not in ('kg_butir','kg','g','ml','pcs','porsi') then
   raise exception 'Produk wholesale tidak tersedia';
  end if;
  measure:=case when stock='kg_butir' then 'kg' else stock end;
  if r->>'unit' is distinct from measure or not (r ? 'estimateQty') or r ?| array['qty','sourceLotId']
     or coalesce(r->>'kind','fruit')<>(case when stock='kg_butir' then 'fruit' else 'unit' end) then
   raise exception 'Isi estimasi sesuai satuan produk tanpa menentukan batch atau jumlah aktual';
  end if;
  estimate:=case when r->>'estimateQty' is not null then public.pos_unit_qty(r->>'estimateQty',measure) end;
  selected:=array_append(selected,sku_id);
  result:=result||jsonb_build_array(jsonb_build_object('productId',sku_id,'unit',measure,'estimateQty',estimate,
    'price',md_supply.note_amount(r->>'price'))||
    case when stock='kg_butir' then '{}'::jsonb else '{"kind":"unit"}'::jsonb end);
 end loop;
 if exists(select from md_supply.outbound_items i join public.md_pos_fruit_units u on u.barcode=i.barcode
    where i.order_id=doc and not i.released and not exists(select from jsonb_array_elements(result) x
    where x->>'productId'=u.product_id::text and x->>'kind' is distinct from 'unit')) then
  raise exception 'Minta cabang menghapus scan sebelum menghapus SKU buah';
 end if;
 return result;
end $body$;

-- Allocate actual quantities under row locks. Reservations include transfers and other invoices.
create or replace function md_supply.wholesale_actuals(o md_supply.outbound_orders, actuals jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $body$
declare
 r jsonb; lot public.md_pos_unit_lots%rowtype; remaining numeric; take_qty numeric;
 allocated jsonb; result jsonb:='[]'; keys_left jsonb:=coalesce(actuals,'{}'::jsonb);
begin
 if jsonb_typeof(keys_left) is distinct from 'object' then raise exception 'Isi jumlah aktual per produk';end if;
 -- Consistent ordering across notes prevents two preparations taking the same lots in reverse order.
 perform 1 from public.md_pos_unit_lots b where b.store_id=o.source_id and b.qty>0
  and b.product_id in (select (x->>'productId')::uuid from jsonb_array_elements(o.rates) x where x->>'kind'='unit')
  order by b.product_id,b.received_date,b.id for update;
 for r in select value from jsonb_array_elements(o.rates) loop
  if r->>'kind' is distinct from 'unit' then result:=result||jsonb_build_array(r);continue;end if;
  if not (keys_left ? (r->>'productId')) then raise exception 'Isi jumlah aktual setiap barang nonbuah';end if;
  remaining:=public.pos_unit_qty(keys_left->>(r->>'productId'),r->>'unit');
  keys_left:=keys_left-(r->>'productId');
  for lot in select b.* from public.md_pos_unit_lots b
   where b.store_id=o.source_id and b.product_id=(r->>'productId')::uuid and b.unit=r->>'unit'
     and b.qty>0 and b.unit_cost is not null and (b.expiry is null or b.expiry>=(now() at time zone 'Asia/Jakarta')::date)
     and not exists(select from md_supply.receipt_sessions s where s.plan_id=b.receipt_plan_id and s.status<>'completed')
   order by b.received_date,b.id for update loop
   take_qty:=least(remaining,lot.qty-md_supply.reserved_unit_qty(lot.id,o.id));
   if take_qty<=0 then continue;end if;
   allocated:=r||jsonb_build_object('sourceLotId',lot.id,'qty',take_qty);
   result:=result||jsonb_build_array(allocated);
   remaining:=remaining-take_qty;
   exit when remaining=0;
  end loop;
  if remaining>0 then raise exception 'Jumlah aktual % melebihi stok tersedia di cabang',
    (select name from public.md_pos_products where id=(r->>'productId')::uuid);end if;
 end loop;
 if keys_left<>'{}'::jsonb then raise exception 'Jumlah aktual tidak sesuai produk pada nota';end if;
 return result;
end $body$;
revoke all on function md_supply.wholesale_estimates(uuid,jsonb),
 md_supply.wholesale_actuals(md_supply.outbound_orders,jsonb) from public,anon,authenticated,service_role;

-- Keep 164 orders readable and usable. A client without estimate support cannot overwrite a new plan.
do $install$
declare rule record; definition text;
 warehouse regprocedure:='public.pos_warehouse_mutate_before_epoch_142(text,jsonb)'::regprocedure;
begin
 for rule in select * from (values
  (warehouse,$old$rates:=md_supply.wholesale_branch_rates((payload->>'storeId')::uuid,oid,payload->'rates');$old$,
   $new$if (payload->'rates'->0) ? 'estimateQty' or (o.rates->0) ? 'estimateQty' then
     rates:=md_supply.wholesale_estimates(oid,payload->'rates');
    else
     rates:=md_supply.wholesale_branch_rates((payload->>'storeId')::uuid,oid,payload->'rates');
    end if;$new$),
  (warehouse,$old$perform md_supply.confirm_packed_units(o.rates,payload->'unitCounts');$old$,
   $new$if branch_wholesale and (o.rates->0) ? 'estimateQty' then
    o.rates:=md_supply.wholesale_actuals(o,payload->'unitActuals');
    update md_supply.outbound_orders set rates=o.rates where id=oid;
   else
    perform md_supply.confirm_packed_units(o.rates,payload->'unitCounts');
   end if;$new$),
  (warehouse,$old$update md_supply.outbound_orders set status='packing',lines='[]',total=null where id=oid;$old$,
   $new$if branch_wholesale and (o.rates->0) ? 'estimateQty' then
    select jsonb_agg(x-'qty'-'sourceLotId' order by ord) into o.rates from (
     select distinct on (entries.v->>'productId') entries.v as x,entries.n as ord
     from jsonb_array_elements(o.rates) with ordinality entries(v,n) order by entries.v->>'productId',entries.n
    ) unallocated;
    update md_supply.outbound_orders set rates=o.rates where id=oid;
   end if;
   update md_supply.outbound_orders set status='packing',lines='[]',total=null where id=oid;$new$),
  ('public.pos_read()'::regprocedure,
   $old$'wholesaleApprovalVersion',164$old$,
   $new$'wholesaleApprovalVersion',164,'wholesaleEstimateVersion',165$new$)
 ) changes(signature,previous,replacement)
 loop
  definition:=replace(pg_get_functiondef(rule.signature),chr(13)||chr(10),chr(10));
  if strpos(definition,rule.replacement)>0 then continue;end if;
  if cardinality(string_to_array(definition,rule.previous))<>2 then
   raise exception 'Definisi % berbeda, estimasi wholesale 165 dibatalkan',rule.signature;
  end if;
  execute replace(definition,rule.previous,rule.replacement);
 end loop;
end $install$;
insert into public.md_pos_schema_versions(version) values(165) on conflict do nothing;
notify pgrst,'reload schema';
commit;
