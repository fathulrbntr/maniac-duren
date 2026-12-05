-- Apply after 157. Keep the existing ledger, operation IDs and permission checks.
-- Branch wholesale is reported separately; this does not assign its collections
-- to a bank account, a cashier shift, or the branch's retail deposit obligation.
begin;
set local lock_timeout='10s';
select pg_catalog.pg_advisory_xact_lock(71031,1102);

do $migration$
declare rule record; definition text;
begin
 if not exists(select from public.md_pos_schema_versions where version=157) then
  raise exception 'Pasang patch wholesale 157 sebelum perbaikan 158';
 end if;
 for rule in select * from (values
  ('public.pos_warehouse_mutate_before_epoch_142(text,jsonb)'::regprocedure,
   $old$if action='outbound_save' and not exists(select 1 from md_supply.outbound_orders
   where id=coalesce((payload->>'orderId')::uuid,(payload->>'id')::uuid)) then$old$,
   $new$if action='outbound_save' and payload->>'kind' is distinct from 'wholesale'
   and not exists(select 1 from md_supply.outbound_orders
   where id=coalesce((payload->>'orderId')::uuid,(payload->>'id')::uuid)) then$new$),
  ('public.pos_warehouse_mutate_before_epoch_142(text,jsonb)'::regprocedure,
   $old$if coalesce(o.kind,payload->>'kind')='wholesale' then
    perform md_supply.require_location(coalesce(o.source_id,(payload->>'storeId')::uuid),'stock','store');
  else$old$,
   $new$if coalesce(o.kind,payload->>'kind')='wholesale'
   and (o.id is null or exists(select from public.md_pos_stores where id=o.source_id and location_type='store')) then
    perform md_supply.require_location(coalesce(o.source_id,(payload->>'storeId')::uuid),'stock','store');
  else$new$),
  ('public.pos_cash_flow_read(jsonb)'::regprocedure,
   $old$select o.id,o.kind,o.total,(o.issued_at at time zone 'Asia/Jakarta')::date issued,o.status
    from md_supply.outbound_orders o where o.invoice_no is not null
      and (outlet is null or o.target_id=outlet)$old$,
   $new$select o.id,
      case when o.kind='wholesale' and exists(select from public.md_pos_stores src where src.id=o.source_id and src.location_type='store')
       then 'branch_wholesale' else o.kind end kind,
      o.total,(o.issued_at at time zone 'Asia/Jakarta')::date issued,o.status
    from md_supply.outbound_orders o where o.invoice_no is not null
      and (outlet is null or o.target_id=outlet or (o.kind='wholesale' and o.source_id=outlet))$new$)
 ) changes(signature,previous,replacement)
 loop
  definition:=replace(pg_get_functiondef(rule.signature),chr(13)||chr(10),chr(10));
  if strpos(definition,rule.replacement)>0 then continue;end if;
  if cardinality(string_to_array(definition,rule.previous))<>2 then
   raise exception 'Definisi % tidak sesuai untuk perbaikan wholesale 158',rule.signature;
  end if;
  execute replace(definition,rule.previous,rule.replacement);
 end loop;
end $migration$;

insert into public.md_pos_schema_versions(version) values(158) on conflict do nothing;
notify pgrst,'reload schema';
commit;
