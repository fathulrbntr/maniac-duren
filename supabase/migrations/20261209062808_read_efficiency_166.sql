-- Apply after 165. Keep the complete snapshot and add a lightweight poll revision.
begin;
set local lock_timeout='10s';
select pg_catalog.pg_advisory_xact_lock(71031,1102);

do $install$
declare
 reader regprocedure:='public.pos_read()'::regprocedure;
 photo_reader regprocedure:='public.pos_read_before_supply_performance_155()'::regprocedure;
 definition text; rule record;
begin
 if not exists(select from public.md_pos_schema_versions where version=165) then
  raise exception 'Pasang estimasi wholesale 165 sebelum efisiensi pembacaan 166';
 end if;

 -- Keep large arrays out of the checkout metadata merge and hydrate authorized
 -- photos in the same merge that attaches supplier history. The receipt guard
 -- and attendance-only projection still work on the same final shape.
 for rule in select * from (values
  (photo_reader,
   $old$declare s jsonb; products jsonb; employees jsonb;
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
end $old$,
   $new$begin
 -- MD_POS_PHOTOS_FINAL_166
 return public.pos_read_before_performance_154();
end $new$),
  (reader,$old$declare s jsonb; bo boolean; actor_names jsonb; supplier_events jsonb;$old$,
   $new$declare s jsonb; bo boolean; actor_names jsonb; supplier_events jsonb; products jsonb; employees jsonb;$new$),
  (reader,
   $old$return md_supply.attendance_only_state(md_supply.checkout_online_state(s||jsonb_build_object('supplyEvents',supplier_events,'wholesaleUnitVersion',161,'wholesaleDepositVersion',162,'wholesaleScanVersion',163,'wholesaleApprovalVersion',164,'wholesaleEstimateVersion',165)));$old$,
   $new$select coalesce(jsonb_agg(x.item||jsonb_build_object('photo',p.photo) order by x.n),'[]'::jsonb)
 into products
 from jsonb_array_elements(coalesce(s->'products','[]'::jsonb)) with ordinality x(item,n)
 left join public.md_pos_products p on p.id=(x.item->>'id')::uuid;
 select coalesce(jsonb_agg(x.item||jsonb_build_object('profile_photo',e.profile_photo) order by x.n),'[]'::jsonb)
 into employees
 from jsonb_array_elements(coalesce(s->'employees','[]'::jsonb)) with ordinality x(item,n)
 left join public.md_pos_employees e on e.id=(x.item->>'id')::uuid;
 return md_supply.attendance_only_state(md_supply.checkout_online_state(s)||jsonb_build_object(
  'products',products,'employees',employees,'supplyEvents',supplier_events,
  'wholesaleUnitVersion',161,'wholesaleDepositVersion',162,'wholesaleScanVersion',163,
  'wholesaleApprovalVersion',164,'wholesaleEstimateVersion',165,'readRevisionVersion',166));$new$)
 ) changes(signature,previous,replacement)
 loop
  definition:=replace(pg_get_functiondef(rule.signature),chr(13)||chr(10),chr(10));
  if strpos(definition,rule.replacement)>0 then continue;end if;
  if cardinality(string_to_array(definition,rule.previous))<>2 then
   raise exception 'Definisi % berbeda, efisiensi pembacaan 166 dibatalkan',rule.signature;
  end if;
  execute replace(definition,rule.previous,rule.replacement);
 end loop;
end $install$;

-- Conservative invalidation: unrelated committed transactions may change the
-- token too. It is a polling hint and does not authorize skipping business reads.
create or replace function public.pos_read_revision()
returns text language plpgsql stable security definer set search_path='' as $body$
declare uid uuid:=auth.uid();
begin
 if uid is null or not exists(select from public.md_pos_employees where user_id=uid and active)
    or not exists(select from public.md_pos_staff where user_id=uid) then
  raise exception 'Akun tidak memiliki akses POS / karyawan nonaktif';
 end if;
 return pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(
  pg_catalog.pg_current_snapshot()::text||':'||(now() at time zone 'Asia/Jakarta')::date::text||':'||uid::text,
  'UTF8')),'hex');
end $body$;
revoke all on function public.pos_read_revision() from public,anon,authenticated,service_role;
grant execute on function public.pos_read_revision() to authenticated;

-- The legacy reader stays volatile for in-transaction mutation responses. This
-- separate read-only entry lets PostgREST inline its single-use response CTE.
create or replace function public.pos_read_snapshot()
returns jsonb language sql stable security invoker set search_path='' as $body$
 select public.pos_read();
$body$;
revoke all on function public.pos_read_snapshot() from public,anon,authenticated,service_role;
grant execute on function public.pos_read_snapshot() to authenticated;

insert into public.md_pos_schema_versions(version) values(166) on conflict do nothing;
notify pgrst,'reload schema';
commit;
