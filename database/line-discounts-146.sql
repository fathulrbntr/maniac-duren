-- Apply active master discounts to individual POS lines before any approved order discount.
begin;
set local lock_timeout='10s';
select pg_catalog.pg_advisory_xact_lock(71031,1102);

do $$begin
 if to_regprocedure('public.pos_cashier_quote_before_146(jsonb)') is null then
  alter function public.pos_cashier_quote(jsonb) rename to pos_cashier_quote_before_146;
 end if;
 if to_regprocedure('public.pos_read_before_146()') is null then
  alter function public.pos_read() rename to pos_read_before_146;
 end if;
end $$;

create or replace function public.pos_cashier_quote(payload jsonb) returns jsonb
language plpgsql set search_path='' as $$
declare
 quote jsonb := public.pos_cashier_quote_before_146(payload);
 input record; choice jsonb; line jsonb; gross numeric; amount numeric;
 deductions numeric := 0; discount public.md_pos_discounts%rowtype;
begin
 for input in select item, n::integer-1 as idx
  from jsonb_array_elements(payload->'lines') with ordinality l(item,n)
  where item->'lineDiscount' is not null and item->'lineDiscount'<>'null'::jsonb
 loop
  choice:=input.item->'lineDiscount';
  select * into discount from public.md_pos_discounts
   where id=(choice->>'id')::uuid and active and version=(choice->>'version')::integer for share;
  if not found then raise exception 'Diskon produk berubah atau tidak aktif. Pilih ulang diskon.';end if;
  line:=quote->'lines'->input.idx;
  gross:=(line->>'qty')::numeric*(line->>'price')::numeric;
  amount:=least(gross,case when discount.kind='percent' then gross*discount.value/100 else discount.value end);
  line:=line||jsonb_build_object('lineDiscount',jsonb_build_object(
   'id',discount.id,'version',discount.version,'name',discount.name,'kind',discount.kind,'value',discount.value,'amount',amount));
  if input.item->>'barcode' is not null then line:=line||jsonb_build_object('barcode',input.item->>'barcode');end if;
  quote:=jsonb_set(quote,array['lines',input.idx::text],line);
  deductions:=deductions+amount;
 end loop;
 if deductions>0 then
  gross:=(quote->>'subtotal')::numeric;
  quote:=quote||jsonb_build_object('grossSubtotal',gross,'subtotal',gross-deductions);
 end if;
 return quote;
end $$;

-- Preserve the installed pricing, payment, shift, tracking, CRM and replay wrappers.
-- The retained stock engine uses gross prices. The ledger and shift see the net payment.
do $patch$
declare fn regprocedure:='public.pos_cashier_mutate_before_101(text,jsonb)'::regprocedure;
 definition text:=pg_get_functiondef(fn);
 old_payment text:='legacy_payload:=payload||jsonb_build_object(''paid'',v_subtotal);';
 new_payment text:='legacy_payload:=payload||jsonb_build_object(''paid'',coalesce((quote->>''grossSubtotal'')::numeric,v_subtotal));';
 old_order text:='subtotal=v_subtotal,discount=discount_doc,total=net,paid=v_paid where id=eid;';
 new_order text:=$body$subtotal=coalesce((quote->>'grossSubtotal')::numeric,v_subtotal),
   lines=case when quote ? 'grossSubtotal' then (
    select jsonb_agg(case when q.item ? 'lineDiscount' then l.item||jsonb_build_object('lineDiscount',q.item->'lineDiscount') else l.item end order by l.n)
    from jsonb_array_elements(lines) with ordinality l(item,n)
    join jsonb_array_elements(quote->'lines') with ordinality q(item,n) using(n)
   ) else lines end,discount=discount_doc,total=net,paid=v_paid where id=eid;$body$;
begin
 if strpos(definition,new_payment)>0 and strpos(definition,new_order)>0 then return;end if;
 if strpos(definition,old_payment)=0 or strpos(definition,old_order)=0 then
  raise exception 'Versi fungsi checkout belum sesuai untuk patch diskon produk';end if;
 execute replace(replace(definition,old_payment,new_payment),old_order,new_order);
end $patch$;

create or replace function public.pos_read() returns jsonb
language sql security definer set search_path='' as $$
 select public.pos_read_before_146() || jsonb_build_object('lineDiscountVersion',146)
$$;
revoke all on function public.pos_cashier_quote(jsonb),public.pos_cashier_quote_before_146(jsonb),
 public.pos_read_before_146() from public,anon,authenticated,service_role;
revoke all on function public.pos_read() from public,anon;
grant execute on function public.pos_read() to authenticated;
insert into public.md_pos_schema_versions(version) values(146) on conflict do nothing;
notify pgrst,'reload schema';
commit;
