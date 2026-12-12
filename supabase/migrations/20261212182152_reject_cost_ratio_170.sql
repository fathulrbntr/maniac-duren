-- Only new reject runs use the 1 : 0.2 per-kg ratio. Physical weights never change.
-- Patch the existing internal functions in one transaction, retaining their ACLs,
-- tracking, retry, permissions and the installed read optimizations.
do $migration$
declare
  definition text;
  target regprocedure;
  marker constant text := 'MD_REJECT_COST_170';
  insert_run constant text := 'insert into public.md_pos_waste_runs(id,store_id,source_lot_id,waste_date,snapshot,created_by)';
  old_unit constant text := $old$update public.md_pos_unit_lots set unit_cost=input_cost*(line->>'weightKg')::numeric/weight/received_qty$old$;
  old_origin constant text := $old$(o->>'weightKg')::numeric/nullif((w.snapshot->>'outputKg')::numeric,0)$old$;
begin
  perform pg_catalog.set_config('lock_timeout','5s',true);
  -- v_outputs already contains only validated, positive quantities. Save the
  -- shares before writing the run so its evidence is only written once.
  definition := pg_catalog.pg_get_functiondef('public.pos_waste_action(text,jsonb)'::regprocedure);
  if strpos(definition, marker) = 0 then
    if strpos(definition, insert_run) = 0 then raise exception 'Versi penyimpanan hasil reject tidak dikenali'; end if;
    execute replace(definition, insert_run, $new$
  -- MD_REJECT_COST_170
  if v_total > 0 and exists (
    select 1 from public.md_pos_events ev
    where ev.id=v_id and ev.action in ('reject_mark','reject_process')
  ) then
    with weights as (
      select item, seq, (item->>'weightKg')::numeric *
          case when item->>'key'='coral' then 0.2 else 1 end as basis
      from jsonb_array_elements(v_outputs) with ordinality as x(item,seq)
    ), shares as (
      select item, seq, basis::numeric(60,32) / sum(basis) over () as fraction
      from weights
    )
    select jsonb_agg(item || jsonb_build_object('costShare',fraction) order by seq)
    into v_outputs from shares;
  end if;
  $new$ || insert_run);
  end if;

  -- The journal reads each unit cost immediately after this update.
  definition := pg_catalog.pg_get_functiondef('public.pos_reject_mutate_before_101(text,jsonb)'::regprocedure);
  if strpos(definition, marker) = 0 then
    if strpos(definition, old_unit) = 0 then raise exception 'Versi modal reject tidak dikenali'; end if;
    definition := replace(definition, old_unit,
      $new$-- MD_REJECT_COST_170
    if coalesce((line->>'costShare')::numeric,0) <= 0 then
      raise exception 'Alokasi modal hasil reject tidak tersedia';
    end if;
    update public.md_pos_unit_lots set unit_cost=input_cost*(line->>'costShare')::numeric/received_qty$new$);
    execute definition;
  end if;

  -- Both batch attribution and later supplier-note corrections use the
  -- captured share. Existing runs have no costShare and retain their old basis.
  foreach target in array array['public.pos_read_v10()'::regprocedure,
                                'md_supply.cost_snapshot()'::regprocedure] loop
    definition := pg_catalog.pg_get_functiondef(target);
    if strpos(definition, marker) = 0 then
      if strpos(definition, old_origin) = 0 then raise exception 'Versi alokasi batch tidak dikenali pada %',target; end if;
      execute replace(definition, old_origin,
        $new$coalesce((o->>'costShare')::numeric, $new$ || old_origin || ') /* MD_REJECT_COST_170 */');
    end if;
  end loop;
end;
$migration$;
