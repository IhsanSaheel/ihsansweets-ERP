-- Idempotent POS retries must also ignore loyalty totals calculated by the server.
-- All user-entered invoice fields and item quantities/prices remain strict matches.

CREATE OR REPLACE FUNCTION private.etihad_sale_payload_matches(p_existing jsonb, p_incoming jsonb)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path TO ''
AS $function$
  SELECT
    (
      coalesce(p_existing, '{}'::jsonb)
        - 'items' - 'loyaltyPointsEarned' - 'loyaltyEligibleTotal'
    ) = (
      coalesce(p_incoming, '{}'::jsonb)
        - 'items' - 'loyaltyPointsEarned' - 'loyaltyEligibleTotal'
    )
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

REVOKE ALL ON FUNCTION private.etihad_sale_payload_matches(jsonb, jsonb) FROM PUBLIC, anon, authenticated;
