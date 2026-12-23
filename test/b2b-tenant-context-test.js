#!/usr/bin/env node
'use strict';
/* NOSE - the store's turn: every b2b.batches / b2b.batch_reads statement the
 * application makes runs inside a transaction that names the authenticated
 * store with a transaction-local setting. Database security audit, 2026-12-09.
 *
 *   node test/b2b-tenant-context-test.js   -> "b2b-tenant-context clean", or FAIL lines and exit 1
 *
 * Why it matters. Supabase's transaction pooler (6543) lends a server
 * connection for one transaction and takes it back. Row level security on the
 * two store-owned tables (the owner's last step, after this code is live)
 * reads the store from b2b.store_id. A setting made for the session leaks to
 * whoever is lent that connection next; one made for the transaction cannot.
 * Without the policies a missing setting changes nothing; WITH them it is a
 * silently empty feed, so the contract is tested in both worlds: the database
 * with the policies off (as pushed today) and on.
 *
 * PGlite with every migration, run by a NON-superuser table owner - so the
 * policies really apply to the definer function unless it is the owner's - and
 * statements run AS nose_b2b through an emulated transaction pooler: many
 * logical clients, two backend sessions, a backend lent for one transaction or
 * one statement and then returned, saved session settings restored on the next
 * lend. PGlite has one real session, so transactions are serialised and
 * interleave between statements and between transactions, never inside one.
 * That is an EMULATION of the pooler, not the pooler: it proves how this code
 * uses the setting, not how Supavisor behaves. Nothing reaches the network.
 *
 * The policies are the file the owner applies (supabase/rollout), read from there. */

const fs = require('fs');
const path = require('path');
const { AsyncLocalStorage } = require('node:async_hooks');

const ROOT = path.resolve(__dirname, '..');
const MIGRATIONS = path.join(ROOT, 'supabase/migrations');
/* Built from parts, so that no password-bearing address is ever written in this file
   (check-published.js refuses one in git), as test/b2b-store-test.js does. */
const FAKE_URL = (() => {
  const u = new URL('postgresql://aws-0-us-east-1.pooler.supabase.com');
  u.username = 'nose_b2b.abcdefghijklmnopqrst';
  u.password = 'not-a-real-password';
  u.port = '6543';
  u.pathname = '/postgres';
  return u.toString();
})();
const OWNER = 'supa_owner';
const GUC = 'b2b.store_id';
const RLS_TABLES = /\bb2b\.(batches|batch_reads)\b/i;

const { POLICIES_SQL, ROLLBACK_SQL, CANARY_SQL } = require('./lib/rls-world.js');

let finished = false;
process.on('exit', code => {
  if (!finished && code === 0) { process.stderr.write('b2b-tenant-context: stopped early - NOT clean\n'); process.exitCode = 1; }
});
let failures = 0;
function check(label, actual, expected) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (!ok) failures++;
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${label}${ok ? '' : `\n        got  ${JSON.stringify(actual)}\n        want ${JSON.stringify(expected)}`}`);
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

/* ----------------------------------------------------------- the pooler */

const als = new AsyncLocalStorage();
/* The store the TEST knows a request is for. */
const withExpected = (store, fn) => als.run({ store: store == null ? null : String(store) }, fn);
const BEGIN = /^\s*(begin|start\s+transaction)\b/i;
const END = /^\s*(commit|end|rollback|abort)\b/i;
const COMMIT = /^\s*(commit|end)\b/i;

function mulberry32(a) {
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

class Pooler {
  constructor(pg, { backends = 2, seed = 7 } = {}) {
    this.pg = pg;
    this.rng = mulberry32(seed);
    this.backends = Array.from({ length: backends }, (_, id) => ({ id, session: '' }));
    this.busy = false; this.waiters = [];
    this.log = []; this.violations = []; this.enforce = true;
  }
  async acquire() { while (this.busy) await new Promise(r => this.waiters.push(r)); this.busy = true; }
  release() { this.busy = false; const n = this.waiters.shift(); if (n) n(); }
  /* Lend a backend: a login as nose_b2b, with the backend's saved session setting restored. */
  async attach() {
    const b = this.backends[Math.floor(this.rng() * this.backends.length)];
    await this.pg.exec('set session authorization nose_b2b');
    await this.pg.query('select set_config($1, $2, false)', [GUC, b.session]);
    return b;
  }
  async detach(b) {
    b.session = (await this.pg.query('select coalesce(current_setting($1, true), $2) as v', [GUC, ''])).rows[0].v;
    await this.pg.exec('set session authorization postgres');
  }
  ClientClass() {
    const pool = this;
    return class Client {
      constructor(config) { this.config = config; this.inTx = false; this.aborted = false; this.held = null; }
      on() { return this; }
      async connect() {}
      async end() {}
      async query(text, values) {
        const sql = typeof text === 'string' ? text : text.text;
        const params = typeof text === 'string' ? values : text.values;
        const ctx = als.getStore() || { store: null };
        const r = pool.rng();
        if (r < 0.3) await new Promise(setImmediate); else await sleep(r * 2);
        if (!this.held) { await pool.acquire(); this.held = await pool.attach(); }
        const setting = this.aborted ? '(tx aborted)' : (await pool.pg.query('select current_setting($1, true) as v', [GUC])).rows[0].v;
        const entry = { inTx: this.inTx, expected: ctx.store, setting, sql: sql.replace(/\s+/g, ' ').trim(), params };
        pool.log.push(entry);
        let why = null;
        if (RLS_TABLES.test(sql)) {
          if (!this.inTx) why = 'outside-transaction';
          else if (ctx.store == null) why = 'no-expected-store';
          else if (setting !== ctx.store) why = 'setting-mismatch';
        }
        if (/set_config\(\s*'b2b\.store_id'/i.test(sql) && ctx.store != null && String(params && params[0]) !== ctx.store) why = why || 'context-differs-from-authenticated-store';
        if (why) {
          pool.violations.push({ kind: why, sql: entry.sql, expected: ctx.store, setting });
          if (pool.enforce) { await this.after(sql); throw new Error(`RECORDER: ${why}`); }
        }
        let res;
        try {
          /* PGlite's query() refuses a COMMIT of a failed transaction; the server's simple protocol ends it, tagged ROLLBACK */
          if (this.aborted && COMMIT.test(sql)) { await pool.pg.exec('rollback'); res = { rows: [] }; }
          else res = await pool.pg.query(sql, params);
        }
        catch (e) { if (this.inTx) this.aborted = true; await this.after(sql); throw e; }
        /* as the server answers: a COMMIT of a failed transaction is tagged ROLLBACK, with no error */
        const command = COMMIT.test(sql) && this.aborted ? 'ROLLBACK' : String(sql).trim().split(/\s+/)[0].toUpperCase();
        await this.after(sql, true);
        return { rows: res.rows || [], rowCount: res.affectedRows != null ? res.affectedRows : (res.rows || []).length, command };
      }
      /* After a statement: BEGIN keeps the backend, COMMIT or ROLLBACK returns it, and so does any
         statement outside a transaction. A failed statement inside one keeps it until the client rolls back. */
      async after(sql, ok) {
        if (ok && BEGIN.test(sql)) { this.inTx = true; return; }
        if (END.test(sql)) { this.inTx = false; this.aborted = false; }
        if (this.inTx || !this.held) return;
        const b = this.held; this.held = null;
        await pool.detach(b);
        pool.release();
      }
    };
  }
}

/* ------------------------------------------------------------ the world */

const catalogRows = (prefix, n) => Array.from({ length: n }, (_, k) => {
  const i = k + 1;
  return { batch_id: `${prefix}-B${i}`, product_id: `${prefix}-P${i}`, list_position: i, category: 'flower', route: 'smoking',
           name: `${prefix} flower ${i}`, brand: `${prefix} brand`, coa_url: `https://reports.example/${prefix}/${i}.pdf`,
           product_url: null, in_stock: true, thc_percent: 20 + i, cbd_percent: 0.1 };
});
const READ = { lab: 'Testlab', productClass: 'flower', usable: true, rejectReasons: [], terps: { limonene: 0.5, pinene_a: 0.2 },
               totalTerpenes: 0.7, moisture: 10, waterActivity: 0.5, harvestOn: '2026-01-02', testedOn: '2026-01-03',
               reportOn: '2026-01-04', readBy: 'forward', warnings: [], batch: 'X', labId: 'L', novelty: [] };

/* A fresh project: every migration, run by a non-superuser owner; the policies if asked; two stores,
   alpha (4 batches) and bravo (3), rows written by the owner, not by the code under test. */
async function world({ policies, seed }) {
  const { PGlite } = await import('@electric-sql/pglite');
  const b2b = require(path.join(ROOT, 'netlify/functions/lib/b2b-store.js'));
  const pg = new PGlite();
  const dbName = (await pg.query('select current_database() as d')).rows[0].d;
  await pg.exec(`
    create role anon nologin noinherit;
    create role authenticated nologin noinherit;
    create role service_role nologin noinherit bypassrls;
    create role ${OWNER} login createrole nobypassrls;
    grant create on database ${dbName} to ${OWNER};
    grant create, usage on schema public to ${OWNER};
    set role ${OWNER}`);
  /* Migrations are pushed as postgres, a role that owns the tables. The default-privileges migration refuses anyone else,
     so it runs as the PGlite bootstrap superuser (the postgres stand-in); the rest as the non-superuser owner. */
  for (const f of fs.readdirSync(MIGRATIONS).filter(f => f.endsWith('.sql')).sort()) {
    const asPostgres = f.startsWith('20261209120000_');
    if (asPostgres) await pg.exec('reset role');
    await pg.exec(fs.readFileSync(path.join(MIGRATIONS, f), 'utf8'));
    if (asPostgres) await pg.exec(`set role ${OWNER}`);
  }
  if (policies) await pg.exec(POLICIES_SQL);
  const st = {};
  for (const [slug, hex, prefix, n] of [['alpha', 'a', 'A', 4], ['bravo', 'b', 'B', 3]]) {
    const id = (await pg.query(`insert into b2b.stores (slug, display_name, allowed_origins, window_months) values ($1, $2, $3, 6) returning id::text as id`,
      [slug, slug.toUpperCase(), [`https://${slug}.example`]])).rows[0].id;
    const pub = 'npk_' + hex.repeat(64);
    await pg.query('insert into b2b.store_keys (store_id, kind, key_sha256) values ($1::bigint, $2, $3)', [id, 'public', b2b.keyHash(pub)]);
    for (const r of catalogRows(prefix, n)) {
      await pg.query(`insert into b2b.batches (store_id, batch_id, product_id, list_position, category, route, name, brand, coa_url, in_stock, thc_percent, cbd_percent)
                      values ($1::bigint, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
        [id, r.batch_id, r.product_id, r.list_position, r.category, r.route, r.name, r.brand, r.coa_url, r.in_stock, r.thc_percent, r.cbd_percent]);
    }
    await pg.query(`insert into b2b.batch_reads (store_id, batch_id, usable, lab, product_class, terps, total_terpenes, read_url, fetched, report_on)
                    values ($1::bigint, $2, true, 'Lab', 'flower', '{"limonene":0.5}'::jsonb, 0.5, $3, true, current_date)`,
      [id, `${prefix}-B1`, `https://reports.example/${prefix}/1.pdf`]);
    st[prefix] = { id, slug, prefix, pub, origin: `https://${slug}.example` };
  }
  await pg.exec('reset role');
  const pool = new Pooler(pg, { seed });
  require('pg').Client = pool.ClientClass();
  return { b2b, pg, pool, st };
}

/* The owner's view: what each store really holds (the policies do not apply to the owner). */
async function truth(w) {
  await w.pg.exec(`set role ${OWNER}`);
  try {
    const q = async sql => (await w.pg.query(sql)).rows;
    return { batches: await q('select store_id::text as s, batch_id from b2b.batches order by 1, 2'),
             reads: await q('select store_id::text as s, batch_id, fetched, usable from b2b.batch_reads order by 1, 2') };
  } finally { await w.pg.exec('reset role'); }
}
/* No store named, as nose_b2b, outside any transaction, over every backend: what can it see? */
async function canary(w, tries = 12) {
  const enforce = w.pool.enforce, before = w.pool.violations.length;
  w.pool.enforce = false;
  let seen = 0;
  try {
    for (let i = 0; i < tries; i++) {
      const c = new (require('pg').Client)({});
      seen += Number((await withExpected('canary', () => c.query('select (select count(*) from b2b.batches) + (select count(*) from b2b.batch_reads) as n'))).rows[0].n);
    }
  } finally { w.pool.enforce = enforce; w.pool.violations.splice(before); }
  return seen;
}
const ids = f => (f.feed ? f.feed.batches.map(b => b.batch_id) : f);

async function scenario(mode, policies, seed) {
  const w = await world({ policies, seed });
  const { b2b, pool, st } = w;
  const A = st.A, B = st.B;
  const tag = `[${mode}]`;
  process.env.NOSE_B2B_DB_URL = FAKE_URL;

  /* the owner's view before: the policies are what the database says they are */
  const rls = (await w.pg.query(`select bool_and(relrowsecurity) as on, bool_and(not relforcerowsecurity) as unforced from pg_class
                                  where oid in ('b2b.batches'::regclass, 'b2b.batch_reads'::regclass)`)).rows[0];
  check(`${tag} the database is as the scenario says: row level security ${policies ? 'on, not forced' : 'off'}`, [rls.on, rls.unforced], [policies, true]);

  /* phase 1: reads and votes of both stores at once, three rounds, every call as its own request */
  const as = (s, fn) => withExpected(s.id, fn);
  const round = () => [
    as(A, () => b2b.feedFor(A.pub, A.origin)), as(B, () => b2b.feedFor(B.pub, B.origin)),
    as(A, () => b2b.listedInWindow(A.id)), as(B, () => b2b.listedInWindow(B.id)),
    as(A, () => b2b.voteTarget(A.pub, A.origin, 'A-P2')), as(B, () => b2b.voteTarget(B.pub, B.origin, 'B-P3')),
    as(A, () => b2b.voteTarget(A.pub, A.origin, 'B-P1')), as(B, () => b2b.voteTarget(B.pub, B.origin, 'A-P1'))
  ];
  const out1 = await Promise.all([...round(), ...round(), ...round()]);
  const shape = o => [ids(o[0]), ids(o[1]), o[2].map(x => x.batchId), o[3].map(x => x.batchId),
                      o[4], o[5], o[6], o[7]];
  const want = [['A-B1', 'A-B2', 'A-B3', 'A-B4'], ['B-B1', 'B-B2', 'B-B3'], ['A-B1', 'A-B2', 'A-B3', 'A-B4'], ['B-B1', 'B-B2', 'B-B3'],
                { slug: 'alpha' }, { slug: 'bravo' }, { refused: 'candidate' }, { refused: 'candidate' }];
  const strip = v => (v && v.day ? { slug: v.slug } : v);
  const got = [0, 1, 2].map(k => shape(out1.slice(k * 8, k * 8 + 8)).map(strip));
  check(`${tag} twenty-four concurrent reads and votes of two stores: each store's feed, listing and vote are its own and no other's`,
    got.every(g => JSON.stringify(g) === JSON.stringify(want)), true);

  /* phase 2: writes of both stores at once, through every write the code makes */
  const newA = catalogRows('A', 5).slice(4);               // A-B5
  const newB = catalogRows('B', 4).slice(3);               // B-B4
  const out2 = await Promise.all([
    as(A, () => b2b.upsertBatches(A.id, newA)), as(B, () => b2b.upsertBatches(B.id, newB)),
    as(A, () => b2b.upsertRead(A.id, 'A-B2', READ, { readUrl: 'https://reports.example/A/2.pdf' })),
    as(B, () => b2b.upsertRead(B.id, 'B-B2', READ, { readUrl: 'https://reports.example/B/2.pdf' })),
    as(A, () => b2b.upsertUnfetched(A.id, 'A-B3', 'https://reports.example/A/3.pdf', 'The lab server returned 404 for that link.')),
    as(B, () => b2b.upsertUnfetched(B.id, 'B-B3', 'https://reports.example/B/3.pdf', 'The lab server returned 404 for that link.'))
  ]);
  check(`${tag} six concurrent writes (a batch, a reading, a link that gave none - each store): all land`,
    [out2[0], out2[1], out2[2].written, out2[3].written, out2[4].written, out2[5].written],
    [{ inserted: 1, updated: 0 }, { inserted: 1, updated: 0 }, true, true, true, true]);
  const cat = await as(B, () => b2b.applyCatalog(B.id, [...catalogRows('B', 4)], ['B-B1', 'B-B2', 'B-B3', 'B-B4']));
  check(`${tag} a whole-snapshot upload for one store changes that store alone`, [cat.inserted + cat.updated >= 1, cat.markedOutOfStock], [true, 0]);

  const t = await truth(w);
  const rows = (arr, s) => arr.filter(x => x.s === s).map(x => x.batch_id);
  check(`${tag} the rows are each store's own, as the owner sees them: alpha 5 batches and bravo 4, no batch in two stores, every reading beside its own batch`,
    [rows(t.batches, A.id), rows(t.batches, B.id), rows(t.reads, A.id), rows(t.reads, B.id)],
    [['A-B1', 'A-B2', 'A-B3', 'A-B4', 'A-B5'], ['B-B1', 'B-B2', 'B-B3', 'B-B4'], ['A-B1', 'A-B2', 'A-B3'], ['B-B1', 'B-B2', 'B-B3']]);

  const out3 = await Promise.all([as(A, () => b2b.feedFor(A.pub, A.origin)), as(B, () => b2b.feedFor(B.pub, B.origin))]);
  check(`${tag} afterwards each feed shows the store's new batch, and only its own`, [ids(out3[0]), ids(out3[1])],
    [['A-B1', 'A-B2', 'A-B3', 'A-B4', 'A-B5'], ['B-B1', 'B-B2', 'B-B3', 'B-B4']]);

  /* the contract itself, from the recorder */
  const onTables = pool.log.filter(e => RLS_TABLES.test(e.sql));
  const sets = pool.log.filter(e => /set_config\(\s*'b2b\.store_id'/i.test(e.sql));
  check(`${tag} ${onTables.length} statements on b2b.batches / b2b.batch_reads: every one inside a transaction whose setting is the authenticated store, and no violation`,
    [onTables.length > 25, onTables.every(e => e.inTx && e.setting === e.expected), pool.violations.length], [true, true, 0]);
  check(`${tag} the setting is made one way only: select set_config('b2b.store_id', $1, true) - the store a bound parameter, transaction-local, never session-level`,
    [sets.length >= onTables.length / 2, [...new Set(sets.map(e => e.sql))], sets.every(e => e.expected === String(e.params[0]))],
    [true, ["select set_config('b2b.store_id', $1, true)"], true]);
  check(`${tag} every transaction is a BEGIN, the setting, the statement, a COMMIT - nothing left open`,
    [pool.log.filter(e => /^begin$/i.test(e.sql)).length, pool.log.filter(e => /^commit$/i.test(e.sql)).length, pool.log.filter(e => /^rollback$/i.test(e.sql)).length],
    (n => [n, n, 0])(pool.log.filter(e => /^begin$/i.test(e.sql)).length));
  check(`${tag} nothing is left on any pooled backend or in the one real session`,
    [pool.backends.map(b => b.session), (await w.pg.query("select coalesce(current_setting('b2b.store_id', true), '') as v")).rows[0].v], [['', ''], '']);
  if (policies) check(`${tag} a connection that names no store sees no batch and no reading, whichever backend it is lent`, await canary(w), 0);

  /* the scheduled reader: the one read across stores */
  const sched = await withExpected(null, () => b2b.storesForSchedule());
  check(`${tag} the scheduled run still sees every store and the day each last listed a batch (b2b.schedule_stores(), as the owner)`,
    [sched.stores.map(s => [s.slug, s.lastListedOn !== null]), typeof sched.today], [[['alpha', true], ['bravo', true]], 'string']);
  const direct = await (async () => {
    const c = new (require('pg').Client)({});
    pool.enforce = false;
    try { return (await withExpected(null, () => c.query(b2b.SCHEDULE_STORES_SQL))).rows.map(r => r.last_listed_on !== null); }
    finally { pool.enforce = true; pool.violations.length = 0; }
  })();
  check(`${tag} the plain join the function replaced, run as nose_b2b: ${policies ? 'every store "never listed" with no error - the trap the function is for' : 'still correct while the policies are off'}`,
    direct, policies ? [false, false] : [true, true]);

  /* a turn that swallows an error inside it must not report success (COMMIT answers ROLLBACK), and turns never nest */
  const swallowed = await withExpected(A.id, async () => {
    const c = new (require('pg').Client)({});
    try { await b2b._inStore(c, A.id, async cc => { await cc.query('select 1 from b2b.no_such_table').catch(() => {}); }); return 'returned'; }
    catch (e) { return e.message; }
  });
  check(`${tag} a turn that swallowed an error inside it is not reported as done: the COMMIT answered ROLLBACK, and that throws`,
    swallowed, "b2b-store: the store's transaction was rolled back");
  const nested = await withExpected(A.id, async () => {
    const c = new (require('pg').Client)({});
    try { await b2b._inStore(c, A.id, cc => b2b._inStore(cc, B.id, async () => 'inner ran')); return 'returned'; }
    catch (e) { return e.message; }
  });
  check(`${tag} a turn opened inside another turn on the same connection is refused, and the outer one is rolled back`,
    [nested, pool.backends.map(b => b.session)], ["b2b-store: a store's turn is already open on this connection", ['', '']]);

  /* the long-lived client of the Codespace scripts: turns in a row on ONE connection, also after a turn that failed or was rolled back */
  const reuse = await withExpected(A.id, async () => {
    const c = new (require('pg').Client)({});
    const seen = [];
    const turn = async (fn, store) => { try { return await b2b._inStore(c, store || A.id, fn); } catch (e) { return `threw: ${e.message}`; } };
    seen.push(await turn(async cc => (await cc.query('select count(*)::int as n from b2b.batches where store_id = $1::bigint', [A.id])).rows[0].n > 0));
    seen.push(await turn(async cc => (await cc.query('select count(*)::int as n from b2b.batches where store_id = $1::bigint', [A.id])).rows[0].n > 0));
    seen.push(await turn(async () => { throw new Error('boom'); }));
    seen.push(await turn(async cc => { await cc.query('select 1 from b2b.no_such_table').catch(() => {}); }));
    seen.push(await turn(async cc => (await cc.query('select count(*)::int as n from b2b.batches where store_id = $1::bigint', [A.id])).rows[0].n > 0));
    return seen;
  });
  check(`${tag} one connection, five turns in a row: two that work, one that throws, one that swallows an error, then one that works again - none is refused as "already open"`,
    reuse, [true, true, 'threw: boom', "threw: b2b-store: the store's transaction was rolled back", true]);

  /* negative controls: the recorder and the canary can fail */
  pool.enforce = false;
  const before = pool.violations.length;
  const bad = async s => {
    const c = new (require('pg').Client)({});
    await c.query("select set_config('b2b.store_id', $1, false)", [s.id]);        // session-level: the wrong way
    return (await c.query('select batch_id from b2b.batches where store_id = $1::bigint', [s.id])).rows.length;
  };
  const wrongStore = async (s, other) => {
    const c = new (require('pg').Client)({});
    await c.query('begin');
    await c.query("select set_config('b2b.store_id', $1, true)", [other.id]);     // transaction-local, but the wrong store
    await c.query('select batch_id from b2b.batches where store_id = $1::bigint', [s.id]);
    await c.query('commit');
  };
  await withExpected(A.id, () => bad(A));
  const kinds1 = pool.violations.slice(before).map(v => v.kind);
  await withExpected(A.id, () => wrongStore(A, B));
  const kinds2 = pool.violations.slice(before + kinds1.length).map(v => v.kind);
  check(`${tag} negative control: a session-level set_config (the wrong way) is caught - outside a transaction, and the setting is left on the backend`,
    [kinds1.includes('outside-transaction'), kinds1.includes('context-differs-from-authenticated-store') === false, pool.backends.some(b => b.session === A.id)], [true, true, true]);
  check(`${tag} negative control: a transaction-local setting naming another store than the authenticated one is caught`,
    [kinds2.includes('context-differs-from-authenticated-store'), kinds2.includes('setting-mismatch')], [true, true]);
  if (policies) check(`${tag} negative control: with the policies on, the leaked session setting lets a connection that named no store read store alpha's rows - the canary sees them`,
    (await canary(w)) > 0, true);
  pool.enforce = true;
  return w;
}

/* Row level security itself, with the application's own store filter LEFT OUT: SQL as nose_b2b in store
   A's turn. What a forgotten "where store_id" would reach. */
async function noFilter() {
  const w = await world({ policies: true, seed: 3 });
  const { b2b, st: { A, B } } = w;
  const before = await truth(w);
  const inA = (sql, params) => withExpected(A.id, async () => {
    const c = new (require('pg').Client)({});
    try { const r = await b2b._inStore(c, A.id, cc => cc.query(sql, params)); return r.rows.length ? r.rows : r.rowCount; }
    catch (e) { return `${e.code} ${/row-level security/.test(e.message) ? 'row-level security' : e.message}`; }
  });
  const REFUSED = '42501 row-level security';
  for (const [table, all] of [['batches', before.batches], ['batch_reads', before.reads]]) {
    check(`[no store filter] b2b.${table}: both stores hold rows, and A's turn reads A's alone`,
      [all.some(r => r.s === B.id), await inA(`select distinct store_id::text as s from b2b.${table}`)], [true, [{ s: A.id }]]);
    check(`[no store filter] b2b.${table}: B's rows asked for by name are not there`,
      await inA(`select count(*)::int as n from b2b.${table} where store_id = $1::bigint`, [B.id]), [{ n: 0 }]);
    check(`[no store filter] b2b.${table}: an update aimed at B's rows changes none`,
      await inA(`update b2b.${table} set store_id = store_id where store_id = $1::bigint`, [B.id]), 0);
    check(`[no store filter] b2b.${table}: an update with no filter at all changes A's rows only`,
      await inA(`update b2b.${table} set store_id = store_id`), all.filter(r => r.s === A.id).length);
  }
  check('[no store filter] a batch added under B\'s id is refused', await inA(
    `insert into b2b.batches (store_id, batch_id, product_id, list_position, category, route, name, in_stock)
     values ($1::bigint, 'X', 'X', 9, 'flower', 'smoking', 'X', true)`, [B.id]), REFUSED);
  check('[no store filter] a reading added beside B\'s batch is refused', await inA(
    `insert into b2b.batch_reads (store_id, batch_id, usable, reject_reasons) values ($1::bigint, 'B-B2', false, array['x'])`, [B.id]), REFUSED);
  check('[no store filter] one of A\'s batches moved to B is refused', await inA(
    `update b2b.batches set store_id = $1::bigint where batch_id = 'A-B4'`, [B.id]), REFUSED);
  check('[no store filter] nose_b2b may delete nothing, its own rows included', (await inA('delete from b2b.batches')).slice(0, 5), '42501');
  check('[no store filter] afterwards the owner finds every row as it was', await truth(w), before);

  /* A table made later with a store_id is refused here until someone decides about it. */
  const tables = (await w.pg.query(`select c.relname as t, c.relrowsecurity as rls from pg_class c join pg_attribute a on a.attrelid = c.oid
      where c.relkind in ('r', 'p') and a.attname = 'store_id' and not a.attisdropped and c.relnamespace not in ('pg_catalog'::regnamespace, 'information_schema'::regnamespace)
      order by 1`)).rows.map(r => [r.t, r.rls]);
  check('every table with a store_id has a decision (docs/STORE-SEPARATION.md): a policy on the two store-owned ones, none on the keys, which are read before the store is known',
    tables, [['batch_reads', true], ['batches', true], ['store_keys', false]]);
  await w.pg.close();
}

/* The files the owner runs by hand (supabase/rollout): applied, checked, undone, applied again. */
async function rolloutFiles() {
  const w = await world({ policies: false, seed: 9 });
  const { b2b, pg, st: { A, B } } = w;
  const as = async (role, sql) => {
    await pg.exec(`set session authorization ${role}`);
    try { const r = await pg.exec(sql); return r[r.length - 1].rows; }
    catch (e) { await pg.exec('rollback').catch(() => {}); return e.message; }
    finally { await pg.exec('set session authorization postgres'); }
  };
  const state = async () => (await pg.query(`select (select count(*)::int from pg_class where oid in ('b2b.batches'::regclass, 'b2b.batch_reads'::regclass) and relrowsecurity) as tables,
      (select count(*)::int from pg_policies where schemaname = 'b2b') as policies`)).rows[0];
  const feeds = async () => [ids(await withExpected(A.id, () => b2b.feedFor(A.pub, A.origin))).length, ids(await withExpected(B.id, () => b2b.feedFor(B.pub, B.origin))).length];
  const OFF = { tables: 0, policies: 0 }, ON = { tables: 2, policies: 2 };
  const PASSED = [{ result: 'CANARY PASSED', real_stores: 2, real_batches: 7 }];
  const rows = await truth(w);

  check('[rollout] the canary fails before the policies are on', /^CANARY FAILED: row level security is not on/.test(await as(OWNER, CANARY_SQL)), true);
  check('[rollout] the policies are refused to nose_b2b itself, and nothing is applied', [/run this as the owner/.test(await as('nose_b2b', POLICIES_SQL)), await state()], [true, OFF]);
  await pg.exec(`set role ${OWNER}; alter function b2b.schedule_stores() rename to schedule_stores_away; reset role`);
  check('[rollout] ...and refused while b2b.schedule_stores() is missing', [/schedule_stores\(\) is missing/.test(await as(OWNER, POLICIES_SQL)), await state()], [true, OFF]);
  await pg.exec(`set role ${OWNER}; alter function b2b.schedule_stores_away() rename to schedule_stores; reset role`);

  check('[rollout] the owner applies them: on for both tables', [await as(OWNER, POLICIES_SQL), await state()], [[], ON]);
  check('[rollout] applied twice: refused, and still on', [/already on/.test(await as(OWNER, POLICIES_SQL)), await state()], [true, ON]);
  check('[rollout] the canary passes, run by an owner who is no superuser', await as(OWNER, CANARY_SQL), PASSED);
  const members = async () => (await pg.query("select pg_has_role($1, 'nose_b2b', 'SET') as may", [OWNER])).rows[0].may;
  check('[rollout] ...and leaves nothing: the same rows, no store of its own, no right to become nose_b2b, no store named',
    [await truth(w), await members(), (await pg.query("select coalesce(current_setting('b2b.store_id', true), '') as v, (select count(*)::int from b2b.stores) as n")).rows[0]],
    [rows, false, { v: '', n: 2 }]);
  check('[rollout] both feeds are whole with the policies on', await feeds(), [4, 3]);

  const broken = [
    ['a policy that lets every row through', 'drop policy batches_one_store on b2b.batches; create policy batches_one_store on b2b.batches for all to nose_b2b using (true) with check (true)'],
    ['a policy that checks reads but not writes', "drop policy batches_one_store on b2b.batches; create policy batches_one_store on b2b.batches for all to nose_b2b using (store_id = nullif(current_setting('b2b.store_id', true), '')::bigint) with check (true)"],
    ['a policy that hides every row', 'drop policy batch_reads_one_store on b2b.batch_reads'],
    ['row level security off on one table', 'alter table b2b.batches disable row level security']
  ];
  for (const [what, sql] of broken) {
    await as(OWNER, sql);
    const said = await as(OWNER, CANARY_SQL);
    check(`[rollout] negative control: the canary fails on ${what}`, typeof said === 'string' && said.startsWith('CANARY FAILED'), true);
    check('[rollout] ...the rollback undoes it, twice without complaint, and both feeds are whole',
      [await as(OWNER, ROLLBACK_SQL), await as(OWNER, ROLLBACK_SQL), await state(), await feeds()], [[], [], OFF, [4, 3]]);
    check('[rollout] ...and the policies go on again', [await as(OWNER, POLICIES_SQL), await as(OWNER, CANARY_SQL)], [[], PASSED]);
  }
  await pg.close();
}

/* The scheduled read when the function is not there yet: 42883 falls back to the plain join, once, while row level security is off; any other error is not swallowed. */
async function fallback() {
  const b2b = require(path.join(ROOT, 'netlify/functions/lib/b2b-store.js'));
  const calls = [];
  const rowsOf = [{ store_id: '1', slug: 'alpha', last_listed_on: '2026-12-01', today: '2026-12-09' }];
  const stub = (rlsRows, log) => ({ query: async sql => {
    log.push(/relrowsecurity/.test(sql) ? 'rls' : sql);
    if (sql === b2b.SCHEDULE_STORES_FN_SQL) throw Object.assign(new Error('function b2b.schedule_stores() does not exist'), { code: '42883' });
    if (/relrowsecurity/.test(sql)) return { rows: rlsRows };
    return { rows: rowsOf };
  } });
  const r = await b2b.storesForSchedule({ client: stub([{ on: false }], calls) });
  check('before the function exists (42883) and with row level security off: the scheduled read falls back to the plain join, once, and finds the stores',
    [calls, r], [[b2b.SCHEDULE_STORES_FN_SQL, 'rls', b2b.SCHEDULE_STORES_SQL], { today: '2026-12-09', stores: [{ storeId: '1', slug: 'alpha', lastListedOn: '2026-12-01' }] }]);
  for (const [what, rlsRows] of [['row level security on', [{ on: true }]], ['no answer about row level security', []]]) {
    const log = [];
    let e3 = null;
    try { await b2b.storesForSchedule({ client: stub(rlsRows, log) }); } catch (e) { e3 = e; }
    check(`the function missing and ${what}: the error comes through, and the plain join (every store "never listed") is not tried`,
      [e3 && e3.code, log], ['42883', [b2b.SCHEDULE_STORES_FN_SQL, 'rls']]);
  }
  const calls2 = [];
  const slow = { query: async sql => { calls2.push(sql); throw Object.assign(new Error('canceling statement due to statement timeout'), { code: '57014' }); } };
  let err = null;
  try { await b2b.storesForSchedule({ client: slow }); } catch (e) { err = e; }
  check('any other error is not swallowed, and the plain join is not tried: the SQLSTATE comes through',
    [err && err.code, calls2], ['57014', [b2b.SCHEDULE_STORES_FN_SQL]]);
}

(async () => {
  process.env.NOSE_B2B_DB_URL = FAKE_URL;
  process.env.B2B_ENABLED = '1';
  for (const [mode, policies, seed] of [['policies off', false, 11], ['policies on', true, 23], ['policies on, other interleaving', true, 5]]) {
    await scenario(mode, policies, seed);
  }
  await noFilter();
  await rolloutFiles();
  await fallback();
  console.log(failures ? `\nb2b-tenant-context: ${failures} failure(s)` : 'b2b-tenant-context clean');
  finished = true;
  process.exit(failures ? 1 : 0);
})().catch(e => { console.error('b2b-tenant-context threw:', e && e.stack || e); process.exit(1); });
