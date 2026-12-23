'use strict';
/* Where test/sign-in-e2e-test.mjs runs. A target is
 *   { name, base, has, addUser(), getCode(), address(), close(), ... }
 * and `has` says what it can do, so a scenario that needs more is skipped by
 * name rather than failing or passing on nothing.
 *
 * localTarget()    the default, and what every gate run uses. dist/ as Netlify
 *                  serves it (its _headers included), the REAL account functions
 *                  in this process, Netlify Blobs in memory
 *                  (functions-harness.js) and Supabase stood in for on
 *                  127.0.0.1 (fake-supabase.js), whose mailbox gives the codes.
 *                  HTTPS, with a certificate made for this run and deleted: the
 *                  session cookie is Secure, and WebKit drops one sent over
 *                  plain http, even on 127.0.0.1.
 * stagingTarget()  a staging site and ITS OWN Supabase project, from the
 *                  environment (below). Accounts are made and deleted with the
 *                  project's secret key; no inbox is read: a code is minted with
 *                  /admin/generate_link, which replaces the one emailed.
 *
 *   NOSE_E2E_URL          the staging site; its host name must contain "staging"
 *   SBCHECK_URL           that site's own Supabase project (as supabase-check.js)
 *   SBCHECK_SERVICE_KEY   the staging project's secret key
 *   NOSE_E2E_EMAIL        optional. The sign-up and reset pages make Supabase
 *                         send a real email, so those scenarios run only with a
 *                         mailbox you own here; addresses are name+tag@domain
 */
const { execFileSync } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const https = require('https');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');
const { ROOT, makeBlobs, loadFunctions } = require('./functions-harness.js');
const { createFake } = require('./fake-supabase.js');

const DIST = path.join(ROOT, 'dist');
const FUNCTIONS = ['auth-signup', 'auth-confirm', 'auth-login', 'auth-logout', 'auth-me', 'auth-reset', 'auth-reset-finish', 'palate-sync'];
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.avif': 'image/avif',
  '.woff2': 'font/woff2', '.json': 'application/json', '.txt': 'text/plain; charset=utf-8' };
const newPassword = () => `e2e ${crypto.randomBytes(12).toString('hex')}`;

/* The headers dist/_headers gives every path (its "/*" block). */
function siteHeaders() {
  const out = {};
  let all = false;
  for (const line of fs.readFileSync(path.join(DIST, '_headers'), 'utf8').split('\n')) {
    if (/^\S/.test(line)) { all = line.trim() === '/*'; continue; }
    const m = /^\s+([^:\s][^:]*):\s*(.*)$/.exec(line);
    if (all && m) out[m[1].trim()] = m[2].trim();
  }
  return out;
}

/* A key and certificate for 127.0.0.1, good for one day, never kept. */
function certificate() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nose-sign-in-e2e-'));
  try {
    const key = path.join(dir, 'key.pem'), cert = path.join(dir, 'cert.pem');
    try {
      execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=127.0.0.1',
        '-addext', 'subjectAltName=IP:127.0.0.1', '-keyout', key, '-out', cert], { stdio: 'pipe' });
    } catch (e) {
      throw new Error(e.code === 'ENOENT' ? 'openssl is not on the PATH - on Windows, run this in Git Bash' : `openssl made no certificate: ${String(e.stderr || e.message).slice(-300)}`);
    }
    return { key: fs.readFileSync(key), cert: fs.readFileSync(cert) };
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

async function localTarget() {
  if (!fs.existsSync(path.join(DIST, 'account/index.html'))) throw new Error('dist/ has no account page - run: bash build.sh');
  /* 900 s is the live project's code expiry since 2026-12-19. */
  const fake = createFake({ otpExp: 900 });
  const blobs = makeBlobs();
  const problems = [];   // requests nothing here should make
  const log = [];        // what the functions print

  const supabase = await fake.start();
  const SET = { SUPABASE_URL: supabase, SUPABASE_SERVICE_KEY: fake.cfg.secretKey, SUPABASE_PUBLISHABLE_KEY: fake.cfg.publishableKey,
    NOSE_THROTTLE_SECRET: undefined, NOSE_CODE_LENGTH_VERIFIED: undefined };
  const savedEnv = Object.fromEntries(Object.keys(SET).map(k => [k, process.env[k]]));
  const setEnv = vars => { for (const [k, v] of Object.entries(vars)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } };
  setEnv(SET);

  const realFetch = globalThis.fetch;
  globalThis.fetch = (url, init) => {
    if (!String(url).startsWith(`${supabase}/`)) { problems.push('a function called another host'); throw new Error('blocked: not the stand-in'); }
    return realFetch(url, init);
  };
  const savedConsole = { warn: console.warn, error: console.error };
  for (const k of Object.keys(savedConsole)) console[k] = (...a) => log.push(a.map(x => (typeof x === 'string' ? x : JSON.stringify(x))).join(' '));

  /* Each function at the one path Netlify serves it at: its own config.path, or the default. */
  const files = FUNCTIONS.map(f => `netlify/functions/${f}.js`);
  await loadFunctions(blobs, files);
  const routes = new Map();
  for (const [i, f] of files.entries()) {
    const mod = await import(pathToFileURL(path.join(ROOT, f)).href);
    routes.set((mod.config && mod.config.path) || `/.netlify/functions/${FUNCTIONS[i]}`, mod.default);
  }

  const HEADERS = siteHeaders();
  let base = null;
  async function answer(req, res) {
    const url = new URL(req.url, base);
    const handler = routes.get(url.pathname);
    if (handler) {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const headers = new Headers();
      for (const [k, v] of Object.entries(req.headers)) if (!k.startsWith(':')) headers.set(k, Array.isArray(v) ? v.join(', ') : v);
      const hasBody = !['GET', 'HEAD'].includes(req.method);
      const reply = await handler(new Request(url, { method: req.method, headers, body: hasBody ? Buffer.concat(chunks) : undefined }));
      const out = { ...HEADERS, ...Object.fromEntries(reply.headers) };
      const cookies = reply.headers.getSetCookie();
      if (cookies.length) out['set-cookie'] = cookies;
      res.writeHead(reply.status, out);
      res.end(Buffer.from(await reply.arrayBuffer()));
      return;
    }
    let p = decodeURIComponent(url.pathname);
    if (p === '/app' || p === '/app/') p = '/app.html';   // _redirects: a 200 rewrite
    if (p.endsWith('/')) p += 'index.html';
    const file = path.normalize(path.join(DIST, p));
    if (req.method !== 'GET' || !file.startsWith(DIST + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
      if (/^\/(\.netlify|api)\//.test(p)) problems.push(`no such function here: ${req.method} ${p}`);
      res.writeHead(404, HEADERS); res.end(); return;
    }
    res.writeHead(200, { ...HEADERS, 'content-type': TYPES[path.extname(file)] || 'application/octet-stream' });
    res.end(fs.readFileSync(file));
  }
  const server = https.createServer(certificate(), (req, res) => {
    answer(req, res).catch(e => { problems.push(`the local site failed: ${e.message}`); if (!res.headersSent) res.writeHead(500); res.end(); });
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  base = `https://127.0.0.1:${server.address().port}`;

  return {
    name: 'local', base, problems, log,
    has: { mail: true, clock: true, calls: true },
    address: tag => `${tag}@shopper.example`,
    newPassword,
    async addUser(email, password) { fake.addUser(email, password); },
    /* The code in the newest email of that kind ('signup' or 'recovery'), or null. */
    async getCode(kind, email) { const m = fake.latest(kind, email); return m && m.code; },
    mailCount: email => fake.mailbox.filter(m => m.email === email).length,
    /* How many calls Supabase has had to one auth path ('verify', 'recover'...). */
    calls: name => fake.calls.filter(c => c.path === `/auth/v1/${name}`).length,
    advance: ms => fake.advance(ms),
    async close() {
      server.closeAllConnections();
      await new Promise(r => server.close(r));
      await fake.stop();
      globalThis.fetch = realFetch;
      Object.assign(console, savedConsole);
      setEnv(savedEnv);
    },
  };
}

/* It cannot see which project the SITE uses; the test's first scenario finds out
   (sign-in-e2e-test.mjs stops there on a mismatch).
   Refuses before any request: the live site, the live Supabase projects
   (supabase-check.js's list), and a host that does not call itself staging. */
function stagingTarget(env = process.env) {
  const sc = require('../../scripts/supabase-check.js');
  const refuse = why => { throw new Error(`REFUSED: ${why}. Nothing was sent.`); };
  let site, project;
  try { site = new URL(env.NOSE_E2E_URL); } catch { refuse('NOSE_E2E_URL is not an address'); }
  const loopback = h => h === '127.0.0.1' || h === 'localhost';
  if (/^(www\.)?nose-app\.com$/i.test(site.hostname)) refuse('NOSE_E2E_URL is the live site');
  if (!loopback(site.hostname) && !/staging/i.test(site.hostname)) refuse('the host name in NOSE_E2E_URL does not contain "staging"');
  if (site.protocol !== 'https:') refuse('NOSE_E2E_URL must be https');
  try { project = new URL(env.SBCHECK_URL); } catch { refuse('SBCHECK_URL is not set to the staging project'); }
  if (!loopback(project.hostname) && project.protocol !== 'https:') refuse('SBCHECK_URL must be https');
  if (!loopback(project.hostname) && !/^[a-z0-9]+\.supabase\.co$/i.test(project.hostname)) refuse('SBCHECK_URL is not a project address (https://<project>.supabase.co)');
  const ref = project.hostname.toLowerCase().split('.')[0];
  if (sc.PRODUCTION_REF_SHA256.includes(crypto.createHash('sha256').update(ref).digest('hex'))) refuse('SBCHECK_URL is a live project');
  const key = env.SBCHECK_SERVICE_KEY;
  if (!key || sc.keyKind(key) !== 'secret') refuse('SBCHECK_SERVICE_KEY is not a secret key');
  const mailbox = env.NOSE_E2E_EMAIL || '';
  if (mailbox && !/^[^\s@+]+@[^\s@]+\.[^\s@]+$/.test(mailbox)) refuse('NOSE_E2E_EMAIL must be a plain address, with no "+"');

  const run = crypto.randomBytes(4).toString('hex');
  const made = new Map();   // address -> id, everything to delete at the end
  const passwords = new Map();
  const admin = async (method, p, body) => {
    const res = await fetch(`${project.origin}/auth/v1/admin/${p}`, { method,
      headers: { apikey: key, authorization: `Bearer ${key}`, 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`the staging project answered ${res.status} to ${method} /admin/${p.split('/')[0]}`);
    return data;
  };
  return {
    name: 'staging', base: site.origin, problems: [], log: [],
    has: { mail: Boolean(mailbox), clock: false, calls: false },
    address(tag) {
      const [name, domain] = (mailbox || 'nose-e2e@shopper.example').split('@');
      return `${name}+e2e-${run}-${tag}@${domain}`;
    },
    newPassword,
    async addUser(email, password) { made.set(email, (await admin('POST', 'users', { email, password, email_confirm: true })).id); },
    notePassword: (email, password) => passwords.set(email, password),
    async getCode(kind, email) {
      const d = await admin('POST', 'generate_link', kind === 'signup' ? { type: 'signup', email, password: passwords.get(email) } : { type: 'recovery', email });
      made.set(email, d.id || (d.user && d.user.id));
      return d.email_otp || (d.properties && d.properties.email_otp) || null;
    },
    async close() {
      let left = 0;
      for (const id of made.values()) try { await admin('DELETE', `users/${id}`); } catch { left++; }
      if (left) throw new Error(`${left} test account(s) could not be deleted from the staging project - delete the "+e2e-${run}-" addresses in its dashboard`);
    },
  };
}

module.exports = { localTarget, stagingTarget };
