#!/usr/bin/env node
'use strict';
/* NOSE - the store's turn (inStore) against the REAL pg driver over a REAL
 * wire protocol. Database security audit, 2026-12-14. A MANUAL check, not a
 * gate: it needs a package the repository does not depend on.
 *
 *   npm install --no-save @electric-sql/pglite-socket@0.2.11     (in a folder OUTSIDE the repository)
 *   PGLITE_SOCKET_DIR=<that folder> node test/b2b-real-driver-manual.js
 *   (optional) RLS_STEP3_DIR=<folder holding the owner's step3-policies.sql, step3-rollback.sql, canary.sql>
 *
 * Prints "b2b-real-driver clean" when every check and every negative control
 * behaves, and exits 1 otherwise. Without PGLITE_SOCKET_DIR it prints SKIPPED
 * and exits 2: never a success line for a check that did not run.
 *
 * What it proves, and what it does not. The repository's own pg (the driver
 * the functions use) talks the PostgreSQL wire protocol to PGlite (a real
 * PostgreSQL backend) through @electric-sql/pglite-socket, so these are the
 * driver's real parse of the server's command tags (the check inStore() makes
 * on COMMIT) and PostgreSQL's real semantics for transactions, set_config
 * (..., true) and row level security. PGlite has ONE session and the socket
 * server queues transactions: this is NOT Supavisor, and says nothing about
 * what a pooler does with a backend between clients. TLS is not exercised:
 * the socket server answers "no" to an SSL request, so connections go through
 * lib/db.js's withClient() with a _Client that connects in the clear. */

const fs = require('fs');
const path = require('path');
const Module = require('module');
const { createRequire } = require('module');

const SOCKET_DIR = process.env.PGLITE_SOCKET_DIR;
if (!SOCKET_DIR) {
  console.error('b2b-real-driver: SKIPPED - set PGLITE_SOCKET_DIR to a folder where "npm install --no-save @electric-sql/pglite-socket@0.2.11" was run (outside the repository)');
  process.exit(2);
}
let PGLiteSocketServer;
try { ({ PGLiteSocketServer } = createRequire(path.join(path.resolve(SOCKET_DIR), 'x.js'))('@electric-sql/pglite-socket')); }
catch { console.error('b2b-real-driver: SKIPPED - @electric-sql/pglite-socket is not installed in PGLITE_SOCKET_DIR'); process.exit(2); }

const { Client } = require('pg');
const world = require('./lib/rls-world.js');
const { ROOT, OWNER } = world;
const STORE_JS = path.join(ROOT, 'netlify/functions/lib/b2b-store.js');
const real = world.realStep3(process.env.RLS_STEP3_DIR);
const sleep = ms => new Promise(r => setTimeout(r, ms));

let finished = false;
process.on('exit', code => { if (!finished && code === 0) { process.stderr.write('b2b-real-driver: stopped early - NOT clean\n'); process.exitCode = 1; } });
let unhandled = 0;
process.on('unhandledRejection', () => { unhandled++; });

let failed = [];
function check(label, actual, expected) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (!ok) failed.push(label);
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${label}${ok ? '' : `\n        got  ${JSON.stringify(actual)}\n        want ${JSON.stringify(expected)}`}`);
}

/* b2b-store.js, optionally with one exact piece of text replaced - compiled under its own file name so its requires resolve. */
function loadStore(mutation) {
  let src = fs.readFileSync(STORE_JS, 'utf8');
  if (mutation) {
    if (!src.includes(mutation.from)) throw new Error(`mutation "${mutation.name}": the text it replaces is not in b2b-store.js`);
    src = src.replace(mutation.from, mutation.to);
  }
  const m = new Module(STORE_JS, module);
  m.filename = STORE_JS;
  m.paths = Module._nodeModulePaths(path.dirname(STORE_JS));
  m._compile(src, STORE_JS);
  return m.exports;
}

const newRow = (id, n) => ({ batch_id: `${id}-N${n}`, product_id: `${id}-NP${n}`, list_position: 90 + n, category: 'flower', route: 'smoking', name: 'new', brand: 'b', coa_url: `https://reports.example/${id}/n${n}.pdf`, product_url: null, in_stock: true, thc_percent: 20, cbd_percent: 0 });
const NO_CONTEXT = "select (select count(*) from b2b.batches)::int as b, (select count(*) from b2b.batch_reads)::int as r";

async function boot({ policies, b2b }) {
  const db = await world.schema();
  const st = await world.twoStores(db, b2b);
  let applied = 'none';
  if (policies) {
    await db.exec(`set role ${OWNER}`);
    if (real) { await db.exec(real.policies); applied = 'the owner\'s own step3-policies.sql (guard included)'; }
    else { await db.exec(world.POLICIES_SQL); applied = 'the copy of the policies in test/lib/rls-world.js'; }
    await db.exec('reset role');
  }
  await db.exec('set session authorization nose_b2b');
  const server = new PGLiteSocketServer({ db, port: 0, host: '127.0.0.1', maxConnections: 8 });
  await server.start();
  const port = Number(/:(\d+)$/.exec(server.getServerConn())[1]);
  const plain = { host: '127.0.0.1', port, user: 'nose_b2b', database: 'postgres', password: 'x', connectionTimeoutMillis: 3000 };
  /* lib/db.js's withClient() builds new _Client(config): same real pg.Client, connecting in the clear */
  class ClearClient extends Client { constructor() { super({ ...plain, connectionTimeoutMillis: 3000 }); } }
  const owner = async fn => {                       // the owner's view: the policies do not apply to it
    await db.exec(`set session authorization ${OWNER}`);
    try { return await fn(q => db.query(q).then(r => r.rows)); } finally { await db.exec('set session authorization nose_b2b'); }
  };
  const clients = [];
  const open = async () => { const c = new Client(plain); c.on('error', () => {}); clients.push(c); await c.connect(); return c; };
  /* a client that records every statement with the command tag the driver parsed for it */
  const recording = async () => {
    const c = await open(); const log = [];
    const q = c.query.bind(c);
    c.query = async (text, values) => { const sql = typeof text === 'string' ? text : text.text; const r = await q(text, values); log.push([sql.replace(/\s+/g, ' ').trim().slice(0, 40), r && r.command]); return r; };
    c.log = log;
    return c;
  };
  return { db, st, server, port, applied, ClearClient, owner, open, recording,
           stop: async () => { for (const c of clients) await c.end().catch(() => {}); await server.stop(); await db.close(); } };
}

/* The checks of the store's turn, against the module given (the real one, or a mutant) */
async function turnChecks(w, b2b, tag, policies = true) {
  const { st, owner } = w;
  const A = st.A, B = st.B;
  const ownerBatches = (store) => owner(q => q(`select batch_id from b2b.batches where store_id = ${store.id} order by 1`)).then(r => r.map(x => x.batch_id));
  const insertSql = 'insert into b2b.batches (store_id, batch_id, product_id, list_position, category, route, name, in_stock) values ($1::bigint, $2, $3, 1, $4, $5, $6, true)';
  const ins = (cc, id, bid) => cc.query(insertSql, [id, bid, `${bid}-p`, 'flower', 'smoking', 'n']);

  /* C1 a turn commits on success, and the driver's tags are the ones inStore() expects */
  const c1 = await w.recording();
  let r1 = 'returned';
  try { await b2b._inStore(c1, A.id, cc => ins(cc, A.id, 'A-C1')); } catch (e) { r1 = `threw: ${e.message}`; }
  check(`${tag} a turn that works commits: the row is there for the owner, and the turn reports no error`, [r1, (await ownerBatches(A)).includes('A-C1')], ['returned', true]);
  check(`${tag} the driver's command tags for that turn are exactly BEGIN, SELECT (set_config), INSERT, COMMIT`, c1.log.map(l => l[1]), ['BEGIN', 'SELECT', 'INSERT', 'COMMIT']);

  /* C2 a turn whose function throws is rolled back and rethrown, and the connection is usable and clean afterwards */
  const c2 = await w.recording();
  let r2 = 'returned';
  try { await b2b._inStore(c2, A.id, async cc => { await ins(cc, A.id, 'A-C2'); throw new Error('boom'); }); } catch (e) { r2 = `threw: ${e.message}`; }
  const after2 = await c2.query("select coalesce(current_setting('b2b.store_id', true), '') as v, (select count(*)::int from b2b.batches where batch_id = 'A-C2') as n");
  check(`${tag} a turn whose function throws: rethrown as it was, nothing written, and the same connection then reads no store and no trace of the row`,
    [r2, (await ownerBatches(A)).includes('A-C2'), after2.rows[0].v, after2.rows[0].n], ['threw: boom', false, '', 0]);

  /* C3 a turn that swallowed an SQL error: COMMIT answers ROLLBACK, and that is an error here */
  const c3 = await w.recording();
  let r3 = 'returned';
  try { await b2b._inStore(c3, A.id, async cc => { await ins(cc, A.id, 'A-C3'); await cc.query('select 1 from b2b.no_such_table').catch(() => {}); }); } catch (e) { r3 = `threw: ${e.message}`; }
  check(`${tag} a turn that swallowed an SQL error inside it is not reported as done (the server answers ROLLBACK to its COMMIT, with no error), and nothing was written`,
    [r3, (await ownerBatches(A)).includes('A-C3'), c3.log[c3.log.length - 1][1]], ["threw: b2b-store: the store's transaction was rolled back", false, 'ROLLBACK']);

  /* C4 the setting does not survive the turn: not on the connection, not on another */
  const c4 = await w.open();
  await b2b._inStore(c4, A.id, cc => cc.query('select 1'));
  const same = (await c4.query("select current_setting('b2b.store_id', true) as v")).rows[0].v;
  const c4b = await w.open();
  const other = (await c4b.query("select current_setting('b2b.store_id', true) as v")).rows[0].v;
  check(`${tag} after a turn, a statement outside any transaction on the same connection, and on a new one, reads no store`, [same || '', other || ''], ['', '']);

  /* C5 inside alpha's turn the database itself shows alpha alone, with no WHERE, and refuses a write for bravo */
  const c5 = await w.open();
  if (policies) {
  const seen = await b2b._inStore(c5, A.id, async cc => (await cc.query('select distinct store_id::text as s from b2b.batches')).rows.map(x => x.s));
  let w5 = 'accepted';
  try { await b2b._inStore(c5, A.id, cc => ins(cc, B.id, 'B-C5')); } catch (e) { w5 = e.code; }
  check(`${tag} in alpha's turn with no WHERE clause only alpha's rows are seen, and a row for bravo is refused by the database (42501)`, [seen, w5], [[A.id], '42501']);
  }

  /* C6 turns in a row on one connection, also after a failed one */
  const c6 = await w.open();
  const seq = [];
  const turn = async fn => { try { return await b2b._inStore(c6, A.id, fn); } catch (e) { return `threw: ${e.message}`; } };
  seq.push(await turn(async cc => (await cc.query('select count(*)::int as n from b2b.batches')).rows[0].n > 0));
  seq.push(await turn(async () => { throw new Error('x'); }));
  seq.push(await turn(async cc => (await cc.query('select count(*)::int as n from b2b.batches')).rows[0].n > 0));
  check(`${tag} three turns in a row on one connection, the middle one failing: the first and the last work`, seq, [true, 'threw: x', true]);
  for (const c of [c1, c2, c3, c4, c4b, c5, c6]) await c.end().catch(() => {});
}

async function callChecks(w, b2b, tag, policies) {
  const { st, owner, ClearClient } = w;
  const A = st.A, B = st.B;
  const via = { _Client: ClearClient };                       // production's withClient(): connect, run, end
  process.env.NOSE_B2B_DB_URL = 'postgresql://placeholder.invalid:6543/postgres';
  const ids = f => (f.feed ? f.feed.batches.map(b => b.batch_id) : f);
  const strip = v => (v && v.day ? { slug: v.slug } : v);

  check(`${tag} feedFor through withClient and the real driver: each store's key gives its own batches; the other store's origin is refused`,
    [ids(await b2b.feedFor(A.pub, A.origin, via)).filter(x => !/-C\d/.test(x)), ids(await b2b.feedFor(B.pub, B.origin, via)), await b2b.feedFor(A.pub, B.origin, via)],
    [['A-B1', 'A-B2', 'A-B3', 'A-B4'], ['B-B1', 'B-B2', 'B-B3'], { refused: 'origin' }]);
  check(`${tag} voteTarget: a product the store lists is accepted for it, a product only the other store lists is refused`,
    [strip(await b2b.voteTarget(A.pub, A.origin, 'A-P2', via)), strip(await b2b.voteTarget(A.pub, A.origin, 'B-P1', via)), strip(await b2b.voteTarget(B.pub, B.origin, 'B-P3', via))],
    [{ slug: 'alpha' }, { refused: 'candidate' }, { slug: 'bravo' }]);
  check(`${tag} listedInWindow: each store lists its own batches`, [(await b2b.listedInWindow(A.id, via)).map(x => x.batchId).filter(x => !/-C\d/.test(x)), (await b2b.listedInWindow(B.id, via)).map(x => x.batchId)],
    [['A-B1', 'A-B2', 'A-B3', 'A-B4'], ['B-B1', 'B-B2', 'B-B3']]);

  const up = await b2b.upsertBatches(A.id, [newRow('A', 5)], via);
  const rd = await b2b.upsertRead(A.id, 'A-N5', { lab: 'Lab', productClass: 'flower', usable: true, rejectReasons: [], terps: { limonene: 0.5 }, totalTerpenes: 0.5, warnings: [], readBy: 'forward', novelty: [] }, { ...via, readUrl: 'https://reports.example/A/n5.pdf' });
  const un = await b2b.upsertUnfetched(A.id, 'A-B2', 'https://reports.example/A/2.pdf', 'The lab server returned 404 for that link.', via);
  const ap = await b2b.applyCatalog(B.id, [newRow('B', 4)], ['B-B1', 'B-B2', 'B-B3', 'B-N4'], via);
  check(`${tag} the four writes (a batch, a reading, a link that gave none, a whole snapshot) through the real driver all land and report success: nothing throws after committing`,
    [up, rd.written, un.written, ap.inserted + ap.updated >= 1], [{ inserted: 1, updated: 0 }, true, true, true]);
  const truth = await owner(q => q('select store_id::text as s, batch_id from b2b.batches where batch_id in (\'A-N5\', \'B-N4\') order by 2'));
  check(`${tag} and the owner sees them, each in its own store`, truth, [{ s: A.id, batch_id: 'A-N5' }, { s: B.id, batch_id: 'B-N4' }]);
  check(`${tag} a connection that names no store sees ${policies ? 'no batch and no reading' : 'every row (the policies are off)'}`,
    await (async () => { const c = await w.open(); try { const r = (await c.query(NO_CONTEXT)).rows[0]; return policies ? [r.b, r.r] : [r.b > 0, r.r > 0]; } finally { await c.end(); } })(),
    policies ? [0, 0] : [true, true]);

  const fn = await b2b.storesForSchedule(via);
  const join = await owner(q => q(b2b.SCHEDULE_STORES_SQL));
  check(`${tag} storesForSchedule (b2b.schedule_stores()) returns exactly the rows of the old join as the owner reads it, and every store has a listing day`,
    [fn.stores.map(s => [s.storeId, s.slug, s.lastListedOn]), fn.today], [join.map(r => [r.store_id, r.slug, r.last_listed_on]), join[0].today]);
  if (policies) {
    const c = await w.open();
    const old = (await c.query(b2b.SCHEDULE_STORES_SQL)).rows.map(r => r.last_listed_on);
    await c.end();
    check(`${tag} the old join run as nose_b2b with the policies on says "never listed" for every store, with no error - the trap schedule_stores() exists for`, old, [null, null]);
  }
  delete process.env.NOSE_B2B_DB_URL;
}

async function giveUpChecks(w, b2b, tag) {
  const { st, ClearClient } = w;
  const dbLib = require(path.join(ROOT, 'netlify/functions/lib/db.js'));
  process.env.NOSE_B2B_DB_URL = 'postgresql://placeholder.invalid:6543/postgres';
  const before = unhandled;
  let msg = 'returned';
  try {
    await dbLib.withClient(c => b2b._inStore(c, st.A.id, async cc => { await cc.query('select 1'); await sleep(900); await cc.query('select 2'); }),
      { urlEnv: 'NOSE_B2B_DB_URL', timeoutMs: 400, _Client: ClearClient });
  } catch (e) { msg = e.message; }
  await sleep(1500);
  const c = await w.open();
  const left = (await c.query("select coalesce(current_setting('b2b.store_id', true), '') as v")).rows[0].v;
  await c.end();
  check(`${tag} a turn that outlives withClient's budget: the caller gets the give-up error, no unhandled rejection follows, the server holds no open transaction and the setting is not left behind (the socket closing ends the transaction here)`,
    [msg, unhandled - before, w.db.isInTransaction(), left], ['gave up after 400ms', 0, false, '']);
  delete process.env.NOSE_B2B_DB_URL;
}

/* The command tags, as the driver parses them, apart from inStore */
async function tagChecks(w, tag) {
  const c = await w.recording();
  const tags = async sql => { try { return (await c.query(sql)).command; } catch (e) { return `error ${e.code}`; } };
  const t1 = [await tags('begin'), await tags('select 1'), await tags('commit')];
  const t2 = [await tags('begin'), await tags('select 1/0'), await tags('commit')];
  const t3 = [await tags('commit')];
  const t4 = [await tags('begin'), await tags('rollback')];
  check(`${tag} the real driver reports result.command exactly 'COMMIT' for the COMMIT of a transaction that worked`, t1, ['BEGIN', 'SELECT', 'COMMIT']);
  check(`${tag} a COMMIT of an aborted transaction gives no error and result.command 'ROLLBACK' (the statement before it failed with 22012)`, t2, ['BEGIN', 'error 22012', 'ROLLBACK']);
  check(`${tag} a COMMIT outside any transaction is answered COMMIT (with a warning); a ROLLBACK is ROLLBACK`, [t3[0], t4[1]], ['COMMIT', 'ROLLBACK']);
  await c.end();
}

const MUTANTS = [
  { name: 'session-level set_config', from: `"select set_config('b2b.store_id', $1, true)"`, to: `"select set_config('b2b.store_id', $1, false)"`, expectRed: ['after a turn, a statement outside any transaction'] },
  { name: 'no BEGIN', from: `await c.query('begin');`, to: `/* no begin */`, expectRed: ['a turn that works commits'] },
  { name: 'COMMIT tag ignored', from: `if (done && done.command && done.command !== 'COMMIT') throw new Error("b2b-store: the store's transaction was rolled back");`, to: ``, expectRed: ['swallowed an SQL error'] },
  { name: 'COMMIT tag compared with the wrong text', from: `done.command !== 'COMMIT'`, to: `done.command !== 'commit'`, expectRed: ['a turn that works commits'] },
  { name: 'no rollback after a failed turn', from: `await c.query('rollback').catch(() => {});`, to: ``, expectRed: ['a turn whose function throws'] }
];

(async () => {
  process.env.B2B_ENABLED = '1';
  /* the real module, policies off and on */
  for (const policies of [false, true]) {
    const b2b = loadStore();
    const w = await boot({ policies, b2b });
    const tag = `[policies ${policies ? 'on' : 'off'}]`;
    console.log(`\n# ${tag}: policies applied from ${w.applied}`);
    const who = await (async () => { const c = await w.open(); try { return (await c.query('select current_user as u, (select rolsuper from pg_roles where rolname = current_user) as su, (select rolbypassrls from pg_roles where rolname = current_user) as bp')).rows[0]; } finally { await c.end(); } })();
    check(`${tag} the connection under test is nose_b2b, not a superuser, without BYPASSRLS (so a result of "0 rows" is the policy, not an absence of data)`, who, { u: 'nose_b2b', su: false, bp: false });
    check(`${tag} positive control: the owner sees the rows that exist (7 batches, 2 readings)`, await w.owner(q => q('select (select count(*)::int from b2b.batches) as b, (select count(*)::int from b2b.batch_reads) as r')), [{ b: 7, r: 2 }]);
    await tagChecks(w, tag);
    await turnChecks(w, b2b, tag, policies);
    await callChecks(w, b2b, tag, policies);
    await giveUpChecks(w, b2b, tag);
    if (policies && real && real.canary) {
      const c = await w.open();
      let out = 'passed';
      try { await c.query(real.canary); } catch (e) { out = `FAILED: ${e.message}`; }
      await c.end();
      check(`${tag} the owner's own canary.sql, sent through the real driver as nose_b2b (psql itself is NOT exercised), passes against the database with step 3 applied`, out, 'passed');
    }
    await w.stop();
  }
  const realFailures = failed.length;

  /* negative controls: each mutant must turn the named check red, and only through the check */
  console.log('\n# negative controls (b2b-store.js changed in memory; the file itself is never touched)');
  const controls = [];
  let controlFailures = 0;
  for (const m of MUTANTS) {
    failed = [];
    let note = '';
    const b2b = loadStore(m);
    const w = await boot({ policies: true, b2b });
    const printed = console.log; if (!process.env.VERBOSE_MUTANTS) console.log = () => {};      // the mutant's own check lines are not the result (VERBOSE_MUTANTS=1 shows them)
    /* a mutant that leaves a transaction open blocks every later client of the one shared session: that is a red, and the watchdog says so */
    let timer;
    const watchdog = new Promise((_, rej) => { timer = setTimeout(() => rej(new Error('hung: the shared session was left inside a transaction and no later client could be served')), 25000); });
    try { await Promise.race([(async () => { await turnChecks(w, b2b, '[mutant]'); await callChecks(w, b2b, '[mutant]', true); })(), watchdog]); } catch (e) { note = `threw: ${e.message}`; if (/^hung/.test(e.message)) failed.push('a turn whose function throws (hung)'); }
    clearTimeout(timer);
    console.log = printed;
    await Promise.race([w.stop(), sleep(6000)]);
    const red = m.expectRed.every(part => failed.some(f => f.includes(part)));
    controls.push({ name: m.name, red, failedChecks: failed.length, note });
    console.log(`${red ? 'ok  ' : 'FAIL'}  negative control "${m.name}": ${failed.length} check(s) go red, including "${m.expectRed[0]}..."${note ? ` (${note})` : ''}`);
    if (!red) controlFailures++;
  }
  const total = realFailures + controlFailures;
  console.log(total ? `\nb2b-real-driver: ${total} failure(s)` : '\nb2b-real-driver clean');
  finished = true;
  process.exit(total ? 1 : 0);
})().catch(e => { console.error('b2b-real-driver threw:', e && e.stack || e); process.exit(1); });
