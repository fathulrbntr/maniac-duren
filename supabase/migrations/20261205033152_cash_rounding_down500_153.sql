-- New cash checkouts may round their final post-discount total DOWN to Rp500.
-- Apply after 152. Existing orders and exact unmarked retry payloads keep their totals.
begin;
set local lock_timeout = '10s';
select pg_catalog.pg_advisory_xact_lock(71031,1102);

do $$begin
 if not exists(select from public.md_pos_schema_versions where version=152) or
    to_regprocedure('public.pos_checkout_commit(text,jsonb)') is null or
    to_regprocedure('md_supply.require_operation_epoch(jsonb)') is null then
  raise exception 'Pasang patch sampai 152 sebelum pembulatan tunai 153';
 end if;
end $$;

alter table public.md_pos_order_runs add column if not exists cash_rounding numeric not null default 0;
alter table public.md_pos_order_runs add column if not exists cash_rounding_rule text;
do $$begin
 if not exists(select from pg_constraint where conrelid='public.md_pos_order_runs'::regclass
  and conname='md_pos_order_cash_rounding_153') then
  alter table public.md_pos_order_runs add constraint md_pos_order_cash_rounding_153 check (
   (cash_rounding_rule is null and cash_rounding=0) or
   (cash_rounding_rule='down500' and payment='Tunai' and cash_rounding<=0
    and cash_rounding > -500 and total>=0 and mod(total,500)=0)
  );
 end if;
end $$;

-- A missing marker is the old protocol. Never infer rounding from a device
-- version, payment amount, or deployment time; saved requests must remain exact.
create or replace function md_supply.cash_rounding_total(base numeric,payload jsonb)
returns numeric language plpgsql immutable set search_path='' as $$
begin
 if not (payload ? 'cashDown500') then return base;end if;
 if payload->'cashDown500' is distinct from 'true'::jsonb then
  raise exception 'Penanda pembulatan tunai tidak valid';
 end if;
 if payload->>'payment' is distinct from 'Tunai' then
  raise exception 'Pembulatan Rp500 hanya untuk pembayaran Tunai';
 end if;
 if base is null or base::text in ('NaN','Infinity','-Infinity') or base<0 then
  raise exception 'Total sebelum pembulatan tidak valid';
 end if;
 return floor(base/500)*500;
end $$;

-- Keep the installed authorization, epoch and terminal wrappers. A marked
-- request must never silently enter an unsupported legacy/direct-sale engine.
do $patch$
declare fn regprocedure:='md_supply.require_checkout_terminal(text,jsonb)'::regprocedure;
 definition text:=replace(pg_get_functiondef(fn),E'\r\n',E'\n');
 previous text:=$old$if action not in ('sale','order_create','order_pay') then return;end if;$old$;
 updated text:=$new$if payload ? 'cashDown500' then
  if action not in ('order_create','order_pay') then
   raise exception 'Pembulatan tunai hanya tersedia pada pembayaran POS terbaru';
  end if;
  perform md_supply.cash_rounding_total(0,payload);
 end if;
 if action not in ('sale','order_create','order_pay') then return;end if;$new$;
begin
 if strpos(definition,updated)>0 then return;end if;
 if strpos(definition,previous)=0 then raise exception 'Pengaman perangkat belum sesuai untuk patch 153';end if;
 execute replace(definition,previous,updated);
end $patch$;

-- Only the final amount changes. The existing engine still owns the canonical
-- quote, line/order promotion approval, FIFO, barcode consumption and replay.
-- Its original exact-payload replay check runs before any new calculation.
do $patch$
declare fn regprocedure:='public.pos_cashier_mutate_before_101(text,jsonb)'::regprocedure;
 definition text:=replace(pg_get_functiondef(fn),E'\r\n',E'\n');
 previous_total text:=$old$net:=v_subtotal-discount_amount;v_paid:=(payload->>'paid')::numeric;$old$;
 updated_total text:=$new$net:=md_supply.cash_rounding_total(v_subtotal-discount_amount,payload);v_paid:=(payload->>'paid')::numeric;$new$;
 previous_order text:=$old$discount=discount_doc,total=net,paid=v_paid where id=eid;$old$;
 updated_order text:=$new$discount=discount_doc,total=net,paid=v_paid,
   cash_rounding=net-(v_subtotal-discount_amount),
   cash_rounding_rule=case when payload ? 'cashDown500' then 'down500' end where id=eid;$new$;
begin
 if strpos(definition,updated_total)>0 and strpos(definition,updated_order)>0 then return;end if;
 if strpos(definition,previous_total)=0 or strpos(definition,previous_order)=0 then
  raise exception 'Mesin diskon/pembayaran belum sesuai untuk patch 153';
 end if;
 execute replace(replace(definition,previous_total,updated_total),previous_order,updated_order);
end $patch$;

-- A remaining unpaid order uses its stored total, not today's product prices.
-- Only its first payment may apply rounding; paid/refunded historical orders
-- still fail the original status guard, or return their exact recorded replay.
do $patch$
declare fn regprocedure:='public.pos_mutate_v13(text,jsonb)'::regprocedure;
 definition text:=replace(pg_get_functiondef(fn),E'\r\n',E'\n');
 previous_check text:=$old$if ord.payment_status<>'unpaid' or ord.status not in ('queued','preparing','ready') then raise exception 'Pesanan sudah dibayar atau dibatalkan';end if;
 amount:=(payload->>'paid')::numeric;$old$;
 updated_check text:=$new$if ord.payment_status<>'unpaid' or ord.status not in ('queued','preparing','ready') then raise exception 'Pesanan sudah dibayar atau dibatalkan';end if;
 ord.cash_rounding:=md_supply.cash_rounding_total(ord.total,payload)-ord.total;
 ord.total:=ord.total+ord.cash_rounding;
 ord.cash_rounding_rule:=case when payload ? 'cashDown500' then 'down500' end;
 amount:=(payload->>'paid')::numeric;$new$;
 previous_order text:=$old$update public.md_pos_order_runs set payment_status='paid',paid_date=dt,paid=amount,payment=payload->>'payment' where id=ord.id;$old$;
 updated_order text:=$new$update public.md_pos_order_runs as paying set payment_status='paid',paid_date=dt,paid=amount,payment=payload->>'payment',
  subtotal=case when payload ? 'cashDown500' then coalesce(paying.subtotal,paying.total) else paying.subtotal end,
  total=ord.total,cash_rounding=ord.cash_rounding,cash_rounding_rule=ord.cash_rounding_rule where paying.id=ord.id;$new$;
begin
 if strpos(definition,updated_check)>0 and strpos(definition,updated_order)>0 then return;end if;
 if strpos(definition,previous_check)=0 or strpos(definition,previous_order)=0 then
  raise exception 'Mesin pelunasan pesanan belum sesuai untuk patch 153';
 end if;
 execute replace(replace(definition,previous_check,updated_check),previous_order,updated_order);
end $patch$;

-- Existing operational roles that cannot read monetary totals must not receive
-- the new monetary metadata through an order row or a nested warehouse audit.
do $patch$
declare fn regprocedure; definition text; previous text; updated text;
begin
 fn:='md_supply.hide_money(jsonb)'::regprocedure;
 definition:=replace(pg_get_functiondef(fn),E'\r\n',E'\n');
 previous:=$old$k in ('total','change','money','consumption')$old$;
 updated:=$new$k in ('total','change','money','consumption','cash_rounding','cash_rounding_rule')$new$;
 if strpos(definition,updated)=0 then
  if strpos(definition,previous)=0 then raise exception 'Redaksi gudang belum sesuai untuk patch 153';end if;
  execute replace(definition,previous,updated);
 end if;
 fn:='public.pos_read_before_112()'::regprocedure;
 definition:=replace(pg_get_functiondef(fn),E'\r\n',E'\n');
 previous:=$old$-'payment_meta'-'void_meta') from public.md_pos_order_runs o$old$;
 updated:=$new$-'payment_meta'-'void_meta'-'cash_rounding'-'cash_rounding_rule') from public.md_pos_order_runs o$new$;
 if strpos(definition,updated)=0 then
  if strpos(definition,previous)=0 then raise exception 'Redaksi pelayanan belum sesuai untuk patch 153';end if;
  execute replace(definition,previous,updated);
 end if;
end $patch$;

-- The optional wireless display relay has a strict snapshot whitelist. Preserve
-- absent legacy fields while forwarding a validated signed rounding adjustment.
do $patch$
declare fn regprocedure:=to_regprocedure('public.pos_display_snapshot(jsonb,text)');
 definition text;
 previous_check text:=$old$lines := '[]'::jsonb;$old$;
 updated_check text:=$new$if p ? 'rounding' and (jsonb_typeof(p->'rounding') is distinct from 'number'
    or (p->>'rounding')::numeric<=-500 or (p->>'rounding')::numeric>0) then
    raise exception 'Invalid display rounding';
  end if;
  lines := '[]'::jsonb;$new$;
 previous_result text:=$old$'qr',q);$old$;
 updated_result text:=$new$'qr',q)||case when p ? 'rounding' then jsonb_build_object('rounding',p->'rounding') else '{}'::jsonb end;$new$;
begin
 if fn is null then return;end if;
 definition:=replace(pg_get_functiondef(fn),E'\r\n',E'\n');
 if strpos(definition,updated_check)>0 and strpos(definition,updated_result)>0 then return;end if;
 if strpos(definition,previous_check)=0 or strpos(definition,previous_result)=0 then
  raise exception 'Snapshot layar pelanggan belum sesuai untuk patch 153';
 end if;
 execute replace(replace(definition,previous_check,updated_check),previous_result,updated_result);
end $patch$;

do $$begin
 if to_regprocedure('public.pos_read_before_cash_rounding_153()') is null then
  alter function public.pos_read() rename to pos_read_before_cash_rounding_153;
 end if;
end $$;
create or replace function public.pos_read() returns jsonb
language plpgsql security definer set search_path='' as $$
declare result jsonb;
begin
 result:=public.pos_read_before_cash_rounding_153();
 -- Receipt completion 151 deliberately suppresses internal snapshots.
 if result='{}'::jsonb then return result;end if;
 return result||jsonb_build_object('cashRoundingVersion',153);
end $$;
revoke all on function md_supply.cash_rounding_total(numeric,jsonb),
 public.pos_read_before_cash_rounding_153() from public,anon,authenticated,service_role;
revoke all on function public.pos_read() from public,anon,authenticated,service_role;
grant execute on function public.pos_read() to authenticated;
insert into public.md_pos_schema_versions(version) values(153) on conflict do nothing;
notify pgrst,'reload schema';
commit;
