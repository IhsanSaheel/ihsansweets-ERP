-- Authoritative product-cost snapshots for every online and offline POS checkout.
-- Existing invoices remain unchanged. A retry ignores only server-owned cost snapshot fields.

CREATE OR REPLACE FUNCTION private.etihad_sale_payload_matches(p_existing jsonb, p_incoming jsonb)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path TO ''
AS $function$
  SELECT
    (coalesce(p_existing, '{}'::jsonb) - 'items') =
    (coalesce(p_incoming, '{}'::jsonb) - 'items')
    AND coalesce((
      SELECT pg_catalog.jsonb_agg(x.value - 'cost' - 'costSnapshotAt' ORDER BY x.ordinality)
      FROM pg_catalog.jsonb_array_elements(coalesce(p_existing->'items', '[]'::jsonb))
        WITH ORDINALITY AS x(value, ordinality)
    ), '[]'::jsonb) = coalesce((
      SELECT pg_catalog.jsonb_agg(x.value - 'cost' - 'costSnapshotAt' ORDER BY x.ordinality)
      FROM pg_catalog.jsonb_array_elements(coalesce(p_incoming->'items', '[]'::jsonb))
        WITH ORDINALITY AS x(value, ordinality)
    ), '[]'::jsonb);
$function$;

CREATE OR REPLACE FUNCTION private.etihad_snapshot_sale_costs(p_org_id uuid, p_branch_id text, p_sale jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path TO ''
AS $function$
DECLARE
  v_item jsonb;
  v_product record;
  v_product_id text;
  v_qty numeric;
  v_cost numeric;
  v_verified_items jsonb := '[]'::jsonb;
  v_snapshot_at text := pg_catalog.now()::text;
BEGIN
  IF p_org_id IS NULL OR coalesce(p_branch_id, '') = '' THEN
    RAISE EXCEPTION 'Business and branch are required';
  END IF;
  IF p_sale IS NULL OR pg_catalog.jsonb_typeof(p_sale->'items') <> 'array'
     OR pg_catalog.jsonb_array_length(p_sale->'items') = 0 THEN
    RAISE EXCEPTION 'A sale must contain at least one product';
  END IF;

  FOR v_item IN
    SELECT value FROM pg_catalog.jsonb_array_elements(p_sale->'items')
  LOOP
    v_product_id := coalesce(v_item->>'productId', '');
    v_qty := coalesce(nullif(v_item->>'qty', '')::numeric, 0);

    IF v_product_id = '' THEN
      RAISE EXCEPTION 'A sale item is missing its product ID';
    END IF;
    IF v_qty <= 0 THEN
      RAISE EXCEPTION 'Product quantity must be greater than zero';
    END IF;

    SELECT r.record_id, r.data, r.branch_ids
      INTO v_product
      FROM public.etihad_records r
     WHERE r.org_id = p_org_id
       AND r.collection = 'mberp_products'
       AND r.record_id = v_product_id
     FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'A selected product no longer exists';
    END IF;
    IF coalesce(v_product.data->>'branchId', '') <> p_branch_id
       OR NOT (p_branch_id = ANY(v_product.branch_ids)) THEN
      RAISE EXCEPTION 'Product % is not stocked at the selected branch. Transfer or receive stock first.',
        coalesce(v_item->>'name', '');
    END IF;

    v_cost := nullif(v_product.data->>'cost', '')::numeric;
    IF v_cost IS NULL OR v_cost < 0 THEN
      RAISE EXCEPTION 'Product % has no valid recorded base-unit cost. Update its product cost before checkout.',
        coalesce(v_item->>'name', v_product_id);
    END IF;

    -- POS quantities are stored in base units, so this is the matching base-unit cost.
    -- Client-provided cost is deliberately overwritten.
    v_verified_items := v_verified_items || pg_catalog.jsonb_build_array(
      v_item || pg_catalog.jsonb_build_object(
        'cost', v_cost,
        'costSnapshotAt', v_snapshot_at
      )
    );
  END LOOP;

  RETURN pg_catalog.jsonb_set(p_sale, '{items}', v_verified_items, true);
END;
$function$;

REVOKE ALL ON FUNCTION private.etihad_sale_payload_matches(jsonb, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.etihad_snapshot_sale_costs(uuid, text, jsonb) FROM PUBLIC, anon, authenticated;

-- Add the locked, database-sourced cost snapshot before the legacy atomic sale writer.
DO $migration$
DECLARE
  v_definition text;
  v_old text := $old$-- The legacy sale function remains responsible for invoice, payment and stock atomicity.
 v_result:=private.etihad_create_sale_legacy(
   p_org_id,p_branch_id,p_sale,p_cash_applied,p_advance_used,p_customer_advance,p_staff_tip,p_method
 );$old$;
  v_new text := $new$-- Snapshot authoritative product costs while locking the same product rows
 -- that the legacy writer will deduct. This is atomic with stock, sale and payment writes.
 p_sale := private.etihad_snapshot_sale_costs(p_org_id, p_branch_id, p_sale);
 v_result:=private.etihad_create_sale_legacy(
   p_org_id,p_branch_id,p_sale,p_cash_applied,p_advance_used,p_customer_advance,p_staff_tip,p_method
 );$new$;
BEGIN
  SELECT pg_catalog.pg_get_functiondef(
    'private.etihad_create_sale(uuid,text,jsonb,numeric,numeric,numeric,numeric,text)'::regprocedure
  ) INTO v_definition;
  IF pg_catalog.strpos(v_definition, v_old) > 0 THEN
    v_definition := pg_catalog.replace(v_definition, v_old, v_new);
    EXECUTE v_definition;
  ELSIF pg_catalog.strpos(v_definition, v_new) = 0 THEN
    RAISE EXCEPTION 'Expected sale-writer section was not found; migration stopped without changing the function';
  END IF;
END;
$migration$;

-- Make retries idempotent even when the live product cost changed after the first
-- successful sync. Sale quantities, selling prices, totals and all other fields
-- must still match exactly; only server-owned cost snapshot fields are ignored.
DO $migration$
DECLARE
  v_definition text;
  v_old text := $old$if v_existing.updated_by=v_user and v_existing.data=p_sale||jsonb_build_object('id',v_sale_id) then$old$;
  v_new text := $new$if v_existing.updated_by=v_user
      and private.etihad_sale_payload_matches(
        v_existing.data,
        p_sale||jsonb_build_object('id',v_sale_id)
      ) then$new$;
BEGIN
  SELECT pg_catalog.pg_get_functiondef(
    'public.etihad_create_sale(uuid,text,jsonb,numeric,numeric,numeric,numeric,text)'::regprocedure
  ) INTO v_definition;
  IF pg_catalog.strpos(v_definition, v_old) > 0 THEN
    v_definition := pg_catalog.replace(v_definition, v_old, v_new);
    EXECUTE v_definition;
  ELSIF pg_catalog.strpos(v_definition, v_new) = 0 THEN
    RAISE EXCEPTION 'Expected sale idempotency check was not found; migration stopped without changing the function';
  END IF;
END;
$migration$;
