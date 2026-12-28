#!/usr/bin/env node
/* NOSE - a store's daily inventory page in a real browser, the real function
 * and database code behind it, and the store's widget before and after.
 *
 *   node test/b2b-inventory-page-test.mjs             expect: b2b-inventory-page clean
 *   node test/b2b-inventory-page-test.mjs --shots DIR also writes pictures there
 *
 * After the build. The built files with _headers' own headers; b2b-inventory
 * and b2b-feed are the real handlers over PGlite, run AS nose_b2b. 127.0.0.1
 * is NOSE and localhost the store, whose registered https name is put in place
 * of its local one for the feed. EVERY PRODUCT AND STORE HERE IS MADE UP. */

import fs from 'node:fs';
import http from 'node:http';
import Module, { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

for (const k of ['NOSE_DB_URL', 'NOSE_DB_ADMIN_URL', 'NOSE_B2B_DB_URL', 'B2B_ENABLED']) delete process.env[k];
const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LIB = path.join(ROOT, 'netlify/functions/lib');
const { builtFiles } = require('../scripts/lib/built.js');
const { effectWords } = require('./b2b-strings-test.js');
const { loadFunctions, makeBlobs } = require('./lib/functions-harness.js');
const playwright = require('playwright');
const at = process.argv.indexOf('--shots');
const SHOTS = at > 0 ? path.resolve(process.argv[at + 1]) : null;

let finished = false, failures = 0, ENGINE = '';
process.on('exit', code => { if (!finished && code === 0) { process.stderr.write('b2b-inventory-page: stopped before the last check - NOT clean\n'); process.exitCode = 1; } });
function check(name, got, want = true) {
  if (JSON.stringify(got) === JSON.stringify(want)) { console.log(`ok    ${ENGINE}: ${name}`); return; }
  failures++;
  console.log(`FAIL  ${ENGINE}: ${name}\n      got  ${JSON.stringify(got).slice(0, 700)}\n      want ${JSON.stringify(want).slice(0, 700)}`);
}

/* -------------------------------------------------- the database, one store */

let pglite = null, chain = Promise.resolve();
/* one statement at a time: the role is set on the one shared session */
const inTurn = fn => { const run = chain.then(fn); chain = run.catch(() => {}); return run; };
class FakeClient {
  on() {}
  async connect() {}
  query(sql, params) {
    return inTurn(async () => { await pglite.exec('set role nose_b2b'); try { return await pglite.query(sql, params); } finally { await pglite.exec('reset role'); } });
  }
  async end() {}
}
const FAKE_PG = path.join(ROOT, 'test', '.b2b-inventory-page-test-pg.js');
{ const m = new Module(FAKE_PG); m.filename = FAKE_PG; m.loaded = true; m.exports = { Client: FakeClient }; require.cache[FAKE_PG] = m;
  const resolve = Module._resolveFilename;
  Module._resolveFilename = function (request, ...rest) { return request === 'pg' ? FAKE_PG : resolve.call(this, request, ...rest); }; }
const b2b = require(path.join(LIB, 'b2b-store.js'));
const admin = require(path.join(ROOT, 'scripts/b2b-store.js'));
const [inventoryFn, feedFn] = await loadFunctions(makeBlobs(), ['netlify/functions/b2b-inventory.js', 'netlify/functions/b2b-feed.js']);
const { PGlite } = await import('@electric-sql/pglite');
pglite = new PGlite();
const MIGRATIONS = path.join(ROOT, 'supabase/migrations');
for (const f of fs.readdirSync(MIGRATIONS).filter(f => f.endsWith('.sql')).sort()) await pglite.exec(fs.readFileSync(path.join(MIGRATIONS, f), 'utf8'));
const db = { query: (s, p) => inTurn(() => pglite.query(s, p)) };
const lines = [];
await admin.runCommand(admin.parseArgs(['create', 'made-up-store', '--name', 'Made-up Store', '--origin', 'https://shop.example']), { db, log: l => lines.push(String(l)) });
const [SECRET, PUBLIC] = ['nsk_', 'npk_'].map(p => lines.join('\n').match(/n[sp]k_[0-9a-f]{64}/g).find(k => k.startsWith(p)));
const storeId = (await db.query('select id::text as id from b2b.stores')).rows[0].id;
const DEMO = JSON.parse(fs.readFileSync(path.join(ROOT, 'b2b/demo/test-store.json'), 'utf8')).batches;
const link = id => `https://reports.example/${id}.pdf`;
await b2b.upsertBatches(storeId, DEMO.map(b => ({ ...Object.fromEntries(b2b.BATCH_FIELDS.map(f => [f, b[f] ?? null])), coa_url: link(b.batch_id) })), { client: db });
for (const b of DEMO.filter(b => b.usable === true)) {
  await b2b.upsertRead(storeId, b.batch_id, { usable: true, lab: b.lab, productClass: b.category === 'pre-roll' ? 'flower' : b.category, terps: b.terps, totalTerpenes: b.total_terpenes, harvestOn: b.harvest_on, testedOn: b.tested_on, reportOn: b.report_on }, { client: db, readUrl: link(b.batch_id) });
}
const inStock = async () => (await db.query('select batch_id from b2b.batches where in_stock order by 1')).rows.map(r => r.batch_id);
const reset = () => db.query('update b2b.batches b set in_stock = r.s from jsonb_to_recordset($1::jsonb) as r (id text, s boolean) where b.batch_id = r.id', [JSON.stringify(DEMO.map(b => ({ id: b.batch_id, s: b.in_stock })))]);
process.env.NOSE_B2B_DB_URL = (() => { const u = new URL('postgresql://db.inventory.example'); u.username = 'nose_b2b.test'; u.password = 'not-a-real-password'; return u.toString(); })();
process.env.B2B_ENABLED = '1';
require(path.join(LIB, 'version.js')).pin({ parserVersion: 'abc1234', extractorVersion: 'abc123456789', deployContext: 'production' });

/* --------------------------------------------------------------- the server */

const HEADERS = {};
{ let all = false;
  for (const line of fs.readFileSync(path.join(ROOT, '_headers'), 'utf8').split('\n')) {
    if (/^\S/.test(line)) { all = line.trim() === '/*'; continue; }
    const m = /^\s+([^:\s][^:]*):\s*(.*)$/.exec(line);
    if (all && m && !/^strict-transport/i.test(m[1])) HEADERS[m[1].trim()] = m[2].trim();
  } }
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.csv': 'text/csv' };
const bought = JSON.stringify(['DB-1101', 'DB-1104', 'DB-1106'].map((batchId, i) => ({ batchId, day: new Date(Date.now() - (10 + i) * 86400000).toISOString().slice(0, 10) })));
let received = [];
const server = http.createServer((req, res) => {
  const chunks = [];
  req.on('data', c => chunks.push(c));
  req.on('end', async () => {
    const u = new URL(req.url, 'http://x');
    const fn = /^\/\.netlify\/functions\/(b2b-inventory|b2b-feed)$/.exec(u.pathname);
    if (fn) {
      const feed = fn[1] === 'b2b-feed';
      const body = Buffer.concat(chunks);
      if (!feed) received.push({ url: req.url, headers: req.headers, body });
      const headers = feed ? { origin: 'https://shop.example' } : { authorization: req.headers.authorization || '' };
      const r = await (feed ? feedFn : inventoryFn)(new Request(`https://nose-app.com${req.url}`, { method: req.method, headers, ...(req.method === 'POST' ? { body } : {}) }));
      res.writeHead(r.status, { ...Object.fromEntries(r.headers), ...(feed ? { 'access-control-allow-origin': req.headers.origin || '*' } : {}) });
      res.end(Buffer.from(await r.arrayBuffer()));
      return;
    }
    if (u.pathname === '/shop') {
      const tags = ['match-math', 'aroma-bar', 'b2b-rank', 'b2b-strings', 'b2b-widget'].map(s => `<script src="${NOSE}/js/${builtFiles(path.join(ROOT, 'js'), s, 'js')[0]}" defer></script>`).join('');
      res.writeHead(200, { 'Content-Type': TYPES['.html'], 'Cache-Control': 'no-store' });
      res.end(`<!doctype html><html lang="en"><meta name="viewport" content="width=device-width,initial-scale=1"><title>A made-up store</title><nose-matches key="${PUBLIC}" mode="rail" category="flower" routes='["smoking"]' group="test" consent="granted" purchases='${bought}'></nose-matches>${tags}</html>`); return;
    }
    let p = decodeURIComponent(u.pathname); if (p.endsWith('/')) p += 'index.html';
    const file = path.normalize(path.join(ROOT, p));
    if (!/^\/(b2b|js|css|favicon)/.test(p) || !file.startsWith(ROOT + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { ...HEADERS, 'Access-Control-Allow-Origin': '*', 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
    res.end(fs.readFileSync(file));
  });
});
await new Promise(r => server.listen(0, '0.0.0.0', r));
const NOSE = `http://127.0.0.1:${server.address().port}`, STORE = `http://localhost:${server.address().port}`;
const SAMPLE = path.join(ROOT, 'b2b/inventory/sample-inventory.csv');
const csv = text => ({ name: 'made-up.csv', mimeType: 'text/csv', buffer: Buffer.from(text) });

async function run(engine) {
  ENGINE = engine;
  await reset();
  const browser = await playwright[engine].launch();
  const open = async (url, viewport = { width: 1280, height: 900 }) => {
    const context = await browser.newContext({ viewport, deviceScaleFactor: SHOTS ? 2 : 1 });
    await context.addInitScript(() => { window.__violations = []; document.addEventListener('securitypolicyviolation', e => window.__violations.push(e.violatedDirective)); try { localStorage.setItem('nose-age-ok', '1'); } catch (e) {} });
    const page = await context.newPage();
    page.setDefaultTimeout(engine === 'chromium' ? 15000 : 45000);
    page.errors = []; page.on('pageerror', e => page.errors.push(e.message));
    await page.goto(url);
    return page;
  };
  const shoot = async (page, name) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: true }); };
  const fill = async (page, key, file) => { await page.fill('#stockKey', key); await page.setInputFiles('#stockFile', file); };
  const ask = async (page, key, file) => { await fill(page, key, file); await page.click('#stockCheck'); };
  const message = async page => { await page.waitForSelector('#stockMessage:not([hidden])'); return page.innerText('#stockMessage'); };
  const result = async (page, title) => { await page.locator('#stockTitle', { hasText: title }).waitFor(); return (await page.locator('#stockCounts dd').allInnerTexts()).map(Number); };
  /* What the widget offers: every card's product link. */
  const offered = async name => {
    const page = await open(`${STORE}/shop`);
    await page.locator('nose-matches a[href*="/p/"]').first().waitFor();
    const ids = await page.locator('nose-matches a[href*="/p/"]').evaluateAll(all => [...new Set(all.map(a => a.href.replace(/.*\/p\/D-/, 'DB-1')))].sort());
    if (SHOTS) await page.locator('nose-matches').screenshot({ path: path.join(SHOTS, `${name}.png`) });
    await page.context().close();
    return ids;
  };

  const before = await inStock();
  const NOW_IN = ['DB-1101', 'DB-1102', 'DB-1104', 'DB-1106', 'DB-1107', 'DB-1120', 'DB-1130'];
  check('before: the widget offers batches the file does not have in stock', (await offered('widget-before')).some(id => !NOW_IN.includes(id)));

  const page = await open(`${NOSE}/b2b/inventory/`);
  check('noindex, no result before a file', [await page.getAttribute('meta[name=robots]', 'content'), await page.isVisible('#stockResult')], ['noindex, nofollow', false]);
  const words = [await page.innerText('main')];
  await shoot(page, 'page-start');
  await ask(page, `nsk_${'0'.repeat(64)}`, SAMPLE);
  check('a key that does not work says so', /did not work.*Nothing was changed/.test(await message(page)));
  await ask(page, SECRET, csv('product_name,batch,customer_email\nP,DB-1101,x\n'));
  check('a file about people is refused, in the server\'s words', /about a person/.test(await message(page)));
  await ask(page, SECRET, csv('product_name,batch,quantity\nP,NOPE,1\n'));
  check('no row matched: said, the row listed, no button to save', [/no row could be matched/.test(await message(page)), await page.locator('#stockUnused tbody tr').count(), await page.isVisible('#stockSave')], [true, 1, false]);

  received = [];
  await ask(page, SECRET, SAMPLE);
  check('the sample checked: the four figures', await result(page, 'What this file will do'), [7, 7, 1, 22]);
  check('...the rows not used, by number and reason', (await page.locator('#stockUnused tbody tr').allInnerTexts()).map(t => t.replace(/\s+/g, ' ')),
    ['12 Rolling papers batch "ACC-0042" is not in your catalog', '13 Sunset Haze 3.5g quantity "about 10" is not a number']);
  check('...and nothing changed', await inStock(), before);
  words.push(await page.innerText('main'));
  await shoot(page, 'page-check');
  await page.fill('#stockKey', `${SECRET} `);
  check('touching the key or file takes the answer away, so the button never saves another file', await page.isVisible('#stockResult'), false);
  await ask(page, SECRET, SAMPLE); await result(page, 'What this file will do');
  await page.click('#stockSave');
  check('Update stock: the same figures', await result(page, 'Stock updated'), [7, 7, 1, 22]);
  check('...and the database holds them', await inStock(), NOW_IN);
  check('...no second save from the same screen, the form empty', [await page.isVisible('#stockSave'), await page.inputValue('#stockKey'), await page.inputValue('#stockFile')], [false, '', '']);
  words.push(await page.innerText('main'));
  await shoot(page, 'page-saved');
  check('two checks and one save, the very bytes of the file', [received.map(r => r.url.split('b2b-inventory')[1]), received.every(r => r.body.equals(fs.readFileSync(SAMPLE)))], [['?preview=1', '?preview=1', ''], true]);
  check('the key goes in the Authorization header alone: no address, cookie or storage',
    [received.every(r => r.headers.authorization === `Bearer ${SECRET}` && !r.url.includes('nsk_') && !r.headers.cookie), page.url().includes('nsk_'), await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }, document.cookie]).includes('nsk_'))], [true, false, false]);
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('a[download]')]);
  check('the sample CSV downloads', fs.readFileSync(await download.path(), 'utf8') === fs.readFileSync(SAMPLE, 'utf8'));
  check('no page error, no CSP violation', [page.errors, await page.evaluate(() => window.__violations)], [[], []]);
  await page.context().close();

  check('after: the widget offers only flower in stock at this store', await offered('widget-after'), NOW_IN.filter(id => id < 'DB-1120'));

  await reset();
  const phone = await open(`${NOSE}/b2b/inventory/`, { width: 390, height: 844 });
  await ask(phone, SECRET, SAMPLE); await result(phone, 'What this file will do');
  check('on a phone nothing runs off the side; text is 13px or more, controls 44px', await phone.evaluate(() => [document.documentElement.scrollWidth <= innerWidth,
    [...document.querySelectorAll('main *')].filter(n => n.offsetParent && [...n.childNodes].some(c => c.nodeType === 3 && c.data.trim()) && parseFloat(getComputedStyle(n).fontSize) < 13).length,
    [...document.querySelectorAll('main button, main input')].filter(n => n.offsetParent && n.offsetHeight < 44).length]), [true, 0, 0]);
  await shoot(phone, 'page-phone');
  await phone.context().close();
  check('no word about effects on any of these screens', words.flatMap(effectWords), []);
  await browser.close();
}

/* WebKit: not on Windows, as test/b2b-widget-test.mjs says. */
const ENGINES = (process.env.NOSE_ENGINES || (process.platform === 'win32' ? 'chromium,firefox' : 'chromium,webkit,firefox')).split(',');
for (const e of ENGINES) await run(e);
server.close();
finished = true;
if (failures) { console.log(`b2b-inventory-page: ${failures} FAILED`); process.exit(1); }
console.log('b2b-inventory-page clean');
