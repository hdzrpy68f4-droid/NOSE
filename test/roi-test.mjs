#!/usr/bin/env node
/* NOSE - the break-even calculator, /dispensaries/roi/: its sums, then the page
 * in a real browser with the site's own headers.
 *
 *   node test/roi-test.mjs               expect: roi clean
 *   node test/roi-test.mjs --shots DIR   also writes pictures there
 *
 * After the build. Every amount typed here is made up. */
import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { builtFiles } = require('../scripts/lib/built.js');
const { effectWords } = require('./b2b-strings-test.js');
const R = require(path.join(ROOT, 'js', builtFiles(path.join(ROOT, 'js'), 'roi', 'js')[0]));
const at = process.argv.indexOf('--shots');
const SHOTS = at > 0 ? path.resolve(process.argv[at + 1]) : null;
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });

let finished = false, failures = 0;
process.on('exit', code => { if (!finished && code === 0) { process.stderr.write('roi: stopped before the last check - NOT clean\n'); process.exitCode = 1; } });
function check(name, got, want = true) {
  if (JSON.stringify(got) === JSON.stringify(want)) { console.log(`ok    ${name}`); return; }
  failures++;
  console.log(`FAIL  ${name}\n      got  ${JSON.stringify(got)}\n      want ${JSON.stringify(want)}`);
}

/* ---------------------------------------------------------------- the sums */
/* By hand: 10 x 100 = 1,000 a month; at 50% margin 2,000 of sales; of 400,000 that is 0.5%, and of a quarter of it 2%. */
check('a case worked by hand', R.breakEven({ locations: 10, sales: 400000, margin: .5, price: 100, reach: .25 }), { cost: 1000, extra: 2000, each: 200, lift: .005, reachLift: .02 });
{ const b = R.breakEven({ locations: 7, sales: 123456, margin: .37, price: 89 });
  check('the extra margin at break-even is the cost', [Math.abs(123456 * b.lift * .37 - 623) < 1e-9, b.reachLift], [true, null]); }
check('numbers as people type them', ['1250000', '1,250,000', '$1,250,000.50', ' 45% ', '.5', '0'].map(R.readNumber), [1250000, 1250000, 1250000.5, 45, .5, 0]);
check('and what is refused, not guessed at', ['', 'abc', '1.250,00', '1,25', '-5', '1e6', '1.2m', '12,34,567', 'Infinity'].map(R.readNumber), Array(9).fill(null));
check('lifts round up, never down', [.005, .00501, .0700, .29, .00000001, 1.5].map(R.percent), ['0.50%', '0.51%', '7.00%', '29.00%', 'under 0.01%', '150.00%']);
check('dollars round up', [2000, 2000.01, 1234567].map(R.dollars), ['$2,000', '$2,001', '$1,234,567']);

/* ---------------------------------------------------------------- the page */
const HEADERS = {};
{ let all = false;
  for (const line of fs.readFileSync(path.join(ROOT, '_headers'), 'utf8').split('\n')) {
    if (/^\S/.test(line)) { all = line.trim() === '/*'; continue; }
    const m = /^\s+([^:\s][^:]*):\s*(.*)$/.exec(line);
    if (all && m && !/^strict-transport/i.test(m[1])) HEADERS[m[1].trim()] = m[2].trim();
  } }
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
let received = [];
const server = http.createServer((req, res) => {
  received.push(req.url);
  let p = new URL(req.url, 'http://x').pathname; if (p.endsWith('/')) p += 'index.html';
  const file = path.normalize(path.join(ROOT, p));
  if (!/^\/(dispensaries|js|css|images|favicon)/.test(p) || !file.startsWith(ROOT + path.sep) || !fs.existsSync(file)) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { ...HEADERS, 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
  res.end(fs.readFileSync(file));
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const URL_ = `http://127.0.0.1:${server.address().port}/dispensaries/roi/`;
const browser = await require('playwright').chromium.launch();
const open = async (viewport, extra = {}) => {
  const context = await browser.newContext({ viewport, deviceScaleFactor: 2, ...extra });
  await context.addInitScript(() => { window.__bad = []; document.addEventListener('securitypolicyviolation', e => window.__bad.push(e.violatedDirective)); try { localStorage.setItem('nose-age-ok', '1'); } catch (e) { /* off */ } });
  const page = await context.newPage(); page.setDefaultTimeout(15000);
  page.__errors = []; page.on('pageerror', e => page.__errors.push(e.message));
  await page.goto(URL_); await page.evaluate(() => document.fonts.ready);
  return page;
};
const page = await open({ width: 390, height: 844 });
const shot = async (pg, name) => { if (!SHOTS) return; await pg.evaluate(() => { document.activeElement.blur(); window.scrollTo({ top: 0, behavior: 'instant' }); }); await pg.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: true }); };
const lift = () => page.innerText('#roiLift'), says = () => page.innerText('#roiSummary');
const fits = () => page.evaluate(() => [document.documentElement.scrollWidth <= innerWidth,
  [...document.querySelectorAll('main input, main .button')].filter(e => e.getBoundingClientRect().height < 44).length]);

check('it opens empty: no price, no example, no figure', [await page.$$eval('main input', all => all.map(i => [i.value, i.placeholder, i.name])), await lift(), await page.isVisible('#roiRows')],
  [Array(5).fill(['', '', '']), '–', false]);
check('nothing is an error before it is touched, and it fits a phone', [await page.$$eval('.roi-error', all => all.filter(e => !e.hidden).length), await fits()], [0, [true, 0]]);
const loaded = received.length, kept = () => page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }, document.cookie]));
const before = await kept();
await page.fill('#roiLocations', '2.5'); await page.press('#roiLocations', 'Tab');
check('a wrong entry says what is wanted, tied to its box', [await page.innerText('#roiLocationsError'), await page.getAttribute('#roiLocations', 'aria-invalid'), await says()], ['Enter a whole number, 1 or more.', 'true', 'Check the numbers to see it.']);
await page.fill('#roiLocations', '10');
check('...and goes as soon as it is right', [await page.isVisible('#roiLocationsError'), await page.getAttribute('#roiLocations', 'aria-invalid')], [false, null]);
await page.fill('#roiSales', '400,000'); await page.fill('#roiMargin', '50');
check('three of four: still no figure', [await lift(), await says()], ['–', 'Fill in the first four boxes to see it.']);
await page.fill('#roiPrice', '$100');
check('the four: the lift, in words, and the rows', [await lift(), await says(), await page.$$eval('#roiRows > div:not([hidden]) dd', all => all.map(d => d.textContent))],
  ['0.50%', 'Sales would have to rise 0.50%, about $2,000 a month, for NOSE to pay for itself.', ['$1,000', '$2,000', '$200']]);
await page.fill('#roiReach', '25');
check('with the share NOSE could reach', [await page.innerText('#roiReachLift'), await fits()], ['2.00%', [true, 0]]);
await page.fill('#roiPrice', '100'); await shot(page, 'phone');
await page.fill('#roiReach', '101');
check('a wrong optional box holds the figure back too', [await lift(), await page.isVisible('#roiRows')], ['–', false]);
await page.fill('#roiReach', ''); await page.press('#roiReach', 'Enter');
check('Enter does nothing but stay', [page.url(), await lift()], [URL_, '0.50%']);
await page.fill('#roiPrice', '99999999999'); await page.fill('#roiSales', '1');
check('absurd numbers still fit the page', (await fits())[0]);
check('nothing typed was sent or kept', [received.length - loaded, (await kept()) === before], [0, true]);
check('no error, no policy violation', [page.__errors, await page.evaluate(() => window.__bad)], [[], []]);
const words = (await page.textContent('main')).replace(/\s+/g, ' ');
check('it says there is no result, no list price and no promise, and uses no effect wording', [/No store has finished a pilot yet/.test(words), /We have not set a list price/.test(words), /not one we promise/.test(words), effectWords(words)], [true, true, true, []]);

const wide = await open({ width: 1280, height: 800 });
await shot(wide, 'desktop-empty');
for (const [id, v] of [['Locations', '10'], ['Sales', '400,000'], ['Margin', '50'], ['Price', '100'], ['Reach', '25']]) await wide.fill(`#roi${id}`, v);
await shot(wide, 'desktop');
const plain = await open({ width: 390, height: 844 }, { javaScriptEnabled: false }).catch(() => null);
if (plain) check('with scripts off it says so and gives the sum', /needs JavaScript/.test(await plain.innerText('main')) && /Break-even lift = /.test(await plain.innerText('main')));
else check('with scripts off the page opens', false);
await browser.close(); server.close();

finished = true;
if (failures) { console.error(`\nroi: ${failures} failure${failures === 1 ? '' : 's'}`); process.exit(1); }
console.log('\nroi clean');
