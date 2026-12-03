-- 141: count physical stock by its existing batch and barcode; never create purchase stock.
-- Apply after 140. Installation preserves all operational data.
begin;
set local lock_timeout='10s';
select pg_catalog.pg_advisory_xact_lock(71031,1102);
do $$begin
 if to_regprocedure('md_supply.branch_holds_barcode(text,uuid)') is null
 or to_regprocedure('md_supply.reserved_unit_qty(uuid,uuid)') is null then
  raise exception 'Pasang rantai fitur sampai 140 terlebih dahulu';
 end if;
end$$;

create table if not exists md_supply.stock_opnames (
 id uuid primary key,
 store_id uuid not null references public.md_pos_stores,
 status text not null default 'draft' check(status in ('draft','submitted','completed','cancelled')),
 revision integer not null default 0 check(revision>=0),
 note text not null default '',
 snapshot jsonb not null check(jsonb_typeof(snapshot)='array'),
 counts jsonb not null default '{}' check(jsonb_typeof(counts)='object'),
 created_by uuid not null references auth.users,
 created_at timestamptz not null default now(),
 submitted_at timestamptz,
 approved_by uuid references auth.users,
 approved_at timestamptz,
 cancelled_at timestamptz,
 cancel_reason text,
 check(length(note)<=500)
);
alter table md_supply.stock_opnames enable row level security;
revoke all on md_supply.stock_opnames from public,anon,authenticated;
create unique index if not exists md_stock_opname_active_store
 on md_supply.stock_opnames(store_id) where status in ('draft','submitted');
create index if not exists md_stock_opname_store_date
 on md_supply.stock_opnames(store_id,created_at desc);
create index if not exists md_stock_journal_lot_latest
 on public.md_pos_stock_journal(lot_id,id desc);

alter table public.md_pos_fruit_units drop constraint if exists md_pos_fruit_units_status_check;
alter table public.md_pos_fruit_units add constraint md_pos_fruit_units_status_check
 check(status in ('available','in_transit','sold','reject','processed','waste','void','missing'));

-- The snapshot includes balances, barcode identities, source costs and the last stock
-- journal entry. A movement that is later reversed still makes the count stale.
create or replace function md_supply.stock_opname_snapshot(branch uuid)
returns jsonb language plpgsql stable set search_path='' as $$
declare result jsonb;
begin
 if exists(select from public.md_pos_order_runs o where o.store_id=branch and o.status='queued' and o.reserved<>'{}'::jsonb) then
  raise exception 'Selesaikan pesanan kitchen yang menahan stok sebelum stock opname';
 end if;
 if exists(select from public.md_pos_fruit_units u where u.store_id=branch
  and u.status in ('available','reject','missing') and (
   md_supply.branch_holds_barcode(u.barcode,null)
   or exists(select from md_supply.outbound_items i where i.barcode=u.barcode and not i.released)))
 or exists(select from public.md_pos_unit_lots l where l.store_id=branch
  and md_supply.reserved_unit_qty(l.id,null)>0) then
  raise exception 'Selesaikan atau batalkan penyiapan pengiriman sebelum stock opname';
 end if;
 if exists(select from public.md_pos_fruit_units u
  join md_supply.receipt_line_ids li on li.lot_id=u.receipt_lot_id
  join md_supply.receipt_sessions rs on rs.plan_id=li.plan_id
  where u.store_id=branch and u.status in ('available','reject','missing') and rs.status<>'completed')
 or exists(select from public.md_pos_unit_lots l join md_supply.receipt_sessions rs on rs.plan_id=l.receipt_plan_id
  where l.store_id=branch and rs.status<>'completed') then
  raise exception 'Selesaikan koreksi penerimaan nota supplier sebelum stock opname';
 end if;
 select coalesce(jsonb_agg(x.data order by x.data->>'kind',x.data->>'lotId'),'[]') into result
 from (
  select jsonb_build_object(
   'lotId',l.id,'kind','fruit','productId',l.product_id,'productName',p.name,'sku',p.sku,
   'unit','kg','supplierId',l.supplier_id,'supplierName',s.name,'invoiceNo',l.invoice_no,
   'receivedDate',l.received_date,'quality',l.quality,'systemQty',l.kg,'systemPieces',l.pieces,
   'maxQty',l.received_kg,'unitCost',l.unit_cost,
   'availableBarcodes',coalesce((select jsonb_agg(jsonb_build_object('barcode',u.barcode,'grams',u.grams,'status',u.status,
     'restoreStatus',case when u.status='missing' then (select e.before_state->>'status' from public.md_pos_fruit_events e
       where e.barcode=u.barcode and e.action='stock_opname_missing' order by e.created_at desc limit 1) else u.status end)
    order by u.barcode) from public.md_pos_fruit_units u where u.lot_id=l.id and u.store_id=branch
    and u.status in ('available','reject','missing')),'[]'),
   'batchSignature',md5((to_jsonb(l)||jsonb_build_object(
    'lastJournal',(select max(j.id) from public.md_pos_stock_journal j where j.lot_id=l.id),
    'barcodes',(select jsonb_agg(to_jsonb(u) order by u.barcode) from public.md_pos_fruit_units u
      where u.lot_id=l.id)))::text)) data
  from public.md_pos_lots l join public.md_pos_products p on p.id=l.product_id
  left join public.md_pos_suppliers s on s.id=l.supplier_id
  where l.store_id=branch and (l.kg>0 or l.pieces>0 or exists(select from public.md_pos_fruit_units u
   where u.lot_id=l.id and u.store_id=branch and u.status='missing'))
  union all
  select jsonb_build_object(
   'lotId',l.id,'kind','unit','productId',l.product_id,'productName',p.name,'sku',p.sku,
   'unit',l.unit,'supplierId',l.supplier_id,'supplierName',s.name,'invoiceNo',rp.invoice_no,
   'receivedDate',l.received_date,'quality',null,'systemQty',l.qty,'systemPieces',0,
   'maxQty',l.received_qty,'unitCost',l.unit_cost,'availableBarcodes','[]'::jsonb,
   'batchSignature',md5((to_jsonb(l)||jsonb_build_object('lastJournal',
    (select max(j.id) from public.md_pos_stock_journal j where j.lot_id=l.id)))::text)) data
  from public.md_pos_unit_lots l join public.md_pos_products p on p.id=l.product_id
  left join public.md_pos_suppliers s on s.id=l.supplier_id
  left join md_supply.receipt_plans rp on rp.id=l.receipt_plan_id where l.store_id=branch
 ) x;
 return result;
end$$;

create or replace function md_supply.stock_opname_json(n md_supply.stock_opnames)
returns jsonb language sql stable set search_path='' as $$
 select jsonb_build_object(
  'id',n.id,'storeId',n.store_id,'status',n.status,'revision',n.revision,'note',n.note,
  'createdAt',n.created_at,'createdBy',n.created_by,
  'createdName',(select name from public.md_pos_employees where user_id=n.created_by),
  'submittedAt',n.submitted_at,'approvedAt',n.approved_at,'approvedBy',n.approved_by,
  'approvedName',(select name from public.md_pos_employees where user_id=n.approved_by),
  'cancelledAt',n.cancelled_at,'cancelReason',n.cancel_reason,
  'lines',coalesce((select jsonb_agg((ln-'unitCost'-'batchSignature')||jsonb_build_object(
   'physicalQty',c->'qty','physicalPieces',c->'pieces','barcodes',coalesce(c->'barcodes','[]'),
   'reason',coalesce(c->>'reason',''),'countedAt',c->'countedAt','identityChanged',coalesce((c->>'identityChanged')::boolean,false))||
   case when public.pos_allowed('backoffice') then jsonb_build_object(
    'deltaCost',((c->>'qty')::numeric-(ln->>'systemQty')::numeric)*(ln->>'unitCost')::numeric)
    else '{}'::jsonb end order by ord)
   from jsonb_array_elements(n.snapshot) with ordinality x(ln,ord)
   cross join lateral (select n.counts->((ln->>'kind')||':'||(ln->>'lotId')) c) counted),'[]'))
$$;

create or replace function public.pos_stock_opname_mutate(action text,payload jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
<<opname>>
declare
 eid uuid;sid uuid;branch uuid;n md_supply.stock_opnames%rowtype;ev public.md_pos_events%rowtype;
 ln jsonb;c jsonb;codes jsonb;code jsonb;fresh jsonb;key text;reason text;quantity numeric;pieces numeric;
 delta numeric;delta_pieces numeric;expected_qty numeric;expected_pieces numeric;at_time timestamptz:=clock_timestamp();
 business_day date:=(now() at time zone 'Asia/Jakarta')::date;new_status text;actor_id uuid;identity_changed boolean;
begin
 if auth.uid() is null then raise exception 'Login diperlukan';end if;
 if jsonb_typeof(payload) is distinct from 'object' or coalesce((payload->>'demo')::boolean,false) then
  raise exception 'Stock opname hanya tersedia pada data operasional';
 end if;
 if action not in ('stock_opname_create','stock_opname_count','stock_opname_submit','stock_opname_approve','stock_opname_cancel') then
  raise exception 'Aksi stock opname tidak dikenal';
 end if;
 eid:=(payload->>'id')::uuid;
 if eid is null then raise exception 'ID operasi wajib';end if;
 perform pg_catalog.pg_advisory_xact_lock(71031,1102);
 if action='stock_opname_create' then
  sid:=eid;branch:=(payload->>'storeId')::uuid;
  if branch is null or not exists(select from public.md_pos_stores where id=branch) then raise exception 'Pilih lokasi stock opname';end if;
 else
  sid:=(payload->>'sessionId')::uuid;
  select * into n from md_supply.stock_opnames where id=sid for update;
  if n.id is null then raise exception 'Stock opname tidak ditemukan';end if;
  branch:=n.store_id;
 end if;
 perform public.pos_require('stock',branch);
 if action='stock_opname_approve' then perform public.pos_require('backoffice');end if;
 select id into actor_id from public.md_pos_employees where user_id=auth.uid() and active;
 select * into ev from public.md_pos_events where id=eid;
 if found then
  if ev.actor is distinct from auth.uid() or ev.action<>action or ev.payload is distinct from payload then
   raise exception 'ID operasi sudah digunakan untuk isi berbeda';
  end if;
  return public.pos_read();
 end if;
 if action<>'stock_opname_create' and (payload->>'expectedRevision')::integer is distinct from n.revision then
  raise exception 'Stock opname berubah. Muat ulang sebelum melanjutkan';
 end if;
 reason:=btrim(coalesce(payload->>'reason',''));
 if length(reason)>500 then raise exception 'Alasan maksimal 500 karakter';end if;
 if action='stock_opname_create' then
  if exists(select from md_supply.stock_opnames where store_id=branch and status in ('draft','submitted')) then
   raise exception 'Masih ada stock opname aktif di lokasi ini';
  end if;
  if length(coalesce(payload->>'note',''))>500 then raise exception 'Catatan maksimal 500 karakter';end if;
  fresh:=md_supply.stock_opname_snapshot(branch);
  if jsonb_array_length(fresh)=0 then raise exception 'Stok masih kosong. Terima barang melalui nota supplier terlebih dahulu';end if;
  if jsonb_array_length(fresh)>5000 then raise exception 'Maksimal 5000 batch per stock opname';end if;
  for ln in select value from jsonb_array_elements(fresh) loop
   if ln->>'unitCost' is null then raise exception 'Tetapkan modal batch sebelum stock opname';end if;
   if ln->>'kind'='fruit' then
    select coalesce(sum((b->>'grams')::numeric)/1000,0),count(*) into expected_qty,expected_pieces
    from jsonb_array_elements(ln->'availableBarcodes') b where b->>'status'<>'missing';
    if expected_qty<>(ln->>'systemQty')::numeric or expected_pieces<>(ln->>'systemPieces')::numeric then
     raise exception 'Stok buah belum sesuai barcode batch. Periksa penerimaan nota supplier';
    end if;
   end if;
  end loop;
  insert into md_supply.stock_opnames(id,store_id,note,snapshot,created_by)
   values(sid,branch,btrim(coalesce(payload->>'note','')),fresh,auth.uid());
 elsif action='stock_opname_count' then
  if n.status<>'draft' then raise exception 'Hanya stock opname draf yang dapat dihitung';end if;
  select value into ln from jsonb_array_elements(n.snapshot)
   where value->>'lotId'=payload->>'lotId' and value->>'kind'=payload->>'kind';
  if ln is null then raise exception 'Batch tidak ada dalam stock opname ini';end if;
  key:=(ln->>'kind')||':'||(ln->>'lotId');identity_changed:=false;
  if ln->>'kind'='fruit' then
   codes:=payload->'barcodes';
   if jsonb_typeof(codes) is distinct from 'array' then raise exception 'Pindai barcode buah pada batch ini';end if;
   if jsonb_array_length(codes)>5000 or exists(select from jsonb_array_elements(codes) b where jsonb_typeof(b)<>'string')
   or (select count(distinct b) from jsonb_array_elements(codes) b)<>jsonb_array_length(codes) then
    raise exception 'Barcode ganda atau daftar barcode tidak valid';
   end if;
   select coalesce(sum((b->>'grams')::numeric)/1000,0),count(*) into quantity,pieces
   from jsonb_array_elements(ln->'availableBarcodes') b where codes ? (b->>'barcode');
   if pieces<>jsonb_array_length(codes) then
    raise exception 'Barcode tidak terdaftar pada batch/lokasi ini atau sudah terjual/dikirim. Periksa nota supplier';
   end if;
   select exists(select from jsonb_array_elements(ln->'availableBarcodes') b
    where ((b->>'status'='missing') and codes ? (b->>'barcode'))
     or ((b->>'status'<>'missing') and not(codes ? (b->>'barcode')))) into identity_changed;
   if exists(select from jsonb_array_elements(ln->'availableBarcodes') b where b->>'status'='missing'
    and codes ? (b->>'barcode') and coalesce(b->>'restoreStatus','') not in ('available','reject')) then
    raise exception 'Asal status barcode hilang tidak ditemukan. Periksa riwayat barang';
   end if;
  else
   if jsonb_typeof(payload->'qty') is distinct from 'number' or (payload->>'qty') !~ '^[0-9]+(\.[0-9]+)?$' then
    raise exception 'Jumlah fisik wajib berupa angka nol atau lebih';
   end if;
   quantity:=(payload->>'qty')::numeric;pieces:=0;codes:='[]';
   if quantity>1000000000 or quantity<>round(quantity,6) or quantity>(ln->>'maxQty')::numeric
    or (ln->>'unit' in ('pcs','porsi') and quantity<>trunc(quantity)) then
    raise exception 'Jumlah fisik melebihi penerimaan batch atau satuan tidak valid; pcs/porsi harus bulat';
   end if;
  end if;
  c:=jsonb_build_object('qty',quantity,'pieces',pieces,'barcodes',codes,'reason',reason,'countedAt',at_time,'identityChanged',identity_changed);
  update md_supply.stock_opnames set counts=jsonb_set(counts,array[key],c),revision=revision+1 where id=sid;
 elsif action in ('stock_opname_submit','stock_opname_approve') then
  if (action='stock_opname_submit' and n.status<>'draft') or (action='stock_opname_approve' and n.status<>'submitted') then
   raise exception 'Tahap stock opname tidak sesuai';
  end if;
  -- Every batch must have an explicit count. Empty input never means zero.
  for ln in select value from jsonb_array_elements(n.snapshot) loop
   c:=n.counts->((ln->>'kind')||':'||(ln->>'lotId'));
   if c is null or c->>'qty' is null then raise exception 'Semua batch wajib dihitung, termasuk stok fisik nol';end if;
   if ((c->>'qty')::numeric<>(ln->>'systemQty')::numeric or (c->>'pieces')::numeric<>(ln->>'systemPieces')::numeric or coalesce((c->>'identityChanged')::boolean,false))
    and length(btrim(coalesce(c->>'reason','')))<3 then raise exception 'Alasan selisih wajib diisi, minimal 3 karakter';end if;
  end loop;
  fresh:=md_supply.stock_opname_snapshot(branch);
  if fresh is distinct from n.snapshot then
   raise exception 'Stok atau reservasi berubah sejak opname dimulai. Batalkan dan buat opname baru';
  end if;
  if action='stock_opname_submit' then
   update md_supply.stock_opnames set status='submitted',submitted_at=at_time,revision=revision+1 where id=sid;
  end if;
 elsif action='stock_opname_cancel' then
  if n.status not in ('draft','submitted') then raise exception 'Stock opname sudah selesai atau dibatalkan';end if;
  if length(reason)<3 then raise exception 'Alasan pembatalan minimal 3 karakter';end if;
  update md_supply.stock_opnames set status='cancelled',cancelled_at=at_time,cancel_reason=reason,revision=revision+1 where id=sid;
 end if;
 insert into public.md_pos_events(id,action,store_id,actor,employee_id,business_date,payload,details)
  values(eid,action,branch,auth.uid(),actor_id,business_day,payload,jsonb_build_object('stockOpnameId',sid));
 if action='stock_opname_approve' then
  for ln in select value from jsonb_array_elements(n.snapshot) order by value->>'kind',value->>'lotId' loop
   c:=n.counts->((ln->>'kind')||':'||(ln->>'lotId'));quantity:=(c->>'qty')::numeric;pieces:=(c->>'pieces')::numeric;
   delta:=quantity-(ln->>'systemQty')::numeric;delta_pieces:=pieces-(ln->>'systemPieces')::numeric;
   if ln->>'kind'='fruit' then
    for code in select value from jsonb_array_elements(ln->'availableBarcodes') loop
     if (c->'barcodes') ? (code->>'barcode') then
      if code->>'status'='missing' then
       new_status:=code->>'restoreStatus';
       perform public.pos_tracking_change(code->>'barcode',eid,'stock_opname_found',(ln->>'lotId')::uuid,new_status);
      end if;
     elsif code->>'status'<>'missing' then
      perform public.pos_tracking_change(code->>'barcode',eid,'stock_opname_missing',(ln->>'lotId')::uuid,'missing');
     end if;
    end loop;
    update public.md_pos_lots set kg=quantity,pieces=opname.pieces::integer where id=(ln->>'lotId')::uuid;
   else
    update public.md_pos_unit_lots set qty=quantity where id=(ln->>'lotId')::uuid;
   end if;
   if delta<>0 or delta_pieces<>0 or coalesce((c->>'identityChanged')::boolean,false) then
    insert into public.md_pos_stock_adjustments(id,product_id,store_id,adjustment_date,reason,before_qty,after_qty,changes,created_by)
     values(gen_random_uuid(),(ln->>'productId')::uuid,branch,business_day,c->>'reason',
      jsonb_build_object('qty',(ln->>'systemQty')::numeric,'pieces',(ln->>'systemPieces')::numeric),
      jsonb_build_object('qty',quantity,'pieces',pieces),
      jsonb_build_array(jsonb_build_object('stockOpnameId',sid,'lotId',ln->>'lotId','kind',ln->>'kind','qty',delta,'pieces',delta_pieces,'barcodes',c->'barcodes')),auth.uid());
    insert into public.md_pos_stock_journal(event_id,lot_id,product_id,store_id,supplier_id,qty,pieces,unit,cost,quality)
     values(eid,(ln->>'lotId')::uuid,(ln->>'productId')::uuid,branch,(ln->>'supplierId')::uuid,
      delta,delta_pieces,ln->>'unit',delta*(ln->>'unitCost')::numeric,ln->>'quality');
    insert into public.md_pos_money_journal(event_id,store_id,category,cost,note)
     values(eid,branch,'adjustment',-delta*(ln->>'unitCost')::numeric,'Stock opname: '||(c->>'reason'));
   end if;
  end loop;
  perform public.pos_check_reserved(branch);
  update md_supply.stock_opnames set status='completed',approved_at=at_time,approved_by=auth.uid(),revision=revision+1 where id=sid;
 end if;
 return public.pos_read();
end$$;

do $$begin
 if to_regprocedure('public.pos_read_before_141()') is null then
  alter function public.pos_read() rename to pos_read_before_141;
 end if;
end$$;
revoke all on function public.pos_read_before_141() from public,anon,authenticated;
create or replace function public.pos_read() returns jsonb
language plpgsql security definer set search_path='' as $$
declare state jsonb;
begin
 state:=public.pos_read_before_141();
 return state||jsonb_build_object('stockOpnameVersion',141,'stockOpnames',coalesce((
  select jsonb_agg(md_supply.stock_opname_json(n) order by n.created_at desc,n.id)
  from md_supply.stock_opnames n
  where public.pos_allowed('stock',n.store_id)),'[]'));
end$$;
revoke all on function md_supply.stock_opname_snapshot(uuid),md_supply.stock_opname_json(md_supply.stock_opnames)
 from public,anon,authenticated;
revoke all on function public.pos_stock_opname_mutate(text,jsonb),public.pos_read() from public,anon,authenticated;
grant execute on function public.pos_stock_opname_mutate(text,jsonb),public.pos_read() to authenticated;
notify pgrst,'reload schema';
commit;
