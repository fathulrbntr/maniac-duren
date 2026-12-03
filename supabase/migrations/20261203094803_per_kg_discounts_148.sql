-- An owner-configured fixed rupiah reduction to each kilogram sold.
begin;
set local lock_timeout='10s';
select pg_catalog.pg_advisory_xact_lock(71031,1102);

alter table public.md_pos_discounts drop constraint if exists md_pos_discounts_kind_check;
alter table public.md_pos_discounts add constraint md_pos_discounts_kind_check
 check (kind in ('percent','amount','per_kg'));

-- Use the canonical quote quantity and branch price. Only the versioned master
-- supplies the rate. A client that cannot display the kg basis must refresh first.
do $patch$
declare
 fn regprocedure := 'public.pos_cashier_quote(jsonb)'::regprocedure;
 definition text := pg_get_functiondef(fn);
 previous text := 'amount:=least(gross,case when discount.kind=''percent'' then gross*discount.value/100 else discount.value end);';
 updated text := $body$if discount.kind='per_kg' then
   if not exists(select from public.md_pos_products p where p.id=(line->>'productId')::uuid and
    (p.stock_unit='kg' or (p.stock_unit='kg_butir' and line->>'unit'='KG'))) then
    raise exception 'Diskon per kg hanya berlaku untuk produk yang dijual per kg';
   end if;
   if choice->>'basis' is distinct from 'kg' then
    raise exception 'Muat ulang POS dan pilih kembali diskon per kg';
   end if;
   amount:=(line->>'qty')::numeric * least((line->>'price')::numeric,discount.value);
  else
   amount:=least(gross,case when discount.kind='percent' then gross*discount.value/100 else discount.value end);
  end if;$body$;
begin
 if strpos(definition,updated)>0 then return; end if;
 if strpos(definition,previous)=0 then raise exception 'Pasang line-discounts-146 terlebih dahulu'; end if;
 execute replace(definition,previous,updated);
end $patch$;

-- An order-level approval has no weight basis. Retain the existing approval
-- authorization and quote binding for percentage and flat promotions.
do $patch$
declare
 fn regprocedure := 'public.pos_cashier_mutate_before_101(text,jsonb)'::regprocedure;
 definition text := pg_get_functiondef(fn);
 previous text := 'discount_amount:=least((quote->>''subtotal'')::numeric,case when d.kind=';
 guard text := 'if d.kind=''per_kg'' then raise exception ''Pilih diskon per kg pada baris produk''; end if;';
begin
 if strpos(definition,guard)>0 then return; end if;
 if strpos(definition,previous)=0 then raise exception 'Fungsi persetujuan diskon tidak sesuai'; end if;
 execute replace(definition,previous,guard||chr(10)||'   '||previous);
end $patch$;

do $$begin
 if to_regprocedure('public.pos_read_before_148()') is null then
  alter function public.pos_read() rename to pos_read_before_148;
 end if;
end $$;
create or replace function public.pos_read() returns jsonb
language sql security definer set search_path='' as $$
 select public.pos_read_before_148() || jsonb_build_object('lineDiscountVersion',148)
$$;
revoke all on function public.pos_read_before_148() from public,anon,authenticated,service_role;
revoke all on function public.pos_read() from public,anon;
grant execute on function public.pos_read() to authenticated;
insert into public.md_pos_schema_versions(version) values(148) on conflict do nothing;
notify pgrst,'reload schema';
commit;
