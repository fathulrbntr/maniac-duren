-- 162. Wholesale collections belong to the source branch and join its PT deposit.
-- Invoice revenue and HPP remain in the existing dispatch ledger. Collections
-- are read from the existing payment rows, never reposted as another sale.
begin;
set local lock_timeout='10s';
select pg_catalog.pg_advisory_xact_lock(71031,1102);

do $check$
begin
 if not exists(select from public.md_pos_schema_versions where version=161) then
  raise exception 'Pasang wholesale barang satuan 161 sebelum setoran wholesale 162';
 end if;
end $check$;

create or replace function md_supply.branch_wholesale_collections(outlet uuid,through_day date)
returns table(kind text,detail text,is_cash boolean,day date,amount numeric)
language sql stable set search_path='' as $body$
 select 'branch_wholesale_collection',p.method,p.method='cash',p.date,p.amount
 from md_supply.outbound_payments p
 join md_supply.outbound_orders o on o.id=p.order_id
 join public.md_pos_stores st on st.id=o.source_id and st.location_type='store'
 where o.kind='wholesale' and (outlet is null or o.source_id=outlet)
   and p.date<=through_day;
$body$;
revoke all on function md_supply.branch_wholesale_collections(uuid,date)
 from public,anon,authenticated,service_role;

create or replace function public.pos_deposit_summary(outlet uuid)
returns jsonb language sql stable set search_path='' as $body$
 with cutoff as (select (now() at time zone 'Asia/Jakarta')::date today),
 movements as (
  select m.day,m.is_cash,case when m.kind='refund' then -m.amount else m.amount end amount,t.today
  from cutoff t cross join lateral public.pos_branch_sale_movements(outlet,t.today) m
  where outlet is not null and (m.day<=t.today or m.day is null)
 ), sales as (
  select coalesce(sum(amount),0) net_sales,
    coalesce(sum(amount) filter(where is_cash),0) net_cash,
    coalesce(sum(amount) filter(where day=today),0) sales_today from movements
 ), wholesale as (
  select coalesce(sum(m.amount),0) collected,
    coalesce(sum(m.amount) filter(where m.is_cash),0) cash,
    coalesce(sum(m.amount) filter(where m.day=t.today),0) collected_today
  from cutoff t cross join lateral md_supply.branch_wholesale_collections(outlet,t.today) m
  where outlet is not null
 ), deposits as (
  select coalesce(sum(amount),0) deposited,count(*) count from public.md_pos_cash_deposits
  where store_id=outlet and voided_at is null
 )
 select jsonb_build_object('storeId',outlet,'netCash',net_cash+cash,'netSales',net_sales,
  'salesToday',sales_today,'wholesaleCollected',collected,'wholesaleToday',collected_today,
  'receiptsTotal',net_sales+collected,'receiptsToday',sales_today+collected_today,
  'deposited',deposited,'pending',net_sales+collected-deposited,'count',count)
 from sales,wholesale,deposits;
$body$;
revoke all on function public.pos_deposit_summary(uuid) from public,anon,authenticated;

create or replace function pg_temp.edit_wholesale_deposits(fn regprocedure,previous text,replacement text)
returns void language plpgsql as $body$
declare definition text:=pg_get_functiondef(fn);
begin
 if strpos(definition,replacement)>0 then return;end if;
 if cardinality(string_to_array(definition,previous))<>2 then
  raise exception 'Definisi % berbeda; setoran wholesale 162 dibatalkan',fn;
 end if;
 execute replace(definition,previous,replacement);
end $body$;

select pg_temp.edit_wholesale_deposits('public.pos_cash_flow_read(jsonb)',
 $old$select d.kind||'_collection','',false,p.date,p.amount from collections p join docs d on d.id=p.doc$old$,
 $new$select d.kind||'_collection','',false,p.date,p.amount from collections p join docs d on d.id=p.doc where d.kind<>'branch_wholesale'
    union all select * from md_supply.branch_wholesale_collections(outlet,end_day)$new$);
select pg_temp.edit_wholesale_deposits('public.pos_cash_flow_read(jsonb)',
 $old$'turnoverDepositVersion',138$old$,
 $new$'turnoverDepositVersion',138,'wholesaleDepositVersion',162$new$);

-- The epoch wrapper validates this field before the strict legacy validator.
-- Accept its envelope key while keeping dates, actor and unknown fields blocked.
select pg_temp.edit_wholesale_deposits('public.pos_cash_deposit_mutate_before_epoch_142(text,jsonb)',
 $old$k not in ('id','storeId','amount','bank','proof')$old$,
 $new$k not in ('id','storeId','amount','bank','proof','dataEpoch')$new$);
select pg_temp.edit_wholesale_deposits('public.pos_cash_deposit_mutate_before_epoch_142(text,jsonb)',
 $old$k not in ('id','depositId','reason')$old$,
 $new$k not in ('id','depositId','reason','dataEpoch')$new$);

-- The recipient is fixed by the source branch, not a client-selected account.
select pg_temp.edit_wholesale_deposits('md_supply.outbound_json(md_supply.outbound_orders,boolean)',
 $old$'paymentMode',o.payment_mode,'payments'$old$,
 $new$'paymentMode',o.payment_mode,'collectionAccount',case when o.kind='wholesale' and exists(select from public.md_pos_stores where id=o.source_id and location_type='store') then 'branch' end,'collectionStoreId',case when o.kind='wholesale' and exists(select from public.md_pos_stores where id=o.source_id and location_type='store') then o.source_id end,'payments'$new$);

-- Payment deltas update the deposit balance immediately without a full reread.
select pg_temp.edit_wholesale_deposits('md_supply.outbound_result(uuid,uuid)',
 $old$jsonb_build_object('supplyDelta',true,'outbound'$old$,
 $new$jsonb_build_object('supplyDelta',true,'cashDepositSummary',case when e.action in ('outbound_issue','outbound_payment') and o.kind='wholesale' and public.pos_deposit_allowed(o.source_id) and exists(select from public.md_pos_stores where id=o.source_id and location_type='store') then jsonb_build_array(public.pos_deposit_summary(o.source_id)) else null end,'outbound'$new$);

select pg_temp.edit_wholesale_deposits('public.pos_read()',
 $old$'wholesaleUnitVersion',161$old$,
 $new$'wholesaleUnitVersion',161,'wholesaleDepositVersion',162$new$);

insert into public.md_pos_schema_versions(version) values(162) on conflict do nothing;
notify pgrst,'reload schema';
commit;
