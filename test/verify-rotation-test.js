#!/usr/bin/env node
'use strict';
/* NOSE - scripts/verify-rotation.js and .sh, offline: a stand-in for pg and a
 * fake HTTP server on 127.0.0.1 that plays Netlify's API and the site. Every
 * value is made up and none leaves this machine.
 *
 *   node test/verify-rotation-test.js   -> "verify-rotation clean", or FAIL lines and exit 1
 *
 * The negative controls are in here, not beside it: an old value that still
 * works must print FAIL; a dead network must never read as a pass; a value of
 * the wrong role must not pass; a token must not be sent anywhere but Netlify
 * (or this machine); and no run prints a value, an address or a host. */

const http = require('http');
const os = require('os');
const path = require('path');
const fs = require('fs');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const { verify, classify, apiBaseOk } = require(path.join(ROOT, 'scripts/verify-rotation.js'));

let finished = false;
process.on('exit', code => {
  if (!finished && code === 0) { process.stderr.write('verify-rotation: stopped early - NOT clean\n'); process.exitCode = 1; }
});
let failures = 0;
function check(label, actual, expected) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (!ok) failures++;
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${label}${ok ? '' : `\n        got  ${JSON.stringify(actual)}\n        want ${JSON.stringify(expected)}`}`);
}

/* ---- made-up values, built so that no password-bearing URL is written here ---- */
const REF = 'abcdefghijklmnopqrst';
const HOST = 'aws-0-us-east-1.pooler.supabase.com';
const PW = { oldAdmin: 'OldAdm1n' + 'x'.repeat(24), newAdmin: 'NewAdm1n' + 'y'.repeat(24), writer: 'Wr1ter' + 'w'.repeat(26), b2b: 'B2bB2b' + 'b'.repeat(26) };
const TOKEN = { old: 'oldtoken' + 'o'.repeat(32), kept: 'keptok' + 'k'.repeat(32) };
function url(user, pw, port) {
  const u = new URL(`postgresql://${HOST}`);
  u.username = user; u.password = pw; u.port = port; u.pathname = '/postgres';
  return u.toString();
}
const ADMIN_OLD = url(`postgres.${REF}`, PW.oldAdmin, '5432');
const ADMIN_NEW = url(`postgres.${REF}`, PW.newAdmin, '5432');
const WRITER = url(`nose_writer.${REF}`, PW.writer, '6543');
const B2B = url(`nose_b2b.${REF}`, PW.b2b, '6543');
const SECRET_BITS = [...Object.values(PW), ...Object.values(TOKEN), HOST, REF];
const leaks = text => SECRET_BITS.filter(b => text.includes(b));

/* ---- a stand-in for pg: a password is live or it is refused ---------------- */
function makeClient({ live, network = null, roleOf = null }) {
  const seen = [];
  class FakeClient {
    constructor(config) { this.u = new URL(config.connectionString); seen.push(decodeURIComponent(this.u.username)); }
    on() {}
    async connect() {
      if (network) { const e = new Error(network.message); e.code = network.code; throw e; }
      if (!live.has(decodeURIComponent(this.u.password))) {
        const e = new Error(`password authentication failed for user "${decodeURIComponent(this.u.username)}" at ${HOST} ${'postgresql:'}//${this.u.username}:${decodeURIComponent(this.u.password)}@${HOST}`);
        e.code = '28P01';
        throw e;
      }
    }
    async query() { return { rows: [{ u: roleOf ? roleOf(this) : decodeURIComponent(this.u.username) }] }; }
    async end() {}
  }
  return { FakeClient, seen };
}

/* ---- a fake Netlify API and site on 127.0.0.1 ---------------------------------- */
function startServer(state) {
  const requests = [];
  const server = http.createServer((req, res) => {
    requests.push(`${req.method} ${req.url}`);
    if (req.url === '/api/v1/user') {
      const t = String(req.headers.authorization || '').replace(/^Bearer /, '');
      if (state.apiStatus) { res.statusCode = state.apiStatus; return res.end('x'); }
      res.statusCode = state.validTokens.has(t) ? 200 : 401;
      return res.end(res.statusCode === 200 ? '{"id":"x"}' : '{"code":401}');
    }
    if (req.url === '/.netlify/functions/b2b-status') {
      res.statusCode = state.siteStatus; return res.end(`{"stale":${state.siteStatus !== 200}}`);
    }
    res.statusCode = 404; res.end('no');
  });
  return new Promise(r => server.listen(0, '127.0.0.1', () => r({ server, requests, base: `http://127.0.0.1:${server.address().port}` })));
}

async function run(mode, { env, live, state, network, roleOf, apiBase, explain = false, closedServer = false }) {
  const srv = await startServer(state || { validTokens: new Set(), siteStatus: 200 });
  const { FakeClient, seen } = makeClient({ live: live || new Set(), network, roleOf });
  const base = apiBase || srv.base;
  const lines = [];
  let r;
  try {
    if (closedServer) await new Promise(res => srv.server.close(res));
    r = await verify({ mode, env, Client: FakeClient, log: l => lines.push(l), apiBase: base, site: srv.base, explain, timeoutMs: 1500 });
  } finally { if (!closedServer) await new Promise(res => srv.server.close(res)); }
  const out = lines.join('\n');
  return { ...r, out, seen, requests: srv.requests, verdicts: Object.fromEntries(r.results.map(x => [x.id, x.verdict])) };
}
const ENV_ALL = { NOSE_DB_ADMIN_URL: ADMIN_OLD, NETLIFY_AUTH_TOKEN: TOKEN.old, NOSE_DB_URL: WRITER, NOSE_B2B_DB_URL: B2B };

(async () => {
  /* --- classification ------------------------------------------------------------- */
  const kinds = [
    [{ code: '28P01', message: 'password authentication failed for user "x"' }, 'refused'],
    [{ message: 'password authentication failed for user "x"' }, 'refused'],
    [{ message: 'Tenant or user not found' }, 'unknown-user'],
    [{ message: 'self-signed certificate in certificate chain' }, 'tls'],
    [{ code: 'ENOTFOUND', message: 'getaddrinfo ENOTFOUND h' }, 'dns'],
    [{ message: 'timeout expired' }, 'timeout'],
    [{ code: 'ECONNREFUSED', message: 'connect ECONNREFUSED 127.0.0.1:1' }, 'network'],
    [{ message: 'something else entirely' }, 'other']
  ];
  check('only a password refusal is "refused"; everything else is a category that proves nothing',
    kinds.map(([e]) => classify(Object.assign(new Error(e.message), { code: e.code }))), kinds.map(k => k[1]));
  check('the token goes only to api.netlify.com or this machine',
    ['https://api.netlify.com', 'https://api.netlify.com/', 'http://127.0.0.1:8080', 'http://localhost:9', 'https://api.netlify.com.evil.example', 'http://api.netlify.com', 'https://evil.example', 'not a url'].map(apiBaseOk),
    [true, true, true, true, false, false, false, false]);

  /* --- before: the positive control ------------------------------------------------- */
  const live0 = new Set([PW.oldAdmin, PW.writer, PW.b2b]);
  const before = await run('before', { env: ENV_ALL, live: live0, state: { validTokens: new Set([TOKEN.old]), siteStatus: 200 } });
  check('before the change: the old admin address, the old token, the site\'s two addresses and the status all work - every check PASS, exit 0',
    [before.verdicts, before.code], [{ 'old-admin': 'PASS', 'old-token': 'PASS', writer: 'PASS', b2b: 'PASS', site: 'PASS' }, 0]);
  check('...and prints no value, address or host', leaks(before.out), []);

  /* --- after, done right -------------------------------------------------------------- */
  const live1 = new Set([PW.writer, PW.b2b, PW.newAdmin]);
  const after = await run('after', { env: { ...ENV_ALL, VERIFY_NEW_ADMIN_URL: ADMIN_NEW }, live: live1, state: { validTokens: new Set([TOKEN.kept]), siteStatus: 200 } });
  check('after the change: the old admin address is refused, the old token gets 401, the two site addresses and the new admin address work - PASS, exit 0',
    [after.verdicts, after.code], [{ 'old-admin': 'PASS', 'old-token': 'PASS', writer: 'PASS', b2b: 'PASS', 'new-admin': 'PASS', site: 'PASS' }, 0]);
  check('...the status code is shown (401), no value, address or host is', [/HTTP 401/.test(after.out), leaks(after.out)], [true, []]);

  /* --- negative controls ----------------------------------------------------------------- */
  const stillAdmin = await run('after', { env: ENV_ALL, live: new Set([PW.oldAdmin, PW.writer, PW.b2b]), state: { validTokens: new Set(), siteStatus: 200 } });
  check('NEGATIVE CONTROL: the old admin address still works after the "rotation" - FAIL, exit 1',
    [stillAdmin.verdicts['old-admin'], stillAdmin.code, /STILL WORKS/.test(stillAdmin.out)], ['FAIL', 1, true]);
  const stillToken = await run('after', { env: ENV_ALL, live: live1, state: { validTokens: new Set([TOKEN.old]), siteStatus: 200 } });
  check('NEGATIVE CONTROL: the old Netlify token still works after the "deletion" - FAIL, exit 1, HTTP 200 shown',
    [stillToken.verdicts['old-token'], stillToken.code, /HTTP 200/.test(stillToken.out)], ['FAIL', 1, true]);
  const brokeWriter = await run('after', { env: ENV_ALL, live: new Set([PW.b2b]), state: { validTokens: new Set(), siteStatus: 200 } });
  check('NEGATIVE CONTROL: the rotation broke the site\'s own address (refused) - FAIL, exit 1',
    [brokeWriter.verdicts.writer, brokeWriter.code], ['FAIL', 1]);
  const wrongRole = await run('after', { env: ENV_ALL, live: live1, state: { validTokens: new Set(), siteStatus: 200 },
    roleOf: c => (decodeURIComponent(c.u.username).startsWith('nose_writer') ? 'postgres' : decodeURIComponent(c.u.username)) });
  check('NEGATIVE CONTROL: NOSE_DB_URL connecting as the wrong role does not pass', wrongRole.verdicts.writer, 'FAIL');

  /* --- a dead network is never a pass --------------------------------------------------------- */
  const dead = await run('after', { env: ENV_ALL, live: live1, network: { message: 'connect ETIMEDOUT 10.1.2.3:5432', code: 'ETIMEDOUT' },
    state: { validTokens: new Set(), siteStatus: 200 }, closedServer: true });
  check('NEGATIVE CONTROL: no network at all (database times out, the API does not answer) - nothing PASSes, exit 3',
    [dead.results.filter(x => x.verdict === 'PASS').length, dead.verdicts['old-admin'], dead.verdicts['old-token'], dead.code], [0, 'NOT PROVEN', 'NOT PROVEN', 3]);
  check('...and says "timeout" or "no response", not a message', [/timeout/.test(dead.out), /no response/.test(dead.out), leaks(dead.out)], [true, true, []]);
  const other = await run('after', { env: ENV_ALL, live: live1, state: { validTokens: new Set(), siteStatus: 503, apiStatus: 403 } });
  check('an API answer that is not 401 (403), and a stale site (503), prove nothing: NOT PROVEN, exit 3, the codes shown',
    [other.verdicts['old-token'], other.verdicts.site, other.code, /HTTP 403/.test(other.out), /HTTP 503/.test(other.out)], ['NOT PROVEN', 'NOT PROVEN', 3, true, true]);
  const tenant = await run('after', { env: ENV_ALL, live: live1, network: { message: 'Tenant or user not found', code: undefined }, state: { validTokens: new Set(), siteStatus: 200 } });
  check('"Tenant or user not found" is a wrong user or host, not a changed password: NOT PROVEN, never PASS', [tenant.verdicts['old-admin'], tenant.verdicts.writer], ['NOT PROVEN', 'NOT PROVEN']);

  /* --- the positive control itself is checked --------------------------------------------------- */
  const deadBefore = await run('before', { env: ENV_ALL, live: new Set([PW.writer, PW.b2b]), state: { validTokens: new Set(), siteStatus: 200 } });
  check('before: an admin address that is ALREADY refused is FAIL (the check could not have shown the change); a token that already gets 401 is NOT PROVEN',
    [deadBefore.verdicts['old-admin'], deadBefore.verdicts['old-token']], ['FAIL', 'NOT PROVEN']);

  /* --- skipped is not passed ---------------------------------------------------------------------- */
  const none = await run('after', { env: {}, live: live1, state: { validTokens: new Set(), siteStatus: 200 } });
  check('nothing given: every database and token check is SKIPPED, the site alone PASSes, the summary is NOT PROVEN, exit 3',
    [none.verdicts, none.code, /NOT PROVEN/.test(none.out.split('\n').pop())], [{ 'old-admin': 'SKIPPED', 'old-token': 'SKIPPED', writer: 'SKIPPED', b2b: 'SKIPPED', 'new-admin': 'SKIPPED', site: 'PASS' }, 3, true]);

  /* --- the token goes nowhere else ----------------------------------------------------------------- */
  const evil = await run('after', { env: { NETLIFY_AUTH_TOKEN: TOKEN.old }, live: live1, state: { validTokens: new Set(), siteStatus: 200 }, apiBase: 'https://api.netlify.com.evil.example' });
  check('NEGATIVE CONTROL: an API base that is not Netlify\'s is refused before any request - FAIL, and the fake server saw no /api/v1/user call',
    [evil.verdicts['old-token'], evil.requests.filter(r => r.includes('/api/v1/user')).length], ['FAIL', 0]);

  /* --- --explain adds a scrubbed reason, still no value ------------------------------------------------- */
  const ex = await run('after', { env: ENV_ALL, live: live1, network: { message: `connect failed ${'postgresql:'}//u:${PW.oldAdmin}@${HOST}:5432/postgres ${HOST} 10.1.2.3`, code: 'ECONNRESET' }, state: { validTokens: new Set(), siteStatus: 200 }, explain: true });
  check('--explain: a reason is shown, after scrub() - still no password, host or address', [/network:/.test(ex.out), leaks(ex.out), /10\.1\.2\.3/.test(ex.out)], [true, [], false]);

  /* --- the .sh: usage, and nothing happens without a value ---------------------------------------------- */
  const baseEnv = {};
  for (const k of ['PATH', 'Path', 'SystemRoot', 'TEMP', 'TMP', 'HOME', 'USERPROFILE']) if (process.env[k]) baseEnv[k] = process.env[k];
  const posix = p => p.split(path.sep).join('/');
  const sh = (args, env = {}, input = '') => spawnSync('bash', [posix(path.join(ROOT, 'scripts/verify-rotation.sh')), ...args],
    { cwd: ROOT, env: { ...baseEnv, ...env }, encoding: 'utf8', timeout: 60000, input });
  const usage = sh([]);
  check('verify-rotation.sh with no mode prints usage, exit 2', [usage.status, /usage: bash scripts\/verify-rotation\.sh before\|after/.test(usage.stderr)], [2, true]);
  const bogus = sh(['sideways']);
  check('...and with an unknown mode too', bogus.status, 2);
  const preload = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'nose-verify-')), 'no-network.js');
  fs.writeFileSync(preload, `
const net = require('net'); const dns = require('dns');
const stop = what => { process.stderr.write('NET-ATTEMPT ' + what + '\\n'); process.exit(97); };
net.Socket.prototype.connect = function () { stop('connect'); };
dns.lookup = function () { stop('lookup'); };
`);
  const quiet = sh(['after'], { NODE_OPTIONS: `--require ${posix(preload)}` });
  const quietOut = `${quiet.stdout}${quiet.stderr}`;
  check('verify-rotation.sh after, with nothing set and no terminal: it asks nothing, skips the value checks, and the only network try is the public status (stopped here by the stand-in)',
    [/SKIPPED/.test(quietOut), /NET-ATTEMPT/.test(quietOut) || /NOT PROVEN/.test(quietOut), leaks(quietOut)], [true, true, []]);
  fs.rmSync(path.dirname(preload), { recursive: true, force: true });

  finished = true;
  if (failures) { console.log(`verify-rotation: ${failures} FAILED`); process.exitCode = 1; }
  else console.log('verify-rotation clean');
})().catch(e => { console.error('verify-rotation threw:', e && e.stack); process.exit(1); });
