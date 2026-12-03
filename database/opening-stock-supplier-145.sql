-- Correct opening-stock attribution, leaving completed transaction snapshots intact.
begin;
set local lock_timeout = '10s';
select pg_catalog.pg_advisory_xact_lock(71031,1102);

alter table md_supply.opening_stocks add column if not exists supplier_edits jsonb
 not null default '[]'::jsonb;

do $$begin
 if to_regprocedure('public.pos_read_before_145()') is null then
  alter function public.pos_read() rename to pos_read_before_145;
 end if;
end $$;

create or replace function public.pos_read() returns jsonb
language plpgsql security definer set search_path='' as $$
declare result jsonb;
begin
 result := public.pos_read_before_145();
 -- Only decorate records already visible to the signed-in employee. A destination
 -- cashier can verify the origin even when the original lot is in another store.
 result := jsonb_set(result,'{fruitUnits}',coalesce((select jsonb_agg(
   case when o.id is null then item else item || jsonb_build_object('openingStockId',o.id) end order by n)
   from jsonb_array_elements(result->'fruitUnits') with ordinality units(item,n)
   left join md_supply.opening_stocks o on o.id=(item->>'receiptLotId')::uuid and o.status='posted'),'[]'::jsonb));
 return jsonb_set(result,'{openingStocks}',coalesce((select jsonb_agg(
   item || jsonb_build_object('supplierEdits',o.supplier_edits) order by n)
   from jsonb_array_elements(result->'openingStocks') with ordinality rows(item,n)
   join md_supply.opening_stocks o on o.id=(item->>'id')::uuid),'[]'::jsonb));
end $$;
revoke all on function public.pos_read_before_145() from public,anon,authenticated,service_role;
revoke all on function public.pos_read() from public,anon;
grant execute on function public.pos_read() to authenticated;

create or replace function public.pos_opening_supplier_mutate(action text,payload jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 rec md_supply.opening_stocks%rowtype;
 ev public.md_pos_events%rowtype;
 eid uuid; employee uuid; supplier uuid; change jsonb;
begin
 perform md_supply.require_operation_epoch(payload);
 perform public.pos_require('backoffice');
 perform public.pos_require('finance');
 select id into strict employee from public.md_pos_employees
 where user_id=auth.uid() and active and role in ('owner','admin');
 if action is distinct from 'opening_stock_supplier' or jsonb_typeof(payload) is distinct from 'object'
  or not (payload ?& array['id','openingId','supplierId','expectedSupplierRevision'])
  or payload - array['id','openingId','supplierId','expectedSupplierRevision','dataEpoch'] <> '{}'::jsonb
 then raise exception 'Isian koreksi supplier tidak valid';end if;
 eid := (payload->>'id')::uuid;
 supplier := (payload->>'supplierId')::uuid;
 if eid is null then raise exception 'ID operasi wajib';end if;
 perform pg_catalog.pg_advisory_xact_lock(71031,1102);
 select * into strict rec from md_supply.opening_stocks where id=(payload->>'openingId')::uuid for update;
 perform md_supply.require_location(rec.store_id,'stock');
 select * into ev from public.md_pos_events where id=eid;
 if found then
  if ev.actor is distinct from auth.uid() or ev.action<>action or ev.payload is distinct from payload then
   raise exception 'ID operasi sudah digunakan untuk isi berbeda';end if;
  return public.pos_read();
 end if;
 if rec.status<>'posted' then raise exception 'Stok awal sudah dibatalkan';end if;
 if (payload->>'expectedSupplierRevision')::integer is distinct from jsonb_array_length(rec.supplier_edits) then
  raise exception 'Supplier sudah berubah. Buka kembali detail batch.';end if;
 if supplier is not null and not exists(select from public.md_pos_suppliers where id=supplier) then
  raise exception 'Supplier tidak ditemukan';end if;
 if supplier is not distinct from rec.supplier_id then raise exception 'Pilih supplier yang berbeda';end if;
 change := jsonb_build_object('id',eid,'openingId',rec.id,'previousSupplierId',rec.supplier_id,
   'supplierId',supplier,'employeeId',employee,'at',now());
 insert into public.md_pos_events(id,action,store_id,actor,employee_id,business_date,payload,details)
 values(eid,action,rec.store_id,auth.uid(),employee,(now() at time zone 'Asia/Jakarta')::date,payload,change);
 -- Transfers share the stock-operation lock above. Apply the correction to the
 -- source and its derived stock lots, keeping sales, notes and journals as issued.
 if rec.kind='fruit' then
  with recursive family(id) as (
   select rec.id union select l.id from public.md_pos_lots l join family f on l.source_lot_id=f.id
  ) update public.md_pos_lots set supplier_id=supplier where id in (select id from family);
 else
  with recursive family(id) as (
   select rec.id union select l.id from public.md_pos_unit_lots l join family f on l.transfer_source_id=f.id
  ) update public.md_pos_unit_lots set supplier_id=supplier where id in (select id from family);
 end if;
 update md_supply.opening_stocks set supplier_id=supplier,supplier_edits=supplier_edits || jsonb_build_array(change)
 where id=rec.id;
 return public.pos_read();
end $$;
revoke all on function public.pos_opening_supplier_mutate(text,jsonb) from public,anon,service_role;
grant execute on function public.pos_opening_supplier_mutate(text,jsonb) to authenticated;
insert into public.md_pos_schema_versions(version) values(145) on conflict do nothing;
notify pgrst,'reload schema';
commit;
