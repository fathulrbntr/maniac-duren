-- Apply after 155. Limit the higher workspace to the complete POS reader;
-- PostgreSQL restores the caller's work_mem on normal and exceptional exit.
-- This is a per-operation allowance, not a cap on total request memory.
begin;
set local lock_timeout='10s';
select pg_catalog.pg_advisory_xact_lock(71031,1102);

do $$
begin
 if not exists(select from public.md_pos_schema_versions where version=155) or
    to_regprocedure('public.pos_read_before_supply_performance_155()') is null then
  raise exception 'Pasang patch 155 sebelum pengaturan memori pembacaan 156';
 end if;
end $$;

-- ALTER retains the reader body, owner, SECURITY DEFINER, search_path and ACL.
-- No role/database default or statement timeout is changed. The API's outer
-- response aggregation keeps the caller's setting after this function returns.
alter function public.pos_read() set work_mem='16MB';

insert into public.md_pos_schema_versions(version) values(156) on conflict do nothing;
notify pgrst,'reload schema';
commit;
