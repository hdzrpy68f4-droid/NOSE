-- DB-1: stop the role that owns NOSE's migrations (postgres) from giving the
-- Data API roles automatic access to objects it creates LATER.
--
--  * Future objects only. No existing object, grant or row in schema nose or
--    b2b changes (nose's own default row for nose_writer is kept on purpose).
--  * Only objects created by role postgres. Default privileges owned by
--    supabase_admin cannot be changed from here; see the audit notes.
--  * Role-conditional: the offline gates run migrations on a database with no
--    anon / authenticated / service_role, so each role is revoked only if it
--    exists. REVOKE of something never granted is a no-op, so re-running is safe.
--  * service_role is revoked too, as Supabase's own "securing your API" page
--    does. NOSE does not use service_role on this project (its service key
--    belongs to the separate accounts project), and the Data API is not used.
--  * Run as postgres (what `supabase db push` uses); anything else fails closed
--    instead of silently changing another role's defaults.

DO $$
DECLARE
  r text;
BEGIN
  IF current_user <> 'postgres' THEN
    RAISE EXCEPTION 'default-privileges migration must run as postgres, not %', current_user;
  END IF;

  FOREACH r IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = r) THEN
      EXECUTE pg_catalog.format('ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON TABLES FROM %I', r);
      EXECUTE pg_catalog.format('ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON SEQUENCES FROM %I', r);
      EXECUTE pg_catalog.format('ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON FUNCTIONS FROM %I', r);
    END IF;
  END LOOP;
END $$;

-- Per-schema rows hold no PUBLIC entry, so this is belt and braces.
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON FUNCTIONS FROM PUBLIC;

-- Postgres' built-in default gives PUBLIC EXECUTE on every new function, and a
-- per-schema revoke cannot remove it; only this global statement can. Every
-- existing NOSE function already revokes PUBLIC and grants explicitly.
ALTER DEFAULT PRIVILEGES FOR ROLE postgres REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
