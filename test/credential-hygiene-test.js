#!/usr/bin/env node
'use strict';
/* NOSE - how the operator scripts treat a credential, offline.
 *
 *   node test/credential-hygiene-test.js   -> "credential-hygiene clean", or FAIL lines and exit 1
 *
 * Four things, none needing a network or a real value (every address and
 * password here is made up, built so that no password-bearing URL is written
 * in this file - check-published.js refuses one in git):
 *
 *   1. need-secret.js says one plain sentence, and names how to type the value
 *      for this session only;
 *   2. every script that needs the admin address, a Netlify value or an app
 *      role's address, started with none of them set, stops with that sentence
 *      BEFORE it opens a socket, looks up a name or calls fetch (a preload
 *      ends the process with code 97 if it tries);
 *   3. scripts/set-writer-password.js and set-b2b-password.js are a dry run
 *      unless --apply, and run, with a stand-in for pg, exactly as designed;
 *   4. an error on the way can put neither the password nor the host on the
 *      screen - including node's own URL error, which carries the whole
 *      address in its .input.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const util = require('util');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const need = require(path.join(ROOT, 'scripts/lib/need-secret.js'));

let finished = false;
process.on('exit', code => {
  if (!finished && code === 0) { process.stderr.write('credential-hygiene: stopped early - NOT clean\n'); process.exitCode = 1; }
});
let failures = 0;
function check(label, actual, expected) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (!ok) failures++;
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${label}${ok ? '' : `\n        got  ${JSON.stringify(actual)}\n        want ${JSON.stringify(expected)}`}`);
}

/* ---- made-up values --------------------------------------------------------- */
const FAKEPW = ['F4ke', 'Passw0rd', 'ZZ9988776655'].join('');
const REF = 'abcdefghijklmnopqrst';
const HOST = 'aws-0-us-east-1.pooler.supabase.com';
function fakeUrl(user, port) {
  const u = new URL(`postgresql://${HOST}`);
  u.username = user;
  u.password = FAKEPW;
  u.port = port;
  u.pathname = '/postgres';
  return u.toString();
}
const ADMIN = fakeUrl(`postgres.${REF}`, '5432');
const leaks = text => [text.includes(FAKEPW), text.includes(HOST), /postgres(ql)?:\/\/\S*@/.test(text)];
const CLEAN = [false, false, false];

/* ---- 1. the sentence ---------------------------------------------------------- */
check('one name: the sentence names it and how to type it for this session only',
  need.supplySentence(['NOSE_DB_ADMIN_URL']),
  'NOSE_DB_ADMIN_URL is not set: to give it to this one session without saving it, type read -rs NOSE_DB_ADMIN_URL && export NOSE_DB_ADMIN_URL, paste the value and press Enter (nothing shows on the screen), run this command again, and close the terminal when you are done');
check('two names: one sentence, both typed in one line',
  need.supplySentence(['NETLIFY_SITE_ID', 'NETLIFY_AUTH_TOKEN']),
  'NETLIFY_SITE_ID, NETLIFY_AUTH_TOKEN are not set: to give them to this one session without saving them, type read -rs NETLIFY_SITE_ID && export NETLIFY_SITE_ID && read -rs NETLIFY_AUTH_TOKEN && export NETLIFY_AUTH_TOKEN, paste each value and press Enter (nothing shows on the screen), run this command again, and close the terminal when you are done');
check('nothing set is missing -> null; an empty value counts as not set',
  [need.missingSentence(['A'], { A: 'x' }), need.missingSentence(['A', 'B'], { A: '', B: 'y' }) === need.supplySentence(['A'])], [null, true]);
check('the sentence never contains a value: it takes names only', String(need.missingSentence(['A'], { A: '' })).includes('='), false);

/* ---- 2. refuse before touching the network -------------------------------------- */
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nose-hygiene-'));
const preload = path.join(tmp, 'no-network.js');
fs.writeFileSync(preload, `
const net = require('net'); const dns = require('dns');
const stop = what => { process.stderr.write('NET-ATTEMPT ' + what + '\\n'); process.exit(97); };
net.Socket.prototype.connect = function () { stop('connect'); };
dns.lookup = function () { stop('lookup'); };
globalThis.fetch = function () { stop('fetch'); };
`);
/* A child gets only what is named here: no variable of the caller's, so no
   real address can reach it, and none whose name holds URL, KEY, TOKEN,
   SECRET or PASSWORD unless the case sets it. */
const baseEnv = {};
for (const k of ['PATH', 'Path', 'SystemRoot', 'TEMP', 'TMP', 'HOME', 'USERPROFILE']) if (process.env[k]) baseEnv[k] = process.env[k];
const child = (args, env = {}, extra = []) => {
  const r = spawnSync(process.execPath, ['--require', preload, ...extra, ...args], { cwd: ROOT, env: { ...baseEnv, ...env }, encoding: 'utf8', timeout: 60000 });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
};
const pc = child(['-e', "fetch('http://127.0.0.1:9')"]);
check('positive control: the preload really stops a fetch - exit 97 and NET-ATTEMPT',
  [pc.code, /NET-ATTEMPT fetch/.test(pc.out)], [97, true]);
const sh = (c, vars) => vars.every(v => c.out.includes(`read -rs ${v} && export ${v}`));
const CASES = [
  ['set-writer-password.js (bare)', ['scripts/set-writer-password.js'], {}, ['NOSE_DB_ADMIN_URL']],
  ['set-writer-password.js --apply', ['scripts/set-writer-password.js', '--apply'], {}, ['NOSE_DB_ADMIN_URL']],
  ['set-b2b-password.js (bare)', ['scripts/set-b2b-password.js'], {}, ['NOSE_DB_ADMIN_URL']],
  ['set-b2b-password.js --apply', ['scripts/set-b2b-password.js', '--apply'], {}, ['NOSE_DB_ADMIN_URL']],
  ['b2b-store.js create', ['scripts/b2b-store.js', 'create', 'shop', '--name', 'Shop', '--origin', 'https://shop.example'], {}, ['NOSE_DB_ADMIN_URL']],
  ['b2b-store.js delete-store (admin set, Netlify not)', ['scripts/b2b-store.js', 'delete-store', 'shop'], { NOSE_DB_ADMIN_URL: ADMIN }, ['NETLIFY_SITE_ID', 'NETLIFY_AUTH_TOKEN']],
  ['remove-document.js', ['scripts/remove-document.js', 'abcdef12'], {}, ['NOSE_DB_ADMIN_URL', 'NETLIFY_SITE_ID', 'NETLIFY_AUTH_TOKEN']],
  ['remove-copies.js', ['scripts/remove-copies.js'], {}, ['NOSE_DB_ADMIN_URL', 'NETLIFY_SITE_ID', 'NETLIFY_AUTH_TOKEN']],
  ['export-votes.js', ['scripts/export-votes.js'], {}, ['NETLIFY_SITE_ID', 'NETLIFY_AUTH_TOKEN']],
  ['archive-health.js', ['scripts/archive-health.js'], {}, ['NOSE_DB_URL', 'NETLIFY_SITE_ID', 'NETLIFY_AUTH_TOKEN']],
  ['keep-rule.js', ['scripts/keep-rule.js'], {}, ['NOSE_DB_URL']],
  ['probe-db.js', ['scripts/probe-db.js'], {}, ['NOSE_DB_URL']],
  ['reparse.js --dry-run', ['scripts/reparse.js', '--dry-run'], {}, ['NOSE_DB_URL']],
  ['b2b-coverage.js --store', ['scripts/b2b-coverage.js', '--store', 'shop'], {}, ['NOSE_B2B_DB_URL']],
  ['b2b-release-check.js', ['scripts/b2b-release-check.js'], {}, ['NETLIFY_SITE_ID', 'NETLIFY_AUTH_TOKEN']]
];
for (const [label, args, env, vars] of CASES) {
  const c = child(args, env);
  check(`${label}: stops, says how to type ${vars.join(' + ')} for this session, and never reached the network`,
    [c.code !== 0 && c.code !== 97, sh(c, vars), /NET-ATTEMPT/.test(c.out)], [true, true, false]);
}

/* ---- 3. the password setters: a dry run unless --apply --------------------------- */
function makeClient(scenario = {}) {
  const log = { instances: [], queries: [] };
  class FakeClient {
    constructor(config) {
      this.config = config;
      this.url = new URL(config.connectionString);
      this.who = decodeURIComponent(this.url.username).split('.')[0];
      this.admin = this.who === 'postgres';
      log.instances.push({ user: decodeURIComponent(this.url.username), port: this.url.port, ssl: !!config.ssl });
    }
    on() {}
    async connect() {
      if (this.admin && scenario.adminConnect) throw scenario.adminConnect(this);
      if (!this.admin && scenario.proofConnect) throw scenario.proofConnect(this);
    }
    async query(sql) {
      log.queries.push({ as: this.who, sql });
      if (/select current_user/.test(sql)) return { rows: [{ u: scenario.proofUser || this.who }] };
      return { rows: [] };
    }
    async end() {}
  }
  return { FakeClient, log };
}
const setters = {
  writer: { mod: require(path.join(ROOT, 'scripts/set-writer-password.js')), role: 'nose_writer', name: 'NOSE_DB_URL' },
  b2b: { mod: require(path.join(ROOT, 'scripts/set-b2b-password.js')), role: 'nose_b2b', name: 'NOSE_B2B_DB_URL' }
};
const NEWPW = 'a1b2c3d4'.repeat(8);
async function runSetter(which, argv, { env = { NOSE_DB_ADMIN_URL: ADMIN }, scenario } = {}) {
  const { FakeClient, log } = makeClient(scenario);
  const out = []; const err = [];
  const code = await setters[which].mod.run({ env, argv, Client: FakeClient, log: s => out.push(String(s)), error: s => err.push(String(s)),
    sleep: async () => {}, password: NEWPW });
  return { code, log, out: out.join('\n'), err: err.join('\n'), all: `${out.join('\n')}\n${err.join('\n')}` };
}

(async () => {
  for (const which of ['writer', 'b2b']) {
    const { role, name } = setters[which];
    const dry = await runSetter(which, []);
    check(`set-${which}-password: a bare run is a dry run - exit 0, no client made, no statement sent, nothing printed that is a password`,
      [dry.code, dry.log.instances.length, dry.log.queries.length, /dry run/.test(dry.out), /nothing was changed/.test(dry.out), dry.all.includes(NEWPW), leaks(dry.all)],
      [0, 0, 0, true, true, false, CLEAN]);
    check(`...and it says --apply is how, and that the old ${name} stops working at once`,
      [/--apply/.test(dry.out), /stops working AT ONCE/.test(dry.out)], [true, true]);

    const go = await runSetter(which, ['--apply']);
    const alter = go.log.queries.filter(q => /alter role/i.test(q.sql));
    check(`set-${which}-password --apply: one ALTER ROLE ${role}, sent as the admin, a SCRAM verifier and never the password`,
      [go.code, alter.length, alter[0] && alter[0].as, alter[0] && alter[0].sql.startsWith(`alter role ${role} password 'SCRAM-SHA-256$4096:`), alter[0] && alter[0].sql.includes(NEWPW)],
      [0, 1, 'postgres', true, false]);
    check('...then proves the new login the way production connects: the role, the transaction pooler, TLS configured',
      [go.log.instances.map(i => `${i.user}:${i.port}:${i.ssl}`)], [[`postgres.${REF}:5432:true`, `${role}.${REF}:6543:true`]]);
    check(`...and prints the new ${name} once, with where to keep it - not "add it as a Codespaces secret"`,
      [go.out.split(NEWPW).length - 1, go.out.includes(`${name} - shown once`), /Netlify/.test(go.out), /Do NOT add it as a Codespaces secret/.test(go.out), go.out.includes(FAKEPW)],
      [1, true, true, true, false]);

    const odd = await runSetter(which, ['--yes']);
    check(`set-${which}-password: an unknown argument is refused with usage and exit 2, nothing made`, [odd.code, /usage: node scripts\/set-/.test(odd.err), odd.log.instances.length], [2, true, 0]);
    const none = await runSetter(which, ['--apply'], { env: {} });
    check(`set-${which}-password --apply with no admin address: the sentence, exit 1, nothing made`,
      [none.code, none.err.includes('read -rs NOSE_DB_ADMIN_URL && export NOSE_DB_ADMIN_URL'), none.log.instances.length], [1, true, 0]);
    const wrong = await runSetter(which, ['--apply'], { env: { NOSE_DB_ADMIN_URL: fakeUrl('some secret user', '5432') } });
    check(`set-${which}-password: a mis-pasted address is refused without echoing it - not the password, not an odd user name`,
      [wrong.code, wrong.log.instances.length, leaks(wrong.all), wrong.all.includes('some secret user'), /\(not shown\)/.test(wrong.err)], [1, 0, CLEAN, false, true]);
    const port = await runSetter(which, ['--apply'], { env: { NOSE_DB_ADMIN_URL: fakeUrl(`postgres.${REF}`, '6543') } });
    check(`set-${which}-password: the transaction pooler is refused for the admin (the session one is needed)`,
      [port.code, /port is 6543/.test(port.err), port.log.instances.length], [1, true, 0]);

    /* The worst a driver message could carry, on each leg: scrubbed. */
    const worst = `password authentication failed for user "postgres.${REF}" at ${HOST}:5432 (${['postgresql', ''].join(':')}//postgres.${REF}:${FAKEPW}@${HOST}:5432/postgres) 10.1.2.3`;
    const down = await runSetter(which, ['--apply'], { scenario: { adminConnect: () => new Error(worst) } });
    check(`set-${which}-password: the admin connection fails with a message holding the address: exit 1, no password, no host, no address on screen`,
      [down.code, down.log.queries.length, leaks(down.all), /could not set the password as admin/.test(down.err)], [1, 0, CLEAN, true]);
    const proof = await runSetter(which, ['--apply'], { scenario: { proofConnect: () => new Error(worst.replace(FAKEPW, NEWPW)) } });
    check(`set-${which}-password: the proof login fails: exit 1, the new password is neither printed nor in the error, and it says to run --apply again`,
      [proof.code, proof.all.includes(NEWPW), leaks(proof.all), /run this again with --apply/.test(proof.err), proof.log.instances.filter(i => !i.user.startsWith('postgres')).length],
      [1, false, CLEAN, true, 4]);
    const other = await runSetter(which, ['--apply'], { scenario: { proofUser: 'someone_else' } });
    check(`set-${which}-password: a login that comes up as another role is not accepted`, [other.code, other.out.includes(NEWPW)], [1, false]);
  }

  /* ---- 4. an error on the way never carries the address -------------------------- */
  const hook = path.join(tmp, 'refuse-connect.js');
  fs.writeFileSync(hook, `
const { Client } = require(${JSON.stringify(path.join(ROOT, 'node_modules/pg'))});
Client.prototype.connect = async function () { throw new Error(process.env.HYGIENE_MESSAGE); };
`);
  const message = `connect failed for ${'postgresql:'}//nose_writer.${REF}:${FAKEPW}@${HOST}:6543/postgres - ${HOST}:6543 10.1.2.3`;
  const writerUrl = fakeUrl(`nose_writer.${REF}`, '6543');
  const p1 = child(['scripts/probe-db.js'], { NOSE_DB_URL: writerUrl, HYGIENE_MESSAGE: message }, ['--require', hook]);
  check('probe-db.js: the writer cannot connect, the driver message holds the address: FAIL lines, exit 1, no password, host or address printed',
    [p1.code, /^FAIL/m.test(p1.out), leaks(p1.out)], [1, true, CLEAN]);
  const p2 = child(['scripts/probe-db.js'], { NOSE_DB_URL: `${'postgresql:'}//nose_writer.${REF}:${FAKEPW}@${HOST}:notaport/postgres` });
  let inspected = '';
  try { new URL(`${'postgresql:'}//nose_writer.${REF}:${FAKEPW}@${HOST}:notaport/postgres`); } catch (e) { inspected = util.inspect(e); }
  check('positive control: node\'s own URL error DOES carry the whole address in .input (util.inspect shows it) - the hazard is real',
    inspected.includes(FAKEPW), true);
  check('probe-db.js: a malformed address throws that error - the probe prints "Invalid URL" only: exit 1, nothing of the address',
    [p2.code, /probe threw: Invalid URL/.test(p2.out), leaks(p2.out), p2.out.includes('notaport')], [1, true, CLEAN, false]);

  /* ---- 5. the other database scripts: a driver message that holds the address never reaches the screen ---- */
  const writerEnv = { NOSE_DB_URL: writerUrl, HYGIENE_MESSAGE: message };
  for (const [script, args] of [['lab-stats', []], ['duplicates', []], ['review-queue', []], ['reparse', ['--dry-run']], ['drift', ['some-strain']]]) {
    const r = child([`scripts/${script}.js`, ...args], writerEnv, ['--require', hook]);
    check(`${script}.js: the driver message holds the address - the script fails in its own words (exit 1), nothing of the password, host or address printed`,
      [r.code, /failed|stopped/.test(r.out), leaks(r.out)], [1, true, CLEAN]);
  }
  /* A script that prints an error's own message, raw, can print what a driver or Netlify put in it. The shared scrub() (netlify/functions/lib/db.js)
     is the way; the few that print a message of their own making (a usage error, a refusal, a local file) are listed by name. */
  const OWN_WORDS = /UsageError|Refusal|USAGE|REFUSED|Usage|scrub/;
  const RAW = /e && e\.message|\$\{e\.message\}|`\$\{e\.code\} \$\{e\.message\}`/;
  const ALLOWED = new Set(['embed-supabase-ca.js', 'stamp-chrome.js']);   // a local certificate file; a local page check: no credential in reach
  const rawLines = [];
  for (const name of fs.readdirSync(path.join(ROOT, 'scripts')).filter(n => n.endsWith('.js') && !ALLOWED.has(n))) {
    fs.readFileSync(path.join(ROOT, 'scripts', name), 'utf8').split('\n').forEach((line, i) => {
      if (RAW.test(line) && !OWN_WORDS.test(line) && /console\.|err\(|error\(|fail\(|log\(|problems\.push|return \[|ok\(|check\(|failed:/.test(line)) rawLines.push(`${name}:${i + 1}`);
    });
  }
  check('no script prints a raw error message outside scrub(): the catch-all lines of the database and Netlify scripts all go through it', rawLines, []);

  fs.rmSync(tmp, { recursive: true, force: true });
  finished = true;
  if (failures) { console.log(`credential-hygiene: ${failures} FAILED`); process.exitCode = 1; }
  else console.log('credential-hygiene clean');
})().catch(e => { console.error('credential-hygiene threw:', e && e.stack); process.exit(1); });
