-- NOSE for dispensaries (B2B): the scheduled reader's one cross-store read, as a
-- narrow function that runs as the table's owner.
-- Database security audit, 2026-12-09 (row level security, step 1 of 3).
--
-- Why. The scheduled run (netlify/functions/lib/b2b-schedule.js) asks, once,
-- for every store, the last day each listed a batch, and today. That join
-- reads b2b.batches across stores. Row level security on b2b.batches (step 3,
-- applied by the owner by hand, after the application that sets the store is
-- live) would leave nose_b2b seeing no batch at all outside a store's own
-- transaction - and this join would answer "never listed" for every store,
-- with no error. A SECURITY DEFINER function runs as its owner, who is not
-- subject to the policies (the policies are not FORCEd), and returns exactly
-- what the join returned: the same columns, the same order.
--
-- What it changes today: nothing. No policy exists yet, nothing calls the
-- function until the application that does is deployed (that application falls
-- back to the plain join while the function is missing, so the order of
-- migration and deploy cannot stop the scheduler), and nose_b2b already reads
-- every column it returns. Additive: no table, column, grant or policy changes.
--
-- THE OWNER MATTERS. A definer function runs with its owner's rights. Created
-- by the role that runs this migration, which is also the owner of the b2b
-- tables, it sees every row once the policies are on. If it were owned by any
-- other role the policies would apply to it, and it would answer with NULL
-- days and no error; the block below refuses to finish in that case.
--
-- search_path is empty and every name is schema-qualified, so nothing in a
-- schema nose_b2b can write to can stand in for a table or an operator.

CREATE FUNCTION b2b.schedule_stores()
  RETURNS TABLE (store_id text, slug text, last_listed_on text, today text)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = ''
AS $$
  SELECT s.id::text, s.slug, max(b.last_listed_on)::text, (now() AT TIME ZONE 'UTC')::date::text
    FROM b2b.stores AS s
    LEFT JOIN b2b.batches AS b ON b.store_id = s.id
   GROUP BY s.id, s.slug
   ORDER BY s.id
$$;
COMMENT ON FUNCTION b2b.schedule_stores() IS
  'For the scheduled reader: every store''s id and slug, the last day it listed a batch, and today. Runs as its owner, which must own b2b.batches.';

-- Only nose_b2b may run it. Functions are executable by PUBLIC unless revoked;
-- Supabase's default privileges also hand new functions to anon, authenticated
-- and service_role, so those are revoked by name where the role exists.
REVOKE ALL ON FUNCTION b2b.schedule_stores() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION b2b.schedule_stores() TO nose_b2b;
DO $$
DECLARE
  r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = r) THEN
      EXECUTE pg_catalog.format('REVOKE ALL ON FUNCTION b2b.schedule_stores() FROM %I', r);
    END IF;
  END LOOP;

  IF (SELECT p.proowner FROM pg_catalog.pg_proc AS p WHERE p.oid = 'b2b.schedule_stores()'::pg_catalog.regprocedure)
     IS DISTINCT FROM
     (SELECT c.relowner FROM pg_catalog.pg_class AS c WHERE c.oid = 'b2b.batches'::pg_catalog.regclass) THEN
    RAISE EXCEPTION 'b2b.schedule_stores() must be owned by the owner of b2b.batches, or row level security would hide every batch from it';
  END IF;
END
$$;
