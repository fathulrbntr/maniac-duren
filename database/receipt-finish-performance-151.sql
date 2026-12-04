-- Build one final POS snapshot when completing a supplier receipt.
-- Apply after 150. Keeps the existing receipt, barcode, cost and retry engines.
begin;
set local lock_timeout = '10s';
select pg_catalog.pg_advisory_xact_lock(71031,1102);

do $$begin
 if not exists(select from public.md_pos_schema_versions where version=150) or
    to_regprocedure('md_supply.finish_receipt(md_supply.receipt_plans,uuid)') is null then
  raise exception 'Pasang patch sampai 150 sebelum perbaikan penerimaan 151';
 end if;
 if to_regprocedure('md_supply.finish_receipt_before_151(md_supply.receipt_plans,uuid)') is null then
  alter function md_supply.finish_receipt(md_supply.receipt_plans,uuid) rename to finish_receipt_before_151;
 end if;
 if to_regprocedure('public.pos_read_before_receipt_151()') is null then
  alter function public.pos_read() rename to pos_read_before_receipt_151;
 end if;
end $$;

-- Legacy shipment/line wrappers return full snapshots which finish_receipt
-- discards. Defer only these internal reads, scoped to this receipt and actor.
-- The outer warehouse RPC still validates permissions, epoch, revision and the
-- original operation payload, and returns its complete snapshot after posting.
create or replace function md_supply.finish_receipt(p md_supply.receipt_plans,eid uuid)
returns void language plpgsql set search_path='' as $$
declare previous_scope text:=current_setting('md_supply.receipt_snapshot_scope',true);
begin
 perform set_config('md_supply.receipt_snapshot_scope',p.id::text||':'||coalesce(auth.uid()::text,''),true);
 perform md_supply.finish_receipt_before_151(p,eid);
 perform set_config('md_supply.receipt_snapshot_scope',coalesce(previous_scope,''),true);
exception when others then
 perform set_config('md_supply.receipt_snapshot_scope',coalesce(previous_scope,''),true);
 raise;
end $$;

create or replace function public.pos_read() returns jsonb
language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is not null and
    nullif(current_setting('md_supply.receipt_snapshot_scope',true),'') =
    nullif(current_setting('md_supply.receipt_commit',true),'')||':'||auth.uid()::text then
  return '{}'::jsonb;
 end if;
 return public.pos_read_before_receipt_151();
end $$;

revoke all on function md_supply.finish_receipt(md_supply.receipt_plans,uuid),
 md_supply.finish_receipt_before_151(md_supply.receipt_plans,uuid),
 public.pos_read_before_receipt_151() from public,anon,authenticated,service_role;
revoke all on function public.pos_read() from public,anon,authenticated,service_role;
grant execute on function public.pos_read() to authenticated;
insert into public.md_pos_schema_versions(version) values(151) on conflict do nothing;
notify pgrst,'reload schema';
commit;
