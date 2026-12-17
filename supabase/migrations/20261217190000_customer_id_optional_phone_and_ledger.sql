-- Stable customer account identity; phone numbers are optional contact fields.
-- Existing sales are linked only by an exact, unique normalized phone match.
CREATE OR REPLACE FUNCTION private.enforce_company_customer_identity()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_phone text;
begin
 if new.collection<>'mberp_customers' then return new; end if;
 v_phone:=private.normalize_customer_phone(new.data->>'phone');
 if v_phone<>'' and (pg_catalog.length(v_phone)<7 or pg_catalog.length(v_phone)>15) then
   raise exception 'Enter a valid customer phone number or leave it blank';
 end if;
 if v_phone<>'' then
   perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(new.org_id::text||':customer-phone:'||v_phone,0));
   if exists(select 1 from public.etihad_records r where r.org_id=new.org_id and r.collection='mberp_customers' and r.record_id<>new.record_id and private.normalize_customer_phone(r.data->>'phone')=v_phone) then
     raise exception 'This phone number already belongs to an existing customer';
   end if;
 end if;
 new.branch_ids:=array[]::text[];
 new.data:=coalesce(new.data,'{}'::jsonb)||pg_catalog.jsonb_build_object('id',coalesce(nullif(new.data->>'id',''),new.record_id),'phoneNormalized',v_phone);
 return new;
end;
$function$;

DROP TRIGGER IF EXISTS etihad_enforce_company_customer_identity ON public.etihad_records;
CREATE TRIGGER etihad_enforce_company_customer_identity
 BEFORE INSERT OR UPDATE OF data,collection,org_id,branch_ids ON public.etihad_records
 FOR EACH ROW EXECUTE FUNCTION private.enforce_company_customer_identity();

-- Attach sales, payments and advances to one permanent customer record.
CREATE OR REPLACE FUNCTION private.attach_customer_account_identity()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
 v_name text;
 v_phone text;
 v_customer_id text;
 v_profile public.etihad_records%rowtype;
 v_sale public.etihad_records%rowtype;
 v_source_sale_id text;
begin
 if new.collection='mberp_sales' then
   v_name:=btrim(coalesce(new.data->>'customerName',''));
   if v_name='' or lower(v_name) in ('walk-in customer','walk in customer') then return new; end if;
   v_phone:=private.normalize_customer_phone(new.data->>'customerPhone');
   v_customer_id:=nullif(btrim(new.data->>'customerId'),'');
   if v_customer_id is not null then
     select * into v_profile from public.etihad_records c
      where c.org_id=new.org_id and c.collection='mberp_customers' and c.record_id=v_customer_id limit 1;
     if not found then raise exception 'Selected customer account does not exist'; end if;
     if v_phone<>'' and private.normalize_customer_phone(v_profile.data->>'phone')<>'' and v_phone<>private.normalize_customer_phone(v_profile.data->>'phone') then
       raise exception 'The selected customer ID and phone number belong to different customer records';
     end if;
   elsif v_phone<>'' then
     select * into v_profile from public.etihad_records c
      where c.org_id=new.org_id and c.collection='mberp_customers'
       and private.normalize_customer_phone(c.data->>'phone')=v_phone
      order by c.updated_at desc nulls last,c.record_id limit 1;
     if not found then
       v_customer_id:=pg_catalog.gen_random_uuid()::text;
       insert into public.etihad_records(org_id,collection,record_id,branch_ids,data,updated_by,updated_at)
       values(new.org_id,'mberp_customers',v_customer_id,array[]::text[],
        pg_catalog.jsonb_build_object('id',v_customer_id,'name',v_name,'phone',btrim(coalesce(new.data->>'customerPhone','')),
         'address','','email','','photoUrl','','notes','','active',true,'createdAt',pg_catalog.now(),'updatedAt',pg_catalog.now(),'source','sale_customer'),
        new.updated_by,pg_catalog.now());
       select * into v_profile from public.etihad_records c where c.org_id=new.org_id and c.collection='mberp_customers' and c.record_id=v_customer_id;
     end if;
   else
     v_customer_id:=pg_catalog.gen_random_uuid()::text;
     insert into public.etihad_records(org_id,collection,record_id,branch_ids,data,updated_by,updated_at)
     values(new.org_id,'mberp_customers',v_customer_id,array[]::text[],
       pg_catalog.jsonb_build_object('id',v_customer_id,'name',v_name,'phone','','address','','email','','photoUrl','','notes','','active',true,'createdAt',pg_catalog.now(),'updatedAt',pg_catalog.now(),'source','sale_customer'),
       new.updated_by,pg_catalog.now());
     select * into v_profile from public.etihad_records c where c.org_id=new.org_id and c.collection='mberp_customers' and c.record_id=v_customer_id;
   end if;
   new.data:=coalesce(new.data,'{}'::jsonb)||pg_catalog.jsonb_build_object(
     'customerId',v_profile.record_id,
     'customerName',coalesce(nullif(v_profile.data->>'name',''),v_name),
     'customerPhone',coalesce(v_profile.data->>'phone',''));
   return new;
 elsif new.collection='mberp_payments' then
   v_source_sale_id:=nullif(new.data->>'saleId','');
   if v_source_sale_id is not null then
     select * into v_sale from public.etihad_records s where s.org_id=new.org_id and s.collection='mberp_sales' and s.record_id=v_source_sale_id limit 1;
     if found and coalesce(v_sale.data->>'customerId','')<>'' then
       new.data:=coalesce(new.data,'{}'::jsonb)||pg_catalog.jsonb_build_object('customerId',v_sale.data->>'customerId','customerName',v_sale.data->>'customerName','customerPhone',coalesce(v_sale.data->>'customerPhone',''));
     end if;
   end if;
   return new;
 elsif new.collection='mberp_customer_account_credits' then
   v_source_sale_id:=coalesce(nullif(new.data->>'sourceSaleId',''),nullif(new.data->>'lastAppliedSaleId',''));
   if v_source_sale_id is not null then
     select * into v_sale from public.etihad_records s where s.org_id=new.org_id and s.collection='mberp_sales' and s.record_id=v_source_sale_id limit 1;
     if found and coalesce(v_sale.data->>'customerId','')<>'' then
       new.data:=coalesce(new.data,'{}'::jsonb)||pg_catalog.jsonb_build_object('customerId',v_sale.data->>'customerId','customerName',v_sale.data->>'customerName','customerPhone',coalesce(v_sale.data->>'customerPhone',''));
       return new;
     end if;
   end if;
   v_phone:=private.normalize_customer_phone(new.data->>'customerPhone');
   if v_phone<>'' then
     select c.record_id into v_customer_id from public.etihad_records c
      where c.org_id=new.org_id and c.collection='mberp_customers' and private.normalize_customer_phone(c.data->>'phone')=v_phone limit 1;
     if v_customer_id is not null then new.data:=coalesce(new.data,'{}'::jsonb)||pg_catalog.jsonb_build_object('customerId',v_customer_id); end if;
   end if;
   return new;
 end if;
 return new;
end;
$function$;

DROP TRIGGER IF EXISTS etihad_attach_customer_account_identity ON public.etihad_records;
CREATE TRIGGER etihad_attach_customer_account_identity
 BEFORE INSERT ON public.etihad_records
 FOR EACH ROW EXECUTE FUNCTION private.attach_customer_account_identity();

-- Backfill only sales whose normalized phone matches exactly one saved customer.
WITH phone_matches AS (
 SELECT s.org_id,s.record_id,c.record_id customer_id,
  count(*) OVER(PARTITION BY s.org_id,s.record_id) match_count
 FROM public.etihad_records s
 JOIN public.etihad_records c ON c.org_id=s.org_id AND c.collection='mberp_customers'
  AND private.normalize_customer_phone(c.data->>'phone')=private.normalize_customer_phone(s.data->>'customerPhone')
 WHERE s.collection='mberp_sales'
  AND coalesce(s.data->>'customerId','')=''
  AND private.normalize_customer_phone(s.data->>'customerPhone')<>''
)
UPDATE public.etihad_records s
 SET data=s.data||pg_catalog.jsonb_build_object('customerId',m.customer_id),
     updated_at=pg_catalog.now()
FROM phone_matches m
WHERE s.org_id=m.org_id AND s.record_id=m.record_id AND m.match_count=1;

-- Attach historical payments by their immutable sale reference.
UPDATE public.etihad_records p
 SET data=p.data||pg_catalog.jsonb_build_object('customerId',s.data->>'customerId'),
     updated_at=pg_catalog.now()
FROM public.etihad_records s
WHERE p.org_id=s.org_id AND p.collection='mberp_payments' AND s.collection='mberp_sales'
 AND p.data->>'saleId'=s.record_id AND coalesce(s.data->>'customerId','')<>''
 AND coalesce(p.data->>'customerId','')='';

-- Attach historical advance credits by source sale first, then exact phone.
UPDATE public.etihad_records c
 SET data=c.data||pg_catalog.jsonb_build_object('customerId',s.data->>'customerId'),
     updated_at=pg_catalog.now()
FROM public.etihad_records s
WHERE c.org_id=s.org_id AND c.collection='mberp_customer_account_credits' AND s.collection='mberp_sales'
 AND coalesce(c.data->>'sourceSaleId','')=s.record_id
 AND coalesce(s.data->>'customerId','')<>'' AND coalesce(c.data->>'customerId','')='';

UPDATE public.etihad_records c
 SET data=c.data||pg_catalog.jsonb_build_object('customerId',p.record_id),
     updated_at=pg_catalog.now()
FROM public.etihad_records p
WHERE c.org_id=p.org_id AND c.collection='mberp_customer_account_credits' AND p.collection='mberp_customers'
 AND private.normalize_customer_phone(c.data->>'customerPhone')<>''
 AND private.normalize_customer_phone(c.data->>'customerPhone')=private.normalize_customer_phone(p.data->>'phone')
 AND coalesce(c.data->>'customerId','')='';

CREATE OR REPLACE FUNCTION public.etihad_collect_customer_payment(p_org_id uuid, p_sale_id text, p_amount numeric, p_method text, p_note text, p_payment_id text, p_collecting_branch_id text, p_customer_phone text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_user uuid:=auth.uid(); v_role text; v_sale record; v_existing public.etihad_records%rowtype;
 v_invoice_branch text; v_collecting_branch text; v_collecting_branch_name text; v_balance numeric; v_paid numeric; v_total numeric; v_return_applied numeric:=0; v_phone text;
begin
 if v_user is null then raise exception 'Authentication required'; end if;
 if coalesce(p_amount,0)<=0 or coalesce(p_payment_id,'')='' or coalesce(p_sale_id,'')='' then raise exception 'Invoice, payment reference and a positive amount are required'; end if;
 select m.role into v_role from public.etihad_memberships m where m.org_id=p_org_id and m.user_id=v_user and m.active=true limit 1;
 if not found then raise exception 'Active business membership required'; end if;
 if v_role not in ('owner','manager','cashier','accountant') then raise exception 'Your role cannot collect customer payments'; end if;
 v_collecting_branch:=btrim(coalesce(p_collecting_branch_id,''));
 if v_collecting_branch='' or not public.etihad_record_access(p_org_id,'mberp_payments',array[v_collecting_branch]::text[],'insert') then
  raise exception 'You do not have permission to collect payments at this branch'; end if;
 select b.data->>'name' into v_collecting_branch_name from public.etihad_records b where b.org_id=p_org_id and b.collection='mberp_branches'
 and coalesce(b.data->>'id',b.record_id)=v_collecting_branch and coalesce(b.data->>'active','true')<>'false' limit 1;
 if v_collecting_branch_name is null then raise exception 'Select a valid active collection branch'; end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_org_id::text||':customer-payment:'||p_payment_id,0));
 select * into v_existing from public.etihad_records where org_id=p_org_id and collection='mberp_payments' and record_id=p_payment_id for update;
 if found then
  if v_existing.updated_by=v_user and v_existing.data->>'type'='sale_payment' and v_existing.data->>'saleId'=p_sale_id
   and coalesce(nullif(v_existing.data->>'amount','')::numeric,0)=p_amount and coalesce(v_existing.data->>'method','Cash')=coalesce(p_method,'Cash')
   and coalesce(v_existing.data->>'collectingBranchId','')=v_collecting_branch then
   return jsonb_build_object('success',true,'paymentId',p_payment_id,'alreadyRecorded',true,'balance',
    (select coalesce(nullif(data->>'balance','')::numeric,0) from public.etihad_records where org_id=p_org_id and collection='mberp_sales' and record_id=p_sale_id));
  end if;
  raise exception 'This payment reference already exists with different details';
 end if;
 select r.record_id,r.data,r.branch_ids into v_sale from public.etihad_records r where r.org_id=p_org_id and r.collection='mberp_sales' and r.record_id=p_sale_id for update;
 if not found then raise exception 'Invoice not found'; end if;
 if lower(coalesce(v_sale.data->>'status','')) in ('cancelled','returned') then raise exception 'Cancelled or fully returned invoices cannot receive payments'; end if;
 v_phone:=private.normalize_customer_phone(v_sale.data->>'customerPhone');
 if v_phone<>'' and v_phone<>private.normalize_customer_phone(p_customer_phone) then raise exception 'The selected invoice does not belong to this customer'; end if;
 if v_phone='' and coalesce(v_sale.data->>'customerId','')='' then raise exception 'This invoice has no linked customer account'; end if;
 v_invoice_branch:=coalesce(v_sale.data->>'branchId',v_sale.branch_ids[1]);
 v_balance:=coalesce(nullif(v_sale.data->>'balance','')::numeric,0); v_paid:=coalesce(nullif(v_sale.data->>'paid','')::numeric,0); v_total:=coalesce(nullif(v_sale.data->>'total','')::numeric,0);
 select coalesce(sum(case when data ? 'balanceApplied' and nullif(data->>'balanceApplied','') is not null then greatest(0,coalesce(nullif(data->>'balanceApplied','')::numeric,0))
  when data ? 'creditAmount' and nullif(data->>'creditAmount','') is not null then 0 else greatest(0,coalesce(nullif(data->>'amount','')::numeric,0)-coalesce(nullif(data->>'refundAmount','')::numeric,0)-coalesce(nullif(data->>'cashRefund','')::numeric,0)) end),0)
 into v_return_applied from public.etihad_records where org_id=p_org_id and collection='mberp_sales_returns' and data->>'saleId'=p_sale_id;
 if abs(v_total-v_paid-v_return_applied-v_balance)>0.01 then v_balance:=greatest(0,v_total-v_paid-v_return_applied); end if;
 if v_balance<=0.009 then raise exception 'This invoice has no outstanding balance'; end if;
 if p_amount>v_balance then raise exception 'Payment exceeds the remaining invoice balance of %',v_balance; end if;
 update public.etihad_records set data=v_sale.data||pg_catalog.jsonb_build_object('paid',v_paid+p_amount,'balance',v_balance-p_amount,'lastPaymentAt',pg_catalog.now()),
  updated_by=v_user,updated_at=pg_catalog.now() where org_id=p_org_id and collection='mberp_sales' and record_id=p_sale_id;
 insert into public.etihad_records(org_id,collection,record_id,branch_ids,data,updated_by)
 values(p_org_id,'mberp_payments',p_payment_id,array[v_collecting_branch],pg_catalog.jsonb_build_object(
  'id',p_payment_id,'date',pg_catalog.now(),'amount',p_amount,'method',coalesce(p_method,'Cash'),'type','sale_payment','saleId',p_sale_id,
  'invoiceNo',v_sale.data->>'invoiceNo','receiptNo','REC-'||coalesce(v_sale.data->>'invoiceNo',p_sale_id),
  'branchId',v_collecting_branch,'branchName',v_collecting_branch_name,'collectingBranchId',v_collecting_branch,'collectingBranchName',v_collecting_branch_name,
  'invoiceBranchId',v_invoice_branch,'invoiceBranchName',v_sale.data->>'branchName','customerId',v_sale.data->>'customerId','customerName',v_sale.data->>'customerName',
  'customerPhone',v_sale.data->>'customerPhone','note',coalesce(p_note,'Customer payment collected at another branch')),v_user);
 return jsonb_build_object('success',true,'paymentId',p_payment_id,'paid',v_paid+p_amount,'balance',v_balance-p_amount,
  'collectingBranchId',v_collecting_branch,'invoiceBranchId',v_invoice_branch);
end; $function$


REVOKE ALL ON FUNCTION public.etihad_collect_customer_payment(uuid,text,numeric,text,text,text,text,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.etihad_collect_customer_payment(uuid,text,numeric,text,text,text,text,text) TO authenticated;

CREATE OR REPLACE FUNCTION public.etihad_customer_account_lookup(p_org_id uuid, p_customer_id text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
 v_user uuid:=auth.uid(); v_role text; v_permissions jsonb:='{}'::jsonb; v_customer_id text; v_profile jsonb;
 v_sales jsonb:='[]'::jsonb; v_payments jsonb:='[]'::jsonb; v_credits jsonb:='[]'::jsonb;
 v_points numeric:=0; v_outstanding numeric:=0; v_advance numeric:=0; v_lifetime numeric:=0; v_invoice_count integer:=0;
begin
 if v_user is null then raise exception 'Authentication required'; end if;
 v_customer_id:=nullif(btrim(p_customer_id),'');
 if coalesce(v_customer_id,'')='' then raise exception 'Customer account ID is required'; end if;
 select m.role,coalesce(m.permissions,'{}'::jsonb) into v_role,v_permissions from public.etihad_memberships m
 where m.org_id=p_org_id and m.user_id=v_user and m.active=true limit 1;
 if not found then raise exception 'Active business membership required'; end if;
 if v_role not in ('owner','manager','accountant','cashier') then raise exception 'Your role cannot view customer accounts'; end if;
 if v_role='cashier' and (coalesce((v_permissions->>'sales')::boolean,false)=false or coalesce((v_permissions->>'payments')::boolean,false)=false) then
  raise exception 'Customer cross-branch history requires sales and payments permission'; end if;
 if not public.etihad_record_access(p_org_id,'mberp_customers',array[]::text[],'read') then raise exception 'Customer directory access is required'; end if;
 select c.data into v_profile from public.etihad_records c where c.org_id=p_org_id and c.collection='mberp_customers'
 and c.record_id=v_customer_id order by c.updated_at desc nulls last,c.record_id limit 1;
 with sale_rows as (
  select r.record_id,r.data,r.updated_at,coalesce(nullif(r.data->>'total','')::numeric,0) total,coalesce(nullif(r.data->>'paid','')::numeric,0) paid,
   coalesce(nullif(r.data->>'balance','')::numeric,0) stored_balance,coalesce(ret.applied,0) return_applied,lower(coalesce(r.data->>'status','')) status
  from public.etihad_records r left join lateral (
   select sum(case when x.data ? 'balanceApplied' and nullif(x.data->>'balanceApplied','') is not null then greatest(0,coalesce(nullif(x.data->>'balanceApplied','')::numeric,0))
    when x.data ? 'creditAmount' and nullif(x.data->>'creditAmount','') is not null then 0
    else greatest(0,coalesce(nullif(x.data->>'amount','')::numeric,0)-coalesce(nullif(x.data->>'refundAmount','')::numeric,0)-coalesce(nullif(x.data->>'cashRefund','')::numeric,0)) end) applied
   from public.etihad_records x where x.org_id=p_org_id and x.collection='mberp_sales_returns' and x.data->>'saleId'=r.record_id
  ) ret on true
  where r.org_id=p_org_id and r.collection='mberp_sales' and r.data->>'customerId'=v_customer_id and coalesce(r.data->>'recycleBinId','')=''
 ), balanced as (
  select *,case when status in ('cancelled','returned') then 0 when abs(total-paid-return_applied-stored_balance)>0.01 then greatest(0,total-paid-return_applied) else greatest(0,stored_balance) end server_balance from sale_rows
 )
 select coalesce(jsonb_agg(data||jsonb_build_object('serverBalance',server_balance,'balance',server_balance) order by coalesce(nullif(data->>'date','')::timestamptz,updated_at) desc nulls last),'[]'::jsonb),
  coalesce(sum(server_balance) filter(where status not in ('cancelled','returned')),0),coalesce(sum(total) filter(where status not in ('cancelled','returned')),0),
  count(*) filter(where status not in ('cancelled','returned')),
  coalesce(sum(floor(greatest(0,coalesce(nullif(data->>'loyaltyPointsEarned','')::numeric,0))*case when coalesce(nullif(data->>'loyaltyEligibleTotal','')::numeric,0)>0 then least(1,greatest(0,total/coalesce(nullif(data->>'loyaltyEligibleTotal','')::numeric,0))) else 1 end)
   -floor(greatest(0,coalesce(nullif(data->>'loyaltyPointsRedeemed','')::numeric,0))*case when coalesce(nullif(data->>'loyaltyEligibleTotal','')::numeric,0)>0 then least(1,greatest(0,total/coalesce(nullif(data->>'loyaltyEligibleTotal','')::numeric,0))) else 1 end))
   filter(where status not in ('cancelled','returned')),0)
 into v_sales,v_outstanding,v_lifetime,v_invoice_count,v_points from balanced;
 select coalesce(jsonb_agg(p.data order by coalesce(nullif(p.data->>'date','')::timestamptz,p.updated_at) desc nulls last),'[]'::jsonb) into v_payments
 from public.etihad_records p where p.org_id=p_org_id and p.collection='mberp_payments'
 and (p.data->>'customerId'=v_customer_id or p.data->>'saleId' in
  (select r.record_id from public.etihad_records r where r.org_id=p_org_id and r.collection='mberp_sales' and private.normalize_customer_phone(r.data->>'customerPhone')=v_customer_id))
 and coalesce(p.data->>'type','')<>'staff_tip';
 select coalesce(jsonb_agg(c.data order by coalesce(nullif(c.data->>'date','')::timestamptz,c.updated_at) desc nulls last),'[]'::jsonb),
  coalesce(sum(greatest(0,coalesce(nullif(c.data->>'balance','')::numeric,0))),0)
 into v_credits,v_advance from public.etihad_records c where c.org_id=p_org_id and c.collection='mberp_customer_account_credits'
 and c.data->>'customerId'=v_customer_id;
 if v_profile is null then
  select jsonb_build_object('id',null,'name',data->>'customerName','phone',data->>'customerPhone','active',true,'source','historical_sales') into v_profile
  from public.etihad_records where org_id=p_org_id and collection='mberp_sales' and data->>'customerId'=v_customer_id and coalesce(data->>'customerName','')<>''
  order by coalesce(nullif(data->>'date','')::timestamptz,updated_at) desc nulls last limit 1;
 end if;
 return jsonb_build_object('found',v_profile is not null,'profile',coalesce(v_profile,'null'::jsonb),'sales',v_sales,'payments',v_payments,'credits',v_credits,
  'loyaltyPoints',greatest(0,v_points),'outstanding',greatest(0,v_outstanding-v_advance),'advance',greatest(0,v_advance-v_outstanding),
  'grossOutstanding',v_outstanding,'grossAdvance',v_advance,'lifetimeSales',v_lifetime,'invoiceCount',v_invoice_count,'customerId',v_customer_id);
end; $function$


REVOKE ALL ON FUNCTION public.etihad_customer_account_lookup(uuid,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.etihad_customer_account_lookup(uuid,text) TO authenticated;

CREATE OR REPLACE FUNCTION public.etihad_reconcile_customer_account(p_org_id uuid, p_customer_id text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
 v_user uuid:=auth.uid();
 v_role text;
 v_branches text[];
 v_credit record;
 v_due record;
 v_credit_balance numeric;
 v_due_balance numeric;
 v_due_paid numeric;
 v_apply numeric;
 v_remaining numeric;
 v_payment_id text;
 v_total numeric:=0;
begin
 if v_user is null then raise exception 'Authentication required'; end if;
 if coalesce(p_customer_id,'')='' then raise exception 'Customer account ID is required'; end if;
 select role,coalesce(branch_ids,array[]::text[]) into v_role,v_branches
 from public.etihad_memberships
 where org_id=p_org_id and user_id=v_user and active=true limit 1;
 if not found then raise exception 'Active business membership required'; end if;
 if v_role not in ('owner','manager','cashier','accountant') then
   raise exception 'Your role cannot reconcile customer balances';
 end if;

 perform pg_catalog.pg_advisory_xact_lock(
   pg_catalog.hashtextextended(p_org_id::text||':customer-ledger:'||p_customer_id,0)
 );

 for v_credit in
   select r.record_id,r.data from public.etihad_records r
   where r.org_id=p_org_id and r.collection='mberp_customer_account_credits'
     and r.data->>'customerId'=p_customer_id
     and coalesce(nullif(r.data->>'balance','')::numeric,0)>0
   order by coalesce(r.data->>'date',''),r.record_id for update
 loop
   v_credit_balance:=coalesce(nullif(v_credit.data->>'balance','')::numeric,0);
   v_remaining:=v_credit_balance;
   for v_due in
     select r.record_id,r.data,r.branch_ids from public.etihad_records r
     where r.org_id=p_org_id and r.collection='mberp_sales'
       and r.data->>'customerId'=p_customer_id
       and coalesce(nullif(r.data->>'balance','')::numeric,0)>0
       -- Customer account settlement is organization-wide across branches.
     order by coalesce(r.data->>'date',''),r.record_id for update
   loop
     exit when v_remaining<=0;
     v_due_balance:=coalesce(nullif(v_due.data->>'balance','')::numeric,0);
     v_due_paid:=coalesce(nullif(v_due.data->>'paid','')::numeric,0);
     v_apply:=least(v_due_balance,v_remaining);
     update public.etihad_records
       set data=v_due.data||pg_catalog.jsonb_build_object(
         'balance',v_due_balance-v_apply,'paid',v_due_paid+v_apply,
         'lastPaymentAt',pg_catalog.now(),'settledByCustomerAdvance',true
       ),updated_by=v_user,updated_at=pg_catalog.now()
     where org_id=p_org_id and collection='mberp_sales' and record_id=v_due.record_id;
     v_payment_id:=pg_catalog.gen_random_uuid()::text;
     insert into public.etihad_records(org_id,collection,record_id,branch_ids,data,updated_by)
     values(p_org_id,'mberp_payments',v_payment_id,coalesce(v_due.branch_ids,array[]::text[]),
       pg_catalog.jsonb_build_object(
         'id',v_payment_id,'date',pg_catalog.now(),'amount',v_apply,
         'method','Customer advance','type','advance_applied',
         'saleId',v_due.record_id,'invoiceNo',v_due.data->>'invoiceNo',
         'receiptNo','ADV-RECON-'||coalesce(v_due.data->>'invoiceNo',v_due.record_id),
         'branchId',v_due.data->>'branchId','branchName',v_due.data->>'branchName',
         'customerId',v_due.data->>'customerId','customerName',v_due.data->>'customerName','customerPhone',v_due.data->>'customerPhone',
         'note','Existing customer advance automatically reconciled against previous outstanding.'
       ),v_user);
     v_remaining:=v_remaining-v_apply;
     v_total:=v_total+v_apply;
   end loop;
   update public.etihad_records
     set data=v_credit.data||pg_catalog.jsonb_build_object('balance',v_remaining,
       'lastAppliedAt',pg_catalog.now(),'reconciledOutstanding',v_credit_balance-v_remaining),
       updated_by=v_user,updated_at=pg_catalog.now()
   where org_id=p_org_id and collection='mberp_customer_account_credits' and record_id=v_credit.record_id;
 end loop;
 return pg_catalog.jsonb_build_object('success',true,'advanceApplied',v_total);
end;
$function$


REVOKE ALL ON FUNCTION public.etihad_reconcile_customer_account(uuid,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.etihad_reconcile_customer_account(uuid,text) TO authenticated;
