#!/usr/bin/env node
/* NOSE - budtender mode, /b2b/counter/, in a real browser, at a phone's size.
 *
 *   node test/b2b-counter-test.mjs             expect: b2b-counter clean
 *   node test/b2b-counter-test.mjs --shots DIR also writes pictures there
 *
 * After the build. The built files with _headers' own headers; b2b-menu is
 * stood in for (test/isolation-test.js holds the real one). The menu is the
 * demo's: made-up products, each terpene panel a real lab report's. */

import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { builtFiles } = require('../scripts/lib/built.js');
const { effectWords } = require('./b2b-strings-test.js');
const load = stem => require(path.join(ROOT, 'js', builtFiles(path.join(ROOT, 'js'), stem, 'js')[0]));
const M = load('match-math'), BAR = load('aroma-bar'), PICKS = load('aroma-picks');
const playwright = require('playwright');
const at = process.argv.indexOf('--shots');
const SHOTS = at > 0 ? path.resolve(process.argv[at + 1]) : null;
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });

let finished = false, failures = 0, ENGINE = '';
process.on('exit', code => { if (!finished && code === 0) { process.stderr.write('b2b-counter: stopped before the last check - NOT clean\n'); process.exitCode = 1; } });
function check(name, got, want = true) {
  if (JSON.stringify(got) === JSON.stringify(want)) { console.log(`ok    ${ENGINE}: ${name}`); return; }
  failures++;
  console.log(`FAIL  ${ENGINE}: ${name}\n      got  ${JSON.stringify(got).slice(0, 900)}\n      want ${JSON.stringify(want).slice(0, 900)}`);
}

const DEMO = JSON.parse(fs.readFileSync(path.join(ROOT, 'b2b/demo/test-store.json'), 'utf8'));
const KEY = `npk_${'a'.repeat(64)}`, BAD = `npk_${'b'.repeat(64)}`, SECRET = `nsk_${'c'.repeat(64)}`;
let MENU = { name: 'Test Dispensary', batches: DEMO.batches.filter(b => b.in_stock) };

/* What must be listed, worked out here from the published rule: in stock, of
   the type, scored on family shares, the largest first, ties in menu order. */
function expected(picks, category = 'flower') {
  const want = Object.fromEntries(BAR.FAMILY_ORDER.map(f => [f, picks.includes(f) ? 1 : 0]));
  return DEMO.batches.filter(b => b.in_stock && b.category === category && b.usable === true)
    .map(b => ({ b, s: M.cosine(want, BAR.familyShares(b.terps)) }))
    .sort((x, y) => (y.s - x.s) || (x.b.list_position - y.b.list_position))
    .map(({ b, s }) => `${b.name} | ${M.matchBand(s)[0]} ${M.shownScore(s)} | ${b.batch_id}`);
}

const HEADERS = {};
{ let all = false;
  for (const line of fs.readFileSync(path.join(ROOT, '_headers'), 'utf8').split('\n')) {
    if (/^\S/.test(line)) { all = line.trim() === '/*'; continue; }
    const m = /^\s+([^:\s][^:]*):\s*(.*)$/.exec(line);
    if (all && m && !/^strict-transport/i.test(m[1])) HEADERS[m[1].trim()] = m[2].trim();
  } }
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.json': 'application/json', '.woff2': 'font/woff2' };
let received = [], down = false;
const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  const chunks = [];
  req.on('data', c => chunks.push(c));
  req.on('end', () => {
    received.push({ method: req.method, url: req.url, headers: req.headers, body: Buffer.concat(chunks).toString() });
    if (u.pathname === '/.netlify/functions/b2b-menu') {
      const status = down ? 503 : u.searchParams.get('key') === KEY ? 200 : 403;
      res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(status === 200 ? MENU : { error: 'x' })); return;
    }
    let p = decodeURIComponent(u.pathname); if (p.endsWith('/')) p += 'index.html';
    const file = path.normalize(path.join(ROOT, p));
    if (!/^\/(b2b|js|css|favicon)/.test(p) || !file.startsWith(ROOT + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { ...HEADERS, 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
    res.end(fs.readFileSync(file));
  });
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const URL_ = `http://127.0.0.1:${server.address().port}/b2b/counter/`;
const calls = () => received.filter(r => r.url.startsWith('/.netlify/'));

async function run(engine) {
  ENGINE = engine;
  const browser = await playwright[engine].launch();
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  await context.addInitScript(() => {
    window.__violations = []; document.addEventListener('securitypolicyviolation', e => window.__violations.push(e.violatedDirective));
    try { localStorage.setItem('nose-age-ok', '1'); } catch (e) {}
    const now = Date.now; window.__later = 0; Date.now = () => now() + window.__later;
  });
  const page = await context.newPage();
  page.setDefaultTimeout(engine === 'chromium' ? 15000 : 45000);
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  const words = [];
  const shot = async name => { words.push(await page.innerText('main')); if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${name}.png`) }); };
  const answer = f => page.click(`#counterQuestions button[data-family="${f}"]`);
  const key = f => page.click(`#counterKeys button[data-family="${f}"]`);
  const pressed = where => page.$$eval(`${where} button[aria-pressed="true"]`, all => all.map(b => b.dataset.family));
  const cards = () => page.$$eval('.counter-card', all => all.map(c => `${c.querySelector('h2').textContent} | ${c.querySelector('.counter-score').textContent} | ${/Batch (.*)$/.exec(c.querySelector('.counter-note').textContent)[1]}`));
  const kept = () => page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }, document.cookie]));
  const fits = () => page.evaluate(() => [document.documentElement.scrollWidth <= innerWidth,
    [...document.querySelectorAll('main *')].filter(n => n.offsetParent && [...n.childNodes].some(c => c.nodeType === 3 && c.data.trim()) && parseFloat(getComputedStyle(n).fontSize) < 13).length,
    [...document.querySelectorAll('main button, main input, main summary')].filter(n => n.offsetParent && n.getBoundingClientRect().height < 44).length]);
  const FITS = [true, 0, 0];

  /* ------------------------------------------------------------ opening it */

  received = [];
  await page.goto(URL_);
  check('noindex, and only the key form', [await page.getAttribute('meta[name=robots]', 'content'), await page.isVisible('#counterForm'), await page.isVisible('#counterAsk')], ['noindex, nofollow', true, false]);
  await shot('1-open');
  await page.fill('#counterKey', SECRET); await page.click('#counterStart');
  check('a secret key typed by mistake is not sent, not put in the address, and cleared',
    [await page.isVisible('#counterMessage'), calls().length, page.url(), await page.inputValue('#counterKey')], [true, 0, URL_, '']);
  await page.fill('#counterKey', BAD); await page.click('#counterStart');
  await page.waitForFunction(() => /did not open/.test(document.getElementById('counterMessage').textContent));
  received = [];
  await page.fill('#counterKey', KEY); await page.click('#counterStart');
  await page.waitForSelector('#counterAsk:not([hidden])');
  check('the public key opens the menu, by name, and is in the address for a bookmark',
    [calls().map(c => [c.method, c.url, c.body, c.headers.cookie]), page.url(), /^Test Dispensary\. Menu read at /.test(await page.innerText('#counterMenu'))],
    [[['GET', `/.netlify/functions/b2b-menu?key=${KEY}`, '', undefined]], `${URL_}#${KEY}`, true]);
  const before = await kept();

  /* ---------------------------------------------------------- the questions */

  check('three questions, each family once, nothing to show yet',
    [await page.$$eval('.counter-question', all => all.map(q => [...q.querySelectorAll('button')].map(b => b.dataset.family))), await page.isDisabled('#counterShow')],
    [[['citrus', 'earthy'], ['spice', 'pine'], ['floral', 'herbal']], true]);
  await answer('earthy'); await answer('citrus'); await answer('pine');
  check('one answer a question: the second replaces the first', await pressed('#counterQuestions'), ['citrus', 'pine']);
  check('on a phone nothing runs off the side, text 13px or more, controls 44px', await fits(), FITS);
  await shot('2-questions');
  await page.click('#counterShow');
  const best = expected(['citrus', 'pine']);
  check('the five closest in-stock flower batches, scored as the app scores picks', await cards(), best.slice(0, 5));
  check('...the picks said back, a bar on each that says its shares, and why',
    [await page.innerText('#counterPicked'), await page.locator('.counter-card .profile-bar[role=img]').count(), /^Citrus and Pine make up \d+% of its measured aroma\.$/.test(await page.locator('.counter-why').first().innerText())],
    ['Flower. Picks: Citrus, Pine.', 5, true]);
  check('...focus on the heading', await page.evaluate(() => document.activeElement.id), 'counterResultsTitle');
  check('...and it fits a phone', await fits(), FITS);
  const unread = DEMO.batches.filter(b => b.in_stock && b.category === 'flower' && b.usable !== true).length;
  check('batches with no panel are counted, never scored', await page.innerText('#counterOut summary'), `${unread} not compared: no terpene panel NOSE can read`);
  await shot('4-matches');
  if (SHOTS) { await page.locator('.counter-list').evaluate(() => {}); await page.screenshot({ path: path.join(SHOTS, '5-matches-whole.png'), fullPage: true }); }
  while (await page.isVisible('#counterMore')) await page.click('#counterMore');
  check('Show more reaches every one, in order', await cards(), best);
  words.push(await page.innerText('main'));

  /* ------------------------------------------------------------- the picker */

  await page.click('#counterChange');
  check('Change answers keeps them', await pressed('#counterQuestions'), ['citrus', 'pine']);
  await page.click('#counterByPicker');
  check('the picker starts from the same answers', await pressed('#counterKeys'), ['citrus', 'pine']);
  await key('pine'); await key('earthy'); await key('spice'); await key('floral');
  check('a fourth is refused, in the app\'s own words', [await pressed('#counterKeys'), await page.innerText('#counterLimit')], [['citrus', 'earthy', 'spice'], PICKS.LIMIT_WORDS]);
  check('it fits a phone too', await fits(), FITS);
  await shot('3-picker');
  await page.click('#counterForms button:has-text("Vape")');
  await page.click('#counterShow');
  check('another type, other picks', await cards(), expected(['citrus', 'earthy', 'spice'], 'vape').slice(0, 5));

  /* -------------------------------------------- nothing about the shopper */

  check('every request so far: the menu once, by the store\'s key; no pick in any address, body or header',
    [calls().length, received.filter(r => r.method !== 'GET' || r.body).length, received.filter(r => /citrus|earthy|spice|picks/.test(r.url + JSON.stringify(r.headers))).length], [1, 0, 0]);
  check('...and nothing written to storage or a cookie, nor a pick in the address', [await kept() === before, page.url()], [true, `${URL_}#${KEY}`]);
  await page.click('#counterNext');
  check('Next shopper: no answer left, on screen or in the page', [await pressed('#counterQuestions'), await pressed('#counterKeys'), await page.isDisabled('#counterShow'), await page.locator('.counter-card').count(), await page.textContent('#counterPicked')], [[], [], true, 0, '']);
  check('...and a menu just read is not asked for again', calls().length, 1);

  /* --------------------------------------------------------- a menu in time */

  const gone = best[0].split(' | ')[2];
  const full = MENU;
  MENU = { ...full, batches: full.batches.filter(b => b.batch_id !== gone) };
  await answer('citrus'); await answer('pine'); await page.click('#counterShow');
  await page.evaluate(() => { window.__later = 11 * 60 * 1000; });
  const again = page.waitForResponse(r => r.url().includes('b2b-menu'));
  await page.click('#counterNext'); await (await again).finished(); await page.waitForTimeout(100);
  await answer('citrus'); await answer('pine'); await page.click('#counterShow');
  check('after ten minutes the next shopper gets a menu read again: a product sold out is gone', [calls().length, await cards()], [2, best.slice(1, 6)]);
  down = true;
  await page.evaluate(() => { window.__later = 22 * 60 * 1000; });
  const failed = page.waitForResponse(r => r.url().includes('b2b-menu'));
  await page.click('#counterNext'); await failed; await page.waitForTimeout(100);
  await answer('citrus'); await answer('pine'); await page.click('#counterShow');
  check('a menu that cannot be read again leaves the old one working', await cards(), best.slice(1, 6));
  await page.reload();
  await page.waitForSelector('#counterMessage:not([hidden])');
  check('...and a reload with no menu says so', /could not be read just now/.test(await page.innerText('#counterMessage')));
  down = false; MENU = full;
  await page.reload(); await page.waitForSelector('#counterAsk:not([hidden])');
  check('the bookmark opens the menu by itself, with no answer kept', [await pressed('#counterQuestions'), await kept() === before], [[], true]);

  received = [];
  await page.goto('about:blank'); await page.goto(URL_);
  await page.click('.counter-demo a'); await page.waitForSelector('#counterAsk:not([hidden])');
  check('the made-up menu asks no function', [calls().length, /^Made-up menu\./.test(await page.innerText('#counterMenu'))], [0, true]);
  const inert = { name: 'x', batches: [{ ...MENU.batches.find(b => b.usable && b.category === 'flower'), name: '<img src=x onerror=alert(1)>' }] };
  MENU = inert;
  await page.goto('about:blank'); await page.goto(`${URL_}#${KEY}`); await page.waitForSelector('#counterAsk:not([hidden])');
  await answer('spice'); await page.click('#counterShow');
  check('a product\'s name is text, never markup', [await page.innerText('.counter-card h2'), await page.locator('.counter-card img').count()], ['<img src=x onerror=alert(1)>', 0]);
  MENU = full;

  check('no page error, no CSP violation', [errors, await page.evaluate(() => window.__violations)], [[], []]);
  /* Product names are the store's own; the words here are NOSE's. */
  const names = [...new Set(DEMO.batches.flatMap(b => [b.name, b.brand]).filter(Boolean))].sort((a, b) => b.length - a.length);
  const ours = words.map(w => names.reduce((t, n) => t.split(n).join(''), w));
  check('no word about effects on any screen', ours.flatMap(effectWords), []);
  check('...and words Florida allows: aroma, never flavor, nor buying', ours.flatMap(w => w.match(/\b(flavou?rs?|tastes?|purchas\w*|bought|buy\w*)\b/gi) || []), []);
  await browser.close();
}

/* WebKit: not on Windows, as test/b2b-widget-test.mjs says. */
const ENGINES = (process.env.NOSE_ENGINES || (process.platform === 'win32' ? 'chromium,firefox' : 'chromium,webkit,firefox')).split(',');
for (const e of ENGINES) await run(e);
server.close();
finished = true;
if (failures) { console.log(`b2b-counter: ${failures} FAILED`); process.exit(1); }
console.log('b2b-counter clean');
