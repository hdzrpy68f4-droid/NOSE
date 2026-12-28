#!/usr/bin/env node
/* NOSE - <nose-matches>, the dispensary widget, in a real browser.
 *
 *   node test/b2b-widget-test.mjs        expect: b2b-widget clean
 *
 * After the build, like input-paths: it reads the fingerprinted files as they
 * deploy. Two local origins in headless Chromium: NOSE, the built site
 * served with _headers, its two B2B functions stood in for - a feed served
 * from the demo's test store (scripts/b2b-demo-feed.js) with a few batches
 * more, and a vote that records what it is sent - and a store, whose page
 * loads the widget from NOSE under the prompt's CSP, exactly:
 *   script-src 'self' <NOSE>; style-src 'self' <NOSE>; connect-src <NOSE>
 * Every request either origin receives is recorded, and every one the
 * browser makes is watched. What it pins down (PARSER-HANDOFF s14, "The
 * widget"):
 *   - only two kinds of request leave the page from the widget: the feed (the
 *     store's public key and nothing else - no cookie, no referrer) and the
 *     vote (six fields, text/plain, by fetch in cors mode: no preflight, no
 *     cookie, no referrer). Besides them only the page's own script tags and
 *     the widget's stylesheet reach NOSE, the stylesheet with no referrer. No
 *     request anywhere carries a purchased batch ID, a purchase day or the
 *     purchases attribute; a secret key is never sent; nothing goes to any
 *     other origin
 *   - a pinned release (scripts/b2b-release.js, built from these files): one
 *     tag with its integrity hash, crossorigin and no referrer, under the
 *     integration guide's own CSP lines, read out of docs/B2B-INTEGRATION.md
 *     - the same rail and vote as the five files, its stylesheet checked by
 *     the hash the release names, and no request carrying the page's address
 *     though the page's policy is unsafe-url. An altered stylesheet is
 *     refused and the widget shows unstyled; an altered script, or the tag
 *     without crossorigin, runs nothing and asks for nothing
 *   - consent: unknown shows one button and one sentence and never reads the
 *     purchases (getAttribute is watched); its button fires nose:consent and
 *     the page's answer brings the rail. Denied and the control group show
 *     nothing, load nothing and send nothing
 *   - each mode against the stand-in feed: the rail, the sold-out panel and
 *     the vote equal js/b2b-rank's own answers for the same feed and
 *     purchases - order, label, number and band; unread and refused batches
 *     last, saying "No terpene panel available for this batch", with no
 *     number and no bar; the store's guardrail applied; Florida's words
 *   - every bar is js/aroma-bar's renderBar() for that batch, byte for byte,
 *     role="img" with the profile in its aria-label; one copy of the bar in
 *     the repo, moved verbatim out of js/nose
 *   - the basis list, removing and putting back, kept in the browser and told
 *     to the page; the vote once per product in a browser
 *   - keyboard: every link and button reachable by Tab and working by key
 *   - no CSP violation from the widget, under a CSP shown to be in force
 *   - every word shown comes from js/b2b-strings, matchBand(), the bar or the
 *     store's catalog, and none is about effects
 *   - the demo page: noindex, linked from nowhere, its test store the
 *     generator's, working under the site's own CSP
 *   - build.sh's load-order rule for the shared files, scripts/load-order.sh,
 *     run on throwaway pages, and the widget carrying its stylesheet's built name
 *
 * Needs Playwright with its Chromium (as input-paths does) and
 * test/fixtures/extracted (node test/extract-dump.js).
 */

import { execFileSync, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { builtFiles } = require(path.join(ROOT, 'scripts/lib/built.js'));

let finished = false;
process.on('exit', code => {
  if (!finished && code === 0) {
    process.stderr.write('b2b-widget: stopped before the last check - NOT clean\n');
    process.exitCode = 1;
  }
});

let failures = 0;
let ENGINE = null;   // the engine running now; set by the loop below
function check(name, ok, detail) {
  if (ENGINE) name = `${ENGINE}: ${name}`;
  if (ok) { console.log(`ok    ${name}`); return; }
  failures++;
  console.log(`FAIL  ${name}${detail ? `\n      ${String(detail).slice(0, 900)}` : ''}`);
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const differs = (a, b) => `expected ${JSON.stringify(b).slice(0, 420)}\n      actual   ${JSON.stringify(a).slice(0, 420)}`;

function loadPlaywright() {
  for (const id of ['playwright', '@playwright/test']) {
    try { return require(id); } catch {}
  }
  try {
    const root = execFileSync('npm', ['root', '-g'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    return require(path.join(root, 'playwright'));
  } catch {}
  return null;
}
const playwright = loadPlaywright();
if (!playwright) {
  console.error('FAIL: Playwright is not installed - run: npm install --no-save playwright && npx playwright install --with-deps chromium webkit firefox');
  process.exit(1);
}

/* --- the built files ------------------------------------------------------ */

function built(dir, stem, ext) {
  const all = builtFiles(path.join(ROOT, dir), stem, ext);
  const hashed = all.filter(f => /\.[0-9a-f]{8}\./.test(f));
  if (all.length !== 1 || hashed.length !== 1) {
    console.error(`FAIL: expected one built ${dir}/${stem}.<hash>.${ext}, found ${all.length ? all.join(', ') : 'none'} - run: bash build.sh`);
    process.exit(1);
  }
  return hashed[0];
}
const F = {
  math: built('js', 'match-math', 'js'), bar: built('js', 'aroma-bar', 'js'), rank: built('js', 'b2b-rank', 'js'),
  strings: built('js', 'b2b-strings', 'js'), widget: built('js', 'b2b-widget', 'js'), css: built('css', 'b2b-widget', 'css'),
  nose: built('js', 'nose', 'js')
};
const SRC = Object.fromEntries(Object.entries(F).map(([k, f]) => [k, fs.readFileSync(path.join(ROOT, k === 'css' ? 'css' : 'js', f), 'utf8')]));
const S = require(path.join(ROOT, 'js', F.strings));
const R = require(path.join(ROOT, 'js', F.rank));
const M = require(path.join(ROOT, 'scripts/lib/match.js')).load();
const { EFFECT, effectWords } = require(path.join(ROOT, 'test/b2b-strings-test.js'));
const demoFeed = require(path.join(ROOT, 'scripts/b2b-demo-feed.js'));
/* What a person reads in a source file: its comments and its quoted text -
   the API's own names (a button's focus(), CSS's :focus-visible) aside. */
const prose = src => [...src.matchAll(/\/\*[\s\S]*?\*\/|\/\/[^\n]*|'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"|`(?:[^`\\]|\\.)*`/g)].map(m => m[0]).join('\n');
const { FEED_FIELDS } = require(path.join(ROOT, 'netlify/functions/lib/b2b-store.js'));
const rel = require(path.join(ROOT, 'scripts/b2b-release.js'));
const releases = require(path.join(ROOT, 'netlify/functions/lib/b2b-releases.js'));

/* --- a pinned release, as scripts/b2b-release.js builds it from these files --- */

/* Release 1 as built; 2 with one byte added to its stylesheet as served; 3
   with one byte of its script changed as served. The store's page names each
   one's true hash, as a page names a release's. */
const RELEASE = rel.build({ version: 1, source: rel.treeSource(ROOT) });
const ALTERED_CSS = rel.build({ version: 2, source: rel.treeSource(ROOT) });
const ALTERED_JS = rel.build({ version: 3, source: rel.treeSource(ROOT) });
const SERVED = {
  '1/nose-matches.js': RELEASE.js, '1/nose-matches.css': RELEASE.css,
  '2/nose-matches.js': ALTERED_CSS.js, '2/nose-matches.css': Buffer.concat([ALTERED_CSS.css, Buffer.from(' ')]),
  '3/nose-matches.js': Buffer.from(ALTERED_JS.js.toString('utf8').replace('Aroma and flavour only.', 'Aroma and flavour ONLY.')),
  '3/nose-matches.css': ALTERED_JS.css
};
const PINNED = { 1: RELEASE.sri.js, 2: ALTERED_CSS.sri.js, 3: ALTERED_JS.sri.js };
check('the altered releases differ from what their pages pin by the one change each, and release 1 is served as built',
  releases.sri(SERVED['2/nose-matches.css']) !== ALTERED_CSS.sri.css && releases.sri(SERVED['3/nose-matches.js']) !== PINNED[3]
    && SERVED['3/nose-matches.js'].length === ALTERED_JS.js.length && releases.sri(SERVED['1/nose-matches.js']) === PINNED[1]);

/* The CSP lines docs/B2B-INTEGRATION.md tells a store to add, read out of the
   guide itself, so the policy tested is the one it gives - with the store's
   own 'self' beside them, as a store's policy has it. */
const GUIDE = fs.readFileSync(path.join(ROOT, 'docs/B2B-INTEGRATION.md'), 'utf8');
const GUIDE_CSP_LINES = [...GUIDE.matchAll(/^(script-src|style-src|connect-src) +(.+)$/gm)].map(m => [m[1], m[2].trim().split(/ +/)]);

/* --- the stand-in feeds ---------------------------------------------------- */

const hex = n => crypto.randomBytes(n).toString('hex');
const KEY = `npk_${hex(32)}`;          // the test store's public key
const KEY_GUARD = `npk_${hex(32)}`;    // the same store with its guardrail set
const SECRET = `nsk_${hex(32)}`;       // a secret key, wrongly put in a page

const committed = fs.readFileSync(demoFeed.OUT, 'utf8');
check('the demo\'s test store, b2b/demo/test-store.json, is what scripts/b2b-demo-feed.js writes from the fixtures',
  committed === demoFeed.build());
const DEMO = JSON.parse(committed);
const extra = (fields) => Object.fromEntries(FEED_FIELDS.map(f => [f, fields[f] === undefined ? null : fields[f]]));
const FEED = {
  store: { ...DEMO.store },
  batches: [...DEMO.batches,
    extra({ batch_id: 'T-PRE-NULL', product_id: 'T-150', list_position: 40, category: 'pre-roll', route: 'smoking',
            name: 'Unread Pre-Roll', in_stock: true, usable: null }),
    extra({ batch_id: 'T-PRE-REF', product_id: 'T-151', list_position: 41, category: 'pre-roll', route: 'smoking',
            name: 'Refused Pre-Roll', brand: 'Test Brand E', product_url: 'javascript:alert(1)', in_stock: true,
            thc_percent: 17.5, cbd_percent: 0.4, lab: 'TerpLife Labs', usable: false })]
};
const FEED_GUARD = { ...FEED, store: { ...FEED.store, guardrail_thc_points: 2 } };
const FEEDS = { [KEY]: FEED, [KEY_GUARD]: FEED_GUARD };

/* Purchases, made up, dated back from today (UTC) so they stay inside the
   store's twelve-month window: the usual three times, now sold out; two more
   flower; a refused flower report and an unread one; a vape; a batch the
   store never listed; one from before the window; two pre-rolls. */
const day = back => new Date(Date.now() - back * 86400000).toISOString().slice(0, 10);
const PURCHASES = [['DB-1106', 11], ['DB-1106', 40], ['DB-1106', 75], ['DB-1115', 117], ['DB-1103', 152], ['DB-1119', 173],
  ['DB-1130', 215], ['DB-1118', 236], ['DB-9999', 271], ['DB-1112', 432], ['DB-1120', 20], ['T-PRE-REF', 30]]
  .map(([batchId, back]) => ({ batchId, day: day(back) }));
const PURCHASES_JSON = JSON.stringify(PURCHASES);
const NEEDLES = [...new Set([...PURCHASES.map(p => p.batchId), ...PURCHASES.map(p => p.day), PURCHASES_JSON])];
const ROUTES = ['smoking', 'inhalation'];

/* --- what js/b2b-rank says, for the same feed and purchases ----------------- */

const fill = (t, v) => t.replace(/\{(\w+)\}/g, (m, k) => (k in v ? String(v[k]) : m));
function split(feed, purchases, category) {
  const index = new Map();
  for (const b of feed.batches) if (!index.has(b.batch_id)) index.set(b.batch_id, b);
  const mine = [], others = [];
  for (const p of purchases) { const b = index.get(p.batchId); (b && b.category === category ? mine : others).push(p); }
  return { mine, others };
}
function expectRail(feed, purchases, removed, category, routes = ROUTES) {
  const { mine, others } = split(feed, purchases, category);
  const palate = R.palateFrom(feed, mine, removed);
  return { palate, others, ranked: placed(R.rank(feed, palate, { category, routes })).slice(0, 12) };
}
/* Since 2026-11-15 a card names its place among the in-stock batches with a
   panel it was ranked with ("closest of 15 in stock", "2nd closest of 15";
   PARSER-HANDOFF s14, "How a flower score reads"). placed() notes each scored
   entry's place in a full ranked list, beside it, without touching it. */
const PLACES = new WeakMap();
function placed(list) {
  const n = list.filter(e => !e.unscored).length;
  let k = 0;
  for (const e of list) if (!e.unscored) PLACES.set(e, [++k, n]);
  return list;
}
const ordinal = k => { const t = k % 100, u = k % 10; return k + (t >= 11 && t <= 13 ? 'th' : u === 1 ? 'st' : u === 2 ? 'nd' : u === 3 ? 'rd' : 'th'); };
const placeText = (V, e) => { const [k, n] = PLACES.get(e) || []; return k === 1 ? fill(V.placeFirst, { n }) : fill(V.placeNth, { ord: ordinal(k), n }); };
const httpsOnly = u => { try { return new URL(u).protocol === 'https:' ? new URL(u).href : null; } catch { return null; } };
/* The test-date line (2026-12-22): the finish day, else the report's day, else
   unknown; a finish day fewer than FRESH_REPORT_DAYS ago is called fresh, and
   an older one has no label (2026-12-23). Counted from this process's own
   today, as the page counts from its own. */
const { FRESH_REPORT_DAYS } = require(path.join(ROOT, 'js', F.bar));
const ageDays = d => { const n = new Date(), [y, m, a] = d.split('-').map(Number); return Math.round((Date.UTC(n.getFullYear(), n.getMonth(), n.getDate()) - Date.UTC(y, m - 1, a)) / 86400000); };
function testedText(V, b) {
  const d = b.tested_on || b.report_on;
  if (!d) return V.testedUnknown;
  const date = `${V.months[Number(d.slice(5, 7)) - 1].slice(0, 3)} ${Number(d.slice(8))}, ${d.slice(0, 4)}`;
  return fill(b.tested_on ? V.tested : V.reportDated, { date }) + (b.tested_on && ageDays(d) < FRESH_REPORT_DAYS ? ` ${V.fresh}` : '');
}
const expectCard = (V, e) => ({
  name: e.batch.name, href: httpsOnly(e.batch.product_url), brand: e.batch.brand || null,
  match: e.unscored ? null : fill(V.matchLine, { label: e.label, shown: e.shown, place: placeText(V, e) }),
  sr: e.unscored ? null : fill(V.matchAria, { label: e.label, shown: e.shown, place: placeText(V, e) }),
  band: e.unscored ? null : e.band, nopanel: e.unscored ? V.noPanel : null, tested: e.unscored ? null : testedText(V, e.batch),
  facts: [typeof e.batch.thc_percent === 'number' ? fill(V.thc, { value: e.batch.thc_percent }) : V.thcMissing,
          ...(typeof e.batch.cbd_percent === 'number' ? [fill(V.cbd, { value: e.batch.cbd_percent })] : [])]
});
const monthOf = (V, d) => `${V.months[Number(d.slice(5, 7)) - 1]} ${d.slice(0, 4)}`;
function expectSummary(V, palate, category) {
  const used = palate.basis.used;
  if (!used.length) return V.basisNone;
  return fill(used.length === 1 ? V.basisOne : V.basisMany,
    { n: used.length, category: V.categories[category], month: monthOf(V, used.map(u => u.days[0]).sort()[0]) });
}

/* --- the two origins -------------------------------------------------------- */

function siteHeaders() {
  const out = {};
  let all = false;
  for (const line of fs.readFileSync(path.join(ROOT, '_headers'), 'utf8').split('\n')) {
    if (/^\S/.test(line)) { all = line.trim() === '/*'; continue; }
    const m = /^\s+([^:\s][^:]*):\s*(.*)$/.exec(line);
    if (all && m) out[m[1].trim()] = m[2].trim();
  }
  return out;
}
const HEADERS = siteHeaders();
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.avif': 'image/avif',
  '.json': 'application/json', '.txt': 'text/plain; charset=utf-8', '.woff2': 'font/woff2' };
const SOURCE_ONLY = /^\/(netlify|node_modules|docs|test|scripts|supabase|wip)\//;
const FEED_PATH = '/.netlify/functions/b2b-feed';
const VOTE_PATH = '/.netlify/functions/b2b-vote';
const RELEASE_HEADERS = file => releases.headers(file);

const received = [];            // every request either origin receives
let STORE = null, NOSE = null;
function listen(handler) {
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', c => chunks.push(c));
    req.on('end', () => {
      const body = Buffer.concat(chunks).toString('utf8');
      const r = { origin: handler.name, method: req.method, url: req.url, headers: req.headers, body };
      received.push(r);
      handler(req, res, r);
    });
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(server)));
}

const noseServer = await listen(function nose(req, res, r) {
  const u = new URL(req.url, 'http://x');
  const origin = req.headers.origin;
  if (u.pathname === FEED_PATH) {
    const params = [...u.searchParams];
    const feed = req.method === 'GET' && params.length === 1 && params[0][0] === 'key' ? FEEDS[params[0][1]] : null;
    if (!feed) { res.writeHead(req.method === 'GET' ? 403 : 405, { 'Cache-Control': 'no-store' }); res.end(); return; }
    if (origin !== STORE && origin !== NOSE) { res.writeHead(403, { 'Cache-Control': 'no-store' }); res.end(); return; }
    res.writeHead(200, { 'Access-Control-Allow-Origin': origin, Vary: 'Origin', 'Cache-Control': 'public, max-age=60',
                         'Content-Type': 'application/json; charset=utf-8', 'X-Content-Type-Options': 'nosniff' });
    res.end(JSON.stringify(feed));
    return;
  }
  if (u.pathname === VOTE_PATH) {
    if (req.method !== 'POST') { res.writeHead(405, { Allow: 'POST' }); res.end(); return; }
    res.writeHead(204, origin === STORE || origin === NOSE ? { 'Access-Control-Allow-Origin': origin, Vary: 'Origin' } : {});
    res.end();
    return;
  }
  /* A release, as netlify/functions/b2b-release.js serves one: its bytes and
     lib/b2b-releases.js's headers, or a plain 404. */
  const wanted = releases.parsePath(u.pathname);
  if (wanted) {
    const bytes = !u.search && (req.method === 'GET' || req.method === 'HEAD') ? SERVED[`${wanted.version}/${wanted.file}`] : null;
    if (!bytes) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }); res.end('Not Found'); return; }
    res.writeHead(200, RELEASE_HEADERS(wanted.file));
    res.end(req.method === 'HEAD' ? undefined : bytes);
    return;
  }
  let p = decodeURIComponent(u.pathname);
  if (p.endsWith('/')) p += 'index.html';
  const file = path.normalize(path.join(ROOT, p));
  const ok = (req.method === 'GET' || req.method === 'HEAD') && file.startsWith(ROOT + path.sep) && !SOURCE_ONLY.test(p)
    && fs.existsSync(file) && fs.statSync(file).isFile();
  if (!ok) { res.writeHead(404, HEADERS); res.end(); return; }
  res.writeHead(200, { ...HEADERS, ...(p.startsWith('/css/fonts/') ? { 'Access-Control-Allow-Origin': '*' } : {}),
                       'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
  res.end(req.method === 'HEAD' ? undefined : fs.readFileSync(file));
});
NOSE = `http://127.0.0.1:${noseServer.address().port}`;

/* The store: its own page and script, under the prompt's CSP. Each case's
   attributes are in the page as it is served, as a store's server writes
   them, so the widget sees them from its first moment. */
const CASES = {};
const PAGES = {};               // a case's page: { release, crossorigin, policy }
const esc = s => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
const CSP = () => `script-src 'self' ${NOSE}; style-src 'self' ${NOSE}; connect-src ${NOSE}`;
const GUIDE_CSP = () => GUIDE_CSP_LINES.map(([d, sources]) =>
  [d, ...(d === 'connect-src' ? [] : ["'self'"]), ...sources.map(x => x.replace('https://nose-app.com', NOSE))].join(' ')).join('; ');
const SHOP_JS = `(function () {
  window.__events = [];
  /* The events a store counts, heard on document; a product link's click is
     noted, then held so no test leaves for a shop. */
  window.__told = [];
  window.__held = [];
  ['nose:shown', 'nose:opened', 'nose:product-click'].forEach(function (type) {
    document.addEventListener(type, function (e) { window.__told.push([type, e.detail]); });
  });
  ['click', 'auxclick'].forEach(function (type) {
    document.addEventListener(type, function (e) {
      var a = e.composedPath()[0];
      if (!a || a.localName !== 'a') return;
      window.__held.push(e.defaultPrevented);
      e.preventDefault();
    });
  });
  var w = document.getElementById('w');
  if (w) {
    w.addEventListener('nose:consent', function (e) { window.__events.push(['nose:consent', e.detail]); w.setAttribute('consent', 'granted'); });
    w.addEventListener('nose:palate-removed', function (e) { window.__events.push(['nose:palate-removed', e.detail]); });
    w.addEventListener('nose:palate-restored', function (e) { window.__events.push(['nose:palate-restored', e.detail]); });
  }
  var probe = document.getElementById('probe');
  if (probe) probe.addEventListener('click', function () {
    var s = document.createElement('style'); s.textContent = 'p { color: red }'; document.head.appendChild(s);
    try { new Function('return 1')(); } catch (e) {}
    try { fetch('https://csp-probe.invalid/').catch(function () {}); } catch (e) {}
  });
})();`;
const storeServer = await listen(function store(req, res) {
  const u = new URL(req.url, 'http://x');
  if (u.pathname === '/shop.js') { res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' }); res.end(SHOP_JS); return; }
  if (u.pathname !== '/shop.html' || !CASES[u.searchParams.get('case')]) { res.writeHead(404); res.end(); return; }
  const attrs = Object.entries(CASES[u.searchParams.get('case')]).map(([k, v]) => ` ${k}="${esc(v)}"`).join('');
  const pg = PAGES[u.searchParams.get('case')] || {};
  const scripts = pg.release
    ? `<script src="${NOSE}${releases.releasePath(pg.release, releases.JS)}" integrity="${PINNED[pg.release]}"${pg.crossorigin === false ? '' : ' crossorigin="anonymous"'} referrerpolicy="no-referrer" defer></script>`
    : [F.math, F.bar, F.rank, F.strings, F.widget].map(f => `<script src="${NOSE}/js/${f}" defer></script>`).join('\n');
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': pg.release ? GUIDE_CSP() : CSP(),
                       ...(pg.policy ? { 'Referrer-Policy': pg.policy } : {}) });
  res.end(`<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><title>A test store</title></head>\n<body>\n<h1>A test store</h1>\n<nose-matches id="w"${attrs}></nose-matches>\n<button id="probe" type="button" hidden>probe</button>\n<script src="/shop.js" defer></script>\n${scripts}\n</body></html>\n`);
});
STORE = `http://localhost:${storeServer.address().port}`;

/* The demo page and its script, as the build left them. */
const DEMO_SRC = { html: fs.readFileSync(path.join(ROOT, 'b2b/demo/index.html'), 'utf8'),
                   js: fs.readFileSync(path.join(ROOT, 'js', built('js', 'b2b-demo', 'js')), 'utf8') };

/* --- the browser ------------------------------------------------------------- */

/* Every browser case runs in Chromium, WebKit (Safari's engine) and Firefox
   in turn, since 2026-11-14 (PARSER-HANDOFF s13, "WebKit and Firefox in the
   tests"). A failure names its engine; the gate's line prints only when all
   three pass. NOSE_ENGINES=webkit (say) runs fewer, by hand - never in the
   gates, which check that all three ran. */
/* Playwright's WebKit build for Windows is not Safari's engine as Linux's is:
   on 2026-11-14 it sent a SameSite=Lax cookie with requests made with
   credentials: 'omit', skipped links on Tab, and drew <select> menus with
   inline styles the CSP then reported. So on Windows WebKit is left out, and
   said so; GitHub's runner and the Codespace, both Linux, run all three. */
const ALL_ENGINES = process.platform === 'win32' ? ['chromium', 'firefox'] : ['chromium', 'webkit', 'firefox'];
if (process.platform === 'win32' && !process.env.NOSE_ENGINES) console.log('note  WebKit is not run on Windows: Playwright\'s Windows build behaves unlike Safari. GitHub and the Codespace run it.');
const ENGINES = (process.env.NOSE_ENGINES || ALL_ENGINES.join(',')).split(',').filter(Boolean);
const ran = [];
let browser = null;
const shadowState = page => page.evaluate(() => {
  const r = document.querySelector('nose-matches').shadowRoot;
  return { text: r ? r.textContent.trim() : '', links: r ? r.querySelectorAll('link').length : 0 };
});

async function open(name, attrs, { origin = 'store', path: at, page: pg } = {}) {
  CASES[name] = attrs;
  if (pg) PAGES[name] = pg;
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await context.addCookies([{ name: 'nose_session', value: 'widget-test-session', url: NOSE, sameSite: 'Lax', httpOnly: true }]);
  await context.addInitScript(() => {
    window.__violations = [];
    window.__violationTargets = [];
    document.addEventListener('securitypolicyviolation', e => {
      window.__violations.push(e.effectiveDirective || e.violatedDirective);
      window.__violationTargets.push([e.effectiveDirective || e.violatedDirective, e.target && e.target.nodeName]);
    });
    window.__purchaseReads = 0;
    const get = Element.prototype.getAttribute;
    Element.prototype.getAttribute = function (n) {
      if (n === 'purchases' && this.localName === 'nose-matches') window.__purchaseReads++;
      return get.apply(this, arguments);
    };
    try { localStorage.setItem('nose-age-ok', '1'); } catch (e) {}
  });
  const page = await context.newPage();
  /* A cold Firefox or WebKit can take longer than 8 s over its first page (one
     Firefox run in four timed out there, 2026-11-14). */
  page.setDefaultTimeout(ENGINE === 'chromium' ? 8000 : 15000);
  const c = { name, context, page, errors: [], warnings: [], elsewhere: [], mark: received.length };
  page.on('pageerror', e => c.errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') c.errors.push(m.text()); if (m.type() === 'warning') c.warnings.push(m.text()); });
  context.on('request', r => { const o = new URL(r.url()).origin; if (o !== NOSE && o !== STORE) c.elsewhere.push(r.url()); });
  await page.goto(origin === 'store' ? `${STORE}/shop.html?case=${name}` : `${NOSE}${at}`);
  await page.waitForLoadState('networkidle');
  return c;
}
const since = c => received.slice(c.mark);
/* The widget's two typefaces (its FONTS), since 2026-11-18. */
const FONT_PATHS = ['/css/fonts/fraunces.7234ed86.woff2', '/css/fonts/hanken-grotesk.e9201edd.woff2'];
const SCRIPTS = new Set([F.math, F.bar, F.rank, F.strings, F.widget].map(f => `/js/${f}`));
function kind(r) {
  const u = new URL(r.url, 'http://x');
  if (r.origin === 'store') return ['/shop.js', '/favicon.ico'].includes(u.pathname) || u.pathname === '/shop.html' ? 'store page' : 'other';
  if (r.method === 'GET' && SCRIPTS.has(u.pathname) && !u.search) return 'script';
  if (r.method === 'GET' && u.pathname === `/css/${F.css}` && !u.search) return 'stylesheet';
  if (r.method === 'GET' && FONT_PATHS.includes(u.pathname) && !u.search) return 'font';
  const rp = releases.parsePath(u.pathname);
  if (r.method === 'GET' && rp && !u.search) return rp.file === releases.JS ? 'script' : 'stylesheet';
  if (r.method === 'GET' && u.pathname === FEED_PATH && /^\?key=npk_[0-9a-f]{64}$/.test(u.search)) return 'feed';
  if (r.method === 'POST' && u.pathname === VOTE_PATH && !u.search) return 'vote';
  return 'other';
}
const kinds = c => since(c).map(kind).filter(k => k !== 'script' && k !== 'store page');

/* After each case: nothing carried, nothing elsewhere, no violation, no error. */
async function close(c, { quietWarnings = false, allowErrors = null } = {}) {
  const reqs = since(c);
  const leaks = reqs.filter(r => NEEDLES.some(n => `${r.method} ${r.url} ${JSON.stringify(r.headers)} ${r.body}`.includes(n)));
  check(`${c.name}: no request carries a purchased batch ID, a purchase day or the purchases attribute (${reqs.length} requests)`,
    !leaks.length, leaks.map(r => `${r.method} ${r.url} ${r.body}`).join(' | '));
  check(`${c.name}: no request is of any other kind, and none goes to another origin`,
    !reqs.some(r => kind(r) === 'other') && !c.elsewhere.length,
    JSON.stringify([...reqs.filter(r => kind(r) === 'other').map(r => `${r.origin} ${r.method} ${r.url}`), ...c.elsewhere]));
  const cookieChecked = r => r.origin === 'nose';
  check(`${c.name}: no request to NOSE carries a cookie or the page's address`,
    reqs.filter(cookieChecked).every(r => !r.headers.cookie && (!r.headers.referer || r.headers.referer === `${STORE}/`)),
    JSON.stringify(reqs.filter(r => r.origin === 'nose').map(r => [r.url, r.headers.cookie, r.headers.referer])));
  const violations = await c.page.evaluate(() => window.__violations.slice());
  const errors = allowErrors ? c.errors.filter(e => !allowErrors.test(e)) : c.errors;
  check(`${c.name}: no CSP violation, no page error${allowErrors ? ' but the one expected' : ''}${quietWarnings ? '' : ', no console warning'}`,
    !violations.length && !errors.length && (quietWarnings || !c.warnings.length),
    JSON.stringify({ violations, errors: c.errors, warnings: c.warnings }));
  await c.context.close();
}

/* The widget's cards, read out of its shadow root. */
const readCards = page => page.evaluate(() => [...document.querySelector('nose-matches').shadowRoot.querySelectorAll('.nm-card')].map(card => {
  const q = s => card.querySelector(s);
  const t = s => (q(s) ? q(s).textContent : null);
  return { name: t('.nm-name'), href: q('.nm-name a') ? q('.nm-name a').getAttribute('href') : null, brand: t('.nm-brand'),
           match: t('.nm-match [aria-hidden="true"]'), sr: t('.nm-match .nm-sr'), band: q('.nm-match') ? q('.nm-match').dataset.band : null,
           nopanel: t('.nm-nopanel'), tested: t('.nm-tested'), facts: [...card.querySelectorAll('.nm-facts span')].map(s => s.textContent),
           bar: q('.nm-bar .profile-bar') ? [q('.profile-bar').getAttribute('aria-label'),
                                [...card.querySelectorAll('.profile-level')].map(l => `${l.style.height} ${l.parentElement.style.color}`).join(', '),
                                [...card.querySelectorAll('.profile-segment span')].map(s => s.textContent).join(' ')] : null };
}));
/* Each batch's bar as the card should hold it, since 2026-12-28: renderBar()'s own, made in
   the same page from window.NoseBar - what it says aloud, its six levels' heights and
   colours, and the six names. */
const drawBars = (page, list) => page.evaluate(list => list.map(terps => {
  if (!terps) return null;
  const d = document.createElement('div');
  window.NoseBar.renderBar(d, terps);
  return [d.firstChild.getAttribute('aria-label'),
          [...d.querySelectorAll('.profile-level')].map(l => `${l.style.height} ${l.parentElement.style.color}`).join(', '), 'Citrus Earthy Spice Pine Floral Herbal'];
}), list);
const barsOk = page => page.evaluate(prefix => [...document.querySelector('nose-matches').shadowRoot.querySelectorAll('.nm-bar > .profile-bar')]
  .map(b => b.getAttribute('role') === 'img' && b.getAttribute('aria-label').startsWith(prefix) && b.getAttribute('aria-label').length > prefix.length),
  S.SHOWN_FROM_OTHER_FILES.barPrefix);
/* The focused element, through shadow roots, named as stops() names it - or
   null; given `want`, whether that is the name. Runs in the page; deepFocus()
   and focusLands() both pass it as a function, which the store's CSP allows
   (a string would be eval, which it refuses). */
const FOCUSED = want => {
  let a = document.activeElement;
  while (a && a.shadowRoot && a.shadowRoot.activeElement) a = a.shadowRoot.activeElement;
  const name = !a || a === document.body ? null
    : `${a.localName}${a.getAttribute('href') ? ` ${a.getAttribute('href')}` : ''}|${(a.getAttribute('aria-label') || a.textContent).trim()}`;
  return want === undefined ? name : name === want;
};
const deepFocus = page => page.evaluate(FOCUSED);
/* A wait that, at its timeout, returns without failing: the check after it
   decides, as it did before the wait. Any error but the timeout is thrown. */
const orTimeout = wait => wait.catch(e => { if (!(e instanceof playwright.errors.TimeoutError)) throw e; });
/* A redraw gives the focus back after the event the test has waited for, so a
   read at once can come too early (seen once on a slow run, 2026-10-15).
   Waits at most 2 s for FOCUSED to name `want`; a focus that never lands is
   left to the check after it, which fails. */
const focusLands = (page, want) => orTimeout(page.waitForFunction(FOCUSED, want, { timeout: 2000 }));
const stops = page => page.evaluate(() => [...document.querySelector('nose-matches').shadowRoot.querySelectorAll('a[href], button:not([disabled]), summary')]
  .filter(n => n.getClientRects().length && (n.localName === 'summary' || !n.closest('details:not([open])')))
  .map(a => `${a.localName}${a.getAttribute('href') ? ` ${a.getAttribute('href')}` : ''}|${(a.getAttribute('aria-label') || a.textContent).trim()}`));
/* The Tab key as each engine takes it. Firefox makes a scrolling list a stop of its own, before the links in it:
   the rail's list, named "Closest to your usual", is stepped past and counted
   as such. */
const TAB = () => 'Tab';
const SHIFT_TAB = () => 'Shift+Tab';
const scrollerStops = [];
async function tabThrough(page, n) {
  const seen = [];
  for (let i = 0; i < n; i++) {
    await page.keyboard.press(TAB());
    let at = await deepFocus(page);
    if (ENGINE === 'firefox' && at && at.startsWith('ul|')) { scrollerStops.push(at); await page.keyboard.press(TAB()); at = await deepFocus(page); }
    seen.push(at);
  }
  return seen;
}

/* Every word in the widget's shadow root - text, aria-labels, tooltips. */
const shownWords = page => page.evaluate(() => {
  const out = [];
  const walk = n => {
    if (n.nodeType === 3) out.push(n.textContent);
    else if (n.nodeType === 1) {
      for (const a of ['aria-label', 'title', 'alt', 'placeholder']) if (n.hasAttribute(a)) out.push(n.getAttribute(a));
      n.childNodes.forEach(walk);
    }
  };
  document.querySelector('nose-matches').shadowRoot.childNodes.forEach(walk);
  return out.join(' ');
});
const words = s => (String(s).match(/[A-Za-z]+/g) || []).map(w => w.toLowerCase());
const VOCAB = new Set([
  ...[S.default, S.florida].flatMap(v => Object.values(v).flatMap(x => (typeof x === 'string' ? [x] : Object.values(x)))).flatMap(s => words(s.replace(/\{\w+\}/g, ' '))),
  ...words(JSON.stringify(S.SHOWN_FROM_OTHER_FILES)),
  /* the endings of 2nd, 3rd, 4th in a card's place, which words() splits from their digits */
  'st', 'nd', 'rd', 'th',
  /* a test date's month, its first three letters */
  ...S.default.months.map(m => m.slice(0, 3).toLowerCase()),
  ...FEED.batches.flatMap(b => words(`${b.name} ${b.brand || ''}`))
]);
async function wordsCheck(c, what) {
  const text = await shownWords(c.page);
  const unknown = [...new Set(words(text).filter(w => !VOCAB.has(w)))];
  check(`${c.name}: every word ${what} is js/b2b-strings', matchBand()'s, the bar's or the catalog's - and none is about effects`,
    text.trim().length > 0 && !unknown.length && !effectWords(text).length, `unknown ${JSON.stringify(unknown)}; effect ${JSON.stringify(effectWords(text))}`);
}

for (const engine of ENGINES) {
ENGINE = engine;
browser = await playwright[engine].launch();
try {
  /* ==================================================== consent: unknown */
  {
    const c = await open('consent unknown', { key: KEY, mode: 'rail', category: 'flower', routes: JSON.stringify(ROUTES),
      purchases: PURCHASES_JSON, consent: 'unknown', group: 'test' });
    const { page } = c;
    await page.waitForFunction(() => document.querySelector('nose-matches').shadowRoot.querySelector('.nm-consent'));
    const shown = await page.evaluate(() => {
      const r = document.querySelector('nose-matches').shadowRoot;
      return { buttons: [...r.querySelectorAll('button')].map(b => b.textContent), paragraphs: [...r.querySelectorAll('p')].map(p => p.textContent),
               describedBy: r.querySelector('button').getAttribute('aria-describedby') === r.querySelector('p').id,
               other: r.querySelectorAll('.nm-card, .nm-basis, section').length };
    });
    check('consent unknown: one button and one sentence, the plan\'s words, and nothing else',
      same(shown, { buttons: [S.default.consentButton], paragraphs: [S.default.consentNote], describedBy: true, other: 0 }), differs(shown, {}));
    check('consent unknown: the purchases are never read, and no feed is asked for',
      (await page.evaluate(() => window.__purchaseReads)) === 0 && !kinds(c).includes('feed'), JSON.stringify(kinds(c)));
    await wordsCheck(c, 'it shows');
    check('consent unknown: the page is told of nothing', (await page.evaluate(() => window.__told.length)) === 0);
    check('consent unknown: Tab reaches the button first', (await tabThrough(page, 1))[0] === `button|${S.default.consentButton}`);
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.querySelector('nose-matches').shadowRoot.querySelectorAll('.nm-card').length);
    const events = await page.evaluate(() => window.__events);
    check('...and Enter fires nose:consent once, { consent: "granted" }; the page records it and sets the attribute; the rail follows',
      same(events, [['nose:consent', { consent: 'granted' }]]) && (await page.getAttribute('nose-matches', 'consent')) === 'granted',
      JSON.stringify(events));
    check('...with one feed request, the key alone, carrying the store\'s Origin', kinds(c).filter(k => k === 'feed').length === 1
      && since(c).filter(r => kind(r) === 'feed').every(r => r.url === `${FEED_PATH}?key=${KEY}` && r.headers.origin === STORE),
      JSON.stringify(since(c).filter(r => kind(r) === 'feed').map(r => [r.url, r.headers.origin])));
    await close(c);
  }

  /* ================================================ denied, control, and wrong */
  for (const [name, attrs] of [
    ['consent denied', { consent: 'denied', group: 'test' }],
    ['control group', { consent: 'granted', group: 'control' }],
    ['control group, consent unknown', { consent: 'unknown', group: 'control' }]]) {
    const c = await open(name, { key: KEY, mode: 'rail', category: 'flower', routes: JSON.stringify(ROUTES), purchases: PURCHASES_JSON, ...attrs });
    await c.page.waitForTimeout(400);
    const out = await shadowState(c.page);
    check(`${name}: and the page is told of nothing`, (await c.page.evaluate(() => window.__told.length)) === 0);
    check(`${name}: shows nothing, loads nothing - no stylesheet, no feed - and never reads the purchases`,
      out.text === '' && out.links === 0 && !kinds(c).length && (await c.page.evaluate(() => window.__purchaseReads)) === 0,
      JSON.stringify({ ...out, requests: kinds(c) }));
    await close(c);
  }
  {
    const base = { key: KEY, mode: 'rail', category: 'flower', routes: JSON.stringify(ROUTES), purchases: PURCHASES_JSON, consent: 'granted' };
    const c = await open('wrong attributes', { ...base, key: SECRET });
    const { page } = c;
    const attempts = [['a secret key', { key: SECRET }], ['a key cut short', { key: 'npk_1234' }],
      ['a feed on another origin', { feed: 'https://elsewhere.example/feed.json' }], ['an unknown mode', { mode: 'grid' }],
      ['no routes', { routes: null }], ['routes that are not a list', { routes: '"smoking"' }],
      ['an unknown category', { category: 'edible' }], ['a vote with no product', { mode: 'vote' }]];
    const results = [];
    for (const [what, set] of attempts) {
      await page.evaluate(all => {
        const w = document.querySelector('nose-matches');
        for (const a of [...w.attributes].map(x => x.name)) if (a !== 'id') w.removeAttribute(a);
        for (const [k, v] of Object.entries(all)) if (v !== null) w.setAttribute(k, v);
      }, { ...base, ...set });
      await page.waitForTimeout(150);
      results.push([what, (await shadowState(page)).text]);
    }
    check(`wrong attributes: each shows nothing (${attempts.map(a => a[0]).join(', ')})`, results.every(([, t]) => t === ''), JSON.stringify(results));
    check('wrong attributes: nothing is asked for, the secret key is sent nowhere, and the console gets one line, without detail',
      !kinds(c).length && !since(c).some(r => JSON.stringify(r).includes(SECRET)) && c.warnings.length === 1
        && /^nose-matches: nothing to show/.test(c.warnings[0]),
      JSON.stringify({ requests: kinds(c), warnings: c.warnings }));
    await close(c, { quietWarnings: true });
  }

  /* ================================================= what the page is told */
  {
    const base = { key: KEY, mode: 'rail', category: 'flower', routes: JSON.stringify(ROUTES), purchases: PURCHASES_JSON, consent: 'granted' };
    const told = page => page.evaluate(() => window.__told);
    const kept = page => page.evaluate(() => JSON.stringify([Object.keys(localStorage).sort(), Object.keys(sessionStorage), document.cookie]));
    const cardsIn = page => page.waitForFunction(() => document.querySelector('nose-matches').shadowRoot.querySelectorAll('.nm-card').length);
    const redraw = (page, attrs) => page.evaluate(async all => {
      const w = document.querySelector('nose-matches');
      for (const [k, v] of Object.entries(all)) w.setAttribute(k, v);
      await new Promise(f => setTimeout(f, 150));
    }, attrs);
    const detail = (mode, e, position) => ({ mode, productId: e.batch.product_id, batchId: e.batch.batch_id, position });
    {
      const c = await open('told rail', base);
      const { page } = c;
      await cardsIn(page);
      await page.waitForLoadState('networkidle');
      const want = expectRail(FEED, PURCHASES, [], 'flower').ranked;
      const scored = want.filter(e => !e.unscored).length;
      check('told: a rail fires nose:shown { mode, count, scored } once', same(await told(page), [['nose:shown', { mode: 'rail', count: 12, scored }]]), JSON.stringify(await told(page)));
      check('told: after nose:shown the browser keeps no key but the test store page set itself',
        (await kept(page)) === JSON.stringify([['nose-age-ok'], [], '']), await kept(page));
      const before = [since(c).length, await kept(page)];
      const links = page.locator('nose-matches').locator('.nm-name a');
      await links.nth(0).click();
      await links.nth(1).focus();
      await page.keyboard.press('Enter');
      /* the middle and right buttons, made here: only the middle one follows a link */
      await links.nth(2).evaluate(a => [1, 2].forEach(button => a.dispatchEvent(new MouseEvent('auxclick', { button, bubbles: true, composed: true, cancelable: true }))));
      await page.waitForTimeout(200);
      const clicks = (await told(page)).slice(1);
      check('told: a link clicked, used by Enter and middle-clicked fires nose:product-click - the catalog\'s ids and the place, nothing else; the right button fires none',
        same(clicks, [0, 1, 2].map(i => ['nose:product-click', detail('rail', want[i], i + 1)])), differs(clicks, want.slice(0, 3)));
      check('told: no link was held back by the widget', same(await page.evaluate(() => window.__held), [false, false, false, false])
        && !/preventDefault/.test(SRC.widget));
      check('told: the events add no request and no storage key', same([since(c).length, await kept(page)], before),
        JSON.stringify([before, [since(c).length, await kept(page)]]));
      await redraw(page, { strings: 'florida' });
      await page.locator('nose-matches').locator('summary').click();
      await page.locator('nose-matches').locator('button[data-action="remove"]').first().click();
      await page.waitForTimeout(200);
      check('told: an attribute change and a palate edit draw again and do not repeat nose:shown',
        (await told(page)).filter(([t]) => t === 'nose:shown').length === 1, JSON.stringify(await told(page)));
      await close(c);
    }
    {
      const c = await open('told empty', { ...base, purchases: '[]' });
      await c.page.waitForFunction(() => document.querySelector('nose-matches').shadowRoot.querySelector('.nm-empty'));
      await redraw(c.page, { strings: 'florida' });
      check('told: a rail with nothing to rank from fires nose:shown with count 0 and empty "history", once',
        same(await told(c.page), [['nose:shown', { mode: 'rail', count: 0, scored: 0, empty: 'history' }]]), JSON.stringify(await told(c.page)));
      await close(c);
    }
    {
      const c = await open('told no stock', { ...base, routes: '[]' });
      await c.page.waitForFunction(() => document.querySelector('nose-matches').shadowRoot.querySelector('.nm-empty'));
      check('told: a rail with nothing in stock to rank fires count 0 and empty "stock"',
        same(await told(c.page), [['nose:shown', { mode: 'rail', count: 0, scored: 0, empty: 'stock' }]]), JSON.stringify(await told(c.page)));
      await close(c);
    }
    {
      const c = await open('told sold out', { ...base, mode: 'sold-out' });
      await cardsIn(c.page);
      const found = R.soldOut(FEED, PURCHASES, { removed: [], routes: ROUTES });
      await c.page.locator('nose-matches').locator('.nm-name a').first().click();
      const i = found.ranked.findIndex(e => httpsOnly(e.batch.product_url));
      const got = await told(c.page);
      check('told: the sold-out panel fires nose:shown and, from a link, nose:product-click',
        same(got, [['nose:shown', { mode: 'sold-out', count: Math.min(12, found.ranked.length), scored: found.ranked.slice(0, 12).filter(e => !e.unscored).length }], ['nose:product-click', detail('sold-out', found.ranked[i], i + 1)]]), JSON.stringify(got));
      await close(c);
    }
    {
      const c = await open('told vote', { key: KEY, mode: 'vote', product: 'D-103', purchases: PURCHASES_JSON, consent: 'granted' });
      await c.page.locator('nose-matches').locator('button[data-vote="up"]').click();
      await c.page.waitForTimeout(200);
      check('told: the vote question fires nose:shown, and voting tells the page nothing',
        same(await told(c.page), [['nose:shown', { mode: 'vote', count: 1, scored: 1 }]]), JSON.stringify(await told(c.page)));
      await close(c);
    }
    for (const [consent, what] of [['granted', 'told discreet'], ['unknown', 'told discreet unknown']]) {
      const c = await open(what, { ...base, consent, display: 'discreet' });
      const { page } = c;
      await page.waitForTimeout(300);
      const unopened = await told(page);
      const launcher = page.locator('nose-matches').locator('.nl-btn[aria-expanded]');
      await launcher.click();
      if (consent === 'unknown') {
        await page.locator('nose-matches').locator('.nm-primary').waitFor();
        check('told: a discreet launcher opened before consent tells the page nothing', !unopened.length && !(await told(page)).length, JSON.stringify(await told(page)));
      } else {
        await cardsIn(page);
        await launcher.click();
        await launcher.click();
        await cardsIn(page);
        const got = await told(page);
        check('told: discreet and unopened, nothing; each opening fires nose:opened, nose:shown once',
          !unopened.length && same(got, [['nose:opened', { mode: 'rail' }], ['nose:shown', { mode: 'rail', count: 12, scored: expectRail(FEED, PURCHASES, [], 'flower').ranked.filter(e => !e.unscored).length }], ['nose:opened', { mode: 'rail' }]]), JSON.stringify(got));
      }
      await close(c);
    }
  }

  /* ================================================================= rail */
  {
    const c = await open('rail', { key: KEY, mode: 'rail', category: 'flower', routes: JSON.stringify(ROUTES), purchases: PURCHASES_JSON, consent: 'granted' });
    const { page } = c;
    await page.waitForFunction(() => document.querySelector('nose-matches').shadowRoot.querySelectorAll('.nm-card').length);
    const want = expectRail(FEED, PURCHASES, [], 'flower');
    const cards = await readCards(page);
    const bars = await drawBars(page, want.ranked.map(e => (e.unscored ? null : e.batch.terps)));
    check(`rail: ${cards.length} cards, js/b2b-rank's order - label, number and band each its own, through shownScore() and matchBand()`,
      same(cards.map(({ bar, ...k }) => k), want.ranked.map(e => expectCard(S.default, e))), differs(cards.map(({ bar, ...k }) => k), want.ranked.map(e => expectCard(S.default, e))));
    const words = await page.evaluate(() => document.querySelector('nose-matches').shadowRoot.textContent);
    check('rail: no card and no line calls a report old', !/older report|\bold\b/i.test(words));
    check('rail: at most twelve cards, the palate built from this category\'s purchases only - suggestions across forms stay off',
      cards.length === 12 && want.palate.basis.used.every(u => u.batch.category === 'flower') && want.palate.basis.used.length === 3);
    check('rail: every profile is js/aroma-bar\'s bar, as nose-app.com draws it: six levels of that batch\'s heights in the family colours, the six names, the same words aloud', same(cards.map(k => k.bar), bars),
      differs(cards.map(k => k.bar), bars));
    check('rail: each profile is role="img" with the profile in its aria-label', (await barsOk(page)).every(Boolean) && (await barsOk(page)).length === 12);
    const styled = await page.evaluate(() => {
      const r = document.querySelector('nose-matches').shadowRoot;
      const link = r.querySelector('link[rel="stylesheet"]');
      return [link && link.getAttribute('href'), getComputedStyle(r.querySelector('.nm-card')).borderTopLeftRadius,
              getComputedStyle(r.querySelector('.profile-track')).height, r.querySelector('.nm').hidden,
              [...r.querySelectorAll('.nm-bar')].every(b => [...b.querySelectorAll('.profile-level')].some(l => l.getBoundingClientRect().height > 5))];
    });
    check('rail: styled by its own stylesheet, linked in its shadow root from NOSE under the store\'s style-src; each bar drawn, 56px tall',
      same(styled, [`${NOSE}/css/${F.css}`, '12px', '56px', false, true]), JSON.stringify(styled));
    /* Since 2026-11-18: NOSE's two typefaces, under the widget's own names, and the two grounds. */
    const looks = await page.evaluate(async () => {
      const el = document.querySelector('nose-matches'), r = el.shadowRoot;
      const loaded = async fam => { for (let i = 0; i < 50 && !document.fonts.check(`16px "${fam}"`, 'a'); i++) await new Promise(f => setTimeout(f, 100)); return [...document.fonts].some(f => f.family.replace(/"/g, '') === fam && f.status === 'loaded'); };
      const out = [await loaded('NOSE Fraunces'), await loaded('NOSE Hanken Grotesk'),
        /* WebKit writes the family unquoted, Chromium and Firefox quoted (CI run 100, 2026-11-18) */
        getComputedStyle(r.querySelector('.nm-title') || r.querySelector('.nm')).fontFamily.replace(/^["']/, '').startsWith('NOSE '),
        getComputedStyle(r.querySelector('.nm')).backgroundColor];
      el.setAttribute('theme', 'dark');
      out.push(getComputedStyle(r.querySelector('.nm')).backgroundColor, getComputedStyle(r.querySelector('.nm')).color);
      el.removeAttribute('theme');
      return out;
    });
    check('rail: in NOSE\'s two typefaces, fetched under the widget\'s own names; cream by default, the forest field with cream text under theme="dark"',
      same(looks, [true, true, true, 'rgb(244, 241, 234)', 'rgb(14, 20, 16)', 'rgb(244, 241, 234)']), JSON.stringify(looks));
    /* The owner's word, 2026-11-18: the cards' profiles hold still, though this page does not ask for reduced motion. */
    const still = await page.evaluate(async () => {
      const r = document.querySelector('nose-matches').shadowRoot;
      const at = () => [...r.querySelectorAll('.profile-level')].map(l => l.getBoundingClientRect().height).join();
      const a = at(); await new Promise(f => setTimeout(f, 700));
      return [window.matchMedia('(prefers-reduced-motion: reduce)').matches, !r.querySelector('canvas'), a === at()];
    });
    check('rail: each card\'s bar holds still, with no reduced motion asked for, and the widget draws no canvas', same(still, [false, true, true]), JSON.stringify(still));
    check('rail: each card links to the store\'s product page, and nothing in it adds to a cart',
      cards.every(k => k.href && k.href.startsWith('https://shop.example/p/'))
        && (await page.evaluate(() => document.querySelector('nose-matches').shadowRoot.querySelectorAll('.nm-card button, form, input').length)) === 0);
    const summary = await page.evaluate(() => document.querySelector('nose-matches').shadowRoot.querySelector('.nm-basis summary').textContent);
    check(`rail: the basis says "${expectSummary(S.default, want.palate, 'flower')}"`, summary === expectSummary(S.default, want.palate, 'flower'), summary);
    const method = await page.evaluate(() => document.querySelector('nose-matches').shadowRoot.querySelector('.nm-method').textContent);
    check('rail: the method line is the strings file\'s', method === S.default.method);
    check('rail: under it, the attribution line from the strings file, "Flavor match by NOSE"',
      (await page.evaluate(() => (document.querySelector('nose-matches').shadowRoot.querySelector('.nm-attribution') || {}).textContent)) === S.default.attribution && S.default.attribution === 'Flavor match by NOSE' && S.florida.attribution === 'Aroma match by NOSE');

    /* keyboard: every card link, then the basis, then its buttons */
    const linkStops = (await stops(page));
    const tabbed = await tabThrough(page, linkStops.length);
    check(`rail: Tab reaches every link and the basis, in order (${linkStops.length} stops)`, same(tabbed, linkStops), differs(tabbed, linkStops));
    /* The widget keeps the basis open across a redraw once the browser has
       fired the basis's toggle event, around the next frame. The keys below
       come faster than any shopper's, and a remove sent before that event drew
       the basis closed, where no button can have the focus (seen 2026-10-16).
       So the test waits for the event, at most 2 s, before tabbing on; this
       listener runs after the widget's own. */
    await page.evaluate(() => {
      window.__basisToggled = false;
      document.querySelector('nose-matches').shadowRoot.querySelector('.nm-basis')
        .addEventListener('toggle', () => { window.__basisToggled = true; }, { once: true });
    });
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.querySelector('nose-matches').shadowRoot.querySelector('.nm-basis').open);
    await orTimeout(page.waitForFunction(() => window.__basisToggled, undefined, { timeout: 2000 }));
    const basis = await page.evaluate(() => {
      const r = document.querySelector('nose-matches').shadowRoot;
      return [...r.querySelectorAll('.nm-basis-item')].map(li => [li.querySelector('.nm-basis-name').textContent, li.querySelector('button') ? li.querySelector('button').getAttribute('aria-label') : null]);
    });
    const used = want.palate.basis.used.map(u => [`${u.batch.name} · ${u.batch.brand}`, fill(S.default.removeAria, { name: u.batch.name })]);
    const noPanel = ['House Blend', 'Sunset Haze'].map(n => [fill(S.default.notUsedPanel, { name: n }), null]);
    const others = PURCHASES.length - want.palate.basis.used.reduce((n, u) => n + u.days.length, 0) - 2;
    check('rail: Enter opens the basis - the batches used, each with its remove button; those without a panel; how many others',
      same(basis, [...used, ...noPanel, [fill(S.default.notUsedOthersMany, { n: others }), null]]), differs(basis, [...used, ...noPanel]));
    const buttonStops = (await stops(page)).filter(s => s.startsWith('button'));
    const tabbed2 = await tabThrough(page, buttonStops.length);
    check('rail: Tab then reaches each remove button', same(tabbed2, buttonStops), differs(tabbed2, buttonStops));
    const wanted = `button|${fill(S.default.removeAria, { name: 'Cold Creek Kush' })}`;
    for (let i = buttonStops.length - 1; i > buttonStops.indexOf(wanted) && i >= 0; i--) await page.keyboard.press(SHIFT_TAB());
    const target = await deepFocus(page);
    check('...and Shift+Tab back to the one for Cold Creek Kush', target === wanted, target);
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => window.__events.length);
    const removedEvent = await page.evaluate(() => window.__events);
    const kept = await page.evaluate(() => localStorage.getItem('nose-matches-removed'));
    check('rail: removing it fires nose:palate-removed { batchId, removed } and keeps it in this browser, on the store\'s origin',
      same(removedEvent, [['nose:palate-removed', { batchId: 'DB-1106', removed: ['DB-1106'] }]]) && kept === '["DB-1106"]', JSON.stringify([removedEvent, kept]));
    await page.waitForFunction(() => document.querySelector('nose-matches').shadowRoot.querySelector('.nm-basis-title'));
    const after = expectRail(FEED, PURCHASES, ['DB-1106'], 'flower');
    const cards2 = await readCards(page);
    check('...and the rail is js/b2b-rank\'s for the palate without it', same(cards2.map(({ bar, ...k }) => k), after.ranked.map(e => expectCard(S.default, e)))
      && !same(cards2.map(k => k.name), cards.map(k => k.name)), differs(cards2.map(k => k.name), after.ranked.map(e => e.batch.name)));
    const putBack = await page.evaluate(() => {
      const r = document.querySelector('nose-matches').shadowRoot;
      return [...r.querySelectorAll('.nm-basis-title')].map(t => t.textContent).concat(r.querySelector('.nm-basis summary').textContent);
    });
    check('...the basis lists it as taken out, with its put-back button, and counts two products',
      same(putBack, [S.default.removedTitle, S.default.notUsedTitle, expectSummary(S.default, after.palate, 'flower')]), JSON.stringify(putBack));
    const putBackStop = `button|${fill(S.default.putBackAria, { name: 'Cold Creek Kush' })}`;
    await focusLands(page, putBackStop);
    check('...drawn again, the basis is still open and its put-back button has the focus, so the keyboard keeps its place',
      (await page.evaluate(() => document.querySelector('nose-matches').shadowRoot.querySelector('.nm-basis').open)) && (await deepFocus(page)) === putBackStop,
      await deepFocus(page));
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => window.__events.length === 2);
    const restored = await page.evaluate(() => [window.__events[1], localStorage.getItem('nose-matches-removed')]);
    await page.waitForFunction(n => document.querySelector('nose-matches').shadowRoot.querySelector('.nm-basis summary').textContent === n,
      expectSummary(S.default, want.palate, 'flower'));
    await focusLands(page, wanted);
    check('rail: putting it back, by Enter, fires nose:palate-restored, empties the list, and the rail is as before - its remove button focused',
      same(restored, [['nose:palate-restored', { batchId: 'DB-1106', removed: [] }], '[]'])
        && same((await readCards(page)).map(k => k.name), cards.map(k => k.name)) && (await deepFocus(page)) === wanted,
      JSON.stringify([restored, await deepFocus(page)]));
    await wordsCheck(c, 'the rail and its basis show');
    check('rail: the feed was asked for once, though the rail was drawn again after each change', kinds(c).filter(k => k === 'feed').length === 1, JSON.stringify(kinds(c)));
    check('rail: the purchases were read only with consent granted', (await page.evaluate(() => window.__purchaseReads)) > 0);
    await close(c);
  }

  /* ===================================== rail: no panel, the guardrail, Florida */
  {
    const c = await open('rail, pre-rolls', { key: KEY, mode: 'rail', category: 'pre-roll', routes: JSON.stringify(ROUTES), purchases: PURCHASES_JSON, consent: 'granted' });
    const { page } = c;
    await page.waitForFunction(() => document.querySelector('nose-matches').shadowRoot.querySelectorAll('.nm-card').length);
    const want = expectRail(FEED, PURCHASES, [], 'pre-roll');
    const cards = await readCards(page);
    check('rail, pre-rolls: scored batches first, then those with no usable read - two unread, then one refused - in the store\'s order',
      same(cards.map(({ bar, ...k }) => k), want.ranked.map(e => expectCard(S.default, e)))
        && same(cards.map(k => k.name), ['Indica Blend Pre-Roll', 'Squirrell Thai Stick Pre-Roll', 'Sunset Haze Pre-Roll', 'Unread Pre-Roll', 'Refused Pre-Roll']),
      differs(cards.map(({ bar, ...k }) => k), want.ranked.map(e => expectCard(S.default, e))));
    check('...each of those three says "No terpene panel available for this batch", with no number, no label and no bar',
      cards.slice(2).every(k => k.nopanel === S.default.noPanel && k.match === null && k.sr === null && k.bar === null));
    check('...a link that is not https is no link, nothing is invented: a missing THC figure is said, a missing CBD figure shows nothing',
      cards[4].href === null && cards[3].brand === null && same(cards[3].facts, [S.default.thcMissing])
        && same(cards[4].facts, ['THC 17.5%', 'CBD 0.4%']));
    check('...and a pre-roll palate of one, the refused one not used', want.palate.basis.used.length === 1
      && (await page.evaluate(() => document.querySelector('nose-matches').shadowRoot.querySelector('.nm-basis summary').textContent)) === expectSummary(S.default, want.palate, 'pre-roll'));
    await wordsCheck(c, 'the pre-roll rail shows');
    await close(c);
  }
  {
    const c = await open('rail, guardrail', { key: KEY_GUARD, mode: 'rail', category: 'flower', routes: JSON.stringify(ROUTES), purchases: PURCHASES_JSON, consent: 'granted' });
    await c.page.waitForFunction(() => document.querySelector('nose-matches').shadowRoot.querySelectorAll('.nm-card').length);
    const want = expectRail(FEED_GUARD, PURCHASES, [], 'flower');
    const { mine } = split(FEED, PURCHASES, 'flower');
    const palate = R.palateFrom(FEED, mine, []);
    const guarded = R.rank(FEED_GUARD, palate, { category: 'flower', routes: ROUTES }).map(e => e.batch.name);
    const unguarded = R.rank(FEED, palate, { category: 'flower', routes: ROUTES }).map(e => e.batch.name);
    const inOrder = guarded.every((n, i) => i === 0 || unguarded.indexOf(n) > unguarded.indexOf(guarded[i - 1]));
    const cards = await readCards(c.page);
    check(`rail, guardrail: the store's guardrail, read from its feed, leaves out what js/b2b-rank leaves out (${unguarded.length - guarded.length} of ${unguarded.length}) and reorders nothing`,
      same(cards.map(k => k.name), want.ranked.map(e => e.batch.name)) && guarded.length < unguarded.length && inOrder,
      differs(cards.map(k => k.name), want.ranked.map(e => e.batch.name)));
    await close(c);
  }
  {
    const c = await open('rail, Florida', { key: KEY, mode: 'rail', category: 'flower', routes: JSON.stringify(ROUTES), purchases: PURCHASES_JSON,
      consent: 'granted', strings: 'florida' });
    const { page } = c;
    await page.waitForFunction(() => document.querySelector('nose-matches').shadowRoot.querySelectorAll('.nm-card').length);
    const want = expectRail(FEED, PURCHASES, [], 'flower');
    const seen = await page.evaluate(() => {
      const r = document.querySelector('nose-matches').shadowRoot;
      return [r.querySelector('.nm-title').textContent, r.querySelector('.nm-basis summary').textContent, r.querySelector('.nm-method').textContent];
    });
    check('rail, Florida: the Florida variant\'s title, basis and method line', same(seen, [S.florida.railTitle, expectSummary(S.florida, want.palate, 'flower'), S.florida.method]), JSON.stringify(seen));
    check('...the same cards, in Florida\'s words', same((await readCards(page)).map(({ bar, ...k }) => k), want.ranked.map(e => expectCard(S.florida, e))));
    const text = await shownWords(page);
    check('...and none of the default variant\'s flavor or purchase words', !/\b(flavou?r|bought|purchase)/i.test(text), text.slice(0, 200));
    await wordsCheck(c, 'the Florida rail shows');
    await close(c);
  }

  /* ============================================================ sold out */
  {
    const c = await open('sold out', { key: KEY, mode: 'sold-out', routes: JSON.stringify(ROUTES), purchases: PURCHASES_JSON, consent: 'granted' });
    const { page } = c;
    await page.waitForFunction(() => document.querySelector('nose-matches').shadowRoot.querySelectorAll('.nm-card').length);
    const found = R.soldOut(FEED, PURCHASES, { removed: [], routes: ROUTES });
    const cards = await readCards(page);
    const head = await page.evaluate(() => { const r = document.querySelector('nose-matches').shadowRoot; return [r.querySelector('.nm-title').textContent, r.querySelector('.nm-lead').textContent]; });
    check('sold out: the panel names the usual, sold out, and leads into what is closest to its last batch',
      found && found.productId === 'D-106' && same(head, [fill(S.default.soldOutTitle, { name: 'Cold Creek Kush' }), S.default.soldOutLead]), JSON.stringify(head));
    check('sold out: the cards are js/b2b-rank\'s soldOut() ranking, in its order, with its numbers',
      same(cards.map(({ bar, ...k }) => k), placed(found.ranked).slice(0, 12).map(e => expectCard(S.default, e))),
      differs(cards.map(({ bar, ...k }) => k), placed(found.ranked).slice(0, 12).map(e => expectCard(S.default, e))));
    check('sold out: every bar is renderBar()\'s, role="img" and labelled',
      same(cards.map(k => k.bar), await drawBars(page, found.ranked.slice(0, 12).map(e => (e.unscored ? null : e.batch.terps))))
        && (await barsOk(page)).every(Boolean));
    const linkStops = await stops(page);
    check(`sold out: Tab reaches every card's link (${linkStops.length})`, same(await tabThrough(page, linkStops.length), linkStops));
    await wordsCheck(c, 'the sold-out panel shows');
    await close(c);
  }
  {
    const usualInStock = [['DB-1103', 10], ['DB-1103', 40], ['DB-1106', 70]].map(([batchId, back]) => ({ batchId, day: day(back) }));
    const c = await open('sold out, usual in stock', { key: KEY, mode: 'sold-out', routes: JSON.stringify(ROUTES), purchases: JSON.stringify(usualInStock), consent: 'granted' });
    await c.page.waitForTimeout(400);
    check('sold out: nothing at all while the product bought most has a batch in stock',
      R.soldOut(FEED, usualInStock, { removed: [], routes: ROUTES }) === null
        && (await c.page.evaluate(() => document.querySelector('nose-matches').shadowRoot.textContent.trim())) === '');
    await close(c);
  }

  /* ================================================================ vote */
  {
    const c = await open('vote', { key: KEY, mode: 'vote', product: 'D-103', purchases: PURCHASES_JSON, consent: 'granted' });
    const { page } = c;
    await page.waitForFunction(() => document.querySelector('nose-matches').shadowRoot.querySelector('.nm-vote'));
    const { mine } = split(FEED, PURCHASES, 'flower');
    const v = R.voteScore(FEED, mine, 'D-103', { removed: [] });
    const shown = await page.evaluate(() => { const r = document.querySelector('nose-matches').shadowRoot; return [r.querySelector('.nm-question').textContent, r.querySelector('.nm-lead') ? r.querySelector('.nm-lead').textContent : null, [...r.querySelectorAll('button')].map(b => b.textContent)]; });
    check('vote: "Was the flavor close?" and up and down - and no label or score before the shopper answers',
      same(shown, [S.default.voteQuestion, null, [S.default.voteUp, S.default.voteDown]])
        && !(await page.evaluate(() => document.querySelector('nose-matches').shadowRoot.textContent)).includes(String(v.label)), JSON.stringify(shown));
    await wordsCheck(c, 'the vote shows');
    const tabbed = await tabThrough(page, 2);
    check('vote: Tab reaches up, then down', same(tabbed, [`button|${S.default.voteUp}`, `button|${S.default.voteDown}`]), JSON.stringify(tabbed));
    await page.keyboard.press(SHIFT_TAB());
    await page.keyboard.press(' ');
    await page.waitForFunction(() => document.querySelector('nose-matches').shadowRoot.querySelector('.nm-thanks').textContent);
    await page.waitForTimeout(300);
    const votes = since(c).filter(r => kind(r) === 'vote');
    const body = votes.length === 1 ? JSON.parse(votes[0].body) : null;
    const BANDS = [1, 0.8, 0.6, 0].map(s => M.matchBand(s)[1]);
    check('vote: Space on up sends one vote by fetch: text/plain, the store\'s Origin, no cookie, no referrer, no preflight',
      votes.length === 1 && /^text\/plain;charset=utf-8$/i.test(votes[0].headers['content-type']) && votes[0].headers.origin === STORE
        && !votes[0].headers.cookie && !votes[0].headers.referer && !since(c).some(r => r.method === 'OPTIONS'),
      JSON.stringify(votes.map(r => r.headers)));
    check('vote: exactly b2b-vote\'s six fields - key, candidate, score, band, palateSize, vote - and js/b2b-rank\'s values in them',
      body && same(Object.keys(body).sort(), ['band', 'candidate', 'key', 'palateSize', 'score', 'vote'])
        && same(body, { key: KEY, candidate: 'D-103', score: v.payload.score, band: v.payload.band, palateSize: v.payload.palateSize, vote: 'up' })
        && BANDS.includes(body.band) && body.score === M.shownScore(v.score),
      JSON.stringify(body));
    const after = await page.evaluate(() => { const r = document.querySelector('nose-matches').shadowRoot; return [[...r.querySelectorAll('button')].map(b => [b.disabled, b.getAttribute('aria-pressed')]), r.querySelector('.nm-thanks').textContent, r.querySelector('.nm-thanks').getAttribute('role')]; });
    const told = await page.evaluate(() => { const r = document.querySelector('nose-matches').shadowRoot; const l = r.querySelector('.nm-vote .nm-lead'); return l ? l.textContent : null; });
    check('vote: once answered, the match it was about is shown - the label and the score', told === fill(S.default.voteMatched, { label: v.label, shown: v.shown }), JSON.stringify(told));
    check('vote: both buttons off, up pressed, the thanks said as a status', same(after, [[[true, 'true'], [true, 'false']], S.default.voteThanks, 'status']), JSON.stringify(after));
    await page.reload();
    await page.waitForFunction(() => document.querySelector('nose-matches').shadowRoot.querySelector('.nm-thanks'));
    await page.waitForTimeout(300);
    check('vote: once per product in this browser - reloaded, it thanks, shows the match and offers no buttons, and sends nothing',
      (await page.evaluate(() => document.querySelector('nose-matches').shadowRoot.querySelectorAll('button').length)) === 0
        && (await page.evaluate(() => { const l = document.querySelector('nose-matches').shadowRoot.querySelector('.nm-vote .nm-lead'); return l ? l.textContent : null; })) === fill(S.default.voteMatched, { label: v.label, shown: v.shown })
        && since(c).filter(r => kind(r) === 'vote').length === 1);
    await close(c);
  }
  {
    const c = await open('vote, down, Florida', { key: KEY, mode: 'vote', product: 'D-103', purchases: PURCHASES_JSON, consent: 'granted', strings: 'florida' });
    const { page } = c;
    await page.waitForFunction(() => document.querySelector('nose-matches').shadowRoot.querySelector('.nm-vote'));
    check('vote, Florida: "Was the aroma close?"', (await page.evaluate(() => document.querySelector('nose-matches').shadowRoot.querySelector('.nm-question').textContent)) === S.florida.voteQuestion);
    await page.locator('nose-matches').locator('button[data-vote="down"]').click();
    await page.waitForTimeout(300);
    const votes = since(c).filter(r => kind(r) === 'vote');
    check('vote, Florida: a click on down sends vote "down", the same six fields', votes.length === 1 && JSON.parse(votes[0].body).vote === 'down'
      && same(Object.keys(JSON.parse(votes[0].body)).sort(), ['band', 'candidate', 'key', 'palateSize', 'score', 'vote']));
    const thanks = await page.evaluate(() => document.querySelector('nose-matches').shadowRoot.querySelector('.nm-thanks').textContent);
    check('vote, Florida: thanked in Florida\'s words', thanks === S.florida.voteThanks, thanks);
    await wordsCheck(c, 'the Florida vote shows');
    await close(c);
  }
  {
    const c = await open('vote, nothing to score', { key: KEY, mode: 'vote', product: 'D-119', purchases: PURCHASES_JSON, consent: 'granted' });
    await c.page.waitForTimeout(400);
    check('vote: nothing at all for a product whose batch has no terpene panel available',
      (await c.page.evaluate(() => document.querySelector('nose-matches').shadowRoot.textContent.trim())) === '' && !kinds(c).includes('vote'));
    await close(c);
  }

  /* ===================================================== a pinned release */
  check('the integration guide gives three CSP lines - script-src and style-src under /b2b/releases/, connect-src the feed, the vote and the fonts alone',
    same(GUIDE_CSP_LINES, [['script-src', ['https://nose-app.com/b2b/releases/']], ['style-src', ['https://nose-app.com/b2b/releases/']],
      ['connect-src', [`https://nose-app.com${FEED_PATH}`, `https://nose-app.com${VOTE_PATH}`, 'https://nose-app.com/css/fonts/']]]), JSON.stringify(GUIDE_CSP_LINES));
  {
    const c = await open('release, rail', { key: KEY, mode: 'rail', category: 'flower', routes: JSON.stringify(ROUTES), purchases: PURCHASES_JSON, consent: 'granted' },
      { page: { release: 1, policy: 'unsafe-url' } });
    const { page } = c;
    await page.waitForFunction(() => document.querySelector('nose-matches').shadowRoot.querySelectorAll('.nm-card').length);
    const want = expectRail(FEED, PURCHASES, [], 'flower');
    const cards = await readCards(page);
    check('release, rail: one tag, its integrity and crossorigin, under the guide\'s CSP - the same cards as the five files give, js/b2b-rank\'s',
      same(cards.map(({ bar, ...k }) => k), want.ranked.map(e => expectCard(S.default, e))), differs(cards.map(({ bar, ...k }) => k), want.ranked.map(e => expectCard(S.default, e))));
    check('release, rail: every profile the bar renderBar() draws - the release\'s own copy of js/aroma-bar',
      same(cards.map(k => k.bar), await drawBars(page, want.ranked.map(e => (e.unscored ? null : e.batch.terps)))));
    const styled = await page.evaluate(() => {
      const r = document.querySelector('nose-matches').shadowRoot;
      const link = r.querySelector('link[rel="stylesheet"]');
      return [link.getAttribute('href'), link.integrity, link.crossOrigin, link.referrerPolicy,
              getComputedStyle(r.querySelector('.nm-card')).borderTopLeftRadius, getComputedStyle(r.querySelector('.profile-track')).height];
    });
    check('release, rail: its stylesheet is the release\'s own, checked by the sha384 the release names, with no referrer - and applied',
      same(styled, [`${NOSE}${releases.releasePath(1, releases.CSS)}`, RELEASE.sri.css, 'anonymous', 'no-referrer', '12px', '56px']), JSON.stringify(styled));
    const toNose = since(c).filter(r => r.origin === 'nose');
    check('release, rail: NOSE is asked for the release\'s two files, the feed and the two fonts alone - nothing else from /js/ or /css/',
      same(toNose.map(r => new URL(r.url, 'http://x').pathname).sort(),
        [FEED_PATH, releases.releasePath(1, releases.CSS), releases.releasePath(1, releases.JS), ...FONT_PATHS].sort()), JSON.stringify(toNose.map(r => r.url)));
    check('release, rail: none of them carries a cookie or any referrer, though the page\'s policy is unsafe-url; each carries the store\'s Origin',
      toNose.every(r => !r.headers.cookie && !r.headers.referer && r.headers.origin === STORE), JSON.stringify(toNose.map(r => [r.url, r.headers.origin, r.headers.referer, r.headers.cookie])));
    await close(c);
  }
  {
    const c = await open('release, vote', { key: KEY, mode: 'vote', product: 'D-103', purchases: PURCHASES_JSON, consent: 'granted' },
      { page: { release: 1, policy: 'unsafe-url' } });
    const { page } = c;
    await page.waitForFunction(() => document.querySelector('nose-matches').shadowRoot.querySelector('.nm-vote'));
    await page.locator('nose-matches').locator('button[data-vote="up"]').click();
    await page.waitForTimeout(300);
    const votes = since(c).filter(r => kind(r) === 'vote');
    const { mine } = split(FEED, PURCHASES, 'flower');
    const v = R.voteScore(FEED, mine, 'D-103', { removed: [] });
    check('release, vote: one vote by fetch - text/plain, the store\'s Origin, no cookie, no referrer though the page\'s policy is unsafe-url, no preflight',
      votes.length === 1 && /^text\/plain;charset=utf-8$/i.test(votes[0].headers['content-type']) && votes[0].headers.origin === STORE
        && !votes[0].headers.cookie && !votes[0].headers.referer && !since(c).some(r => r.method === 'OPTIONS'),
      JSON.stringify(votes.map(r => r.headers)));
    check('release, vote: b2b-vote\'s six fields and js/b2b-rank\'s values in them',
      votes.length === 1 && same(JSON.parse(votes[0].body), { key: KEY, candidate: 'D-103', score: v.payload.score, band: v.payload.band, palateSize: v.payload.palateSize, vote: 'up' }),
      votes.length ? votes[0].body : 'no vote');
    await close(c);
  }
  {
    const c = await open('release, stylesheet altered', { key: KEY, mode: 'rail', category: 'flower', routes: JSON.stringify(ROUTES), purchases: PURCHASES_JSON, consent: 'granted' },
      { page: { release: 2 } });
    const { page } = c;
    await page.waitForFunction(() => document.querySelector('nose-matches').shadowRoot.querySelectorAll('.nm-card').length);
    await page.waitForTimeout(200);
    const shown = await page.evaluate(() => {
      const r = document.querySelector('nose-matches').shadowRoot;
      return [r.querySelector('.nm').hidden, getComputedStyle(r.querySelector('.nm-card')).borderTopLeftRadius, r.querySelectorAll('.nm-card').length];
    });
    check('release, stylesheet altered: the browser refuses the stylesheet by the hash the release names - the cards show, unstyled',
      shown[0] === false && shown[1] !== '12px' && shown[2] === 12 && c.errors.some(e => /integrity/i.test(e) && e.includes(releases.releasePath(2, releases.CSS))),
      JSON.stringify({ shown, errors: c.errors }));
    await close(c, { allowErrors: /integrity/i });
  }
  for (const [name, pg, needle] of [
    ['release, script altered', { release: 3 }, /integrity/i],
    ['release, no crossorigin', { release: 1, crossorigin: false }, /CORS enabled|integrity/i]]) {
    const c = await open(name, { key: KEY, mode: 'rail', category: 'flower', routes: JSON.stringify(ROUTES), purchases: PURCHASES_JSON, consent: 'granted' }, { page: pg });
    await c.page.waitForTimeout(400);
    const defined = await c.page.evaluate(() => !!window.customElements.get('nose-matches'));
    check(`${name}: the browser runs none of it - no element defined, nothing shown, no feed asked for`,
      !defined && !(await c.page.evaluate(() => !!document.querySelector('nose-matches').shadowRoot)) && !kinds(c).includes('feed')
        && c.errors.some(e => needle.test(e)),
      JSON.stringify({ defined, kinds: kinds(c), errors: c.errors }));
    await close(c, { allowErrors: needle });
  }

  /* ============================================== the CSP is in force */
  {
    const c = await open('the CSP', { key: KEY, mode: 'rail', category: 'flower', routes: JSON.stringify(ROUTES), purchases: PURCHASES_JSON, consent: 'granted' });
    const { page } = c;
    await page.waitForFunction(() => document.querySelector('nose-matches').shadowRoot.querySelectorAll('.nm-card').length);
    const before = await page.evaluate(() => window.__violations.length);
    await page.evaluate(() => { const b = document.getElementById('probe'); b.hidden = false; });
    await page.click('#probe');
    await page.waitForTimeout(400);
    const after = await page.evaluate(() => window.__violations.slice());
    check('the CSP: the store page\'s CSP is in force - its own inline style, eval and a request to another origin are each refused - while the widget, drawn, caused none',
      before === 0 && ['style-src-elem', 'script-src', 'connect-src'].every(d => after.includes(d)), JSON.stringify({ before, after }));
    /* The probe's own refusals are not the widget's: cleared before the case closes. */
    c.errors.length = 0;
    c.elsewhere.length = 0;
    await page.evaluate(() => { window.__violations.length = 0; });
    await close(c);
  }

  /* ========================================================= the demo page */
  {
    const c = await open('demo page', {}, { origin: 'nose', path: '/b2b/demo/' });
    const { page } = c;
    const meta = await page.evaluate(() => [document.querySelector('meta[name="robots"]')?.content, document.querySelector('nose-matches').getAttribute('feed'),
      document.querySelector('link[rel="canonical"]'), [...document.querySelectorAll('script[src]')].map(s => s.getAttribute('src'))]);
    check('demo page: noindex, its feed the test store\'s file on NOSE\'s own origin, no canonical, its scripts from the site',
      meta[0] === 'noindex, nofollow' && meta[1] === '/b2b/demo/test-store.json' && meta[2] === null && meta[3].every(s => s.startsWith('/js/')), JSON.stringify(meta));
    await page.locator('nose-matches').locator('button.nm-primary').click();
    await page.waitForFunction(() => document.querySelector('nose-matches').shadowRoot.querySelectorAll('.nm-card').length);
    const purchases = await page.evaluate(() => JSON.parse(document.querySelector('nose-matches').getAttribute('purchases')));
    const want = expectRail(DEMO, purchases, [], 'flower');
    check('demo page: its consent button brings the rail, js/b2b-rank\'s for the made-up purchases typed in',
      same((await readCards(page)).map(k => k.name), want.ranked.map(e => e.batch.name)) && purchases.length === 11);
    for (const [mode, sel] of [['sold-out', '.nm-soldout'], ['vote', '.nm-vote'], ['rail', '.nm-rail']]) {
      await page.selectOption('#demoMode', mode);
      await page.waitForFunction(s => document.querySelector('nose-matches').shadowRoot.querySelector(s), sel);
    }
    check('demo page: it shows each mode - rail, sold-out panel and vote - from its own controls', true);
    const text = await page.evaluate(() => document.body.innerText);
    check('demo page: no effect wording on it, nor in its script or page source',
      !effectWords(text).length && !effectWords(prose(DEMO_SRC.js)).length && !effectWords(DEMO_SRC.html).length,
      JSON.stringify([effectWords(text), effectWords(prose(DEMO_SRC.js)), effectWords(DEMO_SRC.html)]));
    const reqs = since(c).filter(r => r.origin === 'nose');
    check('demo page: everything it asks for is on NOSE\'s own origin, and nothing goes elsewhere', !c.elsewhere.length && reqs.every(r => r.method === 'GET'),
      JSON.stringify(reqs.filter(r => r.method !== 'GET').map(r => r.url)));
    /* WebKit draws a <select> with inline styles of its own and reports each
       as a style-src-attr violation, with a console line, on the demo page's
       three menus (seen on Linux and Windows, 2026-11-14). Those - a SELECT,
       style-src-attr - are left out in WebKit alone; anything else counts. */
    const raw = await page.evaluate(() => window.__violationTargets.slice());
    const ownSelect = v => ENGINE === 'webkit' && v[0] === 'style-src-attr' && v[1] === 'SELECT';
    const violations = raw.filter(v => !ownSelect(v)).map(v => v[0]);
    let skip = raw.filter(ownSelect).length;
    const errors = c.errors.filter(e => !(skip > 0 && /^Refused to apply a stylesheet because/.test(e) && skip--));
    check('demo page: no CSP violation under the site\'s own CSP, no page error', !violations.length && !errors.length,
      JSON.stringify({ violations, errors }));
    check('demo page: without ?view=pitch it is as before - the controls shown, no pitch line',
      [await page.isVisible('#demoForm'), await page.isVisible('#demoPitchNote'), await page.isVisible('#demoShowControls')], [true, false, false]);
    await c.context.close();
  }

  /* ================================================= the demo's pitch view */
  /* /b2b/demo/?view=pitch (since 2026-11-15, PARSER-HANDOFF s14, "A front
     door for dispensaries"): it opens on the widget, its consent prompt
     ready, the example purchases loaded, one line saying it is made up; the
     controls wait behind a button. */
  {
    const c = await open('demo pitch', {}, { origin: 'nose', path: '/b2b/demo/?view=pitch' });
    const { page } = c;
    await page.waitForFunction(() => document.querySelector('nose-matches').shadowRoot.querySelector('button.nm-primary'));
    check('pitch view: the widget first, its consent button ready; the controls and the batch list hidden; the made-up line shown',
      [await page.isVisible('#demoForm'), await page.isVisible('.demo-menu'), await page.isVisible('#demoPitchNote'),
       await page.locator('nose-matches').locator('button.nm-primary').isVisible()], [false, false, true, true]);
    await page.locator('nose-matches').locator('button.nm-primary').click();
    await page.waitForFunction(() => document.querySelector('nose-matches').shadowRoot.querySelectorAll('.nm-card').length);
    check('pitch view: one tap on consent brings the rail for the example purchases',
      (await readCards(page)).length > 0 && JSON.parse(await page.locator('nose-matches').getAttribute('purchases')).length === 11);
    await page.click('#demoShowControls');
    check('pitch view: the button reveals the developer controls and the batch list, and says it can hide them',
      [await page.isVisible('#demoForm'), await page.isVisible('.demo-menu'), await page.getAttribute('#demoShowControls', 'aria-expanded'),
       ((await page.textContent('#demoShowControls')) || '').trim()], [true, true, 'true', 'Hide the developer controls']);
    await c.context.close();
  }
} catch (e) {
  /* A case that stops part way - an element that never comes, a page that
     went elsewhere - is a failure, said plainly; the checks below still run. */
  check('the browser cases ran to the end', false, e && e.message ? e.message.split('\n')[0] : String(e));
} finally {
  await browser.close();
}
ran.push(engine);
}
ENGINE = null;
noseServer.close();
storeServer.close();
check(`the browser cases ran in ${ran.join(', ')}`, !process.env.NOSE_ENGINES ? ran.join() === ALL_ENGINES.join() : true);

{
  const leaks = received.filter(r => NEEDLES.some(n => `${r.method} ${r.url} ${JSON.stringify(r.headers)} ${r.body}`.includes(n)));
  check(`across every case, none of the ${received.length} requests either origin received carries a purchased batch ID, a purchase day or the purchases attribute`,
    received.length > 0 && !leaks.length, leaks.map(r => `${r.method} ${r.url}`).join(' | '));
}

/* ================================================ the demo page, in the tree */

/* The tree as git has it (scripts/lib/tracked.js): never dist/, the build's
   copy for Netlify, nor anything else .gitignore keeps out. */
const tree = require(path.join(ROOT, 'scripts/lib/tracked.js')).trackedFiles(ROOT);
const under = (f, dirs) => f.split('/').slice(0, -1).some(d => dirs.includes(d));
const pages = tree.filter(f => f.endsWith('.html') && !under(f, ['vendor', 'test'])).map(f => path.join(ROOT, f));
/* Since 2026-11-15 /dispensaries/ links the demo's pitch view, and nothing
   else links it; it stays out of the sitemap and robots.txt, and noindex. */
const demoLinkers = pages.filter(p => !p.endsWith(path.join('b2b', 'demo', 'index.html')) && /\/b2b\//.test(fs.readFileSync(p, 'utf8')))
  .map(p => path.relative(ROOT, p).split(path.sep).join('/'));
check('the demo page is linked from /dispensaries/ alone, by its pitch view, and from neither the sitemap nor robots.txt; it stays noindex',
  JSON.stringify(demoLinkers) === '["dispensaries/index.html"]'
    && [...fs.readFileSync(path.join(ROOT, 'dispensaries/index.html'), 'utf8').matchAll(/href="([^"]*\/b2b\/[^"]*)"/g)].every(m => m[1] === '/b2b/demo/?view=pitch')
    && !/b2b/.test(fs.readFileSync(path.join(ROOT, 'sitemap.xml'), 'utf8')) && !/b2b/.test(fs.readFileSync(path.join(ROOT, 'robots.txt'), 'utf8'))
    && /<meta name="robots" content="noindex, nofollow">/.test(fs.readFileSync(path.join(ROOT, 'b2b/demo/index.html'), 'utf8')),
  JSON.stringify(demoLinkers));
check('the demo page holds no inline script or style, so build.sh\'s checks pass it',
  !/style="|<style/.test(DEMO_SRC.html) && !(DEMO_SRC.html.match(/<script[^>]*>[^<]/g) || []).length);

/* ============================================================ one bar */

/* A definition, as code: at the start of a line, not quoted in a test. */
const BAR_DEFS = /^\s*(?:function\s+(?:renderBar|familyShares)\s*\(|const\s+(?:FAMILIES|FAMILY_ORDER)\s*=)/m;
const holders = tree.filter(f => /\.(c|m)?js$/.test(f) && !under(f, ['vendor']) && BAR_DEFS.test(fs.readFileSync(path.join(ROOT, f), 'utf8')));
check('one copy of the bar: only js/aroma-bar defines FAMILIES, FAMILY_ORDER, familyShares and renderBar (the stale draft in wip/ was deleted on 2026-11-14)',
  same(holders.sort(), [`js/${F.bar}`]), JSON.stringify(holders));
{
  const lines = SRC.bar.split('\n');
  const from = lines.indexOf('    const FAMILIES = {');
  const order = lines.indexOf('    const FAMILY_ORDER = Object.keys(FAMILIES);');
  const shares = lines.findIndex(l => l.startsWith('    function familyShares(values){'));
  const moved = [...lines.slice(from, order + 1), lines[shares]].join('\n');
  check('...the families and familyShares() moved there verbatim on 2026-10-08, five inks changed to css/tokens\' on 2026-10-15 (renderBar(), moved with them, is an equalizer since 2026-12-28)',
    from >= 0 && crypto.createHash('sha256').update(moved).digest('hex') === '292e3e491627b6d4454d6883509ab0dc78b810acda945d982100a64ed3c0c5ae');
}
check('...js/nose reads all four from window.NoseBar, and the widget draws with NoseBar.renderBar alone',
  /const \{ FAMILIES, FAMILY_ORDER, familyShares, renderBar \} = window\.NoseBar;/.test(SRC.nose)
    && /BAR\.renderBar\(box, terps\);/.test(SRC.widget) && !/createDesk|canvas/.test(SRC.widget)
    && /const BAR = window\.NoseBar/.test(SRC.widget));
for (const p of ['app.html', 'index.html']) {
  const s = fs.readFileSync(path.join(ROOT, p), 'utf8');
  const at = f => s.indexOf(`/js/${f}"`);
  check(`${p} loads js/match-math, then js/aroma-bar, then js/nose, from the same build`, at(F.math) >= 0 && at(F.math) < at(F.bar) && at(F.bar) < at(F.nose));
}

/* ========================================================= the widget file */

/* Two exact pieces of the widget are let by, and nothing like them: the one
   rounding (a colour channel in the contrast guard, never a score), and the
   keyboard-ring selector, which the word list would read as a word. */
const CHANNEL_ROUNDING = 'Math.min(255, Math.round(n))';
const RING_SELECTOR = "const KB = ':focus-visible';";
const widgetEffect = effectWords(prose(SRC.widget.replace(RING_SELECTOR, '')));
check('the widget holds no maths, no rounding, no band and no label of its own',
  !/\bfunction\s+(cosine|normalize|matchBand|shownScore|averageProfiles)\s*\(|Math\.(round|floor|ceil)|\*\s*100\b|'(Strong|Good|Moderate|Low)'/.test(SRC.widget.replace(CHANNEL_ROUNDING, ''))
    && !S.SHOWN_FROM_OTHER_FILES.matchLabels.some(l => SRC.widget.includes(l)));
check('...asks for nothing but the feed, the vote, the shared aroma mix and its two fonts: four fetch() - no sendBeacon(), no other way out',
  (SRC.widget.match(/\bfetch\(/g) || []).length === 4 && !/\bsendBeacon\b/.test(SRC.widget)
    && !/XMLHttpRequest|WebSocket|EventSource|new Image|import\(|\beval\(|new Function|innerHTML|document\.cookie|\.style\.|setAttribute\('style'/.test(SRC.widget),
  JSON.stringify([(SRC.widget.match(/\bfetch\(/g) || []).length, (SRC.widget.match(/\bsendBeacon\b/g) || []).length]));
check('...each in cors mode, with no cookie and no referrer; the vote kept alive',
  /fetch\(url, \{ method: 'GET', mode: 'cors', credentials: 'omit', referrerPolicy: 'no-referrer', signal: ctl\.signal \}\)/.test(SRC.widget)
    && /fetch\(ORIGIN \+ VOTE_PATH, \{ method: 'POST', mode: 'cors', credentials: 'omit', referrerPolicy: 'no-referrer', keepalive: true, body \}\)/.test(SRC.widget));
check('...the fonts each checked by the sha384 of the file in css/fonts, in cors mode, with no cookie and no referrer',
  /fetch\(new URL\(file, ORIGIN\)\.href, \{ integrity, referrerPolicy: 'no-referrer', credentials: 'omit', mode: 'cors' \}\)/.test(SRC.widget)
    && FONT_PATHS.every(f => SRC.widget.includes(`'${f}', 'sha384-${crypto.createHash('sha384').update(fs.readFileSync(path.join(ROOT, f))).digest('base64')}'`)));
check('..._headers lets a store\'s page read the fonts (Access-Control-Allow-Origin on /css/fonts/*)',
  /^\/css\/fonts\/\*\n {2}Access-Control-Allow-Origin: \*$/m.test(fs.readFileSync(path.join(ROOT, '_headers'), 'utf8')));
check('...its stylesheet asked for with no referrer, and by its hash only when a release names one - null as built, so the site\'s own stylesheet needs no CORS',
  /link\.referrerPolicy = 'no-referrer';/.test(SRC.widget) && /^ {2}const STYLESHEET_INTEGRITY = null;$/m.test(SRC.widget)
    && /if \(STYLESHEET_INTEGRITY\) \{ link\.integrity = STYLESHEET_INTEGRITY; link\.crossOrigin = 'anonymous'; \}/.test(SRC.widget)
    && SRC.widget.indexOf('link.referrerPolicy') < SRC.widget.indexOf('link.href ='));
check('...and reads the purchases only after consent is granted',
  SRC.widget.indexOf("getAttribute('purchases')") > SRC.widget.indexOf("if (consent !== 'granted')") && SRC.widget.indexOf("if (consent !== 'granted')") > 0);
check('no effect wording in the widget\'s comments and text, nor anywhere in the strings or the bar; the stylesheet shows no words',
  !widgetEffect.length && ![SRC.strings, SRC.bar].some(s => effectWords(s).length) && !/content:\s*"[^"]*[A-Za-z]/.test(SRC.css),
  JSON.stringify([widgetEffect, effectWords(SRC.strings), effectWords(SRC.bar)]));
check('the stylesheet colours the four bands by matchBand()\'s own names, and no others',
  same([...SRC.css.matchAll(/data-band="(\w+)"/g)].map(m => m[1]), [1, 0.8, 0.6, 0, 1, 0.8, 0.6, 0].map(s => M.matchBand(s)[1])));

/* ============================================================== build.sh */

{
  const build = fs.readFileSync(path.join(ROOT, 'build.sh'), 'utf8');
  check('build.sh syntax-checks the shared bar, the strings, the widget and the demo script, and fingerprints them and both stylesheets',
    /^ +node --check "\$old"/m.test(build)
      && ['js  aroma-bar js', 'js  b2b-strings js', 'css b2b-widget css', 'js  b2b-widget js', 'js  b2b-demo js', 'css b2b-demo css']
        .every(f => new RegExp(`^fingerprint ${f.replace(/ /g, ' +')}$`, 'm').test(build)));
  const at = s => build.indexOf(s);
  check('...the widget\'s stylesheet first, its name written into the widget, then the widget - so the widget\'s hash covers it',
    at('fingerprint css b2b-widget css') < at("sed -i -E \"s#'/css/b2b-widget") && at("sed -i -E \"s#'/css/b2b-widget") < at('fingerprint js  b2b-widget js'));
  check(`...and the built widget names the built stylesheet, /css/${F.css}`, SRC.widget.includes(`'/css/${F.css}'`) && (SRC.widget.match(/\/css\/b2b-widget[^']*\.css/g) || []).length === 1);
  check('the family-image check reads js/aroma-bar, where FAMILIES lives, and fails unless it finds the six',
    /grep -ohE '\/images\/families\/\[a-z\]\+\\\.jpg' js\/aroma-bar\.\*\.js/.test(build) && /-eq 6 \]/.test(build));

  const ORDER = path.join(ROOT, 'scripts/load-order.sh');
  const rule = fs.existsSync(ORDER) ? fs.readFileSync(ORDER, 'utf8') : null;
  check('build.sh runs scripts/load-order.sh, the load-order rule for the shared files, on every page',
    /^bash scripts\/load-order\.sh "\$\{HTML\[@\]\}"$/m.test(build) && rule !== null && rule.includes('b2b-widget:b2b-strings'));
  const run = html => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'b2b-widget-rule-'));
    fs.writeFileSync(path.join(dir, 'page.html'), html);
    const r = spawnSync('bash', ['-c', 'bash "$0" ./page.html && echo \'load order ok\'', ORDER.split(path.sep).join('/')], { cwd: dir, encoding: 'utf8' });
    fs.rmSync(dir, { recursive: true, force: true });
    return [r.status, `${r.stdout}${r.stderr}`.trim()];
  };
  const tag = n => `<script defer src="/js/${n}.0a1b2c3d.js"></script>`;
  const page = (...names) => names.map(tag).join('\n') + '\n';
  const fail = (later, earlier) => [1, `FAIL: ./page.html loads js/${later} without js/${earlier} before it`];
  const OK = [0, 'load order ok'];
  const cases = [
    [page('match-math', 'aroma-bar', 'b2b-rank', 'b2b-strings', 'b2b-widget'), OK],
    [page('match-math', 'aroma-bar', 'aroma-picks', 'nose'), OK],
    [page('match-math', 'aroma-bar', 'nose'), fail('nose', 'aroma-picks')],
    [page('match-math', 'aroma-picks', 'aroma-bar'), fail('aroma-picks', 'aroma-bar')],
    [page('match-math', 'aroma-bar', 'aroma-picks', 'b2b-counter'), fail('b2b-counter', 'b2b-rank')],
    [page('match-math', 'b2b-rank', 'b2b-strings', 'b2b-widget'), fail('b2b-widget', 'aroma-bar')],
    [page('match-math', 'aroma-bar', 'b2b-strings', 'b2b-widget'), fail('b2b-widget', 'b2b-rank')],
    [page('match-math', 'aroma-bar', 'b2b-rank', 'b2b-widget'), fail('b2b-widget', 'b2b-strings')],
    [page('match-math', 'aroma-bar', 'b2b-rank', 'b2b-widget', 'b2b-strings'), fail('b2b-widget', 'b2b-strings')],
    [page('match-math', 'nose', 'aroma-bar'), fail('nose', 'aroma-bar')],
    [page('aroma-bar', 'match-math'), fail('aroma-bar', 'match-math')],
    [`${tag('match-math')}${tag('aroma-bar')}\n`, fail('aroma-bar', 'match-math')],
    ['<p>no scripts</p>\n', OK]];
  const got = rule === null ? null : cases.map(([html]) => run(html));
  check(`...its own lines, run on ${cases.length} throwaway pages: each file after the ones it reads passes; one before, missing or on its line fails the build`,
    same(got, cases.map(([, w]) => w)), differs(got, cases.map(([, w]) => w)));
  const loaders = pages.filter(p => /\/js\/b2b-widget(\.[0-9a-f]{8})?\.js/.test(fs.readFileSync(p, 'utf8')));
  check(`...and every page in the tree that loads js/b2b-widget loads the four it reads first, from the same build (${loaders.length}: the demo)`,
    loaders.length === 1 && loaders.every(p => {
      const s = fs.readFileSync(p, 'utf8');
      const i = f => s.indexOf(`/js/${f}"`);
      return [F.math, F.bar, F.rank, F.strings].every(f => i(f) >= 0 && i(f) < i(F.widget));
    }));
}

finished = true;
if (failures) {
  console.error(`\nb2b-widget-test: ${failures} failure${failures === 1 ? '' : 's'}`);
  process.exit(1);
}
console.log('\nb2b-widget clean');
