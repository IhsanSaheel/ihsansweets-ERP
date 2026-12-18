CREATE OR REPLACE FUNCTION private.etihad_edit_sale(p_org_id uuid, p_sale_id text, p_items jsonb, p_subtotal numeric, p_discount numeric, p_tax_id text, p_tax_name text, p_tax_rate numeric, p_tax_type text, p_tax_amount numeric, p_total numeric, p_note text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
 v_user uuid:=auth.uid(); v_role text; v_branches text[]; v_sale record;
 v_branch text; v_old_item record; v_new_item jsonb; v_product record;
 v_batch record; v_alloc record; v_qty numeric; v_left numeric; v_take numeric;
 v_old_qty numeric; v_restored numeric; v_current numeric; v_available numeric;
 v_batch_count integer; v_item_total numeric:=0; v_expected_tax numeric:=0; v_expected_total numeric; v_discount numeric:=0;
 v_paid numeric; v_new_paid numeric; v_refund numeric:=0; v_cash_refund numeric:=0; v_advance_total numeric:=0; v_advance_to_restore numeric:=0; v_advance_restored numeric:=0; v_remaining_advance numeric:=0; v_payment_count integer; v_payment_total numeric; v_payment_method_count integer; v_refund_method text; v_advance_alloc record; v_credit record; v_advance_payment record;
 v_mov text; v_audit jsonb; v_now timestamptz:=pg_catalog.now();
begin
 if v_user is null then raise exception 'Authentication required'; end if;
 if p_org_id is null or coalesce(p_sale_id,'')='' or jsonb_typeof(p_items)<>'array' or jsonb_array_length(p_items)=0 then
  raise exception 'A valid invoice and at least one product are required';
 end if;
 if coalesce(p_subtotal,-1)<0 or coalesce(p_discount,-1)<0 or coalesce(p_tax_amount,-1)<0 or coalesce(p_tax_rate,-1)<0 or coalesce(p_total,-1)<0 then
  raise exception 'Invoice amounts and tax rates must be zero or greater';
 end if;
 select role,coalesce(branch_ids,array[]::text[]) into v_role,v_branches
 from public.etihad_memberships where org_id=p_org_id and user_id=v_user and active=true limit 1;
 if not found or v_role not in ('owner','manager') then
  raise exception 'Only an owner or manager can edit a completed sale';
 end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_org_id::text||':edit-sale:'||p_sale_id,0));
 select record_id,data,branch_ids into v_sale from public.etihad_records
 where org_id=p_org_id and collection='mberp_sales' and record_id=p_sale_id for update;
 if not found then raise exception 'Original invoice not found'; end if;
 if coalesce(v_sale.data->>'status','') in ('cancelled','draft','pending','pending_sync') then
  raise exception 'Only a confirmed, active invoice can be edited';
 end if;
 v_branch:=coalesce(v_sale.data->>'branchId',v_sale.branch_ids[1]);
 if v_role<>'owner' and not(v_branch=any(v_branches)) then raise exception 'You do not have access to the original sale branch'; end if;
 if exists(select 1 from public.etihad_records r where r.org_id=p_org_id and r.collection='mberp_sales_returns' and r.data->>'saleId'=p_sale_id) then
  raise exception 'This invoice has previous returns and cannot be edited. Use the return workflow for returned goods.';
 end if;
 if coalesce(nullif(v_sale.data->>'staffTip','')::numeric,0)>0
  or (
    exists (
      select 1 from public.etihad_records ap
      where ap.org_id=p_org_id and ap.collection='mberp_payments'
        and ap.data->>'saleId'=p_sale_id and ap.data->>'type'='advance_applied'
        and coalesce(nullif(ap.data->>'amount','')::numeric,0)>0
    )
    and (
      (select count(*) from public.etihad_records ap
       where ap.org_id=p_org_id and ap.collection='mberp_payments'
        and ap.data->>'saleId'=p_sale_id and ap.data->>'type'='advance_applied') <> 1
      or abs(coalesce(nullif(v_sale.data->>'advanceUsed','')::numeric,0) -
        (select coalesce(sum(coalesce(nullif(ap.data->>'amount','')::numeric,0)),0)
         from public.etihad_records ap
         where ap.org_id=p_org_id and ap.collection='mberp_payments'
          and ap.data->>'saleId'=p_sale_id and ap.data->>'type'='advance_applied')) > 0.01
      or abs(
        (select coalesce(sum(coalesce(nullif(a.data->>'amount','')::numeric,0)),0)
         from public.etihad_records a
         where a.org_id=p_org_id and a.collection='mberp_customer_credit_allocations'
          and a.data->>'saleId'=p_sale_id and a.data->>'type'='advance_applied'
          and coalesce(a.data->>'status','active')='active')
        -
        (select coalesce(sum(coalesce(nullif(ap.data->>'amount','')::numeric,0)),0)
         from public.etihad_records ap
         where ap.org_id=p_org_id and ap.collection='mberp_payments'
          and ap.data->>'saleId'=p_sale_id and ap.data->>'type'='advance_applied')
      ) > 0.01
      or exists (
        select 1 from public.etihad_records a
        where a.org_id=p_org_id and a.collection='mberp_customer_credit_allocations'
          and a.data->>'saleId'=p_sale_id and a.data->>'type'='advance_applied'
          and coalesce(a.data->>'status','active')='active'
          and (
            coalesce(a.data->>'sourceCreditId','')=''
            or not exists (
              select 1 from public.etihad_records c
              where c.org_id=p_org_id and c.collection='mberp_customer_account_credits'
                and c.record_id=a.data->>'sourceCreditId'
                and (c.data->>'sourceSaleId'=p_sale_id or case when coalesce(v_sale.data->>'customerId','')<>'' then c.data->>'customerId'=v_sale.data->>'customerId' when coalesce(v_sale.data->>'customerPhone','')<>'' then c.data->>'customerPhone'=v_sale.data->>'customerPhone' else false end)
            )
          )
      )
    )
  ) then
  raise exception 'This invoice includes a customer advance or staff tip whose source allocation is not fully reconciled. It is protected from editing until its history is reconciled.';
 end if;
 -- Previous-outstanding settlement is a separate payment against an older invoice.
 -- Editing this checkout changes only this invoice's own paid amount; the cash already
 -- allocated to the older invoice remains received and must not be reversed or refunded.
 v_advance_total:=coalesce(nullif(v_sale.data->>'advanceUsed','')::numeric,0);
 if v_advance_total>0 then
  select coalesce(sum(coalesce(nullif(a.data->>'amount','')::numeric,0)),0) into v_remaining_advance
  from public.etihad_records a where a.org_id=p_org_id and a.collection='mberp_customer_credit_allocations'
   and a.data->>'saleId'=p_sale_id and a.data->>'type'='advance_applied'
   and coalesce(a.data->>'status','active')='active';
  if abs(v_remaining_advance-v_advance_total)>0.01 then
   raise exception 'This invoice has no complete source allocation history for its customer advance. It is protected from editing until the advance history is reconciled.';
  end if;
 end if;
 v_paid:=coalesce(nullif(v_sale.data->>'paid','')::numeric,0);
 v_discount:=coalesce(nullif(v_sale.data->>'discount','')::numeric,0);
 if abs(p_discount-v_discount)>0.01 or p_discount>p_subtotal then raise exception 'The original invoice discount must be retained and cannot exceed the revised subtotal.'; end if;
 v_refund:=greatest(0,v_paid-p_total);
 v_advance_to_restore:=least(v_refund,v_advance_total);
 v_cash_refund:=v_refund-v_advance_to_restore;
 if v_cash_refund>0 and coalesce(v_payment_method_count,0)>1 then
  raise exception 'This invoice was paid using multiple methods. Reconcile its original payment split before editing it to a lower total.';
 end if;
 v_new_paid:=least(v_paid,p_total);
 if coalesce(p_tax_type,'none')='inclusive' then
  v_expected_tax:=case when p_tax_rate=0 then 0 else (p_subtotal-p_discount)*p_tax_rate/(100+p_tax_rate) end;
  v_expected_total:=p_subtotal-p_discount;
 elsif coalesce(p_tax_type,'none')='exclusive' then
  v_expected_tax:=(p_subtotal-p_discount)*p_tax_rate/100; v_expected_total:=p_subtotal-p_discount+v_expected_tax;
 elsif coalesce(p_tax_type,'none')='none' then
  v_expected_tax:=0; v_expected_total:=p_subtotal-p_discount;
 else raise exception 'Invalid tax type'; end if;
 if abs(p_tax_amount-v_expected_tax)>0.02 or abs(p_total-v_expected_total)>0.02 then
  raise exception 'Tax or total does not match the revised invoice lines';
 end if;
 select coalesce(sum(coalesce(nullif(x.value->>'qty','')::numeric,0)*coalesce(nullif(x.value->>'price','')::numeric,0)),0)
 into v_item_total from pg_catalog.jsonb_array_elements(p_items) x(value);
 if abs(v_item_total-p_subtotal)>0.02 then raise exception 'Invoice subtotal does not match its revised product lines'; end if;
 if exists(select 1 from pg_catalog.jsonb_array_elements(p_items) x(value)
  where coalesce(x.value->>'productId','')='' or coalesce(nullif(x.value->>'qty','')::numeric,0)<=0
   or coalesce(nullif(x.value->>'price','')::numeric,-1)<0) then
  raise exception 'Each product must have a valid ID, positive quantity and non-negative price';
 end if;
 select count(*),
  coalesce(sum(case when r.data->>'type' in ('sale_payment','advance_applied') then coalesce(nullif(r.data->>'amount','')::numeric,0)
   when r.data->>'type'='sales_return_refund' and coalesce((r.data->>'invoiceEditRefund')::boolean,false) then -coalesce(nullif(r.data->>'amount','')::numeric,0) else 0 end),0),
  count(distinct r.data->>'method') filter(where r.data->>'type'='sale_payment'),max(r.data->>'method') filter(where r.data->>'type'='sale_payment')
 into v_payment_count,v_payment_total,v_payment_method_count,v_refund_method
 from public.etihad_records r where r.org_id=p_org_id and r.collection='mberp_payments'
  and r.data->>'saleId'=p_sale_id and r.data->>'type' in ('sale_payment','advance_applied','sales_return_refund');
 if abs(v_payment_total-v_paid)>0.01 then
  raise exception 'Recorded payments do not add up to the invoice paid amount. Reconcile its payment history before editing.';
 end if;
 -- Restore the original stock and exact original batch allocations first.
 for v_old_item in
  select value->>'productId' product_id,sum(coalesce(nullif(value->>'qty','')::numeric,0)) qty,
   min(coalesce(value->>'name','Product')) product_name
  from pg_catalog.jsonb_array_elements(v_sale.data->'items')
  group by value->>'productId'
 loop
  if v_old_item.qty<=0 then raise exception 'Original invoice contains an invalid quantity'; end if;
  select record_id,data,branch_ids into v_product from public.etihad_records
   where org_id=p_org_id and collection='mberp_products' and record_id=v_old_item.product_id for update;
  if not found or coalesce(v_product.data->>'branchId',v_product.branch_ids[1])<>v_branch then
   raise exception 'Original product % is missing or no longer assigned to this branch',v_old_item.product_name;
  end if;
  update public.etihad_records set data=pg_catalog.jsonb_set(v_product.data,'{qty}',
   pg_catalog.to_jsonb(coalesce(nullif(v_product.data->>'qty','')::numeric,0)+v_old_item.qty),true),
   updated_by=v_user,updated_at=v_now
  where org_id=p_org_id and collection='mberp_products' and record_id=v_product.record_id;
  select count(*) into v_batch_count from public.etihad_records b
   where b.org_id=p_org_id and b.collection='mberp_stock_batches'
    and b.data->>'productId'=v_old_item.product_id
    and coalesce(b.data->>'branchId',b.branch_ids[1])=v_branch
    and coalesce(b.data->>'status','active')<>'cancelled';
  select coalesce(sum(abs(coalesce(nullif(m.data->>'qty','')::numeric,0))),0) into v_restored
   from public.etihad_records m where m.org_id=p_org_id and m.collection='mberp_stock_batch_movements'
    and m.data->>'type'='sale_deduction' and m.data->>'saleId'=p_sale_id
    and m.data->>'productId'=v_old_item.product_id;
  if v_batch_count>0 and abs(v_restored-v_old_item.qty)>0.000001 then
   raise exception 'Original batch allocation for % is incomplete. No changes were made; use stock reconciliation first.',v_old_item.product_name;
  end if;
  for v_alloc in select record_id,data from public.etihad_records
   where org_id=p_org_id and collection='mberp_stock_batch_movements'
    and data->>'type'='sale_deduction' and data->>'saleId'=p_sale_id
    and data->>'productId'=v_old_item.product_id for update
  loop
   v_take:=abs(coalesce(nullif(v_alloc.data->>'qty','')::numeric,0));
   if coalesce(v_alloc.data->>'batchId','')='' then
    update public.etihad_records
     set data=pg_catalog.jsonb_set(data,'{type}',to_jsonb('sale_edit_superseded'::text),true),
         updated_by=v_user,updated_at=v_now
     where org_id=p_org_id and collection='mberp_stock_batch_movements' and record_id=v_alloc.record_id;
    v_mov:=pg_catalog.gen_random_uuid()::text;
    insert into public.etihad_records(org_id,collection,record_id,branch_ids,data,updated_by)
    values(p_org_id,'mberp_stock_batch_movements',v_mov,array[v_branch],
     pg_catalog.jsonb_build_object('id',v_mov,'type','sale_edit_unallocated_restoration',
      'date',v_now,'saleId',p_sale_id,'invoiceNo',v_sale.data->>'invoiceNo',
      'productId',v_old_item.product_id,'productName',v_old_item.product_name,
      'branchId',v_branch,'qty',v_take,'sourceMovementId',v_alloc.record_id,
      'note','Unallocated negative inventory restored during invoice edit'),v_user);
    continue;
   end if;
   select record_id,data into v_batch from public.etihad_records
    where org_id=p_org_id and collection='mberp_stock_batches'
     and record_id=v_alloc.data->>'batchId' for update;
   if not found then raise exception 'Original stock batch is missing. No changes were made'; end if;
   update public.etihad_records set data=v_batch.data||pg_catalog.jsonb_build_object(
    'remainingQty',coalesce(nullif(v_batch.data->>'remainingQty','')::numeric,0)+v_take,
    'status',case when coalesce(v_batch.data->>'expiryDate','9999-12-31')::date<(pg_catalog.now() at time zone 'Asia/Karachi')::date then 'expired' else 'active' end,
    'lastSaleEditAt',v_now),updated_by=v_user,updated_at=v_now
   where org_id=p_org_id and collection='mberp_stock_batches' and record_id=v_batch.record_id;
   update public.etihad_records set data=pg_catalog.jsonb_set(data,'{type}',to_jsonb('sale_edit_superseded'::text),true),
    updated_by=v_user,updated_at=v_now
   where org_id=p_org_id and collection='mberp_stock_batch_movements' and record_id=v_alloc.record_id;
   v_mov:=pg_catalog.gen_random_uuid()::text;
   insert into public.etihad_records(org_id,collection,record_id,branch_ids,data,updated_by)
   values(p_org_id,'mberp_stock_batch_movements',v_mov,array[v_branch],
    pg_catalog.jsonb_build_object('id',v_mov,'type','sale_edit_restoration','date',v_now,
     'saleId',p_sale_id,'invoiceNo',v_sale.data->>'invoiceNo','productId',v_old_item.product_id,
     'productName',v_old_item.product_name,'batchId',v_batch.record_id,'batchNo',v_batch.data->>'batchNo',
     'branchId',v_branch,'qty',v_take,'sourceMovementId',v_alloc.record_id,
     'note','Original batch quantity restored during invoice edit'),v_user);
  end loop;
 end loop;
 -- Refresh the revised lines with locked, database-authoritative base-unit costs.
 p_items := (
   private.etihad_snapshot_sale_costs(
     p_org_id,
     v_branch,
     pg_catalog.jsonb_build_object('items', p_items)
   )->'items'
 );
 -- Deduct the revised items and allocate tracked stock by FEFO.
 for v_new_item in select value from pg_catalog.jsonb_array_elements(p_items)
 loop
  v_qty:=coalesce(nullif(v_new_item->>'qty','')::numeric,0);
  select record_id,data,branch_ids into v_product from public.etihad_records
   where org_id=p_org_id and collection='mberp_products' and record_id=v_new_item->>'productId' for update;
  if not found or coalesce(v_product.data->>'branchId',v_product.branch_ids[1])<>v_branch
   or not(v_branch=any(v_product.branch_ids)) then
   raise exception 'Product % is not available at the original invoice branch',coalesce(v_new_item->>'name','');
  end if;
  v_current:=coalesce(nullif(v_product.data->>'qty','')::numeric,0);
  if v_current < v_qty and coalesce((select nullif(data->>'allowNegativeStock','')::boolean from public.etihad_records where org_id=p_org_id and collection='mberp_inventory_settings' and record_id='default' limit 1),true)=false then raise exception 'Insufficient stock for %: available %, requested %', coalesce(v_new_item->>'name','product'), v_current, v_qty; end if;
  update public.etihad_records set data=pg_catalog.jsonb_set(v_product.data,'{qty}',to_jsonb(v_current-v_qty),true),
   updated_by=v_user,updated_at=v_now
  where org_id=p_org_id and collection='mberp_products' and record_id=v_product.record_id;
  select count(*) into v_batch_count from public.etihad_records b
   where b.org_id=p_org_id and b.collection='mberp_stock_batches'
    and b.data->>'productId'=v_new_item->>'productId'
    and coalesce(b.data->>'branchId',b.branch_ids[1])=v_branch
    and coalesce(b.data->>'status','active')<>'cancelled';
  if v_batch_count>0 then
   select coalesce(sum(coalesce(nullif(b.data->>'remainingQty','')::numeric,0)),0) into v_available
    from public.etihad_records b where b.org_id=p_org_id and b.collection='mberp_stock_batches'
     and b.data->>'productId'=v_new_item->>'productId'
     and coalesce(b.data->>'branchId',b.branch_ids[1])=v_branch
     and coalesce(b.data->>'status','active')='active'
     and coalesce(b.data->>'expiryDate','9999-12-31')::date>=(pg_catalog.now() at time zone 'Asia/Karachi')::date;
   -- Consume available unexpired batches and record any remainder as unallocated.
   v_left:=v_qty;
   for v_batch in select record_id,data from public.etihad_records b
    where b.org_id=p_org_id and b.collection='mberp_stock_batches'
     and b.data->>'productId'=v_new_item->>'productId'
     and coalesce(b.data->>'branchId',b.branch_ids[1])=v_branch
     and coalesce(b.data->>'status','active')='active'
     and coalesce(b.data->>'expiryDate','9999-12-31')::date>=(pg_catalog.now() at time zone 'Asia/Karachi')::date
     and coalesce(nullif(b.data->>'remainingQty','')::numeric,0)>0
    order by coalesce(b.data->>'expiryDate','9999-12-31'),coalesce(b.data->>'receivedDate','0001-01-01'),b.record_id for update
   loop
    exit when v_left<=0;
    v_take:=least(v_left,coalesce(nullif(v_batch.data->>'remainingQty','')::numeric,0));
    update public.etihad_records set data=v_batch.data||pg_catalog.jsonb_build_object(
     'remainingQty',coalesce(nullif(v_batch.data->>'remainingQty','')::numeric,0)-v_take,
     'lastSaleAt',v_now,'status',case when coalesce(nullif(v_batch.data->>'remainingQty','')::numeric,0)-v_take<=0 then 'depleted' else 'active' end),
     updated_by=v_user,updated_at=v_now
    where org_id=p_org_id and collection='mberp_stock_batches' and record_id=v_batch.record_id;
    v_mov:=pg_catalog.gen_random_uuid()::text;
    insert into public.etihad_records(org_id,collection,record_id,branch_ids,data,updated_by)
    values(p_org_id,'mberp_stock_batch_movements',v_mov,array[v_branch],
     pg_catalog.jsonb_build_object('id',v_mov,'type','sale_deduction','date',v_now,'saleId',p_sale_id,
      'invoiceNo',v_sale.data->>'invoiceNo','productId',v_new_item->>'productId',
      'productName',v_new_item->>'name','batchId',v_batch.record_id,'batchNo',v_batch.data->>'batchNo',
      'branchId',v_branch,'branchName',v_sale.data->>'branchName','qty',-v_take,
      'remainingQtyAfter',coalesce(nullif(v_batch.data->>'remainingQty','')::numeric,0)-v_take,
      'note','FEFO allocation after invoice edit'),v_user);
    v_left:=v_left-v_take;
   end loop;
   if v_left>0.000001 then
    v_mov:=pg_catalog.gen_random_uuid()::text;
    insert into public.etihad_records(org_id,collection,record_id,branch_ids,data,updated_by)
    values(p_org_id,'mberp_stock_batch_movements',v_mov,array[v_branch],
     pg_catalog.jsonb_build_object('id',v_mov,'type','sale_deduction','date',v_now,
      'saleId',p_sale_id,'invoiceNo',v_sale.data->>'invoiceNo',
      'productId',v_new_item->>'productId','productName',v_new_item->>'name',
      'branchId',v_branch,'branchName',v_sale.data->>'branchName','qty',-v_left,
      'note','Unallocated negative inventory: edited invoice exceeded unexpired batch stock'),v_user);
   end if;
  end if;
 end loop;
 if v_advance_to_restore>0 then
  v_remaining_advance:=v_advance_to_restore;
  for v_advance_alloc in select a.record_id,a.data from public.etihad_records a
   where a.org_id=p_org_id and a.collection='mberp_customer_credit_allocations'
    and a.data->>'saleId'=p_sale_id and a.data->>'type'='advance_applied'
    and coalesce(a.data->>'status','active')='active'
   order by coalesce(a.data->>'date',''),a.record_id for update
  loop
   exit when v_remaining_advance<=0;
   if exists(select 1 from public.etihad_records later
    where later.org_id=p_org_id and later.collection='mberp_customer_credit_allocations'
     and later.data->>'sourceCreditId'=v_advance_alloc.data->>'sourceCreditId'
     and later.record_id<>v_advance_alloc.record_id
     and later.data->>'type'='advance_applied'
     and coalesce(later.data->>'status','active')='active') then
    raise exception 'This customer advance was used by another invoice after this sale. Reconcile the later invoice first.';
   end if;
   select record_id,data into v_credit from public.etihad_records
    where org_id=p_org_id and collection='mberp_customer_account_credits'
     and record_id=v_advance_alloc.data->>'sourceCreditId' for update;
   if not found then raise exception 'The original customer advance record is missing. No changes were made.'; end if;
   v_take:=least(v_remaining_advance,coalesce(nullif(v_advance_alloc.data->>'amount','')::numeric,0));
   update public.etihad_records set data=v_credit.data||pg_catalog.jsonb_build_object(
    'balance',coalesce(nullif(v_credit.data->>'balance','')::numeric,0)+v_take,
    'lastReversedAt',v_now,'lastReversedSaleId',p_sale_id),
    updated_by=v_user,updated_at=v_now
   where org_id=p_org_id and collection='mberp_customer_account_credits' and record_id=v_credit.record_id;
   update public.etihad_records set data=data||pg_catalog.jsonb_build_object(
    'originalAmount',coalesce(nullif(data->>'originalAmount','')::numeric,nullif(data->>'amount','')::numeric),
    'amount',greatest(0,coalesce(nullif(data->>'amount','')::numeric,0)-v_take),
    'status',case when coalesce(nullif(data->>'amount','')::numeric,0)-v_take<=0.000001 then 'reversed' else 'active' end,
    'reversedAmount',coalesce(nullif(data->>'reversedAmount','')::numeric,0)+v_take,
    'lastReversedAt',v_now),
    updated_by=v_user,updated_at=v_now
   where org_id=p_org_id and collection='mberp_customer_credit_allocations' and record_id=v_advance_alloc.record_id;
   v_mov:=pg_catalog.gen_random_uuid()::text;
   insert into public.etihad_records(org_id,collection,record_id,branch_ids,data,updated_by)
   values(p_org_id,'mberp_customer_credit_allocations',v_mov,array[]::text[],
    pg_catalog.jsonb_build_object('id',v_mov,'type','advance_reversal','date',v_now,
     'saleId',p_sale_id,'originalAllocationId',v_advance_alloc.record_id,
     'sourceCreditId',v_credit.record_id,'amount',v_take,
     'customerId',v_sale.data->>'customerId','customerName',v_sale.data->>'customerName','customerPhone',v_sale.data->>'customerPhone',
     'branchId',v_branch,'invoiceNo',v_sale.data->>'invoiceNo','status','reversed',
     'note','Customer advance returned to its original credit balance during invoice edit.'),v_user);
   v_advance_restored:=v_advance_restored+v_take;
   v_remaining_advance:=v_remaining_advance-v_take;
  end loop;
  if v_remaining_advance>0.000001 then raise exception 'Customer advance reversal could not be fully allocated. No changes were made.'; end if;
  select record_id,data into v_advance_payment from public.etihad_records
   where org_id=p_org_id and collection='mberp_payments'
    and data->>'saleId'=p_sale_id and data->>'type'='advance_applied' for update;
  if found then
   v_remaining_advance:=greatest(0,coalesce(nullif(v_advance_payment.data->>'amount','')::numeric,0)-v_advance_restored);
   update public.etihad_records set data=data||pg_catalog.jsonb_build_object(
    'amount',v_remaining_advance,'type',case when v_remaining_advance<=0.000001 then 'advance_reversed' else 'advance_applied' end,
    'reversedAmount',v_advance_restored,'lastReversedAt',v_now),
    updated_by=v_user,updated_at=v_now
   where org_id=p_org_id and collection='mberp_payments' and record_id=v_advance_payment.record_id;
  end if;
 end if;
 if v_cash_refund>0 then
  v_mov:=pg_catalog.gen_random_uuid()::text;
  insert into public.etihad_records(org_id,collection,record_id,branch_ids,data,updated_by)
  values(p_org_id,'mberp_payments',v_mov,array[v_branch],pg_catalog.jsonb_build_object(
   'id',v_mov,'date',v_now,'amount',v_cash_refund,'method',coalesce(v_refund_method,'Cash'),
   'type','sales_return_refund','invoiceEditRefund',true,'saleId',p_sale_id,
   'invoiceNo',v_sale.data->>'invoiceNo','customerName',v_sale.data->>'customerName',
   'customerPhone',v_sale.data->>'customerPhone','branchId',v_branch,'branchName',v_sale.data->>'branchName',
   'note','Cash refund issued because edited invoice total is lower than the amount previously paid.'),v_user);
 end if;
 v_audit:=coalesce(v_sale.data->'editAudit','[]'::jsonb)||pg_catalog.jsonb_build_array(
  pg_catalog.jsonb_build_object('editedAt',v_now,'editedBy',v_user::text,'refundAmount',v_refund,'previousPaid',v_paid,'newPaid',v_new_paid,
   'previousItems',v_sale.data->'items','previousSubtotal',v_sale.data->>'subtotal',
   'previousTaxAmount',v_sale.data->>'taxAmount','previousDiscount',v_sale.data->>'discount','previousTotal',v_sale.data->>'total',
   'newItems',p_items,'newSubtotal',p_subtotal,'newDiscount',p_discount,'newTaxAmount',p_tax_amount,'newTotal',p_total));
 update public.etihad_records set data=v_sale.data||pg_catalog.jsonb_build_object(
  'items',p_items,'subtotal',p_subtotal,'discount',p_discount,'taxId',nullif(p_tax_id,''),'taxName',coalesce(p_tax_name,''),
  'taxRate',p_tax_rate,'taxType',coalesce(p_tax_type,'none'),'taxAmount',p_tax_amount,
  'total',p_total,'paid',v_new_paid,'balance',greatest(0,p_total-v_new_paid),'advanceUsed',greatest(0,v_advance_total-v_advance_restored),'note',coalesce(p_note,''),
  'editedAt',v_now,'editedBy',v_user::text,'editAudit',v_audit),
  updated_by=v_user,updated_at=v_now
 where org_id=p_org_id and collection='mberp_sales' and record_id=p_sale_id;
 return pg_catalog.jsonb_build_object('success',true,'saleId',p_sale_id,'invoiceNo',v_sale.data->>'invoiceNo',
  'newTotal',p_total,'paid',v_new_paid,'balance',greatest(0,p_total-v_new_paid),'refundAmount',v_cash_refund,'advanceRestored',v_advance_restored,'stockAdjusted',true);
end;
$function$

REVOKE ALL ON FUNCTION private.etihad_edit_sale(uuid,text,text,jsonb,numeric,numeric,text,text,numeric,text,numeric,text) FROM PUBLIC,anon,authenticated;
