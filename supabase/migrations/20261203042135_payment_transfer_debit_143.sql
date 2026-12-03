-- PATCH 143: one Transfer choice; bank-specific choices belong to Debit.
-- Apply after operation-epoch-142 in production. Safe to rerun; no data reset.
-- Historical payment keys/labels and saved settings/audit payloads stay intact.
begin;
set local lock_timeout = '5s';
select pg_catalog.pg_advisory_xact_lock(71031,1102);

do $$begin
 if to_regprocedure('public.pos_payment_settings_save(jsonb)') is null or
    to_regprocedure('public.pos_payment_defaults()') is null then
  raise exception 'Pasang payment-methods-084.sql terlebih dahulu';
 end if;
end $$;

-- Do not rename Transfer BCA/etc.: sales, orders and shift entries reference
-- their immutable labels. Retired rows remain available for historical refunds.
update public.md_pos_payment_catalog set group_key='legacy_bank'
 where key in ('bca','bri','bni','mandiri','cimb','permata','bsi');
insert into public.md_pos_payment_catalog(key,group_key,label) values
 ('debit_bca','card','Debit BCA'),
 ('debit_bri','card','Debit BRI'),
 ('debit_bni','card','Debit BNI'),
 ('debit_mandiri','card','Debit Mandiri'),
 ('debit_cimb','card','Debit CIMB Niaga'),
 ('debit_permata','card','Debit Permata'),
 ('debit_bsi','card','Debit BSI')
 on conflict(key) do nothing;

-- Patch only the exact whitelist installed by 084. The stock, amount, retry,
-- authorization and epoch wrapper logic remains in the established engines.
do $$declare f record; old_list text; new_list text; definition text; begin
 select '('||string_agg(quote_literal(label),',' order by key)||')' into old_list
 from public.md_pos_payment_catalog where key in
 ('cash','qris','transfer','bca','bri','bni','mandiri','cimb','permata','bsi',
  'debit','credit','gopay','ovo','dana','shopeepay','linkaja','shopee',
  'tokopedia','tiktok','lazada','marketplace_other','gofood','grabfood','shopeefood');
 select '('||string_agg(quote_literal(label),',' order by key)||')' into new_list
 from public.md_pos_payment_catalog;
 for f in select p.oid from pg_catalog.pg_proc p
  join pg_catalog.pg_namespace n on n.oid=p.pronamespace
  where n.nspname='public' and
   (p.proname like 'pos_mutate%' or p.proname like 'pos_cashier_mutate%') and
   position(old_list in p.prosrc)>0
 loop
  definition:=pg_get_functiondef(f.oid);
  execute replace(definition,old_list,new_list);
 end loop;
end $$;

create or replace function public.pos_payment_defaults() returns jsonb
language sql immutable set search_path='' as $$
 select jsonb_build_object(
  'groups','{"cash":true,"qris":true,"bank":true,"card":false,"ewallet":false,"ecommerce":false,"delivery":false}'::jsonb,
  'methods',(select jsonb_object_agg(key,jsonb_build_object(
   'enabled',not (key like 'debit\_%' escape '\'),
   'bank','','accountName','','accountNumber','','note',''))
   from unnest(array['cash','qris','transfer','debit','credit',
    'debit_bca','debit_bri','debit_bni','debit_mandiri','debit_cimb','debit_permata','debit_bsi',
    'gopay','ovo','dana','shopeepay','linkaja','shopee','tokopedia','tiktok',
    'lazada','marketplace_other','gofood','grabfood','shopeefood']) key));
$$;

-- Read-time projection preserves the original row and exact retry payload.
-- A previously enabled bank-specific transfer keeps generic Transfer available;
-- it never enables Debit or moves an old bank account into a debit setting.
create or replace function public.pos_payment_config_143(config jsonb) returns jsonb
language plpgsql immutable set search_path='' as $$
declare result jsonb:=public.pos_payment_defaults(); key text;
begin
 if config is null then return result; end if;
 for key in select jsonb_object_keys(result->'groups') loop
  if jsonb_typeof(config->'groups'->key)='boolean' then
   result:=jsonb_set(result,array['groups',key],config->'groups'->key);
  end if;
 end loop;
 for key in select jsonb_object_keys(result->'methods') loop
  if jsonb_typeof(config->'methods'->key)='object' then
   result:=jsonb_set(result,array['methods',key],
    (result->'methods'->key)||(config->'methods'->key));
  end if;
 end loop;
 if exists(select 1 from unnest(array['bca','bri','bni','mandiri','cimb','permata','bsi']) legacy
  where config->'methods'->legacy->'enabled'='true'::jsonb) then
  result:=jsonb_set(result,'{methods,transfer,enabled}','true'::jsonb);
 end if;
 return result;
end $$;

create or replace function public.pos_payment_enabled(outlet uuid,method text)
returns boolean language sql stable set search_path='' as $$
 select coalesce((select (cfg->'groups'->>c.group_key)::boolean and
  (cfg->'methods'->c.key->>'enabled')::boolean
 from public.md_pos_payment_catalog c
 cross join lateral(select public.pos_payment_config_143(
  (select config from public.md_pos_payment_settings where store_id=outlet)) cfg) s
 where c.label=method and c.group_key<>'legacy_bank'),false);
$$;

-- Update the retained settings implementation, never the public epoch guard.
-- Committed requests are deduplicated before the new config-shape check, so a
-- response lost during deployment can still be recovered using its original ID.
do $migration$
declare fn regprocedure; definition text; old_loop text; new_loop text;
 old_check text; new_check text;
begin
 fn:=coalesce(to_regprocedure('public.pos_payment_settings_save_before_epoch_142(jsonb)'),
  to_regprocedure('public.pos_payment_settings_save(jsonb)'));
 definition:=pg_get_functiondef(fn);
 old_loop:='for c in select * from public.md_pos_payment_catalog loop';
 new_loop:='for c in select * from public.md_pos_payment_catalog where group_key<>''legacy_bank'' loop';
 old_check:='if cfg-array[''groups'',''methods'']<>''{}''::jsonb then raise exception ''Pengaturan tidak dikenal'';end if;';
 new_check:=$check$
 if exists(select 1 from jsonb_object_keys(cfg->'methods') key
  where key in ('bca','bri','bni','mandiri','cimb','permata','bsi')) or
  not ((cfg->'methods') ?& array['debit_bca','debit_bri','debit_bni','debit_mandiri','debit_cimb','debit_permata','debit_bsi']) then
  raise exception 'Pilihan pembayaran diperbarui. Muat ulang sebelum menyimpan.';
 end if;
 $check$||old_check;
 if position(new_loop in definition)=0 then
  if position(old_loop in definition)=0 or position(old_check in definition)=0 then
   raise exception 'Implementasi pengaturan pembayaran tidak sesuai patch 143';
  end if;
  execute replace(replace(definition,old_loop,new_loop),old_check,new_check);
 end if;
end $migration$;

do $$begin
 if to_regprocedure('public.pos_read_before_143()') is null then
  alter function public.pos_read() rename to pos_read_before_143;
 end if;
end $$;
create or replace function public.pos_read() returns jsonb
language plpgsql security definer set search_path='' as $$
declare result jsonb;
begin
 -- The retained chain owns account/store access and the active operation epoch.
 result:=public.pos_read_before_143();
 return result||jsonb_build_object('paymentMethodsVersion',143,
  'paymentSettings',coalesce((select jsonb_agg(entry||jsonb_build_object(
   'config',public.pos_payment_config_143(entry->'config')) order by ordinal)
   from jsonb_array_elements(result->'paymentSettings') with ordinality item(entry,ordinal)),'[]'::jsonb));
end $$;
revoke all on function public.pos_payment_defaults(),public.pos_payment_config_143(jsonb),
 public.pos_payment_enabled(uuid,text),public.pos_read_before_143()
 from public,anon,authenticated,service_role;
revoke all on function public.pos_read() from public,anon,authenticated;
grant execute on function public.pos_read() to authenticated;
insert into public.md_pos_schema_versions(version) values(143) on conflict do nothing;
notify pgrst,'reload schema';
commit;
