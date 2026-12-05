-- Apply after 154. Keep complete supplier history while constructing it only
-- after the remaining feature readers have finished. No operational data change.
begin;
set local lock_timeout='10s';
select pg_catalog.pg_advisory_xact_lock(71031,1102);

do $$
declare definition text; original text;
begin
 if not exists(select from public.md_pos_schema_versions where version=154) or
    to_regprocedure('public.pos_read_before_112()') is null then
  raise exception 'Pasang patch 154 sebelum perbaikan pembacaan supplier 155';
 end if;
 definition:=pg_get_functiondef('public.pos_read_before_112()'::regprocedure);
 if position('MD_POS_SUPPLY_EVENTS_DEFERRED_155' in definition)=0 then
  original:=$original$'supplyEvents',coalesce((select jsonb_agg(jsonb_build_object('id',ev.id,'action',ev.action,'transferId',ev.transfer_id,'at',ev.at,'actor',(select name from public.md_pos_employees where user_id=ev.actor),'details',case when bo then ev.request else null end)) from md_supply.events ev where bo or ev.actor=auth.uid()),'[]')$original$;
  if cardinality(string_to_array(definition,original))<>2 then
   raise exception 'Pembaca riwayat supplier berbeda; perbaikan 155 dibatalkan';
  end if;
  if to_regprocedure('public.pos_read_supplier_events_before_155()') is null then
   execute replace(definition,'FUNCTION public.pos_read_before_112()',
    'FUNCTION public.pos_read_supplier_events_before_155()');
   revoke all on function public.pos_read_supplier_events_before_155()
    from public,anon,authenticated,service_role;
  end if;
  execute replace(definition,original,
   '''supplyEvents'',''[]''::jsonb /* MD_POS_SUPPLY_EVENTS_DEFERRED_155 */');
 end if;
 if to_regprocedure('public.pos_read_before_supply_performance_155()') is null then
  alter function public.pos_read() rename to pos_read_before_supply_performance_155;
 end if;
end $$;

create or replace function public.pos_read() returns jsonb
language plpgsql security definer set search_path='' as $$
declare s jsonb; bo boolean; actor_names jsonb; supplier_events jsonb;
begin
 s:=public.pos_read_before_supply_performance_155();
 -- Keep receipt 151's scoped internal reads empty, without querying history.
 if s='{}'::jsonb then return s;end if;
 bo:=public.pos_allowed('backoffice');
 -- Historic actor names include inactive employees, as in the original lookup.
 -- Unlinked employees cannot form null JSON keys; unknown actors remain null.
 select coalesce(jsonb_object_agg(e.user_id::text,e.name)
  filter(where e.user_id is not null),'{}'::jsonb) into actor_names
 from public.md_pos_employees e;
 -- Keep the original events scan and predicate. No new join, sort or limit can
 -- reorder, duplicate, remove or expose an event. Non-backoffice details remain
 -- null, so moving this after warehouse monetary redaction reveals no money.
 select coalesce(jsonb_agg(jsonb_build_object('id',ev.id,'action',ev.action,
  'transferId',ev.transfer_id,'at',ev.at,'actor',actor_names->>ev.actor::text,
  'details',case when bo then ev.request else null end)),'[]'::jsonb)
 into supplier_events
 from md_supply.events ev where bo or ev.actor=auth.uid();
 return s||jsonb_build_object('supplyEvents',supplier_events);
end $$;

revoke all on function public.pos_read_before_supply_performance_155(),
 public.pos_read_before_112() from public,anon,authenticated,service_role;
revoke all on function public.pos_read() from public,anon,authenticated,service_role;
grant execute on function public.pos_read() to authenticated;
insert into public.md_pos_schema_versions(version) values(155) on conflict do nothing;
notify pgrst,'reload schema';
commit;
