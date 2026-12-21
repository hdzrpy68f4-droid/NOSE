#!/usr/bin/env node
'use strict';
/* Runs the site's real account functions against a STAGING Supabase project:
 * the code in a source tree you name, talking to real sign-in service answers,
 * with the site's storage (Netlify Blobs) stood in for in memory. It shows what
 * the site's own code does with what the real service says: the right code, a
 * wrong one, a reused one, an expired one, the per-address count, the account
 * answers, and the old link paths.
 *
 *   node scripts/staging-auth-harness.js --tree <dir> [flags]
 *
 *   --tree DIR           a checkout holding netlify/functions/auth-*.js and
 *                        netlify/lib/auth.js (the branch under test)
 *   --digits N           the emailed code length set on the project (6 to 10)
 *   --source email|admin email: the owner types codes from the mailbox;
 *                        admin: codes are minted with the staging secret key
 *   --only a,b           scenarios: signin-neutral, signup-confirm,
 *                        recovery-code, wrong-length, expired, count, old-link
 *   --expiry-seconds N   the project's code expiry, for the 'expired' scenario
 *   --session-path refused|accepted
 *                        what the tree should do with a service session
 *                        handed to the reset function (default refused)
 *   --label NAME  --keep-users
 *
 * Runs against a staging project only: it asks for the word staging and the
 * project host, refuses the production projects, and sends requests to that
 * one host and nowhere else (anything else is blocked). The address and keys
 * come from the environment or hidden prompts, as for supabase-check.js, and
 * are placed in this process's environment only (SUPABASE_URL,
 * SUPABASE_PUBLISHABLE_KEY, SUPABASE_SERVICE_KEY), never on disk.
 *
 * What it prints: a status number, a word or a count per line, then PASS or
 * FAIL against the stated expectation. Never a key, address, code or token.
 * Exit: 0 clean, 1 a FAIL, 2 refused or bad usage, 3 inconclusive.
 */
const fs = require('fs');
const path = require('path');
const Module = require('module');
const { pathToFileURL } = require('url');
const sc = require('./supabase-check.js');
const { makeBlobs, quietly } = require('../test/lib/functions-harness.js');

const { isObj, cnt, st, word } = sc;
const SCENARIOS = {
  'signin-neutral': { emails: 1 }, 'signup-confirm': { emails: 1 }, 'recovery-code': { emails: 1 }, 'wrong-length': { emails: 0 },
  expired: { emails: 1 }, count: { emails: 1 }, 'old-link': { emails: 2 },
};
const FUNCTIONS = { signup: 'auth-signup', confirm: 'auth-confirm', login: 'auth-login', reset: 'auth-reset', resetFinish: 'auth-reset-finish', logout: 'auth-logout' };
/* the words the site's functions put in a reply */
const REPLY_WORDS = new Set(['submitted', 'signed-in', 'confirmed', 'password-set', 'signed-out', 'code-refused', 'link-expired', 'invalid-credentials',
  'email-not-confirmed', 'bad-password', 'password-needed', 'password-not-saved', 'rate-limited', 'unavailable', 'cross-site', 'bad-email', 'age-not-attested', 'rejected', 'bad-request']);
const replyWord = body => (isObj(body) ? (REPLY_WORDS.has(body.status) ? body.status : REPLY_WORDS.has(body.error) ? body.error : body.status || body.error ? 'other' : '-') : '-');

function splitArgs(argv) {
  const own = { tree: null, sessionPath: 'refused' };
  const rest = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--tree') { own.tree = argv[++i]; continue; }
    if (argv[i] === '--session-path') { own.sessionPath = argv[++i]; continue; }
    rest.push(argv[i]);
  }
  return { own, rest };
}

/* ESM syntax in a CommonJS package: one hook loads every .js file under the
   tree's netlify/ folder as a module (except netlify/functions/lib, which is
   CommonJS) and answers @netlify/blobs with the in-memory stand-in. */
let hookedTree = null;
function registerHook(tree) {
  if (hookedTree) return hookedTree === tree;
  hookedTree = tree;
  const base = pathToFileURL(path.join(tree, 'netlify')).href + '/';
  const cjs = pathToFileURL(path.join(tree, 'netlify/functions/lib')).href + '/';
  const standIn = 'data:text/javascript,' + encodeURIComponent('export function getStore(o) { return globalThis.__noseHarnessBlobs.getStore(o); }');
  Module.register('data:text/javascript,' + encodeURIComponent(`
    export async function resolve(specifier, context, next) {
      if (specifier === '@netlify/blobs') return { url: ${JSON.stringify(standIn)}, shortCircuit: true };
      return next(specifier, context);
    }
    export async function load(url, context, next) {
      if (url.startsWith(${JSON.stringify(base)}) && !url.startsWith(${JSON.stringify(cjs)}) && url.endsWith('.js')) {
        const r = await next(url, { ...context, format: 'module' });
        return { ...r, format: 'module', shortCircuit: true };
      }
      return next(url, context);
    }`));
  return true;
}

/* fetch that reaches the staging host and nothing else, and counts what the
   site's code sends the service */
function guardedFetch(realFetch, base) {
  const log = [];
  const f = async (url, init) => {
    const u = String(url);
    if (!u.startsWith(base + '/')) throw new Error('blocked: a request left for another host');
    const p = new URL(u).pathname.replace(/^\/auth\/v1/, '');
    const cat = p.startsWith('/verify') ? 'verify' : p.startsWith('/token') ? 'token' : p.startsWith('/signup') ? 'signup' : p.startsWith('/recover') ? 'recover'
      : p.startsWith('/user') ? 'user' : p.startsWith('/logout') ? 'logout' : p.startsWith('/admin') ? 'admin' : 'other';
    const res = await realFetch(url, init);
    log.push({ cat, status: res.status });
    return res;
  };
  f.log = log;
  f.since = mark => log.slice(mark).reduce((a, c) => { a[c.cat] = (a[c.cat] || 0) + 1; return a; }, {});
  return f;
}

async function main(argv, env = process.env, io = sc.defaultIo(), opts = {}) {
  const { own, rest } = splitArgs(argv);
  const parsed = sc.parseArgs(['lifecycle', ...rest]);
  if (parsed.error || !own.tree || !['refused', 'accepted'].includes(own.sessionPath)) {
    io.err('usage: node scripts/staging-auth-harness.js --tree <dir> [--digits N] [--source email|admin] [--only scenario,...] [--expiry-seconds N] [--session-path refused|accepted] [--label NAME] [--keep-users]');
    io.err(`scenarios: ${Object.keys(SCENARIOS).join(', ')}`);
    return 2;
  }
  const tree = path.resolve(own.tree);
  const missing = Object.values(FUNCTIONS).concat(['../lib/auth.js']).filter(f => !fs.existsSync(path.join(tree, 'netlify/functions', f.endsWith('.js') ? f : `${f}.js`)));
  if (missing.length) { io.err('REFUSED: the tree does not hold the account functions (netlify/functions/auth-*.js, netlify/lib/auth.js)'); return 2; }
  const flags = parsed.flags;
  const only = flags.only.length ? flags.only : Object.keys(SCENARIOS);
  if (only.some(s => !SCENARIOS[s])) { io.err(`REFUSED: no such scenario (scenarios: ${Object.keys(SCENARIOS).join(', ')})`); return 2; }

  const ctx = sc.newCtx({ mode: 'lifecycle', flags, env, io });
  if (!(await sc.bootCtx(ctx, opts, { staging: true }))) return 2;
  const emails = flags.source === 'admin' ? 0 : only.reduce((n, s) => n + SCENARIOS[s].emails, 0);
  io.out(`staging-auth-harness  label=${flags.label}  host starts ${ctx.hostPrefix}`);
  io.out(`scenarios: ${only.join(', ')}`);
  io.out(`emails this run: ${cnt(emails)} (the built-in sender allows 2 an hour and only to your team's addresses)${flags.source === 'admin' ? ' - codes are minted with the secret key: the emailed path is NOT tested' : ''}`);
  ctx.baseEmail = await ctx.input('test mailbox address', { env: 'SBCHECK_EMAIL', label: 'Your own mailbox address, for the test accounts (hidden): ', hidden: true, clean: sc.cleanEmail });
  if (!ctx.baseEmail) return 2;
  const sk = await ctx.input('staging secret key', { env: 'SBCHECK_SERVICE_KEY', label: 'The STAGING project secret key (hidden): ', hidden: true, clean: v => (typeof v === 'string' && /^[A-Za-z0-9._-]{20,3000}$/.test(v.trim()) ? v.trim() : null) });
  if (!sk) return 2;
  if (sc.keyKind(sk) !== 'secret') { io.err('REFUSED: that is not a secret key (nothing was sent)'); return 2; }
  ctx.serviceKey = sk;
  if (!registerHook(tree)) { io.err('REFUSED: a different tree was already loaded in this process'); return 2; }

  ctx.rep = sc.makeReport(io, flags.label, ctx.hostPrefix);
  const rep = ctx.rep;
  io.out('the storage stand-in (sessions, counts) starts empty for every scenario, except inside a scenario that proves the count');
  ctx.run = require('crypto').randomBytes(3).toString('hex');
  ctx.aliasN = 0; ctx.emails = 0; ctx.userIds = [];

  /* the process environment the functions read, for this process only */
  const savedEnv = {}, setEnv = { SUPABASE_URL: ctx.base, SUPABASE_PUBLISHABLE_KEY: ctx.key, SUPABASE_SERVICE_KEY: ctx.serviceKey };
  for (const k of [...Object.keys(setEnv), 'NOSE_THROTTLE_SECRET', 'NETLIFY_SITE_ID', 'NETLIFY_AUTH_TOKEN', 'NETLIFY_BLOBS_CONTEXT']) savedEnv[k] = process.env[k];
  Object.assign(process.env, setEnv);
  for (const k of ['NOSE_THROTTLE_SECRET', 'NETLIFY_SITE_ID', 'NETLIFY_AUTH_TOKEN', 'NETLIFY_BLOBS_CONTEXT']) delete process.env[k];
  const savedFetch = globalThis.fetch;
  /* the site's functions get the counting, host-limited fetch; the harness's own
     setup calls (making users, minting codes) use the original, uncounted */
  const gf = guardedFetch((...a) => savedFetch(...a), ctx.base);
  globalThis.fetch = gf;
  ctx.io = { ...io, fetch: (...a) => savedFetch(...a) };
  let handlers;
  try {
    const loaded = {};
    for (const [k, file] of Object.entries(FUNCTIONS)) loaded[k] = (await import(pathToFileURL(path.join(tree, 'netlify/functions', `${file}.js`)).href)).default;
    handlers = loaded;
  } catch (e) {
    globalThis.fetch = savedFetch;
    io.err(`STOPPED: the tree's functions did not load (${sc.netWord(e)})`);
    return 3;
  }

  const S = { ctx, rep, io, gf, flags, own, blocked: false };
  S.fresh = () => { globalThis.__noseHarnessBlobs = makeBlobs(); };
  /* a request as a page on the site sends it */
  S.hit = async (name, body, { cookie } = {}) => {
    const headers = { 'content-type': 'application/json', 'sec-fetch-site': 'same-origin' };
    if (cookie) headers.cookie = cookie;
    const mark = gf.log.length;
    const { value } = await quietly(() => handlers[name](new Request(`https://nose-app.com/api/${FUNCTIONS[name]}`, { method: 'POST', headers, body: JSON.stringify(body) })));
    const text = await value.text();
    let parsedBody = null;
    try { parsedBody = JSON.parse(text); } catch { /* not JSON */ }
    return { status: value.status, body: parsedBody, cookie: Boolean(value.headers.get('set-cookie') && /nose_session=[^;]/.test(value.headers.get('set-cookie'))), calls: gf.since(mark) };
  };
  try {
    for (const s of only) { S.fresh(); S.blocked = false; await SCEN[s](S); }
  } finally {
    if (!flags.keepUsers) {
      let gone = 0;
      for (const id of ctx.userIds) { const r = await sc.call(ctx, 'DELETE', `/auth/v1/admin/users/${encodeURIComponent(id)}`, { headers: sc.adminHeaders(ctx) }); if (sc.accepted(r)) gone++; }
      rep.note(`test users created: ${cnt(ctx.userIds.length)}, deleted: ${cnt(gone)}`);
    } else rep.note(`test users created: ${cnt(ctx.userIds.length)}, kept (--keep-users)`);
    rep.note(`emails sent this run: ${cnt(ctx.emails)}`);
    globalThis.fetch = savedFetch;
    for (const [k, v] of Object.entries(savedEnv)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  }
  if (ctx.refused) return 2;
  rep.table();
  io.out(`requests sent by the harness itself: ${cnt(ctx.requests)}; by the site's functions: ${cnt(gf.log.length)}`);
  return rep.exitCode();
}

/* ------------------------------------------------------------ expectations */

/* A reply against what the site's code should do. want: status or statusIn,
   word, cookie (true/false) and verify (the number of /verify calls the code
   sent the service: 0 means it refused before asking). */
function row(S, check, res, want) {
  const wants = [], gots = [], bad = [];
  const gotWord = replyWord(res.body);
  if (want.status !== undefined) { wants.push(String(want.status)); gots.push(String(res.status)); if (res.status !== want.status) bad.push(`status ${st(res.status)}`); }
  if (want.statusIn) { wants.push(want.statusIn.join('/')); gots.push(String(res.status)); if (!want.statusIn.includes(res.status)) bad.push(`status ${st(res.status)}`); }
  if (want.word) { wants.push(want.word); gots.push(gotWord); if (gotWord !== want.word) bad.push(`reply ${word(gotWord)}`); }
  if (want.cookie !== undefined) { wants.push(want.cookie ? 'cookie' : 'no-cookie'); gots.push(res.cookie ? 'cookie' : 'no-cookie'); if (res.cookie !== want.cookie) bad.push(res.cookie ? 'a session cookie was set' : 'no session cookie'); }
  if (want.verify !== undefined) { const n = res.calls.verify || 0; wants.push(`verify=${want.verify}`); gots.push(`verify=${n}`); if (n !== want.verify) bad.push(want.verify === 0 ? 'the service was asked' : `the service was asked ${cnt(n)} times`); }
  const unavailable = res.status === 503 || gotWord === 'unavailable';
  const verdict = unavailable ? 'INCONCLUSIVE (the service did not answer)' : bad.length ? `FAIL (${bad.join(', ')})` : 'PASS';
  S.rep.add(check, res.status, `expect ${wants.join(' ')}; got ${gots.join(' ')}`, verdict);
  return verdict === 'PASS';
}
const note = (S, text) => S.rep.note(text);
const notTested = (S, check, why) => S.rep.add(check, null, 'not run', `NOT-TESTED (${why})`);

/* A code (and a hash) for a user, through the site's own request where the
   email path is used, or minted with the secret key. */
async function getCode(S, kind, email, { password, needHash = false, label, hit = true }) {
  const { ctx, rep, flags } = S;
  if (flags.source === 'admin') {
    const r = await sc.call(ctx, 'POST', '/auth/v1/admin/generate_link', { headers: sc.adminHeaders(ctx), json: { type: kind, email } });
    const code = isObj(r.body) && typeof r.body.email_otp === 'string' && /^\d{4,12}$/.test(r.body.email_otp) ? r.body.email_otp : null;
    const hash = isObj(r.body) && typeof r.body.hashed_token === 'string' && /^[A-Za-z0-9_-]{16,256}$/.test(r.body.hashed_token) ? r.body.hashed_token : '';
    if (!code) { rep.add(`mint a ${kind} code (secret key)`, r.status, r.neterr || sc.authCodeOf(r.body), 'INCONCLUSIVE (no code was minted)'); return null; }
    return { code, hash };
  }
  if (hit) {
    const res = kind === 'signup'
      ? await S.hit('signup', { email, password, ageAttested: true })
      : await S.hit('reset', { email });
    if (!row(S, `${kind === 'signup' ? 'sign-up' : 'reset request'} through the site's function (sends 1 email)`, res, { status: 200, word: 'submitted' })) return null;
    ctx.emails++;
  }
  const code = await ctx.input('code', { label: `Type the code from the newest email (${label}) (hidden): `, hidden: true, clean: v => (/^\d{4,12}$/.test(String(v).trim()) ? String(v).trim() : null) });
  if (!code) return null;
  const hash = await ctx.input('hash', { label: `Paste the link's token hash from the same email${needHash ? '' : ', or press Enter to skip'} (hidden): `, hidden: true, optional: !needHash, clean: v => (/^[A-Za-z0-9_-]{16,256}$/.test(String(v).trim()) ? String(v).trim() : null) });
  if (hash === null) return null;
  return { code, hash };
}
function digitsRow(S, got) {
  const n = S.flags.digits;
  S.rep.add(`emailed code has ${cnt(n)} digits (as stated)`, null, `${cnt(got.code.length)} digits`, got.code.length === n ? 'PASS' : `FAIL (the code has ${cnt(got.code.length)} digits, not ${cnt(n)})`);
}
async function newUser(S, opts) { return sc.ensureUser(S.ctx, sc.aliasEmail(S.ctx), opts); }
const login = (S, u, password) => S.hit('login', { email: u.email, password });
/* Does the tree let a code of the stated length reach the service? One try
   with a made-up code of that length: the service must be asked (verify=1). */
async function treeTakesDigits(S, email, password, fnName) {
  const r = await S.hit(fnName, { email, code: sc.randDigits(S.flags.digits), password });
  const ok = row(S, `the tree takes a code of ${cnt(S.flags.digits)} digits (it asks the service)`, r, { status: 400, word: 'code-refused', verify: 1 });
  if (!ok && (r.calls.verify || 0) === 0) { S.blocked = true; note(S, `the tree refuses a code of ${cnt(S.flags.digits)} digits before it reaches the service (its code pattern): the rows that need a real code did not run`); }
  return ok;
}

const SCEN = {
  async 'signin-neutral'(S) {
    const { rep, ctx } = S;
    rep.head('signin-neutral: do the answers tell whether an address has an account?');
    const a = await newUser(S);
    const b = await newUser(S, { confirm: false });
    if (!a || !b) return;
    const ghost = `nobody-${ctx.run}@example.invalid`;
    const wrong = sc.newPassword();
    const r1 = await login(S, a, wrong), r2 = await login(S, { email: ghost }, wrong), r3 = await login(S, b, b.password), r4 = await login(S, b, wrong);
    row(S, 'sign-in, account, wrong password', r1, { status: 400, cookie: false });
    row(S, 'sign-in, no such account', r2, { status: 400, cookie: false });
    const same = (x, y) => x.status === y.status && JSON.stringify(x.body) === JSON.stringify(y.body);
    rep.add('  same answer: wrong password vs no such account', r1.status, same(r1, r2) ? 'identical' : 'differs', same(r1, r2) ? 'PASS' : 'FAIL (the answer tells whether the address has an account)');
    rep.add('  same answer: unconfirmed account with its RIGHT password vs no such account', r3.status, same(r3, r2) ? 'identical' : `differs (${replyWord(r3.body)})`, same(r3, r2) ? 'PASS' : 'OBSERVED (a person who knows the password is told it is unconfirmed)');
    rep.add('  same answer: unconfirmed account, wrong password vs no such account', r4.status, same(r4, r2) ? 'identical' : 'differs', same(r4, r2) ? 'PASS' : 'FAIL (an unconfirmed account can be told from none)');
    row(S, 'control: sign-in, account, right password', await login(S, a, a.password), { status: 200, word: 'signed-in', cookie: true });
    const dup = await S.hit('signup', { email: a.email, password: sc.newPassword(), ageAttested: true });
    row(S, 'sign-up for an existing confirmed address', dup, { status: 200, word: 'submitted', cookie: false });
    if (S.flags.source === 'admin') return notTested(S, 'sign-up for a new address: the same reply', 'it sends an email; run with --source email');
    const fresh = await S.hit('signup', { email: sc.aliasEmail(ctx), password: sc.newPassword(), ageAttested: true });
    ctx.emails++;
    rep.add('  same reply: new address vs existing confirmed address', fresh.status, same(fresh, dup) ? 'identical' : 'differs', same(fresh, dup) ? 'PASS' : 'FAIL (the reply tells whether the address has an account)');
  },

  async 'signup-confirm'(S) {
    const { rep, ctx } = S;
    rep.head('signup-confirm: sign-up and confirmation by the typed code, through the site');
    if (S.flags.source === 'admin') return notTested(S, 'sign-up and confirmation', 'it needs the emailed code; run with --source email');
    const email = sc.aliasEmail(ctx), pw = sc.newPassword();
    const t = await getCode(S, 'signup', email, { password: pw, label: 'sign-up' });
    if (!t) return;
    digitsRow(S, t);
    row(S, 'sign-in before confirming: no session', await S.hit('login', { email, password: pw }), { statusIn: [400, 403], cookie: false });
    if (!(await treeTakesDigits(S, email, pw, 'confirm')) && S.blocked) return notTested(S, 'confirm with the right code', 'the tree refuses codes of this length');
    row(S, 'confirm with the right code and the password: signed in', await S.hit('confirm', { email, code: t.code, password: pw }), { status: 200, word: 'signed-in', cookie: true });
    row(S, 'the same code again (reuse)', await S.hit('confirm', { email, code: t.code, password: sc.newPassword() }), { status: 400, word: 'code-refused', cookie: false });
    row(S, 'sign-in with the first password', await login(S, { email }, pw), { status: 200, word: 'signed-in', cookie: true });
  },

  async 'recovery-code'(S) {
    const { rep } = S;
    rep.head('recovery-code: password reset by the typed code, through the site');
    const u = await newUser(S);
    if (!u) return;
    const t = await getCode(S, 'recovery', u.email, { label: 'password reset' });
    if (!t) return;
    digitsRow(S, t);
    const np = sc.newPassword();
    if (!(await treeTakesDigits(S, u.email, np, 'resetFinish')) && S.blocked) return notTested(S, 'reset with the right code', 'the tree refuses codes of this length');
    row(S, 'a short password with the right code uses no try', await S.hit('resetFinish', { email: u.email, code: t.code, password: 'short' }), { status: 400, word: 'bad-password', verify: 0 });
    row(S, 'the right code and a new password', await S.hit('resetFinish', { email: u.email, code: t.code, password: np }), { status: 200, word: 'password-set', verify: 1 });
    row(S, 'the same code again (reuse)', await S.hit('resetFinish', { email: u.email, code: t.code, password: sc.newPassword() }), { status: 400, word: 'code-refused', verify: 1 });
    row(S, 'sign-in with the new password', await login(S, u, np), { status: 200, word: 'signed-in', cookie: true });
    row(S, 'sign-in with the old password', await login(S, u, u.password), { status: 400, cookie: false });
  },

  async 'wrong-length'(S) {
    const { rep, flags } = S;
    rep.head('wrong-length: codes of the wrong shape (not 6 to 10 digits) never reach the service and use no try');
    const u = await newUser(S);
    if (!u) return;
    const n = flags.digits, pw = sc.newPassword();
    /* The tree takes 6 to 10 digits whatever the project sends (since 2026-12-14), so the lengths refused are those outside that range. */
    const shapes = [[5, 'digits'], [11, 'digits'], [1, 'digits'], [40, 'digits']];
    for (const [len] of shapes) {
      row(S, `reset: a code of ${cnt(len)} digits`, await S.hit('resetFinish', { email: u.email, code: sc.randDigits(len), password: pw }), { status: 400, word: 'code-refused', verify: 0 });
      row(S, `confirm: a code of ${cnt(len)} digits`, await S.hit('confirm', { email: u.email, code: sc.randDigits(len), password: pw }), { status: 400, word: 'code-refused', verify: 0 });
    }
    row(S, `reset: ${cnt(n)} characters that are not all digits`, await S.hit('resetFinish', { email: u.email, code: `${sc.randDigits(n - 1)}x`, password: pw }), { status: 400, word: 'code-refused', verify: 0 });
    row(S, 'reset: a code that is not text', await S.hit('resetFinish', { email: u.email, code: 123456, password: pw }), { status: 400, word: 'code-refused', verify: 0 });
    row(S, `control: after all of those, a code of ${cnt(n)} digits still reaches the service (no try was used)`, await S.hit('resetFinish', { email: u.email, code: sc.randDigits(n), password: pw }), { status: 400, word: 'code-refused', verify: 1 });
  },

  async expired(S) {
    const { rep, io, flags } = S;
    rep.head('expired: a code after the stated expiry, through the site');
    const secs = flags.expirySeconds;
    if (!secs || secs > 7200) return rep.add('expiry seconds given', null, 'missing or over 7200', 'INCONCLUSIVE (pass --expiry-seconds N, the dashboard value, at most 7200)');
    const u = await newUser(S);
    if (!u) return;
    if (flags.source === 'admin') {
      const a = await getCode(S, 'recovery', u.email, { label: 'control' });
      if (!a) return;
      row(S, 'control: a fresh code, used at once', await S.hit('resetFinish', { email: u.email, code: a.code, password: sc.newPassword() }), { status: 200, word: 'password-set', verify: 1 });
    }
    const b = await getCode(S, 'recovery', u.email, { label: 'the code to let expire' });
    if (!b) return;
    io.out(`   waiting ${cnt(secs + 5)} seconds: leave this window open`);
    await io.pause((secs + 5) * 1000);
    row(S, `the code, ${cnt(secs + 5)} seconds after it was sent`, await S.hit('resetFinish', { email: u.email, code: b.code, password: sc.newPassword() }), { status: 400, word: 'code-refused', verify: 1 });
  },

  async count(S) {
    const { rep, flags } = S;
    rep.head('count: five tries an hour per address, then refused without asking the service');
    const u = await newUser(S), other = await newUser(S);
    if (!u || !other) return;
    const t = await getCode(S, 'recovery', u.email, { label: 'password reset' });
    if (!t) return;
    const n = flags.digits, pw = sc.newPassword();
    for (let i = 1; i <= 5; i++) {
      row(S, `wrong code, try ${cnt(i)}`, await S.hit('resetFinish', { email: u.email, code: sc.randDigits(n) === t.code ? '0'.repeat(n) : sc.randDigits(n), password: pw }), { status: 400, word: 'code-refused', verify: 1 });
    }
    row(S, 'wrong code, try 6: refused, the service is not asked', await S.hit('resetFinish', { email: u.email, code: sc.randDigits(n), password: pw }), { status: 400, word: 'code-refused', verify: 0 });
    row(S, 'the RIGHT code after five tries: refused, the service is not asked', await S.hit('resetFinish', { email: u.email, code: t.code, password: pw }), { status: 400, word: 'code-refused', verify: 0 });
    row(S, 'the same address through the confirm function (the count is shared)', await S.hit('confirm', { email: u.email, code: sc.randDigits(n), password: pw }), { status: 400, word: 'code-refused', verify: 0 });
    row(S, 'another address is not affected', await S.hit('resetFinish', { email: other.email, code: sc.randDigits(n), password: pw }), { status: 400, word: 'code-refused', verify: 1 });
    rep.note('the whole-site count (300 an hour, or 2000 when the verified-length variable says 8 or more) is not tried: it would shut every address on this storage stand-in for the run');
  },

  async 'old-link'(S) {
    const { rep, flags, own } = S;
    rep.head('old-link: link hashes and service sessions handed to the site');
    const u = await newUser(S);
    if (!u) return;
    const pw = sc.newPassword();
    row(S, 'confirm with a made-up link hash (refused, the service is not asked)', await S.hit('confirm', { token_hash: '1'.repeat(56) }), { status: 400, word: 'link-expired', verify: 0 });
    row(S, 'reset with a made-up link hash (refused, the service is not asked)', await S.hit('resetFinish', { token_hash: '1'.repeat(56), password: pw }), { status: 400, word: 'link-expired', verify: 0 });
    row(S, 'reset with a made-up service session', await S.hit('resetFinish', { access_token: 'aaaa.bbbb.cccc', password: pw }), { status: 400, word: 'link-expired', verify: 0 });
    /* a real session, from verifying a real code straight with the service */
    const t1 = await getCode(S, 'recovery', u.email, { label: 'for the session path' });
    if (!t1) return;
    const v = await sc.verifyCall(S.ctx, { type: 'recovery', email: u.email, token: t1.code });
    const session = sc.sessionOf(v);
    if (!session) rep.add('a real service session from a real code', v.status, sc.authCodeOf(v.body), 'INCONCLUSIVE (no session was issued)');
    else {
      const want = own.sessionPath === 'refused' ? { status: 400, word: 'link-expired' } : { status: 200, word: 'password-set' };
      row(S, `reset with a REAL service session (the tree should: ${own.sessionPath})`, await S.hit('resetFinish', { access_token: session, password: pw }), want);
    }
    if (flags.source === 'email') { S.io.out('   waiting 61 seconds (the per-user email interval)'); await S.io.pause(61000); }
    const t2 = await getCode(S, 'recovery', u.email, { needHash: true, label: 'for the hash path (the NEWEST email)' });
    if (!t2 || !t2.hash) return rep.add('a real link hash', null, 'none', 'NOT-TESTED (no hash was given)');
    /* Since 2026-12-14 the site no longer takes the link's hash at all: a real one is refused like a made-up one, and Supabase is not asked. */
    row(S, 'reset with the REAL link hash (refused: the site does not take a hash; the service is not asked)', await S.hit('resetFinish', { token_hash: t2.hash, password: sc.newPassword() }), { status: 400, word: 'link-expired', verify: 0 });
    row(S, 'confirm with the REAL link hash (refused, the service is not asked)', await S.hit('confirm', { token_hash: t2.hash }), { status: 400, word: 'link-expired', verify: 0 });
    row(S, 'control: the code from the same email still works (the link carries it)', await S.hit('resetFinish', { email: u.email, code: t2.code, password: sc.newPassword() }), { status: 200, word: 'password-set', verify: 1 });
  },
};

module.exports = { main, row, replyWord, splitArgs, guardedFetch, SCENARIOS };

if (require.main === module) {
  process.on('uncaughtException', e => { process.stderr.write(`STOPPED: unexpected error (${sc.netWord(e)})\n`); process.exit(3); });
  process.on('unhandledRejection', e => { process.stderr.write(`STOPPED: unexpected error (${sc.netWord(e)})\n`); process.exit(3); });
  main(process.argv.slice(2)).then(code => { process.exitCode = code; });
}
