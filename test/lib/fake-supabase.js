'use strict';
/* A stand-in for a Supabase project, for the offline tests of
 * scripts/supabase-check.js and scripts/staging-auth-harness.js: a real HTTP
 * server on 127.0.0.1 that answers as the public documentation and source
 * describe, so the scripts run through a real fetch. It is NOT Supabase. Every
 * answer is built from:
 *   - PostgREST's error shape {code, details, hint, message}, with PGRST106
 *     (schema not exposed, 406), PGRST205 (table not in the schema cache, 404)
 *     and PGRST202 (function not found, 404):
 *     https://docs.postgrest.org/en/stable/references/errors.html
 *   - the gateway's refusals {"message": ...} with 401, as the Kong routes in
 *     https://github.com/supabase/supabase (docker/volumes/api/kong.yml): the
 *     Auth routes need an apikey except /auth/v1/verify, the OpenAPI root is
 *     for the secret key only
 *   - GoTrue (github.com/supabase/auth, v2.199.0): /verify takes {type,
 *     token_hash} or {type, email, token} and answers 403 otp_expired for a
 *     wrong, used or expired token; GET /verify reads token and type and
 *     answers 303 with the result in the Location fragment; a token hash is
 *     the SHA-224 of address + code, in hex; one token per user and type; a
 *     per-user email interval of 60 seconds; the OTP length is a setting
 *     (6 to 10, default 6); /settings returns the Settings struct only.
 * Tokens, codes and keys here carry CANARY text so a test can look for them in
 * a script's output.
 */
const http = require('http');
const crypto = require('crypto');

const sha224 = s => crypto.createHash('sha224').update(s).digest('hex');
const NOSE_TABLES = {
  nose: ['batch_series', 'documents', 'extractions', 'latest_parses', 'parses', 'removals', 'reparse_runs', 'terpene_values', 'withheld'],
  b2b: ['batch_reads', 'batches', 'store_keys', 'stores'],
};

function createFake(options = {}) {
  const cfg = {
    publishableKey: 'sb_publishable_CANARYKEY0000000000001',
    secretKey: 'sb_secret_' + 'CANARYSECRET00000000001',
    exposedSchemas: ['public', 'graphql_public'],
    tables: { public: [], ...NOSE_TABLES },
    leaks: [],                  // 'schema.table': readable with the publishable key
    similarHint: false,         // a hint that names a table, on a made-up one
    bare401: false,             // every path answers a bare 401, whatever the key
    echoKey: true,              // a gateway refusal quotes the key it was sent
    listingForPublishable: false,
    listedPaths: ['/', '/documents'],
    buckets: [],
    graphqlPresent: false, graphqlIntrospection: false,
    dataApi: true, dataApiOffStyle: '404-json',   // or '503-text'
    otpLength: 6, otpExp: 3600, minPassword: 6, maxFrequencyMs: 60000,
    autoconfirm: false, disableSignup: false,
    keylessVerify: true, healthNeedsKey: true,
    acceptTokenAsKey: false, acceptTokenAsBearerNoKey: false,
    verifyLimit: 0,             // verify calls allowed per 5 minutes; 0 = no limit
    keyless: false,             // the gateway lets every request through with no key
    controlBlind: false,        // the made-up table with no profile gets a gateway-style 404, profile requests get the database answers
    oneTokenOnly: true,         // false: an older code still works after a newer one is issued
    reusable: false,            // true: a code can be used twice
    authDown: false,            // true: sign-in and /verify answer 503
    authNeedsDataApi: false,    // true: with the Data API off, the Auth routes fail too
    restBare401: false,         // the gateway refuses every /rest/v1 request, key or no key
    acceptZeroHash: false,      // /verify accepts an all-zero token_hash (a broken service)
    siteUrl: 'https://site.example/',
    extraSettings: { mailer_otp_length: 8, smtp_pass_hint: 'CANARYSETTING', secret_note: 'CANARYSETTING' },
    version: 'v2.199.0',
    ...options,
  };
  let clockOffset = 0;
  const now = () => Date.now() + clockOffset;
  const users = new Map();      // email -> user
  const sessions = new Map();   // access token -> { email, alive }
  const mailbox = [];           // what would have been emailed: { kind, email, code, hash }
  const minted = [];            // what generate_link made
  const calls = [];             // { method, path, headers: [names] }
  const verifyTimes = [];
  let server = null;
  let base = null;

  const send = (res, status, body, headers = {}) => {
    const text = body === undefined ? '' : typeof body === 'string' ? body : JSON.stringify(body);
    res.writeHead(status, { 'content-type': typeof body === 'string' ? 'text/plain' : 'application/json', ...headers });
    res.end(text);
  };
  const gw = (res, msg) => send(res, 401, { message: msg });
  const authErr = (res, status, error_code, msg, extra = {}) => send(res, status, { code: status, error_code, msg, ...extra });

  const newUser = (email, password, confirmed) => {
    const u = { id: crypto.randomUUID(), email, password, confirmed, confirmation: null, recovery: null, createdAt: new Date(now()).toISOString(), meta: {}, appMeta: {} };
    users.set(email, u);
    return u;
  };
  const makeSession = u => {
    const t = `CANARY-ACCESS-${crypto.randomBytes(12).toString('hex')}`;
    sessions.set(t, { email: u.email, alive: true });
    return t;
  };
  /* GoTrue's per-user interval (SMTP.MaxFrequency) on the sent-at time of the
     token's kind, then a fresh token that replaces the old one. */
  const issue = (u, kind, { checkInterval = true, emailIt = true } = {}) => {
    const slot = kind === 'signup' ? 'confirmation' : 'recovery';
    if (checkInterval && u[slot] && now() - u[slot].sentAt < cfg.maxFrequencyMs) return { limited: true };
    const code = String(crypto.randomInt(0, 10 ** cfg.otpLength)).padStart(cfg.otpLength, '0');
    const hash = sha224(u.email + code);
    if (!cfg.oneTokenOnly && u[slot]) (u.old = u.old || []).push({ slot, ...u[slot] });
    u[slot] = { hash, sentAt: now() };
    if (emailIt) mailbox.push({ kind, email: u.email, code, hash });
    return { code, hash };
  };
  const tokenSlot = (u, type) => {
    if (type === 'signup') return 'confirmation';
    if (type === 'recovery' || type === 'magiclink') return 'recovery';
    if (type === 'email') return u.confirmed ? 'recovery' : 'confirmation';
    return null;
  };
  const sessionJson = (u, access) => ({ access_token: access, token_type: 'bearer', expires_in: 3600, refresh_token: 'CANARY-REFRESH', user: { id: u.id, email: u.email } });

  /* Find the user a verify request names, and whether its token is good. */
  function checkVerify(p) {
    const types = ['signup', 'recovery', 'magiclink', 'email_change', 'invite', 'email'];
    if (!p.type || !types.includes(p.type)) return { status: 400, code: 'validation_failed' };
    const byHash = typeof p.token_hash === 'string' && p.token_hash;
    const byCode = typeof p.token === 'string' && p.token && typeof p.email === 'string';
    if ((byHash && (p.token || p.email)) || (!byHash && !byCode)) return { status: 400, code: 'validation_failed' };
    if (cfg.acceptZeroHash && p.token_hash === '0'.repeat(56)) { const first = users.values().next().value; if (first) return { ok: true, user: first }; }
    let user = null;
    let hash = byHash ? p.token_hash : sha224(String(p.email).toLowerCase() + p.token);
    if (byCode) user = users.get(String(p.email).toLowerCase()) || null;
    else for (const u of users.values()) { if ((u.confirmation && u.confirmation.hash === hash) || (u.recovery && u.recovery.hash === hash)) user = u; }
    const slot = user ? tokenSlot(user, p.type) : null;
    const tok = user && slot ? user[slot] : null;
    const olderHit = user && slot && !cfg.oneTokenOnly && (user.old || []).find(o => o.slot === slot && o.hash === hash && now() - o.sentAt <= cfg.otpExp * 1000);
    if (olderHit) { user.old = user.old.filter(o => o !== olderHit); if (slot === 'confirmation') user.confirmed = true; return { ok: true, user }; }
    if (!tok || tok.hash !== hash || now() - tok.sentAt > cfg.otpExp * 1000) return { status: 403, code: 'otp_expired' };
    if (!cfg.reusable) user[slot] = null;
    if (slot === 'confirmation') user.confirmed = true;
    return { ok: true, user };
  }

  async function handle(req, res) {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const raw = Buffer.concat(chunks).toString('utf8');
    let body = null;
    try { body = raw ? JSON.parse(raw) : null; } catch { body = null; }
    const url = new URL(req.url, 'http://x');
    const path = url.pathname;
    const method = req.method;
    calls.push({ method, path, query: url.search ? true : false, headers: Object.keys(req.headers) });
    const apikey = req.headers.apikey;
    const bearer = (/^Bearer (.+)$/.exec(req.headers.authorization || '') || [])[1];

    if (cfg.bare401) return gw(res, 'Invalid API key');

    /* ---- gateway ---- */
    const open = (path === '/auth/v1/verify' && cfg.keylessVerify) || (path === '/auth/v1/health' && !cfg.healthNeedsKey);
    let role = null;
    if (cfg.keyless) role = 'publishable';
    else if (!open) {
      if (!apikey) {
        const tokenAlone = cfg.acceptTokenAsBearerNoKey && path === '/auth/v1/user' && sessions.has(bearer);
        if (!tokenAlone) return gw(res, 'No API key found in request');
        role = 'token';
      } else if (apikey === cfg.publishableKey) role = 'publishable';
      else if (apikey === cfg.secretKey) role = 'secret';
      else if (cfg.acceptTokenAsKey && sessions.has(apikey)) role = 'token';
      else return gw(res, cfg.echoKey ? `Invalid API key: ${apikey}` : 'Invalid API key');
    }

    /* ---- Data API ---- */
    if (path === '/rest/v1/' || path.startsWith('/rest/v1/') || path.startsWith('/graphql/v1') || path.startsWith('/storage/v1/')) {
      if (!cfg.dataApi && !path.startsWith('/storage/v1/')) {
        return cfg.dataApiOffStyle === '503-text' ? send(res, 503, 'no healthy upstream') : send(res, 404, { message: 'Not Found' });
      }
      if (cfg.restBare401 && path.startsWith('/rest/v1/')) return gw(res, 'Invalid authentication credentials');
      if (path === '/rest/v1/') {
        if (role === 'secret' || (role === 'publishable' && cfg.listingForPublishable)) {
          const paths = {};
          for (const p of cfg.listedPaths) paths[p] = {};
          return send(res, 200, { swagger: '2.0', paths });
        }
        return gw(res, 'Invalid authentication credentials');
      }
      if (path.startsWith('/rest/v1/')) {
        const schema = req.headers[method === 'GET' ? 'accept-profile' : 'content-profile'] || 'public';
        if (!cfg.exposedSchemas.includes(schema)) {
          return send(res, 406, { code: 'PGRST106', details: null, hint: `Only the following schemas are exposed: ${cfg.exposedSchemas.join(', ')}`, message: `The schema must be one of the following: ${cfg.exposedSchemas.join(', ')}` });
        }
        const rest = path.slice('/rest/v1/'.length);
        if (cfg.controlBlind && !req.headers['accept-profile'] && !req.headers['content-profile']) return send(res, 404, { message: 'Not Found' });
        if (rest.startsWith('rpc/')) {
          return send(res, 404, { code: 'PGRST202', details: null, hint: null, message: `Could not find the function ${schema}.${rest.slice(4)}() in the schema cache` });
        }
        const exists = (cfg.tables[schema] || []).includes(rest);
        if (!exists) {
          return send(res, 404, { code: 'PGRST205', details: null, hint: cfg.similarHint ? "Perhaps you meant the table 'public.documents'" : null, message: `Could not find the table '${schema}.${rest}' in the schema cache` });
        }
        if (cfg.leaks.includes(`${schema}.${rest}`)) return send(res, 200, []);
        return send(res, 401, { code: '42501', details: null, hint: null, message: `permission denied for table ${rest}` });
      }
      if (path === '/storage/v1/bucket') return send(res, 200, cfg.buckets.map(name => ({ id: name, name, public: false })));
      if (path === '/graphql/v1') {
        if (!cfg.graphqlPresent) return send(res, 200, { errors: [{ message: 'function graphql.resolve does not exist' }] });
        const q = String(body && body.query || '');
        if (q.includes('__schema')) {
          return cfg.graphqlIntrospection
            ? send(res, 200, { data: { __schema: { queryType: { fields: [{ name: 'documentsCollection' }] } } } })
            : send(res, 200, { errors: [{ message: 'introspection is disabled' }] });
        }
        return send(res, 200, { data: { __typename: 'Query' } });
      }
      return send(res, 404, { message: 'Not Found' });
    }

    /* ---- Auth ---- */
    if (cfg.authDown && (path === '/auth/v1/token' || path === '/auth/v1/verify')) return send(res, 503, { message: 'upstream down' });
    if (cfg.authNeedsDataApi && !cfg.dataApi && (path === '/auth/v1/token' || path === '/auth/v1/recover')) return send(res, 500, { message: 'Internal Server Error' });
    if (path === '/auth/v1/health') return send(res, 200, { version: cfg.version, name: 'GoTrue', description: 'GoTrue is a user registration and authentication API' });
    if (path === '/auth/v1/settings') {
      const external = { email: true, phone: false, google: false, apple: false };
      return send(res, 200, { external, disable_signup: cfg.disableSignup, mailer_autoconfirm: cfg.autoconfirm, phone_autoconfirm: false, sms_provider: 'twilio', saml_enabled: false, saml_private_key_next_configured: false, passkeys_enabled: false, ...cfg.extraSettings });
    }
    if (path === '/auth/v1/verify') return verify(req, res, method, url, body);
    if (path === '/auth/v1/signup' && method === 'POST') return signup(res, body);
    if (path === '/auth/v1/token' && method === 'POST') return passwordGrant(res, body);
    if (path === '/auth/v1/recover' && method === 'POST') return recover(res, body);
    if (path === '/auth/v1/user') return userRoute(res, method, body, bearer);
    if (path === '/auth/v1/logout' && method === 'POST') {
      const s = sessions.get(bearer);
      if (!s || !s.alive) return authErr(res, 401, 'bad_jwt', 'invalid JWT');
      const everywhere = url.searchParams.get('scope') === 'global';
      for (const v of sessions.values()) if (everywhere ? v.email === s.email : v === s) v.alive = false;
      return send(res, 204);
    }
    if (path.startsWith('/auth/v1/admin/')) return admin(req, res, method, path, body, role, bearer);
    return send(res, 404, { message: 'Not Found' });
  }

  function verify(req, res, method, url, body) {
    verifyTimes.push(now());
    if (cfg.verifyLimit > 0 && verifyTimes.filter(t => now() - t < 300000).length > cfg.verifyLimit) {
      return authErr(res, 429, 'over_request_rate_limit', 'Request rate limit reached');
    }
    if (method === 'GET') {
      const p = { type: url.searchParams.get('type'), token_hash: url.searchParams.get('token') };
      if (!p.type || !p.token_hash) return authErr(res, 400, 'validation_failed', 'invalid request');
      const r = checkVerify(p);
      if (r.status === 400) return authErr(res, 400, 'validation_failed', 'invalid request');
      const loc = r.ok
        ? `${cfg.siteUrl}#access_token=${makeSession(r.user)}&refresh_token=CANARY-REFRESH&token_type=bearer&type=${p.type}`
        : `${cfg.siteUrl}#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired&sb=`;
      return send(res, 303, '', { location: loc });
    }
    if (method !== 'POST') return send(res, 405, { message: 'Method Not Allowed' });
    const r = checkVerify(body || {});
    if (r.status) return authErr(res, r.status, r.code, r.status === 403 ? 'Token has expired or is invalid' : 'invalid request');
    return send(res, 200, sessionJson(r.user, makeSession(r.user)));
  }

  function signup(res, body) {
    const b = body || {};
    if (cfg.disableSignup) return authErr(res, 422, 'signup_disabled', 'Signups not allowed for this instance');
    if (typeof b.password !== 'string' || b.password.length < cfg.minPassword) {
      return authErr(res, 422, 'weak_password', `Password should be at least ${cfg.minPassword} characters.`, { weak_password: { reasons: ['length'] } });
    }
    const email = String(b.email || '').toLowerCase();
    const held = users.get(email);
    if (held && held.confirmed) return send(res, 200, { id: crypto.randomUUID(), email, identities: [] });
    if (held) {
      const r = issue(held, 'signup');
      if (r.limited) return authErr(res, 429, 'over_email_send_rate_limit', 'For security purposes, you can only request this after 60 seconds.');
      return send(res, 200, { id: held.id, email });
    }
    const u = newUser(email, b.password, cfg.autoconfirm);
    if (b.data && typeof b.data === 'object') u.meta = { ...b.data };
    if (cfg.autoconfirm) return send(res, 200, sessionJson(u, makeSession(u)));
    issue(u, 'signup', { checkInterval: false });
    return send(res, 200, { id: u.id, email, confirmation_sent_at: new Date(now()).toISOString() });
  }

  function passwordGrant(res, body) {
    const b = body || {};
    const u = users.get(String(b.email || '').toLowerCase());
    if (!u || u.password !== b.password) return authErr(res, 400, 'invalid_credentials', 'Invalid login credentials');
    if (!u.confirmed) return authErr(res, 400, 'email_not_confirmed', 'Email not confirmed');
    return send(res, 200, sessionJson(u, makeSession(u)));
  }

  function recover(res, body) {
    const u = users.get(String((body || {}).email || '').toLowerCase());
    if (!u) return send(res, 200, {});
    const r = issue(u, 'recovery');
    if (r.limited) return authErr(res, 429, 'over_email_send_rate_limit', 'For security purposes, you can only request this after 60 seconds.');
    return send(res, 200, {});
  }

  function userRoute(res, method, body, bearer) {
    const s = sessions.get(bearer);
    if (!s) return authErr(res, 401, 'bad_jwt', 'invalid JWT: unable to parse or verify signature');
    if (!s.alive) return authErr(res, 403, 'session_not_found', 'Session from session_id claim in JWT does not exist');
    const u = users.get(s.email);
    if (method === 'GET') return send(res, 200, { id: u.id, email: u.email });
    if (method !== 'PUT') return send(res, 405, { message: 'Method Not Allowed' });
    const pw = body && body.password;
    if (typeof pw !== 'string' || pw.length < cfg.minPassword) return authErr(res, 422, 'weak_password', 'Password too short', { weak_password: { reasons: ['length'] } });
    if (pw === u.password) return authErr(res, 422, 'same_password', 'New password should be different from the old password.');
    u.password = pw;
    return send(res, 200, { id: u.id, email: u.email });
  }

  function admin(req, res, method, path, body, role, bearer) {
    if (role !== 'secret' || bearer !== cfg.secretKey) return authErr(res, 403, 'not_admin', 'User not allowed');
    if (path === '/auth/v1/admin/generate_link' && method === 'POST') {
      const b = body || {};
      const email = String(b.email || '').toLowerCase();
      if (b.type === 'signup') {
        const held = users.get(email);
        if (held && held.confirmed) return authErr(res, 422, 'email_exists', 'A user with this email address has already been registered');
        if (typeof b.password !== 'string') return authErr(res, 400, 'validation_failed', 'password required');
        const u = held || newUser(email, b.password, false);
        const t = issue(u, 'signup', { checkInterval: false, emailIt: false });
        minted.push({ type: 'signup', email, ...t });
        return send(res, 200, { id: u.id, email, action_link: `${base}/auth/v1/verify?token=${t.hash}&type=signup`, email_otp: t.code, hashed_token: t.hash, verification_type: 'signup', redirect_to: cfg.siteUrl });
      }
      if (b.type === 'recovery' || b.type === 'magiclink') {
        const u = users.get(email);
        if (!u) return authErr(res, 404, 'user_not_found', 'User not found');
        const t = issue(u, 'recovery', { checkInterval: false, emailIt: false });
        minted.push({ type: b.type, email, ...t });
        return send(res, 200, { id: u.id, email, action_link: `${base}/auth/v1/verify?token=${t.hash}&type=${b.type}`, email_otp: t.code, hashed_token: t.hash, verification_type: b.type, redirect_to: cfg.siteUrl });
      }
      return authErr(res, 400, 'validation_failed', 'unsupported type');
    }
    if (path === '/auth/v1/admin/users' && method === 'POST') {
      const b = body || {};
      const email = String(b.email || '').toLowerCase();
      if (users.has(email)) return authErr(res, 422, 'email_exists', 'exists');
      const u = newUser(email, b.password, b.email_confirm === true);
      return send(res, 200, { id: u.id, email });
    }
    const m = /^\/auth\/v1\/admin\/users\/([^/]+)$/.exec(path);
    /* What auth-me.js reads: GoTrue's user object. */
    if (m && method === 'GET') {
      const u = [...users.values()].find(x => x.id === m[1]);
      if (!u) return authErr(res, 404, 'user_not_found', 'User not found');
      return send(res, 200, { id: u.id, email: u.email, created_at: u.createdAt, user_metadata: u.meta, app_metadata: u.appMeta });
    }
    if (m && method === 'DELETE') {
      for (const [e, u] of users) if (u.id === m[1]) users.delete(e);
      return send(res, 200, {});
    }
    return send(res, 404, { message: 'Not Found' });
  }

  return {
    cfg, users, sessions, mailbox, minted, calls,
    get url() { return base; },
    get host() { return new URL(base).host; },
    advance(ms) { clockOffset += ms; },
    latest(kind, email) { return [...mailbox].reverse().find(m => m.kind === kind && (!email || m.email === email)) || null; },
    addUser(email, password, confirmed = true) { return newUser(email, password, confirmed); },
    signIn(email) { return makeSession(users.get(email)); },
    async start() {
      server = http.createServer((req, res) => { handle(req, res).catch(() => { try { send(res, 500, { message: 'stand-in error' }); } catch { /* closed */ } }); });
      await new Promise(r => server.listen(0, '127.0.0.1', r));
      base = `http://127.0.0.1:${server.address().port}`;
      return base;
    },
    async stop() { if (server) { server.closeAllConnections(); await new Promise(r => server.close(r)); server = null; } },
  };
}

module.exports = { createFake, sha224 };
