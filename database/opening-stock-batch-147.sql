-- Multiple opening lots with one atomic commit and one POS snapshot.
begin;
set local lock_timeout = '10s';
select pg_catalog.pg_advisory_xact_lock(71031,1102);

-- Retain the installed single-lot validation, inventory and journal writer.
-- Both entry points run this same body, without rebuilding the POS for each SKU.
do $migration$
declare body text; snapshot_return constant text := 'return public.pos_read();';
begin
 if to_regprocedure('md_supply.write_opening_stock(text,jsonb)') is null then
  select prosrc into strict body from pg_catalog.pg_proc
   where oid='public.pos_opening_stock_mutate(text,jsonb)'::regprocedure;
  if cardinality(string_to_array(body,snapshot_return)) <> 3 then
   raise exception 'Versi fungsi stok awal belum sesuai untuk input banyak produk';
  end if;
  execute format('create function md_supply.write_opening_stock(action text,payload jsonb)
   returns void language plpgsql set search_path=%L as %L','',replace(body,snapshot_return,'return;'));
 end if;
 if to_regprocedure('md_supply.opening_stock_json_before_147(md_supply.opening_stocks)') is null then
  alter function md_supply.opening_stock_json(md_supply.opening_stocks) rename to opening_stock_json_before_147;
 end if;
 if to_regprocedure('public.pos_read_before_147()') is null then
  alter function public.pos_read() rename to pos_read_before_147;
 end if;
end $migration$;

-- Only the first lot needs the ordered list of saved IDs for retry and reconciliation.
create or replace function md_supply.opening_stock_json(o md_supply.opening_stocks)
returns jsonb language sql stable set search_path='' as $$
 select md_supply.opening_stock_json_before_147(o) ||
  coalesce((select jsonb_build_object('batchIds',ev.details->'openingBatchIds')
   from public.md_pos_events ev where ev.id=o.id and ev.details ? 'openingBatchIds'),'{}'::jsonb)
$$;

create or replace function public.pos_opening_stock_mutate(action text,payload jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 request_id uuid; item_id uuid; saved_ids jsonb; new_ids uuid[] := '{}';
 item jsonb; shared_fields jsonb; position integer := 0;
begin
 if action is distinct from 'opening_stock_create_many' then
  perform md_supply.write_opening_stock(action,payload);
  return public.pos_read();
 end if;
 perform md_supply.require_operation_epoch(payload);
 perform public.pos_require('backoffice');
 perform public.pos_require('finance');
 perform md_supply.require_location((payload->>'storeId')::uuid,'stock');
 if jsonb_typeof(payload) is distinct from 'object'
  or payload-array['id','storeId','date','lines','dataEpoch'] <> '{}'::jsonb then
  raise exception 'Isian stok awal tidak dikenal';
 end if;
 if jsonb_typeof(payload->'lines') is distinct from 'array' or jsonb_array_length(payload->'lines') < 2 then
  raise exception 'Isi minimal dua produk untuk pencatatan bersama';
 end if;
 request_id := (payload->>'id')::uuid;
 if request_id is null then raise exception 'ID operasi wajib'; end if;
 perform pg_catalog.pg_advisory_xact_lock(71031,1102);
 select details->'openingBatchIds' into saved_ids from public.md_pos_events where id=request_id;
 if found and (saved_ids is null or jsonb_array_length(saved_ids) <> jsonb_array_length(payload->'lines')) then
  raise exception 'ID operasi sudah digunakan untuk isi berbeda';
 end if;
 shared_fields := payload - 'id' - 'lines';
 for item in select jsonb_array_elements(payload->'lines') loop
  position := position + 1;
  begin
   if jsonb_typeof(item) is distinct from 'object' or
    item-array['productId','supplierId','costUnit','unitCost','qty','barcodes','note'] <> '{}'::jsonb then
    raise exception 'Isian produk stok awal tidak dikenal';
   end if;
   item_id := case when saved_ids is not null then (saved_ids->>(position-1))::uuid
                   when position=1 then request_id else gen_random_uuid() end;
   perform md_supply.write_opening_stock('opening_stock_create',
    item || shared_fields || jsonb_build_object('id',item_id));
   new_ids := array_append(new_ids,item_id);
  exception when others then
   raise exception using errcode=sqlstate,message=format('Produk %s · %s',position,sqlerrm);
  end;
 end loop;
 if saved_ids is null then
  update public.md_pos_events set details=details || jsonb_build_object('openingBatchIds',new_ids)
   where id=request_id;
 end if;
 return public.pos_read();
end $$;

create or replace function public.pos_read() returns jsonb
language sql security definer set search_path='' as $$
 select public.pos_read_before_147() || jsonb_build_object('openingStockBatchVersion',147)
$$;
revoke all on function md_supply.write_opening_stock(text,jsonb),
 md_supply.opening_stock_json(md_supply.opening_stocks),md_supply.opening_stock_json_before_147(md_supply.opening_stocks),
 public.pos_read_before_147() from public,anon,authenticated,service_role;
revoke all on function public.pos_read(), public.pos_opening_stock_mutate(text,jsonb) from public,anon;
grant execute on function public.pos_read(), public.pos_opening_stock_mutate(text,jsonb) to authenticated;

insert into public.md_pos_schema_versions(version) values(147) on conflict do nothing;
notify pgrst,'reload schema';
commit;
