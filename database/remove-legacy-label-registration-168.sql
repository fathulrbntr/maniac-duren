-- Retire the old registration action without touching barcode or event history.
do $migration$
declare
  definition text := pg_catalog.pg_get_functiondef(
    'public.pos_warehouse_mutate_before_112(text,jsonb)'::regprocedure
  );
  start_marker constant text := ' elsif action=''legacy_labels_register'' then';
  next_marker constant text := ' elsif action=''fruit_cut_check'' then';
  start_at int := strpos(definition, start_marker);
  next_at int := strpos(definition, next_marker);
begin
  if start_at = 0 and strpos(definition, 'legacy_labels_register') = 0 then
    return;
  end if;
  if start_at = 0 or next_at <= start_at then
    raise exception 'Cabang registrasi barcode lama tidak dikenali';
  end if;
  definition := left(definition, start_at - 1) || substr(definition, next_at);
  if strpos(definition, 'legacy_labels_register') > 0 then
    raise exception 'Registrasi barcode lama masih dirujuk dispatcher';
  end if;
  execute definition;
end;
$migration$;
