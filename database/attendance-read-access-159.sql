-- 159. Keep attendance-only accounts from receiving operational records.
-- Apply after 158. Alter the existing reader in place; retain its settings,
-- caller authorization and receipt-scoped suppression. No operational writes.
begin;
set local lock_timeout='10s';
select pg_catalog.pg_advisory_xact_lock(71031,1102);

do $check$
begin
 if not exists(select from public.md_pos_schema_versions where version=158) then
  raise exception 'Pasang perbaikan wholesale 158 sebelum pembatasan pembacaan 159';
 end if;
end $check$;

create or replace function md_supply.attendance_only_state(state jsonb)
returns jsonb language plpgsql stable set search_path='' as $body$
declare permission text; result jsonb;
begin
 if state='{}'::jsonb then return state;end if;
 -- Extra operational grants on a staff account are legitimate. Resolve them
 -- through the same server authority as mutations, never a client role flag.
 foreach permission in array array[
  'backoffice','stock','viewStock','produce','waste','sell','kitchen',
  'reports','finance','trace','master','employees','cancel','receive',
  'dispatch','serve','cut'
 ] loop
  if public.pos_allowed(permission) then return state;end if;
 end loop;
 -- Keep the existing response shape for clients. Unknown feature data is empty
 -- by default; only session/attendance data and numeric capability versions stay.
 select coalesce(jsonb_object_agg(x.key,case
  when x.key=any(array[
   'me','access','stores','employees','attendance','workHours',
   'dataEpoch','dataResetAt'
  ]) or (x.key ~ 'Version$' and jsonb_typeof(x.value)='number') then x.value
  when x.key='people' then jsonb_build_array(jsonb_build_object(
   'id',state->'me'->'id','name',state->'me'->'name'))
  when x.key='events' then coalesce((
   select jsonb_agg(jsonb_build_object('id',e.item->'id','action',e.item->'action') order by e.n)
   from jsonb_array_elements(x.value) with ordinality e(item,n)
   where e.item->>'action' in ('attendance_in','attendance_out')
  ),'[]'::jsonb)
  when jsonb_typeof(x.value)='array' then '[]'::jsonb
  when jsonb_typeof(x.value)='object' then '{}'::jsonb
  when jsonb_typeof(x.value)='boolean' then 'false'::jsonb
  when jsonb_typeof(x.value)='number' then '0'::jsonb
  when jsonb_typeof(x.value)='string' then '""'::jsonb
  else 'null'::jsonb
 end),'{}'::jsonb) into result from jsonb_each(state) x;
 return result;
end $body$;

revoke all on function md_supply.attendance_only_state(jsonb)
 from public,anon,authenticated,service_role;

do $migration$
declare
 definition text:=pg_get_functiondef('public.pos_read()'::regprocedure);
 original text:=$original$return s||jsonb_build_object('supplyEvents',supplier_events);$original$;
 replacement text:=$replacement$-- MD_POS_READ_ACCESS_159
 return md_supply.attendance_only_state(s||jsonb_build_object('supplyEvents',supplier_events));$replacement$;
begin
 if position('MD_POS_READ_ACCESS_159' in definition)>0 then return;end if;
 if cardinality(string_to_array(definition,original))<>2 then
  raise exception 'Definisi pembacaan POS berbeda; pembatasan akses 159 dibatalkan';
 end if;
 execute replace(definition,original,replacement);
end $migration$;

-- The attendance implementation was renamed to pos_mutate_v16, but its replay
-- predicate still qualifies action with the old function name. Positional
-- arguments survive historical renames and retain payload + actor validation.
do $attendance_retry$
declare
 definition text:=pg_get_functiondef('public.pos_mutate_v16(text,jsonb)'::regprocedure);
 original text:='ev.action=pos_mutate.action and ev.payload=$2 and actor=auth.uid()';
 replacement text:='ev.action=$1 and ev.payload=$2 and actor=auth.uid() /* MD_POS_ATTENDANCE_RETRY_159 */';
begin
 if position('MD_POS_ATTENDANCE_RETRY_159' in definition)>0 then return;end if;
 if cardinality(string_to_array(definition,original))<>2 then
  raise exception 'Definisi pengiriman ulang absensi berbeda; perbaikan 159 dibatalkan';
 end if;
 execute replace(definition,original,replacement);
end $attendance_retry$;

-- This metadata table has no browser reads/writes. Its leftover default
-- TRUNCATE/REFERENCES/TRIGGER grants are unnecessary, even with RLS enabled.
revoke all on table public.md_pos_schema_versions from public,anon,authenticated;
insert into public.md_pos_schema_versions(version) values(159) on conflict do nothing;
notify pgrst,'reload schema';
commit;
