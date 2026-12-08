-- Run straight after store-policies.sql, as the owner of the b2b tables (the Supabase SQL
-- editor's own role). One row, "CANARY PASSED", or an error that says what is wrong; on an
-- error run store-policies-rollback.sql.
--
-- It makes two stores of its own, becomes nose_b2b (the application's login), tries to read,
-- change and add the other store's rows, and compares every real store's counts with the
-- owner's. Then it undoes all of it: everything runs inside a block that always ends in an
-- exception, so no store, row, role change or setting is left, whichever way it ends.
--
-- What it does not show: that the DEPLOYED code names the store. Only a real feed shows
-- that (docs/STORE-SEPARATION.md).

DO $canary$
DECLARE
  a bigint;
  b bigint;
  s record;
  n bigint;
  m bigint;
  owner_counts jsonb;
BEGIN
  IF (SELECT count(*) FROM pg_catalog.pg_class WHERE oid IN ('b2b.batches'::regclass, 'b2b.batch_reads'::regclass)
        AND relrowsecurity AND NOT relforcerowsecurity) <> 2 THEN
    RAISE EXCEPTION 'CANARY FAILED: row level security is not on (and unforced) on both tables';
  END IF;

  BEGIN
    INSERT INTO b2b.stores (slug, display_name) VALUES ('canary-store-a', 'Canary A') RETURNING id INTO a;
    INSERT INTO b2b.stores (slug, display_name) VALUES ('canary-store-b', 'Canary B') RETURNING id INTO b;
    INSERT INTO b2b.batches (store_id, batch_id, product_id, list_position, category, route, name, in_stock)
      SELECT x, 'CANARY-1', 'CANARY-1', 0, 'flower', 'smoking', 'Canary', true FROM unnest(ARRAY[a, b]) AS x;
    INSERT INTO b2b.batch_reads (store_id, batch_id, usable, reject_reasons)
      SELECT x, 'CANARY-1', false, ARRAY['canary'] FROM unnest(ARRAY[a, b]) AS x;
    SELECT jsonb_object_agg(t.id, jsonb_build_array(
             (SELECT count(*) FROM b2b.batches     AS q WHERE q.store_id = t.id),
             (SELECT count(*) FROM b2b.batch_reads AS q WHERE q.store_id = t.id))) INTO owner_counts FROM b2b.stores AS t;

    -- Since PostgreSQL 16 the role that made nose_b2b may grant itself the right to become it.
    IF NOT pg_catalog.pg_has_role(current_user, 'nose_b2b', 'SET') THEN
      EXECUTE format('GRANT nose_b2b TO %I WITH SET TRUE', current_user);
    END IF;
    SET LOCAL ROLE nose_b2b;

    -- No store named. Counted before this block names one, so a leaked or default setting shows.
    SELECT (SELECT count(*) FROM b2b.batches) + (SELECT count(*) FROM b2b.batch_reads) INTO n;
    IF n <> 0 THEN RAISE EXCEPTION 'CANARY FAILED: % rows visible with no store named', n; END IF;

    -- Every store, the real ones too: all of its own rows, none of another's.
    FOR s IN SELECT id FROM b2b.stores ORDER BY id LOOP
      PERFORM set_config('b2b.store_id', s.id::text, true);
      SELECT count(*), count(*) FILTER (WHERE store_id <> s.id) INTO n, m FROM b2b.batches;
      IF m <> 0 OR n <> (owner_counts -> s.id::text ->> 0)::bigint THEN
        RAISE EXCEPTION 'CANARY FAILED: store % sees % batches, % of them another store''s; the owner counts %', s.id, n, m, owner_counts -> s.id::text ->> 0;
      END IF;
      SELECT count(*), count(*) FILTER (WHERE store_id <> s.id) INTO n, m FROM b2b.batch_reads;
      IF m <> 0 OR n <> (owner_counts -> s.id::text ->> 1)::bigint THEN
        RAISE EXCEPTION 'CANARY FAILED: store % sees % readings, % of them another store''s; the owner counts %', s.id, n, m, owner_counts -> s.id::text ->> 1;
      END IF;
    END LOOP;

    -- As store A: B's rows cannot be changed, added to, or given away to.
    PERFORM set_config('b2b.store_id', a::text, true);
    UPDATE b2b.batches SET in_stock = false WHERE store_id = b;
    GET DIAGNOSTICS n = ROW_COUNT;
    UPDATE b2b.batch_reads SET reject_reasons = ARRAY['changed'] WHERE store_id = b;
    GET DIAGNOSTICS m = ROW_COUNT;
    IF n + m <> 0 THEN RAISE EXCEPTION 'CANARY FAILED: store A changed % of store B''s rows', n + m; END IF;
    UPDATE b2b.batches SET in_stock = false WHERE store_id = a;
    GET DIAGNOSTICS n = ROW_COUNT;
    IF n <> 1 THEN RAISE EXCEPTION 'CANARY FAILED: store A changed % of its own rows, not 1', n; END IF;
    BEGIN
      INSERT INTO b2b.batches (store_id, batch_id, product_id, list_position, category, route, name, in_stock)
        VALUES (b, 'CANARY-2', 'CANARY-2', 1, 'flower', 'smoking', 'Canary', true);
      RAISE EXCEPTION 'CANARY FAILED: store A added a batch to store B';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    BEGIN
      UPDATE b2b.batches SET store_id = b, batch_id = 'CANARY-3' WHERE store_id = a;
      RAISE EXCEPTION 'CANARY FAILED: store A moved a batch to store B';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;

    RAISE EXCEPTION USING ERRCODE = 'NC001', MESSAGE = 'canary done, undo everything';
  EXCEPTION WHEN SQLSTATE 'NC001' THEN NULL;
  END;
END
$canary$;

SELECT 'CANARY PASSED' AS result, (SELECT count(*) FROM b2b.stores) AS real_stores, (SELECT count(*) FROM b2b.batches) AS real_batches;
