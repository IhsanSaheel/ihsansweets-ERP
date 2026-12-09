-- Permit sales to retain a customer display name without requiring a phone number.
-- A phone is still required for customer-linked account advance and prior-balance settlement.
DO $migration$
DECLARE
  v_definition text;
  v_old text := $old$ elsif lower(v_customer_name) not in ('walk-in customer','walk in customer') then
   raise exception 'A phone number is required for a named customer';
 end if;$old$;
  v_new text := $new$ end if;$new$;
BEGIN
  SELECT pg_get_functiondef(p.oid)
    INTO v_definition
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid=p.pronamespace
   WHERE n.nspname='public'
     AND p.proname='etihad_create_sale'
     AND pg_get_function_identity_arguments(p.oid) LIKE 'p_org_id uuid, p_branch_id text, p_sale jsonb%';
  IF v_definition IS NULL THEN
    RAISE EXCEPTION 'Expected public.etihad_create_sale function was not found';
  END IF;
  IF strpos(v_definition,v_old)>0 THEN
    EXECUTE replace(v_definition,v_old,v_new);
  ELSIF strpos(v_definition,'A phone number is required for a named customer')>0 THEN
    RAISE EXCEPTION 'Unexpected customer phone validation remains; migration stopped safely';
  END IF;
END
$migration$;
