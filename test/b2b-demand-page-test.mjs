#!/usr/bin/env node
/* NOSE - a store's aroma demand page, and the widget's question that feeds it,
 * in a real browser.
 *
 *   node test/b2b-demand-page-test.mjs             expect: b2b-demand-page clean
 *   node test/b2b-demand-page-test.mjs --shots DIR also writes pictures there
 *
 * After the build. The built files, served with _headers' own headers on one
 * port under two names: 127.0.0.1 is NOSE, localhost is a store. Both demand
 * endpoints are stood in for (test/b2b-demand-test.js holds the real ones).
 * EVERY FIGURE HERE IS MADE UP. */

import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { builtFiles } = require('../scripts/lib/built.js');
const { effectWords } = require('./b2b-strings-test.js');
const S = require(path.join(ROOT, 'js', builtFiles(path.join(ROOT, 'js'), 'b2b-strings', 'js')[0]));
const playwright = require('playwright');
const at = process.argv.indexOf('--shots');
const SHOTS = at > 0 ? path.resolve(process.argv[at + 1]) : null;

let finished = false, failures = 0, ENGINE = '';
process.on('exit', code => { if (!finished && code === 0) { process.stderr.write('b2b-demand-page: stopped before the last check - NOT clean\n'); process.exitCode = 1; } });
function check(name, got, want = true) {
  if (JSON.stringify(got) === JSON.stringify(want)) { console.log(`ok    ${ENGINE}: ${name}`); return; }
  failures++;
  console.log(`FAIL  ${ENGINE}: ${name}\n      got  ${JSON.stringify(got).slice(0, 700)}\n      want ${JSON.stringify(want).slice(0, 700)}`);
}

/* ------------------------------------------------------------- made-up data */

const week = i => new Date(Date.UTC(2026, 9, 26 + 7 * i)).toISOString().slice(0, 10);
const mix = (...v) => Object.fromEntries(['citrus', 'earthy', 'spice', 'pine', 'floral', 'herbal'].map((f, i) => [f, v[i]]));
const shown = (i, shoppers, ...v) => ({ week: week(i), enough: true, shoppers, mix: mix(...v) });
const hidden = i => ({ week: week(i), enough: false });
const MENU = { inStock: 5, panels: [{ limonene: 0.4, myrcene: 0.9 }, { caryophyllene: 0.8, myrcene: 0.5 }, { myrcene: 0.7, pinene: 0.3 }, { linalool: 0.3, caryophyllene: 0.6 }] };
const FULL = {
  store: 'Made-up Test Store', minimum: 10, nextWeekOn: '2026-12-28',
  weeks: [hidden(0), hidden(1), shown(2, 14, 15, 33, 29, 9, 9, 5), hidden(3), shown(4, 22, 17.4, 30.1, 30, 8.5, 9, 5), shown(5, 31, 19, 28, 31, 7, 10, 5),
          shown(6, 38, 21.5, 27, 30, 7, 9.5, 5), shown(7, 42, 24, 26, 30.5, 6, 9.5, 4)],
  products: [{ product_id: 'P1', name: 'Made-up Jar One', brand: 'Test Brand', matched: 29, close: 18, related: 11 }, { product_id: 'P2', name: 'Made-up Jar Two', brand: null, matched: 12 }],
  menu: MENU,
  month: { month: '2026-11', nextOn: '2027-01-04', weeks: [shown(1, 38), shown(2, 42), hidden(3), shown(4, 52), shown(5, 47)].map(({ mix: _, ...w }) => w), enough: true, counts: 179, busiest: 52,
    mix: mix(24.3, 26.1, 29.8, 6.2, 9.4, 4.2),
    top: [{ product_id: 'P1', name: 'Made-up Jar One', brand: 'Test Brand', inStock: true, matched: 121, exact: true }, { product_id: 'P5', name: 'Made-up Jar Five', brand: 'Test Brand', inStock: false, matched: 96, exact: true },
      { product_id: 'P2', name: 'Made-up Jar Two', brand: null, inStock: true, matched: 58, exact: false }],
    few: { judged: 4, found: 2, products: [{ product_id: 'P3', name: 'Made-up Jar Three', brand: null, atMost: 36, exact: false }, { product_id: 'P4', name: 'Made-up Jar Four', brand: 'Test Brand', atMost: 44, exact: true }] } },
  votes: Array.from({ length: 8 }, (_, i) => ({ week: week(i), votes: i === 7 ? 17 : null }))
};
const EMPTY = { ...FULL, weeks: Array.from({ length: 8 }, (_, i) => hidden(i)), products: [], votes: FULL.votes.map(v => ({ ...v, votes: null })),
  month: { month: '2026-11', nextOn: '2027-01-04', weeks: [1, 2, 3, 4, 5].map(hidden), enough: false } };
const SMALL = { ...FULL, weeks: [...EMPTY.weeks.slice(0, 7), shown(7, 12, 60, 10, 10, 10, 5, 5)], products: [],
  month: { ...EMPTY.month, weeks: [{ week: week(1), enough: true, shoppers: 12 }, ...[2, 3, 4, 5].map(hidden)], enough: true, counts: 12, busiest: 12, mix: mix(60, 10, 10, 10, 5, 5), top: [], few: null } };
const keyOf = c => `nvk_${c.repeat(64)}`;
const REPLIES = { [keyOf('a')]: FULL, [keyOf('b')]: EMPTY, [keyOf('c')]: SMALL };

const PUBLIC = `npk_${'d'.repeat(64)}`;
const DEMO = JSON.parse(fs.readFileSync(path.join(ROOT, 'b2b/demo/test-store.json'), 'utf8'));
const day = back => new Date(Date.now() - back * 86400000).toISOString().slice(0, 10);
const flower = DEMO.batches.filter(b => b.category === 'flower' && b.usable === true).slice(0, 4);
const purchases = n => JSON.stringify(flower.slice(0, n).map((b, i) => ({ batchId: b.batch_id, day: day(10 + i) })));

/* --------------------------------------------------------------- the server */

const HEADERS = {};
{ let all = false;
  for (const line of fs.readFileSync(path.join(ROOT, '_headers'), 'utf8').split('\n')) {
    if (/^\S/.test(line)) { all = line.trim() === '/*'; continue; }
    const m = /^\s+([^:\s][^:]*):\s*(.*)$/.exec(line);
    if (all && m && !/^strict-transport/i.test(m[1])) HEADERS[m[1].trim()] = m[2].trim();
  } }
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
let received = [];
let shop = {};
/* Quiet: the page has loaded and asked this server for nothing for 700 ms. Not
   Playwright's networkidle, which in Firefox sometimes never came (2026-12-23). */
let lastAsk = 0;
const settled = async () => { do await new Promise(r => setTimeout(r, 100)); while (Date.now() - lastAsk < 700); };
const server = http.createServer((req, res) => {
  lastAsk = Date.now();
  const chunks = [];
  req.on('data', c => chunks.push(c));
  req.on('end', () => {
    const u = new URL(req.url, 'http://x');
    const origin = req.headers.origin || '*';
    const cors = { 'Access-Control-Allow-Origin': origin, Vary: 'Origin' };
    const fn = /^\/\.netlify\/functions\/(.+)$/.exec(u.pathname);
    if (fn) received.push({ fn: fn[1], method: req.method, url: req.url, headers: req.headers, body: Buffer.concat(chunks).toString() });
    if (fn && fn[1] === 'b2b-demand-view') {
      const d = REPLIES[(req.headers.authorization || '').slice(7)];
      res.writeHead(d ? 200 : 401, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(d || { error: 'unauthorized' })); return;
    }
    if (fn && fn[1] === 'b2b-feed') { res.writeHead(200, { ...cors, 'Content-Type': 'application/json' }); res.end(JSON.stringify(DEMO)); return; }
    if (fn && fn[1] === 'b2b-demand') { res.writeHead(204, cors); res.end(); return; }
    if (u.pathname === '/shop') {
      const tags = ['match-math', 'aroma-bar', 'b2b-rank', 'b2b-strings', 'b2b-widget'].map(s => `<script src="${NOSE}/js/${builtFiles(path.join(ROOT, 'js'), s, 'js')[0]}" defer></script>`).join('');
      const attrs = Object.entries(shop).map(([k, v]) => ` ${k}="${v.replace(/"/g, '&quot;')}"`).join('');
      res.writeHead(200, { 'Content-Type': TYPES['.html'] });
      res.end(`<!doctype html><html lang="en"><title>A test store</title><nose-matches key="${PUBLIC}" mode="rail" category="flower" routes='["smoking"]'${attrs}></nose-matches>${tags}</html>`); return;
    }
    let p = decodeURIComponent(u.pathname); if (p.endsWith('/')) p += 'index.html';
    const file = path.normalize(path.join(ROOT, p));
    if (!/^\/(b2b|js|css|favicon)/.test(p) || !file.startsWith(ROOT + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { ...HEADERS, ...cors, 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
    res.end(fs.readFileSync(file));
  });
});
await new Promise(r => server.listen(0, '0.0.0.0', r));
const NOSE = `http://127.0.0.1:${server.address().port}`, STORE = `http://localhost:${server.address().port}`;

async function run(engine) {
  ENGINE = engine;
  const browser = await playwright[engine].launch();
  const open = async (url, viewport = { width: 1280, height: 900 }) => {
    const context = await browser.newContext({ viewport });
    await context.addInitScript(() => { window.__violations = []; document.addEventListener('securitypolicyviolation', e => window.__violations.push(e.violatedDirective)); try { localStorage.setItem('nose-age-ok', '1'); } catch (e) {} });
    const page = await context.newPage();
    page.setDefaultTimeout(engine === 'chromium' ? 15000 : 45000);   // a cold Firefox can be slow to its first page
    page.errors = []; page.on('pageerror', e => page.errors.push(e.message));
    await page.goto(url); await settled();
    return page;
  };
  const enter = async (page, key) => { await page.fill('#demandKey', key); await page.click('#demandOpen'); };
  const text = page => page.innerText('main');

  /* ------------------------------------------------------------ the page */

  const page = await open(`${NOSE}/b2b/demand/`);
  check('noindex, no figures before a key', [await page.getAttribute('meta[name=robots]', 'content'), await page.isVisible('#demandFigures')], ['noindex, nofollow', false]);
  await enter(page, keyOf('f'));
  await page.waitForSelector('#demandMessage:not([hidden])');
  check('a key that opens nothing says so', /did not open a page/.test(await page.innerText('#demandMessage')));
  received = [];
  await enter(page, keyOf('a'));
  await page.waitForSelector('#demandFigures:not([hidden])');
  const ask = received[0];
  check('the key goes in the Authorization header alone: not in an address, a cookie, the field or storage',
    [ask.headers.authorization, ask.url, ask.headers.cookie, page.url().includes('nvk_'), await page.inputValue('#demandKey'), await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }]).includes('nvk_'))],
    [`Bearer ${keyOf('a')}`, '/.netlify/functions/b2b-demand-view', undefined, false, '', false]);
  const t = await text(page);
  check('ranked by share, a sample size and "Unverified" in every section',
    [(await page.locator('#demandMix .demand-ranked li').allInnerTexts()).map(x => x.replace(/\s+/g, ' ')), await page.locator('#demandWeekly .demand-section').evaluateAll(all => all.map(s => /\d+ shoppers/.test(s.textContent) && /votes/.test(s.textContent) && /unverified/i.test(s.textContent)))],
    [['Spice 30.5%', 'Earthy 26.0%', 'Citrus 24.0%', 'Floral 9.5%', 'Pine 6.0%', 'Herbal 4.0%'], [true, true, true, true]]);
  check('eight weeks, three of them "Not enough data yet" and with no bar', [await page.locator('.demand-weeks li').count(), await page.locator('.demand-weeks .demand-soft').count(), await page.locator('.demand-weeks .profile-bar').count()], [8, 3, 5]);
  check('every bar says its shares aloud, families in the fixed order', await page.locator('.profile-bar').evaluateAll(all => all.length === 11 && all.every(b => {
    const l = (b.getAttribute('aria-label') || '').toLowerCase(); const i = ['citrus', 'earthy', 'spice', 'pine', 'floral', 'herbal'].map(f => l.indexOf(f)).filter(x => x >= 0); return b.getAttribute('role') === 'img' && i.length > 2 && i.every((x, k) => !k || x > i[k - 1]); })));
  check('the gap: citrus and pine flagged, by the rule stated under it', [/Demand is clearly above your menu for Citrus, Pine\./.test(t), await page.locator('#demandWeekly td', { hasText: 'clearly above your menu' }).count(), /at least 5 points and 1\.25 times/.test(t)], [true, 2, true]);
  check('the products, split only where both counts are given', (await page.locator('#demandProducts tbody tr').allInnerTexts()).map(x => x.replace(/\s+/g, ' ')), ['Made-up Jar One, Test Brand 29 of 42 18 11', 'Made-up Jar Two 12 of 42 – –']);
  const words = [t];
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${engine}-desktop.png`), fullPage: true });
  const both = async () => [await page.isVisible('#demandWeekly'), await page.isVisible('#demandMonthly'), await page.getAttribute('#demandShowWeekly', 'aria-pressed'), await page.getAttribute('#demandShowMonthly', 'aria-pressed')];
  const atWeeks = await both(), asked = received.length;
  await page.click('#demandShowMonthly');
  check('the weeks first; the button shows the month in their place, and asks for nothing more', [atWeeks, await both(), received.length - asked], [[true, false, 'true', 'false'], [false, true, 'false', 'true'], 0]);
  const m = await text(page);
  const cells = async id => (await page.locator(`${id} tbody tr`).allInnerTexts()).map(x => x.replace(/\s+/g, ' '));
  check('the month: its name, its weeks with their shoppers, and the thin one left out', [await page.innerText('#monthTitle'), await cells('#monthWeeks')],
    ['November 2026', ['Nov 2, 2026 38', 'Nov 9, 2026 42', 'Nov 16, 2026 Fewer than 10, left out', 'Nov 23, 2026 52', 'Nov 30, 2026 47']]);
  check('...a sample size and "Unverified" over every figure', await page.locator('#demandMonthly .demand-section').evaluateAll(all => all.slice(1).map(s => /179 weekly counts from 4 of 5 weeks; 52 shoppers in the busiest week\. Unverified\./.test(s.textContent))), [true, true, true, true]);
  check('...families to restock, widest gap first, and the rule is given as untested', [/Consider restocking: Citrus, Pine\./.test(m), /it has not been tested against sales/.test(await page.innerText('#monthRestock'))], [true, true]);
  check('...the most matched, sold out or not, and the few', [await cells('#monthTop'), await cells('#monthFew')],
    [['Made-up Jar One, Test Brand 121 of 179 Yes', 'Made-up Jar Five, Test Brand 96 of 179 No', 'Made-up Jar Two at least 58 of 179 Yes'], ['Made-up Jar Three at most 36 of 179', 'Made-up Jar Four, Test Brand 44 of 179']]);
  words.push(m);
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${engine}-month-desktop.png`), fullPage: true });
  await page.click('#demandClose');
  check('closing the page takes the figures out of it', [await page.isVisible('#demandFigures'), /Made-up/.test(await page.textContent('main'))], [false, false]);
  await enter(page, keyOf('b'));
  await page.waitForSelector('#demandFigures:not([hidden])');
  const e = await text(page);
  check('with no week of ten: four times "Not enough data yet", the menu\'s own bar and no other; the weeks again, not the month', [(e.match(/Not enough data yet/g) || []).length, await page.locator('.demand-bar').count(), /\d+ shoppers,/.test(e)], [4, 1, false]);
  words.push(e);
  await page.click('#demandShowMonthly');
  const em = await text(page);
  check('...and the month says so four times, with no share and no bar', [(em.match(/Not enough data for this month/g) || []).length, /%/.test(em), await page.locator('#demandMonthly .demand-bar').count()], [4, false, 0]);
  words.push(em);
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${engine}-empty.png`), fullPage: true });
  await page.click('#demandClose'); await enter(page, keyOf('c'));
  await page.waitForSelector('#demandFigures:not([hidden])');
  const s = await text(page);
  check('twelve shoppers: figures, but no gap flagged however wide', [/Too few shoppers to flag a gap: that takes 30\./.test(s), await page.locator('td', { hasText: 'clearly above your menu' }).count()], [true, 0]);
  words.push(s);
  await page.click('#demandShowMonthly');
  const sm = await text(page);
  check('...nor a family to restock, a top product or one that matched few', [/Too few shoppers to suggest a family: that takes 30 in one week\./.test(sm), /Consider restocking/.test(sm), /No product matched 10 shoppers in one week/.test(sm), /Too few shoppers to say which products matched few/.test(sm)], [true, false, true, true]);
  words.push(sm);
  check('no page error, no CSP violation', [page.errors, await page.evaluate(() => window.__violations)], [[], []]);
  await page.context().close();
  const phone = await open(`${NOSE}/b2b/demand/`, { width: 390, height: 844 });
  await enter(phone, keyOf('a')); await phone.waitForSelector('#demandFigures:not([hidden])');
  for (const view of ['Weekly', 'Monthly']) {
  await phone.click(`#demandShow${view}`);
  check(`on a phone, ${view}: nothing runs off the side; text is 13px or more, controls 44px`, await phone.evaluate(() => [document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll('#demandGap .data-table-wrap, #demandProducts .data-table-wrap, #demandMonthly .data-table-wrap')].every(n => n.scrollWidth <= n.clientWidth),
    [...document.querySelectorAll('main *')].filter(n => n.offsetParent && n.childNodes.length && [...n.childNodes].some(c => c.nodeType === 3 && c.data.trim()) && parseFloat(getComputedStyle(n).fontSize) < 13).length,
    [...document.querySelectorAll('main button, main input')].filter(n => n.offsetParent && n.offsetHeight < 44).length]), [true, 0, 0]);
  if (SHOTS) await phone.screenshot({ path: path.join(SHOTS, `${engine}-phone-${view}.png`), fullPage: true });
  }
  await phone.context().close();

  /* -------------------------------------------------- the widget's question */

  const sent = () => received.filter(r => r.fn === 'b2b-demand');
  const visit = async (attrs, page) => { shop = { group: 'test', ...attrs }; received = []; if (!page) return open(`${STORE}/shop`); await page.reload(); await settled(); return page; };
  const asks = page => page.locator('.nm-demand').count();
  const on = { consent: 'granted', purchases: purchases(4), demand: 'on' };
  for (const [what, attrs] of [['without demand="on"', { ...on, demand: 'off' }], ['before consent', { ...on, consent: 'unknown' }], ['with consent denied', { ...on, consent: 'denied' }],
    ['in the control group', { ...on, group: 'control' }], ['with two batches in the palate', { ...on, purchases: purchases(2) }]]) {
    const w = await visit(attrs);
    check(`${what}: no question, nothing sent`, [await asks(w), sent().length], [0, 0]);
    await w.context().close();
  }
  const w = await visit(on);
  check('with it: the question and its sentence, two buttons, and nothing sent until one is pressed',
    [await w.locator('.nm-demand p').allInnerTexts(), await w.locator('.nm-demand button').allInnerTexts(), sent().length], [[S.default.demandQuestion, S.default.demandNote], [S.default.demandYes, S.default.demandNo], 0]);
  if (SHOTS) await w.locator('nose-matches').screenshot({ path: path.join(SHOTS, `${engine}-widget.png`) });
  await w.locator('.nm-demand button').first().click();
  await w.waitForTimeout(300);
  const got = sent().map(r => ({ ...r, data: JSON.parse(r.body) }));
  check('yes: one POST, four fields, six shares that make 1000, only products in stock', [got.length, got[0].method, Object.keys(got[0].data), Object.values(got[0].data.mix).reduce((a, b) => a + b, 0),
    [...got[0].data.close, ...got[0].data.related].filter(id => !DEMO.batches.some(b => b.in_stock && b.product_id === id))], [1, 'POST', ['key', 'mix', 'close', 'related'], 1000, []]);
  const wire = JSON.stringify([got[0].url, got[0].headers, got[0].body]);
  check('...no purchased batch, no day, no cookie, no page address, no preflight',
    [flower.filter(b => wire.includes(b.batch_id)).length, wire.includes(day(10)), got[0].headers.cookie, got[0].headers.referer, received.filter(r => r.method === 'OPTIONS').length], [0, false, undefined, undefined, 0]);
  check('...then says it is on, with a way to stop', [await w.innerText('.nm-demand p'), await w.innerText('.nm-demand button')], [S.default.demandOn, S.default.demandStop]);
  await visit(on, w);
  check('the next visit in the same week sends nothing', [await asks(w), sent().length], [1, 0]);
  await w.evaluate(() => localStorage.setItem('nose-matches-demand', '["yes","2026-01-05"]'));
  await visit(on, w);
  check('...a later week sends once more', sent().length, 1);
  await w.evaluate(() => localStorage.setItem('nose-matches-demand', '["yes","2026-01-05"]'));
  await visit({ ...on, demand: 'off' }, w);
  check('...unless the store has turned it off', sent().length, 0);
  await visit({ ...on, purchases: purchases(2) }, w);
  check('...or under three batches are left; "Stop sharing" is still there', [sent().length, await w.innerText('.nm-demand button')], [0, S.default.demandStop]);
  await w.locator('.nm-demand button').click();
  check('stopped: said once, and kept', [await w.innerText('.nm-demand'), await w.evaluate(() => JSON.parse(localStorage.getItem('nose-matches-demand'))[0])], [S.default.demandOff, 'no']);
  await visit(on, w);
  check('...then never asked again, nothing sent', [await asks(w), sent().length], [0, 0]);
  check('no page error', w.errors, []);
  await w.context().close();
  const nat = await visit({ ...on, look: 'native' });
  check('the native look, compact as it is, asks too', [await nat.locator('.nm-demand button').allInnerTexts(), sent().length], [[S.default.demandYes, S.default.demandNo], 0]);
  if (SHOTS) await nat.screenshot({ path: path.join(SHOTS, `${engine}-native.png`) });
  await nat.context().close();
  const quiet = await visit({ ...on, look: 'native', display: 'discreet' });
  check('discreet: before it is opened no question and no request at all', [await asks(quiet), received.length], [0, 0]);
  await quiet.locator('nose-matches button').first().click();
  await quiet.waitForSelector('.nm-demand');
  check('...opened: the question, and still nothing sent', [await asks(quiet), sent().length], [1, 0]);
  await quiet.locator('.nm-demand button').first().click(); await quiet.waitForTimeout(300);
  check('...and a yes sends once', sent().length, 1);
  await quiet.context().close();
  const fl = await visit({ ...on, strings: 'florida' });
  check('Florida\'s words: dispensary and order, never store or purchase', [await fl.locator('.nm-demand p').allInnerTexts(), /store|purchase/.test(await fl.innerText('.nm-demand'))], [[S.florida.demandQuestion, S.florida.demandNote], false]);
  await fl.context().close();
  check('no word about effects on any of these screens', words.flatMap(effectWords), []);
  await browser.close();
}

/* WebKit: not on Windows, as test/b2b-widget-test.mjs says. */
const ENGINES = (process.env.NOSE_ENGINES || (process.platform === 'win32' ? 'chromium,firefox' : 'chromium,webkit,firefox')).split(',');
for (const e of ENGINES) await run(e);
server.close();
finished = true;
if (failures) { console.log(`b2b-demand-page: ${failures} FAILED`); process.exit(1); }
console.log('b2b-demand-page clean');
