-- Apply after 166. Keep the read-only PostgREST entry scalar throughout execution.
begin;
set local lock_timeout='10s';
select pg_catalog.pg_advisory_xact_lock(71031,1102);

do $check$
begin
 if not exists(select from public.md_pos_schema_versions where version=166) then
  raise exception 'Pasang efisiensi pembacaan 166 sebelum pembaca snapshot 167';
 end if;
 if not exists(
  select from pg_catalog.pg_proc p join pg_catalog.pg_language l on l.oid=p.prolang
  where p.oid=to_regprocedure('public.pos_read_snapshot()')
    and p.prorettype='jsonb'::regtype and not p.proretset
    and p.provolatile='s' and not p.prosecdef
    and (
      (l.lanname='sql' and p.proconfig=array['search_path=""']
        and regexp_replace(p.prosrc,'[[:space:]]+','','g')='selectpublic.pos_read();')
      or
      (l.lanname='plpgsql' and p.proconfig=array['search_path=""','work_mem=16MB']
        and regexp_replace(p.prosrc,'[[:space:]]+','','g')='beginreturnpublic.pos_read();end;')
    )
 ) then
  raise exception 'Definisi pembaca snapshot berbeda, perbaikan 167 dibatalkan';
 end if;
end $check$;

-- A PL/pgSQL scalar return avoids the SQL function's materialized result.
-- Scope memory to this wrapper in case a nested executor needs a workspace.
-- CREATE OR REPLACE retains the existing owner and authenticated-only grants.
create or replace function public.pos_read_snapshot()
returns jsonb language plpgsql stable security invoker
set search_path='' set work_mem='16MB' as $body$
begin
 return public.pos_read();
end;
$body$;

insert into public.md_pos_schema_versions(version) values(167) on conflict do nothing;
notify pgrst,'reload schema';
commit;
