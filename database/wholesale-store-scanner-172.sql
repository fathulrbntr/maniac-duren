-- Allow the owner to prepare a wholesale order in its source store.
-- Keep the existing location, stock, replay, revision and approval checks.
do $migration$
declare
  target constant regprocedure := 'public.pos_warehouse_mutate_before_epoch_142(text,jsonb)'::regprocedure;
  definition text := pg_catalog.pg_get_functiondef(target);
  old_guard constant text := $old$if action in ('outbound_scan','outbound_scan_remove','outbound_ready') and is_bo then
    raise exception 'Gunakan akun petugas cabang untuk menyiapkan wholesale';$old$;
begin
  perform pg_catalog.set_config('lock_timeout','5s',true);
  if strpos(definition,'MD_WHOLESALE_TOKO_172') > 0 then return; end if;
  if cardinality(string_to_array(definition,old_guard)) <> 2 then
    raise exception 'Aturan penyiapan wholesale tidak dikenali';
  end if;
  execute replace(definition,old_guard,$new$-- MD_WHOLESALE_TOKO_172
   if action in ('outbound_scan','outbound_scan_remove','outbound_ready') and is_bo and (
     o.source_id is null or (payload->>'packingStoreId') is distinct from o.source_id::text or
     not exists (
       select 1 from public.md_pos_employees emp
       where emp.user_id = auth.uid() and emp.active and emp.role = 'owner'
     )
   ) then
    raise exception 'Gunakan akun petugas cabang atau owner di mode Toko cabang asal';$new$);
end
$migration$;
