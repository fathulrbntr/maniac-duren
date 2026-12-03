-- Fence pre-reset operations without deleting the device's pending journal.
-- Install after stock-opname-141. Installing does not reset or activate the fence.
begin;
set local lock_timeout = '5s';
select pg_catalog.pg_advisory_xact_lock(71031,1102);

create table if not exists md_supply.operation_epoch (
 singleton boolean primary key default true check (singleton),
 epoch uuid,
 reset_at timestamptz
);
alter table md_supply.operation_epoch enable row level security;
revoke all on md_supply.operation_epoch from public, anon, authenticated;
insert into md_supply.operation_epoch(singleton) values(true) on conflict do nothing;

-- Private helper: the lock is acquired before reading the fence. A reset uses the
-- same lock, so a request waiting behind the reset cannot enter with an old epoch.
create or replace function md_supply.require_operation_epoch(payload jsonb)
returns void language plpgsql set search_path = '' as $$
declare current_epoch uuid; checked text;
begin
 if auth.uid() is null then raise exception 'Login diperlukan'; end if;
 perform pg_catalog.pg_advisory_xact_lock(71031,1102);
 select epoch into current_epoch from md_supply.operation_epoch where singleton;
 if not found then raise exception 'Pengaman reset tidak tersedia'; end if;
 if current_epoch is null then return; end if;
 checked := current_epoch::text || ':' || auth.uid()::text;
 -- Only a validated outer RPC can set this transaction-local value. Existing
 -- trusted RPCs call each other with derived payloads; they remain in that epoch.
 if current_setting('md_pos.checked_operation_epoch',true) = checked then return; end if;
 if payload->>'dataEpoch' is distinct from current_epoch::text then
  raise exception using errcode = 'P0142',
   message = 'Data operasional sudah direset. Muat ulang untuk memakai data baru. Pengiriman sebelum reset tetap disimpan di perangkat dan tidak boleh dikirim kembali.';
 end if;
 perform set_config('md_pos.checked_operation_epoch',checked,true);
end $$;
revoke all on function md_supply.require_operation_epoch(jsonb) from public,anon,authenticated;

-- Preserve the established authorization/validation chains. Every supported
-- business write entry point gets the same fence, including the legacy sync RPC.
-- Renamed implementations are no longer callable through the Data API.
do $migration$
declare item record; fn regprocedure; previous_name text; arguments text; forward text; payload_position integer; auth_allowed boolean; service_allowed boolean;
begin
 for item in select * from (values
  ('pos_mutate','text,jsonb'),
  ('pos_mutate_027','text,jsonb'),
  ('pos_mutate_service','text,jsonb,uuid'),
  ('pos_cashier_mutate','text,jsonb'),
  ('pos_cashier_shift_mutate','text,jsonb'),
  ('pos_cash_deposit_mutate','text,jsonb'),
  ('pos_reject_mutate','text,jsonb'),
  ('pos_petty_mutate','text,jsonb'),
  ('pos_warehouse_mutate','text,jsonb'),
  ('pos_stock_opname_mutate','text,jsonb'),
  ('pos_menu_category_save','jsonb'),
  ('pos_payment_settings_save','jsonb'),
  ('pos_product_variants_save','jsonb'),
  ('pos_receive_shipment','jsonb'),
  ('pos_sync_order','jsonb')
 ) list(name,types) loop
  fn := to_regprocedure(format('public.%I(%s)',item.name,item.types));
  -- sync_order was an optional historical module. Other listed RPCs are required.
  if fn is null and item.name in ('pos_sync_order','pos_mutate_service') then continue; end if;
  if fn is null then raise exception 'RPC wajib untuk patch 142: %',item.name; end if;
  auth_allowed := has_function_privilege('authenticated',fn,'EXECUTE');
  service_allowed := has_function_privilege('service_role',fn,'EXECUTE');
  previous_name := item.name || '_before_epoch_142';
  if to_regprocedure(format('public.%I(%s)',previous_name,item.types)) is null then
   execute format('alter function public.%I(%s) rename to %I',item.name,item.types,previous_name);
  end if;
  fn := to_regprocedure(format('public.%I(%s)',previous_name,item.types));
  select pg_get_function_arguments(fn), array_position(proargnames,'payload')
   into arguments,payload_position from pg_proc where oid=fn;
  if payload_position is null then raise exception 'Payload RPC % tidak sesuai',item.name; end if;
  select string_agg('$'||i::text,',' order by i) into forward
   from generate_series(1,(select pronargs from pg_proc where oid=fn)) i;
  execute format('revoke all on function public.%I(%s) from public,anon,authenticated,service_role',previous_name,item.types);
  execute format($create$
   create or replace function public.%I(%s) returns jsonb
   language plpgsql security definer set search_path = '' as $body$
   begin
    perform md_supply.require_operation_epoch($%s);
    return public.%I(%s);
   end $body$
  $create$,item.name,arguments,payload_position,previous_name,forward);
  execute format('revoke all on function public.%I(%s) from public,anon,authenticated,service_role',item.name,item.types);
  if auth_allowed then execute format('grant execute on function public.%I(%s) to authenticated',item.name,item.types); end if;
  if service_allowed then execute format('grant execute on function public.%I(%s) to service_role',item.name,item.types); end if;
 end loop;
end $migration$;

do $migration$
begin
 if to_regprocedure('public.pos_read_before_epoch_142()') is null then
  alter function public.pos_read() rename to pos_read_before_epoch_142;
 end if;
end $migration$;
revoke all on function public.pos_read_before_epoch_142() from public,anon,authenticated;
create or replace function public.pos_read() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare result jsonb;
begin
 -- The retained reader applies existing active-account and store authorization.
 result := public.pos_read_before_epoch_142();
 return result || (select jsonb_build_object('dataEpoch',epoch,'dataResetAt',reset_at)
  from md_supply.operation_epoch where singleton);
end $$;
revoke all on function public.pos_read() from public,anon,authenticated;
grant execute on function public.pos_read() to authenticated;
commit;
