-- 161. Sell stocked nonfruit through the existing wholesale invoice workflow.
-- Apply after 159. No operational data changes and no new transaction path.
begin;
set local lock_timeout='10s';
select pg_catalog.pg_advisory_xact_lock(71031,1102);

do $check$
begin
 if not exists(select from public.md_pos_schema_versions where version=159) then
  raise exception 'Pasang audit 159 sebelum wholesale barang satuan 161';
 end if;
end $check$;

-- The invoice lines are already immutable after issue and carry real units,
-- source batches and prices. Keep them as the sole unit-sale detail; the legacy
-- fruit-only sale_items table must not be populated with fictitious fruit.
create or replace function md_supply.wholesale_unit_sale_lines(o md_supply.outbound_orders)
returns jsonb language sql stable set search_path='' as $body$
 select coalesce(jsonb_agg(jsonb_build_object(
  'kind','unit','lotId',ln->'sourceLotId','productId',ln->'productId',
  'supplierId',ln->'supplierId','qty',ln->'qty','unit',ln->'unit',
  'price',ln->'price','total',ln->'total'
 ) || case when public.pos_allowed('backoffice') and public.pos_allowed('finance') then
  jsonb_build_object('unitCost',coalesce((
   select sum(-j.cost)/nullif(sum(-j.qty),0)
   from public.md_pos_stock_journal j join public.md_pos_events e on e.id=j.event_id
   where e.action='wholesale_sale' and e.payload->>'orderId'=o.id::text
     and j.lot_id=(ln->>'sourceLotId')::uuid
  ),(ln->>'unitCost')::numeric))
 else '{}'::jsonb end order by n),'[]'::jsonb)
 from jsonb_array_elements(o.lines) with ordinality lines(ln,n)
 where ln->>'kind'='unit';
$body$;
revoke all on function md_supply.wholesale_unit_sale_lines(md_supply.outbound_orders)
 from public,anon,authenticated,service_role;

do $migration$
declare definition text; previous text; replacement text; r record; changed integer:=0;
begin
 -- Existing validation checks location, SKU, unit, expiry, unfinished receipt,
 -- whole-number packs, available quantities and shared reservations.
 definition:=pg_get_functiondef('md_supply.transfer_batch_rates(uuid,uuid,text,jsonb)'::regprocedure);
 previous:=$old$if kind<>'transfer' then raise exception 'Barang nonbuah tersedia untuk transfer toko';end if;$old$;
 replacement:=$new$if kind not in ('transfer','wholesale') then raise exception 'Jenis pengiriman barang tidak valid';end if; -- MD_WHOLESALE_UNITS_161$new$;
 if strpos(definition,replacement)=0 then
  if cardinality(string_to_array(definition,previous))<>2 then
   raise exception 'Validator barang keluar berbeda; patch 161 dibatalkan';
  end if;
  execute replace(definition,previous,replacement);
 end if;

 -- Extend the existing scoped sale projection, before downstream privacy gates.
 previous:=$old$x||jsonb_build_object('sourceType','wholesale','invoiceNo',o.invoice_no$old$;
 replacement:=$new$x||jsonb_build_object('lines',coalesce(x->'lines','[]'::jsonb)||md_supply.wholesale_unit_sale_lines(o),'sourceType','wholesale','invoiceNo',o.invoice_no$new$;
 for r in select p.oid::regprocedure signature from pg_catalog.pg_proc p
  join pg_catalog.pg_namespace n on n.oid=p.pronamespace
  where n.nspname='public' and p.proname like 'pos_read%'
 loop
  definition:=pg_get_functiondef(r.signature);
  if strpos(definition,replacement)>0 then changed:=changed+1;
  elsif strpos(definition,previous)>0 then
   if cardinality(string_to_array(definition,previous))<>2 then
    raise exception 'Proyeksi penjualan wholesale tidak tunggal';
   end if;
   execute replace(definition,previous,replacement);changed:=changed+1;
  end if;
 end loop;
 if changed<>1 then raise exception 'Proyeksi penjualan wholesale tidak ditemukan atau ganda';end if;

 definition:=pg_get_functiondef('public.pos_read()'::regprocedure);
 previous:=$old$s||jsonb_build_object('supplyEvents',supplier_events)$old$;
 replacement:=$new$s||jsonb_build_object('supplyEvents',supplier_events,'wholesaleUnitVersion',161)$new$;
 if strpos(definition,'''wholesaleUnitVersion'',161')=0 then
  if cardinality(string_to_array(definition,previous))<>2 then
   raise exception 'Pembaca aktif berbeda; versi wholesale 161 dibatalkan';
  end if;
  execute replace(definition,previous,replacement);
 end if;
end $migration$;

insert into public.md_pos_schema_versions(version) values(161) on conflict do nothing;
notify pgrst,'reload schema';
commit;
