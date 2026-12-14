#!/usr/bin/env node
'use strict';
/* NOSE - a rehearsal of the row level security rollout, against a THROWAWAY
 * Supabase project, through its real transaction pooler (Supavisor, port 6543)
 * with the real pg driver. Database security audit, 2026-12-14.
 *
 *   node scripts/rls-rehearsal.js --dry-run                       the three variables are accepted? (no connection)
 *   node scripts/rls-rehearsal.js --policies <step3-policies.sql> --rollback <step3-rollback.sql> [--canary <canary.sql>]
 *   node scripts/rls-rehearsal.js --only e --abandon-wait 30       one check (a b c d e f g h)
 *
 * Read docs: audit-reports/pilot-readiness-2026-12-14/work/rls/rehearsal-howto.md (a beginner's walk-through).
 *
 * WHY IT CANNOT TOUCH PRODUCTION
 *   - It reads its own three variables and no others: RLS_REHEARSAL_CONFIRM (the
 *     throwaway project's reference, exactly), RLS_REHEARSAL_ADMIN_URL (the Session
 *     pooler address, port 5432, of that project's admin role) and RLS_REHEARSAL_POOLER_URL
 *     (the Transaction pooler address, port 6543, of that project's nose_b2b role).
 *   - It refuses unless both addresses carry the project reference named in
 *     RLS_REHEARSAL_CONFIRM, belong to one project (the same pooler host), and that
 *     reference is not the one in NOSE_DB_ADMIN_URL, NOSE_B2B_DB_URL or NOSE_DB_URL if this shell
 *     holds them (compared, never printed).
 *   - It clears those three production variables from its own process, and sets
 *     NOSE_B2B_DB_URL to an address that cannot resolve, so that library code which reads it
 *     can only reach the throwaway project by the one route this script opens.
 *   - After connecting it refuses if the database holds a store that is not one of its own
 *     (a slug that does not start with "rehearsal-"): a real project has real stores.
 *   - Nothing it prints holds an address, a host, a user name or a password: every message goes
 *     through lib/db.js's scrub() and the values it was given are blanked first.
 *
 * WHAT IT TOUCHES in the throwaway project: its own "rehearsal-*" stores, keys, batches and
 * readings (all removed at the end, also after a failure), and - when the policies are not on
 * - the two row level security policies, applied from the files you name and put back as found.
 *
 * Every line is PASS / FAIL / PARTIAL / NOT TESTED / INFO with the measured values. An emulated
 * run (test/rls-rehearsal-test.js, PGlite behind test/lib/tx-pooler.js) proves the script, not Supavisor. */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const LIB = path.join(__dirname, '..', 'netlify', 'functions', 'lib');
const db = require(path.join(LIB, 'db.js'));
const b2b = require(path.join(LIB, 'b2b-store.js'));
const { DELETE_SQL } = require('./b2b-store.js');

const VARS = { confirm: 'RLS_REHEARSAL_CONFIRM', admin: 'RLS_REHEARSAL_ADMIN_URL', pooler: 'RLS_REHEARSAL_POOLER_URL' };
const PRODUCTION_VARS = ['NOSE_DB_ADMIN_URL', 'NOSE_B2B_DB_URL', 'NOSE_DB_URL'];
const FIXTURE_PREFIX = 'rehearsal-';
const BUDGET_MS = 4000;                      // lib/b2b-store.js DEFAULT_TIMEOUT_MS: connect, run and let go inside it
const CHECKS = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
const sleep = ms => new Promise(r => setTimeout(r, ms));

class Refusal extends Error {}
class UsageError extends Error {}

const USAGE = `usage: node scripts/rls-rehearsal.js [--dry-run] [--policies FILE --rollback FILE [--canary FILE]]
                                  [--only a,b,...] [--clients N] [--iterations N] [--latency N] [--abandon-wait SECONDS]
  Variables (hidden prompts, never typed into a chat): ${VARS.confirm}, ${VARS.admin}, ${VARS.pooler}`;

function parseArgs(argv) {
  const o = { dryRun: false, policies: null, rollback: null, canary: null, only: null, clients: 20, iterations: 30, latency: 200, abandonWait: 20 };
  const need = (i, name) => { if (i + 1 >= argv.length || argv[i + 1].startsWith('--')) throw new UsageError(`${name} needs a value\n${USAGE}`); return argv[i + 1]; };
  const num = (v, name, min, max) => { const n = Number(v); if (!Number.isInteger(n) || n < min || n > max) throw new UsageError(`${name} must be a whole number from ${min} to ${max}`); return n; };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--dry-run') o.dryRun = true;
    else if (a === '--policies') o.policies = need(i++, a);
    else if (a === '--rollback') o.rollback = need(i++, a);
    else if (a === '--canary') o.canary = need(i++, a);
    else if (a === '--only') { o.only = need(i++, a).split(',').map(s => s.trim()).filter(Boolean); if (!o.only.length || o.only.some(x => !CHECKS.includes(x))) throw new UsageError(`--only takes letters from ${CHECKS.join(' ')}`); }
    else if (a === '--clients') o.clients = num(need(i++, a), a, 2, 60);
    else if (a === '--iterations') o.iterations = num(need(i++, a), a, 1, 1000);
    else if (a === '--latency') o.latency = num(need(i++, a), a, 5, 2000);
    else if (a === '--abandon-wait') o.abandonWait = num(need(i++, a), a, 1, 300);
    else if (a === '--help' || a === '-h') throw new UsageError(USAGE);
    else throw new UsageError(`unknown argument ${a.slice(0, 40)}\n${USAGE}`);
  }
  return o;
}

/* ------------------------------------------------------------------ guards */

/* The project reference a Supabase address names, or null: the "<role>.<ref>" of a pooler user, or db.<ref>.supabase.co. */
function refOf(u) {
  const m = /^[^.]+\.([a-z0-9]{10,40})$/.exec(decodeURIComponent(u.username || ''));
  if (m) return m[1];
  const h = /^db\.([a-z0-9]{10,40})\.supabase\.co$/.exec(u.hostname);
  return h ? h[1] : null;
}
function parseAddress(text, what) {
  let u;
  try { u = new URL(text); } catch { throw new Refusal(`${what} is not a postgresql:// address`); }
  if (!/^postgres(ql)?:$/.test(u.protocol) || !u.hostname || !u.username) throw new Refusal(`${what} is not a postgresql://<user>:<password>@<host>:<port>/<database> address`);
  if (u.search || u.hash) throw new Refusal(`${what} must not carry any option (no ?sslmode=...): TLS is verified in code`);
  return u;
}

/* Everything this script will believe about its target, or a Refusal that names no value. */
function guardTarget(env) {
  const ref = env[VARS.confirm];
  if (!ref) throw new Refusal(`${VARS.confirm} is not set: it must be the reference of the throwaway project (Project Settings, General), typed by you - there is no default`);
  if (!/^[a-z0-9]{10,40}$/.test(ref)) throw new Refusal(`${VARS.confirm} is not a project reference (10 to 40 lower-case letters and digits)`);
  if (!env[VARS.admin]) throw new Refusal(`${VARS.admin} is not set`);
  if (!env[VARS.pooler]) throw new Refusal(`${VARS.pooler} is not set`);
  if (env[VARS.admin] === env[VARS.pooler]) throw new Refusal('the admin and the pooler addresses are the same address');
  const admin = parseAddress(env[VARS.admin], VARS.admin);
  const pooler = parseAddress(env[VARS.pooler], VARS.pooler);
  if (refOf(admin) !== ref) throw new Refusal(`${VARS.admin} does not name the project in ${VARS.confirm}`);
  if (refOf(pooler) !== ref) throw new Refusal(`${VARS.pooler} does not name the project in ${VARS.confirm}`);
  if (!/\.pooler\.supabase\.com$/.test(pooler.hostname)) throw new Refusal(`${VARS.pooler} is not a Supabase pooler address (host ending .pooler.supabase.com)`);
  if ((pooler.port || '5432') !== '6543') throw new Refusal(`${VARS.pooler} must use port 6543: the Transaction pooler is what this rehearsal is about`);
  if ((admin.port || '5432') !== '5432') throw new Refusal(`${VARS.admin} must use port 5432 (the Session pooler string): DDL and its checks need a session`);
  if (/\.pooler\.supabase\.com$/.test(admin.hostname) && admin.hostname !== pooler.hostname) throw new Refusal('the admin and pooler addresses point at different pooler hosts: not one project in one region');
  if (decodeURIComponent(admin.username) === decodeURIComponent(pooler.username)) throw new Refusal('the admin and pooler addresses use the same database user');
  if (!/^nose_b2b\./.test(decodeURIComponent(pooler.username))) throw new Refusal(`${VARS.pooler} must connect as nose_b2b (user nose_b2b.<project reference>)`);
  for (const v of PRODUCTION_VARS) {
    if (!env[v]) continue;
    let prod = null;
    try { prod = new URL(env[v]); } catch { /* an unreadable production variable cannot be compared: it is not used either */ }
    if (prod && (refOf(prod) === ref || prod.hostname === admin.hostname && decodeURIComponent(prod.username) === decodeURIComponent(admin.username))) {
      throw new Refusal(`the project in ${VARS.confirm} is the project ${v} points at in this shell - that is the real one. Stop; use a different project`);
    }
    if (env[v] === env[VARS.admin] || env[v] === env[VARS.pooler]) throw new Refusal(`a ${VARS.admin} or ${VARS.pooler} is identical to ${v}`);
  }
  const region = (/^[a-z0-9]+-\d+-([a-z0-9-]+)\.pooler\.supabase\.com$/.exec(pooler.hostname) || [])[1] || 'unknown region';
  return { ref, admin, pooler, region, short: `${ref.slice(0, 3)}...${ref.slice(-2)}`, secrets: [env[VARS.admin], env[VARS.pooler], admin.password, pooler.password, admin.hostname, pooler.hostname, ref]
    .filter(s => s && s.length > 3).map(s => (s.includes('%') ? [s, decodeURIComponent(s)] : [s])).flat() };
}

/* ------------------------------------------------------------------ output */

function makeReport({ log, secrets }) {
  const blank = s => secrets.reduce((t, x) => t.split(x).join('<redacted>'), String(s));
  const safe = e => db.scrub(blank((e && e.message) || e));
  const results = [];
  const say = (s = '') => log(blank(s));
  const result = (id, status, title, lines = []) => {
    results.push({ id, status, title });
    say(`${status.padEnd(10)} (${id}) ${title}`);
    for (const l of lines) say(`           ${l}`);
  };
  return { say, result, safe, results, blank };
}

/* --------------------------------------------------------------- the checks */

const stat = (arr, p) => arr[Math.min(arr.length - 1, Math.max(0, Math.ceil(p / 100 * arr.length) - 1))];
const summary = ms => { const s = [...ms].sort((x, y) => x - y); return { n: s.length, p50: stat(s, 50), p95: stat(s, 95), p99: stat(s, 99), max: s[s.length - 1] }; };
const fmt = x => (x == null ? '-' : x < 100 ? x.toFixed(1) : String(Math.round(x)));
const signed = x => `${x < 0 ? '-' : '+'}${fmt(Math.abs(x))}`;
const hr = () => Number(process.hrtime.bigint()) / 1e6;

/* The vote's one-statement form before the store's turn existed (git: bfc87a6), kept only to time the difference. */
const LEGACY_VOTE_SQL = `
  select s.slug, to_json(s.allowed_origins) as allowed_origins, (now() at time zone 'UTC')::date::text as today,
         exists (select 1 from b2b.batches b where b.store_id = s.id and b.product_id = $2 and ${b2b.IN_WINDOW_SQL}) as listed
    from b2b.store_keys k join b2b.stores s on s.id = k.store_id
   where k.key_sha256 = $1 and k.kind = 'public' and k.revoked_on is null`;

async function main(argv = process.argv.slice(2), { env = process.env, log = console.log, error = console.error, makeConfig, runPgDump } = {}) {
  let opts;
  try { opts = parseArgs(argv); }
  catch (e) { if (!(e instanceof UsageError)) throw e; error(e.message); return 2; }

  let target;
  try { target = guardTarget(env); }
  catch (e) { if (!(e instanceof Refusal)) throw e; error(`REFUSED: ${e.message}`); return 1; }
  const rep = makeReport({ log, secrets: target.secrets });
  const { say, result, safe } = rep;

  /* From here on the production variables are gone from this process; the one the library reads points nowhere. */
  for (const v of PRODUCTION_VARS) delete process.env[v];
  const NOWHERE = (() => { const u = new URL('postgresql://rehearsal.invalid'); u.username = 'nowhere'; u.password = 'nowhere'; u.port = '6543'; u.pathname = '/postgres'; return u.toString(); })();
  process.env.NOSE_B2B_DB_URL = NOWHERE;

  say(`rls-rehearsal: target project ${target.short}, pooler region ${target.region}; ${new Date().toISOString()}`);
  say(`run from: ${process.env.CODESPACES === 'true' ? 'a GitHub Codespace' : 'a machine that is not a Codespace'}, node ${process.versions.node}, ${os.platform()}`);
  if (opts.dryRun) {
    say('dry run: the three variables are accepted for one project, the pooler is on port 6543, the admin address on 5432, and no production variable names this project. Nothing was connected.');
    return 0;
  }

  const { Client } = require('pg');
  const cfgFor = makeConfig || ((role) => db.clientConfig(role === 'admin' ? env[VARS.admin] : env[VARS.pooler],
    { name: role === 'admin' ? VARS.admin : VARS.pooler, timeoutMs: role === 'admin' ? 10000 : BUDGET_MS, queryTimeoutMs: role === 'admin' ? 60000 : BUDGET_MS }));
  const opened = new Set();
  const open = async role => {
    const c = new Client(cfgFor(role));
    c.on('error', () => {});
    opened.add(c);
    await c.connect();
    return c;
  };
  const close = async c => { opened.delete(c); await c.end().catch(() => {}); };
  /* production's connection route, with the same budget: db.withClient builds new _Client(config) */
  class PoolerClient extends Client { constructor() { super(cfgFor('pooler')); } }
  const via = { _Client: PoolerClient, timeoutMs: BUDGET_MS };

  const runId = require('crypto').randomBytes(3).toString('hex');
  const slugOf = k => `${FIXTURE_PREFIX}${runId}-${k}`;
  let admin = null;
  const want = k => !opts.only || opts.only.includes(k);
  let rlsAtStart = null;
  let policiesText = null, rollbackText = null, canaryText = null;
  const readFile = (p, what) => { try { return fs.readFileSync(p, 'utf8'); } catch { throw new Refusal(`cannot read the ${what} file`); } };

  const rlsState = async () => (await admin.query(`
    select c.relname, c.relrowsecurity as on, c.relforcerowsecurity as forced, pg_get_userbyid(c.relowner) as owner,
           (select count(*)::int from pg_policy p where p.polrelid = c.oid) as policies
      from pg_class c where c.oid in ('b2b.batches'::regclass, 'b2b.batch_reads'::regclass) order by c.relname`)).rows;
  const rlsKind = rows => rows.length === 2 && rows.every(r => r.on && !r.forced && r.policies === 1) ? 'on'
    : rows.length === 2 && rows.every(r => !r.on && !r.forced && r.policies === 0) ? 'off' : 'mixed';
  /* force: the clean-up at the end puts RLS back whatever state a failed step left (the rollback file is idempotent) */
  const setRls = async (to, force = false) => {
    const now = rlsKind(await rlsState());
    if (now === to) return true;
    if (now === 'mixed' && !(force && to === 'off')) throw new Refusal('row level security is half on in this project (one table, or a stray policy): put it right by hand first');
    const text = to === 'on' ? policiesText : rollbackText;
    if (!text) return false;
    /* a file that opens its own BEGIN and is refused by its guard leaves this connection in an aborted transaction */
    try { await admin.query(text); } catch (e) { await admin.query('rollback').catch(() => {}); throw e; }
    return rlsKind(await rlsState()) === to;
  };

  /* ---- fixtures: stores the throwaway project holds only for this run ---- */
  const fixtures = [];
  const makeStore = async (k, batchCount, readCount = 1) => {
    const slug = slugOf(k);
    const id = (await admin.query(`insert into b2b.stores (slug, display_name, allowed_origins, window_months) values ($1, $1, $2, 12) returning id::text as id`,
      [slug, [`https://${slug}.example`]])).rows[0].id;
    const pub = b2b.newKey('public');
    await admin.query('insert into b2b.store_keys (store_id, kind, key_sha256) values ($1::bigint, $2, $3)', [id, 'public', b2b.keyHash(pub)]);
    await admin.query(`insert into b2b.batches (store_id, batch_id, product_id, list_position, category, route, name, brand, coa_url, in_stock, thc_percent, cbd_percent)
                       select $1::bigint, 'B' || g, 'P' || g, g, 'flower', 'smoking', 'rehearsal flower ' || g, 'brand', 'https://reports.example/' || $2::text || '/' || g || '.pdf', true, 21, 0.1
                         from generate_series(1, $3::int) g`, [id, slug, batchCount]);
    if (readCount) {
      await admin.query(`insert into b2b.batch_reads (store_id, batch_id, usable, lab, product_class, terps, total_terpenes, read_url, fetched, report_on)
                         select $1::bigint, 'B' || g, true, 'Lab', 'flower', '{"limonene":0.5}'::jsonb, 0.5, 'https://reports.example/' || $2::text || '/' || g || '.pdf', true, current_date
                           from generate_series(1, $3::int) g`, [id, slug, readCount]);
    }
    const f = { k, slug, id, pub, origin: `https://${slug}.example`, batches: batchCount };
    fixtures.push(f);
    return f;
  };
  const dropStore = async id => {
    await admin.query('begin');
    try { for (const sql of DELETE_SQL) await admin.query(sql, [id]); await admin.query('commit'); }
    catch (e) { await admin.query('rollback').catch(() => {}); throw e; }
  };
  const sweep = async () => {
    const left = (await admin.query('select id::text as id from b2b.stores where slug like $1', [`${FIXTURE_PREFIX}%`])).rows;
    for (const s of left) await dropStore(s.id);
    return left.length;
  };

  let exit = 0;
  try {
    if (opts.policies) policiesText = readFile(opts.policies, 'policies');
    if (opts.rollback) rollbackText = readFile(opts.rollback, 'rollback');
    if (opts.canary) canaryText = readFile(opts.canary, 'canary');

    admin = await open('admin');
    const sch = (await admin.query(`select to_regclass('b2b.batches') is not null as t, to_regprocedure('b2b.schedule_stores()') is not null as f`)).rows[0];
    if (!sch.t) throw new Refusal('schema b2b is not there: apply the migrations to the throwaway project first (supabase db push)');
    const strangers = (await admin.query(`select count(*)::int as n from b2b.stores where slug not like $1`, [`${FIXTURE_PREFIX}%`])).rows[0].n;
    if (strangers > 0) throw new Refusal(`this database holds ${strangers} store(s) that are not this rehearsal's: it looks like a real project, not a throwaway one - nothing was written`);
    const left = await sweep();
    if (left) say(`cleaned up ${left} store(s) a crashed earlier rehearsal left behind`);
    rlsAtStart = rlsKind(await rlsState());
    say(`row level security as found: ${rlsAtStart}`);
    if (rlsAtStart === 'mixed') throw new Refusal('row level security is half on in this project (one table, or a stray policy): put it right by hand first');
    if (rlsAtStart === 'off' && policiesText && !rollbackText) throw new Refusal('--policies without --rollback: the script could not put row level security back as it found it');

    const useful = typeof b2b._inStore === 'function';
    if (!useful) say('NOTE: this checkout has no store turn (inStore) in lib/b2b-store.js: pull the branch before trusting any line below');

    /* ============================================================ (a) */
    const catalog = async (label) => {
      const a = (await admin.query(`
        select (select json_agg(json_build_object('t', c.relname, 'owner', pg_get_userbyid(c.relowner), 'on', c.relrowsecurity, 'force', c.relforcerowsecurity) order by c.relname)
                  from pg_class c where c.oid in ('b2b.batches'::regclass, 'b2b.batch_reads'::regclass)) as tables,
               (select json_build_object('owner', pg_get_userbyid(p.proowner), 'definer', p.prosecdef, 'config', p.proconfig)
                  from pg_proc p where p.oid = to_regprocedure('b2b.schedule_stores()')) as fn,
               (select json_agg(json_build_object('role', r.rolname, 'super', r.rolsuper, 'bypass', r.rolbypassrls, 'login', r.rolcanlogin) order by r.rolname)
                  from pg_roles r where r.rolname in ('postgres', 'nose_b2b', 'nose_writer', current_user)) as roles,
               current_user as me, current_setting('server_version_num')::int / 10000 as major`)).rows[0];
      const owners = [...new Set([...a.tables.map(t => t.owner), a.fn && a.fn.owner].filter(Boolean))];
      const owner = a.tables[0].owner;
      const roles = Object.fromEntries(a.roles.map(r => [r.role, r]));
      const b = (await admin.query(`select pg_has_role('nose_b2b', $1, 'USAGE') as inherits, pg_has_role(current_user, $1, 'USAGE') as admin_can`, [owner])).rows[0];
      const lines = [
        `tables owned by: ${a.tables.map(t => `${t.t}=${t.owner}`).join(', ')}; b2b.schedule_stores(): ${a.fn ? `owner ${a.fn.owner}, SECURITY ${a.fn.definer ? 'DEFINER' : 'INVOKER'}, config ${JSON.stringify(a.fn.config)}` : 'MISSING'}`,
        `row level security ${label}: ${a.tables.map(t => `${t.t} on=${t.on} forced=${t.force}`).join('; ')}`,
        ...Object.values(roles).map(r => `role ${r.role}: superuser=${r.super} bypassrls=${r.bypass} login=${r.login}`),
        `admin connection is ${a.me}; it ${b.admin_can ? 'is' : 'is NOT'} the tables' owner or a member of it; nose_b2b ${b.inherits ? 'DOES' : 'does not'} inherit the owner's rights; PostgreSQL ${a.major}`
      ];
      const nb = roles.nose_b2b;
      const problems = [];
      if (owners.length !== 1) problems.push('the tables and the function do not share one owner');
      if (['nose_b2b', 'nose_writer'].includes(owner)) problems.push('an application role owns the tables');
      if (!nb) problems.push('role nose_b2b does not exist'); else { if (nb.super) problems.push('nose_b2b is a superuser'); if (nb.bypass) problems.push('nose_b2b has BYPASSRLS'); }
      if (b.inherits) problems.push('nose_b2b inherits the tables\' owner');
      if (!a.fn) problems.push('b2b.schedule_stores() is missing (migration 20261209121000)');
      else { if (!a.fn.definer) problems.push('schedule_stores() is not SECURITY DEFINER'); if (!(a.fn.config || []).some(x => /^search_path=("")?$/.test(x))) problems.push('schedule_stores() has no empty search_path'); }
      if (a.tables.some(t => t.force)) problems.push('FORCE ROW LEVEL SECURITY is on');
      return { problems, lines, partial: !b.admin_can ? 'the admin address is not the tables\' owner: the policy statements are likely to fail' : null };
    };
    if (want('a')) {
      try {
        const r = await catalog('as found');
        result('a', r.problems.length ? 'FAIL' : r.partial ? 'PARTIAL' : 'PASS',
          `roles and ownership${r.problems.length ? `: ${r.problems.join('; ')}` : r.partial ? `: ${r.partial}` : ' - one owner for the tables and the function, nose_b2b cannot bypass RLS'}`, r.lines);
      } catch (e) { result('a', 'FAIL', `roles and ownership could not be read: ${safe(e)}`); }
    }

    /* the rest needs the policies on */
    const needsRls = ['b', 'c', 'd', 'e', 'f', 'g', 'h'].some(want) || canaryText;
    let rlsOn = rlsAtStart === 'on';
    if (needsRls && !rlsOn) {
      if (!policiesText) say('NOTE: row level security is off and no --policies file was given: every check below that needs it is reported NOT TESTED');
      else {
        try { rlsOn = await setRls('on'); say(rlsOn ? 'policies applied from your file (put back at the end)' : 'the policies did not end up on'); if (!rlsOn) result('a', 'FAIL', 'the policies file ran but did not leave row level security on, not forced, with one policy on each of the two tables: every check that needs it is NOT TESTED'); }
        catch (e) { result('a', 'FAIL', `the policies file was refused by the database: ${safe(e)}`); }
      }
    }
    const blocked = (id, title) => result(id, 'NOT TESTED', `${title} - needs row level security on: give --policies <step3-policies.sql> (and --rollback)`);

    if (rlsOn && want('a')) {
      try { const r = await catalog('now'); result('a', r.problems.length ? 'FAIL' : 'PASS', `with the policies on: ${r.problems.length ? r.problems.join('; ') : 'both tables on, not forced, one owner'}`, r.lines.slice(1, 2)); }
      catch (e) { result('a', 'FAIL', `catalog after the policies: ${safe(e)}`); }
    }
    const stores = [];
    const needN = Math.max(opts.clients, 2);
    if (rlsOn && (['b', 'e', 'g'].some(want) || (canaryText && want('a')))) for (let k = 1; k <= needN; k++) stores.push(await makeStore(k, 3, 1));
    if (rlsOn && canaryText && want('a')) {
      const c = await open('pooler');
      let notices = 0, failed = null, rows = null;
      c.on('notice', () => { notices++; });
      try { const r = await c.query(canaryText); rows = Array.isArray(r) ? r[r.length - 1].rowCount : r.rowCount; } catch (e) { failed = safe(e); }
      await close(c);
      result('a', failed ? 'FAIL' : 'PASS', `the owner's canary.sql, sent through the pooler as nose_b2b with this driver${failed ? `: ${failed}` : ' - it passed'}`,
        [`NOTICE lines received: ${notices}${rows != null ? `; the last query returned ${rows} row(s)` : ''}; psql itself is not what ran it - repeat it with psql (how-to step)`]);
    }

    /* ============================================================ (b) */
    if (want('b')) {
      if (!rlsOn) blocked('b', 'tenant context through the transaction pooler, concurrent');
      else {
        const clients = [], extra = [];
        const v = { cross: 0, noCtxRows: 0, leaks: 0, backendChanged: 0, wrongSetting: 0, writeAccepted: 0, errors: 0, firstError: null, tx: 0, noCtxReads: 0, freshReads: 0 };
        const pids = new Map();
        try {
          for (let k = 0; k < opts.clients; k++) clients.push(await open('pooler'));
          for (let k = 0; k < Math.max(2, Math.round(opts.clients / 5)); k++) extra.push(await open('pooler'));
          const emptySetting = s => s == null || s === '';
          const ctxWorker = async k => {
            const c = clients[k], st = stores[k], other = stores[(k + 1) % opts.clients];
            for (let i = 0; i < opts.iterations; i++) {
              try {
                await c.query('begin');
                await c.query("select set_config('b2b.store_id', $1, true)", [st.id]);
                const a = (await c.query("select pg_backend_pid() as pid, current_setting('b2b.store_id', true) as v")).rows[0];
                if (a.v !== st.id) v.wrongSetting++;
                if (!pids.has(a.pid)) pids.set(a.pid, new Set());
                pids.get(a.pid).add(st.id);
                const bs = (await c.query('select store_id::text as s, count(*)::int as n from b2b.batches group by 1')).rows;      // no WHERE: the policy alone filters
                const rs = (await c.query('select store_id::text as s from b2b.batch_reads group by 1')).rows;
                if (bs.some(r => r.s !== st.id) || rs.some(r => r.s !== st.id)) v.cross++;
                if (i % 5 === 4) {                                                                      // a write for another store is refused
                  try {
                    await c.query(`insert into b2b.batches (store_id, batch_id, product_id, list_position, category, route, name, in_stock) values ($1::bigint, 'X', 'X', 1, 'flower', 'smoking', 'x', true)`, [other.id]);
                    v.writeAccepted++;
                  } catch (e) { if (e.code !== '42501') { v.errors++; v.firstError = v.firstError || `write refusal came back as ${e.code}`; } }
                  await c.query('rollback');
                } else {
                  const b = (await c.query('select pg_backend_pid() as pid')).rows[0];
                  if (b.pid !== a.pid) v.backendChanged++;
                  const done = await c.query('commit');
                  if (done.command !== 'COMMIT') v.errors++;
                }
                v.tx++;
                const after = (await c.query("select current_setting('b2b.store_id', true) as v")).rows[0].v;
                if (!emptySetting(after)) v.leaks++;
              } catch (e) { v.errors++; v.firstError = v.firstError || safe(e); await c.query('rollback').catch(() => {}); }
              await sleep(Math.random() * 15);
            }
          };
          const noCtxWorker = async k => {
            let c = extra[k];
            for (let i = 0; i < opts.iterations; i++) {
              try {
                if (i % 3 === 2) { await close(c); c = await open('pooler'); extra[k] = c; v.freshReads++; }
                const r = (await c.query("select current_setting('b2b.store_id', true) as v, (select count(*) from b2b.batches)::int as b, (select count(*) from b2b.batch_reads)::int as r")).rows[0];
                v.noCtxReads++;
                if (!emptySetting(r.v)) v.leaks++;
                v.noCtxRows += r.b + r.r;
              } catch (e) { v.errors++; v.firstError = v.firstError || safe(e); }
              await sleep(Math.random() * 15);
            }
          };
          await Promise.all([...clients.map((_, k) => ctxWorker(k)), ...extra.map((_, k) => noCtxWorker(k))]);
        } catch (e) { v.errors++; v.firstError = v.firstError || safe(e); }
        for (const c of [...clients, ...extra]) await close(c);
        const reused = [...pids.values()].filter(s => s.size > 1).length;
        const lines = [`${opts.clients} clients, each its own store, ${opts.iterations} transactions each (${v.tx} done), plus ${extra.length} clients that never name a store (${v.noCtxReads} reads, ${v.freshReads} on a fresh connection)`,
          `backend processes seen: ${pids.size}; serving two or more different stores: ${reused}`,
          `rows of another store seen: ${v.cross}; rows seen with no store named: ${v.noCtxRows}; a leftover setting on a connection or backend: ${v.leaks}; setting not equal to the store named: ${v.wrongSetting}`,
          `a write for another store accepted: ${v.writeAccepted}; the backend changed inside one transaction: ${v.backendChanged}; errors: ${v.errors}${v.firstError ? ` (first: ${v.firstError})` : ''}`];
        const broken = v.cross + v.noCtxRows + v.leaks + v.wrongSetting + v.writeAccepted + v.backendChanged;
        result('b', broken ? 'FAIL' : v.errors ? 'FAIL' : reused === 0 ? 'PARTIAL' : 'PASS',
          broken ? 'isolation BROKEN through the pooler' : v.errors ? 'the run did not complete cleanly' : reused === 0 ? 'isolation held, but no backend was seen serving two different stores - reuse was not exercised (raise --clients or --iterations)' : 'no row of another store, no leftover setting, no-context sees nothing, on reused backends', lines);
      }
    }

    /* ============================================================ (c) */
    if (want('c')) {
      if (!rlsOn) blocked('c', 'commit and rollback through the pooler');
      else {
        const f = await makeStore('c', 0, 0);
        const adminCount = async () => (await admin.query('select count(*)::int as n from b2b.batches where store_id = $1::bigint', [f.id])).rows[0].n;
        const ins = (c, id) => c.query(`insert into b2b.batches (store_id, batch_id, product_id, list_position, category, route, name, in_stock) values ($1::bigint, $2, $2, 1, 'flower', 'smoking', 'c', true)`, [f.id, id]);
        const c = await open('pooler');
        const seen = [];
        try {
          await c.query('begin'); await c.query("select set_config('b2b.store_id', $1, true)", [f.id]); await ins(c, 'C1'); await c.query('rollback');
          seen.push(['write then rollback leaves', await adminCount()]);
          await c.query('begin'); await c.query("select set_config('b2b.store_id', $1, true)", [f.id]); await ins(c, 'C2'); const cm = await c.query('commit');
          seen.push(['write then commit leaves', await adminCount()]); seen.push(['its command tag', cm.command]);
          await c.query('begin'); await c.query("select set_config('b2b.store_id', $1, true)", [f.id]); await ins(c, 'C3');
          await c.query('select 1/0').catch(() => {});
          const cm2 = await c.query('commit');
          seen.push(['error mid-transaction, then commit: tag', cm2.command]); seen.push(['rows after it', await adminCount()]);
          if (useful) {
            const r = await b2b._inStore(c, f.id, cc => ins(cc, 'C4')).then(() => 'ok', e => safe(e));
            seen.push(['inStore, work done', r]); seen.push(['rows after it', await adminCount()]);
            const t = await b2b._inStore(c, f.id, async cc => { await ins(cc, 'C5'); throw new Error('stop'); }).then(() => 'no error', e => e.message);
            seen.push(['inStore, work throws', t]); seen.push(['rows after it', await adminCount()]);
          }
          const leftover = (await c.query("select current_setting('b2b.store_id', true) as v")).rows[0].v;
          seen.push(['setting left on the connection afterwards', leftover == null || leftover === '' ? 'none' : 'PRESENT']);
        } catch (e) { seen.push(['error', safe(e)]); }
        await close(c);
        const m = Object.fromEntries(seen.map(([k, x]) => [k, x]));
        const rowsAfter = seen.filter(s => s[0] === 'rows after it').map(s => s[1]);
        const ok = m['write then rollback leaves'] === 0 && m['write then commit leaves'] === 1 && m['its command tag'] === 'COMMIT' &&
          m['error mid-transaction, then commit: tag'] === 'ROLLBACK' && rowsAfter[0] === 1 && (!useful || (m['inStore, work done'] === 'ok' && rowsAfter[1] === 2 && /stop/.test(m['inStore, work throws']) && rowsAfter[2] === 2)) &&
          m['setting left on the connection afterwards'] === 'none' && !m.error;
        result('c', ok ? 'PASS' : 'FAIL', 'commit, rollback and an error mid-transaction through the pooler', seen.map(([k, x]) => `${k}: ${x}`));
      }
    }

    /* ============================================================ (d) */
    if (want('d')) {
      if (!rlsOn) blocked('d', 'the COMMIT command tag through the real pooler and real driver');
      else if (!useful) result('d', 'FAIL', 'this checkout has no inStore: git pull the branch, then repeat');
      else {
        const f = await makeStore('d', 0, 0);
        const c = await open('pooler');
        const tags = [];
        const q = c.query.bind(c);
        c.query = async (t, v) => { const r = await q(t, v); if (/^\s*(commit|rollback)\s*$/i.test(typeof t === 'string' ? t : t.text)) tags.push(String(r.command)); return r; };
        const out = [];
        try {
          const good = await b2b._inStore(c, f.id, cc => cc.query('select 1')).then(() => 'returned', e => `threw: ${safe(e)}`);
          const swallowed = await b2b._inStore(c, f.id, async cc => { await cc.query('select 1/0').catch(() => {}); }).then(() => 'returned', e => `threw: ${e.message}`);
          const up = await b2b.upsertBatches(f.id, [{ batch_id: 'D1', product_id: 'D1', list_position: 1, category: 'flower', route: 'smoking', name: 'd', brand: 'b', coa_url: 'https://reports.example/d.pdf', product_url: null, in_stock: true, thc_percent: 20, cbd_percent: 0 }], { client: c }).then(r => JSON.stringify(r), e => `threw: ${safe(e)}`);
          const viaPool = await b2b.upsertBatches(f.id, [{ batch_id: 'D2', product_id: 'D2', list_position: 2, category: 'flower', route: 'smoking', name: 'd', brand: 'b', coa_url: 'https://reports.example/d2.pdf', product_url: null, in_stock: true, thc_percent: 20, cbd_percent: 0 }], via).then(r => JSON.stringify(r), e => `threw: ${safe(e)}`);
          const rows = (await admin.query('select count(*)::int as n from b2b.batches where store_id = $1::bigint', [f.id])).rows[0].n;
          out.push(`a turn that works: ${good}; its COMMIT tag: ${tags[0]}`);
          out.push(`a turn that swallowed an error: ${swallowed}; its COMMIT tag: ${tags[1]}`);
          out.push(`upsertBatches on a held connection: ${up}; through withClient and a new connection: ${viaPool}; rows written: ${rows} (want 2)`);
          const ok = good === 'returned' && tags[0] === 'COMMIT' && swallowed === "threw: b2b-store: the store's transaction was rolled back" && tags[1] === 'ROLLBACK' && /"inserted":1/.test(up) && /"inserted":1/.test(viaPool) && rows === 2;
          result('d', ok ? 'PASS' : 'FAIL', 'inStore\'s COMMIT check against the real pooler and driver: a good turn is not rejected after committing, a rolled-back one is', out);
        } catch (e) { result('d', 'FAIL', `could not run: ${safe(e)}`, out); }
        await close(c);
      }
    }

    /* ============================================================ (e) */
    if (want('e')) {
      if (!rlsOn) blocked('e', 'an abandoned transaction');
      else {
        const marker = stores[0].id;
        const lockKey = Number.parseInt(runId, 16) + 910000000;
        const victim = await open('pooler');
        let started, pidOpened = null, setting = 'unknown';
        try {
          await victim.query('begin');
          await victim.query("select set_config('b2b.store_id', $1, true), pg_advisory_xact_lock($2::bigint)", [marker, lockKey]);
          pidOpened = (await victim.query('select pg_backend_pid() as pid')).rows[0].pid;
        } catch (e) { await close(victim); result('e', 'FAIL', `could not open the transaction: ${safe(e)}`); }
        if (pidOpened != null) {
          started = Date.now();
          victim.connection.stream.destroy();                            // the function is gone: no COMMIT, no Terminate
          opened.delete(victim);
          const samples = [];
          let releasedAfter = null, leakSeen = false;
          const deadline = started + opts.abandonWait * 1000;
          while (Date.now() < deadline) {
            const p = await open('pooler');
            try {
              const s = (await p.query("select current_setting('b2b.store_id', true) as v, current_setting('idle_in_transaction_session_timeout') as t")).rows[0];
              setting = s.t;
              if (s.v === marker) leakSeen = true;
              await p.query('begin');
              const got = (await p.query('select pg_try_advisory_xact_lock($1::bigint) as got', [lockKey])).rows[0].got;
              await p.query('commit');
              let idle = { n: null, age: null };
              try { idle = (await p.query("select count(*)::int as n, coalesce(round(max(extract(epoch from now() - xact_start)))::int, 0) as age from pg_stat_activity where usename = current_user and state like 'idle in transaction%'")).rows[0]; } catch { /* not every server shows it */ }
              samples.push({ t: Date.now() - started, got, idle: idle.n, age: idle.age });
              if (got && releasedAfter == null) { releasedAfter = Date.now() - started; await close(p); break; }
              if (leakSeen) { await close(p); break; }
            } catch (e) { samples.push({ t: Date.now() - started, err: safe(e) }); }
            await close(p);
            await sleep(500);
          }
          const first = samples[0] || {};
          const lines = [`transaction opened through the pooler (set_config, an advisory lock), then the socket was destroyed with no COMMIT and no goodbye`,
            `the lock was ${releasedAfter == null ? `STILL HELD after ${opts.abandonWait} s (${samples.length} probes): the abandoned transaction / its backend was not released in that time` : `released ${(releasedAfter / 1000).toFixed(1)} s later (probe ${samples.length})`}`,
            `a store setting visible to a fresh connection: ${leakSeen ? 'YES - LEAK' : 'never'}; idle-in-transaction sessions of this role at the first probe: ${first.idle ?? 'n/a'} (oldest ${first.age ?? 'n/a'} s)`,
            `idle_in_transaction_session_timeout as seen through the pooler: ${setting}`,
            'what this says: the observed release time is the behaviour of this project\'s pooler for a vanished client; repeat after the step 4 setting (ALTER ROLE nose_b2b SET idle_in_transaction_session_timeout) and compare'];
          result('e', leakSeen ? 'FAIL' : releasedAfter == null ? 'PARTIAL' : 'PASS',
            leakSeen ? 'an abandoned transaction leaked its store setting to another connection' : releasedAfter == null ? 'no leak, but the abandoned transaction was not released inside the wait (observed, not judged)' : `no leak; the abandoned transaction was released after ${(releasedAfter / 1000).toFixed(1)} s (observed)`, lines);
        }
      }
    }

    /* ============================================================ (f) */
    if (want('f') && !rlsOn) blocked('f', 'latency with the policies on and off');
    else if (want('f')) {
      const series = [];
      const lat = await makeStore('lat', 300, 100);
      const n = opts.latency;
      const warm = await open('pooler');
      const coldNew = (fn) => async () => { const t = hr(); await fn(); return hr() - t; };
      const legacyFeedCold = () => db.withClient(async c => { const s = (await c.query(b2b.FEED_STORE_SQL, [b2b.keyHash(lat.pub)])).rows[0]; return (await c.query(b2b.FEED_SQL, [s.store_id])).rows.length; }, { urlEnv: 'NOSE_B2B_DB_URL', timeoutMs: BUDGET_MS, _Client: PoolerClient });
      const legacyVoteCold = () => db.withClient(async c => (await c.query(LEGACY_VOTE_SQL, [b2b.keyHash(lat.pub), 'P7'])).rows[0], { urlEnv: 'NOSE_B2B_DB_URL', timeoutMs: BUDGET_MS, _Client: PoolerClient });
      const variants = state => [
        ...(state === 'off' ? [['feed', 'old code, new connection', legacyFeedCold], ['vote', 'old code, new connection', legacyVoteCold],
          ['feed', 'old code, held connection', async () => { const s = (await warm.query(b2b.FEED_STORE_SQL, [b2b.keyHash(lat.pub)])).rows[0]; await warm.query(b2b.FEED_SQL, [s.store_id]); }],
          ['vote', 'old code, held connection', async () => { await warm.query(LEGACY_VOTE_SQL, [b2b.keyHash(lat.pub), 'P7']); }]] : []),
        ['feed', 'new code, new connection', () => b2b.feedFor(lat.pub, lat.origin, via)],
        ['vote', 'new code, new connection', () => b2b.voteTarget(lat.pub, lat.origin, 'P7', via)],
        ['feed', 'new code, held connection', () => b2b.feedFor(lat.pub, lat.origin, { client: warm })],
        ['vote', 'new code, held connection', () => b2b.voteTarget(lat.pub, lat.origin, 'P7', { client: warm })]
      ];
      const measure = async (state) => {
        for (const [path_, name, fn] of variants(state)) {
          if (!useful && /new code/.test(name)) continue;
          const ms = [], errs = [];
          for (let i = 0; i < n; i++) {
            const t = hr();
            try { await fn(); ms.push(hr() - t); } catch (e) { errs.push(safe(e)); }
          }
          series.push({ state, path: path_, name, errors: errs.length, firstError: errs[0], ...(ms.length ? summary(ms) : { n: 0 }) });
        }
      };
      try {
        const probe = await b2b.feedFor(lat.pub, lat.origin, { client: warm }).catch(() => null);
        const shown = probe && probe.feed ? probe.feed.batches.length : 0;
        const upToState = async to => { try { return await setRls(to); } catch { return false; } };
        if (rlsOn) { await measure('on'); }
        const wasOn = rlsOn;
        if (rollbackText && (await upToState('off'))) { await measure('off'); if (wasOn) await upToState('on'); }
        const lines = [`store of 300 batches (feed rows ${shown}); ${n} calls per series; the budget is ${BUDGET_MS} ms for connect, work and close together`, 'RLS   path  variant                      n   p50    p95    p99    max   errors (ms)',
          ...series.map(s => `${s.state.padEnd(5)} ${s.path.padEnd(5)} ${s.name.padEnd(27)} ${String(s.n).padStart(3)} ${fmt(s.p50).padStart(6)} ${fmt(s.p95).padStart(6)} ${fmt(s.p99).padStart(6)} ${fmt(s.max).padStart(6)} ${s.errors}${s.firstError ? ` (${s.firstError})` : ''}`)];
        const base = series.find(s => s.state === 'off' && s.name === 'old code, new connection' && s.path === 'feed'), cur = series.find(s => s.state === 'on' && s.name === 'new code, new connection' && s.path === 'feed');
        if (base && cur) lines.push(`feed, new connection, median: ${fmt(base.p50)} ms before (old code, RLS off) -> ${fmt(cur.p50)} ms after (new code, RLS on): ${signed(cur.p50 - base.p50)} ms`);
        const bvote = series.find(s => s.state === 'off' && s.name === 'old code, new connection' && s.path === 'vote'), cvote = series.find(s => s.state === 'on' && s.name === 'new code, new connection' && s.path === 'vote');
        if (bvote && cvote) lines.push(`vote, new connection, median: ${fmt(bvote.p50)} ms before -> ${fmt(cvote.p50)} ms after: ${signed(cvote.p50 - bvote.p50)} ms`);
        lines.push(`measured from: ${process.env.CODESPACES === 'true' ? 'a GitHub Codespace' : 'this machine, not a Codespace'}, to pooler region ${target.region}. Netlify's functions run in another place: the figures show the cost of the extra round trips (each round trip costs about the distance), not the site's own latency.`);
        const cold = series.filter(s => /new code, new connection/.test(s.name) && s.n);
        const worst = cold.reduce((m, s) => Math.max(m, s.max), 0), p99 = cold.reduce((m, s) => Math.max(m, s.p99), 0);
        const anyErr = series.some(s => s.errors);
        const none = !cold.length;
        result('f', none ? 'NOT TESTED' : anyErr ? 'FAIL' : p99 >= BUDGET_MS ? 'FAIL' : worst >= BUDGET_MS ? 'PARTIAL' : 'PASS',
          none ? 'latency needs row level security on' : `latency of the new code on a new connection: p99 ${fmt(p99)} ms, worst ${fmt(worst)} ms against the ${BUDGET_MS} ms budget${anyErr ? ' - some calls ERRORED' : ''}`, lines);
      } catch (e) { result('f', 'FAIL', `latency run stopped: ${safe(e)}`); }
      await close(warm);
    }

    /* ============================================================ (g) */
    if (want('g')) {
      if (!rlsOn) blocked('g', 'schedule_stores() against the old join');
      else {
        try {
          const c = await open('pooler');
          const fn = await b2b.storesForSchedule({ client: c });
          const oldAsNose = (await c.query(b2b.SCHEDULE_STORES_SQL)).rows;
          await close(c);
          const join = (await admin.query(b2b.SCHEDULE_STORES_SQL)).rows;
          const a = fn.stores.map(s => [s.storeId, s.slug, s.lastListedOn]), b = join.map(r => [r.store_id, r.slug, r.last_listed_on]);
          const same = JSON.stringify(a) === JSON.stringify(b);
          const mine = fn.stores.filter(s => s.slug.startsWith(FIXTURE_PREFIX));
          const withBatches = fixtures.filter(f => f.batches > 0).map(f => f.slug);
          const allListed = mine.length === fixtures.length && withBatches.every(slug => mine.find(s => s.slug === slug).lastListedOn != null);
          const trap = oldAsNose.filter(r => withBatches.includes(r.slug) && r.last_listed_on == null).length;
          result('g', same && allListed ? 'PASS' : 'FAIL', 'b2b.schedule_stores() through the pooler with the policies on returns the same stores and days as the old join read by the owner',
            [`stores returned: ${a.length}, owner's join: ${b.length}, identical: ${same}; rehearsal stores that hold batches and have a listing day: ${mine.filter(s => withBatches.includes(s.slug) && s.lastListedOn != null).length} of ${withBatches.length}`,
             `the old join run as nose_b2b with the policies on: ${trap} of ${withBatches.length} rehearsal stores that hold batches read "never listed" (the trap the function is for; expected: all of them)`]);
        } catch (e) { result('g', 'FAIL', `could not run: ${safe(e)}`); }
      }
    }

    /* ============================================================ (h) */
    if (want('h')) {
      const dump = runPgDump || (() => {
        const have = spawnSync('pg_dump', ['--version'], { encoding: 'utf8' });
        if (have.error || have.status !== 0) return { missing: true };
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rls-rehearsal-'));
        try {
          const ca = path.join(dir, 'root.crt');
          fs.writeFileSync(ca, cfgFor('admin').ssl.ca, { mode: 0o600 });
          const u = target.admin;
          const r = spawnSync('pg_dump', ['-w', '-s', '-n', 'b2b', '--no-owner', '--no-acl'], { encoding: 'utf8', maxBuffer: 64 << 20,
            env: { PATH: process.env.PATH, PGHOST: u.hostname, PGPORT: u.port || '5432', PGUSER: decodeURIComponent(u.username), PGPASSWORD: decodeURIComponent(u.password), PGDATABASE: decodeURIComponent(u.pathname.slice(1)) || 'postgres', PGSSLMODE: 'verify-full', PGSSLROOTCERT: ca, PGCONNECT_TIMEOUT: '15' } });
          return { status: r.status, text: r.stdout || '' };
        } finally { fs.rmSync(dir, { recursive: true, force: true }); }
      });
      if (!rlsOn) blocked('h', 'pg_dump carries the policies');
      else {
        const r = dump();
        if (r.missing) result('h', 'NOT TESTED', 'pg_dump is not installed here: how-to step "the dump and the restore" runs it by hand (sudo apt-get install -y postgresql-client)');
        else if (r.status !== 0) result('h', 'FAIL', 'pg_dump failed');
        else {
          const text = r.text;
          const pol = (text.match(/^CREATE POLICY (batches_one_store|batch_reads_one_store) /gm) || []).length;
          const en = (text.match(/^ALTER TABLE b2b\.(batches|batch_reads) ENABLE ROW LEVEL SECURITY;/gm) || []).length;
          const fo = (text.match(/FORCE ROW LEVEL SECURITY/g) || []).length;
          result('h', pol === 2 && en === 2 && fo === 0 ? 'PARTIAL' : 'FAIL', `pg_dump -s -n b2b: ${pol} of 2 policies, ${en} of 2 ENABLE ROW LEVEL SECURITY, ${fo} FORCE`,
            ['PARTIAL because the RESTORE of that dump (and the owner\'s restore drill) is not run by this script: how-to step "the dump and the restore"']);
        }
      }
    }
  } catch (e) {
    if (e instanceof Refusal) { error(`REFUSED: ${rep.blank(e.message)}`); exit = 1; }
    else { error(`rls-rehearsal stopped: ${safe(e)}`); exit = 1; }
  } finally {
    /* put everything back, whatever happened */
    const notes = [];
    if (admin) {
      try { const n = await sweep(); notes.push(`removed ${n} rehearsal store(s) with their keys, batches and readings`); } catch (e) { notes.push(`CLEAN-UP OF THE REHEARSAL STORES FAILED: ${safe(e)} - delete the stores whose slug starts with ${FIXTURE_PREFIX}`); exit = 1; }
      try {
        const now = rlsKind(await rlsState());
        if (rlsAtStart && now !== rlsAtStart && rlsAtStart !== 'mixed') { const ok = await setRls(rlsAtStart, true); notes.push(ok ? `row level security put back as found (${rlsAtStart})` : `ROW LEVEL SECURITY IS ${now.toUpperCase()}, it was ${rlsAtStart}: no ${rlsAtStart === 'on' ? 'policies' : 'rollback'} file was given - put it back by hand`); if (!ok) exit = 1; }
        else notes.push(`row level security is ${now}, as found`);
      } catch (e) { notes.push(`COULD NOT CHECK OR RESTORE ROW LEVEL SECURITY: ${safe(e)}`); exit = 1; }
    }
    for (const c of [...opened]) await close(c);
    delete process.env.NOSE_B2B_DB_URL;
    for (const n of notes) say(n);
    const tally = {}; for (const r of rep.results) tally[r.status] = (tally[r.status] || 0) + 1;
    say(`summary: ${Object.entries(tally).map(([k, v]) => `${v} ${k}`).join(', ') || 'no checks ran'}`);
    say('every line above is evidence from ONE throwaway project on one day; it is not a statement about the production project.');
    if (rep.results.some(r => r.status === 'FAIL')) exit = 1;
  }
  return exit;
}

module.exports = { main, guardTarget, parseArgs, refOf, Refusal, UsageError, VARS, FIXTURE_PREFIX, LEGACY_VOTE_SQL };
if (require.main === module) {
  main().then(code => { process.exitCode = code; }, e => { console.error('rls-rehearsal failed:', db.scrub(e)); process.exitCode = 1; });
}
