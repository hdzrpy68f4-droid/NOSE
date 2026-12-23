'use strict';
/* NOSE - a throwaway PGlite database shaped like the production one, for the
 * tests that talk to it over a real socket (test/b2b-real-driver-manual.js,
 * test/rls-rehearsal-test.js). Database security audit, 2026-12-14.
 *
 * Every migration is run by a NON-superuser table owner (OWNER), as on
 * Supabase, where the migrations' role is not a superuser either; the
 * default-privileges migration insists on the role "postgres", so it runs as
 * PGlite's bootstrap superuser (the stand-in for it). nose_b2b is a plain
 * login role created by the migrations. PGlite has no BYPASSRLS for it, no
 * pooler and one session: see test/lib/tx-pooler.js for what is lent when.
 *
 * The policies, their rollback and the canary are the files the owner runs
 * (supabase/rollout), read from there: what is tested is what is applied. */

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const MIGRATIONS = path.join(ROOT, 'supabase/migrations');
const OWNER = 'supa_owner';

const rollout = f => fs.readFileSync(path.join(ROOT, 'supabase/rollout', f), 'utf8');
const POLICIES_SQL = rollout('store-policies.sql');
const ROLLBACK_SQL = rollout('store-policies-rollback.sql');
const CANARY_SQL = rollout('store-policies-canary.sql');

/* Roles and every migration; no store, no policy. The session ends as the bootstrap superuser. */
async function schema() {
  const { PGlite } = await import('@electric-sql/pglite');
  const db = new PGlite();
  const dbName = (await db.query('select current_database() as d')).rows[0].d;
  await db.exec(`
    create role anon nologin noinherit;
    create role authenticated nologin noinherit;
    create role service_role nologin noinherit bypassrls;
    create role ${OWNER} login createrole nobypassrls;
    grant create on database ${dbName} to ${OWNER};
    grant create, usage on schema public to ${OWNER};
    set role ${OWNER}`);
  for (const f of fs.readdirSync(MIGRATIONS).filter(f => f.endsWith('.sql')).sort()) {
    const asPostgres = f.startsWith('20261209120000_');
    if (asPostgres) await db.exec('reset role');
    await db.exec(fs.readFileSync(path.join(MIGRATIONS, f), 'utf8'));
    if (asPostgres) await db.exec(`set role ${OWNER}`);
  }
  await db.exec('reset role');
  return db;
}

/* Two stores (alpha 4 batches, bravo 3, a reading beside each one's first), as the owner writes them. Keys: npk_ + 64 of one hex digit. */
async function twoStores(db, b2b) {
  await db.exec(`set role ${OWNER}`);
  const st = {};
  const rows = (prefix, n) => Array.from({ length: n }, (_, k) => ({ batch_id: `${prefix}-B${k + 1}`, product_id: `${prefix}-P${k + 1}`, list_position: k + 1 }));
  for (const [slug, hex, prefix, n] of [['alpha', 'a', 'A', 4], ['bravo', 'b', 'B', 3]]) {
    const id = (await db.query(`insert into b2b.stores (slug, display_name, allowed_origins, window_months) values ($1, $2, $3, 6) returning id::text as id`,
      [slug, slug.toUpperCase(), [`https://${slug}.example`]])).rows[0].id;
    const pub = 'npk_' + hex.repeat(64);
    await db.query('insert into b2b.store_keys (store_id, kind, key_sha256) values ($1::bigint, $2, $3)', [id, 'public', b2b.keyHash(pub)]);
    for (const r of rows(prefix, n)) {
      await db.query(`insert into b2b.batches (store_id, batch_id, product_id, list_position, category, route, name, brand, coa_url, in_stock, thc_percent, cbd_percent)
                      values ($1::bigint, $2, $3, $4, 'flower', 'smoking', $5, 'brand', $6, true, 21, 0.1)`,
        [id, r.batch_id, r.product_id, r.list_position, `${slug} flower ${r.list_position}`, `https://reports.example/${prefix}/${r.list_position}.pdf`]);
    }
    await db.query(`insert into b2b.batch_reads (store_id, batch_id, usable, lab, product_class, terps, total_terpenes, read_url, fetched, report_on)
                    values ($1::bigint, $2, true, 'Lab', 'flower', '{"limonene":0.5}'::jsonb, 0.5, $3, true, current_date)`,
      [id, `${prefix}-B1`, `https://reports.example/${prefix}/1.pdf`]);
    st[prefix] = { id, slug, prefix, pub, origin: `https://${slug}.example` };
  }
  await db.exec('reset role');
  return st;
}

module.exports = { ROOT, OWNER, POLICIES_SQL, ROLLBACK_SQL, CANARY_SQL, schema, twoStores };
