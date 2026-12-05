-- Keep the complete authorized POS response while avoiding repeated JSON work.
-- Apply after 153. Does not modify stock, transactions, photos or permissions.
begin;
set local lock_timeout = '10s';
select pg_catalog.pg_advisory_xact_lock(71031,1102);

do $$
declare definition text; permission text; original text; replacement text;
begin
 if not exists(select from public.md_pos_schema_versions where version=153) or
    to_regprocedure('public.pos_read_before_105()') is null or
    to_regprocedure('public.pos_read_before_054()') is null then
  raise exception 'Pasang patch sampai 153 sebelum perbaikan pembacaan 154';
 end if;
 if to_regprocedure('public.pos_read_before_performance_154()') is null then
  alter function public.pos_read() rename to pos_read_before_performance_154;
 end if;

 -- The production 040 photo wrapper now sits inside many later feature
 -- wrappers. Keep it in the chain, but hydrate only after those wrappers finish.
 definition:=pg_get_functiondef('public.pos_read_before_054()'::regprocedure);
 if position('MD_POS_PHOTO_FIX_040' in definition)>0 then
  if to_regprocedure('public.pos_read_photos_before_154()') is null then
   execute replace(definition,'FUNCTION public.pos_read_before_054()',
    'FUNCTION public.pos_read_photos_before_154()');
   revoke all on function public.pos_read_photos_before_154()
    from public,anon,authenticated,service_role;
  end if;
  execute $definition$
   create or replace function public.pos_read_before_054() returns jsonb
   language plpgsql security definer set search_path='' as $body$
   -- MD_POS_PHOTOS_DEFERRED_154: the public reader restores authorized photos.
   begin return public.pos_read_compact_040();end
   $body$
  $definition$;
 elsif position('MD_POS_PHOTOS_DEFERRED_154' in definition)=0 and
       to_regprocedure('public.pos_read_compact_040()') is not null then
  raise exception 'Rantai foto pembacaan berbeda; perbaikan 154 dibatalkan';
 end if;

 -- Support fixtures/installations without the optional 040 photo fix as well.
 -- Validate the known expressions so schema drift cannot silently drop fields.
 definition:=pg_get_functiondef('public.pos_read_v8()'::regprocedure);
 if position('''photo'',photo' in definition)>0 then
  execute replace(definition,'''photo'',photo','''photo'',null::text');
 elsif position('''photo'',null::text' in definition)=0 then
  raise exception 'Pembaca foto produk berbeda; perbaikan 154 dibatalkan';
 end if;
 definition:=pg_get_functiondef('public.pos_read_v10()'::regprocedure);
 if position('jsonb_agg(to_jsonb(x)) from public.md_pos_employees x' in definition)>0 then
  execute replace(definition,
   'jsonb_agg(to_jsonb(x)) from public.md_pos_employees x',
   'jsonb_agg(to_jsonb(x)-''profile_photo'') from public.md_pos_employees x');
 elsif position('jsonb_agg(to_jsonb(x)-''profile_photo'') from public.md_pos_employees x' in definition)=0 then
  raise exception 'Pembaca foto karyawan berbeda; perbaikan 154 dibatalkan';
 end if;

 -- Authorize each permission/store pair once for this invocation. The old
 -- reader queried the same employee for every order, event and ledger row.
 -- This local value comes only from pos_allowed; there is no client-writable
 -- setting, cross-request cache or duplicate implementation of authorization.
 definition:=pg_get_functiondef('public.pos_read_v10()'::regprocedure);
 if position('MD_POS_READ_PERMISSIONS_154' in definition)=0 then
  original:='declare s jsonb;e public.md_pos_employees%rowtype;k text;v jsonb;begin';
  if position(original in definition)=0 or position('s:=public.pos_read_v8();' in definition)=0 then
   raise exception 'Rantai izin pembacaan berbeda; perbaikan 154 dibatalkan';
  end if;
  definition:=replace(definition,original,
   'declare s jsonb;e public.md_pos_employees%rowtype;k text;v jsonb;permission_by_store jsonb;begin');
  definition:=replace(definition,'s:=public.pos_read_v8();',$permissions$
   s:=public.pos_read_v8();
   -- MD_POS_READ_PERMISSIONS_154
   select jsonb_object_agg(coalesce(st.id::text,'')||':'||p,
    public.pos_allowed(p,st.id)) into permission_by_store
   from (select id from public.md_pos_stores union all select null::uuid) st
   cross join unnest(array['sell','kitchen','reports','trace','finance']) p;
  $permissions$);
  foreach permission in array array['sell','kitchen','reports','trace','finance'] loop
   original:='public.pos_allowed('||quote_literal(permission)||',x.store_id)';
   replacement:='coalesce((permission_by_store->>(coalesce(x.store_id::text,'''')||'||quote_literal(':'||permission)||'))::boolean,false)';
   if position(original in definition)=0 then
    raise exception 'Pemeriksaan izin % tidak ditemukan; perbaikan 154 dibatalkan',permission;
   end if;
   definition:=replace(definition,original,replacement);
  end loop;
  original:='public.pos_allowed(''finance'',l.store_id)';
  if position(original in definition)=0 then
   raise exception 'Pemeriksaan biaya batch tidak ditemukan; perbaikan 154 dibatalkan';
  end if;
  definition:=replace(definition,original,
   'coalesce((permission_by_store->>(coalesce(l.store_id::text,'''')||'':finance''))::boolean,false)');
  execute definition;
 end if;
end $$;

-- The prior reader rescanned s->lots for each fruit unit. On an owner response
-- this repeatedly parsed the large JSON, including employee/product images.
-- Materialize exactly the authorized lot IDs once and use the existing lot index.
create or replace function public.pos_read_before_105() returns jsonb
language plpgsql security definer set search_path='' as $$
declare s jsonb; visible_lots uuid[];
begin
 s:=public.pos_read_before_101();
 select coalesce(array_agg((l->>'id')::uuid),'{}'::uuid[]) into visible_lots
 from jsonb_array_elements(s->'lots') l;
 return s||jsonb_build_object('fruitTrackingVersion',101,'fruitUnits',coalesce((
  select jsonb_agg(jsonb_build_object('barcode',u.barcode,'productId',u.product_id,
   'receiptLotId',u.receipt_lot_id,'lotId',u.lot_id,'storeId',u.store_id,
   'grams',u.grams,'status',u.status,'lastEvent',u.last_event) order by u.barcode)
  from public.md_pos_fruit_units u where u.lot_id=any(visible_lots)
 ),'[]'::jsonb));
end $$;

-- Preserve 114 + 153's warehouse redaction while avoiding one object copy per
-- key and a PL/pgSQL call for every scalar. Array order and nulls are retained.
create or replace function md_supply.hide_money(v jsonb) returns jsonb
language plpgsql immutable set search_path='' as $$
declare result jsonb;
begin
 if jsonb_typeof(v)='object' then
  select coalesce(jsonb_object_agg(x.key,
   case when jsonb_typeof(x.value) in ('object','array')
    then md_supply.hide_money(x.value) else x.value end),'{}'::jsonb)
  into result
  from jsonb_each(v) x
  where not (x.key ~* '(cost|price|paid|payment|revenue|margin|profit|subtotal|discount|shipping|freight)'
   or x.key in ('total','change','money','consumption','cash_rounding','cash_rounding_rule'));
  return result;
 elsif jsonb_typeof(v)='array' then
  select coalesce(jsonb_agg(
   case when jsonb_typeof(x.value) in ('object','array')
    then md_supply.hide_money(x.value) else x.value end order by x.n),'[]'::jsonb)
  into result
  from jsonb_array_elements(v) with ordinality x(value,n);
  return result;
 end if;
 return v;
end$$;

create or replace function public.pos_read() returns jsonb
language plpgsql security definer set search_path='' as $$
declare s jsonb; products jsonb; employees jsonb;
begin
 s:=public.pos_read_before_performance_154();
 -- Preserve 151's receipt-scoped suppression, including all later wrappers.
 if s='{}'::jsonb then return s;end if;
 -- Reattach only IDs already authorized by the entire feature chain. Keep array
 -- order, null photo fields and every existing metadata field exactly as before.
 select coalesce(jsonb_agg(x.item||jsonb_build_object('photo',p.photo) order by x.n),'[]'::jsonb)
 into products
 from jsonb_array_elements(coalesce(s->'products','[]'::jsonb)) with ordinality x(item,n)
 left join public.md_pos_products p on p.id=(x.item->>'id')::uuid;
 select coalesce(jsonb_agg(x.item||jsonb_build_object('profile_photo',e.profile_photo) order by x.n),'[]'::jsonb)
 into employees
 from jsonb_array_elements(coalesce(s->'employees','[]'::jsonb)) with ordinality x(item,n)
 left join public.md_pos_employees e on e.id=(x.item->>'id')::uuid;
 return s||jsonb_build_object('products',products,'employees',employees);
end $$;

revoke all on function public.pos_read_before_performance_154(),
 public.pos_read_before_054(),public.pos_read_before_105()
 from public,anon,authenticated,service_role;
revoke all on function public.pos_read() from public,anon,authenticated,service_role;
grant execute on function public.pos_read() to authenticated;
insert into public.md_pos_schema_versions(version) values(154) on conflict do nothing;
notify pgrst,'reload schema';
commit;
