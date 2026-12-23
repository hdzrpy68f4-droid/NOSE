#!/usr/bin/env node
'use strict';
/* Checks of a Supabase project from the outside: what its public web API
 * answers, which headers its sign-in service needs, and what its keyless
 * /verify does. Run by the owner by hand; nothing here is part of the site.
 *
 *   node scripts/supabase-check.js <mode> [flags]
 *
 *   data-api        the Data API with a project's publishable key (and with no
 *                   key): a control, the exposed schemas, tables, functions,
 *                   buckets and GraphQL. Read-only. Run it on both projects.
 *   auth-headers    release gate 2: which headers a signed-in user's token
 *                   works in. Needs a test account's address and password.
 *                   Signs in and out; changes nothing else.
 *   verify-keyless  /auth/v1/verify with made-up all-zero tokens and no key,
 *                   plus /auth/v1/settings and /auth/v1/health. Read-only.
 *   lifecycle       STAGING ONLY. Sign-up, confirmation, recovery and the
 *                   other token behaviours of a throwaway project.
 *   disable-check   STAGING ONLY. After the Data API is switched off: the Data
 *                   API refuses and sign-in, recovery and /verify still work.
 *
 * Where things come from. The project address and the keys are never
 * arguments (an argument shows in the process list). Each comes from an
 * environment variable or from a hidden prompt:
 *   SBCHECK_URL            https://<project>.supabase.co
 *   SBCHECK_KEY            the project's PUBLISHABLE key (never a secret key)
 *   SBCHECK_SERVICE_KEY    a STAGING project's secret key (lifecycle only)
 *   SBCHECK_EMAIL, SBCHECK_PASSWORD   a test account
 * Set one with `read -rs SBCHECK_KEY; export SBCHECK_KEY` (nothing shows), or
 * leave it unset and the script asks. A prompt for a secret needs a real
 * terminal; without one the script stops and says so.
 *
 * What it prints. Every line is a status number, a classification word or a
 * count. Never a key, an address, a code, a token, a body or a header value.
 * A name the server told us (a table, a schema, a bucket) is printed only with
 * --names. test/supabase-check-test.js feeds canary strings through every mode
 * and fails if one reaches the output.
 *
 * Verdicts. PASS and FAIL are claims about the project. INCONCLUSIVE means the
 * answer proves nothing (for example a gateway 401 that no database service
 * gave): it is never a pass. The Data API is judged only when a control
 * request has shown that the key got through to the database service.
 *
 * Exit: 0 clean, 1 a FAIL, 2 a refusal or bad usage, 3 inconclusive.
 */

const crypto = require('crypto');
const readline = require('readline');
const { Writable } = require('stream');

const MODES = ['data-api', 'auth-headers', 'verify-keyless', 'lifecycle', 'disable-check'];
const STAGING_MODES = new Set(['lifecycle', 'disable-check']);

/* SHA-256 of the project reference (the first label of the host) of each
   production project. A staging-only mode refuses these before it sends
   anything. Hashes, so the references themselves stay out of this public file. */
const PRODUCTION_REF_SHA256 = [
  '82113e8eb2c3422d741384def0cf0c37ab95096820b5f03cbcd0d982de47409e',
  'aefa5ce0b38a61281628f69e05b50399aaa4d62017a9523107a778bf71e1966f',
];

const NOSE_TABLES = [
  'nose:batch_series', 'nose:documents', 'nose:extractions', 'nose:latest_parses', 'nose:parses',
  'nose:removals', 'nose:reparse_runs', 'nose:terpene_values', 'nose:withheld',
  'b2b:batch_reads', 'b2b:batches', 'b2b:demand_products', 'b2b:demand_weeks', 'b2b:store_keys', 'b2b:stores',
];
const PROFILE_SCHEMAS = ['public', 'graphql_public', 'nose', 'b2b', 'storage', 'auth', 'extensions', 'realtime'];
/* exposed by Supabase's own default */
const DEFAULT_EXPOSED = new Set(['public', 'graphql_public']);

/* The words a server may put in an error_code and we may print. */
const AUTH_CODES = new Set([
  'otp_expired', 'validation_failed', 'bad_json', 'email_not_confirmed', 'invalid_credentials',
  'over_request_rate_limit', 'over_email_send_rate_limit', 'weak_password', 'user_already_exists',
  'email_exists', 'same_password', 'signup_disabled', 'no_authorization', 'bad_jwt', 'session_not_found',
  'email_address_not_authorized', 'user_not_found', 'reauthentication_needed', 'provider_disabled',
  'email_provider_disabled', 'unexpected_failure', 'request_timeout', 'access_denied', 'not_admin',
  'mfa_totp_enroll_not_enabled', 'mfa_phone_enroll_not_enabled',
]);
/* GoTrue's ProviderSettings (internal/api/settings.go at v2.199.0). */
const PROVIDERS = new Set([
  'anonymous_users', 'apple', 'azure', 'bitbucket', 'discord', 'facebook', 'snapchat', 'figma', 'fly', 'github',
  'gitlab', 'google', 'keycloak', 'kakao', 'linkedin', 'linkedin_oidc', 'notion', 'spotify', 'slack', 'slack_oidc',
  'workos', 'twitch', 'twitter', 'email', 'phone', 'zoom',
]);
const SMS_PROVIDERS = new Set(['twilio', 'twilio_verify', 'messagebird', 'textlocal', 'vonage', '']);
const VERIFY_TYPES = ['signup', 'recovery', 'magiclink', 'email_change', 'invite', 'email'];

/* ----------------------------------------------------------- safe printing */

const st = n => (n === null ? '-' : Number.isInteger(n) && n >= 0 && n <= 999 ? String(n) : '0');
const cnt = n => (Number.isInteger(n) && n >= 0 && n <= 1e6 ? String(n) : '?');
const word = s => (typeof s === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(s) ? s : '-');
const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);

/* A database service's own error code: PostgREST's PGRSTnnn or a five-character
   SQLSTATE. The gateway's refusals carry none. */
function dbCodeOf(body) {
  const c = isObj(body) ? body.code : undefined;
  return typeof c === 'string' && (/^PGRST\d{3}$/.test(c) || /^[0-9A-Z]{5}$/.test(c)) ? c : null;
}
function authCodeOf(body) {
  const c = isObj(body) ? (body.error_code || body.error) : undefined;
  if (typeof c !== 'string') return '-';
  return AUTH_CODES.has(c) ? c : 'other';
}
/* The kind of failure fetch reports, never its message (which may quote a header). */
function netWord(e) {
  const name = word(e && e.name);
  const cause = word(e && e.cause && e.cause.code);
  return cause !== '-' ? `${name}/${cause}` : name;
}
const gotAnAnswer = res => res.status > 0;
const refusal = res => res.status === 401 || res.status === 403 || res.status === 400 || res.status === 404 || res.status === 422 || res.status === 429;
const accepted = res => res.status >= 200 && res.status < 300;

/* ------------------------------------------------------------------- input */

function looksLikeSecret(a) {
  return /^sb_(publishable|secret)_/.test(a) || /^eyJ/.test(a) || /@/.test(a) || /:\/\//.test(a) || a.length > 120;
}

const FLAGS = {
  '--label': 'str', '--names': 'bool', '--no-key': 'bool', '--keyed-only': 'bool', '--tables': 'list',
  '--digits': 'int', '--source': 'str', '--only': 'list', '--expiry-seconds': 'int', '--keep-users': 'bool',
};

function parseArgs(argv) {
  const mode = argv[0];
  if (!MODES.includes(mode)) return { error: 'usage' };
  const flags = { label: 'project', names: false, noKey: false, keyedOnly: false, tables: [], digits: 6, source: 'email', only: [], expirySeconds: 0, keepUsers: false };
  const rest = argv.slice(1);
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (looksLikeSecret(a)) return { error: 'secret-argument' };
    const kind = FLAGS[a];
    if (!kind) return { error: 'unknown-argument' };
    if (kind === 'bool') { flags[camel(a)] = true; continue; }
    const v = rest[++i];
    if (v === undefined || looksLikeSecret(v)) return { error: v === undefined ? 'missing-value' : 'secret-argument' };
    if (kind === 'str') {
      if (a === '--label' && !/^[A-Za-z0-9_-]{1,30}$/.test(v)) return { error: 'bad-value' };
      if (a === '--source' && !['email', 'admin'].includes(v)) return { error: 'bad-value' };
      flags[camel(a)] = v;
    } else if (kind === 'int') {
      if (!/^\d{1,6}$/.test(v)) return { error: 'bad-value' };
      flags[camel(a)] = Number(v);
    } else {
      const items = v.split(',').filter(Boolean);
      if (!items.every(x => /^[A-Za-z0-9_:-]{1,63}$/.test(x))) return { error: 'bad-value' };
      flags[camel(a)] = items;
    }
  }
  if (flags.digits < 6 || flags.digits > 10) return { error: 'bad-value' };
  return { mode, flags };
}
const camel = f => f.replace(/^--/, '').replace(/-(\w)/g, (_, c) => c.toUpperCase());

/* The project address: https://<ref>.supabase.co, or a loopback address (the
   offline test's stand-in). Anything else is refused so a mistyped host never
   receives a key. Returns { base, host } or null. */
function cleanUrl(raw) {
  if (typeof raw !== 'string') return null;
  let u;
  try { u = new URL(raw.trim()); } catch { return null; }
  const loop = ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname);
  const hosted = u.protocol === 'https:' && /^[a-z0-9]{10,40}\.supabase\.co$/.test(u.hostname);
  if (!(hosted || (loop && u.protocol === 'http:'))) return null;
  if (u.username || u.password || u.search || u.hash || !['', '/'].includes(u.pathname)) return null;
  return { base: `${u.protocol}//${u.host}`, host: u.hostname };
}
/* A key is a short run of URL-safe characters. A stray carriage return, quote
   or space from a paste is refused here, never sent. */
function cleanKey(raw) {
  if (typeof raw !== 'string') return null;
  const k = raw.trim();
  return /^[A-Za-z0-9._-]{20,3000}$/.test(k) ? k : null;
}
/* The kind of key it is, from its shape alone: 'secret' for sb_secret_ or a
   legacy JWT whose role is service_role. */
function keyKind(k) {
  if (/^sb_secret_/.test(k)) return 'secret';
  const parts = k.split('.');
  if (parts.length === 3) {
    try { return JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')).role === 'service_role' ? 'secret' : 'jwt'; } catch { return 'jwt'; }
  }
  return 'other';
}
const cleanEmail = raw => (typeof raw === 'string' && /^[^\s@]{1,64}@[^\s@]+\.[^\s@]+$/.test(raw.trim()) && raw.trim().length <= 254 ? raw.trim() : null);

/* Hidden prompt: the answer is not echoed. Needs a real terminal; without one
   the terminal itself would echo it, so the script refuses. */
function hiddenQuestion(label, stdin, stderr) {
  return new Promise((resolve, reject) => {
    const muted = new Writable({ write(_c, _e, cb) { cb(); } });
    const rl = readline.createInterface({ input: stdin, output: muted, terminal: true });
    rl.on('SIGINT', () => { rl.close(); reject(new Error('interrupted')); });
    stderr.write(label);
    rl.question('', answer => { rl.close(); stderr.write('\n'); resolve(answer); });
  });
}
function visibleQuestion(label, stdin, stderr) {
  return new Promise(resolve => {
    const rl = readline.createInterface({ input: stdin, output: stderr, terminal: false });
    rl.question(label, answer => { rl.close(); resolve(answer); });
  });
}

function defaultIo() {
  return {
    out: line => process.stdout.write(line + '\n'),
    err: line => process.stderr.write(line + '\n'),
    pause: ms => new Promise(r => setTimeout(r, ms)),
    fetch: (...a) => fetch(...a),
    /* spec: { env, label, hidden } - an environment variable first, then a prompt */
    ask: async function ask(spec, env) {
      const fromEnv = spec.env && typeof env[spec.env] === 'string' && env[spec.env].length ? env[spec.env] : null;
      if (fromEnv !== null) return fromEnv;
      if (spec.hidden && !process.stdin.isTTY) {
        const e = new Error('no-terminal');
        e.code = 'NO_TERMINAL';
        throw e;
      }
      return spec.hidden ? hiddenQuestion(spec.label, process.stdin, process.stderr) : visibleQuestion(spec.label, process.stdin, process.stderr);
    },
  };
}

/* --------------------------------------------------------------- reporting */

function makeReport(io, label, hostPrefix) {
  const rows = [];
  const t = { pass: 0, fail: 0, inconclusive: 0, other: 0 };
  return {
    rows, totals: t,
    head(text) { io.out(`== ${text}`); },
    add(check, status, cls, verdict) {
      rows.push({ check, status, cls, verdict });
      if (verdict.startsWith('PASS') || verdict.startsWith('CONTROL-OK')) t.pass++;
      else if (verdict.startsWith('FAIL')) t.fail++;
      else if (verdict.startsWith('INCONCLUSIVE')) t.inconclusive++;
      else t.other++;
      io.out(`${check.padEnd(46)} HTTP ${st(status).padEnd(3)} ${String(cls).padEnd(26)} => ${verdict}`);
    },
    note(text) { io.out(`   ${text}`); },
    table() {
      io.out('');
      io.out(`--- record for ${label} (host starts ${hostPrefix}) - safe to paste ---`);
      io.out('| check | HTTP | answer | verdict |');
      io.out('|---|---|---|---|');
      for (const r of rows) io.out(`| ${r.check} | ${st(r.status)} | ${r.cls} | ${r.verdict} |`);
      io.out(`totals: pass=${cnt(t.pass)} fail=${cnt(t.fail)} inconclusive=${cnt(t.inconclusive)} other=${cnt(t.other)}`);
    },
    exitCode() { return t.fail ? 1 : t.inconclusive ? 3 : 0; },
  };
}

/* One request. Everything the script learns comes back here; callers turn it
   into words and numbers. `redirect: 'manual'` keeps a 303 and its Location
   unfollowed. A network failure is a status of 0 and the kind of failure. */
async function call(ctx, method, path, { headers = {}, json, redirect = 'follow' } = {}) {
  ctx.requests++;
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 20000);
  try {
    const h = { ...headers };
    if (json !== undefined) h['content-type'] = 'application/json';
    const res = await ctx.io.fetch(ctx.base + path, {
      method, headers: h, redirect, signal: ac.signal,
      body: json === undefined ? undefined : JSON.stringify(json),
    });
    let text = '';
    try { text = await res.text(); } catch { /* no body */ }
    let body = null;
    try { body = JSON.parse(text); } catch { /* not JSON */ }
    return { status: res.status, body, location: res.headers.get('location'), neterr: null };
  } catch (e) {
    return { status: 0, body: null, location: null, neterr: netWord(e) };
  } finally {
    clearTimeout(timer);
  }
}

/* ------------------------------------------------------------ data-api mode */

function listingCounts(body) {
  const paths = isObj(body) && isObj(body.paths) ? Object.keys(body.paths) : null;
  if (!paths) return null;
  const functions = paths.filter(p => p.startsWith('/rpc/')).length;
  const tables = paths.filter(p => p !== '/' && !p.startsWith('/rpc/')).length;
  return { tables, functions, names: paths };
}
const nameOf = s => (typeof s === 'string' && /^[A-Za-z0-9_./-]{1,64}$/.test(s) ? s : '(unprintable)');

/* The exposed-schema list a PGRST106 answer carries ("... one of the
   following: public, graphql_public"). Counts only, unless --names. */
function exposedFrom(body) {
  const m = isObj(body) && typeof body.message === 'string' ? /following:\s*([A-Za-z0-9_, ]+)$/.exec(body.message) : null;
  return m ? m[1].split(',').map(s => s.trim()).filter(Boolean) : null;
}

async function dataApiKeyed(ctx, rep) {
  const { flags } = ctx;
  const hk = { apikey: ctx.key };
  rep.head('Data API, publishable key');

  const auth = await call(ctx, 'GET', '/auth/v1/settings', { headers: hk });
  if (auth.status !== 200) {
    rep.add('control: /auth/v1/settings with the key', auth.status, auth.neterr || 'key not accepted', 'INCONCLUSIVE (the key is not accepted by this project; nothing below counts)');
    return false;
  }
  rep.add('control: /auth/v1/settings with the key', auth.status, 'key accepted', 'CONTROL-OK');

  const ctl = await call(ctx, 'GET', '/rest/v1/zz_probe_none', { headers: hk });
  const ctlCode = dbCodeOf(ctl.body);
  const controlOk = ctlCode === 'PGRST205';
  if (controlOk) rep.add('control: made-up table', ctl.status, `db=${ctlCode}`, 'CONTROL-OK (key reached the database service)');
  else if (ctlCode) rep.add('control: made-up table', ctl.status, `db=${ctlCode}`, 'CONTROL-OK (database service answered, other code)');
  else rep.add('control: made-up table', ctl.status, ctl.neterr || 'no database answer', 'INCONCLUSIVE (the Data API gave no database answer: it is switched off, or the key did not get through)');
  const reached = Boolean(ctlCode);
  if (isObj(ctl.body) && ctl.body.hint) rep.note('hint on the made-up table: present (the schema cache holds a similar name)');

  const ok = pass => (reached ? pass : 'INCONCLUSIVE (control did not reach the database service)');

  /* exposed schemas */
  let listedCount = null;
  for (const s of PROFILE_SCHEMAS) {
    const r = await call(ctx, 'GET', '/rest/v1/zz_probe_none', { headers: { ...hk, 'accept-profile': s } });
    const code = dbCodeOf(r.body);
    const label = `schema ${s}: made-up table`;
    if (code === 'PGRST106') {
      const list = exposedFrom(r.body);
      if (list && listedCount === null) {
        listedCount = list.length;
        rep.note(`the exposed-schema list has ${cnt(list.length)} schemas${list.some(x => x === 'nose' || x === 'b2b') ? ', INCLUDING nose or b2b' : ', neither nose nor b2b'}`);
        if (flags.names) rep.note(`exposed: ${list.map(x => (/^[A-Za-z0-9_]{1,63}$/.test(x) ? x : '(unprintable)')).join(' ')}`);
      }
      rep.add(label, r.status, `db=${code}`, ok('PASS (schema not exposed)'));
    } else if (code === 'PGRST205') {
      rep.add(label, r.status, `db=${code}`, DEFAULT_EXPOSED.has(s) ? 'EXPOSED (Supabase default)' : 'FAIL (schema is in the exposed list)');
    } else if (code) {
      rep.add(label, r.status, `db=${code}`, ok('PASS (refused by the database service)'));
    } else {
      rep.add(label, r.status, r.neterr || 'no database answer', 'INCONCLUSIVE');
    }
  }

  /* the OpenAPI listing */
  const root = await call(ctx, 'GET', '/rest/v1/', { headers: hk });
  const lc = root.status === 200 ? listingCounts(root.body) : null;
  const fromListing = [];
  if (lc) {
    rep.add('GET /rest/v1/ (listing)', root.status, `tables=${cnt(lc.tables)} functions=${cnt(lc.functions)}`, 'FAIL (the key can list the API)');
    if (flags.names) rep.note(`listed: ${lc.names.map(nameOf).join(' ')}`);
    else if (lc.tables + lc.functions > 0) rep.note('listed names withheld; pass --names to print them');
    for (const p of lc.names) if (p !== '/' && !p.startsWith('/rpc/') && /^\/[a-z0-9_]{1,63}$/.test(p)) fromListing.push(`public:${p.slice(1)}`);
  } else if (root.status === 401 || root.status === 403) {
    rep.add('GET /rest/v1/ (listing)', root.status, 'refused', ok('PASS (no listing)'));
  } else {
    rep.add('GET /rest/v1/ (listing)', root.status, root.neterr || 'no listing', ok('PASS (no listing)'));
  }

  /* tables */
  const wanted = [...new Set([...(flags.preset === false ? [] : NOSE_TABLES), ...flags.tables, ...fromListing])]
    .map(x => (x.includes(':') ? x.split(':') : ['public', x]));
  rep.head('SELECT on each table (limit=0: no rows are read)');
  let exposedTables = 0;
  for (const [schema, table] of wanted) {
    const hs = schema === 'public' ? hk : { ...hk, 'accept-profile': schema };
    const r = await call(ctx, 'GET', `/rest/v1/${encodeURIComponent(table)}?select=*&limit=0`, { headers: hs });
    const code = dbCodeOf(r.body);
    const fromServer = fromListing.includes(`${schema}:${table}`) && !flags.tables.includes(`${schema}:${table}`) && !NOSE_TABLES.includes(`${schema}:${table}`);
    const nm = fromServer && !flags.names ? '(name withheld)' : `${schema}.${table}`;
    if (r.status === 200 && Array.isArray(r.body)) { exposedTables++; rep.add(`GET ${nm}`, r.status, 'SELECT granted', 'FAIL (readable with the key)'); }
    else if (code) rep.add(`GET ${nm}`, r.status, `db=${code}`, ok('PASS (refused or not visible)'));
    else rep.add(`GET ${nm}`, r.status, r.neterr || 'no database answer', 'INCONCLUSIVE');
  }
  rep.note(`tables probed: ${cnt(wanted.length)}, readable: ${cnt(exposedTables)}`);

  /* functions: only made-up names, never a real one */
  rep.head('functions (a made-up name only)');
  for (const [lab, extra] of [['public', {}], ['nose', { 'content-profile': 'nose' }], ['b2b', { 'content-profile': 'b2b' }]]) {
    const r = await call(ctx, 'POST', '/rest/v1/rpc/zz_probe_none', { headers: { ...hk, ...extra }, json: {} });
    const code = dbCodeOf(r.body);
    if (r.status === 200) rep.add(`POST rpc/zz_probe_none (${lab})`, r.status, 'answered', 'FAIL (a made-up function answered)');
    else if (code) rep.add(`POST rpc/zz_probe_none (${lab})`, r.status, `db=${code}`, ok('PASS (no such function or refused)'));
    else rep.add(`POST rpc/zz_probe_none (${lab})`, r.status, r.neterr || 'no database answer', 'INCONCLUSIVE');
  }

  /* storage */
  rep.head('Storage');
  const b = await call(ctx, 'GET', '/storage/v1/bucket', { headers: hk });
  if (b.status === 200 && Array.isArray(b.body)) {
    if (b.body.length > 0) {
      rep.add('GET /storage/v1/bucket', b.status, `buckets=${cnt(b.body.length)}`, 'FAIL (buckets visible with the key)');
      if (flags.names) rep.note(`buckets: ${b.body.map(x => nameOf(isObj(x) ? x.name : '')).join(' ')}`);
    } else rep.add('GET /storage/v1/bucket', b.status, 'buckets=0', 'PASS (none visible)');
  } else rep.add('GET /storage/v1/bucket', b.status, b.neterr || 'no bucket list', 'INCONCLUSIVE (storage gave no list; a 400 or 401 proves nothing)');

  /* GraphQL */
  rep.head('GraphQL');
  const gq = async (q, label, introspection) => {
    const r = await call(ctx, 'POST', '/graphql/v1', { headers: hk, json: { query: q } });
    const fields = isObj(r.body) && isObj(r.body.data) && isObj(r.body.data.__schema) && isObj(r.body.data.__schema.queryType) && Array.isArray(r.body.data.__schema.queryType.fields)
      ? r.body.data.__schema.queryType.fields : null;
    const hasData = isObj(r.body) && isObj(r.body.data);
    const errs = isObj(r.body) && Array.isArray(r.body.errors) ? r.body.errors.length : 0;
    const code = dbCodeOf(r.body);
    if (introspection && fields) {
      rep.add(label, r.status, `fields=${cnt(fields.length)}`, 'FAIL (introspection is open)');
      if (flags.names) rep.note(`fields: ${fields.map(f => nameOf(isObj(f) ? f.name : '')).join(' ')}`);
    } else if (hasData) rep.add(label, r.status, 'data returned', introspection ? 'FAIL (answered with data)' : 'EXPOSED (GraphQL answers queries)');
    else if (r.status === 200 && errs > 0) rep.add(label, r.status, `errors=${cnt(errs)}`, ok('PASS (GraphQL errors: absent or refused)'));
    else if (code) rep.add(label, r.status, `db=${code}`, ok('PASS (database service refused or no such function)'));
    else rep.add(label, r.status, r.neterr || 'no GraphQL answer', 'INCONCLUSIVE');
  };
  await gq('{ __typename }', 'POST /graphql/v1 __typename', false);
  await gq('{ __schema { queryType { fields { name } } } }', 'POST /graphql/v1 introspection', true);
  return reached;
}

/* Without a key every one of these must be refused by the gateway. A database
   code or a 200 here would mean the endpoint answers with no key at all. */
async function dataApiKeyless(ctx, rep) {
  rep.head('Data API, no key');
  const probes = [
    ['GET', '/rest/v1/', 'GET /rest/v1/'],
    ['GET', '/rest/v1/zz_probe_none', 'GET /rest/v1/zz_probe_none'],
    ['GET', '/storage/v1/bucket', 'GET /storage/v1/bucket'],
    ['POST', '/graphql/v1', 'POST /graphql/v1'],
    ['GET', '/auth/v1/settings', 'GET /auth/v1/settings'],
    ['GET', '/auth/v1/user', 'GET /auth/v1/user'],
  ];
  for (const [method, path, label] of probes) {
    const r = await call(ctx, method, path, { json: method === 'POST' ? { query: '{ __typename }' } : undefined });
    const code = dbCodeOf(r.body);
    if (r.status === 0) rep.add(`${label} (no key)`, 0, r.neterr || 'no answer', 'INCONCLUSIVE');
    else if (r.status === 200 || code) rep.add(`${label} (no key)`, r.status, code ? `db=${code}` : 'answered', 'FAIL (answers with no key)');
    else if (r.status === 401 || r.status === 403) rep.add(`${label} (no key)`, r.status, 'refused', 'PASS (key required)');
    else rep.add(`${label} (no key)`, r.status, 'other', 'INCONCLUSIVE (not the usual refusal)');
  }
}

async function modeDataApi(ctx) {
  const rep = ctx.rep;
  if (!ctx.flags.noKey) {
    const reached = await dataApiKeyed(ctx, rep);
    if (!reached) rep.note('the control did not reach the database service: no verdict above is a pass');
  }
  if (!ctx.flags.keyedOnly) await dataApiKeyless(ctx, rep);
}

/* ------------------------------------------------------ auth-headers mode */

const outcome = res => (accepted(res) ? 'ACCEPTED' : res.status === 0 ? 'NO-ANSWER' : refusal(res) ? 'REFUSED' : 'OTHER');

async function modeAuthHeaders(ctx) {
  const rep = ctx.rep;
  const email = await ctx.input('email', { env: 'SBCHECK_EMAIL', label: 'Test account address (hidden): ', hidden: true, clean: cleanEmail });
  const password = await ctx.input('password', { env: 'SBCHECK_PASSWORD', label: 'Test account password (hidden): ', hidden: true, clean: v => (typeof v === 'string' && v.length >= 6 && v.length <= 200 ? v : null) });
  if (!email || !password) return;
  const hk = { apikey: ctx.key };
  rep.head('release gate 2: which headers a signed-in token works in');

  const signin = await call(ctx, 'POST', '/auth/v1/token?grant_type=password', { headers: hk, json: { email, password } });
  const token = signin.status === 200 && isObj(signin.body) && typeof signin.body.access_token === 'string' && /^[A-Za-z0-9._-]{20,4000}$/.test(signin.body.access_token) ? signin.body.access_token : null;
  if (!token) {
    rep.add('sign in with the test account', signin.status, signin.neterr || authCodeOf(signin.body), 'INCONCLUSIVE (could not sign in: nothing below ran)');
    return;
  }
  rep.add('sign in with the test account', signin.status, 'token received', 'CONTROL-OK');

  const control = await call(ctx, 'GET', '/auth/v1/user', { headers: { ...hk, authorization: `Bearer ${token}` } });
  if (control.status !== 200) {
    rep.add('control: key + token on /user', control.status, outcome(control), 'INCONCLUSIVE (the control must be 200)');
  } else {
    rep.add('control: key + token on /user', control.status, outcome(control), 'CONTROL-OK');
    const cases = [
      ['token as Bearer, no apikey', { authorization: `Bearer ${token}` }],
      ['token as apikey and Bearer', { apikey: token, authorization: `Bearer ${token}` }],
      ['token as apikey, nothing else', { apikey: token }],
      ['publishable as Bearer, token as apikey', { apikey: token, authorization: `Bearer ${ctx.key}` }],
      ['publishable as apikey and Bearer (no user)', { apikey: ctx.key, authorization: `Bearer ${ctx.key}` }],
    ];
    let refused = 0;
    for (const [label, h] of cases) {
      const r = await call(ctx, 'GET', '/auth/v1/user', { headers: h });
      if (accepted(r)) rep.add(`/user: ${label}`, r.status, 'ACCEPTED', 'FAIL (a user answer without the key the site holds)');
      else if (r.status === 0) rep.add(`/user: ${label}`, 0, r.neterr || 'no answer', 'INCONCLUSIVE');
      else { refused++; rep.add(`/user: ${label}`, r.status, `${outcome(r)} ${authCodeOf(r.body)}`, 'PASS (refused)'); }
    }
    rep.note(`refused ${cnt(refused)} of ${cnt(cases.length)} header combinations`);
    /* the same token as the only key on the Data API: does a database service answer? */
    const d = await call(ctx, 'GET', '/rest/v1/zz_probe_none', { headers: { apikey: token, authorization: `Bearer ${token}` } });
    const dc = dbCodeOf(d.body);
    if (dc) rep.add('Data API: token as apikey and Bearer', d.status, `db=${dc}`, 'FAIL (the Data API accepted a user token as the key)');
    else if (d.status === 0) rep.add('Data API: token as apikey and Bearer', 0, d.neterr || 'no answer', 'INCONCLUSIVE');
    else rep.add('Data API: token as apikey and Bearer', d.status, outcome(d), 'PASS (no database answer without the key)');
  }

  const out = await call(ctx, 'POST', '/auth/v1/logout', { headers: { ...hk, authorization: `Bearer ${token}` } });
  rep.add('sign out', out.status, outcome(out), out.status === 204 || out.status === 200 ? 'OBSERVED' : 'OBSERVED (sign-out gave another status)');
  const after = await call(ctx, 'GET', '/auth/v1/user', { headers: { ...hk, authorization: `Bearer ${token}` } });
  rep.add('same token after sign-out', after.status, `${outcome(after)} ${authCodeOf(after.body)}`, accepted(after) ? 'OBSERVED (the token still works until it expires)' : 'OBSERVED (the token is refused)');

  const bad = rep.rows.filter(r => r.verdict.startsWith('FAIL')).length;
  const blank = rep.rows.filter(r => r.verdict.startsWith('INCONCLUSIVE')).length;
  rep.note(`RELEASE GATE 2: ${bad ? 'FAIL' : blank ? 'INCONCLUSIVE' : 'PASS'}`);
}

/* ---------------------------------------------------- verify-keyless mode */

const ZERO_HASH = '0'.repeat(56);

function fragmentOf(location, base) {
  if (typeof location !== 'string') return 'no-location';
  let u;
  try { u = new URL(location, base); } catch { return 'unparseable'; }
  const p = new URLSearchParams(u.hash.replace(/^#/, ''));
  if (p.has('access_token') || p.has('refresh_token')) return 'SESSION';
  if (p.has('error_code') || p.has('error')) return `error/${authCodeFromParam(p.get('error_code'))}`;
  return 'none';
}
const authCodeFromParam = v => (typeof v === 'string' && AUTH_CODES.has(v) ? v : v ? 'other' : '-');

async function settingsReport(ctx, rep) {
  rep.head('/auth/v1/settings with the publishable key');
  const s = await call(ctx, 'GET', '/auth/v1/settings', { headers: { apikey: ctx.key } });
  if (s.status !== 200 || !isObj(s.body)) {
    rep.add('GET /auth/v1/settings', s.status, s.neterr || 'no settings', 'INCONCLUSIVE');
    return;
  }
  const b = s.body;
  rep.add('GET /auth/v1/settings', s.status, 'settings returned', 'CONTROL-OK');
  const bool = v => (v === true ? 'true' : v === false ? 'false' : 'not-returned');
  rep.note(`disable_signup=${bool(b.disable_signup)}  mailer_autoconfirm=${bool(b.mailer_autoconfirm)}  phone_autoconfirm=${bool(b.phone_autoconfirm)}`);
  const on = isObj(b.external) ? Object.keys(b.external).filter(k => b.external[k] === true && PROVIDERS.has(k)) : null;
  rep.note(`providers enabled (${on ? cnt(on.length) : 'not-returned'}): ${on ? (on.join(',') || 'none') : '-'}`);
  rep.note(`sms_provider=${typeof b.sms_provider === 'string' && SMS_PROVIDERS.has(b.sms_provider) ? (b.sms_provider || 'none') : word(b.sms_provider)}  saml_enabled=${bool(b.saml_enabled)}  passkeys_enabled=${bool(b.passkeys_enabled)}`);
  /* Not part of GoTrue's Settings (internal/api/settings.go): the owner must read these in the dashboard. */
  const extra = Object.keys(b).filter(k => /^[a-z_]{1,40}$/.test(k) && /otp|mfa|password/i.test(k) && (typeof b[k] === 'number' || typeof b[k] === 'boolean'));
  if (extra.length) rep.note(`fields about OTP, MFA or passwords that this endpoint DID return: ${extra.map(k => `${k}=${b[k]}`).join(' ')}`);
  const wants = [['OTP length', /otp.*len/i], ['OTP expiry', /otp.*(exp|ttl)/i], ['MFA', /mfa/i], ['password length', /pass.*(len|min)|min.*pass/i]];
  const missing = wants.filter(([, re]) => !extra.some(k => re.test(k))).map(([n]) => n);
  if (missing.length) rep.note(`${missing.join(', ')}: not returned by this endpoint (read them in the dashboard)`);
}

async function modeVerifyKeyless(ctx) {
  const rep = ctx.rep;
  rep.head('POST /auth/v1/verify with an all-zero token_hash and NO key');
  const kinds = [...VERIFY_TYPES, 'zz_not_a_type'];
  for (const type of kinds) {
    const r = await call(ctx, 'POST', '/auth/v1/verify', { json: { type, token_hash: ZERO_HASH }, redirect: 'manual' });
    if (r.status === 0) rep.add(`POST verify type=${type}`, 0, r.neterr || 'no answer', 'INCONCLUSIVE');
    else if (accepted(r) && isObj(r.body) && typeof r.body.access_token === 'string') rep.add(`POST verify type=${type}`, r.status, 'SESSION issued', 'FAIL (an all-zero token was accepted)');
    else if (r.status === 401 && authCodeOf(r.body) === '-') rep.add(`POST verify type=${type}`, r.status, 'key required', 'OBSERVED (the gateway wants a key)');
    else rep.add(`POST verify type=${type}`, r.status, authCodeOf(r.body), 'OBSERVED (answers with no key)');
  }
  rep.head('GET /auth/v1/verify?token=<zeros>&type=... with NO key, redirects not followed');
  for (const type of kinds) {
    const r = await call(ctx, 'GET', `/auth/v1/verify?token=${ZERO_HASH}&type=${type}`, { redirect: 'manual' });
    const hasLoc = typeof r.location === 'string' && r.location.length > 0;
    if (r.status === 0) { rep.add(`GET verify type=${type}`, 0, r.neterr || 'no answer', 'INCONCLUSIVE'); continue; }
    const frag = fragmentOf(r.location, ctx.base);
    const cls = `location=${hasLoc ? 'present' : 'absent'} fragment=${frag}`;
    if (frag === 'SESSION') rep.add(`GET verify type=${type}`, r.status, cls, 'FAIL (an all-zero token was accepted)');
    else if (r.status === 401 && !hasLoc) rep.add(`GET verify type=${type}`, r.status, 'key required', 'OBSERVED (the gateway wants a key)');
    else rep.add(`GET verify type=${type}`, r.status, cls, 'OBSERVED (answers with no key)');
  }
  await settingsReport(ctx, rep);
  rep.head('/auth/v1/health');
  for (const [label, headers] of [['with the key', { apikey: ctx.key }], ['with no key', {}]]) {
    const r = await call(ctx, 'GET', '/auth/v1/health', { headers });
    const ver = isObj(r.body) && typeof r.body.version === 'string' && /^v?\d+\.\d+\.\d+(-[A-Za-z0-9.]{1,20})?$/.test(r.body.version) ? r.body.version : null;
    const nm = isObj(r.body) && r.body.name === 'GoTrue' ? 'GoTrue' : '-';
    rep.add(`GET health ${label}`, r.status, `service=${nm} version=${ver || '-'}`, r.status === 200 ? 'OBSERVED' : 'OBSERVED (refused)');
  }
}

/* --------------------------------------------------- staging: shared parts */

const sha224 = s => crypto.createHash('sha224').update(s).digest('hex');
const randDigits = n => Array.from({ length: n }, () => crypto.randomInt(0, 10)).join('');
const newPassword = () => crypto.randomBytes(18).toString('base64url');
const adminHeaders = ctx => ({ apikey: ctx.serviceKey, authorization: `Bearer ${ctx.serviceKey}` });
const sessionOf = res => (isObj(res.body) && typeof res.body.access_token === 'string' && /^[A-Za-z0-9._-]{20,4000}$/.test(res.body.access_token) ? res.body.access_token : null);

/* A verdict against a stated expectation. REFUSED is met by any refusal that
   is not a rate limit: a 429 says nothing about the token. ACCEPTED is met by a
   2xx (and, for a verify, a session). The expectation is printed next to what
   was seen. */
function judge(rep, check, res, want, { session = false, why = '' } = {}) {
  const got = res.status === 0 ? 'NO-ANSWER' : accepted(res) && (!session || sessionOf(res)) ? 'ACCEPTED' : accepted(res) ? 'OTHER' : refusal(res) ? 'REFUSED' : 'OTHER';
  const code = authCodeOf(res.body);
  const cls = `expect ${want}, got ${got}${code !== '-' ? ` ${code}` : ''}`;
  let verdict;
  if (res.status === 0) verdict = 'INCONCLUSIVE (no answer)';
  else if (res.status === 429) verdict = 'INCONCLUSIVE (rate limited: proves nothing about the token)';
  else if (got === want) verdict = 'PASS';
  else verdict = `FAIL (${want === 'REFUSED' ? 'it was accepted' : 'it was not accepted'}${why ? `: ${why}` : ''})`;
  rep.add(check, res.status, cls, verdict);
  return verdict === 'PASS';
}
const verifyCall = (ctx, payload, { key = true } = {}) => call(ctx, 'POST', '/auth/v1/verify', { headers: key ? { apikey: ctx.key } : {}, json: payload });

function aliasEmail(ctx) {
  ctx.aliasN++;
  const [local, domain] = ctx.baseEmail.split('@');
  return `${local.split('+')[0]}+nosestg${ctx.run}x${ctx.aliasN}@${domain}`.toLowerCase();
}

/* A confirmed test user, made with the staging secret key: no email. */
async function ensureUser(ctx, email, { confirm = true } = {}) {
  const password = newPassword();
  const r = await call(ctx, 'POST', '/auth/v1/admin/users', { headers: adminHeaders(ctx), json: { email, password, email_confirm: confirm } });
  const id = isObj(r.body) && typeof r.body.id === 'string' && /^[0-9a-f-]{36}$/i.test(r.body.id) ? r.body.id : null;
  if (!id) { ctx.rep.add('create a confirmed test user (secret key)', r.status, r.neterr || authCodeOf(r.body), 'INCONCLUSIVE (could not create the test user; the steps that need it did not run)'); return null; }
  ctx.userIds.push(id);
  return { email, password, id };
}

/* A code and its link hash for a user. 'admin': minted by the secret key, no
   email. 'email': sent by the project, and typed by the owner at hidden
   prompts. Returns { code, hash } (hash may be '' when the owner has none). */
async function obtain(ctx, kind, email, { password, needHash = false, label }) {
  const { rep, flags, io } = ctx;
  let got;
  if (flags.source === 'admin') {
    const r = await call(ctx, 'POST', '/auth/v1/admin/generate_link', { headers: adminHeaders(ctx), json: kind === 'signup' ? { type: 'signup', email, password } : { type: 'recovery', email } });
    const code = isObj(r.body) && typeof r.body.email_otp === 'string' && /^\d{4,12}$/.test(r.body.email_otp) ? r.body.email_otp : null;
    const hash = isObj(r.body) && typeof r.body.hashed_token === 'string' && /^[A-Za-z0-9_-]{16,256}$/.test(r.body.hashed_token) ? r.body.hashed_token : '';
    if (!code) { rep.add(`mint a ${kind} code (secret key)`, r.status, r.neterr || authCodeOf(r.body), 'INCONCLUSIVE (no code was minted)'); return null; }
    if (kind === 'signup' && typeof r.body.id === 'string' && /^[0-9a-f-]{36}$/i.test(r.body.id)) ctx.userIds.push(r.body.id);
    got = { code, hash };
  } else {
    const r = kind === 'signup'
      ? await call(ctx, 'POST', '/auth/v1/signup', { headers: { apikey: ctx.key }, json: { email, password } })
      : await call(ctx, 'POST', '/auth/v1/recover', { headers: { apikey: ctx.key }, json: { email } });
    if (!judge(rep, `${kind === 'signup' ? 'sign-up' : 'recovery request'} (sends 1 email)`, r, 'ACCEPTED')) return null;
    if (sessionOf(r)) { rep.add('sign-up returned a session', r.status, 'confirmation is OFF', 'FAIL (a sign-up should wait for the confirmation; turn "Confirm email" on)'); return null; }
    ctx.emails++;
    if (kind === 'signup' && isObj(r.body) && typeof r.body.id === 'string' && /^[0-9a-f-]{36}$/i.test(r.body.id)) ctx.userIds.push(r.body.id);
    const code = await ctx.input('code', { label: `Type the code from the newest email (${label}) (hidden): `, hidden: true, clean: v => (/^\d{4,12}$/.test(String(v).trim()) ? String(v).trim() : null) });
    if (!code) return null;
    const hash = await ctx.input('hash', { label: `Paste the link's token hash from the same email${needHash ? '' : ', or press Enter to skip'} (hidden): `, hidden: true, optional: !needHash, clean: v => (/^[A-Za-z0-9_-]{16,256}$/.test(String(v).trim()) ? String(v).trim() : null) });
    if (hash === null) return null;
    got = { code, hash };
  }
  const want = flags.digits;
  rep.add(`emailed code has ${cnt(want)} digits (as stated)`, null, `${flags.source}: ${cnt(got.code.length)} digits`, got.code.length === want ? 'PASS' : `FAIL (the code has ${cnt(got.code.length)} digits, not ${cnt(want)})`);
  if (got.hash) {
    const rel = sha224(email + got.code) === got.hash.toLowerCase();
    rep.add('link hash = SHA-224(address + code)', null, rel ? 'MATCH' : 'NO MATCH', rel ? 'PASS' : 'FAIL (the hash is not SHA-224 of the address and the code: a typing slip, or another scheme)');
  }
  return got;
}

const wrongCodeLike = real => { let c; do { c = randDigits(real.length); } while (c === real); return c; };

async function lifeVerifyDirect(ctx) {
  const { rep } = ctx;
  rep.head('verify-direct: the keyless /verify, on staging');
  await modeVerifyKeyless(ctx);
  rep.head('verify-direct: with an address and a made-up code');
  const u = await ensureUser(ctx, aliasEmail(ctx));
  const ghost = `nobody-${ctx.run}@example.invalid`;
  for (const type of ['signup', 'recovery', 'email']) {
    const a = await verifyCall(ctx, { type, email: u ? u.email : ghost, token: randDigits(ctx.flags.digits) }, { key: false });
    const b = await verifyCall(ctx, { type, email: ghost, token: randDigits(ctx.flags.digits) }, { key: false });
    judge(rep, `POST verify type=${type} email+code, existing address, no key`, a, 'REFUSED');
    judge(rep, `POST verify type=${type} email+code, unknown address, no key`, b, 'REFUSED');
    const same = a.status === b.status && authCodeOf(a.body) === authCodeOf(b.body);
    rep.add(`  same answer for an existing and an unknown address (${type})`, a.status, same ? 'identical' : `differs (${st(a.status)} vs ${st(b.status)})`, same ? 'PASS' : 'FAIL (the answer tells whether the address has an account)');
  }
}

async function lifeSignupCode(ctx) {
  const { rep } = ctx;
  rep.head('signup-code: sign-up, confirmation by the typed code');
  const email = aliasEmail(ctx);
  const pw = newPassword();
  const weak = await call(ctx, 'POST', '/auth/v1/signup', { headers: { apikey: ctx.key }, json: { email, password: 'a1b2' } });
  judge(rep, 'sign-up with a 4-character password', weak, 'REFUSED', { why: 'the minimum length is below 4' });
  const t = await obtain(ctx, 'signup', email, { password: pw, label: 'sign-up' });
  if (!t) return;
  judge(rep, 'sign-in before confirming', await call(ctx, 'POST', '/auth/v1/token?grant_type=password', { headers: { apikey: ctx.key }, json: { email, password: pw } }), 'REFUSED');
  judge(rep, 'wrong code of the right length', await verifyCall(ctx, { type: 'signup', email, token: wrongCodeLike(t.code) }), 'REFUSED', { session: true });
  for (const n of [t.code.length - 1, t.code.length + 1]) {
    judge(rep, `code of ${cnt(n)} digits (wrong length)`, await verifyCall(ctx, { type: 'signup', email, token: randDigits(n) }), 'REFUSED', { session: true });
  }
  judge(rep, 'the right code, type=recovery (wrong purpose)', await verifyCall(ctx, { type: 'recovery', email, token: t.code }), 'REFUSED', { session: true });
  const good = await verifyCall(ctx, { type: 'signup', email, token: t.code });
  judge(rep, 'the right code, type=signup', good, 'ACCEPTED', { session: true });
  judge(rep, 'the same code again (reuse)', await verifyCall(ctx, { type: 'signup', email, token: t.code }), 'REFUSED', { session: true });
  judge(rep, 'sign-in after confirming', await call(ctx, 'POST', '/auth/v1/token?grant_type=password', { headers: { apikey: ctx.key }, json: { email, password: pw } }), 'ACCEPTED', { session: true });
}

async function lifeSignupHash(ctx) {
  const { rep } = ctx;
  rep.head('signup-hash: sign-up, confirmation by the link hash');
  const email = aliasEmail(ctx);
  const t = await obtain(ctx, 'signup', email, { password: newPassword(), needHash: true, label: 'sign-up' });
  if (!t || !t.hash) return;
  judge(rep, 'a made-up hash, type=signup', await verifyCall(ctx, { type: 'signup', token_hash: '1'.repeat(56) }), 'REFUSED', { session: true });
  judge(rep, 'the right hash, type=recovery (wrong purpose)', await verifyCall(ctx, { type: 'recovery', token_hash: t.hash }), 'REFUSED', { session: true });
  judge(rep, 'the right hash, type=signup, no key', await verifyCall(ctx, { type: 'signup', token_hash: t.hash }, { key: false }), 'ACCEPTED', { session: true });
  judge(rep, 'the same hash again (reuse)', await verifyCall(ctx, { type: 'signup', token_hash: t.hash }), 'REFUSED', { session: true });
  judge(rep, 'the code from the same email after the hash was used', await verifyCall(ctx, { type: 'signup', email, token: t.code }), 'REFUSED', { session: true });
}

async function lifeRecoveryCode(ctx) {
  const { rep } = ctx;
  rep.head('recovery-code: password recovery by the typed code, and the password change');
  const u = await ensureUser(ctx, aliasEmail(ctx));
  if (!u) return;
  const t = await obtain(ctx, 'recovery', u.email, { label: 'password reset' });
  if (!t) return;
  judge(rep, 'wrong code of the right length', await verifyCall(ctx, { type: 'recovery', email: u.email, token: wrongCodeLike(t.code) }), 'REFUSED', { session: true });
  judge(rep, 'the right code, type=signup (wrong purpose)', await verifyCall(ctx, { type: 'signup', email: u.email, token: t.code }), 'REFUSED', { session: true });
  const good = await verifyCall(ctx, { type: 'recovery', email: u.email, token: t.code });
  if (!judge(rep, 'the right code, type=recovery', good, 'ACCEPTED', { session: true })) return;
  const T = sessionOf(good);
  const put = (headers, pw) => call(ctx, 'PUT', '/auth/v1/user', { headers, json: { password: pw } });
  const p1 = newPassword(), p2 = newPassword(), p3 = newPassword();
  judge(rep, 'PUT /user with the recovery session as Bearer and NO apikey', await put({ authorization: `Bearer ${T}` }, p1), 'REFUSED', { why: 'a password was set without the project key' });
  judge(rep, 'PUT /user with the session as the apikey and as Bearer', await put({ apikey: T, authorization: `Bearer ${T}` }, p2), 'REFUSED', { why: 'a password was set with the session standing in for the key' });
  judge(rep, 'PUT /user with the publishable key and the session (control)', await put({ apikey: ctx.key, authorization: `Bearer ${T}` }, p3), 'ACCEPTED');
  judge(rep, 'the same code again (reuse)', await verifyCall(ctx, { type: 'recovery', email: u.email, token: t.code }), 'REFUSED', { session: true });
  const signIn = pw => call(ctx, 'POST', '/auth/v1/token?grant_type=password', { headers: { apikey: ctx.key }, json: { email: u.email, password: pw } });
  judge(rep, 'sign-in with the old password', await signIn(u.password), 'REFUSED', { session: true });
  judge(rep, 'sign-in with the new password', await signIn(p3), 'ACCEPTED', { session: true });
  const out = await call(ctx, 'POST', '/auth/v1/logout?scope=global', { headers: { apikey: ctx.key, authorization: `Bearer ${T}` } });
  rep.add('sign out everywhere with the recovery session', out.status, outcome(out), 'OBSERVED');
  const after = await call(ctx, 'GET', '/auth/v1/user', { headers: { apikey: ctx.key, authorization: `Bearer ${T}` } });
  rep.add('the recovery session after sign-out', after.status, `${outcome(after)} ${authCodeOf(after.body)}`, 'OBSERVED');
}

async function lifeRecoveryHash(ctx) {
  const { rep } = ctx;
  rep.head('recovery-hash: password recovery by the link hash');
  const u = await ensureUser(ctx, aliasEmail(ctx));
  if (!u) return;
  const t = await obtain(ctx, 'recovery', u.email, { needHash: true, label: 'password reset' });
  if (!t || !t.hash) return;
  judge(rep, 'the right hash, type=signup (wrong purpose)', await verifyCall(ctx, { type: 'signup', token_hash: t.hash }), 'REFUSED', { session: true });
  judge(rep, 'a made-up hash, type=recovery', await verifyCall(ctx, { type: 'recovery', token_hash: '1'.repeat(56) }), 'REFUSED', { session: true });
  judge(rep, 'the right hash, type=recovery, no key', await verifyCall(ctx, { type: 'recovery', token_hash: t.hash }, { key: false }), 'ACCEPTED', { session: true });
  judge(rep, 'the same hash again (reuse)', await verifyCall(ctx, { type: 'recovery', token_hash: t.hash }), 'REFUSED', { session: true });
  judge(rep, 'the code from the same email after the hash was used', await verifyCall(ctx, { type: 'recovery', email: u.email, token: t.code }), 'REFUSED', { session: true });
}

async function lifeSupersede(ctx) {
  const { rep, io } = ctx;
  rep.head('supersede: a second recovery request replaces the first code');
  const u = await ensureUser(ctx, aliasEmail(ctx));
  if (!u) return;
  const first = await obtain(ctx, 'recovery', u.email, { label: 'the FIRST email' });
  if (!first) return;
  if (ctx.flags.source !== 'admin') { io.out('   waiting 61 seconds (the per-user email interval)'); await io.pause(61000); }
  const second = await obtain(ctx, 'recovery', u.email, { label: 'the SECOND, newer email' });
  if (!second) return;
  judge(rep, 'the FIRST code after a second was issued', await verifyCall(ctx, { type: 'recovery', email: u.email, token: first.code }), 'REFUSED', { session: true, why: 'an older code still works: more than one live code per user' });
  judge(rep, 'the SECOND code', await verifyCall(ctx, { type: 'recovery', email: u.email, token: second.code }), 'ACCEPTED', { session: true });
  if (ctx.flags.expirySeconds > 0 && ctx.flags.expirySeconds < 125) rep.note('the expiry you stated is shorter than the gap between the two codes: the first may have expired instead of being replaced');
}

async function lifeExpired(ctx) {
  const { rep, io, flags } = ctx;
  rep.head('expired: a code used after the dashboard expiry');
  const secs = flags.expirySeconds;
  if (!secs || secs > 7200) {
    rep.add('expiry seconds given', null, 'missing or over 7200', 'INCONCLUSIVE (pass --expiry-seconds N, the dashboard value, at most 7200; a longer one needs a day, rerun then)');
    return;
  }
  const u = await ensureUser(ctx, aliasEmail(ctx));
  if (!u) return;
  if (flags.source === 'admin') {
    const a = await obtain(ctx, 'recovery', u.email, { label: 'control' });
    if (!a) return;
    judge(rep, 'control: a fresh code, used at once', await verifyCall(ctx, { type: 'recovery', email: u.email, token: a.code }), 'ACCEPTED', { session: true });
  }
  const b = await obtain(ctx, 'recovery', u.email, { needHash: true, label: 'the code to let expire' });
  if (!b) return;
  io.out(`   waiting ${cnt(secs + 5)} seconds, then asking nothing more: leave this window open`);
  await io.pause((secs + 5) * 1000);
  judge(rep, `the code, ${cnt(secs + 5)} seconds after it was sent`, await verifyCall(ctx, { type: 'recovery', email: u.email, token: b.code }), 'REFUSED', { session: true, why: 'a code worked after the stated expiry' });
  if (b.hash) judge(rep, `its link hash, ${cnt(secs + 5)} seconds after it was sent`, await verifyCall(ctx, { type: 'recovery', token_hash: b.hash }), 'REFUSED', { session: true, why: 'a hash worked after the stated expiry' });
}

const LIFE_STEPS = {
  'verify-direct': { run: lifeVerifyDirect, emails: 0 }, 'signup-code': { run: lifeSignupCode, emails: 1 }, 'signup-hash': { run: lifeSignupHash, emails: 1 },
  'recovery-code': { run: lifeRecoveryCode, emails: 1 }, 'recovery-hash': { run: lifeRecoveryHash, emails: 1 }, supersede: { run: lifeSupersede, emails: 2 }, expired: { run: lifeExpired, emails: 1 },
};

async function modeLifecycle(ctx) {
  const { rep, flags, io } = ctx;
  const only = flags.only.length ? flags.only : Object.keys(LIFE_STEPS);
  const bad = only.filter(s => !LIFE_STEPS[s]);
  if (bad.length) { io.err(`REFUSED: no such step (steps: ${Object.keys(LIFE_STEPS).join(', ')})`); ctx.refused = true; return; }
  const emails = flags.source === 'admin' ? 0 : only.reduce((n, s) => n + LIFE_STEPS[s].emails, 0);
  io.out(`steps: ${only.join(', ')}`);
  io.out(`emails this run: ${cnt(emails)} (the built-in sender allows 2 an hour and only to your team's addresses; custom SMTP allows 30 by default)${flags.source === 'admin' ? ' - codes are minted with the secret key, so this run does NOT test what the project actually emails' : ''}`);
  ctx.baseEmail = await ctx.input('test mailbox address', { env: 'SBCHECK_EMAIL', label: 'Your own mailbox address, for the test accounts (hidden): ', hidden: true, clean: cleanEmail });
  if (!ctx.baseEmail) return;
  const sk = await ctx.input('staging secret key', { env: 'SBCHECK_SERVICE_KEY', label: 'The STAGING project secret key (hidden): ', hidden: true, clean: cleanKey });
  if (!sk) return;
  if (keyKind(sk) !== 'secret') { io.err('REFUSED: that is not a secret key (nothing was sent)'); ctx.refused = true; return; }
  ctx.serviceKey = sk;
  ctx.run = crypto.randomBytes(3).toString('hex');
  ctx.aliasN = 0; ctx.emails = 0; ctx.userIds = [];
  if (!only.includes('verify-direct')) await settingsReport(ctx, rep);
  try {
    for (const s of only) await LIFE_STEPS[s].run(ctx);
  } finally {
    if (!flags.keepUsers) {
      let gone = 0;
      for (const id of ctx.userIds) { const r = await call(ctx, 'DELETE', `/auth/v1/admin/users/${encodeURIComponent(id)}`, { headers: adminHeaders(ctx) }); if (accepted(r)) gone++; }
      rep.note(`test users created: ${cnt(ctx.userIds.length)}, deleted: ${cnt(gone)}`);
    } else rep.note(`test users created: ${cnt(ctx.userIds.length)}, kept (--keep-users)`);
    rep.note(`emails sent this run: ${cnt(ctx.emails)}`);
  }
}

/* -------------------------------------------------------- disable-check mode */

async function modeDisableCheck(ctx) {
  const { rep } = ctx;
  const hk = { apikey: ctx.key };
  rep.head('the project still knows the key');
  const auth = await call(ctx, 'GET', '/auth/v1/settings', { headers: hk });
  if (auth.status !== 200) { rep.add('control: /auth/v1/settings with the key', auth.status, auth.neterr || 'key not accepted', 'INCONCLUSIVE (nothing below counts)'); return; }
  rep.add('control: /auth/v1/settings with the key', auth.status, 'key accepted', 'CONTROL-OK');

  rep.head('the Data API must give no database answer');
  const probes = [
    ['GET', '/rest/v1/zz_probe_none', undefined, 'GET made-up table'],
    ['POST', '/rest/v1/rpc/zz_probe_none', {}, 'POST made-up function'],
    ['GET', '/rest/v1/', undefined, 'GET /rest/v1/ (listing)'],
    ['POST', '/graphql/v1', { query: '{ __typename }' }, 'POST /graphql/v1'],
  ];
  for (const [method, path, json, label] of probes) {
    const r = await call(ctx, method, path, { headers: hk, json });
    const code = dbCodeOf(r.body);
    if (r.status === 0) rep.add(label, 0, r.neterr || 'no answer', 'INCONCLUSIVE');
    else if (code || r.status === 200) rep.add(label, r.status, code ? `db=${code}` : 'answered', 'FAIL (the Data API still answers)');
    else rep.add(label, r.status, 'no database answer', 'PASS (no database answer)');
  }
  rep.note('a PASS here means the Data API gave no database answer. It means "switched off" only if the data-api run made BEFORE the switch showed CONTROL-OK');
  const st1 = await call(ctx, 'GET', '/storage/v1/bucket', { headers: hk });
  rep.add('GET /storage/v1/bucket (not a Data API route)', st1.status, st1.neterr || outcome(st1), 'OBSERVED');

  rep.head('sign-in, recovery and /verify must still work');
  const v = await verifyCall(ctx, { type: 'recovery', token_hash: ZERO_HASH }, { key: false });
  judge(rep, 'POST /verify, all-zero hash, no key', v, 'REFUSED', { session: true });
  const email = await ctx.input('test account address', { env: 'SBCHECK_EMAIL', label: 'Test account address (hidden): ', hidden: true, clean: cleanEmail });
  if (!email) return;
  const password = await ctx.input('test account password', { env: 'SBCHECK_PASSWORD', label: 'Test account password (hidden): ', hidden: true, clean: p => (typeof p === 'string' && p.length >= 6 && p.length <= 200 ? p : null) });
  if (!password) return;
  const si = await call(ctx, 'POST', '/auth/v1/token?grant_type=password', { headers: hk, json: { email, password } });
  if (sessionOf(si)) {
    rep.add('sign in with the test account', si.status, 'ACCEPTED', 'PASS (sign-in works with the Data API off)');
    await call(ctx, 'POST', '/auth/v1/logout', { headers: { ...hk, authorization: `Bearer ${sessionOf(si)}` } });
  } else if (si.status === 400 && authCodeOf(si.body) === 'invalid_credentials') rep.add('sign in with the test account', si.status, 'invalid_credentials', 'INCONCLUSIVE (the address or password is not this project\'s test account)');
  else rep.add('sign in with the test account', si.status, si.neterr || `${outcome(si)} ${authCodeOf(si.body)}`, si.status === 0 || si.status === 429 ? 'INCONCLUSIVE' : 'FAIL (sign-in does not work)');
  const rc = await call(ctx, 'POST', '/auth/v1/recover', { headers: hk, json: { email } });
  judge(rep, 'POST /recover for the test account (sends 1 email)', rc, 'ACCEPTED');
  rep.note('now rerun: lifecycle --only signup-code,recovery-code with the Data API still off: the codes and the password change are the full proof');
}

/* -------------------------------------------------------------- the runner */

const HANDLERS = { 'data-api': modeDataApi, 'auth-headers': modeAuthHeaders, 'verify-keyless': modeVerifyKeyless, lifecycle: modeLifecycle, 'disable-check': modeDisableCheck };

const USAGE = [
  'usage: node scripts/supabase-check.js <data-api|auth-headers|verify-keyless|lifecycle|disable-check> [flags]',
  'flags: --label NAME  --names  --no-key  --keyed-only  --tables schema:table,...',
  '       --digits N  --source email|admin  --only step,...  --expiry-seconds N  --keep-users',
  'the project address and keys come from SBCHECK_URL, SBCHECK_KEY, SBCHECK_SERVICE_KEY,',
  'SBCHECK_EMAIL, SBCHECK_PASSWORD or hidden prompts - never from an argument.',
];
const REFUSALS = {
  usage: 'REFUSED: unknown mode', 'unknown-argument': 'REFUSED: unknown argument', 'secret-argument': 'REFUSED: an argument looks like a key or an address; never type those on the command line',
  'missing-value': 'REFUSED: a flag is missing its value', 'bad-value': 'REFUSED: a flag has a value that is not allowed',
};

/* The run's context: what each mode (and the staging harness) works with. */
function newCtx({ mode, flags, env, io }) {
  const ctx = { mode, flags, env, io, requests: 0, rep: null, base: null, key: null, refused: false };
  ctx.input = async (name, spec) => {
    let raw;
    try {
      raw = await io.ask({ ...spec, id: name }, env);
    } catch (e) {
      io.err(e && e.code === 'NO_TERMINAL'
        ? `REFUSED: ${name} is needed, there is no terminal to hide it in. Set ${spec.env} with: read -rs ${spec.env}; export ${spec.env}`
        : `REFUSED: no ${name} given`);
      ctx.refused = true;
      return null;
    }
    if (spec.optional && String(raw).trim() === '') return '';
    const v = spec.clean ? spec.clean(raw) : raw;
    if (v === null || v === undefined || v === '') {
      io.err(`REFUSED: the ${name} is not in the expected form (nothing was sent)`);
      ctx.refused = true;
      return null;
    }
    return v;
  };
  return ctx;
}

/* The project address, the staging guard when asked for, and the publishable
   key. False when anything is refused; nothing has been sent by then. */
async function bootCtx(ctx, opts, { staging, needsKey = true }) {
  const { io } = ctx;
  const rawUrl = await ctx.input('project address', { env: 'SBCHECK_URL', label: 'Project address, https://<ref>.supabase.co (hidden): ', hidden: true, clean: v => (cleanUrl(v) ? v : null) });
  if (!rawUrl) return false;
  const u = cleanUrl(rawUrl);
  ctx.base = u.base;
  ctx.host = u.host;
  ctx.hostPrefix = u.host.slice(0, 6);
  if (staging && !(await confirmStaging(ctx, opts))) return false;
  if (needsKey) {
    const key = await ctx.input('publishable key', { env: 'SBCHECK_KEY', label: 'Publishable key (hidden): ', hidden: true, clean: cleanKey });
    if (!key) return false;
    if (keyKind(key) === 'secret') {
      io.err('REFUSED: that is a secret key; give the publishable key (nothing was sent)');
      return false;
    }
    ctx.key = key;
  }
  return true;
}

async function main(argv, env = process.env, io = defaultIo(), opts = {}) {
  const parsed = parseArgs(argv);
  if (parsed.error) {
    io.err(REFUSALS[parsed.error] || 'REFUSED');
    for (const l of USAGE) io.err(l);
    return 2;
  }
  const { mode, flags } = parsed;
  const ctx = newCtx({ mode, flags, env, io });
  if (!(await bootCtx(ctx, opts, { staging: STAGING_MODES.has(mode), needsKey: !(mode === 'data-api' && flags.noKey) }))) return 2;

  ctx.rep = makeReport(io, flags.label, ctx.hostPrefix);
  io.out(`supabase-check ${mode}  label=${flags.label}  host starts ${ctx.hostPrefix}`);
  const handler = HANDLERS[mode];
  if (!handler) { io.err('REFUSED: that mode is not available in this build'); return 2; }
  try {
    await handler(ctx);
  } catch (e) {
    io.err(`STOPPED: internal error (${netWord(e)})`);
    ctx.rep.table();
    return 3;
  }
  if (ctx.refused) return 2;
  ctx.rep.table();
  io.out(`requests sent: ${cnt(ctx.requests)}`);
  return ctx.rep.exitCode();
}

/* Staging-only modes: the typed word, the typed host name, the host's first
   six characters printed for the eye, and a refusal for a production project.
   Nothing is sent before this passes. */
async function confirmStaging(ctx, opts) {
  const { io, env } = ctx;
  const deny = opts.denyRefSha256 || PRODUCTION_REF_SHA256;
  const ref = ctx.host.split('.')[0];
  if (deny.includes(crypto.createHash('sha256').update(ref).digest('hex'))) {
    io.err('REFUSED: this is a production project. This mode runs on a staging project only. Nothing was sent.');
    return false;
  }
  io.out(`staging host starts: ${ctx.hostPrefix}`);
  const w = await ctx.input('confirmation word', { env: 'SBCHECK_CONFIRM_WORD', label: 'Type the word staging: ', hidden: false, clean: v => String(v).trim() });
  if (!w) return false;
  if (w !== 'staging') { io.err('REFUSED: the word typed was not "staging". Nothing was sent.'); return false; }
  const h = await ctx.input('confirmation host', { env: 'SBCHECK_CONFIRM_HOST', label: 'Type the project host name (hidden): ', hidden: true, clean: v => String(v).trim().toLowerCase() });
  if (!h) return false;
  if (h !== ctx.host.toLowerCase()) { io.err('REFUSED: the host typed does not match the project address. Nothing was sent.'); return false; }
  return true;
}

module.exports = {
  main, parseArgs, cleanUrl, cleanKey, keyKind, dbCodeOf, authCodeOf, listingCounts, exposedFrom,
  call, makeReport, defaultIo, confirmStaging, cleanEmail, hiddenQuestion, fragmentOf, newCtx, bootCtx,
  ensureUser, aliasEmail, adminHeaders, sessionOf, sha224, randDigits, newPassword, judge, verifyCall, settingsReport, modeVerifyKeyless, LIFE_STEPS,
  ZERO_HASH, NOSE_TABLES, PRODUCTION_REF_SHA256, HANDLERS, STAGING_MODES, accepted, refusal, outcome, st, cnt, word, isObj, netWord,
};

if (require.main === module) {
  process.on('uncaughtException', e => { process.stderr.write(`STOPPED: unexpected error (${netWord(e)})\n`); process.exit(3); });
  process.on('unhandledRejection', e => { process.stderr.write(`STOPPED: unexpected error (${netWord(e)})\n`); process.exit(3); });
  main(process.argv.slice(2)).then(code => { process.exitCode = code; });
}
