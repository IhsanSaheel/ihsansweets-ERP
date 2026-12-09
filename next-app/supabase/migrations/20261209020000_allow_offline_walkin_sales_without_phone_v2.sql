-- Offline POS invoices must not be rejected because optional customer details are incomplete.
-- Preserve a valid customer name, but detach an invalid/missing phone from customer linking.
-- Walk-in sales always remain walk-in and never carry a customer phone.
DO $migration$
DECLARE
  v_definition text;
  v_old text := $old$if pg_catalog.length(v_customer_norm)<7 or pg_catalog.length(v_customer_norm)>15
      or pg_catalog.length(v_customer_name)<2
      or lower(v_customer_name) in ('walk-in customer','walk in customer') then
     raise exception 'A customer name and valid phone number are both required';
   end if;$old$;
  v_new text := $new$if pg_catalog.length(v_customer_norm)<7 or pg_catalog.length(v_customer_norm)>15 then
     v_customer_phone := '';
     v_customer_norm := '';
   end if;
   if pg_catalog.length(v_customer_name)<2
      or lower(v_customer_name) in ('walk-in customer','walk in customer') then
     v_customer_name := 'Walk-in Customer';
     v_customer_phone := '';
     v_customer_norm := '';
   end if;
   p_sale := p_sale || pg_catalog.jsonb_build_object(
     'customerName',v_customer_name,'customerPhone',v_customer_phone
   );$new$;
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
  ELSIF strpos(v_definition,'A customer name and valid phone number are both required')>0 THEN
    RAISE EXCEPTION 'Customer validation pattern differs; migration stopped safely';
  END IF;
END
$migration$;
