#!/usr/bin/env node
'use strict';
/* NOSE - scripts/rls-rehearsal.js, tested offline: the script, not Supavisor.
 * Database security audit, 2026-12-14.
 *
 *   node test/rls-rehearsal-test.js   -> "rls-rehearsal clean", or FAIL lines and exit 1
 *
 * The script runs against PGlite behind test/lib/tx-pooler.js: real pg driver, real
 * wire protocol, one backend lent to one client at a time for one transaction, two
 * listeners (the admin address as the table owner, the pooler address as nose_b2b).
 * What it proves: the refusals (nothing is touched when the target is not an
 * explicit throwaway), that nothing it prints names an address, a host, a user or a
 * password, that every check can go red (a permissive policy, a rogue session-level
 * setting, an abandoned transaction handed to the next client), and that it cleans
 * up. What it cannot prove: how Supavisor lends backends, or what it does with an
 * open transaction - that is what the script is for.
 * The policy text is the copy in test/lib/rls-world.js; the owner's own files are used
 * as well when RLS_STEP3_DIR names their folder. */

const fs = require('fs');
const os = require('os');
const path = require('path');
const world = require('./lib/rls-world.js');
const { TxPooler } = require('./lib/tx-pooler.js');
const rehearsal = require('../scripts/rls-rehearsal.js');

let finished = false;
process.on('exit', code => { if (!finished && code === 0) { process.stderr.write('rls-rehearsal: stopped early - NOT clean\n'); process.exitCode = 1; } });
let failures = 0;
function check(label, actual, expected) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (!ok) failures++;
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${label}${ok ? '' : `\n        got  ${JSON.stringify(actual)}\n        want ${JSON.stringify(expected)}`}`);
}

const REF = 'abcdefghijklmnopqrst';
const OTHER_REF = 'zyxwvutsrqponmlkjihg';
const HOST = 'aws-0-us-east-1.pooler.supabase.com';
const PW_ADMIN = 'admin-not-a-real-password';
const PW_POOL = 'pooler-not-a-real-password';
function url(user, password, host, port) {
  const u = new URL('postgresql://placeholder');
  u.username = user; u.password = password; u.hostname = host; u.port = String(port); u.pathname = '/postgres';
  return u.toString();
}
const GOOD = () => ({
  RLS_REHEARSAL_CONFIRM: REF,
  RLS_REHEARSAL_ADMIN_URL: url(`postgres.${REF}`, PW_ADMIN, HOST, 5432),
  RLS_REHEARSAL_POOLER_URL: url(`nose_b2b.${REF}`, PW_POOL, HOST, 6543)
});
const SECRETS = [PW_ADMIN, PW_POOL, HOST, REF];

async function run(argv, env, deps = {}) {
  const lines = [], errs = [];
  const code = await rehearsal.main(argv, { env, log: s => lines.push(s), error: s => errs.push(s), ...deps });
  return { code, out: lines.join('\n'), err: errs.join('\n'), all: [...lines, ...errs].join('\n') };
}
const status = (out, id) => [...out.matchAll(new RegExp(`^(PASS|FAIL|PARTIAL|NOT TESTED|INFO)\\s+\\(${id}\\) `, 'gm'))].map(m => m[1]);

/* ------------------------------------------------------- a database to rehearse against */

async function start({ onAbandon = 'rollback', holdMs = 1200 } = {}) {
  const db = await world.schema();
  const pooler = new TxPooler(db, { onAbandon, holdMs });
  const ports = { admin: await pooler.listen(world.OWNER), pooler: await pooler.listen('nose_b2b') };
  const makeConfig = role => ({ host: '127.0.0.1', port: ports[role], user: role === 'admin' ? 'admin' : 'nose_b2b', database: 'postgres', password: 'x', connectionTimeoutMillis: 5000 });
  const owner = async fn => { await pooler.acquire(); try { await db.exec(`set session authorization ${world.OWNER}`); pooler.sessionRole = world.OWNER; return await fn(sql => db.query(sql).then(r => r.rows)); } finally { pooler.release(); } };
  return { db, pooler, makeConfig, owner, stop: async () => { await pooler.close(); await db.close(); } };
}

function files(real) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rls-rehearsal-test-'));
  const w = (n, t) => { const f = path.join(dir, n); fs.writeFileSync(f, t); return f; };
  return { dir, policies: w('policies.sql', real ? real.policies : world.POLICIES_SQL), rollback: w('rollback.sql', real ? real.rollback : world.ROLLBACK_SQL),
           canary: real && real.canary ? w('canary.sql', real.canary) : null, w };
}
const LEFTOVERS = "select (select count(*)::int from b2b.stores) as stores, (select count(*)::int from b2b.batches) as batches, (select count(*)::int from b2b.batch_reads) as reads, (select count(*)::int from b2b.store_keys) as keys";
const SMALL = ['--clients', '6', '--iterations', '6', '--latency', '8', '--abandon-wait', '4'];

(async () => {
  const real = world.realStep3(process.env.RLS_STEP3_DIR);
  process.env.B2B_ENABLED = '1';

  /* ---- 1. refusals: nothing is connected, nothing printed names a value ---- */
  const refusals = [
    ['no confirmation variable', e => { delete e.RLS_REHEARSAL_CONFIRM; }, /RLS_REHEARSAL_CONFIRM is not set/],
    ['a confirmation that is not a project reference', e => { e.RLS_REHEARSAL_CONFIRM = 'Production!'; }, /not a project reference/],
    ['a confirmation that names another project than the addresses', e => { e.RLS_REHEARSAL_CONFIRM = OTHER_REF; }, /does not name the project/],
    ['an admin address of another project', e => { e.RLS_REHEARSAL_ADMIN_URL = url(`postgres.${OTHER_REF}`, PW_ADMIN, HOST, 5432); }, /RLS_REHEARSAL_ADMIN_URL does not name the project/],
    ['a pooler address of another project', e => { e.RLS_REHEARSAL_POOLER_URL = url(`nose_b2b.${OTHER_REF}`, PW_POOL, HOST, 6543); }, /RLS_REHEARSAL_POOLER_URL does not name the project/],
    ['the pooler on the session port', e => { e.RLS_REHEARSAL_POOLER_URL = url(`nose_b2b.${REF}`, PW_POOL, HOST, 5432); }, /must use port 6543/],
    ['the admin address on the transaction port', e => { e.RLS_REHEARSAL_ADMIN_URL = url(`postgres.${REF}`, PW_ADMIN, HOST, 6543); }, /must use port 5432/],
    ['two different pooler hosts (not one project in one region)', e => { e.RLS_REHEARSAL_ADMIN_URL = url(`postgres.${REF}`, PW_ADMIN, 'aws-0-eu-west-2.pooler.supabase.com', 5432); }, /different pooler hosts/],
    ['a pooler address that is not nose_b2b', e => { e.RLS_REHEARSAL_POOLER_URL = url(`postgres.${REF}`, PW_POOL, HOST, 6543); }, /same database user|must connect as nose_b2b/],
    ['a pooler address on a host that is not Supabase\'s pooler', e => { e.RLS_REHEARSAL_POOLER_URL = url(`nose_b2b.${REF}`, PW_POOL, 'db.example.org', 6543); }, /not a Supabase pooler address/],
    ['an address with an sslmode option', e => { e.RLS_REHEARSAL_ADMIN_URL += '?sslmode=disable'; }, /must not carry any option/],
    ['an address that is not an address', e => { e.RLS_REHEARSAL_ADMIN_URL = 'hello'; }, /not a postgresql:\/\/ address/],
    ['the same project as NOSE_DB_ADMIN_URL in this shell (production)', e => { e.NOSE_DB_ADMIN_URL = url(`postgres.${REF}`, 'another-password', HOST, 5432); }, /points at in this shell/],
    ['the same project as NOSE_B2B_DB_URL in this shell (production)', e => { e.NOSE_B2B_DB_URL = url(`nose_b2b.${REF}`, 'another-password', HOST, 6543); }, /points at in this shell/],
    ['an admin address identical to NOSE_DB_URL', e => { e.NOSE_DB_URL = e.RLS_REHEARSAL_ADMIN_URL; }, /points at in this shell|identical/]
  ];
  for (const [name, mutate, re] of refusals) {
    const env = GOOD(); mutate(env);
    const r = await run([], env, { makeConfig: () => { throw new Error('a connection was attempted'); } });
    check(`refuses ${name}: exit 1, says why, connects to nothing, prints no value it was given`,
      [r.code, re.test(r.err), r.out, SECRETS.filter(s => r.all.includes(s) && !(name.includes('reference') && s === REF))], [1, true, '', []]);
  }
  /* the production variables are cleared from the process, and the one the library reads is pointed nowhere */
  process.env.NOSE_DB_URL = 'sentinel-production-1'; process.env.NOSE_DB_ADMIN_URL = 'sentinel-production-2'; process.env.NOSE_B2B_DB_URL = 'sentinel-production-3';
  const wiped = await run(['--dry-run'], GOOD());
  check('the production variables are removed from the process for the whole run (library code can only reach the throwaway project by the one route the script opens)',
    [wiped.code, process.env.NOSE_DB_URL, process.env.NOSE_DB_ADMIN_URL], [0, undefined, undefined]);
  /* a connection error that quotes the addresses is printed without them */
  const leaky = GOOD();
  const quoted = await run([], leaky, { makeConfig: () => { throw new Error(`could not connect to ${leaky.RLS_REHEARSAL_ADMIN_URL} (password ${PW_ADMIN}, host ${HOST}, project ${REF}) as ${leaky.RLS_REHEARSAL_POOLER_URL}`); } });
  check('an error that quotes the addresses, the passwords, the host and the project reference is printed with none of them',
    [quoted.code, SECRETS.filter(s => quoted.all.includes(s)), quoted.all.includes('rls-rehearsal stopped')], [1, [], true]);
  const unrelated = GOOD(); unrelated.NOSE_DB_ADMIN_URL = url(`postgres.${OTHER_REF}`, 'another-password', 'aws-0-eu-west-2.pooler.supabase.com', 5432);
  const dry = await run(['--dry-run'], unrelated);
  check('a production variable for ANOTHER project does not stop a dry run, and the dry run connects to nothing, prints no value',
    [dry.code, /Nothing was connected/.test(dry.out), SECRETS.filter(s => dry.all.includes(s)), process.env.NOSE_DB_ADMIN_URL], [0, true, [], undefined]);
  check('usage errors exit 2', [(await run(['--bogus'], GOOD())).code, (await run(['--clients', '1'], GOOD())).code, (await run(['--only', 'z'], GOOD())).code], [2, 2, 2]);
  check('the script holds no DELETE of its own: it reuses the store tool\'s list, and never prints a connection address', [!/delete\s+from\s+b2b\./i.test(fs.readFileSync(path.join(__dirname, '../scripts/rls-rehearsal.js'), 'utf8')), rehearsal.guardTarget(GOOD()).short], [true, 'abc...st']);

  /* ---- 2. it will not write into a database that holds a store it did not make ---- */
  {
    const d = await start();
    await d.owner(q => q("insert into b2b.stores (slug, display_name, allowed_origins, window_months) values ('real-pilot-store', 'Real', array['https://real.example'], 6) returning id"));
    const f = files(real);
    const r = await run(['--policies', f.policies, '--rollback', f.rollback], GOOD(), { makeConfig: d.makeConfig });
    const left = await d.owner(q => q(LEFTOVERS));
    check('refuses a database that holds a store whose slug is not rehearsal-*: exit 1, nothing written, the real store untouched',
      [r.code, /holds 1 store\(s\) that are not this rehearsal's/.test(r.err), left[0].stores, left[0].keys, SECRETS.filter(s => r.all.includes(s))], [1, true, 1, 0, []]);
    await d.stop();
  }

  /* ---- 3. a full run: every check, small, clean-up and put-back ---- */
  const full = async (label, { onAbandon = 'rollback', holdMs, mutatePolicies, rogue, argsExtra = [], realFiles = real, dump } = {}) => {
    const d = await start({ onAbandon, holdMs });
    const f = files(realFiles);
    if (mutatePolicies) fs.writeFileSync(f.policies, mutatePolicies);
    let rogueTimer = null, rogueClient = null;
    if (rogue) {
      const { Client } = require('pg');
      rogueClient = new Client(d.makeConfig('pooler')); rogueClient.on('error', () => {}); await rogueClient.connect();
      let busy = false;
      rogueTimer = setInterval(() => { if (busy) return; busy = true; rogueClient.query("select set_config('b2b.store_id', coalesce((select id::text from b2b.stores order by id limit 1), '1'), false)").catch(() => {}).finally(() => { busy = false; }); }, 15);
    }
    const r = await run([...SMALL, '--policies', f.policies, '--rollback', f.rollback, ...(f.canary ? ['--canary', f.canary] : []), ...argsExtra], GOOD(),
      { makeConfig: d.makeConfig, runPgDump: dump || (() => ({ missing: true })) });
    if (rogueTimer) { clearInterval(rogueTimer); await rogueClient.end().catch(() => {}); }
    const state = await d.owner(q => q(`select (select relrowsecurity from pg_class where oid = 'b2b.batches'::regclass) as batches_rls, (select relrowsecurity from pg_class where oid = 'b2b.batch_reads'::regclass) as reads_rls,
        (select count(*)::int from pg_policies where schemaname = 'b2b') as policies, ${LEFTOVERS.replace(/^select /, '')}`));
    console.log(`# ${label}: exit ${r.code}; ${r.out.split('\n').filter(l => /^(PASS|FAIL|PARTIAL|NOT TESTED)/.test(l)).map(l => l.slice(0, 11).trim() + l.slice(10, 15)).join(' ')}`);
    await d.stop();
    return { ...r, state: state[0] };
  };

  const good = await full('a database that does what the policies say', { dump: () => ({ status: 0, text: 'ALTER TABLE b2b.batches ENABLE ROW LEVEL SECURITY;\nALTER TABLE b2b.batch_reads ENABLE ROW LEVEL SECURITY;\nCREATE POLICY batches_one_store ON b2b.batches\nCREATE POLICY batch_reads_one_store ON b2b.batch_reads\n' }) });
  const all = id => status(good.out, id);
  check('a full run against a database where the policies work: no check fails, exit 0', [good.code, /FAIL/.test(good.out.split('\n').filter(l => /^FAIL/.test(l)).join('')), good.err], [0, false, '']);
  check('...(a) roles and ownership PASS (before and after the policies), (b) concurrent tenant context PASS, (c) commit/rollback PASS, (d) COMMIT tag PASS, (e) abandoned transaction PASS, (f) latency PASS, (g) schedule_stores PASS, (h) PARTIAL (the restore is not run by the script)',
    ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'].map(id => all(id).join('+')), real ? ['PASS+PASS+PASS', 'PASS', 'PASS', 'PASS', 'PASS', 'PASS', 'PASS', 'PARTIAL'] : ['PASS+PASS', 'PASS', 'PASS', 'PASS', 'PASS', 'PASS', 'PASS', 'PARTIAL']);
  check('...it prints no address, host, user name or password, and not the project reference', SECRETS.filter(s => good.all.includes(s)), []);
  check('...and puts everything back: no rehearsal store, key, batch or reading is left, and row level security is off again as it was found',
    [good.state.stores, good.state.keys, good.state.batches, good.state.reads, good.state.batches_rls, good.state.reads_rls, good.state.policies], [0, 0, 0, 0, false, false, 0]);
  check('...and the production variable the library reads is not left set in the process', process.env.NOSE_B2B_DB_URL, undefined);
  check('...(b) measured something: transactions, backends, no-context reads', [/\(b\)[^\n]*\n[^\n]*6 clients, each its own store, 6 transactions each \(36 done\)/.test(good.out), /rows of another store seen: 0; rows seen with no store named: 0; a leftover setting on a connection or backend: 0/.test(good.out)], [true, true]);
  check('...(f) printed p50/p95/p99/max for the feed and the vote, with RLS on and off, with and without the store\'s turn',
    [/on\s+feed\s+new code, new connection\s+8/.test(good.out), /off\s+feed\s+old code, new connection\s+8/.test(good.out), /off\s+vote\s+new code, held connection\s+8/.test(good.out), /median: [0-9.]+ ms before \(old code, RLS off\) -> [0-9.]+ ms after \(new code, RLS on\): [+-][0-9.]+ ms/.test(good.out)], [true, true, true, true]);

  /* ---- 4. negative controls: the checks can go red ---- */
  const permissive = await full('mutant: a policy that lets every store through', {
    mutatePolicies: world.POLICIES_SQL.replace(/USING\s+\([^;]*?\)\s+WITH CHECK\s+\([^;]*?\)\)?;/g, 'USING (true) WITH CHECK (true);') });
  check('negative control: policies that let every store through (USING true) make (b) FAIL and the run exit 1, and the clean-up still happens',
    [status(permissive.out, 'b'), permissive.code, permissive.state.stores, permissive.state.policies, permissive.state.batches_rls], [['FAIL'], 1, 0, 0, false]);
  const noReadsPolicy = await full('mutant: batch_reads left without a policy', {
    mutatePolicies: world.POLICIES_SQL.replace(/CREATE POLICY batch_reads_one_store[\s\S]*?;\s*$/m, '') });
  check('negative control: a policy missing on one table is not accepted as "on": the checks that need it say NOT TESTED, the run exits 1, nothing is called PASS, and RLS ends as it was found',
    [status(noReadsPolicy.out, 'b'), status(noReadsPolicy.out, 'c'), noReadsPolicy.code, noReadsPolicy.state.policies, noReadsPolicy.state.batches_rls, noReadsPolicy.state.reads_rls], [['NOT TESTED'], ['NOT TESTED'], 1, 0, false, false]);
  const rogue = await full('mutant: another application sets the store at session level', { rogue: true, argsExtra: ['--only', 'b'] });
  check('negative control: a rogue session-level store setting on the pooled connection is caught by (b) (a leftover setting, rows seen with no store named)',
    [status(rogue.out, 'b'), /a leftover setting on a connection or backend: [1-9]/.test(rogue.out)], [['FAIL'], true]);
  const keep = await full('abandoned transaction handed to the next client', { onAbandon: 'keep', argsExtra: ['--only', 'e'] });
  check('negative control: when the pooler hands an abandoned transaction on as it is, (e) FAILs and says the store setting leaked',
    [status(keep.out, 'e'), /store setting visible to a fresh connection: YES - LEAK/.test(keep.out)], [['FAIL'], true]);
  const hold = await full('abandoned transaction held until a server timeout', { onAbandon: 'hold', holdMs: 1500, argsExtra: ['--only', 'e'] });
  const held = /released ([0-9.]+) s later/.exec(hold.out);
  check('(e) tells apart a pooler that releases an abandoned transaction at once from one that holds it until a timeout: here about 1.5 s, no leak',
    [status(hold.out, 'e'), held && Number(held[1]) >= 1.2 && Number(held[1]) < 4, /visible to a fresh connection: never/.test(hold.out)], [['PASS'], true, true]);
  const instant = /released ([0-9.]+) s later/.exec(good.out);
  check('...and with an at-once release it reads well under a second', [instant && Number(instant[1]) < 1], [true]);

  /* the owner's guard refuses (a policies file that opens BEGIN and raises): the connection must not stay in an aborted transaction, so the clean-up works */
  const guarded = await full('a policies file whose guard refuses', {
    mutatePolicies: "BEGIN;\nDO $guard$ BEGIN RAISE EXCEPTION 'b2b.schedule_stores() is missing - apply step 1 first'; END $guard$;\nCOMMIT;\n" });
  check('a policies file whose own guard refuses (BEGIN, then an exception): FAIL (a) with the database\'s words, every other check NOT TESTED, exit 1, and the clean-up still works',
    [status(guarded.out, 'a').includes('FAIL'), /schedule_stores\(\) is missing/.test(guarded.out), status(guarded.out, 'b'), status(guarded.out, 'f'), guarded.code, guarded.state.stores, guarded.state.batches_rls, /CLEAN-UP/.test(guarded.out)],
    [true, true, ['NOT TESTED'], ['NOT TESTED'], 1, 0, false, false]);

  /* ---- 5. a policies file without a rollback file is refused: the script could not put it back ---- */
  {
    const d = await start();
    const f = files(real);
    const r = await run(['--policies', f.policies], GOOD(), { makeConfig: d.makeConfig });
    const st = await d.owner(q => q("select (select relrowsecurity from pg_class where oid = 'b2b.batches'::regclass) as on"));
    check('--policies without --rollback is refused before anything is changed (it could not be put back)', [r.code, /could not put row level security back/.test(r.err), st[0].on], [1, true, false]);
    await d.stop();
  }

  console.log(failures ? `\nrls-rehearsal: ${failures} failure(s)` : '\nrls-rehearsal clean');
  finished = true;
  process.exit(failures ? 1 : 0);
})().catch(e => { console.error('rls-rehearsal threw:', e && e.stack || e); process.exit(1); });
