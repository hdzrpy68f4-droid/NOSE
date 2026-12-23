-- NOSE for dispensaries: each store reaches its own rows only.
-- Row level security on b2b.batches and b2b.batch_reads, the two store-owned tables
-- the application reads and writes. The plan, with the order: docs/STORE-SEPARATION.md.
--
-- NOT A MIGRATION, on purpose. `supabase db push` applies everything in
-- supabase/migrations/, and these policies must come LAST: with them on and older code
-- live, the feed is EMPTY with no error and every vote is refused.
-- Undo, at any time: store-policies-rollback.sql.
--
-- A transaction names its store with set_config('b2b.store_id', <id>, true), which
-- lib/b2b-store.js inStore() does after the store's key has been checked. No store named:
-- no row. The policies are not FORCEd: the owner (operator scripts, migrations, backups)
-- and b2b.schedule_stores(), which runs as the owner, still see every row.
--
-- NULLIF: once a transaction-local setting has ended, the same connection reads it as ''.
-- (SELECT ...): evaluated once per statement, not once per row.
--
-- The whole file is one transaction: the guard refuses, or everything lands.

BEGIN;

DO $guard$
DECLARE
  tbl_owner oid;
  fn record;
BEGIN
  SELECT c.relowner INTO tbl_owner FROM pg_catalog.pg_class AS c WHERE c.oid = 'b2b.batches'::pg_catalog.regclass;
  IF tbl_owner IS DISTINCT FROM (SELECT c.relowner FROM pg_catalog.pg_class AS c WHERE c.oid = 'b2b.batch_reads'::pg_catalog.regclass) THEN
    RAISE EXCEPTION 'b2b.batches and b2b.batch_reads have different owners - stop';
  END IF;
  IF pg_catalog.pg_get_userbyid(tbl_owner) = 'nose_b2b' THEN
    RAISE EXCEPTION 'nose_b2b owns the tables - the policies would not apply to it, stop';
  END IF;
  IF NOT pg_catalog.pg_has_role(current_user, tbl_owner, 'USAGE') THEN
    RAISE EXCEPTION 'run this as the owner of the b2b tables (%), not as %', pg_catalog.pg_get_userbyid(tbl_owner), current_user;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'nose_b2b' AND (rolbypassrls OR rolsuper)) THEN
    RAISE EXCEPTION 'nose_b2b has BYPASSRLS - the policies would not apply to it, stop';
  END IF;
  IF pg_catalog.pg_has_role('nose_b2b', tbl_owner, 'USAGE') THEN
    RAISE EXCEPTION 'nose_b2b inherits the tables'' owner % - the policies would not apply to it, stop', pg_catalog.pg_get_userbyid(tbl_owner);
  END IF;
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_policies WHERE schemaname = 'b2b' AND tablename IN ('batches', 'batch_reads'))
     OR EXISTS (SELECT 1 FROM pg_catalog.pg_class AS c WHERE c.oid IN ('b2b.batches'::pg_catalog.regclass, 'b2b.batch_reads'::pg_catalog.regclass)
                   AND (c.relrowsecurity OR c.relforcerowsecurity)) THEN
    RAISE EXCEPTION 'row level security, or a policy, is already on one of the tables - nothing applied. If it was left half done, run store-policies-rollback.sql first';
  END IF;

  IF pg_catalog.to_regprocedure('b2b.schedule_stores()') IS NULL THEN
    RAISE EXCEPTION 'b2b.schedule_stores() is missing - apply migration 20261209121000 first. Without it the scheduled run sees no batch.';
  END IF;
  SELECT p.prosecdef, p.proowner, p.proconfig INTO fn FROM pg_catalog.pg_proc AS p WHERE p.oid = 'b2b.schedule_stores()'::pg_catalog.regprocedure;
  IF fn.proowner IS DISTINCT FROM tbl_owner OR fn.prosecdef IS NOT TRUE
     OR NOT (COALESCE(fn.proconfig, '{}') && ARRAY['search_path=""']) THEN
    RAISE EXCEPTION 'b2b.schedule_stores() must be SECURITY DEFINER, have an empty search_path and be owned by the owner of b2b.batches (%)', pg_catalog.pg_get_userbyid(tbl_owner);
  END IF;
END
$guard$;

ALTER TABLE b2b.batches     ENABLE ROW LEVEL SECURITY;
ALTER TABLE b2b.batch_reads ENABLE ROW LEVEL SECURITY;

CREATE POLICY batches_one_store ON b2b.batches
  FOR ALL TO nose_b2b
  USING      (store_id = (SELECT NULLIF(current_setting('b2b.store_id', true), '')::bigint))
  WITH CHECK (store_id = (SELECT NULLIF(current_setting('b2b.store_id', true), '')::bigint));

CREATE POLICY batch_reads_one_store ON b2b.batch_reads
  FOR ALL TO nose_b2b
  USING      (store_id = (SELECT NULLIF(current_setting('b2b.store_id', true), '')::bigint))
  WITH CHECK (store_id = (SELECT NULLIF(current_setting('b2b.store_id', true), '')::bigint));

COMMIT;
