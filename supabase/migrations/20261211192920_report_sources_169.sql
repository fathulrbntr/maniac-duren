begin;
-- Preserve the existing accounting rules and emit the originating document for each movement.

CREATE OR REPLACE FUNCTION md_supply.report_sale_sources(outlet uuid, through_day date)
 RETURNS TABLE(kind text, detail text, is_cash boolean, day date, amount numeric, source_id uuid, store_id uuid, document text)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  with outlets as (
    select id from public.md_pos_stores
    where location_type='store' and (outlet is null or id=outlet)
  ), orders as (
    select o.store_id,o.id,o.payment,o.total,o.paid_date,o.business_date,o.payment_status,o.void_meta
    from public.md_pos_order_runs o join outlets t on t.id=o.store_id
    where (o.payment_status='refunded' or (o.payment_status='paid' and o.status<>'cancelled'))
      and coalesce(o.paid_date,o.business_date)<=through_day
  ), sales as (
    select s.store_id,s.id,s.payment,s.total,s.sale_date,s.voided,s.voided_at
    from public.md_pos_sales s join outlets t on t.id=s.store_id
    where s.wholesale_order_id is null and s.sale_date<=through_day
      and not exists(select 1 from public.md_pos_order_runs o where o.id=s.id)
  )
  select 'sale',o.payment,o.payment='Tunai',coalesce(o.paid_date,o.business_date),o.total,o.id,o.store_id,null::text from orders o
  union all
  select 'refund',o.payment,o.payment='Tunai',
    coalesce((o.void_meta->>'date')::date,
      (select min(e.business_date) from public.md_pos_events e
       where e.action in ('order_void','order_cancel') and e.payload->>'orderId'=o.id::text),
      (select (e.created_at at time zone 'Asia/Jakarta')::date from public.md_pos_cashier_shift_entries e
       where e.source_kind='order' and e.source_id=o.id and e.kind='refund')),o.total,o.id,o.store_id,null::text
  from orders o where o.payment_status='refunded'
  union all select 'sale',s.payment,s.payment='Tunai',s.sale_date,s.total,s.id,s.store_id,null::text from sales s
  union all
  select 'refund',s.payment,s.payment='Tunai',
    coalesce((select min(e.business_date) from public.md_pos_events e
              where e.action='void' and e.payload->>'saleId'=s.id::text),
             (s.voided_at at time zone 'Asia/Jakarta')::date),s.total,s.id,s.store_id,null::text
  from sales s where s.voided;
$function$;
revoke all on function md_supply.report_sale_sources(uuid,date) from public,anon,authenticated;


CREATE OR REPLACE FUNCTION md_supply.report_wholesale_sources(outlet uuid, through_day date)
 RETURNS TABLE(kind text, detail text, is_cash boolean, day date, amount numeric, source_id uuid, store_id uuid, document text)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 select 'branch_wholesale_collection',p.method,p.method='cash',p.date,p.amount,p.id,o.source_id,o.invoice_no
 from md_supply.outbound_payments p
 join md_supply.outbound_orders o on o.id=p.order_id
 join public.md_pos_stores st on st.id=o.source_id and st.location_type='store'
 where o.kind='wholesale' and (outlet is null or o.source_id=outlet)
   and p.date<=through_day;
$function$;
revoke all on function md_supply.report_wholesale_sources(uuid,date) from public,anon,authenticated;


-- Compare every movement, including refunds and duplicated amounts, before replacing the delegates.
do $check$
begin
  if exists (
    (select * from public.pos_branch_sale_movements(null,current_date)
     except all select kind,detail,is_cash,day,amount from md_supply.report_sale_sources(null,current_date))
    union all
    (select kind,detail,is_cash,day,amount from md_supply.report_sale_sources(null,current_date)
     except all select * from public.pos_branch_sale_movements(null,current_date))
  ) then raise exception 'Rincian penjualan kas berbeda dari jurnal aktif'; end if;
end
$check$;

CREATE OR REPLACE FUNCTION public.pos_branch_sale_movements(outlet uuid, through_day date)
 RETURNS TABLE(kind text, detail text, is_cash boolean, day date, amount numeric)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select kind, detail, is_cash, day, amount
  from md_supply.report_sale_sources(outlet,through_day);
$function$;

CREATE OR REPLACE FUNCTION md_supply.branch_wholesale_collections(outlet uuid, through_day date)
 RETURNS TABLE(kind text, detail text, is_cash boolean, day date, amount numeric)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select kind, detail, is_cash, day, amount
  from md_supply.report_wholesale_sources(outlet,through_day);
$function$;

create or replace function md_supply.report_cash_data(start_day date,end_day date,outlet uuid,with_sources boolean)
returns jsonb language sql stable set search_path='' as $report$
with outlets as (
    select id from public.md_pos_stores where location_type='store' and (outlet is null or id=outlet)
  ), docs as (
    select o.id, o.invoice_no, case when o.kind='wholesale' then o.source_id else o.target_id end store_id,
      case when o.kind='wholesale' and exists(select from public.md_pos_stores src where src.id=o.source_id and src.location_type='store')
       then 'branch_wholesale' else o.kind end kind,
      o.total,(o.issued_at at time zone 'Asia/Jakarta')::date issued,o.status
    from md_supply.outbound_orders o where o.invoice_no is not null
      and (outlet is null or o.target_id=outlet or (o.kind='wholesale' and o.source_id=outlet))
    union all
    select t.id,t.invoice_no,t.target_id,'transfer',t.total,(t.created_at at time zone 'Asia/Jakarta')::date,t.status
    from md_supply.transfers t where t.invoice_no is not null and (outlet is null or t.target_id=outlet)
      and not exists(select 1 from md_supply.outbound_orders o where o.id=t.id)
  ), collections as (
    select p.id,p.order_id doc,p.date,p.amount from md_supply.outbound_payments p join docs d on d.id=p.order_id where p.date<=end_day
    union all
    select e.id,e.transfer_id,(e.at at time zone 'Asia/Jakarta')::date,(e.request->>'amount')::numeric
    from md_supply.events e join docs d on d.id=e.transfer_id where e.action='transfer_payment'
      and (e.at at time zone 'Asia/Jakarta')::date<=end_day
      and not exists(select 1 from md_supply.outbound_orders o where o.id=d.id)
  ), cancelled_docs as (
    select coalesce(e.transfer_id,(e.request->>'orderId')::uuid,e.id) doc,min((e.at at time zone 'Asia/Jakarta')::date) cancelled
    from md_supply.events e where e.action in ('transfer_cancel','outbound_cancel') group by 1
  ), expenses as (
    select x.*, (ev.at at time zone 'Asia/Jakarta')::date void_date
    from public.md_pos_expenses x left join public.md_pos_admin_events ev on ev.entity_id=x.id and ev.action='expense_void'
    where (outlet is null or x.store_id=outlet) and x.date<=end_day
  ), moves(kind,detail,is_cash,day,amount,source_id,store_id,document) as (
    select * from md_supply.report_sale_sources(outlet,end_day)
    union all
    select 'deposit','',true,v.day,v.amount,d.id,d.store_id,null::text from public.md_pos_cash_deposits d join outlets t on t.id=d.store_id
      cross join lateral (values(d.deposit_date,d.amount),((d.voided_at at time zone 'Asia/Jakarta')::date,-d.amount)) v(day,amount)
      where v.day is not null
    union all
    select coalesce(x.funding,'unassigned')||'_expense',x.category,x.payment='Tunai',v.day,v.amount,x.id,x.store_id,x.reference from expenses x
      cross join lateral (values(x.date,x.amount),(x.void_date,-x.amount)) v(day,amount) where v.day is not null
    union all
    select 'petty_disbursement','',false,(decided_at at time zone 'Asia/Jakarta')::date,amount,id,store_id,reference from md_supply.petty_requests
      where status='paid' and (outlet is null or store_id=outlet)
    union all
    select d.kind||'_collection','',false,p.date,p.amount,p.id,d.store_id,d.invoice_no from collections p join docs d on d.id=p.doc where d.kind<>'branch_wholesale'
    union all select * from md_supply.report_wholesale_sources(outlet,end_day)
    union all
    select d.kind||'_invoice','',false,d.issued,d.total,d.id,d.store_id,d.invoice_no from docs d
    union all
    select (case when loc.location_type='store' then 'retail_supplier_' else 'supplier_' end)||p.component,'',false,v.day,v.amount,p.id,plan.warehouse_id,plan.invoice_no from md_supply.note_payments p
      join md_supply.receipt_plans plan on plan.id=p.plan_id
      join public.md_pos_stores loc on loc.id=plan.warehouse_id
      left join md_supply.events ev on ev.id=p.void_event_id
      cross join lateral (values(p.paid_on,p.amount),((ev.at at time zone 'Asia/Jakarta')::date,-p.amount)) v(day,amount)
      where (outlet is null or loc.id=outlet) and v.day is not null
  ), sums as (
    select kind,detail,is_cash,coalesce(sum(amount) filter(where day<start_day),0) opening,
      coalesce(sum(amount) filter(where day>=start_day),0) amount
    from moves where day<=end_day group by kind,detail,is_cash
  ), balances as (
    select d.id,d.invoice_no as document,d.store_id,d.kind,d.issued as day,d.total,
      coalesce(p.paid,0) as paid,greatest(0,d.total-coalesce(p.paid,0)) as balance
    from docs d left join (select doc,sum(amount) paid from collections group by doc) p on p.doc=d.id
      left join cancelled_docs c on c.doc=d.id
    where d.issued<=end_day and (d.status<>'cancelled' or c.cancelled>end_day)
  ), receivables as (
    select kind,sum(balance) balance from balances group by kind
  ) select jsonb_build_object('branchStockVersion',132,'pettyCashVersion',130,'rows',coalesce((select jsonb_agg(to_jsonb(s) order by kind,detail,is_cash) from sums s),'[]'),
    'receivables',coalesce((select jsonb_object_agg(kind,balance) from receivables),'{}'),
    'sources',case when with_sources then coalesce((select jsonb_agg(to_jsonb(m) order by m.day desc,m.kind,m.source_id)
      from moves m where m.day between start_day and end_day),'[]'::jsonb) end,
    'balances',case when with_sources then coalesce((select jsonb_agg(to_jsonb(b) order by day,id)
      from balances b where balance>0),'[]'::jsonb) end,
    'undatedRefunds',(select count(*) from moves where kind='refund' and day is null));
$report$;
revoke all on function md_supply.report_cash_data(date,date,uuid,boolean) from public,anon,authenticated;

CREATE OR REPLACE FUNCTION public.pos_cash_flow_read(filters jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  start_day date := (filters->>'from')::date;
  end_day date := (filters->>'to')::date;
  outlet uuid := nullif(filters->>'store','')::uuid;
  report jsonb;
begin
  perform public.pos_require('backoffice');
  perform public.pos_require('finance');
  if start_day is null or end_day is null or start_day>end_day then raise exception 'Periode laporan tidak valid';end if;
  if outlet is not null and not exists(select 1 from public.md_pos_stores where id=outlet and location_type='store')
    then raise exception 'Pilih cabang toko';end if;

  report := md_supply.report_cash_data(start_day,end_day,outlet,coalesce((filters->>'sources')::boolean,false));
  return report || jsonb_build_object('turnoverDepositVersion',138,'wholesaleDepositVersion',162);
end$function$;

notify pgrst,'reload schema';
commit;
