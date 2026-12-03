-- PATCH 144: audited opening inventory with a per-batch acquisition cost.
-- Apply after 143. No reset, supplier invoice, payable or cash movement is created.
begin;
set local lock_timeout='10s';
select pg_catalog.pg_advisory_xact_lock(71031,1102);
do $$begin
 if to_regprocedure('public.pos_read_before_143()') is null or
    to_regprocedure('md_supply.require_operation_epoch(jsonb)') is null then
  raise exception 'Pasang operation-epoch-142 dan payment-transfer-debit-143 terlebih dahulu';
 end if;
end $$;

create table if not exists md_supply.opening_stocks (
 id uuid primary key references public.md_pos_events,
 store_id uuid not null references public.md_pos_stores,
 product_id uuid not null references public.md_pos_products,
 supplier_id uuid references public.md_pos_suppliers,
 kind text not null check(kind in ('fruit','unit')),
 stock_unit text not null check(stock_unit in ('kg','g','ml','pcs','porsi')),
 business_date date not null,
 qty numeric not null check(qty>0 and qty<=1000000000),
 pieces integer,
 cost_unit text not null,
 input_unit_cost numeric not null check(input_unit_cost>=0 and input_unit_cost<=999999999999),
 total_cost numeric not null check(total_cost>=0 and total_cost<=999999999999),
 unit_cost numeric not null check(unit_cost>=0),
 barcodes jsonb not null default '[]' check(jsonb_typeof(barcodes)='array'),
 note text not null default '' check(length(note)<=300),
 status text not null default 'posted' check(status in ('posted','voided')),
 revision integer not null default 1 check(revision in (1,2)),
 created_by uuid not null references auth.users,
 created_at timestamptz not null default now(),
 void_event_id uuid references public.md_pos_events,
 voided_by uuid references auth.users,
 voided_at timestamptz,
 void_reason text,
 check((kind='fruit' and stock_unit='kg' and pieces>0 and cost_unit in ('kg','butir') and jsonb_array_length(barcodes)=pieces)
    or (kind='unit' and pieces is null and cost_unit=stock_unit and barcodes='[]'::jsonb)),
 check((status='posted' and revision=1 and void_event_id is null and voided_at is null)
    or (status='voided' and revision=2 and void_event_id is not null and voided_by is not null and voided_at is not null))
);
alter table md_supply.opening_stocks enable row level security;
revoke all on md_supply.opening_stocks from public,anon,authenticated;
create index if not exists md_opening_stocks_store_date on md_supply.opening_stocks(store_id,business_date desc,id);
create index if not exists md_opening_stocks_product on md_supply.opening_stocks(product_id);

-- Opening stock can have a known supplier or an explicitly unknown source. The
-- original receipt guards still require a real supplier for every supplier note.
-- Sale/movement snapshots must carry the same nullable supplier as their batch.
alter table public.md_pos_lots alter column supplier_id drop not null;
alter table public.md_pos_sale_items alter column supplier_id drop not null;
alter table public.md_pos_movements alter column supplier_id drop not null;

create or replace function md_supply.guard_fruit_origin() returns trigger
language plpgsql set search_path='' as $$
begin
 if new.source_lot_id is not null then return new;end if;
 if current_setting('md_supply.opening_commit',true)=new.id::text and exists(
  select from md_supply.opening_stocks o where o.id=new.id and o.status='posted' and o.kind='fruit'
  and o.created_by=auth.uid() and o.store_id=new.store_id and o.product_id=new.product_id
  and o.supplier_id is not distinct from new.supplier_id and o.business_date=new.received_date
  and o.qty=new.received_kg and o.qty=new.kg and o.pieces=new.received_pieces and o.pieces=new.pieces
  and o.unit_cost=new.unit_cost and o.unit_cost=new.supplier_unit_cost
  and o.total_cost=new.total_cost and o.total_cost=new.purchase_cost and new.shipping_cost=0
  and new.quality='ready' and new.shipment_id is null
 ) then return new;end if;
 if not exists(
  select from md_supply.receipt_line_ids li join md_supply.receipt_plans p on p.id=li.plan_id
  where li.plan_id::text=current_setting('md_supply.receipt_commit',true) and li.lot_id=new.id
   and li.product_id=new.product_id and p.supplier_id=new.supplier_id and p.warehouse_id=new.store_id
 ) then raise exception 'Stok buah wajib melalui penerimaan nota supplier atau input stok awal resmi';end if;
 return new;
end $$;

create or replace function md_supply.guard_unit_receipt() returns trigger
language plpgsql set search_path='' as $$
begin
 if tg_op='INSERT' and new.kind='opening' and
  current_setting('md_supply.opening_commit',true)=new.id::text and exists(
   select from md_supply.opening_stocks o where o.id=new.id and o.status='posted' and o.kind='unit'
   and o.created_by=auth.uid() and o.store_id=new.store_id and o.product_id=new.product_id
   and o.supplier_id is not distinct from new.supplier_id and o.business_date=new.received_date
   and o.qty=new.received_qty and o.qty=new.qty and o.stock_unit=new.unit
   and o.unit_cost=new.unit_cost and o.unit_cost=new.supplier_unit_cost and new.receipt_plan_id is null
  ) then return new;end if;
 if tg_op='INSERT' and new.kind in ('opening','purchase') then
  if new.receipt_plan_id is null or current_setting('md_supply.receipt_commit',true) is distinct from new.receipt_plan_id::text or
   not exists(select from md_supply.receipt_line_ids where plan_id=new.receipt_plan_id and lot_id=new.id and product_id=new.product_id)
  then raise exception 'Stok pembelian wajib melalui penerimaan nota supplier; stok awal melalui input stok awal resmi';end if;
 elsif tg_op='UPDATE' and old.receipt_plan_id is not null and new.qty<>old.qty and
   current_setting('md_supply.receipt_commit',true) is distinct from old.receipt_plan_id::text and
   exists(select from md_supply.receipt_sessions where plan_id=old.receipt_plan_id and status<>'completed')
 then raise exception 'Selesaikan koreksi penerimaan sebelum menggunakan batch';end if;
 return new;
end $$;

create or replace function md_supply.guard_product_cost() returns trigger
language plpgsql set search_path='' as $$
begin
 if tg_op='UPDATE' then
  if (new.stock_unit is distinct from old.stock_unit or (new.item_type='recipe' and old.item_type<>'recipe')) and
   (exists(select from md_supply.receipt_line_ids where product_id=old.id)
    or exists(select from md_supply.opening_stocks where product_id=old.id)) then
   raise exception 'Produk pada nota atau stok awal harus mempertahankan jenis dan satuan stok';
  end if;
  new.buy_price:=old.buy_price;new.buy_price_piece:=old.buy_price_piece;
 else
  new.buy_price:=null;new.buy_price_piece:=null;
 end if;
 return new;
end $$;

-- An equal current balance is not enough: a sale/refund, count or movement still
-- makes this source historical. Do not erase its cost or reuse its fruit labels.
create or replace function md_supply.opening_stock_unused(o md_supply.opening_stocks)
returns boolean language plpgsql stable set search_path='' as $$
declare available boolean;
begin
 if o.status<>'posted' or exists(select from public.md_pos_stock_journal j where j.lot_id=o.id and j.event_id<>o.id)
 or exists(select from public.md_pos_order_runs r where r.store_id=o.store_id and r.status='queued' and r.reserved<>'{}'::jsonb)
 then return false;end if;
 if o.kind='fruit' then
  select exists(select from public.md_pos_lots l where l.id=o.id and l.store_id=o.store_id
   and l.kg=o.qty and l.pieces=o.pieces and l.quality='ready')
   and (select count(*) from public.md_pos_fruit_units u where u.receipt_lot_id=o.id)=o.pieces
   and not exists(select from public.md_pos_fruit_units u where u.receipt_lot_id=o.id and
    (u.lot_id<>o.id or u.store_id<>o.store_id or u.status<>'available' or u.last_event<>o.id
     or md_supply.branch_holds_barcode(u.barcode,null)
     or exists(select from md_supply.outbound_items i where i.barcode=u.barcode and not i.released)
     or exists(select from public.md_pos_fruit_events e where e.barcode=u.barcode and e.event_id<>o.id)))
   and not exists(select from public.md_pos_lots l where l.source_lot_id=o.id)
   into available;
 else
  select exists(select from public.md_pos_unit_lots l where l.id=o.id and l.store_id=o.store_id and l.qty=o.qty)
   and md_supply.reserved_unit_qty(o.id,null)=0
   and not exists(select from public.md_pos_unit_lots l where l.transfer_source_id=o.id)
   into available;
 end if;
 return coalesce(available,false);
end $$;

create or replace function md_supply.opening_stock_json(o md_supply.opening_stocks)
returns jsonb language sql stable set search_path='' as $$
 select jsonb_build_object('id',o.id,'lotId',o.id,'storeId',o.store_id,'productId',o.product_id,
  'supplierId',o.supplier_id,'kind',o.kind,'unit',o.stock_unit,'date',o.business_date,
  'qty',o.qty,'kg',case when o.kind='fruit' then o.qty end,'pieces',o.pieces,
  'costUnit',o.cost_unit,'unitCost',o.input_unit_cost,'stockUnitCost',o.unit_cost,'totalCost',o.total_cost,
  'barcodes',o.barcodes,'note',o.note,'status',o.status,'revision',o.revision,
  'createdBy',o.created_by,'createdByName',(select name from public.md_pos_employees where user_id=o.created_by),
  'createdAt',o.created_at,'voidEventId',o.void_event_id,'voidedBy',o.voided_by,'voidedAt',o.voided_at,'voidReason',o.void_reason,
  'remainingQty',case when o.kind='fruit' then (select kg from public.md_pos_lots where id=o.id)
                     else (select qty from public.md_pos_unit_lots where id=o.id) end,
  'remainingPieces',case when o.kind='fruit' then (select pieces from public.md_pos_lots where id=o.id) end,
  'canVoid',md_supply.opening_stock_unused(o));
$$;

create or replace function public.pos_opening_stock_mutate(action text,payload jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare eid uuid;st uuid;pid uuid;supplier uuid;dt date;me uuid;rec md_supply.opening_stocks%rowtype;
 product public.md_pos_products%rowtype;ev public.md_pos_events%rowtype;
 quantity numeric;piece_count integer;price numeric;total numeric;rate numeric;basis text;unit text;kind text;
 codes jsonb:='[]';code text;parsed jsonb;identities text[]:='{}';note text;reason text;fresh jsonb;
begin
 perform md_supply.require_operation_epoch(payload);
 perform public.pos_require('backoffice');perform public.pos_require('finance');
 if jsonb_typeof(payload) is distinct from 'object' or coalesce((payload->>'demo')::boolean,false) then
  raise exception 'Stok awal hanya tersedia pada data operasional';end if;
 if action not in ('opening_stock_create','opening_stock_void') then raise exception 'Aksi stok awal tidak dikenal';end if;
 eid:=(payload->>'id')::uuid;if eid is null then raise exception 'ID operasi wajib';end if;
 perform pg_catalog.pg_advisory_xact_lock(71031,1102);
 select id into strict me from public.md_pos_employees where user_id=auth.uid() and active;
 if action='opening_stock_create' then st:=(payload->>'storeId')::uuid;
 else
  select * into rec from md_supply.opening_stocks where id=(payload->>'openingId')::uuid for update;
  if not found then raise exception 'Stok awal tidak ditemukan';end if;st:=rec.store_id;
 end if;
 perform md_supply.require_location(st,'stock');
 select * into ev from public.md_pos_events where id=eid;
 if found then
  if ev.actor is distinct from auth.uid() or ev.action<>action or ev.payload is distinct from payload then
   raise exception 'ID operasi sudah digunakan untuk isi berbeda';end if;
  return public.pos_read();
 end if;

 if action='opening_stock_create' then
  if payload-array['id','storeId','date','productId','supplierId','costUnit','unitCost','qty','barcodes','note','dataEpoch']<>'{}'::jsonb then
   raise exception 'Isian stok awal tidak dikenal';end if;
  pid:=(payload->>'productId')::uuid;
  select * into product from public.md_pos_products where id=pid for share;
  if not found or product.item_type='recipe' or product.stock_unit not in ('kg_butir','kg','g','ml','pcs','porsi') then
   raise exception 'Pilih SKU barang fisik yang memiliki satuan stok';end if;
  if jsonb_typeof(payload->'date') is distinct from 'string' or (payload->>'date') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
   raise exception 'Tanggal stok awal wajib';end if;
  dt:=(payload->>'date')::date;
  if dt>(now() at time zone 'Asia/Jakarta')::date then raise exception 'Tanggal stok awal tidak boleh setelah hari ini';end if;
  supplier:=nullif(payload->>'supplierId','')::uuid;
  if supplier is not null and not exists(select from public.md_pos_suppliers where id=supplier) then
   raise exception 'Supplier tidak ditemukan';end if;
  note:=btrim(coalesce(payload->>'note',''));
  if length(note)>300 then raise exception 'Catatan maksimal 300 karakter';end if;
  if jsonb_typeof(payload->'unitCost') is distinct from 'number' then raise exception 'Harga modal wajib berupa angka';end if;
  price:=(payload->>'unitCost')::numeric;
  if price<0 or price>999999999999 or price<>round(price,2) then raise exception 'Harga modal tidak valid; maksimal 2 desimal';end if;
  basis:=payload->>'costUnit';
  if product.stock_unit='kg_butir' then
   kind:='fruit';unit:='kg';codes:=payload->'barcodes';quantity:=0;piece_count:=0;
   if basis is null or basis not in ('kg','butir') then raise exception 'Pilih modal per kg atau per butir';end if;
   if payload ? 'qty' then raise exception 'Berat dan butir stok awal mengikuti barcode';end if;
   if jsonb_typeof(codes) is distinct from 'array' or jsonb_array_length(codes) not between 1 and 5000
    or exists(select from jsonb_array_elements(codes) x where jsonb_typeof(x)<>'string') then
    raise exception 'Pindai 1–5000 barcode buah untuk stok awal';end if;
   for code in select jsonb_array_elements_text(codes) loop
    parsed:=public.pos_tracking_parse(code);
    if parsed is null then raise exception 'Gunakan barcode tracking 26 digit';end if;
    if left(code,16)=any(identities) or exists(select from public.md_pos_fruit_units where identity_key=left(code,16))
    or exists(select from md_supply.receipt_scans rs where rs.identity_key=left(code,16)) then
     raise exception 'Barcode atau nomor urut sudah tercatat; stok tidak ditambahkan lagi';end if;
    identities:=array_append(identities,left(code,16));
    if (select count(*) from public.md_pos_products where btrim(barcode)=parsed->>'itemCode')<>1
     or btrim(product.barcode) is distinct from parsed->>'itemCode' then
     raise exception 'Produk barcode tidak sesuai SKU stok awal';end if;
    quantity:=quantity+(parsed->>'grams')::numeric/1000;piece_count:=piece_count+1;
   end loop;
  else
   kind:='unit';unit:=product.stock_unit;
   if basis is distinct from unit then raise exception 'Satuan modal harus sama dengan satuan stok SKU';end if;
   if payload ? 'barcodes' and payload->'barcodes'<>'[]'::jsonb then raise exception 'Barang satuan tidak memakai barcode buah';end if;
   if jsonb_typeof(payload->'qty') is distinct from 'number' then raise exception 'Jumlah stok awal wajib berupa angka';end if;
   quantity:=public.pos_unit_qty(payload->>'qty',unit);
   if quantity>1000000000 then raise exception 'Jumlah stok awal maksimal 1000000000';end if;
  end if;
  total:=round(price*case when basis='butir' then piece_count else quantity end,2);
  if total>999999999999 then raise exception 'Total modal stok awal terlalu besar';end if;
  rate:=total/quantity;
  insert into public.md_pos_events(id,action,store_id,actor,employee_id,business_date,payload,details)
   values(eid,action,st,auth.uid(),me,dt,payload,jsonb_build_object('openingId',eid,'lotId',eid,'kind',kind));
  insert into md_supply.opening_stocks(id,store_id,product_id,supplier_id,kind,stock_unit,business_date,qty,pieces,cost_unit,input_unit_cost,total_cost,unit_cost,barcodes,note,created_by)
   values(eid,st,pid,supplier,kind,unit,dt,quantity,piece_count,basis,price,total,rate,codes,note,auth.uid());
  perform set_config('md_supply.opening_commit',eid::text,true);
  if kind='fruit' then
   insert into public.md_pos_lots(id,store_id,supplier_id,product_id,received_date,received_kg,received_pieces,kg,pieces,note,created_by,quality,unit_cost,supplier_unit_cost,purchase_cost,shipping_cost,total_cost)
    values(eid,st,supplier,pid,dt,quantity,piece_count,quantity,piece_count,note,auth.uid(),'ready',rate,rate,total,0,total);
   for code in select jsonb_array_elements_text(codes) loop
    parsed:=public.pos_tracking_parse(code);
    insert into public.md_pos_fruit_units(barcode,product_id,receipt_lot_id,lot_id,store_id,grams,status,last_event)
     values(code,pid,eid,eid,st,(parsed->>'grams')::integer,'available',eid)
     returning to_jsonb(md_pos_fruit_units.*) into fresh;
    insert into public.md_pos_fruit_events(event_id,barcode,action,actor,after_state)
     values(eid,code,action,auth.uid(),fresh);
   end loop;
  else
   insert into public.md_pos_unit_lots(id,store_id,supplier_id,product_id,received_date,received_qty,qty,unit,kind,note,created_by,unit_cost,supplier_unit_cost,shipping_cost)
    values(eid,st,supplier,pid,dt,quantity,quantity,unit,'opening',note,auth.uid(),rate,rate,0);
  end if;
  perform set_config('md_supply.opening_commit','',true);
  insert into public.md_pos_stock_journal(event_id,lot_id,product_id,store_id,supplier_id,qty,pieces,unit,cost,quality)
   values(eid,eid,pid,st,supplier,quantity,coalesce(piece_count,0),unit,total,'ready');
 else
  if payload-array['id','openingId','expectedRevision','reason','dataEpoch']<>'{}'::jsonb then raise exception 'Isian pembatalan tidak dikenal';end if;
  if (payload->>'expectedRevision')::integer is distinct from rec.revision then raise exception 'Stok awal berubah. Muat ulang sebelum melanjutkan';end if;
  reason:=btrim(coalesce(payload->>'reason',''));
  if length(reason) not between 3 and 300 then raise exception 'Alasan pembatalan wajib 3–300 karakter';end if;
  if rec.kind='fruit' then perform 1 from public.md_pos_lots where id=rec.id for update;
  else perform 1 from public.md_pos_unit_lots where id=rec.id for update;end if;
  if not md_supply.opening_stock_unused(rec) then
   raise exception 'Stok awal sudah dipakai, berubah, direservasi, atau dibatalkan. Riwayat modal harus dipertahankan';end if;
  insert into public.md_pos_events(id,action,store_id,actor,employee_id,business_date,payload,details)
   values(eid,action,st,auth.uid(),me,(now() at time zone 'Asia/Jakarta')::date,payload,jsonb_build_object('openingId',rec.id,'lotId',rec.id,'kind',rec.kind));
  if rec.kind='fruit' then
   update public.md_pos_lots set kg=0,pieces=0 where id=rec.id;
   for code in select jsonb_array_elements_text(rec.barcodes) loop
    perform public.pos_tracking_change(code,eid,action,rec.id,'void');
   end loop;
  else update public.md_pos_unit_lots set qty=0 where id=rec.id;
  end if;
  insert into public.md_pos_stock_journal(event_id,lot_id,product_id,store_id,supplier_id,qty,pieces,unit,cost,quality)
   values(eid,rec.id,rec.product_id,st,rec.supplier_id,-rec.qty,-coalesce(rec.pieces,0),rec.stock_unit,-rec.total_cost,'ready');
  update md_supply.opening_stocks set status='voided',revision=revision+1,void_event_id=eid,voided_by=auth.uid(),voided_at=now(),void_reason=reason where id=rec.id;
 end if;
 return public.pos_read();
end $$;

do $$begin
 if to_regprocedure('public.pos_read_before_144()') is null then
  alter function public.pos_read() rename to pos_read_before_144;
 end if;
end $$;
create or replace function public.pos_read() returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb;key text;
begin
 result:=public.pos_read_before_144();
 -- Enrich only batches already authorized by the retained reader. No monetary
 -- metadata is added here; staff can identify the source without learning cost.
 foreach key in array array['lots','unitLots'] loop
  result:=jsonb_set(result,array[key],coalesce((select jsonb_agg(
   x||case when o.id is not null then jsonb_build_object('kind','opening','openingStockId',o.id,'openingStatus',o.status) else '{}'::jsonb end order by n)
   from jsonb_array_elements(result->key) with ordinality item(x,n)
   left join md_supply.opening_stocks o on o.id=(x->>'id')::uuid),'[]'::jsonb));
 end loop;
 return result||jsonb_build_object('openingStockVersion',144,'openingStocks',case
  when public.pos_allowed('backoffice') and public.pos_allowed('finance') then coalesce((
   select jsonb_agg(md_supply.opening_stock_json(o) order by o.business_date desc,o.created_at desc,o.id)
   from md_supply.opening_stocks o where exists(select from jsonb_array_elements(result->'stores') st where st->>'id'=o.store_id::text)),'[]'::jsonb)
  else '[]'::jsonb end);
end $$;

-- Keep the existing count rule while identifying both authorized stock sources.
do $$declare definition text;begin
 definition:=pg_get_functiondef('public.pos_stock_opname_mutate_before_epoch_142(text,jsonb)'::regprocedure);
 execute replace(definition,'Stok masih kosong. Terima barang melalui nota supplier terlebih dahulu',
  'Stok masih kosong. Catat stok awal atau terima barang melalui nota supplier terlebih dahulu');
end $$;
revoke all on function md_supply.guard_fruit_origin(),md_supply.guard_unit_receipt(),md_supply.guard_product_cost(),
 md_supply.opening_stock_unused(md_supply.opening_stocks),md_supply.opening_stock_json(md_supply.opening_stocks)
 from public,anon,authenticated,service_role;
revoke all on function public.pos_read_before_144() from public,anon,authenticated,service_role;
revoke all on function public.pos_opening_stock_mutate(text,jsonb),public.pos_read() from public,anon,authenticated;
grant execute on function public.pos_opening_stock_mutate(text,jsonb),public.pos_read() to authenticated;
insert into public.md_pos_schema_versions(version) values(144) on conflict do nothing;
notify pgrst,'reload schema';
commit;
