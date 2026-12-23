-- Undoes store-policies.sql. Safe at any time, and to run twice: the application works
-- with the policies on or off. Touches no row, no grant and no function.
-- Run as the owner of the b2b tables (the Supabase SQL editor's own role).
BEGIN;
DROP POLICY IF EXISTS batches_one_store ON b2b.batches;
DROP POLICY IF EXISTS batch_reads_one_store ON b2b.batch_reads;
ALTER TABLE b2b.batches     DISABLE ROW LEVEL SECURITY;
ALTER TABLE b2b.batch_reads DISABLE ROW LEVEL SECURITY;
COMMIT;
