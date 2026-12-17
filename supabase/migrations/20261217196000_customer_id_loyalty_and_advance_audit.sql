CREATE OR REPLACE FUNCTION private.etihad_capture_customer_advance_usage()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_used numeric;
  v_sale_id text;
  v_id text;
begin
  if new.collection <> 'mberp_customer_account_credits'
     or old.collection <> 'mberp_customer_account_credits' then
    return new;
  end if;

  v_sale_id := nullif(new.data->>'lastAppliedSaleId','');
  if v_sale_id is null
     or v_sale_id is not distinct from nullif(old.data->>'lastAppliedSaleId','') then
    return new;
  end if;

  v_used := coalesce(nullif(old.data->>'balance','')::numeric,0)
            - coalesce(nullif(new.data->>'balance','')::numeric,0);
  if v_used <= 0 then
    return new;
  end if;

  if exists (
    select 1 from public.etihad_records a
    where a.org_id = new.org_id
      and a.collection = 'mberp_customer_credit_allocations'
      and a.data->>'type' = 'advance_applied'
      and a.data->>'sourceCreditId' = new.record_id
      and a.data->>'saleId' = v_sale_id
      and coalesce(a.data->>'status','active') = 'active'
  ) then
    return new;
  end if;

  v_id := pg_catalog.gen_random_uuid()::text;
  insert into public.etihad_records
    (org_id, collection, record_id, branch_ids, data, updated_by)
  values
    (new.org_id, 'mberp_customer_credit_allocations', v_id, array[]::text[],
     pg_catalog.jsonb_build_object(
       'id', v_id,
       'type', 'advance_applied',
       'date', coalesce(new.data->>'lastAppliedAt',pg_catalog.now()::text),
       'saleId', v_sale_id,
       'sourceCreditId', new.record_id,
       'amount', v_used,
       'customerId', new.data->>'customerId',
       'customerName', new.data->>'customerName',
       'customerPhone', new.data->>'customerPhone',
       'branchId', new.data->>'branchId',
       'invoiceNo', new.data->>'lastAppliedInvoiceNo',
       'status', 'active',
       'note', 'Fallback exact balance-delta allocation captured by deferred audit trigger.'
     ),
     new.updated_by);
  return new;
end;
$function$


CREATE OR REPLACE FUNCTION private.etihad_track_customer_credit_creation()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_id text;
  v_amount numeric;
begin
  v_amount := coalesce(nullif(new.data->>'amount','')::numeric,0);
  if v_amount <= 0 or coalesce(new.data->>'sourceSaleId','') = '' then
    return new;
  end if;

  if exists (
    select 1 from public.etihad_records a
    where a.org_id = new.org_id
      and a.collection = 'mberp_customer_credit_allocations'
      and a.data->>'type' = 'advance_created'
      and a.data->>'sourceCreditId' = new.record_id
  ) then
    return new;
  end if;

  v_id := pg_catalog.gen_random_uuid()::text;
  insert into public.etihad_records
    (org_id, collection, record_id, branch_ids, data, updated_by)
  values
    (new.org_id, 'mberp_customer_credit_allocations', v_id, array[]::text[],
     pg_catalog.jsonb_build_object(
       'id', v_id,
       'type', 'advance_created',
       'date', coalesce(new.data->>'date', pg_catalog.now()::text),
       'sourceCreditId', new.record_id,
       'sourceSaleId', new.data->>'sourceSaleId',
       'amount', v_amount,
       'customerId', new.data->>'customerId',
       'customerName', new.data->>'customerName',
       'customerPhone', new.data->>'customerPhone',
       'branchId', new.data->>'branchId',
       'invoiceNo', new.data->>'invoiceNo',
       'status', 'active',
       'note', 'Original customer advance creation recorded for audit and future reconciliation.'
     ),
     new.updated_by);
  return new;
end;
$function$


CREATE OR REPLACE FUNCTION private.sync_mberp_sale_loyalty_fields()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_settings jsonb := '{}'::jsonb;
  v_enabled boolean := true;
  v_earn_amount numeric := 1;
  v_earn_points numeric := 1;
  v_total numeric := 0;
  v_earned numeric := 0;
  v_phone text := '';
  v_name text := '';
  v_customer_id text := '';
begin
  if new.collection <> 'mberp_sales' then
    return new;
  end if;

  if tg_op = 'UPDATE'
     and old.collection = 'mberp_sales'
     and new.org_id = old.org_id
     and new.data->>'total' is not distinct from old.data->>'total'
     and new.data->'items' is not distinct from old.data->'items'
     and new.data->>'customerPhone' is not distinct from old.data->>'customerPhone'
     and new.data->>'customerName' is not distinct from old.data->>'customerName'
     and new.data->>'customerId' is not distinct from old.data->>'customerId'
     and new.data->>'loyaltyPointsEarned' is not distinct from old.data->>'loyaltyPointsEarned'
     and new.data->>'loyaltyEligibleTotal' is not distinct from old.data->>'loyaltyEligibleTotal'
  then
    return new;
  end if;

  select coalesce(r.data, '{}'::jsonb)
    into v_settings
  from public.etihad_records r
  where r.org_id = new.org_id
    and r.collection = 'mberp_loyalty_settings'
  order by r.updated_at desc nulls last, r.record_id
  limit 1;

  v_enabled := case
    when lower(coalesce(v_settings->>'enabled', 'true')) in ('false', '0', 'no') then false
    else true
  end;

  if coalesce(v_settings->>'earnAmount', '') ~ '^[0-9]+([.][0-9]+)?$' then
    v_earn_amount := (v_settings->>'earnAmount')::numeric;
  end if;
  if coalesce(v_settings->>'earnPoints', '') ~ '^[0-9]+([.][0-9]+)?$' then
    v_earn_points := (v_settings->>'earnPoints')::numeric;
  end if;

  v_total := greatest(0, coalesce(nullif(new.data->>'total', '')::numeric, 0));
  v_phone := btrim(coalesce(new.data->>'customerPhone', ''));
  v_name := btrim(coalesce(new.data->>'customerName', ''));
  v_customer_id := btrim(coalesce(new.data->>'customerId', ''));

  if v_enabled
     and v_earn_amount > 0
     and v_earn_points > 0
     and (v_customer_id <> '' or v_phone <> '')
     and lower(v_name) not in ('walk-in customer', 'walk in customer')
  then
    v_earned := floor((v_total / v_earn_amount) * v_earn_points);
  end if;

  new.data := coalesce(new.data, '{}'::jsonb)
    || jsonb_build_object(
      'loyaltyEligibleTotal', v_total,
      'loyaltyPointsEarned', v_earned
    );

  return new;
end;
$function$

REVOKE ALL ON FUNCTION private.etihad_capture_customer_advance_usage() FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION private.etihad_track_customer_credit_creation() FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION private.sync_mberp_sale_loyalty_fields() FROM PUBLIC,anon,authenticated;
