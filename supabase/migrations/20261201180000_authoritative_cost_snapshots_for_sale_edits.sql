-- Keep historical profit accurate when an owner or manager edits a completed invoice.
-- The revised item prices and quantities remain client-entered and are validated by
-- the existing edit function; only the cost snapshot is sourced from locked products.

DO $migration$
DECLARE
  v_definition text;
  v_old text := $old$ -- Deduct the revised items and allocate tracked stock by FEFO.$old$;
  v_new text := $new$ -- Refresh the revised lines with locked, database-authoritative base-unit costs.
 p_items := (
   private.etihad_snapshot_sale_costs(
     p_org_id,
     v_branch,
     pg_catalog.jsonb_build_object('items', p_items)
   )->'items'
 );
 -- Deduct the revised items and allocate tracked stock by FEFO.$new$;
BEGIN
  SELECT pg_catalog.pg_get_functiondef(
    'private.etihad_edit_sale(uuid,text,jsonb,numeric,numeric,text,text,numeric,text,numeric,numeric,text)'::regprocedure
  ) INTO v_definition;

  IF pg_catalog.strpos(v_definition, v_old) > 0 THEN
    v_definition := pg_catalog.replace(v_definition, v_old, v_new);
    EXECUTE v_definition;
  ELSIF pg_catalog.strpos(v_definition, v_new) = 0 THEN
    RAISE EXCEPTION 'Expected sale-edit stock section was not found; migration stopped without changing the function';
  END IF;
END;
$migration$;
