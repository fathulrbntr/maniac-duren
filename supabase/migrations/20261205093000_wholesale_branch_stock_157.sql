-- 157. Expose wholesale orders in Transfer Stok and allow branch fulfillment.
-- Existing invoices retain their warehouse behavior. Wholesale stock is still
-- reserved and posted through the outbound invoice ledger.
begin;
set local lock_timeout='10s';
select pg_catalog.pg_advisory_xact_lock(71031,1102);

do $migration$
declare
  fn regprocedure := 'public.pos_warehouse_mutate_before_epoch_142(text,jsonb)'::regprocedure;
  crlf text := chr(13) || chr(10);
  definition text := replace(pg_get_functiondef(fn),crlf,chr(10));
  previous text := $old$perform md_supply.require_location(coalesce(o.source_id,(payload->>'storeId')::uuid),'dispatch','warehouse');$old$;
  replacement text := $new$if coalesce(o.kind,payload->>'kind')='wholesale' then
    perform md_supply.require_location(coalesce(o.source_id,(payload->>'storeId')::uuid),'stock','store');
  else
    perform md_supply.require_location(coalesce(o.source_id,(payload->>'storeId')::uuid),'dispatch','warehouse');
  end if;$new$;
begin
  previous:=replace(previous,crlf,chr(10));replacement:=replace(replacement,crlf,chr(10));
  if strpos(definition,replacement)=0 then
    if cardinality(string_to_array(definition,previous))<>2 then
      raise exception 'Definisi handler pos_warehouse_mutate tidak sesuai patch wholesale 157';
    end if;
    execute replace(definition,previous,replacement);
  end if;
end $migration$;

do $payment$
declare
  fn regprocedure := 'public.pos_warehouse_mutate_before_epoch_142(text,jsonb)'::regprocedure;
  crlf text := chr(13) || chr(10);
  definition text := replace(pg_get_functiondef(fn),crlf,chr(10));
  previous text := $old$elsif action='outbound_issue' then
   if o.status<>'ready' then raise exception 'Gudang harus menyelesaikan scan sebelum dokumen diterbitkan';end if;$old$;
  replacement text := $new$elsif action='outbound_issue' then
   if payload ? 'paymentMode' then
    if payload->>'paymentMode' not in ('paid','pending') then raise exception 'Pilih pembayaran langsung atau piutang';end if;
    update md_supply.outbound_orders set payment_mode=payload->>'paymentMode' where id=oid;
    select * into o from md_supply.outbound_orders where id=oid;
   end if;
   if o.status<>'ready' then raise exception 'Gudang harus menyelesaikan scan sebelum dokumen diterbitkan';end if;$new$;
begin
  previous:=replace(previous,crlf,chr(10));replacement:=replace(replacement,crlf,chr(10));
  if strpos(definition,replacement)=0 then
    if cardinality(string_to_array(definition,previous))<>2 then
      raise exception 'Definisi penerbitan invoice tidak sesuai patch wholesale 157';
    end if;
    execute replace(definition,previous,replacement);
  end if;
end $payment$;

do $projection$
declare
  r record;
  definition text;
  previous text := $old$where bo or public.pos_allowed('dispatch',o.source_id)$old$;
  replacement text := $new$where bo or public.pos_allowed('dispatch',o.source_id)
   or (o.kind='wholesale' and public.pos_allowed('stock',o.source_id))$new$;
  changed integer := 0;
begin
  for r in select p.oid::regprocedure as signature from pg_catalog.pg_proc p
    join pg_catalog.pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.proname like 'pos_read%'
  loop
    definition:=pg_get_functiondef(r.signature);
    if strpos(definition,replacement)>0 then changed:=changed+1;continue;end if;
    if strpos(definition,previous)>0 then
      execute replace(definition,previous,replacement);
      changed:=changed+1;
    end if;
  end loop;
  if changed=0 then raise exception 'Proyeksi invoice wholesale tidak ditemukan untuk patch 157';end if;
end $projection$;

insert into public.md_pos_schema_versions(version) values(157) on conflict do nothing;
notify pgrst,'reload schema';
commit;
