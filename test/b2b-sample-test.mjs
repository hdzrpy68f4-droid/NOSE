#!/usr/bin/env node
/* NOSE - the sales kit: the sample store, b2b/sample/, walked through in a real
 * browser, and the pilot offer, docs/sales/. PARSER-HANDOFF s14, "The sales kit".
 *
 *   node test/b2b-sample-test.mjs             expect: b2b-sample clean
 *   node test/b2b-sample-test.mjs --shots DIR also writes pictures there
 *
 * After the build: the built files under _headers' own headers, and no server
 * function at all, so the walk-through cannot depend on a switch or a store. */

import fs from 'node:fs';
import http from 'node:http';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { effectWords } = require('./b2b-strings-test.js');
const offer = require('../scripts/pilot-offer.js');
const playwright = require('playwright');
const at = process.argv.indexOf('--shots');
const SHOTS = at > 0 ? path.resolve(process.argv[at + 1]) : null;
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
const text = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const json = f => JSON.parse(text(f));

let finished = false, failures = 0, ENGINE = 'files';
process.on('exit', code => { if (!finished && code === 0) { process.stderr.write('b2b-sample: stopped before the last check - NOT clean\n'); process.exitCode = 1; } });
function check(name, got, want = true) {
  if (JSON.stringify(got) === JSON.stringify(want)) { console.log(`ok    ${ENGINE}: ${name}`); return; }
  failures++;
  console.log(`FAIL  ${ENGINE}: ${name}\n      got  ${JSON.stringify(got).slice(0, 900)}\n      want ${JSON.stringify(want).slice(0, 900)}`);
}

/* ---------------------------------------------------------------- the files */

let same = '';
try { same = execFileSync(process.execPath, [path.join(ROOT, 'scripts/b2b-sample-store.js'), '--check'], { encoding: 'utf8' }).trim(); } catch (e) { same = String(e.stderr); }
check('the five sample files are what scripts/b2b-sample-store.js writes', same, 'b2b/sample matches: 5 files');
const BEFORE = json('b2b/sample/menu-before.json').batches, AFTER = json('b2b/sample/menu.json').batches;
const REPORT = json('b2b/sample/report.json'), IMPORT = json('b2b/sample/import.json');
check('every product and brand says it is a sample, and no THC or CBD figure is made up',
  [...BEFORE, ...AFTER].filter(b => !/^Sample /.test(b.name) || b.brand !== 'Sample Brand' || b.thc_percent !== null || b.cbd_percent !== null).length, 0);
check('the import\'s figures are the two menus\' difference', [IMPORT.check.inStock, IMPORT.check.cameIn, IMPORT.check.wentOut],
  [AFTER.length, AFTER.filter(b => !BEFORE.some(x => x.batch_id === b.batch_id)).length, BEFORE.filter(b => !AFTER.some(x => x.batch_id === b.batch_id)).length]);
check('the report is marked an example and compares with the menu after the import', [REPORT.example, REPORT.menu.inStock], [true, AFTER.length]);

/* The offer: the price is the owner's to set, so the committed page has none. */
const html = offer.page(null), words = html.replace(/<style>[\s\S]*?<\/style>/, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
check('the offer names no price', [/\$\s*\d/.test(words), (words.match(/\$ ?_{5,}/g) || []).length], [false, 2]);
check('...says half off for three months, then list price', [/3 months at 50% off/i.test(words), /then list price/i.test(words)], [true, true]);
check('...given a list price, prints it and half', [offer.page('249.99').match(/\$\d[\d,.]*/g), offer.page('1200').match(/\$\d[\d,.]*/g)], [['$249.99', '$124.99'], ['$1,200', '$600']]);
check('...given a minimum too, prints it and half', offer.page('100', '500').match(/\$\d[\d,.]*/g), ['$500', '$250', '$100', '$50']);
check('...given prices by size, prints each and half', offer.page('100', '500', ['11:80', '31:60']).match(/(\d+ (to \d+|or more)<|\$\d[\d,.]*)/g).slice(-9), ['1 to 10<', '$100', '$50', '11 to 30<', '$80', '$40', '31 or more<', '$60', '$30']);
check('...and refuses sizes out of order', [['11:80', '5:60'], ['11:120'], ['x:80'], ['11']].filter(f => { try { offer.page('100', '500', f); return true; } catch { return false; } }), []);
check('...and names no minimum unless given one', /minimum/i.test(words), false);
check('...and refuses what is not a price', ['0', '-5', 'abc', '1e3', '12.345'].filter(p => { try { offer.page(p); return true; } catch { return false; } }), []);
check('...has no word about effects', effectWords(words), []);
/* The PDF's own letters, in any order (it numbers the list itself): what is sent is what is above. */
const { extractText } = await import('unpdf');
const pdf = await extractText(new Uint8Array(fs.readFileSync(path.join(ROOT, 'docs/sales/NOSE-pilot-offer.pdf'))), { mergePages: true });
const bag = s => s.replace(/&[a-z]+;/g, ' ').normalize('NFKD').replace(/[^A-Za-z]/g, '').split('').sort().join('');
check('...and its committed PDF is one page with these words (else run: node scripts/pilot-offer.js)',
  [pdf.totalPages, bag(pdf.text) === bag(words.slice(words.indexOf('NOSE Prepared'))), /3 months at 50% off/.test(pdf.text), /\$\s*\d/.test(pdf.text)], [1, true, true, false]);

/* ------------------------------------------------------------- the browser */

const HEADERS = {};
{ let all = false;
  for (const line of text('_headers').split('\n')) {
    if (/^\S/.test(line)) { all = line.trim() === '/*'; continue; }
    const m = /^\s+([^:\s][^:]*):\s*(.*)$/.exec(line);
    if (all && m && !/^strict-transport/i.test(m[1])) HEADERS[m[1].trim()] = m[2].trim();
  } }
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.json': 'application/json', '.csv': 'text/csv', '.woff2': 'font/woff2' };
let received = [];
const server = http.createServer((req, res) => {
  received.push({ method: req.method, url: req.url, cookie: req.headers.cookie });
  let p = decodeURIComponent(new URL(req.url, 'http://x').pathname); if (p.endsWith('/')) p += 'index.html';
  const file = path.normalize(path.join(ROOT, p));
  if (!/^\/(b2b|js|css|favicon)/.test(p) || !file.startsWith(ROOT + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { ...HEADERS, 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
  res.end(fs.readFileSync(file));
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const SITE = `http://127.0.0.1:${server.address().port}`;

async function run(engine) {
  ENGINE = engine; received = [];
  const browser = await playwright[engine].launch();
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2 });
  await context.addInitScript(() => {
    window.__violations = []; document.addEventListener('securitypolicyviolation', e => window.__violations.push(e.violatedDirective));
    try { localStorage.setItem('nose-age-ok', '1'); } catch (e) {}
  });
  const page = await context.newPage();
  page.setDefaultTimeout(engine === 'chromium' ? 15000 : 45000);
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  const seen = [];
  const look = async name => {
    seen.push(await page.innerText('body'));
    check(`${name}: nothing blocked by the page's own policy, no sideways scroll`,
      [await page.evaluate(() => window.__violations), await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)], [[], true]);
    if (SHOTS && engine === 'chromium') await page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: true });
  };
  const strip = () => page.innerText('.sample-strip');
  const current = () => page.locator('.sample-strip a[aria-current]').allInnerTexts();

  await page.goto(`${SITE}/b2b/sample/`);
  await look('0-sample-store');
  check('the page is not for search engines', await page.getAttribute('meta[name=robots]', 'content'), 'noindex, nofollow');

  await page.click('text=Open the import');
  await page.waitForSelector('.sample-strip');
  check('step 1 says it is made up, asks for no key and no file', [/Sample store, made up\./.test(await strip()), await current(), await page.isVisible('#stockKey'), await page.isVisible('#stockFile')],
    [true, ['1. Inventory import'], false, false]);
  await page.click('#stockCheck');
  await page.waitForSelector('#stockResult:not([hidden])');
  const counts = () => page.locator('#stockCounts dd').allInnerTexts();
  const c = IMPORT.check, wanted = [c.inStock, c.readable, c.cameIn, c.wentOut].map(String);
  check('...the check shows the import\'s figures and the row not used', [await page.innerText('#stockTitle'), await counts(), await page.locator('#stockUnused tbody tr').count()], ['What this file will do', wanted, 1]);
  await look('1-inventory-import');
  await page.click('#stockSave');
  await page.waitForFunction(() => document.getElementById('stockTitle').textContent === 'Stock updated');
  check('...and "Update stock" says nothing was sent', /nothing was sent or kept/.test(await page.innerText('#stockWhat')));

  await page.click('.sample-strip >> text=2. Budtender mode');
  await page.waitForSelector('#counterAsk:not([hidden])');
  const cards = async () => {
    await page.click('#counterQuestions button[data-family=citrus]');
    await page.click('#counterShow');
    while (await page.isVisible('#counterMore')) await page.click('#counterMore');
    return page.locator('.counter-card h2').allInnerTexts();
  };
  const flowers = menu => menu.filter(b => b.category === 'flower' && b.usable).map(b => b.name).sort();
  const after = await cards();
  check('step 2 lists the flower in stock after the file, and only that', [...after].sort(), flowers(AFTER));
  await page.click('.sample-stock >> text=Before');
  await page.waitForFunction(() => !document.getElementById('counterAsk').hidden);
  const before = await cards();
  check('...and before it, the menu as it was', [[...before].sort(), await current()], [flowers(BEFORE), ['2. Budtender mode', 'Before today’s file']]);
  check('...so the first match changes with the stock', before[0] !== after[0]);
  await page.click('.sample-stock >> text=After');
  await page.waitForFunction(() => !document.getElementById('counterAsk').hidden);
  await page.setViewportSize({ width: 390, height: 844 });
  await look('2-budtender-ask');
  await page.click('#counterQuestions button[data-family=citrus]');
  await page.click('#counterShow');
  await look('2-budtender-matches');
  await page.setViewportSize({ width: 1280, height: 900 });

  await page.click('.sample-strip >> text=3. Monthly report');
  await page.waitForSelector('#demandMonthly:not([hidden])');
  const samples = await page.locator('#demandMonthly .demand-section').allInnerTexts();
  check('step 3 opens on the month, with no key asked and every section marked made up',
    [await page.isVisible('#demandKey'), await page.innerText('#monthTitle'), samples.filter(s => !/Example figures, made up\./.test(s)).length, await page.isVisible('#demandClose')], [false, 'November 2026', 0, false]);
  check('...and no sentence calls the made-up counts merely unverified', /unverified/i.test(samples.join(' ')), false);
  check('...it suggests the family the sample was made to want', /Consider restocking: Citrus\./.test(await page.innerText('#monthRestock')));
  await look('3-monthly-report');
  await page.click('#demandShowWeekly');
  check('...the weekly view is marked too', (await page.locator('#demandWeekly .demand-section').allInnerTexts()).filter(s => !/Example figures, made up\./.test(s)).length, 0);

  await page.setViewportSize({ width: 390, height: 844 });
  for (const p of ['sample/', 'inventory/#sample', 'demand/#sample']) {
    await page.goto('about:blank'); await page.goto(`${SITE}/b2b/${p}`); await page.waitForTimeout(300);
    check(`at a phone's width, ${p} does not scroll sideways`, await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  }

  for (const p of ['inventory', 'counter', 'demand']) {
    await page.goto('about:blank'); await page.goto(`${SITE}/b2b/${p}/`);
    check(`${p} without #sample is a store's own page: no strip, its key asked for`,
      [await page.locator('.sample-strip').count(), await page.isVisible({ inventory: '#stockKey', counter: '#counterKey', demand: '#demandKey' }[p])], [0, true]);
  }
  check('the whole walk asked this site for files alone: no function, no cookie, nothing sent',
    received.filter(r => r.method !== 'GET' || r.url.startsWith('/.netlify/') || r.cookie).length, 0);
  check('nothing kept but the age answer', await page.evaluate(() => [Object.keys(localStorage), Object.keys(sessionStorage), document.cookie]), [['nose-age-ok'], [], '']);
  check('no word about effects on any of it', seen.flatMap(effectWords), []);
  check('no script error', errors, []);
  await browser.close();
}

const ENGINES = (process.env.NOSE_ENGINES || (process.platform === 'win32' ? 'chromium,firefox' : 'chromium,webkit,firefox')).split(',');
for (const e of ENGINES) await run(e);
server.close();
finished = true;
if (failures) { console.log(`b2b-sample: ${failures} FAILED`); process.exit(1); }
console.log('b2b-sample clean');
