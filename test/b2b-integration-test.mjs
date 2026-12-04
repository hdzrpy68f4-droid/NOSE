#!/usr/bin/env node
/* NOSE - <nose-matches> on simulated dispensary storefronts, over the real
 * data path.
 *
 *   node test/b2b-integration-test.mjs       expect: b2b-integration clean
 *
 * After the build. The chain: a catalog CSV -> netlify/functions/b2b-catalog.js
 * -> PGlite (every migration, statements run as nose_b2b) -> the batch reader
 * (scripts/b2b-read-catalog.js, its fetch, text extraction and parser, on
 * fixture reports) -> netlify/functions/b2b-feed.js -> a pinned release built
 * from this tree -> a real browser, on a store origin apart from NOSE's.
 *
 * WHAT IS STOOD IN FOR: the network the reader fetches from; pg and Blobs; the
 * release's serving (b2b-release-test covers the function); and the origin
 * names. The database holds https origins only, so the local server hands the
 * feed function the store's registered https name in place of its local one,
 * and puts the local one back on the reply. Every other Origin is passed on
 * untouched, for the function to answer.
 *
 * These are simulations of things third-party storefronts do. Passing them
 * does not show that the widget works on any real platform.
 *
 * Not repeated here: b2b-widget-test (what leaves the page, consent, each
 * mode's ranking, keyboard, an altered release, the guide's CSP),
 * b2b-widget-modes-test (native contrast, tokens, launchers by keyboard, the
 * mode x look x size matrix at 390 and 1280), b2b-catalog-test and
 * b2b-endpoints-test (the functions' refusals and replies).
 *
 * A check whose name starts "KNOWN LIMITATION" pins what the widget does
 * today. If the widget changes, that check fails: update it with the change.
 *
 * Needs Playwright with Chromium and Firefox (WebKit is left out on Windows
 * and run by CI). NOSE_ENGINES=chromium (say) runs fewer, by hand.
 * Aroma and flavour only.
 */

import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import Module, { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LIB = path.join(ROOT, 'netlify/functions/lib');
for (const k of ['NOSE_DB_URL', 'NOSE_DB_ADMIN_URL', 'NOSE_B2B_DB_URL', 'B2B_ENABLED', 'NETLIFY_SITE_ID', 'NETLIFY_AUTH_TOKEN']) delete process.env[k];

let finished = false;
process.on('exit', code => {
  if (!finished && code === 0) {
    process.stderr.write('b2b-integration: stopped before the last check - NOT clean\n');
    process.exitCode = 1;
  }
});

let failures = 0;
let ENGINE = null;
function check(name, ok, detail) {
  if (ENGINE) name = `${ENGINE}: ${name}`;
  if (ok) { console.log(`ok    ${name}`); return; }
  failures++;
  console.log(`FAIL  ${name}${detail === undefined ? '' : `\n      ${String(typeof detail === 'string' ? detail : JSON.stringify(detail)).slice(0, 700)}`}`);
}
const note = text => console.log(`note  ${ENGINE ? `${ENGINE}: ` : ''}${text}`);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function loadPlaywright() {
  for (const id of ['playwright', '@playwright/test']) { try { return require(id); } catch {} }
  try { return require(path.join(execFileSync('npm', ['root', '-g'], { encoding: 'utf8' }).trim(), 'playwright')); } catch {}
  return null;
}
const playwright = loadPlaywright();
if (!playwright) { console.error('FAIL: Playwright is not installed - run: npm install --no-save playwright@1.64.1 && npx playwright install chromium firefox'); process.exit(1); }

/* ================================================= the database and the functions */

let pglite = null;
let pgDown = false;
let chain = Promise.resolve();
/* one statement at a time: the role is set on the one shared session */
const asB2b = { query: (sql, params) => {
  const run = chain.then(async () => {
    await pglite.exec('set role nose_b2b');
    try { return await pglite.query(sql, params); } finally { await pglite.exec('reset role'); }
  });
  chain = run.catch(() => {});
  return run;
} };
class FakeClient {
  on() {}
  async connect() { if (pgDown) throw new Error('stand-in: no database'); }
  query(sql, params) { return asB2b.query(sql, params); }
  async end() {}
}
const FAKE_PG = path.join(ROOT, 'test', '.b2b-integration-test-pg.js');
{
  const m = new Module(FAKE_PG);
  m.filename = FAKE_PG; m.loaded = true; m.exports = { Client: FakeClient };
  require.cache[FAKE_PG] = m;
  const resolve = Module._resolveFilename;
  Module._resolveFilename = function (request, ...rest) { return request === 'pg' ? FAKE_PG : resolve.call(this, request, ...rest); };
}

const { loadFunctions, makeBlobs } = require(path.join(ROOT, 'test/lib/functions-harness.js'));
const version = require(path.join(LIB, 'version.js'));
const b2b = require(path.join(LIB, 'b2b-store.js'));
const releases = require(path.join(LIB, 'b2b-releases.js'));
const rel = require(path.join(ROOT, 'scripts/b2b-release.js'));
const admin = require(path.join(ROOT, 'scripts/b2b-store.js'));
const reader = require(path.join(ROOT, 'scripts/b2b-read-catalog.js'));
const format = require(path.join(LIB, 'b2b-catalog-format.js'));
const { parseCoa } = require(path.join(LIB, 'parse-coa.js'));

const [catalogFn, feedFn] = await loadFunctions(makeBlobs(), ['netlify/functions/b2b-catalog.js', 'netlify/functions/b2b-feed.js']);

const { PGlite } = await import('@electric-sql/pglite');
pglite = new PGlite();
const MIGRATIONS = path.join(ROOT, 'supabase/migrations');
for (const f of fs.readdirSync(MIGRATIONS).filter(f => f.endsWith('.sql')).sort()) await pglite.exec(fs.readFileSync(path.join(MIGRATIONS, f), 'utf8'));
const adminDb = { query: (sql, params) => pglite.query(sql, params) };

const fakeUrl = new URL('postgresql://aws-0-us-east-1.pooler.supabase.com:6543/postgres');
fakeUrl.username = 'nose_b2b.abcdefghijklmnopqrst';
fakeUrl.password = 'not-a-real-password';
process.env.NOSE_B2B_DB_URL = fakeUrl.toString();
process.env.B2B_ENABLED = '1';
version.pin({ parserVersion: 'abc1234', extractorVersion: 'abc123456789', deployContext: 'production' });

const SHOP = 'https://shop.example';
async function makeStore(slug) {
  const lines = [];
  await admin.runCommand(admin.parseArgs(['create', slug, '--name', 'Test Shop', '--origin', SHOP]), { db: adminDb, log: l => lines.push(String(l)) });
  const keys = [...lines.join('\n').matchAll(/n[sp]k_[0-9a-f]{64}/g)].map(m => m[0]);
  const id = (await adminDb.query('select id::text as id from b2b.stores where slug = $1', [slug])).rows[0].id;
  return { slug, id, secret: keys.find(k => k.startsWith('nsk_')), key: keys.find(k => k.startsWith('npk_')) };
}

const csvCell = v => { const s = v === undefined || v === null ? '' : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
const csvOf = rows => [format.COLUMNS.join(','), ...rows.map(r => format.COLUMNS.map(c => csvCell(r[c])).join(','))].join('\n') + '\n';
async function upload(store, rows) {
  const res = await catalogFn(new Request('https://nose-app.com/.netlify/functions/b2b-catalog', {
    method: 'POST', headers: { authorization: `Bearer ${store.secret}`, 'content-type': 'text/csv; charset=utf-8' }, body: Buffer.from(csvOf(rows))
  }));
  return { status: res.status, json: await res.json() };
}
async function feedDirect(key, origin = SHOP) {
  const res = await feedFn(new Request(`https://nose-app.com/.netlify/functions/b2b-feed?key=${key}`, { headers: origin === null ? {} : { origin } }));
  return { status: res.status, headers: res.headers, body: Buffer.from(await res.arrayBuffer()) };
}

/* ------------------------------------------------------------- the catalog */

const PDFS = {
  A: 'KAY-PRR-001', B: 'KAY-LRS-002', C: 'KAY-CAR-001', D: 'KAY-FLW-001', E: 'KAY-FLW-003', F: 'MCL-FLW-002', G: 'ACS-FLW-002',
  REFUSED: 'hemp-bombs-cbd-gummies-50-count-750mg-of-cbd-COA'
};
const SERVED_REPORTS = Object.fromEntries(Object.values(PDFS).map(n => [`https://coa.example/${n}.pdf`, fs.readFileSync(path.join(ROOT, 'test/fixtures/pdf', `${n}.pdf`))]));
SERVED_REPORTS['https://coa.example/broken.pdf'] = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(900, 0x41)]);
async function reportFetch(url) {
  const u = String(url);
  if (u === 'https://coa.example/down.pdf') return new Response('down', { status: 503 });
  return SERVED_REPORTS[u] ? new Response(SERVED_REPORTS[u], { status: 200 }) : new Response('nothing here', { status: 404 });
}
async function readReports(store) {
  const saved = globalThis.fetch;
  globalThis.fetch = reportFetch;
  try {
    return await reader.readStore({ slug: store.slug, limit: null, dryRun: false, reread: false }, { client: asB2b, pauseMs: 0, wait: async () => {} });
  } finally { globalThis.fetch = saved; }
}

const row = (id, over = {}) => ({
  product_id: `P-${id}`, batch_id: id, category: 'flower', route: 'smoking', name: `Test Jar ${id}`, brand: 'Test Brand',
  coa_url: `https://coa.example/${PDFS.A}.pdf`, in_stock: 'yes', product_url: `https://shop.example/p/${id}`, thc_percent: '21.4', cbd_percent: '0.1', ...over
});
const report = n => `https://coa.example/${n}.pdf`;
const CATALOG = [
  row('MINE1', { coa_url: report(PDFS.A), in_stock: 'no', name: 'The Usual' }),
  row('MINE2', { coa_url: report(PDFS.D) }),
  row('Mixed-Case-7', { coa_url: report(PDFS.E) }),
  row('GOOD1', { coa_url: report(PDFS.B) }),
  row('GOOD2', { coa_url: report(PDFS.C) }),
  row('GOOD3', { coa_url: report(PDFS.F) }),
  row('GOOD4', { coa_url: report(PDFS.G) }),
  row('BARE', { coa_url: report(PDFS.D), brand: '', product_url: '', thc_percent: '', cbd_percent: '' }),
  row('NOLINK', { coa_url: '' }),
  row('GONE404', { coa_url: report('missing') }),
  row('DOWN503', { coa_url: report('down') }),
  row('BROKEN', { coa_url: report('broken') }),
  row('REFUSED', { coa_url: report(PDFS.REFUSED) }),
  row('PRIVATE', { coa_url: 'https://10.0.0.7/report.pdf' })
];
const UNSCORED = ['NOLINK', 'GONE404', 'DOWN503', 'BROKEN', 'REFUSED', 'PRIVATE'];

const shop = await makeStore('int-shop');
const first = await upload(shop, CATALOG);
check('data path: the catalog function takes the CSV, every row', first.status === 200 && first.json.upserted === CATALOG.length && !first.json.refused.length, first);
const read = await readReports(shop);
const outcomes = Object.fromEntries(read.done.map(d => [d.batchId, d.outcome]));
const FEED_REPLY = await feedDirect(shop.key);
const FEED = JSON.parse(FEED_REPLY.body);
const inFeed = id => FEED.batches.find(b => b.batch_id === id);
check('data path: the reader reads the fixture reports - eight accepted into the feed with terpenes and a total',
  ['MINE1', 'MINE2', 'Mixed-Case-7', 'GOOD1', 'GOOD2', 'GOOD3', 'GOOD4', 'BARE'].every(id => inFeed(id).usable === true && inFeed(id).terps && inFeed(id).total_terpenes > 0), outcomes);
check('(f) no link, 404, 503, an unreadable PDF and a refused address reach the feed with usable null or false and no figure',
  UNSCORED.every(id => inFeed(id).usable !== true && inFeed(id).terps === null && inFeed(id).total_terpenes === null),
  UNSCORED.map(id => [id, inFeed(id).usable, outcomes[id]]));
check('(f) the parser\'s refusal is usable false; a link that gave no report, or none at all, is null',
  inFeed('REFUSED').usable === false && ['NOLINK', 'GONE404', 'DOWN503', 'PRIVATE'].every(id => inFeed(id).usable === null),
  UNSCORED.map(id => [id, inFeed(id).usable, outcomes[id]]));

/* ====================================================== the two origins */

const RELEASE = rel.build({ version: 1, source: rel.treeSource(ROOT) });
const SERVED = { '1/nose-matches.js': RELEASE.js, '1/nose-matches.css': RELEASE.css };
const GUIDE = fs.readFileSync(path.join(ROOT, 'docs/B2B-INTEGRATION.md'), 'utf8');
const GUIDE_CSP_LINES = [...GUIDE.matchAll(/^(script-src|style-src|connect-src) +(.+)$/gm)].map(m => [m[1], m[2].trim().split(/ +/)]);
const S = require(path.join(ROOT, 'js', fs.readdirSync(path.join(ROOT, 'js')).find(f => /^b2b-strings\.[0-9a-f]{8}\.js$/.test(f))));
const R = require(path.join(ROOT, 'js', fs.readdirSync(path.join(ROOT, 'js')).find(f => /^b2b-rank\.[0-9a-f]{8}\.js$/.test(f))));

const received = [];
let NOSE = null, STORE = null, WWW = null;
let fault = null;                 // null | 'hang' | 'garbage' | 'html' | 'shape' | function(feed) -> feed
const feedBytes = [];
const listen = handler => new Promise(resolve => {
  const server = http.createServer((req, res) => {
    req.resume();
    Promise.resolve(handler(req, res)).catch(e => { console.error(e); res.writeHead(500); res.end(); });
  });
  server.listen(0, '127.0.0.1', () => resolve(server));
});

const FEED_PATH = '/.netlify/functions/b2b-feed';
const noseServer = await listen(async function nose(req, res) {
  const u = new URL(req.url, 'http://x');
  const entry = { origin: 'nose', method: req.method, path: u.pathname, bytes: 0, gzip: 0, br: 0 };
  received.push(entry);
  const send = (status, headers, body = Buffer.alloc(0)) => {
    entry.status = status; entry.bytes = body.length; entry.body = body;
    res.writeHead(status, headers);
    res.end(req.method === 'HEAD' ? undefined : body);
  };
  const origin = req.headers.origin;
  if (u.pathname === FEED_PATH) {
    if (fault === 'hang') return;
    const mapped = origin === STORE ? SHOP : origin === WWW ? 'https://www.shop.example' : origin;
    const headers = mapped === undefined ? {} : { origin: mapped };
    const reply = await feedFn(new Request(`https://nose-app.com${req.url}`, { method: req.method, headers }));
    const out = Object.fromEntries(reply.headers);
    if (out['access-control-allow-origin'] === mapped) out['access-control-allow-origin'] = origin;
    let body = Buffer.from(await reply.arrayBuffer());
    if (reply.status === 200) {
      if (fault === 'garbage') body = Buffer.from('{"store":{},"batches":[');
      else if (fault === 'html') { body = Buffer.from('<!doctype html><title>Maintenance</title>'); out['content-type'] = 'text/html'; }
      else if (fault === 'shape') body = Buffer.from('{"error":"nothing here"}');
      else if (typeof fault === 'function') body = Buffer.from(JSON.stringify(fault(JSON.parse(body))));
      else feedBytes.push(body);
    }
    return send(reply.status, out, body);
  }
  const wanted = releases.parsePath(u.pathname);
  if (wanted) {
    const bytes = SERVED[`${wanted.version}/${wanted.file}`];
    return bytes ? send(200, releases.headers(wanted.file), bytes) : send(404, { 'cache-control': 'no-store' });
  }
  if (/^\/css\/fonts\/[\w.-]+\.woff2$/.test(u.pathname)) {
    /* as _headers serves them */
    return send(200, { 'content-type': 'font/woff2', 'access-control-allow-origin': '*', 'cache-control': 'public, max-age=31536000, immutable' },
      fs.readFileSync(path.join(ROOT, u.pathname)));
  }
  return send(404, {});
});
NOSE = `http://127.0.0.1:${noseServer.address().port}`;

/* A store page: { widgets, css, before (script run ahead of the widget),
   csp (nonce -> policy | null), tag ('release' | 'twice' | 'none' | 'rehost' |
   'inline' | 'inject' | 'nonce' | 'bare'), frame (sandbox value) }. */
const CASES = {};
const esc = s => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
const guideCsp = (replace = {}) => GUIDE_CSP_LINES.map(([d, sources]) => replace[d] !== undefined ? `${d} ${replace[d]}`
  : [d, ...(d === 'connect-src' ? [] : ["'self'"]), ...sources.map(x => x.replace('https://nose-app.com', NOSE))].join(' ')).join('; ');
const widgetTag = w => `<nose-matches${Object.entries(w).map(([k, v]) => ` ${k}="${esc(v)}"`).join('')}></nose-matches>`;
const releaseUrl = () => `${NOSE}${releases.releasePath(1, releases.JS)}`;
const releaseTag = (extra = '') => `<script src="${releaseUrl()}" integrity="${RELEASE.sri.js}" crossorigin="anonymous" referrerpolicy="no-referrer" defer${extra}></script>`;
const BASE_CSS = 'body{margin:0;font:16px/1.5 system-ui,sans-serif}main{max-width:960px;margin:0 auto;padding:0 16px}';
function storeHandler(req, res) {
  const u = new URL(req.url, 'http://x');
  const name = u.searchParams.get('case');
  const c = CASES[name];
  const send = (type, body, headers = {}) => { res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store', ...headers }); res.end(body); };
  if (u.pathname === '/optimised.js') return send('text/javascript', RELEASE.js);
  if (u.pathname === '/frame.html' && c) return send('text/html; charset=utf-8', `<!doctype html><title>frame</title><iframe sandbox="${c.frame}" src="/shop.html?case=${name}" width="900" height="700"></iframe>`);
  if (!c) { res.writeHead(404); return res.end(); }
  if (u.pathname === '/page.css') return send('text/css', BASE_CSS + (c.css || ''));
  if (u.pathname === '/before.js') return send('text/javascript', c.before || '');
  if (u.pathname === '/inject.js') return send('text/javascript',
    `var s=document.createElement('script');s.src=${JSON.stringify(releaseUrl())};s.integrity=${JSON.stringify(RELEASE.sri.js)};s.crossOrigin='anonymous';s.referrerPolicy='no-referrer';setTimeout(function(){document.body.appendChild(s)},50);`);
  if (u.pathname !== '/shop.html') { res.writeHead(404); return res.end(); }
  const nonce = crypto.randomBytes(16).toString('base64');
  const kind = c.tag || 'release';
  const tags = {
    release: releaseTag(), twice: releaseTag() + releaseTag(), none: '',
    rehost: '<script src="/optimised.js" defer></script>',
    inline: `<script>${RELEASE.js.toString('utf8').replace(/<\/(script)/gi, '<\\/$1')}</script>`,
    inject: `<script src="/inject.js?case=${name}" defer></script>`,
    nonce: releaseTag(` nonce="${nonce}"`)
  }[kind];
  const own = kind === 'nonce' ? ` nonce="${nonce}"` : '';
  const csp = c.csp === undefined ? null : c.csp(nonce);
  send('text/html; charset=utf-8', `<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>A test store</title>
<link rel="stylesheet" href="/page.css?case=${name}">${c.before ? `<script src="/before.js?case=${name}"${own}></script>` : ''}</head>
<body>${c.body || ''}<main><h1>A test store</h1>\n${(c.widgets || []).map(widgetTag).join('\n')}</main>\n${kind === 'inline' ? tags : ''}${kind === 'inline' ? '' : tags}</body></html>`,
    csp ? { 'Content-Security-Policy': csp } : {});
}
const storeServer = await listen(storeHandler);
const wwwServer = await listen(storeHandler);
STORE = `http://localhost:${storeServer.address().port}`;
WWW = `http://localhost:${wwwServer.address().port}`;

/* ============================================================ the browser */

const ALL_ENGINES = process.platform === 'win32' ? ['chromium', 'firefox'] : ['chromium', 'webkit', 'firefox'];
if (process.platform === 'win32' && !process.env.NOSE_ENGINES) console.log('note  WebKit is not run on Windows: Playwright\'s Windows build behaves unlike Safari. GitHub and the Codespace run it.');
const ENGINES = (process.env.NOSE_ENGINES || ALL_ENGINES.join(',')).split(',').filter(Boolean);
let browser = null;

const day = back => new Date(Date.now() - back * 86400000).toISOString().slice(0, 10);
const PURCHASES = [['MINE1', 5], ['MINE1', 30], ['MINE2', 60]].map(([batchId, back]) => ({ batchId, day: day(back) }));
const ROUTES = ['smoking', 'inhalation'];
const RAIL = (more = {}) => ({ key: shop.key, mode: 'rail', category: 'flower', routes: JSON.stringify(ROUTES), purchases: JSON.stringify(PURCHASES), consent: 'granted', ...more });
const SOLD = (more = {}) => RAIL({ mode: 'sold-out', ...more });
const VOTE = (more = {}) => RAIL({ mode: 'vote', product: 'P-MINE2', ...more });

let seq = 0;
async function open(spec, { origin, context: given, viewport = { width: 1280, height: 900 }, touch = false } = {}) {
  const name = `c${++seq}`;
  CASES[name] = spec;
  const context = given || await browser.newContext({ viewport, hasTouch: touch });
  const page = await context.newPage();
  page.setDefaultTimeout(45000);   /* generous: a slow CI machine */
  const c = { name, context, page, errors: [], warnings: [], mark: received.length, own: !given };
  page.on('pageerror', e => c.errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') c.errors.push(m.text()); if (m.type() === 'warning') c.warnings.push(m.text()); });
  await page.goto(`${origin || STORE}/${spec.frame !== undefined ? 'frame' : 'shop'}.html?case=${name}`);
  await idle(page);
  return c;
}
/* waits for what a slower machine may not have done yet; the check after it says what failed */
const until = async (ok, ms = 20000) => { const end = Date.now() + ms; while (!(await ok()) && Date.now() < end) await new Promise(r => setTimeout(r, 50)); };
const idle = async page => { await page.waitForLoadState('networkidle', { timeout: 4000 }).catch(() => {}); await page.waitForTimeout(200); };
const done = c => (c.own ? c.context.close() : c.page.close());
const asked = c => received.slice(c.mark);
const feeds = c => asked(c).filter(r => r.path === FEED_PATH);
const state = (page, i = 0) => page.evaluate(n => {
  const host = document.querySelectorAll('nose-matches')[n];
  const r = host && host.shadowRoot;
  if (!r) return { defined: !!customElements.get('nose-matches'), upgraded: false, names: [], text: '' };
  const view = r.querySelector('.nm');
  return {
    defined: true, upgraded: true,
    text: view && !view.hidden ? view.textContent : '',
    names: view && !view.hidden ? [...r.querySelectorAll('li.nm-card .nm-name')].map(e => e.textContent) : [],
    rows: [...r.querySelectorAll('li.nm-card')].map(li => ({
      name: li.querySelector('.nm-name').textContent, link: li.querySelector('a') ? li.querySelector('a').href : null,
      brand: li.querySelector('.nm-brand') ? li.querySelector('.nm-brand').textContent : null,
      nopanel: !!li.querySelector('.nm-nopanel'), match: !!li.querySelector('.nm-match'),
      facts: li.querySelector('.nm-facts') ? [...li.querySelectorAll('.nm-facts span')].map(s => s.textContent) : []
    }))
  };
}, i);
const shown = (page, sel = '.nm-card', i = 0) => page.waitForFunction(([n, s]) => {
  const w = document.querySelectorAll('nose-matches')[n];
  const v = w && w.shadowRoot && w.shadowRoot.querySelector('.nm');
  return !!(v && !v.hidden && v.querySelector(s));
}, [i, sel]);
const ranked = (feed, { category = 'flower', purchases = PURCHASES } = {}) => {
  const byId = new Map(feed.batches.map(b => [b.batch_id, b]));
  const mine = purchases.filter(p => byId.get(p.batchId) && byId.get(p.batchId).category === category);
  return R.rank(feed, R.palateFrom(feed, mine, []), { category, routes: ROUTES }).map(e => e.batch.name);
};
const EXPECTED = ranked(FEED).slice(0, 12);
const sizeUp = page => page.evaluate(() => {
  const r = document.querySelector('nose-matches').shadowRoot;
  const box = e => e.getBoundingClientRect();
  const texts = [...r.querySelectorAll('.nm *')].filter(e => !e.closest('.nm-sr') && e.getClientRects().length && [...e.childNodes].some(n => n.nodeType === 3 && n.textContent.trim()));
  const scrolled = e => !!e.closest('.nm-cards:not(.nm-list)');
  /* the corner launcher's panel is fixed to the window, not inside the host */
  const panel = r.querySelector('.nl-panel[data-kind=corner]');
  const host = box(panel && !panel.hidden ? panel : document.querySelector('nose-matches'));
  return {
    minPx: Math.min(...texts.map(e => parseFloat(getComputedStyle(e).fontSize))),
    pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    spill: [...r.querySelectorAll('.nm *')].filter(e => !scrolled(e) && !e.closest('.nm-sr') && e.getClientRects().length && box(e).right > host.right + 1).map(e => e.className || e.localName).slice(0, 5),
    targets: [...r.querySelectorAll('button, summary, a')].filter(e => e.getClientRects().length).map(e => {
      const b = box(e.localName === 'a' ? e.closest('li') || e : e);
      return { what: e.localName === 'a' ? 'card link' : e.localName === 'summary' ? 'basis summary' : (e.className || 'button').replace('nm-button ', ''), w: Math.round(b.width), h: Math.round(b.height) };
    })
  };
});

/* ------------------------------------------------------------ (a) clean */
async function clean() {
  const mark = feedBytes.length;
  const c = await open({ widgets: [RAIL()], csp: () => guideCsp() });
  await shown(c.page);
  const s = await state(c.page);
  const got = feedBytes.slice(mark);
  check('(a) clean storefront, the guide\'s CSP: the rail is js/b2b-rank\'s order for the feed function\'s own reply, no error',
    same(s.names, EXPECTED) && got.length === 1 && got[0].equals(FEED_REPLY.body) && !c.errors.length && !c.warnings.length, [s.names, EXPECTED, c.errors, c.warnings]);
  check('(f) every batch without an accepted read is listed after the scored ones, says there is no panel and has no match',
    s.rows.filter(r => r.nopanel).length === Math.min(UNSCORED.length, EXPECTED.length - s.rows.filter(r => r.match).length)
      && s.rows.every(r => r.nopanel !== r.match) && s.rows.findIndex(r => r.nopanel) === s.rows.filter(r => r.match).length, s.rows.map(r => [r.name, r.match]));
  await done(c);
}

/* ---------------------------------------------------------- (b) hostile */
const RESETS = `button,h2,h3,a,li,ul,p,summary,details,canvas,div,span{all:unset;display:none!important;font-size:40px!important;color:red!important;position:static!important}
[hidden]{display:block!important}.nm,.nm-card,.nm-button{display:none!important}`;
async function hostileCss() {
  const css = RESETS.replace('div,span', 'main>div,body>span') + '.overlay{position:fixed;inset:auto 0 0 0;height:1px;z-index:2147483647}';
  const c = await open({ widgets: [RAIL({ size: 'compact' })], css });
  await shown(c.page);
  const m = await sizeUp(c.page);
  const vis = await c.page.evaluate(() => [...document.querySelector('nose-matches').shadowRoot.querySelectorAll('li.nm-card')].map(li => li.getClientRects().length > 0));
  check('(b) element, class and [hidden] resets of the page do not cross into the widget: three compact rows show, the rest stay hidden',
    same(vis, [true, true, true, false, false, false]) && m.minPx >= 9 && !m.spill.length && !c.errors.length, [vis, m.minPx, m.spill, c.errors]);
  await done(c);

  const all = await open({ widgets: [RAIL()], css: '*{all:unset}head,style,script,title,link,meta{display:none}' });
  await shown(all.page);
  const display = await all.page.evaluate(() => getComputedStyle(document.querySelector('nose-matches')).display);
  check('(b) KNOWN LIMITATION: a page-wide *{all:unset} reaches the host element (it turns inline); the cards inside still draw',
    display === 'inline' && (await state(all.page)).names.length === EXPECTED.length && !all.errors.length, [display, all.errors]);
  await done(all);

  const inherit = await open({ widgets: [RAIL({ size: 'compact' })], css: 'body{white-space:nowrap;letter-spacing:.5em;text-transform:uppercase}' }, { viewport: { width: 390, height: 844 } });
  await shown(inherit.page);
  const im = await sizeUp(inherit.page);
  const upper = await inherit.page.evaluate(() => getComputedStyle(document.querySelector('nose-matches').shadowRoot.querySelector('.nm-name')).textTransform);
  check('(b) KNOWN LIMITATION: inherited text properties of the page (nowrap, letter-spacing, uppercase) reach the widget\'s text and push it past its box',
    upper === 'uppercase' && (im.spill.length > 0 || im.pageOverflow > 0), [upper, im.spill, im.pageOverflow]);
  await done(inherit);

  const source = fs.readFileSync(path.join(ROOT, 'js', fs.readdirSync(path.join(ROOT, 'js')).find(f => /^b2b-widget\.[0-9a-f]{8}\.js$/.test(f))), 'utf8');
  check('(b) neither the release\'s stylesheet nor the widget\'s own sheet text uses a rem unit',
    !/\d\s*rem\b/.test(RELEASE.css.toString()) && !/\d\s*rem\b/.test(source));
  const sizes = {};
  const smallest = {};
  for (const [label, rootCss] of [['plain', ''], ['62.5% with body reset', 'html{font-size:62.5%}body{font-size:1.6rem}'], ['62.5% alone', 'html{font-size:62.5%}body{font-size:inherit}']]) {
    const p = await open({ widgets: [RAIL()], css: rootCss });
    await shown(p.page);
    /* a card's name, 1em: the smallest text may sit on an engine's minimum font size */
    sizes[label] = await p.page.evaluate(() => parseFloat(getComputedStyle(document.querySelector('nose-matches').shadowRoot.querySelector('.nm-name')).fontSize));
    smallest[label] = (await sizeUp(p.page)).minPx;
    await done(p);
  }
  note(`(b) a card name, px: ${JSON.stringify(sizes)}; smallest text: ${JSON.stringify(smallest)}`);
  check('(b) KNOWN LIMITATION: the widget sizes in em from the font size it inherits - a 62.5% root with the body set back to 16px changes nothing, without that its text shrinks with the root',
    Math.abs(sizes['62.5% with body reset'] - sizes.plain) < 0.1 && sizes['62.5% alone'] < sizes.plain * 0.7, sizes);

  const over = await open({ widgets: [RAIL({ display: 'discreet', launcher: 'corner' })], body: '<div class="bar"></div>',
    css: '.bar{position:fixed;left:0;right:0;bottom:0;height:90px;z-index:2147483647;background:#ccc}' });
  const top = await over.page.evaluate(() => {
    const b = document.querySelector('nose-matches').shadowRoot.querySelector('.nl-btn').getBoundingClientRect();
    return document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2).className;
  });
  check('(b) KNOWN LIMITATION: a page overlay with a larger z-index covers the corner launcher (z-index 2147483000)', top === 'bar', top);
  await done(over);
}

async function scripts() {
  const works = async (label, spec) => {
    const c = await open({ widgets: [RAIL()], ...spec });
    let ok = true;
    await shown(c.page).catch(() => { ok = false; });
    const s = await state(c.page);
    check(label, ok && same(s.names, EXPECTED) && !c.errors.length, [s.names.length, c.errors, c.warnings]);
    return c;
  };
  await done(await works('(b) a global AMD loader (define.amd) ahead of the widget: it draws as on a clean page',
    { before: 'window.define=function(){throw new Error("loader took the module")};define.amd={};window.require=function(){};' }));
  const wrapped = await works('(b) pass-through wrappers on fetch and JSON, an added Array.prototype method and another custom element: it draws as on a clean page', {
    before: `var f=window.fetch;window.fetch=function(){return f.apply(this,arguments)};var p=JSON.parse,s=JSON.stringify;JSON.parse=function(){return p.apply(this,arguments)};
JSON.stringify=function(){return s.apply(this,arguments)};Array.prototype.last=function(){return this[this.length-1]};customElements.define('store-badge',class extends HTMLElement{});`,
    body: '<store-badge>ok</store-badge>' });
  await done(wrapped);
  const twice = await works('(b) the release tag included twice: one definition, one feed request, no error', { tag: 'twice' });
  check('(b) ...the feed asked once', feeds(twice).length === 1, feeds(twice).length);
  await done(twice);

  const header = await open({ widgets: [RAIL()], before: `var f=window.fetch;window.fetch=function(u,o){o=Object.assign({},o);o.headers={'X-Store-Trace':'1'};return f.call(this,u,o)};` });
  check('(b) KNOWN LIMITATION: a page wrapper that adds a header to every fetch turns the feed into a preflighted request, which the feed does not answer - nothing shows',
    (await state(header.page)).text === '' && feeds(header).some(r => r.method === 'OPTIONS' && r.status === 405) && header.warnings.some(w => w.startsWith('nose-matches:')),
    [feeds(header).map(r => [r.method, r.status]), header.warnings]);
  await done(header);

  const mod = await open({ widgets: [RAIL()], before: 'window.module={exports:{}};' });
  await shown(mod.page).catch(() => {});
  const ms = await state(mod.page);
  check('(b) a page that holds a global named module with exports: the release draws as on a clean page',
    ms.defined && same(ms.names, EXPECTED) && !mod.errors.length, [ms.defined, ms.names.length, mod.errors]);
  await done(mod);
}

/* ------------------------------------------------------------ (c) phone */
async function phone() {
  const smallest = {};
  for (const width of [360, 390]) {
    for (const [label, widgets] of [['nose full', RAIL()], ['native compact', RAIL({ look: 'native' })], ['sold-out compact', SOLD({ size: 'compact' })],
      ['vote', VOTE()], ['discreet corner', RAIL({ look: 'native', display: 'discreet', launcher: 'corner' })], ['consent', RAIL({ consent: 'unknown' })]]) {
      const c = await open({ widgets: [widgets] }, { viewport: { width, height: 800 }, touch: true });
      if (label === 'discreet corner') await c.page.locator('nose-matches .nl-btn[aria-expanded]').tap();
      await shown(c.page, label === 'vote' ? '.nm-vote' : label === 'consent' ? '.nm-consent' : '.nm-card');
      const m = await sizeUp(c.page);
      check(`(c) ${width}px touch, ${label}: no sideways page scroll, nothing past the widget's box, every target at least 24px (WCAG 2.2 AA 2.5.8)`,
        m.pageOverflow <= 0 && !m.spill.length && m.targets.every(t => t.h >= 24 && t.w >= 24) && !c.errors.length, [m.pageOverflow, m.spill, m.targets.filter(t => t.h < 24 || t.w < 24), c.errors]);
      for (const t of m.targets) smallest[t.what] = Math.min(smallest[t.what] || 999, t.h);
      if (label === 'native compact') {
        await c.page.locator('nose-matches .nm-more').tap();
        check(`(c) ${width}px: a tap on the more button shows three more rows`, await c.page.evaluate(() =>
          [...document.querySelector('nose-matches').shadowRoot.querySelectorAll('li.nm-card')].filter(li => li.getClientRects().length).length) === 6);
      }
      if (label === 'vote') {
        await c.page.locator('nose-matches button[data-vote="up"]').tap();
        await shown(c.page, 'button[data-vote="up"][aria-pressed="true"]');
        check(`(c) ${width}px: a tap votes`, true);
      }
      await done(c);
    }
  }
  const under = Object.fromEntries(Object.entries(smallest).filter(([, h]) => h < 44));
  note(`(c) targets under 44px tall: ${JSON.stringify(under)}`);
  check('(c) KNOWN LIMITATION: some of the widget\'s controls are under 44px tall on a phone (the 2.5.5 AAA and platform figure)', Object.keys(under).length > 0, smallest);
}

/* -------------------------------------------------- (e) incomplete data */
async function incomplete() {
  const c = await open({ widgets: [RAIL(), RAIL({ size: 'compact' })] });
  await shown(c.page); await shown(c.page, '.nm-card', 1);
  const full = (await state(c.page, 0)).rows.find(r => r.name === 'Test Jar BARE');
  const small = (await state(c.page, 1)).rows;
  check('(e) a batch with no brand, THC, CBD or product link: scored, no link, no brand line, both figures said to be missing',
    full && full.match && full.link === null && full.brand === null && same(full.facts, [S.default.thcMissing, S.default.cbdMissing]), full);
  const bare = small.find(r => r.name === 'Test Jar BARE');
  check('(e) ...in a compact row there are no figures at all', !bare || bare.facts.length === 0, bare);
  await done(c);

  const cases = [
    ['purchases "[]"', '[]'], ['malformed purchases JSON', '[{"batchId":'], ['purchases that is not a list', '{"batchId":"MINE1"}'],
    ['entries of the wrong shape', '[null,1,"MINE1",{},{"batchId":7,"day":3},{"batchId":"MINE1"}]'],
    ['unknown batch IDs only', JSON.stringify([{ batchId: 'NOPE-1', day: day(3) }])],
    ['a batch ID in another letter case', JSON.stringify([{ batchId: 'mixed-case-7', day: day(3) }])]
  ];
  for (const [label, purchases] of cases) {
    const p = await open({ widgets: [RAIL({ purchases })] });
    await shown(p.page, '.nm-empty');
    const s = await state(p.page);
    check(`${label === 'a batch ID in another letter case' ? '(e) KNOWN LIMITATION: ' : '(e) '}${label}: the rail's empty sentence, no cards, no error`,
      s.text.includes(S.default.railEmpty) && !s.names.length && !p.errors.length, [s.text.slice(0, 120), p.errors]);
    await done(p);
  }
  const exact = await open({ widgets: [RAIL({ purchases: JSON.stringify([{ batchId: 'Mixed-Case-7', day: day(3) }]) })] });
  await shown(exact.page);
  check('(e) ...the same batch ID in the catalog\'s own case is matched', (await state(exact.page)).names.length > 0);
  await done(exact);
}

/* ---------------------------------------------------------- (g) failure */
async function failures_() {
  const quietLine = c => c.warnings.filter(w => w.startsWith('nose-matches:')).length === 1;
  const nothing = async (label, spec, { origin, set, unset, wait = 0, expectErrors = true, line = true, extra } = {}) => {
    if (set) await set();
    const c = await open({ widgets: [RAIL()], ...spec }, { origin });
    if (wait) await c.page.waitForTimeout(wait);
    if (line) await until(() => quietLine(c));
    const s = await state(c.page);
    const text = s.text;
    check(label, text === '' && (!line || quietLine(c)) && (expectErrors || !c.errors.length) && (!extra || extra(c, s)), [text.slice(0, 80), c.warnings, c.errors.slice(0, 3), feeds(c).map(r => r.status)]);
    if (unset) await unset();
    return c;
  };
  const status = code => c => feeds(c).length === 1 && feeds(c)[0].status === code;
  await done(await nothing('(g) feed 403 (a key the store has not got): nothing shows, one console line', { widgets: [RAIL({ key: `npk_${'0'.repeat(64)}` })] }, { extra: status(403) }));
  await done(await nothing('(g) feed 503 (the real function with no database): nothing shows, one console line', {}, { set: () => { pgDown = true; }, unset: () => { pgDown = false; }, extra: status(503) }));
  await done(await nothing('(g) a feed that never answers: given up after 8 seconds, nothing shows, one console line', {}, { set: () => { fault = 'hang'; }, unset: () => { fault = null; }, wait: 8500 }));
  for (const [label, f] of [['truncated JSON', 'garbage'], ['an HTML page with 200', 'html'], ['JSON of another shape', 'shape']]) {
    await done(await nothing(`(g) ${label}: nothing shows, one console line, no page error`, {}, { set: () => { fault = f; }, unset: () => { fault = null; }, expectErrors: false }));
  }

  fault = feed => ({ ...feed, batches: [null, 5, 'x', {}, { batch_id: 9 }, { ...feed.batches[3], batch_id: 'ODD', terps: 'none' }, ...feed.batches] });
  const odd = await open({ widgets: [RAIL(), SOLD()] });
  await shown(odd.page).catch(() => {});
  check('(g) a feed with stray entries (null, a number, an empty object, terpenes as text) among good ones: the rail still draws, no page error',
    (await state(odd.page)).names.length > 0 && !odd.errors.length, [(await state(odd.page)).names.length, odd.errors]);
  await done(odd);
  fault = feed => ({ ...feed, batches: [null, ...feed.batches] });
  const vote = await open({ widgets: [VOTE()] });
  check('(g) a null entry ahead of the batches, vote mode: it still asks, no page error', (await state(vote.page)).text.includes(S.default.voteQuestion) && !vote.errors.length, vote.errors);
  await done(vote);
  fault = null;

  await done(await nothing('(g) KNOWN LIMITATION: the release re-hosted on the store\'s own origin (as an optimiser plugin may) asks the store for the feed - nothing shows',
    { tag: 'rehost' }, { extra: c => !feeds(c).length }));
  await done(await nothing('(g) the release\'s text placed in an inline script has no address to read NOSE\'s origin from - nothing shows, one console line',
    { tag: 'inline' }, { expectErrors: false, extra: (c, s) => s.defined && !feeds(c).length }));
  for (const [label, w] of [['group="control"', RAIL({ group: 'control' })], ['consent="denied"', RAIL({ consent: 'denied' })]]) {
    await done(await nothing(`(g) ...inline with ${label}: nothing shows and no console line`,
      { tag: 'inline', widgets: [w] }, { line: false, expectErrors: false, extra: c => !feeds(c).length && !c.warnings.length }));
  }

  const injected = await open({ widgets: [RAIL()], tag: 'inject' });
  await shown(injected.page);
  check('(g) the tag added later by a script (tag-manager style), with its integrity and crossorigin: it draws', same((await state(injected.page)).names, EXPECTED) && !injected.errors.length, injected.errors);
  await done(injected);

  const strict = nonce => guideCsp({ 'script-src': `'nonce-${nonce}' 'strict-dynamic'` });
  const noNonce = await open({ widgets: [RAIL()], csp: strict });
  const inForce = !(await state(noNonce.page)).defined;
  await done(noNonce);
  if (!inForce) note('(g) strict-dynamic was not enforced here - not counted');
  else {
    check('(g) CSP with nonce and strict-dynamic: the guide\'s tag without the page\'s nonce does not run (host sources are then ignored)', true);
    const withNonce = await open({ widgets: [RAIL()], csp: strict, tag: 'nonce' });
    await shown(withNonce.page);
    check('(g) ...with the nonce on the tag it draws, styled, under the same policy', same((await state(withNonce.page)).names, EXPECTED) && !withNonce.errors.length, withNonce.errors);
    await done(withNonce);
  }

  const trusted = await open({ widgets: [RAIL({ display: 'discreet' }), RAIL()], csp: () => `${guideCsp()}; require-trusted-types-for 'script'`,
    before: 'window.__tt=false;window.__v=0;document.addEventListener("securitypolicyviolation",function(){window.__v++});addEventListener("DOMContentLoaded",function(){try{document.createElement("div").innerHTML="<b>x</b>"}catch(e){window.__tt=true}});' });
  const enforced = await trusted.page.evaluate(() => window.__tt);
  if (!enforced) note('(g) this engine does not enforce require-trusted-types-for - not counted');
  else {
    await shown(trusted.page, '.nm-card', 1);
    await trusted.page.locator('nose-matches .nl-btn[aria-expanded]').click();
    await shown(trusted.page);
    const violations = await trusted.page.evaluate(() => window.__v);
    check('(g) require-trusted-types-for \'script\', enforced: inline and discreet widgets both draw, and the one violation is the page\'s own probe',
      violations === 1 && trusted.errors.length <= 1, [violations, trusted.errors]);
  }
  await done(trusted);

  await done(await nothing('(g) connect-src without NOSE: nothing shows, one console line', { csp: () => guideCsp({ 'connect-src': "'self'" }) }, { extra: c => !feeds(c).length }));
  await done(await nothing('(g) KNOWN LIMITATION: the store\'s www name when only the bare name is on file gets 403 - nothing shows', {}, { origin: WWW, extra: status(403) }));

  const framed = await open({ widgets: [RAIL()], frame: 'allow-scripts' });
  await until(() => feeds(framed).some(r => r.status));
  await framed.page.waitForTimeout(500);
  const inner = framed.page.frames()[1];
  check('(g) KNOWN LIMITATION: in a sandboxed iframe without allow-same-origin the Origin is "null", the feed answers 403 and nothing shows',
    (await state(inner)).text === '' && feeds(framed).length === 1 && feeds(framed)[0].status === 403, [feeds(framed).map(r => r.status), framed.errors]);
  await done(framed);
  const framedSame = await open({ widgets: [RAIL()], frame: 'allow-scripts allow-same-origin' });
  await shown(framedSame.page.frames()[1]);
  check('(g) ...with allow-same-origin it draws', same((await state(framedSame.page.frames()[1])).names, EXPECTED));
  await done(framedSame);
}

/* -------------------------------------------------- (h) single-page app */
async function singlePage() {
  const c = await open({ widgets: [] });
  const add = (attrs, id) => c.page.evaluate(([a, i]) => {
    const w = document.createElement('nose-matches');
    w.id = i;
    for (const [k, v] of Object.entries(a)) w.setAttribute(k, v);
    document.querySelector('main').append(w);
  }, [attrs, id]);
  const set = (k, v) => c.page.evaluate(([n, x]) => document.querySelector('nose-matches').setAttribute(n, x), [k, v]);
  await add(RAIL(), 'a');
  await shown(c.page);
  check('(h) an element added after load draws', same((await state(c.page)).names, EXPECTED));
  await c.page.evaluate(() => { window.__kept = document.querySelector('nose-matches'); window.__kept.remove(); });
  await c.page.evaluate(() => document.querySelector('main').append(window.__kept));
  await shown(c.page);
  await c.page.evaluate(() => document.querySelector('nose-matches').remove());
  await add(RAIL(), 'b');
  await shown(c.page);
  check('(h) removed and re-added, the same element and a new one: draws each time, from one feed request', same((await state(c.page)).names, EXPECTED) && feeds(c).length === 1, feeds(c).length);
  await set('consent', 'denied');
  await c.page.waitForTimeout(150);
  const gone = (await state(c.page)).text === '';
  await set('consent', 'granted');
  await shown(c.page);
  await set('purchases', '[]');
  await shown(c.page, '.nm-empty');
  await set('purchases', JSON.stringify(PURCHASES));
  await set('mode', 'sold-out');
  await shown(c.page, '.nm-lead');
  const sold = (await state(c.page)).text.includes('The Usual');
  await set('mode', 'rail');
  await set('look', 'native');
  await shown(c.page, '.nm-list');
  await set('category', 'vape');
  await shown(c.page, '.nm-empty');
  check('(h) attributes changed in place (consent, purchases, mode, look, category) redraw each time, with no new feed request and no error',
    gone && sold && feeds(c).length === 1 && !c.errors.length, [gone, sold, feeds(c).length, c.errors]);

  await c.page.evaluate(() => document.querySelector('nose-matches').remove());
  await add(RAIL({ look: 'native', display: 'discreet' }), 'd');
  const button = c.page.locator('nose-matches .nl-btn[aria-expanded]');
  await button.click();
  await shown(c.page);
  await c.page.evaluate(() => { const w = document.querySelector('nose-matches'); document.body.append(w); w.shadowRoot.querySelector('.nl-panel')['fo' + 'cus'](); });
  await c.page.waitForTimeout(150);
  await c.page.keyboard.press('Escape');
  await c.page.waitForTimeout(150);
  check('(h) an opened discreet panel that the page moves in the DOM still closes on Escape',
    (await button.getAttribute('aria-expanded')) === 'false', await button.getAttribute('aria-expanded'));
  await button.click();
  await shown(c.page);
  await button.click();
  check('(h) ...and its button still opens and closes it', (await button.getAttribute('aria-expanded')) === 'false');
  await done(c);

  /* A feed that did not come is remembered for FEED_RETRY_MS (30 s). The page's
     Date.now is moved on rather than waited for. */
  const later = page => page.evaluate(() => { const now = Date.now; Date.now = () => now() + 31000; });
  const churn = async page => {
    for (let i = 0; i < 20; i++) await page.evaluate(n => document.querySelector('nose-matches').setAttribute('size', n % 2 ? 'full' : 'compact'), i);
    await page.waitForTimeout(500);
  };
  const statuses = x => feeds(x).map(r => r.status);

  const refused = await open({ widgets: [RAIL({ key: `npk_${'0'.repeat(64)}` })] });
  await until(() => statuses(refused)[0] === 403);
  await churn(refused.page);
  check('(h) a 403 feed: twenty attribute changes on separate ticks make no further request', same(statuses(refused), [403]), statuses(refused));
  await later(refused.page);
  await refused.page.waitForTimeout(500);
  check('(h) ...past the cool-down nothing asks by itself', same(statuses(refused), [403]), statuses(refused));
  await churn(refused.page);
  check('(h) ...the next render asks once, and the changes after it ask nothing', same(statuses(refused), [403, 403]), statuses(refused));
  await done(refused);

  pgDown = true;
  const f = await open({ widgets: [RAIL()] });
  await until(() => statuses(f)[0] === 503);
  pgDown = false;
  await churn(f.page);
  check('(h) a feed that did not come, answering again: still one request and nothing shown inside the cool-down',
    same(statuses(f), [503]) && (await state(f.page)).text === '', statuses(f));
  await later(f.page);
  await f.page.evaluate(() => document.querySelector('nose-matches').setAttribute('size', 'full'));
  await shown(f.page).catch(() => {});
  check('(h) ...after it the next render asks once and draws', same((await state(f.page)).names, EXPECTED) && same(statuses(f), [503, 200]), statuses(f));
  await done(f);
}

/* ------------------------------------------------------- (k) accessibility */
async function accessible() {
  const audit = page => page.evaluate(() => {
    const r = document.querySelector('nose-matches').shadowRoot;
    const ids = [...r.querySelectorAll('[id]')].map(e => e.id);
    const named = e => (e.getAttribute('aria-label') || e.textContent || '').trim().length > 0;
    return {
      duplicate: ids.filter((x, i) => ids.indexOf(x) !== i),
      dangling: ['aria-controls', 'aria-labelledby', 'aria-describedby'].flatMap(a => [...r.querySelectorAll(`[${a}]`)].map(e => e.getAttribute(a)).filter(v => !v.split(' ').every(i => r.getElementById(i)))),
      unnamed: [...r.querySelectorAll('button, a, summary, [role="img"]')].filter(e => !named(e)).map(e => e.className),
      looseItems: [...r.querySelectorAll('li')].filter(e => !['UL', 'OL'].includes(e.parentElement.tagName)).length,
      headings: [...r.querySelectorAll('h1,h2,h3,h4')].map(h => h.tagName),
      live: r.querySelectorAll('[aria-live],[role="status"],[role="alert"]').length
    };
  });
  const pairs = page => page.evaluate(() => {
    const parse = s => { const n = (s.match(/[\d.]+/g) || []).map(Number); return [n[0], n[1], n[2], n.length > 3 ? n[3] : 1]; };
    const up = n => (n.parentNode ? (n.parentNode.nodeType === 11 ? n.parentNode.host : n.parentNode) : null);
    const lum = c => { const l = v => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * l(c[0]) + 0.7152 * l(c[1]) + 0.0722 * l(c[2]); };
    const out = [];
    for (const el of document.querySelector('nose-matches').shadowRoot.querySelectorAll('.nm, .nm *')) {
      if (el.closest('.nm-sr') || !el.getClientRects().length || ![...el.childNodes].some(n => n.nodeType === 3 && n.textContent.trim())) continue;
      let bg = null, opacity = 1;
      for (let n = el; n; n = up(n)) {
        if (n.nodeType !== 1) continue;
        const cs = getComputedStyle(n);
        opacity *= parseFloat(cs.opacity);
        const c = parse(cs.backgroundColor);
        if (!bg && c[3] >= 1) bg = c;
      }
      bg = bg || [255, 255, 255];
      const cs = getComputedStyle(el);
      const fg = parse(cs.color);
      const seen = [0, 1, 2].map(i => fg[i] * fg[3] * opacity + bg[i] * (1 - fg[3] * opacity));
      const a = lum(seen), b = lum(bg);
      const large = parseFloat(cs.fontSize) >= 24 || (parseFloat(cs.fontSize) >= 18.66 && parseInt(cs.fontWeight, 10) >= 700);
      const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
      out.push({ cls: el.className, ratio: Math.round(ratio * 100) / 100, ok: ratio >= (large ? 3 : 4.5) });
    }
    return out;
  });
  for (const [label, w] of [['rail', RAIL()], ['compact', RAIL({ look: 'native' })], ['sold-out', SOLD()], ['vote', VOTE()], ['consent', RAIL({ consent: 'unknown' })]]) {
    const c = await open({ widgets: [w] });
    await shown(c.page, label === 'vote' ? '.nm-vote' : label === 'consent' ? '.nm-consent' : '.nm-card');
    const a = await audit(c.page);
    check(`(k) ${label}: no repeated id, no ARIA reference to nothing, every button, link and image named, list items in lists`,
      !a.duplicate.length && !a.dangling.length && !a.unnamed.length && a.looseItems === 0, a);
    if (label === 'rail') {
      check('(k) KNOWN LIMITATION: the heading levels are fixed (h2, then h3 per card) whatever the store\'s outline, and the cards\' arrival is announced to no one (no live region)',
        a.headings[0] === 'H2' && a.headings.slice(1).every(h => h === 'H3') && a.live === 0, a);
    }
    await done(c);
  }
  for (const theme of ['light', 'dark']) {
    const c = await open({ widgets: [RAIL({ theme })] });
    await shown(c.page);
    const p = await pairs(c.page);
    const bad = p.filter(x => !x.ok);
    check(`(k) look="nose", ${theme} theme: all ${p.length} pieces of text meet WCAG AA contrast`, p.length > 20 && !bad.length, bad.slice(0, 6));
    await done(c);
  }
  const at200 = async w => {
    const c = await open({ widgets: [w], css: 'html{font-size:200%}body{font-size:1rem}' }, { viewport: { width: 390, height: 844 } });
    await shown(c.page);
    const m = await sizeUp(c.page);
    await done(c);
    return m;
  };
  const full = await at200(RAIL());
  check('(k) text at 200% on a 390px page, full cards: no sideways page scroll', full.pageOverflow <= 0, [full.pageOverflow, full.spill]);
  const compact = await at200(RAIL({ look: 'native' }));
  /* the one-line basis summary clips its short text and the read-aloud copy placed after it */
  check('(k) compact rows at 200% text on a 390px page: no sideways page scroll', compact.pageOverflow <= 0, [compact.pageOverflow, compact.spill]);
}

/* ------------------------------------------------------- (j) page weight */
const kindOf = r => (r.path === FEED_PATH ? 'feed (function)' : r.path.endsWith('nose-matches.js') ? 'script (function)'
  : r.path.endsWith('nose-matches.css') ? 'stylesheet (function)' : r.path.includes('/fonts/') ? 'font (static)' : r.path);
async function weight() {
  const rows = [];
  const full = ['script (function)', 'stylesheet (function)', 'feed (function)'];
  const fonts = ['font (static)', 'font (static)'];
  const script = ['script (function)'];
  for (const [label, w, expect, press] of [
    ['look=nose inline', RAIL(), [...full, ...fonts]],
    ['look=native inline', RAIL({ look: 'native' }), full],
    ['discreet, not opened (either look)', RAIL({ display: 'discreet' }), script],
    ['discreet nose, opened', RAIL({ display: 'discreet' }), [...full, ...fonts], true],
    ['discreet native, opened', RAIL({ look: 'native', display: 'discreet' }), full, true],
    ['consent unknown, nose', RAIL({ consent: 'unknown' }), ['script (function)', 'stylesheet (function)', ...fonts]],
    ['consent denied', RAIL({ consent: 'denied' }), script],
    ['group control', RAIL({ group: 'control' }), script]
  ]) {
    const context = await browser.newContext();
    const view = async () => {
      const c = await open({ widgets: [w] }, { context });
      if (press) await c.page.locator('nose-matches .nl-btn[aria-expanded]').click();
      if (expect.includes('feed (function)')) await shown(c.page);
      await c.page.evaluate(() => document.fonts.ready);
      await c.page.waitForTimeout(250);
      const got = asked(c);
      await c.page.close();
      return got;
    };
    const cold = await view();
    const warm = await view();
    await context.close();
    const sum = (l, k) => l.reduce((n, r) => n + r[k], 0);
    for (const r of cold) { r.gzip = r.body.length ? zlib.gzipSync(r.body).length : 0; r.br = r.body.length ? zlib.brotliCompressSync(r.body).length : 0; }
    rows.push({ label, gzip: sum(cold, 'gzip'), cold: cold.length, coldFn: cold.filter(r => kindOf(r).endsWith('(function)')).length, raw: sum(cold, 'bytes'), br: sum(cold, 'br'),
      warm: warm.length, by: cold.map(r => `${kindOf(r)} ${r.bytes}/${r.gzip}/${r.br}`) });
    check(`(j) ${label}: a first view asks NOSE for ${expect.length}${ENGINE === 'webkit' ? '' : ', a second within 60 s for none'}`,
      same(cold.map(kindOf).sort(), [...expect].sort()) && (ENGINE === 'webkit' || warm.length === 0), [cold.map(kindOf), warm.map(kindOf)]);
    /* Playwright's WebKit asked for everything again here: noted, not pinned */
    if (ENGINE === 'webkit') note(`(j) ${label}: the second view asked for ${warm.length}`);
  }
  return rows;
}

/* ---------------------------------------------------- (i) large catalog */
const BIG = 3000;
let large = null;
async function bigStore() {
  const dir = path.join(ROOT, 'test/fixtures/extracted');
  const outputs = fs.readdirSync(dir).filter(f => f.endsWith('.txt')).sort().map(f => parseCoa(fs.readFileSync(path.join(dir, f), 'utf8'))).filter(o => o.usable === true);
  const store = await makeStore('int-big');
  const rows = Array.from({ length: BIG }, (_, i) => row(`BIG-${i}`, { coa_url: report(`big-${i}`), name: `Large Catalog Jar Number ${i}`, in_stock: i < 3 ? 'no' : 'yes' }));
  const bytes = Buffer.byteLength(csvOf(rows));
  let t = Date.now();
  const up = await upload(store, rows);
  const uploadMs = Date.now() - t;
  /* real parser output, written as the reader writes it; no fetch 3000 times */
  await pglite.exec('begin');
  for (let i = 0; i < BIG; i++) await b2b.upsertRead(store.id, `BIG-${i}`, outputs[i % outputs.length], { client: adminDb, readUrl: report(`big-${i}`) });
  await pglite.exec('commit');
  t = Date.now();
  const reply = await feedDirect(store.key);
  const feedMs = Date.now() - t;
  large = { store, csvBytes: bytes, uploadMs, feedMs, raw: reply.body.length, gzip: zlib.gzipSync(reply.body).length, br: zlib.brotliCompressSync(reply.body).length, feed: JSON.parse(reply.body) };
  check(`(i) ${BIG} batches: the upload takes them all and the feed lists them all`, up.status === 200 && up.json.upserted === BIG && large.feed.batches.length === BIG, [up.status, up.json.upserted]);
  note(`(i) CSV ${bytes} bytes; feed ${large.raw} bytes raw, ${large.gzip} gzip, ${large.br} brotli, ${Math.round(large.raw / BIG)} per batch; on PGlite here the upload took ${uploadMs} ms and the feed ${feedMs} ms (not Supabase timings)`);
  check('(i) the feed stays under 700 bytes a batch', large.raw / BIG < 700, large.raw / BIG);
}
async function largeCatalog() {
  const purchases = JSON.stringify([{ batchId: 'BIG-0', day: day(3) }, { batchId: 'BIG-1', day: day(9) }]);
  const times = {};
  for (const [label, w] of [['rail', RAIL({ key: large.store.key, purchases })], ['sold-out', SOLD({ key: large.store.key, purchases })]]) {
    /* in the page: from the feed's last byte to the first card, watched each frame */
    const c = await open({ widgets: [w], before: `(function tick(){var e=document.querySelector('nose-matches');if(e&&e.shadowRoot&&e.shadowRoot.querySelector('.nm-card')){window.__card=performance.now();return}requestAnimationFrame(tick)})();` });
    await shown(c.page);
    const toCards = await c.page.evaluate(() => {
      const f = performance.getEntriesByType('resource').find(r => r.name.includes('/b2b-feed'));
      return f && f.responseEnd > 0 && window.__card ? Math.round(window.__card - f.responseEnd) : null;
    });
    const redraw = await c.page.evaluate(() => new Promise(resolve => {
      const w = document.querySelector('nose-matches');
      const view = w.shadowRoot.querySelector('.nm');
      const start = performance.now();
      new MutationObserver((m, o) => { o.disconnect(); resolve(Math.round(performance.now() - start)); }).observe(view, { childList: true });
      w.setAttribute('size', 'compact');
    }));
    times[label] = { feedReceivedToCardsMs: toCards, rerankFromHeldFeedMs: redraw };
    check(`(i) ${BIG} batches, ${label}: draws, redraws from the held feed in under 20 s, no error`, (await state(c.page)).names.length > 0 && redraw < 20000 && !c.errors.length, [redraw, c.errors]);
    await done(c);
  }
  note(`(i) in this browser on this machine, parsing, ranking and drawing (at most 6 or 12 rows drawn): ${JSON.stringify(times)}`);
}

/* ----------------------------- (d) sold out and dropped (changes the shop) */
async function secondUpload() {
  const dropped = ['GOOD1', 'GOOD2'];
  const open1 = await open({ widgets: [RAIL()] });
  await shown(open1.page);
  const next = CATALOG.filter(r => !dropped.includes(r.batch_id)).map(r => (r.batch_id === 'GOOD3' ? { ...r, in_stock: 'no' } : r));
  const up = await upload(shop, next);
  check('(d) a second upload that drops two batches and sells one out: two marked out of stock by the upload, all rows taken',
    up.status === 200 && up.json.markedOutOfStock === 2 && up.json.upserted === next.length, up.json);
  const after = JSON.parse((await feedDirect(shop.key)).body);
  check('(d) ...dropped batches stay in the feed, out of stock, with their readings', [...dropped, 'GOOD3'].every(id => {
    const b = after.batches.find(x => x.batch_id === id); return b && b.in_stock === false && b.usable === true;
  }));
  await open1.page.evaluate(() => document.querySelector('nose-matches').setAttribute('size', 'full'));
  await open1.page.waitForTimeout(300);
  check('(d) KNOWN LIMITATION: a page already open keeps the feed it read - the dropped batches still show until a reload',
    same((await state(open1.page)).names, EXPECTED) && feeds(open1).length === 1, (await state(open1.page)).names);
  await done(open1);
  return after;
}
async function afterUpload(after) {
  const c = await open({ widgets: [RAIL(), SOLD(), VOTE({ product: 'P-GOOD1', purchases: JSON.stringify([...PURCHASES, { batchId: 'GOOD1', day: day(2) }]) })] });
  await shown(c.page); await shown(c.page, '.nm-card', 1);
  const rail = (await state(c.page, 0)).names;
  const sold = await state(c.page, 1);
  const gone = ['Test Jar GOOD1', 'Test Jar GOOD2', 'Test Jar GOOD3', 'The Usual'];
  check('(d) a new visitor: the rail and the sold-out panel offer none of the sold-out or dropped batches; the panel names the sold-out usual',
    same(rail, ranked(after).slice(0, 12)) && !rail.some(n => gone.includes(n)) && !sold.names.some(n => gone.includes(n)) && sold.text.includes('The Usual') && !c.errors.length,
    [rail, sold.names, c.errors]);
  await shown(c.page, '.nm-vote', 2);
  check('(d) the vote still asks about a dropped product the shopper bought', (await state(c.page, 2)).text.includes(S.default.voteQuestion));
  await done(c);
}

/* =================================================================== run */

await bigStore();
let weights = null;
const ran = [];
try {
  const beforeSecond = [];
  for (const engine of ENGINES) {
    ENGINE = engine;
    browser = await playwright[engine].launch();
    for (const [name, run] of [['a', clean], ['b css', hostileCss], ['b js', scripts], ['c', phone], ['e', incomplete], ['g', failures_],
      ['h', singlePage], ['k', accessible], ['j', weight], ['i', largeCatalog]]) {
      try { const out = await run(); if (name === 'j' && !weights) weights = { engine, rows: out }; }
      catch (e) { check(`(${name}) ran to the end`, false, e.message.split('\n').slice(0, 4).join(' ')); fault = null; pgDown = false; }
    }
    await browser.close();
    beforeSecond.push(engine);
  }
  /* (d) last: it changes the shop's catalog for good */
  let after = null;
  for (const engine of beforeSecond) {
    ENGINE = engine;
    browser = await playwright[engine].launch();
    try {
      if (!after) after = await secondUpload();
      await afterUpload(after);
      ran.push(engine);
    } catch (e) { check('(d) ran to the end', false, e.message.split('\n').slice(0, 4).join(' ')); }
    await browser.close();
  }
} finally {
  ENGINE = null;
  noseServer.closeAllConnections(); noseServer.close();
  storeServer.closeAllConnections(); storeServer.close();
  wwwServer.closeAllConnections(); wwwServer.close();
}

if (weights) {
  console.log(`note  (j) per page view, ${weights.engine}: requests to NOSE (of them function-served) and body bytes raw/gzip/brotli (compressed figures are computed here, not measured on Netlify; headers not counted)`);
  for (const w of weights.rows) console.log(`note  (j) ${w.label}: first ${w.cold} (${w.coldFn}), ${w.raw}/${w.gzip}/${w.br}; again within 60 s ${w.warm} | ${w.by.join(', ') || '-'}`);
}
check(`the browser cases ran in ${ran.join(', ')}`, !process.env.NOSE_ENGINES ? ran.join() === ALL_ENGINES.join() : true, ran);

finished = true;
if (failures) { console.log(`b2b-integration: ${failures} FAIL`); process.exit(1); }
console.log('b2b-integration clean');
process.exit(0);
