#!/usr/bin/env node
'use strict';
/* NOSE - the account functions, run offline. PARSER-HANDOFF s13, "A gate for
 * the account system".
 *
 *   node test/accounts-test.js     -> "accounts clean", or FAIL lines and exit 1
 *
 * auth-signup, auth-login, auth-me, auth-logout, auth-reset, account-delete
 * and palate-sync are driven through their default exports, with
 * netlify/lib/auth.js under them. @netlify/blobs is stood in for
 * (test/lib/functions-harness.js), and so is global fetch, the one way
 * auth.js's gotrue() reaches Supabase: every call's path, method, headers
 * and body is recorded and answered by a small made-up user list.
 *
 * What it pins down:
 *   - signup: the age attestation, the 10-character password, what is sent
 *     to Supabase, one reply for a new and an existing address
 *   - login: the cookie, word for word; the session record's five fields;
 *     the fixed message for a bad password; the ninth try in 15 minutes
 *   - me: signed out, signed in, Supabase unreachable
 *   - logout: this device, and everywhere; another user's sessions untouched
 *   - readSession: a malformed cookie is signed-out; an expired session is
 *     signed-out and deleted
 *   - account-delete: the confirmation; palate, then sessions, then
 *     identity; each failing step named in a 500 "partial"; cookie cleared
 *   - palate-sync: 401 without a session; the limits; one user never reads
 *     another's
 *   - reset: one reply whether or not the address exists
 *   - codes of 6 to 10 digits (since 2026-11-25; the length since 2026-12-14): a right one confirms and signs in,
 *     or sets a new password; wrong, unknown address, wrong shape and the
 *     sixth try in an hour get one answer, and the sixth never reaches
 *     Supabase; a short password uses no try
 *   - sessions-purge (since 2026-11-14, "Sessions end when the privacy page
 *     says"): an expired record whose cookie never returns is deleted, a live
 *     one kept, counts only in its log line
 *   - privacy: no console line holds an email address or a password; no
 *     function reads the cookie except through readSession
 *
 * No network, no Netlify, no Supabase. Nothing is written to disk.
 */
for (const k of ['NETLIFY_SITE_ID', 'NETLIFY_AUTH_TOKEN', 'NETLIFY_BLOBS_CONTEXT']) delete process.env[k];
process.env.SUPABASE_URL = 'https://supabase.test/';
process.env.SUPABASE_SERVICE_KEY = 'service-key-for-the-test';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { ROOT, makeBlobs, loadFunctions, quietly } = require('./lib/functions-harness.js');

let finished = false;
process.on('exit', code => {
  if (!finished && code === 0) { process.stderr.write('accounts: stopped before the last check - NOT clean\n'); process.exitCode = 1; }
});
let failures = 0;
function check(label, actual, expected) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (!ok) failures++;
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${label}${ok ? '' : `\n        got  ${JSON.stringify(actual)}\n        want ${JSON.stringify(expected)}`}`);
}

/* ------------------------------------------------ Supabase, stood in for */

const supa = { users: new Map(), calls: [], down: false, failDelete: false, failAdminGet: false, recovery: new Map(), confirm: new Map(), access: new Map(), otp: new Map(), failGrant: false, failPassword: false, breached: new Set() };
/* GoTrue's answer when its leaked-password check finds one (password.go). */
const PWNED = () => reply(422, { code: 422, error_code: 'weak_password', msg: 'Password is known to be weak and easy to guess, please choose a different one.', weak_password: { reasons: ['pwned'] } });
function addUser(email, password, meta = {}) {
  const user = { id: crypto.randomUUID(), email, password, user_metadata: meta, created_at: '2026-01-02T03:04:05.000Z' };
  supa.users.set(email, user);
  return user;
}
const byId = id => [...supa.users.values()].find(u => u.id === id);
const reply = (status, data) => new Response(data === undefined ? '' : JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
globalThis.fetch = async (url, init = {}) => {
  const u = new URL(String(url));
  const body = init.body ? JSON.parse(init.body) : undefined;
  const call = { host: u.host, path: u.pathname + u.search, method: init.method || 'GET', headers: { ...init.headers }, body };
  supa.calls.push(call);
  if (u.host !== 'supabase.test') throw new Error(`accounts-test: a request left for ${u.host}`);
  if (supa.down) throw new Error('stand-in: unreachable');
  const p = call.path.replace(/^\/auth\/v1/, '');
  if (p.startsWith('/signup') && call.method === 'POST') {
    /* GoTrue judges the password before it looks for the account */
    if (supa.breached.has(body.password)) return PWNED();
    /* an address not yet confirmed: the email is sent again, the first password kept */
    const held = supa.users.get(body.email);
    if (held && held.unconfirmed) return reply(200, { user: { id: held.id, email: held.email }, session: null });
    if (held) return reply(422, { error_code: 'user_already_exists', msg: 'User already registered' });
    const user = addUser(body.email, body.password, body.data);
    user.unconfirmed = true;
    return reply(200, { user: { id: user.id, email: user.email }, session: null });
  }
  if (p === '/token?grant_type=password' && call.method === 'POST') {
    if (supa.failGrant) return reply(429, { error_code: 'over_request_rate_limit' });
    const user = supa.users.get(body.email);
    if (!user || user.password !== body.password) return reply(400, { error_code: 'invalid_credentials', msg: 'Invalid login credentials' });
    if (user.unconfirmed) return reply(400, { error_code: 'email_not_confirmed' });
    /* a breached password still signs in; GoTrue only adds a note */
    return reply(200, { access_token: 'made-up-token', user: { id: user.id, email: user.email }, ...(supa.breached.has(body.password) ? { weak_password: { reasons: ['pwned'] } } : {}) });
  }
  if (p.startsWith('/recover') && call.method === 'POST') return reply(200, {});
  /* The reset's three calls (since 2026-11-14): a recovery code verified once,
     the password set with the session that answer carries, that session ended. */
  if (p === '/verify' && call.method === 'POST') {
    /* a six-digit code from the email (since 2026-11-25): { type, email,
       token }, used once; supa.otp holds "<type>:<address>" -> code */
    if (body.token !== undefined) {
      const key = `${body.type}:${body.email}`;
      if (!supa.users.has(body.email) || supa.otp.get(key) !== body.token) return reply(403, { error_code: 'otp_expired', msg: 'Token has expired or is invalid' });
      supa.otp.delete(key);
      supa.users.get(body.email).unconfirmed = false;
      const t = 'access-' + crypto.randomBytes(8).toString('hex');
      supa.access.set(t, body.email);
      return reply(200, { access_token: t, refresh_token: 'r', user: { id: supa.users.get(body.email).id, email: body.email } });
    }
    /* a sign-up confirmation code (since 2026-11-16), used once */
    if (body.type === 'signup' && supa.confirm.has(body.token_hash)) {
      const who = supa.confirm.get(body.token_hash);
      supa.confirm.delete(body.token_hash);
      supa.users.get(who).unconfirmed = false;
      const t = 'access-' + crypto.randomBytes(8).toString('hex');
      supa.access.set(t, who);
      return reply(200, { access_token: t, refresh_token: 'r', user: { id: supa.users.get(who).id, email: who } });
    }
    const email = supa.recovery.get(body.token_hash);
    if (body.type !== 'recovery' || !email) return reply(403, { error_code: 'otp_expired', msg: 'Token has expired or is invalid' });
    supa.recovery.delete(body.token_hash);
    const token = 'access-' + crypto.randomBytes(8).toString('hex');
    supa.access.set(token, email);
    return reply(200, { access_token: token, refresh_token: 'r', user: { id: supa.users.get(email).id, email } });
  }
  if (p === '/user' && call.method === 'PUT') {
    const email = supa.access.get(String(call.headers.authorization).replace(/^Bearer /, ''));
    if (!email) return reply(401, { msg: 'invalid JWT' });
    if (String(body.password).length < 10) return reply(422, { error_code: 'weak_password', msg: 'Password should be at least 10 characters' });
    if (supa.failPassword) return reply(400, { error_code: 'current_password_required' });
    if (supa.breached.has(body.password)) return PWNED();
    if (supa.users.get(email).password === body.password) return reply(422, { error_code: 'same_password' });
    supa.users.get(email).password = body.password;
    return reply(200, { id: supa.users.get(email).id, email });
  }
  if (p === '/logout?scope=global' && call.method === 'POST') {
    supa.access.delete(String(call.headers.authorization).replace(/^Bearer /, ''));
    return reply(204);
  }
  const m = /^\/admin\/users\/([^/]+)$/.exec(p);
  if (m && call.method === 'GET') {
    const user = byId(decodeURIComponent(m[1]));
    if (supa.failAdminGet || !user) return reply(404, { msg: 'User not found' });
    return reply(200, { id: user.id, email: user.email, user_metadata: user.user_metadata, app_metadata: user.app_metadata || {}, created_at: user.created_at });
  }
  if (m && call.method === 'DELETE') {
    if (supa.failDelete) return reply(500, { msg: 'stand-in: delete refused' });
    const user = byId(decodeURIComponent(m[1]));
    if (user) supa.users.delete(user.email);
    return reply(200, {});
  }
  return reply(404, { msg: 'stand-in: no such route' });
};

/* ------------------------------------------------------------- the calls */

const ALICE = 'alice@example.test', BOB = 'bob@example.test';
const PASSWORD = 'correct horse battery';
const SECRETS = [ALICE, BOB, PASSWORD, 'new@example.test', 'limit@example.test', 'nobody@example.test', 'wrong password!'];
const logged = [];
const COOKIE = 'HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=1209600';
const CLEARED = 'nose_session=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0';

/* A request as a page on this site sends it: a body is declared JSON, and the
   browser says same-origin (since 2026-11-14 every cookie function refuses
   anything else; security audit item 4). `extra` replaces or removes (null)
   any header, for the cross-site cases. */
async function call(handler, method, body, cookie, extra = {}) {
  const headers = {};
  if (body !== undefined) { headers['content-type'] = 'application/json'; headers['sec-fetch-site'] = 'same-origin'; }
  if (cookie) headers.cookie = cookie;
  for (const [k, v] of Object.entries(extra)) { if (v === null) delete headers[k]; else headers[k] = v; }
  const { value, lines } = await quietly(() => handler(new Request('https://nose-app.com/.netlify/functions/x',
    { method, headers, body: body === undefined ? undefined : (typeof body === 'string' ? body : JSON.stringify(body)) })));
  logged.push(...lines);
  const text = await value.text();
  let data = text;
  try { data = JSON.parse(text); } catch { /* a plain-text reply */ }
  const sentHeaders = [...value.headers].filter(([k]) => k !== 'date').sort();
  return { status: value.status, data, cookie: value.headers.get('set-cookie'), headers: sentHeaders, lines };
}
const sessionOf = r => (/^nose_session=([^;]+);/.exec(r.cookie || '') || [])[1] || null;
const answer0 = x => JSON.stringify([x.status, x.data, x.cookie]);

async function main() {
  const blobs = makeBlobs();
  const [signup, login, me, logout, reset, accountDelete, palate, purge, resetFinish, confirm] = await loadFunctions(blobs, [
    'netlify/functions/auth-signup.js', 'netlify/functions/auth-login.js', 'netlify/functions/auth-me.js',
    'netlify/functions/auth-logout.js', 'netlify/functions/auth-reset.js', 'netlify/functions/account-delete.js',
    'netlify/functions/palate-sync.js', 'netlify/functions/sessions-purge.js', 'netlify/functions/auth-reset-finish.js', 'netlify/functions/auth-confirm.js']);
  const sessions = () => blobs.keys('auth-sessions');
  addUser(ALICE, PASSWORD, { subscription: 'free', age_attested_at: '2026-01-02T03:04:05.000Z' });
  addUser(BOB, PASSWORD, { subscription: 'active' }).app_metadata = { subscription: 'active' };
  /* Carol set "active" in her own user_metadata, which Supabase lets a
     signed-in user change; only app_metadata is believed (security audit
     item 3, since 2026-11-14). */
  const CAROL = 'carol@example.test';
  SECRETS.push(CAROL);
  addUser(CAROL, PASSWORD, { subscription: 'active' });
  /* The throttle counts good logins too, eight in 15 minutes for one address;
     the run signs in more often than that, so each sign-in here starts it over. */
  const signIn = async email => {
    if (blobs.stores.has('auth-ratelimit')) blobs.stores.get('auth-ratelimit').clear();
    const r = await call(login, 'POST', { email, password: PASSWORD });
    return `nose_session=${sessionOf(r)}`;
  };

  /* ---- every function refuses another method ---- */
  check('a GET to each POST function, and a POST to auth-me, is answered 405',
    [(await call(signup, 'GET')).status, (await call(login, 'GET')).status, (await call(logout, 'GET')).status,
      (await call(reset, 'GET')).status, (await call(accountDelete, 'GET')).status, (await call(me, 'POST', {})).status],
    [405, 405, 405, 405, 405, 405]);

  /* ---- auth-signup ---- */
  let r = await call(signup, 'POST', { email: 'new@example.test', password: PASSWORD });
  check('signup: refused without ageAttested true', [r.status, r.data, r.cookie], [400, { error: 'age-not-attested' }, null]);
  r = await call(signup, 'POST', { email: 'new@example.test', password: PASSWORD, ageAttested: 'true' });
  check('signup: ...and with ageAttested "true", a string', [r.status, r.data.error], [400, 'age-not-attested']);
  r = await call(signup, 'POST', { email: 'new@example.test', password: '123456789', ageAttested: true });
  check('signup: refused for a password of 9 characters', [r.status, r.data], [400, { error: 'bad-password', message: 'Use at least 10 characters.' }]);
  r = await call(signup, 'POST', { email: 'not-an-address', password: PASSWORD, ageAttested: true });
  check('signup: refused for a bad address', [r.status, r.data], [400, { error: 'bad-email' }]);
  r = await call(signup, 'POST', '[1]');
  check('signup: refused for a body that is not an object', [r.status, r.data], [400, { error: 'rejected', reason: 'not-an-object' }]);
  check('signup: none of those reached Supabase', supa.calls.length, 0);

  const NEUTRAL = { status: 'submitted', message: 'Check your email for a code, or use the link in it.' };
  const fresh = await call(signup, 'POST', { email: ' New@Example.test ', password: PASSWORD, ageAttested: true });
  const sent = supa.calls.at(-1);
  check('signup: the call to Supabase is POST /auth/v1/signup with the address trimmed and lower-cased',
    [sent.method, sent.path, sent.body.email, sent.body.password], ['POST', '/auth/v1/signup?redirect_to=https%3A%2F%2Fnose-app.com%2Faccount%2Fconfirmed%2F', 'new@example.test', PASSWORD]);
  check('signup: ...its user metadata is exactly age_attested_at, a time - no subscription, which only app_metadata holds',
    [Object.keys(sent.body.data), !Number.isNaN(Date.parse(sent.body.data.age_attested_at))],
    [['age_attested_at'], true]);
  check('signup: ...and carries the service key, never a cookie',
    [sent.headers.apikey, sent.headers.authorization, 'cookie' in sent.headers], ['service-key-for-the-test', 'Bearer service-key-for-the-test', false]);
  const again = await call(signup, 'POST', { email: 'new@example.test', password: PASSWORD, ageAttested: true });
  check('signup: the reply for an address that already exists is the same as for a new one',
    [[fresh.status, fresh.data, fresh.cookie], [again.status, again.data, again.cookie]], [[200, NEUTRAL, null], [200, NEUTRAL, null]]);
  supa.down = true;
  r = await call(signup, 'POST', { email: 'other@example.test', password: PASSWORD, ageAttested: true });
  supa.down = false;
  check('signup: Supabase unreachable is 503 unavailable', [r.status, r.data], [503, { error: 'unavailable' }]);

  /* ---- auth-login ---- */
  r = await call(login, 'POST', { email: ALICE, password: PASSWORD });
  const aliceId = sessionOf(r);
  check('login: a good login answers signed-in with the address', [r.status, r.data], [200, { status: 'signed-in', email: ALICE }]);
  check('login: its cookie is exactly nose_session=<id>; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=1209600',
    [r.cookie === `nose_session=${aliceId}; ${COOKIE}`, /^[A-Za-z0-9_-]{43}$/.test(aliceId || '')], [true, true]);
  const record = blobs.read('auth-sessions', `sessions/${aliceId}`);
  check('login: the session record holds exactly v, userId, email, createdAt and expiresAt',
    Object.keys(record), ['v', 'userId', 'email', 'createdAt', 'expiresAt']);
  check('login: ...and ends 14 days after it starts', Date.parse(record.expiresAt) - Date.parse(record.createdAt), 14 * 24 * 3600e3);
  check('login: two keys per session - the record, and the by-user entry',
    sessions(), [`by-user/${supa.users.get(ALICE).id}/${aliceId}`, `sessions/${aliceId}`]);
  const BAD = { error: 'invalid-credentials', message: 'Email or password is incorrect, or the address is not confirmed yet. Just signed up? Press “Create account” again with the same email to be sent a code.' };
  r = await call(login, 'POST', { email: ALICE, password: 'wrong password!' });
  check('login: a bad password gets the fixed message and no cookie', [r.status, r.data, r.cookie], [400, BAD, null]);
  r = await call(login, 'POST', { email: 'nobody@example.test', password: PASSWORD });
  check('login: an unknown address gets the same', [r.status, r.data, r.cookie], [400, BAD, null]);
  const tries = [];
  for (let i = 0; i < 9; i++) tries.push((await call(login, 'POST', { email: 'limit@example.test', password: 'wrong password!' })).status);
  check('login: the ninth try for one address inside 15 minutes is 429', tries, [400, 400, 400, 400, 400, 400, 400, 400, 429]);
  check('login: the throttle key is a hash, not the address',
    blobs.keys('auth-ratelimit').every(k => /^rl\/(login|signup|reset)\/[0-9a-f]{32}$/.test(k)), true);
  supa.down = true;
  r = await call(login, 'POST', { email: BOB, password: PASSWORD });
  supa.down = false;
  check('login: Supabase unreachable is 503 unavailable', [r.status, r.data, r.cookie], [503, { error: 'unavailable' }, null]);
  r = await call(login, 'POST', { email: ALICE, password: PASSWORD }, `nose_session=${aliceId}`);
  const aliceId2 = sessionOf(r);
  check('login: signing in again replaces the session the cookie named',
    [aliceId2 !== aliceId, sessions().includes(`sessions/${aliceId}`), sessions().includes(`sessions/${aliceId2}`)], [true, false, true]);

  /* ---- auth-me ---- */
  const SIGNED_OUT = { signedIn: false, subscription: 'none' };
  r = await call(me, 'GET');
  check('me: signed out without a cookie', [r.status, r.data], [200, SIGNED_OUT]);
  r = await call(me, 'GET', undefined, `nose_session=${aliceId2}`);
  check('me: signed in - address, subscription, created day and the session\'s end',
    [r.status, r.data], [200, { signedIn: true, email: ALICE, subscription: 'free', createdAt: '2026-01-02T03:04:05.000Z',
      sessionExpiresAt: blobs.read('auth-sessions', `sessions/${aliceId2}`).expiresAt }]);
  const bobCookie = await signIn(BOB);
  r = await call(me, 'GET', undefined, bobCookie);
  check('me: a subscription of "active" is read from Supabase\'s app_metadata', r.data.subscription, 'active');
  r = await call(me, 'GET', undefined, await signIn(CAROL));
  check('me: "active" in the user\'s own user_metadata is not believed: free', [r.data.signedIn, r.data.subscription], [true, 'free']);
  supa.down = true;
  r = await call(me, 'GET', undefined, `nose_session=${aliceId2}`);
  supa.down = false;
  check('me: Supabase unreachable - still signed in, from the session, as free and degraded',
    [r.status, r.data], [200, { signedIn: true, email: ALICE, subscription: 'free', degraded: true }]);

  /* ---- readSession ---- */
  const outcomes = [];
  for (const bad of ['nose_session=%', 'nose_session=short', 'nose_session=' + 'a'.repeat(200), 'nose_session=' + '!'.repeat(40), 'other=1', 'nose_session']) {
    const got = await call(me, 'GET', undefined, bad).then(x => x.data, e => `threw ${e.name}`);
    outcomes.push(JSON.stringify(got) === JSON.stringify(SIGNED_OUT));
  }
  check('readSession: a cookie of "%", too short, too long, the wrong characters, another name or no value is signed-out, and never throws',
    outcomes, [true, true, true, true, true, true]);
  const expire = id => {
    const e = blobs.stores.get('auth-sessions').get(`sessions/${id}`);
    e.text = JSON.stringify({ ...JSON.parse(e.text), expiresAt: new Date(Date.now() - 1000).toISOString() });
  };
  const stale = (await signIn(ALICE)).slice(13);
  expire(stale);
  r = await call(me, 'GET', undefined, `nose_session=${stale}`);
  check('readSession: an expired session is signed-out, and its two keys are deleted when its cookie comes back',
    [r.data, sessions().filter(k => k.endsWith(stale))], [SIGNED_OUT, []]);

  /* ---- sessions-purge: an expired session whose cookie never returns ---- */
  const gone = (await signIn(ALICE)).slice(13);
  expire(gone);
  blobs.stores.get('auth-sessions').set('sessions/' + 'x'.repeat(43), { text: '"not a session"', etag: '"x"', metadata: {} });
  const live = sessions().filter(k => k.startsWith('sessions/') && !k.endsWith(gone) && !k.endsWith('x'.repeat(43)));
  const purged = await quietly(() => purge());
  logged.push(...purged.lines);
  check('sessions-purge: an expired session whose cookie never returned is deleted, with its by-user entry',
    sessions().filter(k => k.endsWith(gone)), []);
  check('sessions-purge: a record that cannot be read as a session is deleted', sessions().includes('sessions/' + 'x'.repeat(43)), false);
  check('sessions-purge: every live session is kept', live.every(k => sessions().includes(k)) && live.length >= 2, true);
  const purgedBody = await purged.value.json();
  const thr = purgedBody.throttle || {};
  check('sessions-purge: its reply and its one log line hold counts only, for sessions and for throttle records',
    [purged.value.status, purgedBody.sessions, thr.deleted, thr.failed, Object.keys(thr), purged.lines],
    [200, { scanned: live.length + 2, deleted: 2, failed: 0 }, 0, 0, ['scanned', 'deleted', 'failed'],
      [`log: [sessions-purge] done {"sessions":{"scanned":${live.length + 2},"deleted":2,"failed":0},"throttle":{"scanned":${thr.scanned},"deleted":0,"failed":0}}`]]);
  /* Throttle records past their window go (security audit item 14). */
  {
    const rl = blobs.stores.get('auth-ratelimit') || (blobs.getStore({ name: 'auth-ratelimit' }), blobs.stores.get('auth-ratelimit'));
    const put = (key, v) => rl.set(key, { text: JSON.stringify(v), etag: '"t"', metadata: {} });
    put('rl/login/' + 'a'.repeat(32), { start: Date.now() - 16 * 60e3, count: 3 });
    put('rl/login/' + 'b'.repeat(32), { start: Date.now() - 60e3, count: 1 });
    put('rl/signup/' + 'c'.repeat(32), { start: Date.now() - 59 * 60e3, count: 1 });
    put('rl/reset/' + 'd'.repeat(32), { start: Date.now() - 61 * 60e3, count: 1 });
    put('rl/other/' + 'e'.repeat(32), { start: Date.now(), count: 1 });
    put('rl/login/' + 'f'.repeat(32), 'not a record');
    put('rl/linksite/' + 'g'.repeat(32), { start: Date.now(), count: 3 });   // the link count of 2026-12-08 is gone: a left-over record is deleted
    await quietly(() => purge());
    check('sessions-purge: a login count older than 15 minutes, a reset count older than an hour, an unknown bucket and an unreadable record go; counts inside their window stay',
      ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map(x => [...rl.keys()].some(k => k.endsWith(x.repeat(32)))), [false, true, true, false, false, false, false]);
  }
  blobs.failList.add('auth-sessions');
  const failedPurge = await quietly(() => purge());
  blobs.failList.delete('auth-sessions');
  check('sessions-purge: a listing that fails is a 500, and says so', [failedPurge.value.status, failedPurge.lines.length], [500, 1]);

  /* ---- auth-logout ---- */
  r = await call(logout, 'POST', {});
  check('logout: without a session, signed-out and the cookie cleared', [r.status, r.data, r.cookie], [200, { status: 'signed-out' }, CLEARED]);
  const a1 = await signIn(ALICE), a2 = await signIn(ALICE);
  r = await call(logout, 'POST', {}, a1);
  check('logout: this device - that session gone, the other kept, the cookie cleared',
    [r.data, r.cookie, sessions().includes(`sessions/${a1.slice(13)}`), sessions().includes(`sessions/${a2.slice(13)}`)],
    [{ status: 'signed-out', everywhere: false }, CLEARED, false, true]);
  r = await call(logout, 'POST', { everywhere: true }, a2);
  const aliceUser = supa.users.get(ALICE).id, bobUser = supa.users.get(BOB).id;
  check('logout: everywhere - every session of that user gone',
    [r.data, sessions().filter(k => k.includes(aliceUser)), (await call(me, 'GET', undefined, `nose_session=${aliceId2}`)).data],
    [{ status: 'signed-out', everywhere: true }, [], SIGNED_OUT]);
  check('logout: ...and another user\'s untouched',
    [sessions().filter(k => k.startsWith(`by-user/${bobUser}/`)).length, (await call(me, 'GET', undefined, bobCookie)).data.signedIn], [1, true]);
  const a3 = await signIn(ALICE);
  blobs.failList.add('auth-sessions');
  r = await call(logout, 'POST', { everywhere: true }, a3);
  blobs.failList.delete('auth-sessions');
  const PARTIAL_LOGOUT = { status: 'partial', everywhere: false, message: 'This device is signed out, but your other devices could not be signed out just now. Sign in again and press “Log out on every device” once more.' };
  check('logout: everywhere, when the sessions cannot be listed - 503 "partial" that says so, one console line, the cookie still cleared',
    [r.status, r.data, r.cookie, r.lines], [503, PARTIAL_LOGOUT, CLEARED, ['error: [auth-logout] destroy failed stand-in: list refused']]);

  /* A store whose named operations fail for some keys only: the harness's
     failDelete/failList are per store, and these are per key or per call. */
  const breakStore = (storeName, ops) => {
    const open = blobs.getStore;
    blobs.getStore = o => {
      const st = open(o);
      if ((typeof o === 'string' ? o : o.name) !== storeName) return st;
      return new Proxy(st, { get: (t, k) => (ops[k] ? (...args) => ops[k](t[k].bind(t), ...args) : t[k]) });
    };
    return () => { blobs.getStore = open; };
  };
  const refuse = () => { throw new Error('stand-in: refused'); };
  {
    await call(logout, 'POST', { everywhere: true }, await signIn(ALICE));   // start with none
    const c1 = await signIn(ALICE), c2 = await signIn(ALICE);
    const id1 = c1.slice(13), id2 = c2.slice(13), uid = supa.users.get(ALICE).id;
    const heal = breakStore('auth-sessions', { delete: (real, key) => (key === `sessions/${id1}` ? refuse() : real(key)) });
    r = await call(logout, 'POST', { everywhere: true }, c2);
    heal();
    check('logout: everywhere, one of two session deletes failing - 503 "partial", the cookie cleared, a count in the console line and no id',
      [r.status, r.data, r.cookie, r.lines], [503, PARTIAL_LOGOUT, CLEARED, ['error: [auth-logout] destroy failed 1 of 2 sessions could not be deleted']]);
    check('logout: ...the session that failed keeps its record and its index entry, the other lost both',
      sessions().filter(k => k.includes(id1) || k.includes(id2)).sort(), [`by-user/${uid}/${id1}`, `sessions/${id1}`].sort());
    const c3 = await signIn(ALICE);
    r = await call(logout, 'POST', { everywhere: true }, c3);
    check('logout: ...and a retry finds it and removes both keys',
      [r.status, r.data, sessions().filter(k => k.includes(uid))], [200, { status: 'signed-out', everywhere: true }, []]);

    const d1 = await signIn(ALICE), d2 = await signIn(ALICE);
    const heal2 = breakStore('auth-sessions', { delete: (real, key) => (key === `sessions/${d1.slice(13)}` ? refuse() : real(key)) });
    r = await call(logout, 'POST', {}, d1);
    heal2();
    check('logout: this device, when its record cannot be deleted - still 200, the cookie cleared, one console line, the index entry kept',
      [r.status, r.data, r.cookie, r.lines, sessions().includes(`by-user/${uid}/${d1.slice(13)}`)],
      [200, { status: 'signed-out', everywhere: false }, CLEARED, ['error: [auth-logout] destroy failed stand-in: refused'], true]);
    await call(logout, 'POST', { everywhere: true }, d2);
    await call(logout, 'POST', { everywhere: true }, await signIn(ALICE));
    check('logout: ...that one is swept up by the next log out on every device', sessions().filter(k => k.includes(uid)), []);

    const e1 = await signIn(ALICE);
    const heal3 = breakStore('auth-sessions', { list: () => Promise.resolve({}) });
    r = await call(logout, 'POST', { everywhere: true }, e1);
    heal3();
    check('logout: everywhere, a listing with no "blobs" is not read as "no sessions"',
      [r.status, r.data.status, r.lines], [503, 'partial', ['error: [auth-logout] destroy failed session listing had no blobs']]);
    await call(logout, 'POST', { everywhere: true }, e1);
  }

  /* ---- a password reset whose sweep fails; a sign-in or a confirmation whose session cannot be saved ---- */
  {
    const REX = 'rex@example.test', SAM = 'sam@example.test', TED = 'ted@example.test';
    SECRETS.push(REX, SAM, TED, '725018', '318406', 'a new long password');
    addUser(REX, PASSWORD);
    supa.otp.set(`recovery:${REX}`, '725018');
    blobs.failList.add('auth-sessions');
    r = await call(resetFinish, 'POST', { email: REX, code: '725018', password: 'a new long password' });
    blobs.failList.delete('auth-sessions');
    check('reset by code: the password set but the sessions not swept - 200 "password-set" that does not say every device was signed out',
      [r.status, r.data, supa.users.get(REX).password === 'a new long password'],
      [200, { status: 'password-set', message: 'Your password is changed, but some devices could not be signed out just now. Sign in with the new one, then press “Log out on every device”.' }, true]);

    addUser(SAM, PASSWORD);
    if (blobs.stores.has('auth-ratelimit')) blobs.stores.get('auth-ratelimit').clear();
    const heal = breakStore('auth-sessions', { setJSON: refuse });
    r = await call(login, 'POST', { email: SAM, password: PASSWORD });
    heal();
    check('login: a session that cannot be saved is a 503 "unavailable" with a sentence, no cookie, and one console line with no address',
      [r.status, r.data, r.cookie, r.lines.length, r.lines.some(l => l.includes(SAM))],
      [503, { error: 'unavailable', message: 'Sign-in is not available just now. Try again in a moment.' }, null, 1, false]);

    const ted = addUser(TED, PASSWORD);
    ted.unconfirmed = true;
    supa.otp.set(`signup:${TED}`, '318406');
    const heal2 = breakStore('auth-sessions', { setJSON: refuse });
    r = await call(confirm, 'POST', { email: TED, code: '318406', password: PASSWORD });
    heal2();
    check('confirm: a session that cannot be saved is a 503 that says the address is confirmed and to sign in with the password, no cookie, one console line with no address',
      [r.status, r.data, r.cookie, supa.users.get(TED).unconfirmed, supa.otp.has(`signup:${TED}`), r.lines.filter(l => /could not create a session/.test(l)).length, r.lines.some(l => l.includes(TED))],
      [503, { error: 'unavailable', message: 'Your address is confirmed and that code is now used up, but we could not sign you in just now. Sign in with your password in a moment.' }, null, false, false, 1, false]);
  }

  /* ---- palate-sync ---- */
  r = await call(palate, 'GET');
  check('palate-sync: 401 without a session, the cookie cleared', [r.status, r.data, r.cookie], [401, { error: 'unauthenticated' }, CLEARED]);
  r = await call(palate, 'PUT', { profiles: [] });
  check('palate-sync: PUT is 401 without a session too', r.status, 401);
  const alice = await signIn(ALICE);
  r = await call(palate, 'GET', undefined, alice);
  check('palate-sync: GET with nothing saved is empty', [r.status, r.data], [200, { status: 'empty', profiles: [], savedAt: null }]);
  {
    const heal = breakStore('palates', { get: refuse });
    const down = await call(palate, 'GET', undefined, alice);
    heal();
    check('palate-sync: GET when storage fails is a 502 "storage-unavailable", one console line, not "empty"',
      [down.status, down.data, down.lines.length], [502, { error: 'storage-unavailable' }, 1]);
  }
  const long = 'n'.repeat(300);
  r = await call(palate, 'PUT', { version: 9, extra: 'dropped', profiles: [
    { id: 'i'.repeat(300), name: long, subtitle: long, note: 'dropped', terps: { limonene: 0.5, myrcene: '0.25', over: 101, under: -1, text: 'x', ['k'.repeat(41)]: 1, edge: 100, zero: 0 } },
    { name: 'No id', terps: { linalool: 1 } },
    { name: '', terps: { linalool: 1 } }, { name: 'No terps' }, { name: 'List', terps: [1] }, { name: 'Nothing kept', terps: { a: -1 } }, null, 'text'] }, alice);
  check('palate-sync: PUT answers saved with the count it kept', [r.status, r.data.status, r.data.count], [200, 'saved', 2]);
  const kept = blobs.read('palates', `palates/${aliceUser}`);
  check('palate-sync: it keeps id and name to 120 characters, subtitle to 160, values 0 to 100 under keys of at most 40, and drops the rest',
    [Object.keys(kept), kept.version, kept.profiles],
    [['version', 'profiles', 'savedAt'], 1, [
      { id: 'i'.repeat(120), name: 'n'.repeat(120), subtitle: 'n'.repeat(160), terps: { limonene: 0.5, myrcene: 0.25, edge: 100, zero: 0 } },
      { id: null, name: 'No id', subtitle: '', terps: { linalool: 1 } }]]);
  r = await call(palate, 'GET', undefined, alice);
  check('palate-sync: GET returns what PUT kept', [r.data.status, r.data.count, r.data.profiles, r.data.savedAt], ['ok', 2, kept.profiles, kept.savedAt]);
  {
    /* Batches (since 2026-12-22): the thumb and the report's own names come back; every other shape is dropped. */
    const terps = { limonene: 1 };
    const mine = blobs.read('palates', `palates/${aliceUser}`);
    const cookie = bobCookie;
    await call(palate, 'PUT', { profiles: [
      { id: 'a', name: 'G', subtitle: 's', terps, liked: false, lab: 'Lab', labId: 'L1', batch: 'B1', testedOn: '2026-11-03', reportOn: '2026-11-05', source: 'https://x.example/r.pdf', form: 'flower' },
      { id: 'b', name: 'G', subtitle: 's', terps, liked: 'no', lab: 7, labId: ' ', batch: 'b'.repeat(200), testedOn: 'yesterday', reportOn: null }] }, cookie);
    const back = (await call(palate, 'GET', undefined, cookie)).data.profiles;
    check('palate-sync: a batch keeps its thumbs down, lab, lab ID, batch and dates; the report address, the form and wrong shapes are dropped', back, [
      { id: 'a', name: 'G', subtitle: 's', terps, liked: false, lab: 'Lab', labId: 'L1', batch: 'B1', testedOn: '2026-11-03', reportOn: '2026-11-05' },
      { id: 'b', name: 'G', subtitle: 's', terps, batch: 'b'.repeat(120) }]);
    check('palate-sync: ...and saving it left the other account alone', blobs.read('palates', `palates/${aliceUser}`), mine);
    await call(palate, 'DELETE', undefined, cookie, { 'sec-fetch-site': 'same-origin' });
  }
  r = await call(palate, 'GET', undefined, bobCookie);
  check('palate-sync: one user never reads another\'s', [r.data, blobs.keys('palates')], [{ status: 'empty', profiles: [], savedAt: null }, [`palates/${aliceUser}`]]);
  const jar = { name: 'j', terps: { limonene: 1 } };
  check('palate-sync: 501 jars, a body over 262144 characters, a body that is not JSON, no list, and nothing valid are each refused',
    [(await call(palate, 'PUT', { profiles: Array(501).fill(jar) }, alice)).data.error,
      (await call(palate, 'PUT', JSON.stringify({ profiles: [{ name: 'x'.repeat(262144), terps: { limonene: 1 } }] }), alice)).status,
      (await call(palate, 'PUT', '{', alice)).data, (await call(palate, 'PUT', { profiles: 'x' }, alice)).data,
      (await call(palate, 'PUT', { profiles: [{ name: 'x', terps: {} }] }, alice)).data],
    ['too-many', 413, { error: 'invalid-json' }, { error: 'bad-shape' }, { error: 'nothing-valid' }]);
  check('palate-sync: 500 jars are kept', (await call(palate, 'PUT', { profiles: Array(500).fill(jar) }, bobCookie)).data.count, 500);
  r = await call(palate, 'DELETE', undefined, bobCookie, { 'sec-fetch-site': 'same-origin' });
  check('palate-sync: DELETE removes that user\'s palate and no other',
    [r.data, blobs.keys('palates')], [{ status: 'deleted' }, [`palates/${aliceUser}`]]);
  check('palate-sync: another method is 405', (await call(palate, 'POST', {}, alice)).status, 405);

  /* ---- a request from another site (security audit item 4, since 2026-11-14) ---- */
  {
    const CROSS = { error: 'cross-site', message: 'This request must come from a page on this site.' };
    const asForm = { 'content-type': 'text/plain', 'sec-fetch-site': 'cross-site' };
    const ways = [
      ['a plain form posted from another site', asForm],
      ['JSON from another site', { 'sec-fetch-site': 'cross-site' }],
      ['text/plain from this site', { 'content-type': 'text/plain' }],
      ['no Sec-Fetch-Site and no Origin', { 'sec-fetch-site': null }],
      ['no Sec-Fetch-Site, and another Origin', { 'sec-fetch-site': null, origin: 'https://evil.example' }],
    ];
    const before = { sessions: sessions().length, calls: supa.calls.length };
    const results = [];
    for (const [, extra] of ways) {
      results.push((await call(login, 'POST', { email: ALICE, password: PASSWORD }, undefined, extra)).status);
      results.push((await call(signup, 'POST', { email: 'x@example.test', password: PASSWORD, ageAttested: true }, undefined, extra)).status);
      results.push((await call(logout, 'POST', { everywhere: true }, bobCookie, extra)).status);
      results.push((await call(reset, 'POST', { email: ALICE }, undefined, extra)).status);
      results.push((await call(accountDelete, 'POST', { confirm: 'DELETE' }, bobCookie, extra)).status);
      results.push((await call(palate, 'PUT', { profiles: [jar] }, bobCookie, extra)).status);
    }
    check('every cookie function refuses a cross-site request 403, five ways, before anything else',
      results.every(s => s === 403) && results.length === 30, true);
    check('...and no session was made or ended, and Supabase was never asked',
      [sessions().length - before.sessions, supa.calls.length - before.calls], [0, 0]);
    check('...with one plain reply', (await call(login, 'POST', { email: ALICE, password: PASSWORD }, undefined, asForm)).data, CROSS);
    check('a page on this site whose browser sends no Sec-Fetch-Site passes on its own Origin',
      (await call(me, 'GET', undefined, bobCookie)).data.signedIn
        && (await call(palate, 'PUT', { profiles: [jar] }, bobCookie, { 'sec-fetch-site': null, origin: 'https://nose-app.com' })).status === 200, true);
    check('a DELETE from another site is refused; a GET of the palate is not guarded (it changes nothing)',
      [(await call(palate, 'DELETE', undefined, bobCookie, { 'sec-fetch-site': 'cross-site' })).status,
        (await call(palate, 'GET', undefined, bobCookie)).status], [403, 200]);
    await call(palate, 'DELETE', undefined, bobCookie, { 'sec-fetch-site': 'same-origin' });   // as it was before this block
  }

  /* ---- auth-confirm: a token_hash is refused (since 2026-12-14; the link carries the code now) ---- */
  {
    const EVE = 'eve@example.test';
    SECRETS.push(EVE);
    addUser(EVE, PASSWORD);
    const hash = 'pkce_' + 'c'.repeat(40);
    supa.confirm.set(hash, EVE);   // a hash Supabase WOULD accept: it must not be asked
    SECRETS.push(hash);
    const OLD = { error: 'link-expired', message: 'This link is from an older email and cannot be used here. Open the newest email, or use “Create account” again on the account page for a new one, and type the code from it.' };
    const from = logged.length;
    const at = supa.calls.length;
    r = await call(confirm, 'POST', { token_hash: hash });
    check('confirm: a body with a token_hash gets one plain refusal, error "link-expired" (so a page cached from before reads it as before)', [r.status, r.data], [400, OLD]);
    const odd = [];
    for (const b of [{ token_hash: hash, email: EVE, password: PASSWORD }, { token_hash: hash, email: EVE, code: '123456', password: PASSWORD }, { token_hash: 'x<script>' }, { token_hash: '' }, { token_hash: null }, { token_hash: 12345678 }, { token_hash: { a: 1 } }, { token_hash: [hash] }])
      odd.push(JSON.stringify((await call(confirm, 'POST', b)).data));
    check('confirm: ...whatever else the body holds, and whatever the token_hash is (empty, null, a number, an object, a list, a made-up shape): the same refusal', [...new Set(odd)], [JSON.stringify(OLD)]);
    check('confirm: ...and Supabase was never asked, the hash was not used up, nothing was counted, nobody signed in',
      [supa.calls.length - at, supa.confirm.has(hash), blobs.keys('auth-ratelimit').filter(k => k.startsWith('rl/code')).length, supa.users.get(EVE).unconfirmed === true], [0, true, 0, false]);
    supa.down = true;
    r = await call(confirm, 'POST', { token_hash: hash });
    supa.down = false;
    check('confirm: ...even with Supabase down it is the same refusal, not a 503 (nothing was sent to it)', [r.status, r.data.error], [400, 'link-expired']);
    r = await call(confirm, 'POST', { token_hash: hash }, undefined, { 'sec-fetch-site': 'cross-site' });
    check('confirm: refused from another site first', [r.status, supa.confirm.has(hash)], [403, true]);
    r = await call(confirm, 'GET');
    check('confirm: only a POST', r.status, 405);
    r = await call(confirm, 'POST', {});
    check('confirm: an empty body is the code refusal, and asks Supabase nothing', [answer0(r), supa.calls.length - at], [answer0({ status: 400, data: { error: 'code-refused', message: 'That code is wrong or has expired. Check the newest email. After five tries, wait an hour.' }, cookie: null }), 0]);
    check('confirm: no console line holds the address or the hash',
      logged.slice(from).some(l => l.includes(EVE) || l.includes(hash)), false);
  }

  /* ---- auth-reset-finish: a token_hash and a Supabase session are refused (since 2026-12-14 and 2026-12-08) ---- */
  {
    const DAN = 'dan@example.test';
    SECRETS.push(DAN, 'a brand new password');
    addUser(DAN, PASSWORD);
    const d1 = await signIn(DAN), d2 = await signIn(DAN);
    const hash = 'pkce_' + 'a'.repeat(40);
    supa.recovery.set(hash, DAN);   // a hash Supabase WOULD accept: it must not be asked
    const OLD = { error: 'link-expired', message: 'This link is from an older email and cannot be used here. Ask for a new one on the account page (“Forgot password”), then use its link or type its code.' };
    const EXPIRED = { error: 'link-expired', message: 'This reset link has expired or was already used. Ask for a new one on the account page.' };
    const from = logged.length;
    const at = supa.calls.length;
    r = await call(resetFinish, 'POST', { token_hash: hash, password: 'a brand new password' });
    check('reset-finish: a body with a token_hash gets one plain refusal, error "link-expired"', [r.status, r.data], [400, OLD]);
    const odd = [];
    for (const b of [{ token_hash: hash, password: 'short' }, { token_hash: hash }, { token_hash: hash, email: DAN, code: '123456', password: 'a brand new password' }, { token_hash: 'x<script>', password: 'a brand new password' }, { token_hash: null, password: 'a brand new password' }, { token_hash: 99, password: 'a brand new password' }])
      odd.push(JSON.stringify((await call(resetFinish, 'POST', b)).data));
    check('reset-finish: ...whatever else the body holds (a short password, none, an address and a code, a made-up shape, null, a number): the same refusal', [...new Set(odd)], [JSON.stringify(OLD)]);
    check('reset-finish: ...Supabase was never asked, the hash was not used up, the password is unchanged, both NOSE sessions from before stay, nothing was counted',
      [supa.calls.length - at, supa.recovery.has(hash),
        (await call(login, 'POST', { email: DAN, password: PASSWORD })).status, (await call(login, 'POST', { email: DAN, password: 'a brand new password' })).status,
        (await call(me, 'GET', undefined, d1)).data.signedIn, (await call(me, 'GET', undefined, d2)).data.signedIn,
        blobs.keys('auth-ratelimit').filter(k => k.startsWith('rl/code')).length], [0, true, 200, 400, true, true, 0]);
    r = await call(resetFinish, 'POST', { token_hash: hash, password: 'a brand new password' }, undefined, { 'sec-fetch-site': 'cross-site' });
    check('reset-finish: refused from another site first', [r.status, supa.recovery.has(hash)], [403, true]);
    r = await call(resetFinish, 'GET');
    check('reset-finish: only a POST', r.status, 405);

    /* No Supabase session sets a password (since 2026-12-08): only a code that NOSE itself checked. */
    const jwt = sub => ['{"alg":"HS256"}', JSON.stringify({ sub, role: 'authenticated' }), 'sig'].map(x => Buffer.from(x).toString('base64url')).join('.');
    /* DAN's password may have changed by now, so signIn()'s would not do. */
    if (blobs.stores.has('auth-ratelimit')) blobs.stores.get('auth-ratelimit').clear();
    const d3 = `nose_session=${sessionOf(await call(login, 'POST', { email: DAN, password: PASSWORD }))}`;
    check('(a NOSE session to watch)', (await call(me, 'GET', undefined, d3)).data.signedIn, true);
    const session = jwt(supa.users.get(DAN).id);
    supa.access.set(session, DAN);
    const at2 = supa.calls.length;
    r = await call(resetFinish, 'POST', { access_token: session, password: 'a third new password' });
    check('reset-finish: a live Supabase session sets no password, and Supabase is not asked',
      [r.status, r.data, supa.calls.slice(at2).length], [400, EXPIRED, 0]);
    check('...the password is unchanged and the NOSE session from before stays',
      [(await call(login, 'POST', { email: DAN, password: 'a third new password' })).status,
        (await call(login, 'POST', { email: DAN, password: PASSWORD })).status,
        (await call(me, 'GET', undefined, d3)).data.signedIn], [400, 200, true]);
    check('reset-finish: no console line holds the address, a password or the hash',
      logged.slice(from).filter(l => l.includes(DAN) || l.includes('brand new') || l.includes(hash)), []);
    SECRETS.push('third new', 'fourth new');
  }

  /* ---- six-digit codes (since 2026-11-25, "Six-digit email codes on /account/") ---- */
  {
    const HAL = 'hal@example.test', IVY = 'ivy@example.test', KIM = 'kim@example.test', NOBODY = 'nobody@example.test';
    const HAL_CODE = '482913', IVY_CODE = '771204', KIM_CODE = '305518', NEWPASS = 'a code-set password';
    SECRETS.push(HAL, IVY, KIM, HAL_CODE, IVY_CODE, KIM_CODE, NEWPASS);
    addUser(HAL, PASSWORD); addUser(IVY, PASSWORD); addUser(KIM, PASSWORD);
    /* signIn() empties every throttle record, so every sign-in comes first. */
    const ivyCookie = await signIn(IVY), k1 = await signIn(KIM), k2 = await signIn(KIM);
    const REFUSED = { error: 'code-refused', message: 'That code is wrong or has expired. Check the newest email. After five tries, wait an hour.' };
    const answer = x => JSON.stringify([x.status, x.data, x.cookie]);
    const verifies = () => supa.calls.filter(c => c.path === '/auth/v1/verify' && c.body && c.body.token !== undefined).length;
    const from = logged.length;

    supa.otp.set(`signup:${HAL}`, HAL_CODE);
    let n = verifies();
    const shapes = [];
    for (const b of [{ email: HAL, code: '48291' }, { email: HAL, code: 'abcdef' }, { email: HAL, code: 482913 }, { email: 'not-an-address', code: HAL_CODE }, { email: HAL }, { code: HAL_CODE }])
      shapes.push(answer(await call(confirm, 'POST', b)));
    check('confirm by code: a code of the wrong shape, or no good address, gets the one refusal and never reaches Supabase',
      [[...new Set(shapes)], verifies() - n, supa.otp.has(`signup:${HAL}`)], [[answer({ status: 400, data: REFUSED, cookie: null })], 0, true]);
    const wrong = await call(confirm, 'POST', { email: HAL, code: '000000', password: PASSWORD });
    const unknown = await call(confirm, 'POST', { email: NOBODY, code: HAL_CODE, password: PASSWORD });
    check('confirm by code: a wrong code and an address with no account get the same refusal, word for word',
      [answer(wrong), answer(unknown)], [answer({ status: 400, data: REFUSED, cookie: null }), answer({ status: 400, data: REFUSED, cookie: null })]);
    r = await call(confirm, 'POST', { email: HAL, code: HAL_CODE, password: PASSWORD }, undefined, { 'sec-fetch-site': 'cross-site' });
    check('confirm by code: refused from another site, the code not used up', [r.status, supa.otp.has(`signup:${HAL}`)], [403, true]);

    const at = supa.calls.length;
    r = await call(confirm, 'POST', { email: ' Hal@Example.test ', code: ` ${HAL_CODE} `, password: PASSWORD }, ivyCookie);
    const halId = sessionOf(r);
    check('confirm by code: the right code is verified as a sign-up with the address and code, the password tried, then Supabase\'s sessions ended',
      [r.status, r.data, supa.calls.slice(at).map(c => `${c.method} ${c.path}`), supa.calls[at].body],
      [200, { status: 'signed-in' }, ['POST /auth/v1/verify', 'POST /auth/v1/token?grant_type=password', 'POST /auth/v1/logout?scope=global'], { type: 'signup', email: HAL, token: HAL_CODE }]);
    check('confirm by code: ...and the person is signed in at once - a session cookie, word for word, for that account',
      [r.cookie === `nose_session=${halId}; ${COOKIE}`, blobs.read('auth-sessions', `sessions/${halId}`).userId === supa.users.get(HAL).id,
        (await call(me, 'GET', undefined, `nose_session=${halId}`)).data.email], [true, true, HAL]);
    check('confirm by code: ...the session this browser had before is destroyed',
      (await call(me, 'GET', undefined, ivyCookie)).data.signedIn, false);
    r = await call(confirm, 'POST', { email: HAL, code: HAL_CODE, password: PASSWORD });
    check('confirm by code: the same code a second time is refused', answer(r), answer({ status: 400, data: REFUSED, cookie: null }));

    /* The count: five tries an hour per address, with or without an account. */
    for (const [who, code] of [[IVY, IVY_CODE], ['none@example.test', '123456']]) {   // NOBODY has one try counted already
      if (who === IVY) supa.otp.set(`signup:${IVY}`, IVY_CODE);
      n = verifies();
      const tries = [];
      for (let i = 0; i < 5; i++) tries.push(answer(await call(confirm, 'POST', { email: who, code: '999999', password: PASSWORD })));
      const reached = verifies() - n;
      const sixth = await call(confirm, 'POST', { email: who, code, password: PASSWORD });
      check(`confirm by code: for ${who === IVY ? 'an address with an account' : 'an address with none'}, five wrong tries reach Supabase; the sixth, the right code or not, gets the same refusal and does not`,
        [[...new Set([...tries, answer(sixth)])], reached, verifies() - n], [[answer({ status: 400, data: REFUSED, cookie: null })], 5, 5]);
    }
    check('confirm by code: ...and the right code was not used up by the sixth try', supa.otp.has(`signup:${IVY}`), true);
    supa.otp.delete(`signup:${IVY}`);
    supa.down = true;
    r = await call(confirm, 'POST', { email: KIM, code: '123456', password: PASSWORD });
    supa.down = false;
    check('confirm by code: Supabase unreachable is a 503, not a refusal', [r.status, r.data], [503, { error: 'unavailable' }]);

    /* A reset by code; the count is the same one (KIM has one try in it now). */
    const kimKey = `rl/code/${crypto.createHash('sha256').update(KIM).digest('hex').slice(0, 32)}`;
    const countOf = () => (blobs.keys('auth-ratelimit').includes(kimKey) ? blobs.read('auth-ratelimit', kimKey).count : 0);
    supa.otp.set(`recovery:${KIM}`, KIM_CODE);
    n = verifies();
    const before = countOf();
    r = await call(resetFinish, 'POST', { email: KIM, code: KIM_CODE, password: 'short' });
    check('reset by code: a password under 10 characters is refused before the count and Supabase, and the code is not used up',
      [r.status, r.data.error, countOf() - before, verifies() - n, supa.otp.has(`recovery:${KIM}`)], [400, 'bad-password', 0, 0, true]);
    r = await call(resetFinish, 'POST', { email: KIM, code: '000000', password: NEWPASS });
    const shape = await call(resetFinish, 'POST', { email: KIM, code: '30551', password: NEWPASS });
    const none = await call(resetFinish, 'POST', { email: 'nobody-else@example.test', code: KIM_CODE, password: NEWPASS });
    check('reset by code: a wrong code, a wrong shape and an address with no account get the one refusal confirm gives',
      [...new Set([answer(r), answer(shape), answer(none)])], [answer({ status: 400, data: REFUSED, cookie: null })]);
    const at2 = supa.calls.length;
    r = await call(resetFinish, 'POST', { email: KIM, code: KIM_CODE, password: NEWPASS });
    check('reset by code: the right code verified as a recovery, the password set, Supabase\'s session ended - in that order',
      [r.status, r.data, r.cookie, supa.calls.slice(at2).map(c => `${c.method} ${c.path}`), supa.calls[at2].body],
      [200, { status: 'password-set', message: 'Your password is changed, and every device was signed out. Sign in with the new one.' }, null,
        ['POST /auth/v1/verify', 'PUT /auth/v1/user', 'POST /auth/v1/logout?scope=global'], { type: 'recovery', email: KIM, token: KIM_CODE }]);
    check('reset by code: ...both NOSE sessions from before are gone',
      [(await call(me, 'GET', undefined, k1)).data.signedIn, (await call(me, 'GET', undefined, k2)).data.signedIn], [false, false]);
    check('reset by code: ...and the count is shared with confirm: one confirm try, the wrong code and the right one make three (the wrong shape counts none)',
      countOf(), 3);
    for (let i = 0; i < 2; i++) await call(confirm, 'POST', { email: KIM, code: '999999', password: PASSWORD });
    supa.otp.set(`recovery:${KIM}`, KIM_CODE);
    n = verifies();
    r = await call(resetFinish, 'POST', { email: KIM, code: KIM_CODE, password: 'yet another password' });
    check('reset by code: the sixth try in the hour, across both functions, gets the refusal and does not reach Supabase',
      [answer(r), verifies() - n, supa.otp.has(`recovery:${KIM}`)], [answer({ status: 400, data: REFUSED, cookie: null }), 0, true]);
    check('reset by code: ...and the new password signs in, the old one does not',
      [(await call(login, 'POST', { email: KIM, password: NEWPASS })).status, (await call(login, 'POST', { email: KIM, password: PASSWORD })).status], [200, 400]);
    check('six-digit codes: the throttle key is a hash, not the address, under the bucket "code"',
      blobs.keys('auth-ratelimit').filter(k => k.startsWith('rl/code/')).every(k => /^rl\/code\/[0-9a-f]{32}$/.test(k)) && blobs.keys('auth-ratelimit').some(k => k === kimKey), true);
    check('six-digit codes: no console line holds an address, a code or the password',
      logged.slice(from).filter(l => SECRETS.some(s => l.includes(s)) || /@example\.test/.test(l)), []);
    SECRETS.push('yet another password', 'nobody-else@example.test');
  }

  /* ---- codes of 6 to 10 digits (since 2026-12-14) ---- */
  {
    /* The accounts project's "Email OTP Length" is 6 today and may be raised
       to 8 or 10 without another deploy, and lowered again as the rollback:
       so the functions take 6 to 10 digits, in confirm and in reset, and
       nothing else. */
    const clear = () => { if (blobs.stores.has('auth-ratelimit')) blobs.stores.get('auth-ratelimit').clear(); };
    const REFUSED = { error: 'code-refused', message: 'That code is wrong or has expired. Check the newest email. After five tries, wait an hour.' };
    const answer = x => JSON.stringify([x.status, x.data, x.cookie]);
    const verifies = () => supa.calls.filter(c => c.path === '/auth/v1/verify' && c.body && c.body.token !== undefined).length;
    const codeRecords = () => blobs.keys('auth-ratelimit').filter(k => k.startsWith('rl/code/') || k.startsWith('rl/codesite/')).length;
    clear();
    /* a leading zero is part of the code: 0 then digits, of each length */
    const codeOf = len => ('0' + '4827139506').slice(0, len);
    const outcomes = [];
    for (const len of [6, 8, 10]) {
      const who = `len${len}@example.test`, code = codeOf(len);
      SECRETS.push(who, code);
      addUser(who, PASSWORD).unconfirmed = true;
      supa.otp.set(`signup:${who}`, code);
      const c = await call(confirm, 'POST', { email: who, code, password: PASSWORD });
      supa.otp.set(`recovery:${who}`, code);
      const f = await call(resetFinish, 'POST', { email: who, code, password: `a password for ${len} digits` });
      outcomes.push([len, code.length, c.status, c.data.status, f.status, f.data.status]);
      SECRETS.push(`a password for ${len} digits`);
    }
    check('codes of 6, 8 and 10 digits (a leading zero kept) confirm a sign-up and reset a password',
      outcomes, [[6, 6, 200, 'signed-in', 200, 'password-set'], [8, 8, 200, 'signed-in', 200, 'password-set'], [10, 10, 200, 'signed-in', 200, 'password-set']]);

    /* the wrong shape never reaches Supabase and uses no try: nothing is counted */
    const NINA = 'nina-shapes@example.test';
    SECRETS.push(NINA);
    addUser(NINA, PASSWORD).unconfirmed = true;
    supa.otp.set(`signup:${NINA}`, '0482713950');
    supa.otp.set(`recovery:${NINA}`, '0482713950');
    clear();
    const n0 = verifies();
    const shapes = [];
    for (const code of ['04827', '04827139506', '0482 713950', '0482-713950', '04827a3950', '', '0482713950\n0']) {
      shapes.push(answer(await call(confirm, 'POST', { email: NINA, code, password: PASSWORD })));
      shapes.push(answer(await call(resetFinish, 'POST', { email: NINA, code, password: 'a password for shapes' })));
    }
    check('codes of 5 or 11 digits, or with a space, a dash, a letter or a line break inside, get the one refusal in confirm and in reset',
      [[...new Set(shapes)], shapes.length], [[answer({ status: 400, data: REFUSED, cookie: null })], 14]);
    check('...reach no Supabase, spend no try (no count of either kind is written) and leave the real code unused',
      [verifies() - n0, codeRecords(), supa.otp.has(`signup:${NINA}`), supa.otp.has(`recovery:${NINA}`)], [0, 0, true, true]);

    /* a code of 7 or 9 digits has a good shape: the functions do not know which length the dashboard is set to, so it is tried (and counted) */
    const n1 = verifies();
    const odd = [answer(await call(confirm, 'POST', { email: NINA, code: '0482713', password: PASSWORD })), answer(await call(resetFinish, 'POST', { email: NINA, code: '048271395', password: 'a password for shapes' }))];
    check('...but a code of 7 or 9 digits has a good shape: it is tried at Supabase and counted, and refused only because it is wrong',
      [[...new Set(odd)], verifies() - n1, blobs.read('auth-ratelimit', `rl/code/${crypto.createHash('sha256').update(NINA).digest('hex').slice(0, 32)}`).count],
      [[answer({ status: 400, data: REFUSED, cookie: null })], 2, 2]);
    /* a spaced paste is the page's to clean up: the server takes the trimmed code only */
    const NICO = 'nico-trim@example.test';
    SECRETS.push(NICO);
    addUser(NICO, PASSWORD).unconfirmed = true;
    supa.otp.set(`signup:${NICO}`, '0482713950');
    const trimmed = await call(confirm, 'POST', { email: NICO, code: '  0482713950 \t', password: PASSWORD });
    check('...and a code with spaces only around it is trimmed and works', [trimmed.status, trimmed.data.status], [200, 'signed-in']);
    clear();
  }

  /* ---- the code count is strict (since 2026-11-25): it fails closed ---- */
  {
    const LEO = 'leo@example.test', LEO_CODE = '246810';
    SECRETS.push(LEO, LEO_CODE);
    addUser(LEO, PASSWORD);
    supa.otp.set(`signup:${LEO}`, LEO_CODE);
    const REFUSED = { error: 'code-refused', message: 'That code is wrong or has expired. Check the newest email. After five tries, wait an hour.' };
    const answer = x => JSON.stringify([x.status, x.data, x.cookie]);
    const verifies = () => supa.calls.filter(c => c.path === '/auth/v1/verify' && c.body && c.body.token !== undefined).length;
    /* The throttle store, with some of its calls replaced; every getStore() asks blobs.getStore. */
    const realGetStore = blobs.getStore;
    const breaking = how => {
      blobs.getStore = o => {
        const s = realGetStore(o);
        return (typeof o === 'string' ? o : o.name) === 'auth-ratelimit' ? { ...s, ...how(s) } : s;
      };
    };
    const restore = () => { blobs.getStore = realGetStore; };
    const refuse = async () => { throw new Error('stand-in: refused'); };
    const leoKey = `rl/code/${crypto.createHash('sha256').update(LEO).digest('hex').slice(0, 32)}`;

    breaking(() => ({ get: refuse, getWithMetadata: refuse }));
    let n = verifies();
    r = await call(confirm, 'POST', { email: LEO, code: LEO_CODE, password: PASSWORD });
    restore();
    check('strict count: a throttle store whose read throws refuses the code try with the one answer, and Supabase is not asked',
      [answer(r), verifies() - n, supa.otp.has(`signup:${LEO}`)], [answer({ status: 400, data: REFUSED, cookie: null }), 0, true]);

    breaking(() => ({ set: refuse, setJSON: refuse }));
    n = verifies();
    r = await call(resetFinish, 'POST', { email: LEO, code: LEO_CODE, password: 'a strict-count password' });
    restore();
    check('strict count: a throttle store whose write throws refuses the try the same way, and Supabase is not asked',
      [answer(r), verifies() - n, blobs.keys('auth-ratelimit').includes(leoKey)], [answer({ status: 400, data: REFUSED, cookie: null }), 0, false]);

    /* Two tries that both read the record before either writes: the second
       write finds the first one's etag (or, with no record, the first one's
       record) and is refused. */
    const req = body => new Request('https://nose-app.com/.netlify/functions/x',
      { method: 'POST', headers: { 'content-type': 'application/json', 'sec-fetch-site': 'same-origin' }, body: JSON.stringify(body) });
    const race = async () => {
      const waiting = [];
      breaking(s => ({
        async getWithMetadata(k, o) {
          const got = await s.getWithMetadata(k, o);
          await new Promise(go => { waiting.push(go); if (waiting.length >= 2) waiting.forEach(f => f()); });
          return got;
        },
      }));
      const at = verifies();
      const raced = await quietly(() => Promise.all([confirm(req({ email: LEO, code: '111111', password: PASSWORD })), confirm(req({ email: LEO, code: '222222', password: PASSWORD }))]));
      restore();
      logged.push(...raced.lines);
      const bodies = await Promise.all(raced.value.map(x => x.json()));
      return [raced.value.map(x => x.status), bodies.every(b => JSON.stringify(b) === JSON.stringify(REFUSED)), verifies() - at];
    };
    check('strict count: two tries that read no record at once - exactly one is counted and reaches Supabase (onlyIfNew)',
      [...await race(), blobs.read('auth-ratelimit', leoKey).count], [[400, 400], true, 1, 1]);
    check('strict count: two tries that read the same record at once - exactly one is counted and reaches Supabase (onlyIfMatch)',
      [...await race(), blobs.read('auth-ratelimit', leoKey).count], [[400, 400], true, 1, 2]);
    /* An ended window's record is replaced on its etag. */
    const rl = blobs.stores.get('auth-ratelimit');
    rl.get(leoKey).text = JSON.stringify({ start: Date.now() - 3601e3, count: 5 });
    n = verifies();
    r = await call(confirm, 'POST', { email: LEO, code: LEO_CODE, password: PASSWORD });
    check('strict count: a record whose hour has ended starts the count again, and the right code signs in',
      [r.status, r.data, verifies() - n, blobs.read('auth-ratelimit', leoKey).count], [200, { status: 'signed-in' }, 1, 1]);

    breaking(() => ({ get: refuse, getWithMetadata: refuse, set: refuse, setJSON: refuse }));
    if (blobs.stores.has('auth-ratelimit')) blobs.stores.get('auth-ratelimit').clear();
    r = await call(login, 'POST', { email: LEO, password: PASSWORD });
    restore();
    check('login still fails open: with a throttle store that throws on read and write, a good password signs in',
      [r.status, r.data.status, /^nose_session=/.test(r.cookie || '')], [200, 'signed-in', true]);
    SECRETS.push('a strict-count password', '111111', '222222');

    /* The whole site's count of code tries (since 2026-11-25; an alert at 100 and a stop at 2000 an hour since 2026-12-14). */
    /* The stop is 2000 only when the owner has verified the dashboard's code length (NOSE_CODE_LENGTH_VERIFIED >= 8); otherwise 300. */
    process.env.NOSE_CODE_LENGTH_VERIFIED = '8';
    const MIA = 'mia@example.test', MIA_CODE = '135791';
    SECRETS.push(MIA, MIA_CODE);
    addUser(MIA, PASSWORD);
    supa.otp.set(`signup:${MIA}`, MIA_CODE);
    const siteKey = `rl/codesite/${crypto.createHash('sha256').update('all').digest('hex').slice(0, 32)}`;
    // The store was emptied just above; one wrong try starts both counts.
    await call(confirm, 'POST', { email: MIA, code: '000000', password: PASSWORD });
    check('site count: a code try is counted once in one record for the whole site, holding no address',
      blobs.read('auth-ratelimit', siteKey), { start: blobs.read('auth-ratelimit', siteKey).start, count: 1 });
    const today = new Date().toISOString().slice(0, 10);
    const alerts = () => blobs.keys('ops-alerts');
    check('site count: 99 tries in the hour raise nothing', [alerts().length], [0]);
    rl.get(siteKey).text = JSON.stringify({ start: Date.now(), count: 99 });
    n = verifies();
    r = await call(confirm, 'POST', { email: MIA, code: MIA_CODE, password: PASSWORD });
    check('site count: the 100th try is let through (the right code signs in) and raises one alert, auth-spike, keyed by the UTC day',
      [r.status, alerts()], [200, ['auth-spike/' + today + '/codes']]);
    const alertRec = blobs.read('ops-alerts', 'auth-spike/' + today + '/codes');
    check('...the alert holds only a time and a count - the kind and label are its name - and no address or code', [Object.keys(alertRec).sort(), JSON.stringify(alertRec).includes('mia')], [['at', 'count'], false]);
    const ops = require(path.join(__dirname, '..', 'netlify/functions/lib/ops-alerts.js'));
    check('...and pendingAlerts says so', await ops.pendingAlerts(), { attention: true, kinds: ['auth-spike'] });
    rl.get(siteKey).text = JSON.stringify({ start: Date.now(), count: 1999 });
    addUser('quin@example.test', PASSWORD); supa.otp.set('signup:quin@example.test', '246801');
    r = await call(confirm, 'POST', { email: 'quin@example.test', code: '246801', password: PASSWORD });
    check('site count: the 2000th try is still let through', r.status, 200);
    addUser('vee@example.test', PASSWORD); supa.otp.set('signup:vee@example.test', '246802');
    n = verifies();
    r = await call(confirm, 'POST', { email: 'vee@example.test', code: '246802', password: PASSWORD });
    check('site count (safety valve): the 2001st try in the hour gets the one refusal and Supabase is not asked; a second alert key records the stop',
      [answer(r), verifies() - n, alerts().filter(k => k.endsWith('/codes-stop')).length], [answer({ status: 400, data: REFUSED, cookie: null }), 0, 1]);
    rl.get(siteKey).text = JSON.stringify({ start: Date.now() - 3601e3, count: 2000 });
    r = await call(confirm, 'POST', { email: 'vee@example.test', code: '246802', password: PASSWORD });
    check('site count: once its hour has ended, the right code signs in again',
      [r.status, blobs.read('auth-ratelimit', siteKey).count], [200, 1]);
    /* The stop follows the verified code length, and the alert is a threshold, not one exact count. */
    const auth = await import(require('url').pathToFileURL(path.join(ROOT, 'netlify/lib/auth.js')).href);
    check('site stop: 2000 only when NOSE_CODE_LENGTH_VERIFIED is a whole number of 8 or more; unset, empty, text, 7, 7.9, -8, 08x and a list are 300',
      [undefined, '', 'abc', '6', '7', '7.9', '-8', '8x', '8,9', '8', ' 8 ', '10', '99'].map(v => auth.siteStopAt(v === undefined ? {} : { NOSE_CODE_LENGTH_VERIFIED: v })),
      [300, 300, 300, 300, 300, 300, 300, 300, 300, 2000, 2000, 2000, 2000]);
    process.env.NOSE_CODE_LENGTH_VERIFIED = '6';
    rl.get(siteKey).text = JSON.stringify({ start: Date.now(), count: 299 });
    addUser('xan@example.test', PASSWORD); supa.otp.set('signup:xan@example.test', '246804');
    r = await call(confirm, 'POST', { email: 'xan@example.test', code: '246804', password: PASSWORD });
    check('site stop, length not verified (6): the 300th try in the hour is still let through', r.status, 200);
    n = verifies();
    addUser('yul@example.test', PASSWORD); supa.otp.set('signup:yul@example.test', '246805');
    r = await call(confirm, 'POST', { email: 'yul@example.test', code: '246805', password: PASSWORD });
    check('site stop, length not verified: the 301st try gets the one refusal and Supabase is not asked',
      [answer(r), verifies() - n], [answer({ status: 400, data: REFUSED, cookie: null }), 0]);
    delete process.env.NOSE_CODE_LENGTH_VERIFIED;
    rl.get(siteKey).text = JSON.stringify({ start: Date.now(), count: 300 });
    n = verifies();
    r = await call(confirm, 'POST', { email: 'yul@example.test', code: '246805', password: PASSWORD });
    check('site stop, variable not set: the same 301st try is refused', [r.status, verifies() - n], [400, 0]);
    process.env.NOSE_CODE_LENGTH_VERIFIED = '8';
    /* a lost write that skips the exact count of 100 must not skip the alert */
    blobs.stores.get('ops-alerts').clear(); ops._forgetRaised();
    rl.get(siteKey).text = JSON.stringify({ start: Date.now(), count: 100 });   // the next try counts 101
    addUser('zed@example.test', PASSWORD); supa.otp.set('signup:zed@example.test', '246806');
    r = await call(confirm, 'POST', { email: 'zed@example.test', code: '246806', password: PASSWORD });
    check('site alert: a count that passes 100 without ever being 100 (a lost write) still raises the alert',
      [r.status, alerts()], [200, ['auth-spike/' + today + '/codes']]);
    /* alerts never break a try: a store that refuses writes costs the alert only */
    const real = blobs.getStore;
    ops._forgetRaised();   // the real module remembers a raise for a minute: forget it so the throwing store is asked
    blobs.getStore = o => { if ((o.name || o) === 'ops-alerts') throw new Error('stand-in: no alert store'); return real(o); };
    rl.get(siteKey).text = JSON.stringify({ start: Date.now(), count: 99 });
    addUser('wyn@example.test', PASSWORD); supa.otp.set('signup:wyn@example.test', '246803');
    r = await call(confirm, 'POST', { email: 'wyn@example.test', code: '246803', password: PASSWORD });
    blobs.getStore = real;
    check('site count: an alert store that throws does not stop the try', r.status, 200);
    /* the count is not strict: parallel tries do not refuse each other */
    rl.get(siteKey).text = JSON.stringify({ start: Date.now(), count: 10 });
    /* quietly() swaps console and does not nest: put it back by hand after a parallel burst */
    const keepConsole = { ...console };
    const par = await Promise.all(Array.from({ length: 30 }, (_, k) => { addUser(`par${k}@example.test`, PASSWORD); supa.otp.set(`signup:par${k}@example.test`, '135792'); return call(confirm, 'POST', { email: `par${k}@example.test`, code: '135792', password: PASSWORD }); }));
    Object.assign(console, keepConsole);
    check('site count: 30 real people at the same moment all get in (no refusal from a lost write on the shared record)',
      par.filter(x => x.status === 200).length, 30);
  }

  /* ---- a code sets the password typed with it (2026-12-07) ---- */
  {
    const clear = () => { if (blobs.stores.has('auth-ratelimit')) blobs.stores.get('auth-ratelimit').clear(); };
    const NED = 'ned@example.test', NED_CODE = '192837', FIRST = 'the first password given', OWN = 'the password they typed';
    SECRETS.push(NED, NED_CODE, FIRST, OWN);
    const at = () => supa.calls.length;
    const since = i => supa.calls.slice(i).map(c => `${c.method} ${c.path}`);
    const signedIn = async c => (await call(me, 'GET', undefined, c)).data.signedIn;
    const loginStatus = async (email, password) => (await call(login, 'POST', { email, password })).status;
    const from = logged.length;
    clear();

    supa.otp.set(`signup:${NED}`, NED_CODE);
    await call(signup, 'POST', { email: NED, password: FIRST, ageAttested: true });
    await call(signup, 'POST', { email: NED, password: OWN, ageAttested: true });
    check('the stand-in keeps the first password given for an address not yet confirmed', supa.users.get(NED).password, FIRST);

    let i = at();
    const none = [await call(confirm, 'POST', { email: NED, code: NED_CODE }), await call(confirm, 'POST', { email: NED, code: NED_CODE, password: 'short' })];
    check('a code with no password, or a short one, is refused before the count and Supabase, and is not used up',
      [none.map(x => [x.status, x.data.error, x.cookie]), since(i), supa.otp.has(`signup:${NED}`), blobs.keys('auth-ratelimit').filter(k => k.startsWith('rl/code/')).length],
      [[[400, 'password-needed', null], [400, 'password-needed', null]], [], true, 0]);

    i = at();
    let x = await call(confirm, 'POST', { email: NED, code: NED_CODE, password: OWN });
    const mine = `nose_session=${sessionOf(x)}`;
    check('the password typed with the code is set on the account, and the person signed in',
      [x.status, x.data, since(i), await signedIn(mine)],
      [200, { status: 'signed-in' }, ['POST /auth/v1/verify', 'POST /auth/v1/token?grant_type=password', 'PUT /auth/v1/user', 'POST /auth/v1/logout?scope=global'], true]);
    check('...that password signs in afterwards, and the first one does not',
      [await loginStatus(NED, OWN), await loginStatus(NED, FIRST)], [200, 400]);

    /* A session the account held before the code was confirmed is ended. */
    const OLA = 'ola@example.test';
    SECRETS.push(OLA);
    addUser(OLA, FIRST);
    clear();
    const earlier = `nose_session=${sessionOf(await call(login, 'POST', { email: OLA, password: FIRST }))}`;
    const wasIn = await signedIn(earlier);
    supa.otp.set(`signup:${OLA}`, NED_CODE);
    x = await call(confirm, 'POST', { email: OLA, code: NED_CODE, password: OWN });
    check('...and every session the account held before is ended', [wasIn, x.status, await signedIn(earlier)], [true, 200, false]);

    /* Supabase may refuse the change (its "require current password" setting). */
    const PIA = 'pia@example.test';
    SECRETS.push(PIA);
    addUser(PIA, FIRST).unconfirmed = true;
    supa.otp.set(`signup:${PIA}`, NED_CODE);
    supa.failPassword = true;
    x = await call(confirm, 'POST', { email: PIA, code: NED_CODE, password: OWN });
    supa.failPassword = false;
    check('a password Supabase will not save signs nobody in, and says what to do',
      [x.status, x.data, x.cookie, blobs.keys('auth-sessions').filter(k => k.startsWith(`by-user/${supa.users.get(PIA).id}/`)).length],
      [400, { error: 'password-not-saved', message: 'Your address is confirmed, but your password was not saved. Use “Forgot password” to set it.' }, null, 0]);

    /* The sign-in refused for another reason, the password already theirs. */
    const QUIN = 'quin@example.test';
    SECRETS.push(QUIN);
    addUser(QUIN, OWN).unconfirmed = true;
    supa.otp.set(`signup:${QUIN}`, NED_CODE);
    supa.failGrant = true;
    x = await call(confirm, 'POST', { email: QUIN, code: NED_CODE, password: OWN });
    supa.failGrant = false;
    check('when the sign-in cannot be tried and Supabase says the password is the same, they are signed in',
      [x.status, x.data], [200, { status: 'signed-in' }]);
    check('no console line from these holds an address, the code or a password',
      logged.slice(from).filter(l => SECRETS.some(s => l.includes(s))), []);
    clear();
  }

  /* ---- auth-reset ---- */
  const RESET = { status: 'submitted', message: 'If that address has an account, an email with a code is on its way.' };
  const known = await call(reset, 'POST', { email: ALICE });
  const unknown = await call(reset, 'POST', { email: 'nobody@example.test' });
  const malformed = await call(reset, 'POST', { email: 'not-an-address' });
  check('reset: the reply is the same whether the address exists, does not, or is not an address',
    [[known.status, known.data, known.cookie], [unknown.status, unknown.data, unknown.cookie], [malformed.status, malformed.data, malformed.cookie]],
    [[200, RESET, null], [200, RESET, null], [200, RESET, null]]);
  const resets = [];
  for (let i = 0; i < 3; i++) resets.push((await call(reset, 'POST', { email: ALICE })).data);
  check('reset: ...and after the hourly limit of three', resets, [RESET, RESET, RESET]);
  check('reset: Supabase was asked three times for that address, not six',
    supa.calls.filter(c => c.path.startsWith('/auth/v1/recover') && c.body.email === ALICE).length, 3);
  check('reset: the link Supabase sends comes back to /account/reset/ (since 2026-11-15)',
    supa.calls.filter(c => c.path.startsWith('/auth/v1/recover')).every(c => c.path === '/auth/v1/recover?redirect_to=https%3A%2F%2Fnose-app.com%2Faccount%2Freset%2F'), true);

  /* ---- account-delete ---- */
  r = await call(accountDelete, 'POST', { confirm: 'DELETE' });
  check('account-delete: 401 without a session', [r.status, r.data], [401, { error: 'unauthenticated' }]);
  r = await call(accountDelete, 'POST', { confirm: 'delete' }, alice);
  check('account-delete: refused without confirm "DELETE", and nothing removed',
    [r.status, r.data.error, blobs.keys('palates').length, supa.users.has(ALICE)], [400, 'confirmation-required', 1, true]);

  /* each step failing in turn, on a user made for it */
  const PARTIAL = 'Some data could not be removed. Contact us and we will finish it manually.';
  async function failing(step, arm, disarm) {
    const email = `${step}@example.test`;
    SECRETS.push(email);
    const user = addUser(email, PASSWORD);
    const cookie = await signIn(email);
    await call(palate, 'PUT', { profiles: [jar] }, cookie);
    arm();
    const out = await call(accountDelete, 'POST', { confirm: 'DELETE' }, cookie);
    disarm();
    return { out, user };
  }
  let f = await failing('palate', () => blobs.failDelete.add('palates'), () => blobs.failDelete.delete('palates'));
  check('account-delete: the palate step failing is 500 "partial", naming palate, the cookie cleared - and the other two steps still ran',
    [f.out.status, f.out.data, f.out.cookie, sessions().filter(k => k.includes(f.user.id)), !!byId(f.user.id)],
    [500, { status: 'partial', failed: ['palate'], message: PARTIAL }, CLEARED, [], false]);
  f = await failing('sessions', () => blobs.failList.add('auth-sessions'), () => blobs.failList.delete('auth-sessions'));
  check('account-delete: the sessions cannot be listed - 500 "partial", naming sessions, the cookie cleared',
    [f.out.status, f.out.data, f.out.cookie, blobs.keys('palates').includes(`palates/${f.user.id}`), !!byId(f.user.id)],
    [500, { status: 'partial', failed: ['sessions'], message: PARTIAL }, CLEARED, false, false]);
  {
    let heal;
    f = await failing('partial-sessions', () => { heal = breakStore('auth-sessions', { delete: (real, key) => (key.startsWith('sessions/') ? refuse() : real(key)) }); }, () => heal());
    check('account-delete: a session record that cannot be deleted - 500 "partial", naming sessions, the cookie cleared',
      [f.out.status, f.out.data, f.out.cookie], [500, { status: 'partial', failed: ['sessions'], message: PARTIAL }, CLEARED]);
  }
  f = await failing('identity', () => { supa.failDelete = true; }, () => { supa.failDelete = false; });
  check('account-delete: Supabase refusing the delete is 500 "partial", naming identity, the cookie cleared',
    [f.out.status, f.out.data, f.out.cookie], [500, { status: 'partial', failed: ['identity'], message: PARTIAL }, CLEARED]);

  const before = { blobs: blobs.calls.length, supa: supa.calls.length };
  const alice2 = await signIn(ALICE);
  const at = { blobs: blobs.calls.length, supa: supa.calls.length };
  r = await call(accountDelete, 'POST', { confirm: 'DELETE' }, alice);
  const steps = blobs.calls.slice(at.blobs).filter(c => c[0] === 'delete' || c[0] === 'list').map(c => `${c[0]} ${c[1]}`);
  check('account-delete: deleted, the cookie cleared', [r.status, r.data, r.cookie], [200, { status: 'deleted' }, CLEARED]);
  check('account-delete: the order is palate, then sessions, then identity, then the address\'s four throttle records',
    [steps[0], steps[1], steps.slice(2, -4).every(s => s === 'delete auth-sessions'), steps.slice(-4), supa.calls.slice(at.supa).map(c => `${c.method} ${c.path}`)],
    ['delete palates', 'list auth-sessions', true, Array(4).fill('delete auth-ratelimit'), [`DELETE /auth/v1/admin/users/${aliceUser}`]]);
  check('account-delete: the address\'s login throttle record is gone',
    blobs.keys('auth-ratelimit').includes(`rl/login/${require('crypto').createHash('sha256').update(ALICE).digest('hex').slice(0, 32)}`), false);
  check('account-delete: the palate, every session on every device and the identity are gone; another user\'s are not',
    [blobs.keys('palates').includes(`palates/${aliceUser}`), sessions().filter(k => k.includes(aliceUser)), supa.users.has(ALICE),
      (await call(me, 'GET', undefined, alice2)).data, (await call(me, 'GET', undefined, bobCookie)).data.signedIn],
    [false, [], false, SIGNED_OUT, true]);
  check('(the run made its calls)', before.blobs > 0 && before.supa > 0, true);

  /* ---- privacy ---- */
  check('no console line holds an email address or a password',
    logged.filter(line => SECRETS.some(s => line.includes(s)) || /@example\.test/.test(line)), []);
  check('the functions did write console lines for this to read', logged.length >= 8, true);
  const dir = path.join(ROOT, 'netlify/functions');
  const readers = fs.readdirSync(dir).filter(f => f.endsWith('.js'))
    .filter(f => /readCookie|headers\.get\(\s*['"]cookie['"]\s*\)|COOKIE_NAME/.test(fs.readFileSync(path.join(dir, f), 'utf8')));
  check('no function reads the session cookie except through readSession', readers, []);
  check('every store the account functions opened is strongly consistent',
    blobs.opened.filter(o => o.consistency !== 'strong').map(o => o.name), []);
  check('every request went to Supabase\'s auth API, with the service key',
    supa.calls.every(c => c.host === 'supabase.test' && c.path.startsWith('/auth/v1/') && c.headers.apikey === 'service-key-for-the-test'), true);

  /* ---- the two keys (security audit item 10, since 2026-11-16) ---- */
  {
    process.env.SUPABASE_PUBLISHABLE_KEY = 'publishable-key-for-the-test';
    const FAY = 'fay@example.test';
    SECRETS.push(FAY);
    const at = supa.calls.length;
    await call(signup, 'POST', { email: FAY, password: PASSWORD, ageAttested: true });
    addUser(FAY, PASSWORD);   // the stand-in's sign-up route keeps no user since the call gained redirect_to
    await call(reset, 'POST', { email: FAY });
    supa.otp.set(`signup:${FAY}`, '90817263');
    /* a confirmation ends the account's earlier sessions and signs the person in: that is the cookie used below */
    const fay = `nose_session=${sessionOf(await call(confirm, 'POST', { email: FAY, code: '90817263', password: PASSWORD }))}`;
    await call(me, 'GET', undefined, fay);
    await call(accountDelete, 'POST', { confirm: 'DELETE' }, fay);
    const made = supa.calls.slice(at);
    const admin = made.filter(c => c.path.startsWith('/auth/v1/admin/')), open = made.filter(c => !c.path.startsWith('/auth/v1/admin/'));
    check('with a publishable key set: sign-up, sign-in, reset, a code\'s check and its logout carry it, never the service key',
      [open.length >= 5, open.filter(c => c.headers.apikey !== 'publishable-key-for-the-test' || c.headers.authorization.includes('service-key')).map(c => c.path)], [true, []]);
    check('...and only /admin/ calls carry the service key',
      [admin.length >= 1, admin.filter(c => c.headers.apikey !== 'service-key-for-the-test' || c.headers.authorization !== 'Bearer service-key-for-the-test').map(c => c.path)], [true, []]);
    delete process.env.SUPABASE_PUBLISHABLE_KEY;
  }

  /* ---- a keyed throttle fingerprint (security audit item 14, since 2026-11-16) ---- */
  {
    const crypto2 = require('crypto');
    const GUS = 'gus@example.test';
    SECRETS.push(GUS);
    addUser(GUS, PASSWORD);
    const plain = `rl/login/${crypto2.createHash('sha256').update(GUS).digest('hex').slice(0, 32)}`;
    const gus0 = await signIn(GUS);
    check('with no secret set, the throttle record is under the plain SHA-256, as before', blobs.keys('auth-ratelimit').includes(plain), true);
    process.env.NOSE_THROTTLE_SECRET = 'a-secret-for-the-test';
    const keyed = `rl/login/${crypto2.createHmac('sha256', 'a-secret-for-the-test').update(GUS).digest('hex').slice(0, 32)}`;
    const gus = await signIn(GUS);
    check('with a secret set, the record is under the keyed fingerprint, which is not the plain one',
      [blobs.keys('auth-ratelimit').includes(keyed), keyed !== plain], [true, true]);
    const tries = [];
    for (let i = 0; i < 9; i++) tries.push((await call(login, 'POST', { email: GUS, password: 'wrong password!' })).status);
    check('...and the throttle still counts: the window started again, and the ninth try inside it is 429', tries.at(-1), 429);
    r = await call(accountDelete, 'POST', { confirm: 'DELETE' }, gus);
    check('deleting the account deletes the address\'s records under both fingerprints',
      [r.status, blobs.keys('auth-ratelimit').includes(keyed), blobs.keys('auth-ratelimit').includes(plain)], [200, false, false]);
    delete process.env.NOSE_THROTTLE_SECRET;
    void gus0;
  }

  /* ---- odd field types and failing requests (since 2026-12-07) ---- */
  {
    const HOSTILE = { toString: 1, valueOf: 1 };   // String() and Number() throw on it
    const kinds = [];
    for (const [fn, body] of [[signup, { email: HOSTILE, password: PASSWORD, ageAttested: true }], [login, { email: HOSTILE, password: PASSWORD }],
      [reset, { email: HOSTILE }], [confirm, { email: HOSTILE, code: '123456', password: PASSWORD }],
      [resetFinish, { email: HOSTILE, code: '123456', password: PASSWORD }]]) kinds.push((await call(fn, 'POST', body)).status);
    check('an address that is not a string is answered like any bad address, never a crash', kinds, [400, 400, 200, 400, 400]);

    const HUGO = 'hugo@example.test';
    SECRETS.push(HUGO);
    addUser(HUGO, PASSWORD);
    const hugo = await signIn(HUGO);
    let saved = await call(palate, 'PUT', { profiles: [{ name: 'jar', terps: { limonene: HOSTILE, myrcene: '2', linalool: [], pinene: true, humulene: 1, ocimene: null } }] }, hugo);
    const kept = (await call(palate, 'GET', undefined, hugo)).data.profiles[0].terps;
    check('a terpene value that is not a number or a string of one is dropped; null stays 0', [saved.status, kept], [200, { myrcene: 2, humulene: 1, ocimene: 0 }]);

    /* fetch's message quotes a header value it refuses, and the headers carry keys. */
    const realFetch = globalThis.fetch;
    globalThis.fetch = async () => { throw new TypeError('Headers.append: "a-key-that-must-not-be-logged" is an invalid header value.'); };
    const down = await call(login, 'POST', { email: HUGO, password: PASSWORD });
    globalThis.fetch = realFetch;
    check('a request that fails is logged by its kind, never its message',
      [down.status, down.lines.some(l => l.includes('TypeError')), down.lines.some(l => l.includes('must-not-be-logged'))], [503, true, false]);
  }

  /* ---- a password Supabase refuses (since 2026-12-08) ---- */
  {
    const LEAKED = 'password-from-a-breach';
    const BREACH = 'That password has appeared in a known data breach. Choose a different one.';
    const NEW = 'rae@example.test', WAITING = 'sol@example.test', HELD = 'tess@example.test';
    SECRETS.push(NEW, WAITING, HELD, LEAKED);
    addUser(WAITING, PASSWORD).unconfirmed = true;
    addUser(HELD, PASSWORD);
    supa.breached.add(LEAKED);
    const answers = [];
    for (const email of [NEW, WAITING, HELD]) {
      const x = await call(signup, 'POST', { email, password: LEAKED, ageAttested: true });
      answers.push(JSON.stringify([x.status, x.data, x.cookie]));
    }
    check('signup: a breached password is said so, in the same words for a new, an unconfirmed and a confirmed address',
      [...new Set(answers)], [JSON.stringify([400, { error: 'bad-password', message: BREACH }, null])]);
    check('...and no account was made', supa.users.has(NEW), false);

    const realFetch = globalThis.fetch;
    globalThis.fetch = async () => reply(422, { code: 'weak_password', message: 'too short', weak_password: { reasons: ['length'] } });
    const short = await call(signup, 'POST', { email: 'uma@example.test', password: PASSWORD, ageAttested: true });
    globalThis.fetch = async () => reply(500, { error_code: 'unexpected_failure' });
    const other = await call(signup, 'POST', { email: 'vic@example.test', password: PASSWORD, ageAttested: true });
    globalThis.fetch = realFetch;
    check('signup: another weakness, in Supabase\'s newer shape, gets the plain refusal; any other failure stays neutral',
      [short.status, short.data.message, other.status, other.data.status],
      [400, 'That password was refused. Choose a different one, at least 10 characters.', 200, 'submitted']);

    const OLD = 'wen@example.test';
    SECRETS.push(OLD);
    addUser(OLD, LEAKED);
    if (blobs.stores.has('auth-ratelimit')) blobs.stores.get('auth-ratelimit').clear();
    const signedIn = await call(login, 'POST', { email: OLD, password: LEAKED });
    check('sign-in: an account whose password was later breached still signs in', [signedIn.status, Boolean(sessionOf(signedIn))], [200, true]);

    supa.otp.set(`recovery:${HELD}`, '614207');
    SECRETS.push('614207');
    const byCode = await call(resetFinish, 'POST', { email: HELD, code: '614207', password: LEAKED });
    check('reset by code: a breached password is refused, and the person is told the code is used up',
      [byCode.status, byCode.data, supa.users.get(HELD).password === PASSWORD, supa.otp.has(`recovery:${HELD}`)],
      [400, { error: 'bad-password', message: `${BREACH} Your password is unchanged, and that code is now used up. Ask for a new one on the account page (“Forgot password”).` }, true, false]);

    SECRETS.push('nobody leaked');
    check('no console line from these holds an address, a code or a password',
      logged.filter(l => [NEW, WAITING, HELD, OLD, LEAKED, '614207', 'nobody leaked'].some(v => l.includes(v))), []);
    supa.breached.clear();
  }

  /* ---- email links carry the code (since 2026-12-14) ------------------ */
  {
    /* The links in the emails point at /account/confirmed/#code=<code> and
       /account/reset/#code=<code>. The page asks for the address and the
       password and sends { email, code, password }: the request a typed code
       makes, through the same per-address count, and nothing else. The
       token_hash path, and the count of links for the whole site (which anyone
       could use up for everybody, 2026-12-08), are gone. */
    const clear = () => { if (blobs.stores.has('auth-ratelimit')) blobs.stores.get('auth-ratelimit').clear(); };
    const REFUSED = answer0({ status: 400, data: { error: 'code-refused', message: 'That code is wrong or has expired. Check the newest email. After five tries, wait an hour.' }, cookie: null });
    const verifyCalls = () => supa.calls.filter(c => c.path.startsWith('/auth/v1/verify')).length;
    const authLib = await import(require('url').pathToFileURL(path.join(ROOT, 'netlify/lib/auth.js')).href);
    check('the link count is gone from lib/auth.js: no linkTryAllowed, no TOKEN_HASH, no "linksite" bucket',
      [typeof authLib.linkTryAllowed, typeof authLib.TOKEN_HASH, Object.keys(authLib.THROTTLE_BUCKETS)], ['undefined', 'undefined', ['login', 'signup', 'reset', 'code', 'codesite']]);
    const everySource = ['netlify/lib/auth.js', ...fs.readdirSync(path.join(ROOT, 'netlify/functions')).filter(f => f.endsWith('.js')).map(f => 'netlify/functions/' + f)];
    const sentHash = everySource.filter(f => /token_hash\s*:|linkTryAllowed|TOKEN_HASH|linksite/.test(fs.readFileSync(path.join(ROOT, f), 'utf8')));
    check('...and no function sends a token_hash to Supabase or names the link count (a token_hash is only read, to be refused)', sentHash, []);
    const pageJs = fs.readdirSync(path.join(ROOT, 'js')).filter(f => /^account\.[0-9a-f]{8}\.js$/.test(f));
    const pageSrc = fs.readFileSync(path.join(ROOT, 'js', pageJs[0]), 'utf8');
    check('...and the account bundle sends no token_hash or access_token in any request body (it reads them from an older link only to say so)',
      [pageJs.length, /token_hash\s*:|access_token\s*:/.test(pageSrc), /post\([^)]*(token_hash|access_token)/.test(pageSrc)], [1, false, false]);

    /* The order that keeps a stranger's spending of an address's five tries to the tries that matter:
       what is cheap to check is checked first, and a refused body spends nothing. */
    clear();
    const ORDER = 'order@example.test';
    SECRETS.push(ORDER);
    addUser(ORDER, PASSWORD);
    const at0 = supa.calls.length;
    const refusedFree = [];
    for (const b of [
      { email: 'not-an-address', code: '12345678', password: PASSWORD },      // no address
      { email: ORDER, code: '1234567', password: 'short' },                // short password, code of a good shape
      { email: ORDER, code: '1234567890123', password: PASSWORD },          // a code of 13 digits
      { email: ORDER, code: '12 345 678', password: PASSWORD },             // a space inside
      { email: ORDER, password: PASSWORD },                                   // no code
      { code: '12345678', password: PASSWORD },                               // no address
    ]) {
      refusedFree.push((await call(confirm, 'POST', b)).status, (await call(resetFinish, 'POST', b)).status);
    }
    check('order: a body with no address, a wrong-shaped code, a short password or none is refused by confirm and by reset-finish before any count is spent and before Supabase is asked',
      [refusedFree.every(c => c === 400), supa.calls.length - at0, blobs.keys('auth-ratelimit').length], [true, 0, 0]);
    clear();

    /* 1000 made-up token_hash bodies */
    clear();
    const at = supa.calls.length;
    const confirmAnswers = new Set(), resetAnswers = new Set();
    for (let i = 0; i < 1000; i++) {
      const hash = (i % 2 ? 'e' : 'f').repeat(40) + String(i).padStart(16, '0');
      if (i % 2) confirmAnswers.add(JSON.stringify((await call(confirm, 'POST', { token_hash: hash })).data));
      else resetAnswers.add(JSON.stringify((await call(resetFinish, 'POST', { token_hash: hash, password: 'a link-flood password' })).data));
    }
    check('1000 made-up token_hash bodies: each is refused with the one plain sentence, none reaches Supabase, none is counted anywhere',
      [confirmAnswers.size, resetAnswers.size, supa.calls.length - at, blobs.keys('auth-ratelimit').length], [1, 1, 0, 0]);

    /* ...and a real person's sign-up confirmation and recovery still work (8-digit codes: the length the dashboard is to be set to) */
    const REAL = 'real-person@example.test', REAL_PW = 'the real person password';
    SECRETS.push(REAL, REAL_PW, 'the new real password', '73920418', '20481937');
    addUser(REAL, REAL_PW).unconfirmed = true;
    supa.otp.set(`signup:${REAL}`, '73920418');
    let x = await call(confirm, 'POST', { email: REAL, code: '73920418', password: REAL_PW });
    check('after that flood, a real person\'s sign-up confirmation (the request the link page sends) works', [x.status, x.data, /^nose_session=/.test(x.cookie || '')], [200, { status: 'signed-in' }, true]);
    supa.otp.set(`recovery:${REAL}`, '20481937');
    x = await call(resetFinish, 'POST', { email: REAL, code: '20481937', password: 'the new real password' });
    check('...and so does a recovery', [x.status, x.data.status], [200, 'password-set']);

    /* an address with a plus or other special characters: typed, so it arrives byte for byte */
    const PLUS = ['kim+nose@example.test', "o'brien+x.y@example.test"];
    const plusResults = [];
    for (const who of PLUS) {
      SECRETS.push(who);
      addUser(who, REAL_PW).unconfirmed = true;
      supa.otp.set(`signup:${who}`, '55512344');
      supa.otp.set(`recovery:${who}`, '55512344');
      const a = await call(confirm, 'POST', { email: ` ${who.toUpperCase()} `, code: '55512344', password: REAL_PW });
      const b = await call(resetFinish, 'POST', { email: who, code: '55512344', password: 'the new real password' });
      plusResults.push([a.status, b.status, supa.calls.filter(c => c.path === '/auth/v1/verify').at(-1).body.email === who]);
    }
    check('an address with a "+" or an apostrophe (typed on the page, never read from a URL) confirms and resets, and reaches Supabase as typed (lower-cased)',
      plusResults, [[200, 200, true], [200, 200, true]]);
    check('...whereas reading it back from a URL would lose the plus: URLSearchParams turns "+" into a space (why the address is not in the link)',
      [new URLSearchParams('email=kim+nose@example.test').get('email'), new URLSearchParams('email=' + encodeURIComponent('kim+nose@example.test')).get('email')], ['kim nose@example.test', 'kim+nose@example.test']);

    /* 400 made-up typed codes from 100 invented addresses: the whole site's count */
    clear();
    if (blobs.stores.has('ops-alerts')) blobs.stores.get('ops-alerts').clear();
    require(path.join(__dirname, '..', 'netlify/functions/lib/ops-alerts.js'))._forgetRaised();
    const WHEN = verifyCalls();
    for (let a = 0; a < 100; a++) for (let i = 0; i < 4; i++) await call(confirm, 'POST', { email: `invented${a}@example.test`, code: String(1000000 + a * 4 + i).slice(1) + '0', password: REAL_PW });
    const reached = verifyCalls() - WHEN;
    supa.otp.set(`recovery:${REAL}`, '20481937');
    const n2 = verifyCalls();
    const afterFlood = await call(resetFinish, 'POST', { email: REAL, code: '20481937', password: 'another new real password' });
    check('400 made-up codes from 100 invented addresses: every one reaches Supabase (none is stopped by the site count) and raises the alert once',
      [reached, blobs.keys('ops-alerts').filter(k => k.startsWith('auth-spike/')).length], [400, 1]);
    check('...and a real person\'s right recovery code is accepted afterwards',
      [afterFlood.status, verifyCalls() - n2, supa.otp.has(`recovery:${REAL}`)], [200, 1, false]);
    supa.otp.delete(`recovery:${REAL}`);
    SECRETS.push('another new real password');
    clear();
  }

  /* ---- sign-in tells nobody who has an account (since 2026-12-08) ----- */
  {
    /* An unconfirmed address and a confirmed one answer a sign-in alike. */
    const NEWADDR = 'oda@example.test', MEMBER = 'pam@example.test', GUESS = 'a made-up probe password';
    SECRETS.push(NEWADDR, MEMBER, 'made-up probe');
    addUser(MEMBER, PASSWORD);
    if (blobs.stores.has('auth-ratelimit')) blobs.stores.get('auth-ratelimit').clear();
    await call(signup, 'POST', { email: NEWADDR, password: GUESS, ageAttested: true });
    await call(signup, 'POST', { email: MEMBER, password: GUESS, ageAttested: true });
    const a = await call(login, 'POST', { email: NEWADDR, password: GUESS });
    const b = await call(login, 'POST', { email: MEMBER, password: GUESS });
    check('sign-up then sign-in: an address that was free answers exactly like one that had an account',
      [supa.users.get(NEWADDR).unconfirmed, a.status, a.data, a.cookie, a.headers], [true, b.status, b.data, b.cookie, b.headers]);
    check('...and the sentence says what to do for someone who has not confirmed',
      [a.status, a.data.error, /not confirmed/.test(a.data.message), /Create account/.test(a.data.message)], [400, 'invalid-credentials', true, true]);

    /* What the sentence tells them to do ends signed in, with their own password. */
    await call(signup, 'POST', { email: NEWADDR, password: 'my own long password', ageAttested: true });
    supa.otp.set(`signup:${NEWADDR}`, '864209');
    SECRETS.push('own long password', '864209');
    const c = await call(confirm, 'POST', { email: NEWADDR, code: '864209', password: 'my own long password' });
    check('...pressing "Create account" again, then the code, signs them in', [c.status, c.data, /^nose_session=/.test(c.cookie || '')], [200, { status: 'signed-in' }, true]);
    check('...with the password they typed last, not the first one given',
      [(await call(login, 'POST', { email: NEWADDR, password: 'my own long password' })).status,
        (await call(login, 'POST', { email: NEWADDR, password: GUESS })).status], [200, 400]);
  }

  finished = true;
  if (failures) { console.log(`\naccounts: ${failures} failure${failures === 1 ? '' : 's'}`); process.exit(1); }
  console.log('\naccounts clean');
}
main().catch(e => { process.stderr.write(String(e && e.stack || e) + '\n'); process.exit(1); });
