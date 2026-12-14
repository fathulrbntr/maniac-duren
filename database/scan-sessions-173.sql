-- Only the existing authenticated warehouse dispatcher can use these leases.
-- Its transaction lock (require_operation_epoch) serializes acquire, takeover
-- and writes. No lock is held across HTTP requests.
begin;
set local lock_timeout = '5s';

create table if not exists md_supply.scan_sessions (
  kind text not null check (kind in ('supplier','transfer','wholesale')),
  document_id uuid not null,
  actor uuid not null,
  token uuid not null,
  expires_at timestamptz not null,
  primary key (kind,document_id)
);
alter table md_supply.scan_sessions enable row level security;
revoke all on md_supply.scan_sessions from public,anon,authenticated,service_role;

create or replace function md_supply.scan_session(payload jsonb)
returns jsonb language plpgsql set search_path = '' as $$
declare
  k text := payload->>'kind';
  doc uuid := (payload->>'documentId')::uuid;
  client uuid := (payload->>'token')::uuid;
  op text := payload->>'command';
  who uuid := auth.uid();
  location_id uuid;
  rev integer;
  until_at timestamptz;
begin
  if who is null or not exists(select from public.md_pos_employees where active and user_id=who)
    then raise exception 'Login diperlukan'; end if;
  if client is null or doc is null or op is null or op not in ('open','renew','close')
    then raise exception 'Sesi scan tidak valid'; end if;
  if op='close' then
    delete from md_supply.scan_sessions where kind=k and document_id=doc and token=client and actor=who;
    return jsonb_build_object('released',found);
  end if;

  if k='supplier' then
    select p.warehouse_id,r.revision into location_id,rev
      from md_supply.receipt_plans p join md_supply.receipt_sessions r on r.plan_id=p.id
      where p.id=doc and p.cancel_event_id is null and r.status in ('open','reopened');
    perform md_supply.require_location(location_id,'stock');
  elsif k='transfer' then
    select t.target_id into location_id from md_supply.transfers t where t.id=doc and t.status='in_transit';
    perform md_supply.require_location(location_id,'receive','store');
  elsif k='wholesale' then
    select o.source_id,o.revision into location_id,rev from md_supply.outbound_orders o
      where o.id=doc and o.kind='wholesale' and o.status='packing';
    perform md_supply.require_location(location_id,'stock','store');
    if public.pos_allowed('backoffice') and not exists(
      select from public.md_pos_employees where active and user_id=who and role='owner'
    ) then raise exception 'Gunakan akun petugas stok atau owner di mode Toko'; end if;
  end if;
  if location_id is null then raise exception 'Nota tidak tersedia untuk scan. Perbarui data.'; end if;

  if op='open' then
    insert into md_supply.scan_sessions as current_session(kind,document_id,actor,token,expires_at)
      values(k,doc,who,client,clock_timestamp()+interval '90 seconds')
    on conflict(kind,document_id) do update
      set actor=excluded.actor,token=excluded.token,expires_at=excluded.expires_at
      where current_session.expires_at<=clock_timestamp()
         or (current_session.actor=who and current_session.token=client)
    returning expires_at into until_at;
  else
    update md_supply.scan_sessions set expires_at=clock_timestamp()+interval '90 seconds'
      where kind=k and document_id=doc and actor=who and token=client and expires_at>clock_timestamp()
      returning expires_at into until_at;
  end if;
  if until_at is null then
    return jsonb_build_object('granted',false);
  end if;
  if k='transfer' and op='open' then
    select count(*) into rev from md_supply.items where transfer_id=doc and scanned_at is not null;
  end if;
  return jsonb_build_object('granted',true,'revision',rev,'ttl',90);
end $$;
revoke all on function md_supply.scan_session(jsonb) from public,anon,authenticated,service_role;

create or replace function md_supply.check_scan_session(op text, data jsonb)
returns void language plpgsql set search_path = '' as $$
declare
  k text;
  doc uuid;
  owner_id uuid;
  client uuid;
begin
  if op in ('receipt_scan','receipt_scan_remove','receipt_pause','receipt_resume','receipt_quantity',
            'receipt_finish','receipt_expected_edit','receipt_reopen','supplier_note_cancel') then
    k:='supplier'; doc:=(data->>'planId')::uuid;
  elsif op in ('transfer_scan','transfer_receive','transfer_cancel') then
    k:='transfer'; doc:=(data->>'transferId')::uuid;
  elsif op in ('outbound_scan','outbound_scan_remove','outbound_ready','outbound_save','outbound_cancel',
               'outbound_repack','outbound_issue') then
    k:='wholesale'; doc:=coalesce((data->>'orderId')::uuid,(data->>'id')::uuid);
    if not exists(select from md_supply.outbound_orders o join public.md_pos_stores s on s.id=o.source_id
      where o.id=doc and o.kind='wholesale' and s.location_type='store') then return; end if;
  else return;
  end if;

  select actor,token into owner_id,client from md_supply.scan_sessions
    where kind=k and document_id=doc and expires_at>clock_timestamp() for update;
  if owner_id is not null and owner_id is distinct from auth.uid() then
    raise exception using errcode='P0173',message='Nota sedang diproses akun lain. Tunggu sampai sesi scan ditutup.';
  end if;
  if op in ('receipt_scan','transfer_scan','outbound_scan') and
     (client is null or data->>'scanToken' is distinct from client::text) then
    raise exception using errcode='P0173',message='Sesi scan tidak aktif. Perbarui POS dan buka kembali nota.';
  end if;
end $$;
revoke all on function md_supply.check_scan_session(text,jsonb) from public,anon,authenticated,service_role;

-- The transient window token never enters event history or the retry fingerprint.
do $patch$
declare rule record; definition text;
begin
 for rule in select * from (values
  ('public.pos_warehouse_mutate(text,jsonb)'::regprocedure,
   $old$return public.pos_warehouse_mutate_before_epoch_142($1,$2);$old$,
   $new$if $1='scan_session' then return md_supply.scan_session($2); end if;
    perform md_supply.check_scan_session($1,$2);
    return public.pos_warehouse_mutate_before_epoch_142($1,$2-'scanToken');$new$),
  ('public.pos_read()'::regprocedure,
   $old$'wholesaleEstimateVersion',165$old$,
   $new$'wholesaleEstimateVersion',165,'scanSessionVersion',173$new$)
 ) as changes(signature,previous,replacement) loop
   definition:=pg_get_functiondef(rule.signature);
   if strpos(definition,rule.replacement)>0 then continue; end if;
   if cardinality(string_to_array(definition,rule.previous))<>2 then
     raise exception 'Definisi % berbeda. Pemasangan sesi scan dibatalkan.',rule.signature;
   end if;
   execute replace(definition,rule.previous,rule.replacement);
 end loop;
end $patch$;
commit;
