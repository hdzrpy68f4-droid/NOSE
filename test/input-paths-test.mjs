#!/usr/bin/env node
/* NOSE - the app's ways in, used in a real browser: Scan QR, COA link, and
 * (since 2026-11-17) no Upload.
 *
 *   node test/input-paths-test.mjs        expect: input-paths clean
 *
 * Headless Chromium opens /app from a local copy of the site, served with the
 * headers in _headers (CSP included), and uses each input path the way a
 * person does. POST /api/coa (/.netlify/functions/coa until 2026-11-14) never leaves the machine: the
 * browser's request goes to the REAL handler, netlify/functions/coa.js, and
 * the REAL parser. Only the two steps that need the outside world are stood
 * in for - the download of the PDF, and unpdf, which here returns the
 * fixture's extracted text (test/fixtures/extracted). So every card is filled
 * by a real parser output, in the exact reply the handler sends. The build
 * stamp is pinned to 'dev' and no database address is set, so the archive is
 * never reached.
 *
 * What it pins down:
 *   - Scan QR, by camera (Chromium's fake camera, showing
 *     test/fixtures/qr/coa-link.png) and by "Choose QR image": the
 *     confirmation card shows in the Scan QR panel, values in value order
 *   - COA link: "Read report" shows the same card in the COA link panel.
 *     Until 2026-09-23 the card sat inside the Scan QR panel, which that tab
 *     hides: the message said "Check the values below, then add the jar."
 *     and nothing was below (PARSER-HANDOFF s13)
 *   - on both paths, the warnings line (MCL-FLW-002's 103.8%) and the novelty
 *     line show when the reply carries them and not otherwise; KAY-CAR-001
 *     shows its 4.124; "Compare with my palate", "Add to my palate" and
 *     "Discard" do what they say: a compared jar is the new jar and is not
 *     saved, an added one is saved and the palate is every saved jar (since
 *     2026-11-19, the owner: saved favourites against a new jar). The
 *     novelty line is shown on ACS-FLW-002 with one column heading added that
 *     no fixture prints: ACS-FLW-002 itself carries no novelty since
 *     2026-09-24 - its layout is known, and the handler's reply for it says so
 *     (PARSER-HANDOFF s7)
 *   - the card hides with its tab, and moves to the panel of the next request
 *   - a refused report shows its reasons and no card
 *   - on flower, the card's Water activity row says whether the value sits
 *     inside ASTM D8197's 0.55-0.65 for dried flower, edges inside, and its
 *     Moisture row gives the value with no verdict; each says "no number on
 *     this report" without one. Below (KAY-PRR-001, 0.54), inside (KAY-FLW-002,
 *     0.583), the 0.55 edge (ACS-PRR-001), the 0.65 edge and above
 *     (KAY-FLW-002's reply set to 0.65 and 0.68 - no fixture prints either)
 *     and Pass only (MCL-FLW-001). Since 2026-10-14;
 *     INPUT_PATHS_SHOTS=<folder> saves each card as a picture. Also since
 *     2026-10-14 (R8), the words the Water activity row already shows link to
 *     /learn/why-your-jar-is-drier-than-its-report/ - the range phrase with a
 *     number, "no number on this report" without - in a new tab with
 *     rel="noopener", the row's text unchanged, no other link on the card,
 *     and the guide served (PARSER-HANDOFF s13, "Two guides from the research");
 *     since 2026-11-18 the link is named "<its words>, opens in a new tab"
 *   - the row after Batch: "Harvested" and the harvest day with how long ago
 *     (KAY-FLW-001), else "Tested" and the day the lab finished (MTL-FLW-002,
 *     MCL-FLW-001), else "Report dated" (TerpLife_GrpeBblGm_flower), else no
 *     row (Method_DulceDeUva_flower without its sign-off line, which is the
     only way left to a report with no date); the note under it; every other row as
 *     before; today, yesterday and the person's tomorrow, on a frozen clock in
 *     New York's time zone. Since 2026-10-14; "Tested" since the same day's
 *     "When the lab finished" (PARSER-HANDOFF s13)
 *   - smell words on a vote: the result's thirteen word buttons, the prompt's
 *     list in its order, reached in order by Tab and pressed by Space or
 *     Enter; a fourth word refused with a note in a status line; two words
 *     picked, a vote, and the POST it sends taken before it leaves the page -
 *     its body carries exactly those two slugs, in the list's order, and no
 *     other new field; the words fixed after the vote, cleared by a new
 *     result. Since 2026-10-14 (PARSER-HANDOFF s13, "Smell words on a vote");
 *     INPUT_PATHS_SHOTS also saves the block, picked and voted
 *   - the camera's box on a phone, read from a picture of the screen: full to
 *     its edges, whatever the browser does with the video (since 2027-01-01)
 *   - no Upload tab, panel or file input (taken out 2026-11-17: reading a
 *     file was never built), and the matcher opens on Scan QR with the
 *     camera off and its button saying "Start camera"
 *   - /account/ with every account function stood in for (since 2026-11-25,
 *     "Six-digit email codes on /account/"): the code step after sign-up and
 *     after a sign-in not yet confirmed, "Start again", the reset by code and
 *     new password, and exactly what each sends; and "Log out" and "Log out on
 *     every device" answered 503 partial, answered 200, and not answered
 *   - saved jars that arrive without an id (an account copy
 *     with id null) or with a repeated one: each gets its own id, and Remove
 *     takes only the jar clicked (since 2026-12-21)
 *   - starter picks (since 2026-12-22): one to three families, scored on family
 *     shares and labelled so, no vote taken; the first saved jar takes over
 *     whole; nothing about them in a vote, an export or an account copy
 *   - no uncaught error on the page
 *
 * coa-link.png encodes https://lab.example/coa/input-paths-test.pdf (a
 * reserved example domain; nothing is fetched from it). It was drawn once with
 * libqrencode - error correction L, 8 pixels a module - and read back with
 * zbar; the test checks that the scanner reads that address from it. Redraw it
 * the same way: the same address drawn at level M, 8 pixels a module, is one
 * html5-qrcode 2.3.8 does not read, by camera or from a file.
 *
 * Needs test/fixtures/extracted (node test/extract-dump.js), and Playwright
 * with its Chromium, which are not project dependencies. In a Codespace:
 *     npm install --no-save playwright
 *     npx playwright install --with-deps chromium webkit firefox
 * `npm ci` removes Playwright again; install it again after one.
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import zlib from 'node:zlib';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FN = path.join(ROOT, 'netlify/functions');
const EXTRACTED = path.join(ROOT, 'test/fixtures/extracted');
const QR_PNG = path.join(ROOT, 'test/fixtures/qr/coa-link.png');
const QR_URL = 'https://lab.example/coa/input-paths-test.pdf';
const LINK_URL = 'https://lab.example/coa/pasted-link.pdf';
/* An accepted fixture carries no novelty (test/novelty-test.js fails if one
   does), so the novelty case is a real report with one line added inside its
   terpene section, as novelty-test adds one: a column heading no fixture
   prints. Nothing else about the reading moves - checked below. */
const NOVEL_BASE = 'ACS-FLW-002';
const UNSEEN_HEADING = 'Conc. (ug/g)';
const FIXTURES = { plain: 'KAY-CAR-001', warned: 'MCL-FLW-002', novel: `${NOVEL_BASE} + "${UNSEEN_HEADING}"`,
  refused: 'GreenRoadsFullSpectrumCBDOil750mgLot24007' };
/* Water activity against ASTM D8197's 0.55-0.65 for dried flower, and moisture
   as printed with no verdict (PARSER-HANDOFF s13). Real flower reports below,
   inside and on the 0.55 edge, and one that prints only Pass for both. No
   fixture prints a water activity of 0.65 or above, so those two cases are
   KAY-FLW-002's real reply with only waterActivity changed. Each row's text
   is written out;
   the card puts a word joiner (U+2060) after the en dash, so the range never
   breaks across two lines. */
const RANGE = 'ASTM D8197\'s 0.55–\u20600.65 range for dried flower';
const NO_NUMBER = 'no number on this report';
/* The guide the row's words link to, and its heading (R8, 2026-10-14). */
const DRIER = '/learn/why-your-jar-is-drier-than-its-report/';
const DRIER_H1 = '<h1>Why your jar is drier than its report</h1>';
const FRESHNESS = [
  { name: 'KAY-PRR-001', fixture: 'KAY-PRR-001', aw: 0.54, moisture: '12%', water: `0.54 — below ${RANGE}` },
  { name: 'KAY-FLW-002', fixture: 'KAY-FLW-002', aw: 0.583, moisture: '14.97%', water: `0.583 — inside ${RANGE}` },
  { name: 'ACS-PRR-001', fixture: 'ACS-PRR-001', aw: 0.55, moisture: '10%', water: `0.55 — inside ${RANGE}` },
  { name: 'KAY-FLW-002 at 0.65', fixture: 'KAY-FLW-002', aw: 0.583, set: { waterActivity: 0.65 }, moisture: '14.97%', water: `0.65 — inside ${RANGE}` },
  { name: 'KAY-FLW-002 at 0.68', fixture: 'KAY-FLW-002', aw: 0.583, set: { waterActivity: 0.68 }, moisture: '14.97%', water: `0.68 — above ${RANGE}` },
  { name: 'MCL-FLW-001', fixture: 'MCL-FLW-001', aw: null, moisture: NO_NUMBER, water: NO_NUMBER }
];
/* INPUT_PATHS_SHOTS=<folder> saves a picture of the card for each of these;
   unset, the test writes nothing. */
const SHOTS = process.env.INPUT_PATHS_SHOTS || '';
/* When the jar was harvested, or else when the lab finished testing it, or
   else when its report is dated, and how long ago (PARSER-HANDOFF s13,
   "Harvest date and age on the card" and "The Tested row"). The page's
   clock is frozen at 02:30 UTC on 2026-10-15 - 22:30 on 2026-10-14 in New
   York, the context's time zone - so every age counts from 2026-10-14, the
   person's own today; a count from the UTC day would be one more. Playwright's
   clock API, clock.setFixedTime() (https://playwright.dev/docs/clock and
   https://playwright.dev/docs/api/class-clock, added in v1.45, read
   2026-10-14): Date.now() and new Date() return that time, and timers keep
   running. The context's time zone is timezoneId
   (https://playwright.dev/docs/emulation, read 2026-10-14). Five real
   reports: one with a harvest day and a finish day (both show),
   two with only a finish day (Method's sign-off, Modern Canna's
   "Completed:"), one with only a report day, one with none (a Method
   report's text with its sign-off line taken out). Then a real reply
   with one field set: no finish day, one that is not a calendar day, a report
   day as well (the finish day still wins), both sides of the old-report edge, and
   tested today, yesterday, and on the UTC today, which is the person's
   tomorrow (the date alone). Each row's text is written out. */
const FROZEN = '2026-10-15T02:30:00Z';
const TIME_ZONE = 'America/New_York';
const AGE_NOTE = 'A report describes the jar on test day. Terpenes keep evaporating after that, so an older jar can smell quieter than its numbers.';
/* Since 2026-12-22 the test date always has a row - the finish day, else the
   report's day, else that it is unknown - and a harvest day has its own row
   above it and never stands in for it. A test date fewer than
   FRESH_REPORT_DAYS (js/aroma-bar) days ago is called fresh; an older one, a
   report's own day and a harvest day have no label (2026-12-23). */
const { FRESH_REPORT_DAYS } = require(path.join(ROOT, 'js', fs.readdirSync(path.join(ROOT, 'js')).find(f => /^aroma-bar\.[0-9a-f]{8}\.js$/.test(f))));
const UNKNOWN = ['Tested', 'unknown — NOSE could not read a test date on this report'];
const ago = (days, text) => ['Tested', text + (days < FRESH_REPORT_DAYS ? ' Fresh' : '')];
/* n days before the frozen today, as an ISO day and as the row reads */
const back = n => new Date(Date.UTC(2026, 9, 14) - n * 86400000);
const isoBack = n => back(n).toISOString().slice(0, 10);
const rowBack = n => ago(n, `${back(n).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })} · ${n} days ago`);
const HARVEST = ['Harvested', 'Jan 27, 2026 · 260 days ago'];
const DATED = [
  { name: 'KAY-FLW-001', fixture: 'KAY-FLW-001', harvestOn: '2026-01-27', testedOn: '2026-02-03', reportOn: null,
    harvest: HARVEST, row: ago(253, 'Feb 3, 2026 · 253 days ago'), moisture: '13.8%', water: `0.56 — inside ${RANGE}` },
  { name: 'MTL-FLW-002', fixture: 'MTL-FLW-002', harvestOn: null, testedOn: '2026-08-31', reportOn: null,
    row: ago(44, 'Aug 31, 2026 · 44 days ago'), moisture: NO_NUMBER, water: NO_NUMBER },
  { name: 'MCL-FLW-001', fixture: 'MCL-FLW-001', harvestOn: null, testedOn: '2024-11-08', reportOn: null,
    row: ago(705, 'Nov 8, 2024 · 705 days ago'), moisture: NO_NUMBER, water: NO_NUMBER },
  { name: 'TerpLife_GrpeBblGm_flower', fixture: 'TerpLife_GrpeBblGm_flower', harvestOn: null, testedOn: null, reportOn: '2025-11-17',
    row: ['Report dated', 'Nov 17, 2025 · 331 days ago'], moisture: NO_NUMBER, water: `0.49 — below ${RANGE}` },
  { name: 'Method_DulceDeUva_flower without its sign-off, no date', fixture: 'Method_DulceDeUva_flower:unsigned', harvestOn: null, testedOn: null, reportOn: null,
    row: UNKNOWN },
  { name: 'KAY-FLW-001 with a harvest day alone', fixture: 'KAY-FLW-001', set: { testedOn: null }, harvest: HARVEST, row: UNKNOWN },
  { name: 'KAY-FLW-001 with a test date that is not a day', fixture: 'KAY-FLW-001', set: { testedOn: '2026-02-30' }, harvest: HARVEST, row: UNKNOWN },
  { name: 'MTL-FLW-002 with a report day too', fixture: 'MTL-FLW-002', set: { reportOn: '2026-09-02' },
    row: ago(44, 'Aug 31, 2026 · 44 days ago') },
  { name: `MTL-FLW-002 tested ${FRESH_REPORT_DAYS - 1} days ago, the last fresh day`, fixture: 'MTL-FLW-002', set: { testedOn: isoBack(FRESH_REPORT_DAYS - 1) },
    row: rowBack(FRESH_REPORT_DAYS - 1) },
  { name: `MTL-FLW-002 tested ${FRESH_REPORT_DAYS} days ago, the first with no label`, fixture: 'MTL-FLW-002', set: { testedOn: isoBack(FRESH_REPORT_DAYS) },
    row: rowBack(FRESH_REPORT_DAYS) },
  { name: 'MTL-FLW-002 with a recent report day and no test date: never fresh', fixture: 'MTL-FLW-002', set: { testedOn: null, reportOn: '2026-10-04' },
    row: ['Report dated', 'Oct 4, 2026 · 10 days ago'] },
  { name: 'MTL-FLW-002 tested today', fixture: 'MTL-FLW-002', set: { testedOn: '2026-10-14' },
    row: ['Tested', 'Oct 14, 2026 · today Fresh'] },
  { name: 'MTL-FLW-002 tested yesterday', fixture: 'MTL-FLW-002', set: { testedOn: '2026-10-13' },
    row: ['Tested', 'Oct 13, 2026 · 1 day ago Fresh'] },
  { name: 'MTL-FLW-002 tested on the UTC today', fixture: 'MTL-FLW-002', set: { testedOn: '2026-10-15' },
    row: ['Tested', 'Oct 15, 2026 Fresh'] }
];
const FILES = [FIXTURES.plain, FIXTURES.warned, NOVEL_BASE, FIXTURES.refused,
  ...new Set([...FRESHNESS, ...DATED].map(c => c.fixture.split(':')[0]))];
/* The card's one novelty sentence, as js/nose.*.js publishes it (s7). */
const NOVELTY_LINE = 'NOSE hasn\'t seen this lab\'s layout before — check the top three against the report.';

/* A run that stops on a promise nothing keeps alive exits 0 quietly.
 * Only reaching the end counts. */
let finished = false;
process.on('exit', code => {
  if (!finished && code === 0) {
    process.stderr.write('input-paths: stopped before the last check - NOT clean\n');
    process.exitCode = 1;
  }
});

let failures = 0;
let ENGINE = null;   // the engine running now; set by the loop below
function check(name, ok, detail) {
  if (ENGINE) name = `${ENGINE}: ${name}`;
  /* check(name, got, want) with two arrays compares them. Until 2026-12-14 an array in the second place
     was always truthy, so those calls could not fail. */
  if (Array.isArray(ok) && Array.isArray(detail)) {
    const got = JSON.stringify(ok), want = JSON.stringify(detail);
    ok = got === want;
    detail = ok ? '' : `got  ${got}\n      want ${want}`;
  }
  if (ok) { console.log(`ok    ${name}`); return; }
  failures++;
  console.log(`FAIL  ${name}${detail ? `\n      ${detail}` : ''}`);
}

/* --- what the test needs before it can say anything ----------------------- */

function loadPlaywright() {
  for (const id of ['playwright', '@playwright/test']) {
    try { return require(id); } catch {}
  }
  try {   // npm install -g playwright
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
for (const id of FILES) {
  if (!fs.existsSync(path.join(EXTRACTED, `${id}.txt`))) {
    console.error(`FAIL: ${path.relative(ROOT, EXTRACTED)}/${id}.txt is missing - run: node test/extract-dump.js`);
    process.exit(1);
  }
}

/* --- the real handler, in this process ------------------------------------ */

delete process.env.NOSE_DB_URL;
delete process.env.NOSE_DB_ADMIN_URL;
const Module = require('module');
function install(file, exports) {
  const m = new Module(file);
  m.filename = file;
  m.loaded = true;
  m.exports = exports;
  require.cache[file] = m;
}
let fixtureText = '';
install(path.join(FN, 'lib/extract-text.js'), {
  extractCoaText: async () => ({ text: fixtureText, pages: 1 }),
  itemsToLines: () => { throw new Error('not used by the handler'); }
});
install(path.join(FN, 'lib/extract-guard.js'), { extractCoaTextGuarded: async () => ({ text: fixtureText, pages: 1 }) });
require(path.join(FN, 'lib/version.js')).pin({ parserVersion: 'dev', extractorVersion: 'dev', deployContext: 'dev' });
/* coa.js is one default export taking a Request, since 2026-10-16, in ES
   module syntax in a CommonJS package, as every other function is; Netlify's
   esbuild bundler compiles it. Node has to be told, so a one-file hook loads
   it as a module, as b2b-catalog-test loads b2b-catalog.js. Its lib/ imports
   are the CommonJS modules above, the extractor's stand-in included - and
   netlify/lib/http.js, an ES module too, which it imports for its replies
   since 2026-10-16, is loaded as a module with it. */
const COA_URL = pathToFileURL(path.join(FN, 'coa.js')).href;
const HTTP_URL = pathToFileURL(path.join(FN, '..', 'lib', 'http.js')).href;
Module.register('data:text/javascript,' + encodeURIComponent(`
  export async function load(url, context, next) {
    if (url === ${JSON.stringify(COA_URL)} || url === ${JSON.stringify(HTTP_URL)}) {
      const r = await next(url, { ...context, format: 'module' });
      return { ...r, format: 'module', shortCircuit: true };
    }
    return next(url, context);
  }`));
const coa = (await import(COA_URL)).default;
const { _novelty: NOVELTY } = require(path.join(FN, 'lib/parse-coa.js'));
const PDF = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(1024, 0x20)]);

/* A fixture's extracted text; for the novelty case, NOVEL_BASE's with the
   unseen heading after the line that opens its first terpene section. */
function textOf(fixture) {
  /* "<name>:unsigned" is that fixture's text with its "Lab Director" line taken
     out, the one row Method's finish day is read from: a report with no date
     at all, which no accepted fixture is since 2026-11-24 (Method_DulceDeUva_flower
     reads 2024-10-21). */
  if (fixture.endsWith(':unsigned')) {
    return fs.readFileSync(path.join(EXTRACTED, `${fixture.slice(0, -':unsigned'.length)}.txt`), 'utf8')
      .split('\n').filter(l => l.trim() !== 'Lab Director').join('\n');
  }
  if (fixture !== FIXTURES.novel) return fs.readFileSync(path.join(EXTRACTED, `${fixture}.txt`), 'utf8');
  const lines = fs.readFileSync(path.join(EXTRACTED, `${NOVEL_BASE}.txt`), 'utf8').split('\n');
  const at = lines.findIndex(l => NOVELTY.NOVELTY_SECTION_OPEN.test(l.trim()));
  if (at < 0) throw new Error(`${NOVEL_BASE} has no terpene section to add a heading to`);
  return [...lines.slice(0, at + 1), UNSEEN_HEADING, ...lines.slice(at + 1)].join('\n');
}

/* The handler's reply to `body`, the report being the fixture's text, as
   { statusCode, headers, body }. Only the PDF download is replaced, and only
   while the handler runs. */
async function handlerReply(fixture, body) {
  fixtureText = textOf(fixture);
  const saved = globalThis.fetch;
  globalThis.fetch = async () => new Response(PDF, { status: 200, headers: { 'content-type': 'application/pdf' } });
  try {
    const res = await coa(new Request('https://nose-app.com/.netlify/functions/coa',
                                      { method: 'POST', headers: { 'content-type': 'application/json' }, body }));
    return { statusCode: res.status, headers: Object.fromEntries(res.headers), body: await res.text() };
  }
  finally { globalThis.fetch = saved; }
}

/* The fixtures carry what the checks below rely on - or the checks would
   pass without testing anything. */
{
  const body = JSON.stringify({ url: LINK_URL });
  const r = {};
  for (const [k, id] of [...Object.entries(FIXTURES), ['base', NOVEL_BASE]]) {
    const reply = await handlerReply(id, body);
    r[k] = { status: reply.statusCode, data: JSON.parse(reply.body) };
  }
  check(`the handler reads ${FIXTURES.plain}: 4.124, no warning, no novelty`,
    r.plain.status === 200 && r.plain.data.totalTerpenes === 4.124 && !r.plain.data.warnings.length && !r.plain.data.novelty.length,
    JSON.stringify(r.plain.data).slice(0, 200));
  check(`the handler reads ${FIXTURES.warned} with a warning and no novelty`,
    r.warned.status === 200 && r.warned.data.warnings.length > 0 && !r.warned.data.novelty.length);
  check(`the handler reads ${NOVEL_BASE} with no novelty, nothing unmapped and no warning - a known layout`,
    r.base.status === 200 && r.base.data.usable === true && !r.base.data.novelty.length && !r.base.data.unmapped.length
      && !r.base.data.warnings.length,
    JSON.stringify({ novelty: r.base.data.novelty, unmapped: r.base.data.unmapped, warnings: r.base.data.warnings }));
  check(`the handler reads ${FIXTURES.novel} with that heading as its one novelty note, and ${NOVEL_BASE}'s values`,
    r.novel.status === 200 && r.novel.data.usable === true && !r.novel.data.warnings.length
      && JSON.stringify(r.novel.data.novelty) === JSON.stringify([`heading not known: "${UNSEEN_HEADING}"`])
      && r.novel.data.totalTerpenes === r.base.data.totalTerpenes
      && JSON.stringify(r.novel.data.terps) === JSON.stringify(r.base.data.terps),
    JSON.stringify({ novelty: r.novel.data.novelty, totalTerpenes: r.novel.data.totalTerpenes }));
  check(`the handler refuses ${FIXTURES.refused}, with reasons`,
    r.refused.status === 422 && Array.isArray(r.refused.data.reasons) && r.refused.data.reasons.length > 0);
  for (const c of FRESHNESS) {
    if (c.set) continue;
    const reply = await handlerReply(c.fixture, body);
    const data = JSON.parse(reply.body);
    check(`the handler reads ${c.fixture} as flower, water activity ${c.aw === null ? 'none' : c.aw}`,
      reply.statusCode === 200 && data.usable === true && data.freshnessApplies === true && data.waterActivity === c.aw,
      JSON.stringify({ status: reply.statusCode, freshnessApplies: data.freshnessApplies, waterActivity: data.waterActivity, moisture: data.moisture }));
  }
  for (const c of DATED) {
    if (c.set) continue;
    const reply = await handlerReply(c.fixture, body);
    const data = JSON.parse(reply.body);
    check(`the handler's reply for ${c.fixture} carries harvestOn ${c.harvestOn}, testedOn ${c.testedOn} and reportOn ${c.reportOn}`,
      reply.statusCode === 200 && data.usable === true && data.harvestOn === c.harvestOn && data.testedOn === c.testedOn
        && data.reportOn === c.reportOn,
      JSON.stringify({ status: reply.statusCode, harvestOn: data.harvestOn, testedOn: data.testedOn, reportOn: data.reportOn }));
  }
}

/* --- the site, served as Netlify serves it -------------------------------- */

/* dist/, the folder Netlify publishes since 2026-12-02 (scripts/make-dist.js):
   what is served here is what ships, its _headers among it. */
const DIST = path.join(ROOT, 'dist');
if (!fs.existsSync(path.join(DIST, 'app.html'))) { console.error('FAIL: dist/ has no app.html - run: bash build.sh'); process.exit(1); }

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
const HEADERS = siteHeaders();
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.webp': 'image/webp', '.avif': 'image/avif', '.json': 'application/json', '.xml': 'application/xml',
  '.txt': 'text/plain; charset=utf-8' };

const server = http.createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  if (p === '/app' || p === '/app/') p = '/app.html';            // _redirects: 200 rewrite
  if (p.endsWith('/')) p += 'index.html';
  const file = path.normalize(path.join(DIST, p));
  const ok = (req.method === 'GET' || req.method === 'HEAD') && file.startsWith(DIST + path.sep)
    && fs.existsSync(file) && fs.statSync(file).isFile();
  if (!ok) { res.writeHead(404, HEADERS); res.end(); return; }
  res.writeHead(200, { ...HEADERS, 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
  res.end(req.method === 'HEAD' ? undefined : fs.readFileSync(file));
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const BASE = `http://127.0.0.1:${server.address().port}`;

/* --- a camera that sees the QR code --------------------------------------- */

/* coa-link.png as grey pixels (8-bit greyscale, not interlaced). */
function greyPixels(file) {
  const buf = fs.readFileSync(file);
  let pos = 8, width = 0, height = 0;
  const idat = [];
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos), type = buf.toString('latin1', pos + 4, pos + 8);
    const data = buf.subarray(pos + 8, pos + 8 + len);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0); height = data.readUInt32BE(4);
      if (data[8] !== 8 || data[9] !== 0 || data[12] !== 0) throw new Error('coa-link.png must be 8-bit greyscale, not interlaced');
    }
    if (type === 'IDAT') idat.push(data);
    pos += 12 + len;
  }
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const px = Buffer.alloc(width * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (width + 1)];
    for (let x = 0; x < width; x++) {
      const a = x ? px[y * width + x - 1] : 0, b = y ? px[(y - 1) * width + x] : 0;
      const c = x && y ? px[(y - 1) * width + x - 1] : 0;
      let v = raw[y * (width + 1) + 1 + x];
      if (filter === 1) v += a;
      else if (filter === 2) v += b;
      else if (filter === 3) v += (a + b) >> 1;
      else if (filter === 4) {
        const q = a + b - c, pa = Math.abs(q - a), pb = Math.abs(q - b), pc = Math.abs(q - c);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      px[y * width + x] = v & 255;
    }
  }
  return { width, height, px };
}

/* One 640x480 frame, the code in the middle, as a Y4M file: Chromium's fake
   camera plays it in a loop. */
function writeCameraFile(file, { width, height, px }) {
  const W = 640, H = 480;
  const luma = Buffer.alloc(W * H, 255);
  const ox = (W - width) >> 1, oy = (H - height) >> 1;
  for (let y = 0; y < height; y++) px.copy(luma, (oy + y) * W + ox, y * width, (y + 1) * width);
  const chroma = Buffer.alloc((W / 2) * (H / 2), 128);
  fs.writeFileSync(file, Buffer.concat([Buffer.from(`YUV4MPEG2 W${W} H${H} F15:1 Ip A1:1 C420jpeg\nFRAME\n`), luma, chroma, chroma]));
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nose-input-paths-'));
const camera = path.join(tmp, 'qr.y4m');
writeCameraFile(camera, greyPixels(QR_PNG));

/* --- the browser ----------------------------------------------------------- */

/* Every case runs in Chromium, WebKit (Safari's engine) and Firefox in turn,
   since 2026-11-14 (PARSER-HANDOFF s13, "WebKit and Firefox in the tests").
   Only Chromium can play a file as a fake camera, so in the other two the two
   camera cases take the same steps with "Choose QR image", and say so.
   Playwright's Windows WebKit build behaves unlike Safari (see
   b2b-widget-test), so on Windows WebKit is left out, and said so; GitHub's
   runner and the Codespace, both Linux, run all three. NOSE_ENGINES=firefox
   (say) runs fewer, by hand. */
const ALL_ENGINES = process.platform === 'win32' ? ['chromium', 'firefox'] : ['chromium', 'webkit', 'firefox'];
if (process.platform === 'win32' && !process.env.NOSE_ENGINES) console.log('note  WebKit is not run on Windows: Playwright\'s Windows build behaves unlike Safari. GitHub and the Codespace run it.');
const ENGINES = (process.env.NOSE_ENGINES || ALL_ENGINES.join(',')).split(',').filter(Boolean);
const ran = [];
let browser = null;
/* Playwright hands a route WebKit's sendBeacon request with an empty body
   (seen on Linux, 2026-11-14), so a vote's body could not be read there. Each
   context gets this recorder, which keeps the text of every beacon the page
   sends; a route that finds no body takes the newest recorded one. It records
   and passes the call on unchanged: the page still sends by sendBeacon. */
const BEACON_RECORDER = () => {
  window.__beacons = [];
  const send = navigator.sendBeacon && navigator.sendBeacon.bind(navigator);
  if (!send) return;
  navigator.sendBeacon = (url, data) => {
    const keep = t => window.__beacons.push([String(url), t]);
    if (data instanceof Blob) data.text().then(keep); else keep(String(data));
    return send(url, data);
  };
};
async function bodyOf(page, request) {
  const posted = request.postData();
  if (posted) return posted;
  /* WebKit gives a beacon's request no body, so the page's copy is read:
     oldest first, and taken off, so each POST reads its own. Until 2026-11-19
     the newest copy was read, which was the vote before whenever this one's
     copy was not yet kept (CI's WebKit, two votes on different jars). */
  for (let i = 0; i < 40; i++) {
    const got = await page.evaluate(u => { const i = window.__beacons.findIndex(x => x[0].endsWith(u)); return i < 0 ? null : window.__beacons.splice(i, 1)[0][1]; }, new URL(request.url()).pathname);
    if (got) return got;
    await new Promise(r => setTimeout(r, 25));
  }
  return '';
}
const pageErrors = [];
const sent = [];        // the url each POST to the handler carried
const queue = [];       // the fixture the next POST reads
let last = null;        // the handler's last reply: { fixture, data }

try {
for (const engine of ENGINES) {
ENGINE = engine;
const CAMERA = engine === 'chromium';
if (!CAMERA) console.log(`note  ${engine}: no fake camera in this engine, so the two camera cases use "Choose QR image" instead`);
pageErrors.length = 0; sent.length = 0; queue.length = 0; last = null;
browser = await playwright[engine].launch(CAMERA
  ? { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', `--use-file-for-fake-video-capture=${camera}`] }
  : {});
try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: TIME_ZONE });
  await context.addInitScript(BEACON_RECORDER);
  if (CAMERA) await context.grantPermissions(['camera'], { origin: BASE });
  const page = await context.newPage();
  page.setDefaultTimeout(ENGINE === 'chromium' ? 8000 : 15000);   // a cold Firefox or WebKit is slower over its first page
  page.on('pageerror', e => pageErrors.push(e.message));

  await page.route('**/api/coa', async route => {
    const body = route.request().postData() || '';
    let url = null;
    try { url = JSON.parse(body).url; } catch {}
    sent.push(url);
    const next = queue.shift();
    if (!next) {
      await route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"input-paths-test: no reply was expected"}' });
      return;
    }
    /* A name is a fixture; a freshness case may also change fields of its
       real reply ({ name, fixture, set }). */
    const fixture = typeof next === 'string' ? next : next.fixture;
    const reply = await handlerReply(fixture, body);
    const data = JSON.parse(reply.body);
    if (typeof next !== 'string' && next.set) Object.assign(data, next.set);
    const sentBody = typeof next !== 'string' && next.set ? JSON.stringify(data) : reply.body;
    last = { fixture: typeof next === 'string' ? next : next.name, data };
    await route.fulfill({ status: reply.statusCode, headers: reply.headers, body: sentBody });
  });

  const text = async sel => ((await page.locator(sel).textContent()) || '').trim();
  const visible = sel => page.isVisible(sel);
  const panelOf = () => page.evaluate(() => {
    const card = document.getElementById('coaConfirm');
    const panel = card && card.closest('[role="tabpanel"]');
    return panel ? `#${panel.id}${panel.hidden ? ' (hidden)' : ''}` : 'no panel';
  });
  async function messageMatches(id, re, timeout = 10000) {
    try {
      await page.waitForFunction(([id, src]) => {
        const n = document.getElementById(id);
        return !!n && !n.hidden && new RegExp(src).test(n.textContent.trim());
      }, [id, re.source], { timeout });
      return true;
    } catch { return false; }
  }
  const READ = /read\. Check the values below, then compare or add the jar\.$/;
  const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  /* The card after a usable reply: where it is, what it says, and the lines
     that depend on the reply. */
  async function cardChecks(where, panelId, messageId, fixture) {
    if (!last || last.fixture !== fixture) {
      check(`${where}: the handler's reply for ${fixture} reached the page`, false,
        `the message says "${await text(`#${messageId}`)}"; requests so far ${JSON.stringify(sent)}`);
      return false;
    }
    const data = last.data;
    const shown = await page.waitForSelector('#coaConfirm', { state: 'visible', timeout: 3000 }).then(() => true, () => false);
    check(`${where}: the card is visible after ${fixture} is read`, shown,
      shown ? '' : `the message says "${await text(`#${messageId}`)}", and the card is in ${await panelOf()}`);
    check(`${where}: the card is in the panel with the message`, (await panelOf()) === `#${panelId}`, `found in ${await panelOf()}`);
    check(`${where}: the message is "${data.lab} read. Check the values below, then compare or add the jar."`,
      (await text(`#${messageId}`)) === `${data.lab} read. Check the values below, then compare or add the jar.`, `it says "${await text(`#${messageId}`)}"`);

    const known = await page.evaluate(() => Object.keys(window.NoseMatch.TERPENES));
    const want = Object.entries(data.terps).filter(([k]) => known.includes(k)).sort((a, b) => b[1] - a[1]);
    const rows = await page.$$eval('#coaConfirmRows input[data-key]', ins => ins.map(i => [i.dataset.key, Number(i.value)]));
    check(`${where}: the card lists ${want.length} rows, the report's values, highest first`,
      JSON.stringify(rows) === JSON.stringify(want), `rows ${JSON.stringify(rows)}\n      want ${JSON.stringify(want)}`);
    const total = await page.evaluate(() => {
      const dt = [...document.querySelectorAll('#coaConfirmMeta dt')].find(d => d.textContent === 'Total terpenes');
      return dt && dt.nextElementSibling ? dt.nextElementSibling.textContent : null;
    });
    check(`${where}: the card gives total terpenes as ${data.totalTerpenes}%`,
      total === `${data.totalTerpenes}% — intensity, not shape`, `it gives ${JSON.stringify(total)}`);

    const warned = await visible('#coaConfirmWarnings');
    if (data.warnings.length) {
      check(`${where}: the warnings line shows ${fixture}'s warning`,
        warned && (await text('#coaConfirmWarnings')) === data.warnings.join(' '));
    } else {
      check(`${where}: no warnings line for ${fixture}, which has none`, !warned);
    }
    const novel = await visible('#coaConfirmNovelty');
    if (data.usable === true && data.novelty.length) {
      check(`${where}: the novelty line shows for ${fixture}`, novel && (await text('#coaConfirmNovelty')) === NOVELTY_LINE);
    } else {
      check(`${where}: no novelty line for ${fixture}, which has none`, !novel);
    }
    return shown;
  }

  /* "Add to my palate": the jar is saved, and the palate is every saved jar,
     so `result` names the saved jars against the jar being compared. */
  async function useJar(where, messageId, name, result) {
    if (!await visible('#coaConfirmAccept')) {
      check(`${where}: "Add to my palate" adds the jar`, false, 'the button is not visible');
      return;
    }
    await page.fill('#coaConfirmName', name);
    await page.click('#coaConfirmAccept');
    const said = await messageMatches(messageId, new RegExp(`^${esc(name)} was added to your palate and saved in this browser\\.$`));
    const saved = await page.$$eval('#savedPalateList .saved-item-name', ns => ns.map(n => n.textContent));
    check(`${where}: "Add to my palate" saves the jar and closes the card`, said && saved.includes(name) && !(await visible('#coaConfirm')),
      `message "${await text(`#${messageId}`)}", saved ${JSON.stringify(saved)}`);
    check(`${where}: then the result reads "${result}"`, (await text('#resultNames')) === result, `it reads "${await text('#resultNames')}"`);
    check(`${where}: the message is in view once the card closes, under the header`, await messageInView(messageId), await whereIs(`#${messageId}`));
  }

  /* After the card closes the page is shorter; until 2026-11-19 the view was
     left near the footer. 65px is the sticky header. */
  const messageInView = id => page.waitForFunction(id => {
    const r = document.getElementById(id).getBoundingClientRect(); return r.top >= 65 && r.bottom <= innerHeight;
  }, id, { timeout: 3000 }).then(() => true, () => false);
  const whereIs = sel => page.evaluate(sel => { const r = document.querySelector(sel).getBoundingClientRect();
    return `${sel} at ${Math.round(r.top)}-${Math.round(r.bottom)} of ${innerHeight}, focus on ${document.activeElement && (document.activeElement.id || document.activeElement.tagName)}`; }, sel);

  /* "Compare with my palate": the jar is the new jar, and nothing is saved;
     the page goes to the result, its heading focused, its bars under the jar's name. */
  async function compareJar(where, messageId, name, result) {
    if (!await visible('#coaConfirmCompare')) {
      check(`${where}: "Compare with my palate" compares the jar`, false, 'the button is not visible');
      return;
    }
    const before = await page.$$eval('#savedPalateList .saved-item-name', ns => ns.map(n => n.textContent));
    await page.fill('#coaConfirmName', name);
    await page.click('#coaConfirmCompare');
    const said = await messageMatches(messageId, new RegExp(`^${esc(name)} is the new jar, compared with your palate below\\.$`));
    const saved = await page.$$eval('#savedPalateList .saved-item-name', ns => ns.map(n => n.textContent));
    check(`${where}: "Compare with my palate" makes it the new jar, saves nothing and closes the card`,
      said && JSON.stringify(saved) === JSON.stringify(before) && !(await visible('#coaConfirm')) && (await text('#resultNames')) === result,
      `message "${await text(`#${messageId}`)}", saved ${JSON.stringify(saved)}, result "${await text('#resultNames')}"`);
    const landed = await page.waitForFunction(() => {
      const head = document.getElementById('resultTitle'), top = head.getBoundingClientRect().top;
      return document.activeElement === head && top >= 65 && top < innerHeight * 0.75;
    }, null, { timeout: 3000 }).then(() => true, () => false);
    check(`${where}: then the page is at the result - "Aroma similarity" under the header and focused - and the jar's name is over its bars`,
      landed && (await text('#resultCandidateLabel')) === name, `${await whereIs('#resultTitle')}, label "${await text('#resultCandidateLabel')}"`);
  }

  async function discard(where, messageId) {
    if (!await visible('#coaConfirmCancel')) {
      check(`${where}: "Discard" closes the card`, false, 'the button is not visible');
      return;
    }
    await page.click('#coaConfirmCancel');
    const said = await messageMatches(messageId, /^Discarded\. Nothing was added to your palate\.$/);
    check(`${where}: "Discard" closes the card and adds nothing`, said && !(await visible('#coaConfirm')));
    check(`${where}: the message is in view once the card closes, under the header`, await messageInView(messageId), await whereIs(`#${messageId}`));
  }

  await page.goto(`${BASE}/app`);
  await page.click('.ag-yes');                 // the age gate, answered as a person answers it
  await page.waitForSelector('#palateSamples .sample-chip', { state: 'attached' });
  check('the matcher opens on Scan QR, its panel shown, the camera off and its button "Start camera" (since 2026-11-17)',
    ...(got => [JSON.stringify(got) === JSON.stringify(['true', true, false, 'Start camera', false]), JSON.stringify(got)])(
      [await page.getAttribute('#scanTab', 'aria-selected'), await page.isVisible('#scanPanel'), await page.isVisible('#samplePanel'),
       (await page.textContent('#startScannerButton')).trim(), await page.isDisabled('#startScannerButton')]));

  /* Scanning is the main way in (since 2026-12-29): its button spans the row
     over the other three, larger, at a desktop and two phone widths. */
  for (const width of [1280, 390, 320]) {
    const size = page.viewportSize();
    await page.setViewportSize({ width, height: 900 });
    const [scan, ...rest] = await page.$$eval('[role="tab"]', ts => ts.map(x => { const r = x.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, h: r.height, w: r.width, fits: x.scrollWidth <= x.clientWidth }; }));
    check(`the scan button at ${width}px: across the top, over COA link, Manual and Samples in one row, and larger; each at least 44px tall, no label cut off`,
      rest.length === 3 && rest.every(r => r.top >= scan.bottom && r.top === rest[0].top && r.h >= 44 && r.fits && scan.h > 1.5 * r.h && scan.w > 2.5 * r.w)
        && scan.left === rest[0].left && Math.abs(scan.right - rest[2].right) < 1 && scan.fits, JSON.stringify([scan, ...rest]));
    if (size) await page.setViewportSize(size);
  }

  /* ---- Scan QR, by camera ------------------------------------------------ */
  queue.push(FIXTURES.plain);
  if (CAMERA) await page.click('#scanTab');    // starts the camera; the fake one shows the code
  else { await page.click('#scanTab'); await page.setInputFiles('#qrImageFile', QR_PNG); }
  check('Scan QR (camera): the code is read and its address sent',
    await messageMatches('scannerMessage', READ, 20000) && sent.at(-1) === QR_URL,
    `message "${await text('#scannerMessage')}", sent ${JSON.stringify(sent)}`);
  await cardChecks('Scan QR (camera)', 'scanPanel', 'scannerMessage', FIXTURES.plain);
  await compareJar('Scan QR (camera)', 'scannerMessage', 'Input paths camera jar', 'Lemon Tart Pucker compared with Input paths camera jar');

  /* ---- Scan QR, by "Choose QR image" ------------------------------------- */
  queue.push(FIXTURES.warned);
  await page.setInputFiles('#qrImageFile', QR_PNG);
  check('Scan QR (image): the code is read and its address sent',
    await messageMatches('scannerMessage', READ) && sent.at(-1) === QR_URL,
    `message "${await text('#scannerMessage')}", sent ${JSON.stringify(sent)}`);
  await cardChecks('Scan QR (image)', 'scanPanel', 'scannerMessage', FIXTURES.warned);
  await discard('Scan QR (image)', 'scannerMessage');

  queue.push(FIXTURES.novel);
  await page.setInputFiles('#qrImageFile', QR_PNG);
  await messageMatches('scannerMessage', READ);
  await cardChecks('Scan QR (image)', 'scanPanel', 'scannerMessage', FIXTURES.novel);
  await useJar('Scan QR (image)', 'scannerMessage', 'Input paths image jar', 'Input paths image jar compared with Input paths camera jar');

  /* ---- COA link ------------------------------------------------------------ */
  async function readLink(fixture) {
    queue.push(fixture);
    await page.fill('#coaUrl', LINK_URL);
    await page.click('#validateUrlButton');
  }
  await page.click('#urlTab');
  await readLink(FIXTURES.plain);
  check('COA link: the link is read and sent', await messageMatches('urlMessage', READ) && sent.at(-1) === LINK_URL,
    `message "${await text('#urlMessage')}", sent ${JSON.stringify(sent.at(-1))}`);
  const linkShown = await cardChecks('COA link', 'urlPanel', 'urlMessage', FIXTURES.plain);

  await page.click('#sampleTab');
  const away = await visible('#coaConfirm');
  await page.click('#urlTab');
  const back = await visible('#coaConfirm');
  check('COA link: the card hides with its tab, and is there again on return', linkShown && !away && back,
    `visible: before ${linkShown}, on Samples ${away}, back on COA link ${back}`);
  await useJar('COA link', 'urlMessage', 'Input paths link jar', 'Input paths image jar + Input paths link jar compared with Input paths camera jar');

  await readLink(FIXTURES.warned);
  await messageMatches('urlMessage', READ);
  await cardChecks('COA link', 'urlPanel', 'urlMessage', FIXTURES.warned);
  await discard('COA link', 'urlMessage');

  await readLink(FIXTURES.novel);
  await messageMatches('urlMessage', READ);
  await cardChecks('COA link', 'urlPanel', 'urlMessage', FIXTURES.novel);

  /* ---- the card follows the next request ---------------------------------- */
  queue.push(FIXTURES.plain);
  await page.click('#scanTab');                // the camera reads the code again
  if (!CAMERA) await page.setInputFiles('#qrImageFile', QR_PNG);
  await messageMatches('scannerMessage', READ, 20000);
  const moved = await page.waitForSelector('#coaConfirm', { state: 'visible', timeout: 3000 }).then(() => true, () => false);
  check('Scan QR after COA link: the new card shows in the Scan QR panel',
    moved && (await panelOf()) === '#scanPanel', `card in ${await panelOf()}`);
  check('...and the COA link panel no longer holds it',
    await page.evaluate(() => !document.getElementById('urlPanel').contains(document.getElementById('coaConfirm'))));
  await page.click('#urlTab');
  check('...nor its message: the COA link tab no longer says "Check the values below" over nothing (since 2026-11-17)',
    !(await visible('#urlMessage')), `the COA link tab says "${await text('#urlMessage')}"`);

  /* ---- a refused report ---------------------------------------------------- */
  await page.click('#urlTab');
  await readLink(FIXTURES.refused);
  const refused = await messageMatches('urlMessage', /^That report could not be read reliably\. /);
  const reasons = last && last.fixture === FIXTURES.refused && Array.isArray(last.data.reasons) ? last.data.reasons : [];
  check('COA link: a refused report shows its reasons and no card',
    refused && reasons.length > 0 && (await text('#urlMessage')).includes(reasons[0]) && !(await visible('#coaConfirm')),
    `message "${await text('#urlMessage')}"`);

  /* ---- moisture and water activity, on flower ------------------------------ */
  const metaRow = label => page.evaluate(label => {
    const dts = [...document.querySelectorAll('#coaConfirmMeta dt')].filter(d => d.textContent === label);
    return dts.length === 1 && dts[0].nextElementSibling ? dts[0].nextElementSibling.textContent : `${dts.length} rows`;
  }, label);
  if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
  /* the card from its title to the line above "Jar name", scrolled clear of
     the sticky site header - twice, as the header changes on scroll */
  async function shoot(name) {
    const settle = () => page.evaluate(() => {
      const card = document.getElementById('coaConfirm');
      const header = document.querySelector('.site-header');
      window.scrollBy({ top: card.getBoundingClientRect().top - (header ? header.getBoundingClientRect().bottom : 0) - 16, behavior: 'instant' });
    });
    for (let i = 0; i < 2; i++) { await settle(); await page.waitForTimeout(500); }
    const clip = await page.evaluate(() => {
      const top = document.getElementById('coaConfirm').getBoundingClientRect();
      const end = document.querySelector('label[for="coaConfirmName"]').getBoundingClientRect();
      return { x: top.left, y: top.top, width: top.width, height: end.top - top.top };
    });
    await page.screenshot({ path: path.join(SHOTS, `${name.replace(/[^A-Za-z0-9.-]+/g, '-')}.png`), clip });
  }
  /* every link in a row's cell, as the page holds it */
  const rowLinks = label => page.evaluate(label => {
    const dts = [...document.querySelectorAll('#coaConfirmMeta dt')].filter(d => d.textContent === label);
    const dd = dts.length === 1 ? dts[0].nextElementSibling : null;
    return dd ? [...dd.querySelectorAll('a')].map(a => ({ href: a.getAttribute('href'), target: a.target, rel: a.rel, text: a.textContent, label: a.getAttribute('aria-label') }))
      : `${dts.length} rows`;
  }, label);
  const guide = await fetch(BASE + DRIER);
  const guideHtml = await guide.text();
  check(`the guide the Water activity row links to is served at ${DRIER}, with its heading`,
    guide.status === 200 && guideHtml.includes(DRIER_H1), `status ${guide.status}`);
  for (const c of FRESHNESS) {
    await readLink(c);
    await messageMatches('urlMessage', READ);
    const shown = await cardChecks(`COA link, ${c.name}`, 'urlPanel', 'urlMessage', c.name);
    const moisture = await metaRow('Moisture');
    check(`COA link, ${c.name}: Moisture reads "${c.moisture}"`, shown && moisture === c.moisture, `it reads ${JSON.stringify(moisture)}`);
    const water = await metaRow('Water activity');
    check(`COA link, ${c.name}: Water activity reads "${c.water}"`, shown && water === c.water, `it reads ${JSON.stringify(water)}`);
    const words = c.water === NO_NUMBER ? NO_NUMBER : RANGE;
    const links = await rowLinks('Water activity');
    check(`COA link, ${c.name}: Water activity's "${words}" links to ${DRIER}, in a new tab, rel="noopener", named "${words}, opens in a new tab"`,
      shown && JSON.stringify(links) === JSON.stringify([{ href: DRIER, target: '_blank', rel: 'noopener', text: words, label: `${words}, opens in a new tab` }]),
      `links ${JSON.stringify(links)}`);
    check(`COA link, ${c.name}: that is the card's only link - Moisture and every other row have none`,
      shown && JSON.stringify(await rowLinks('Moisture')) === '[]'
        && (await page.evaluate(() => document.querySelectorAll('#coaConfirmMeta a').length)) === 1,
      `Moisture's links ${JSON.stringify(await rowLinks('Moisture'))}`);
    if (SHOTS && shown) await shoot(c.name);
    await discard(`COA link, ${c.name}`, 'urlMessage');
  }

  /* ---- the harvest, test or report day, and how long ago ------------------- */
  await page.clock.setFixedTime(FROZEN);
  check(`the page's clock reads ${FROZEN}, and its today is 2026-10-14 in ${TIME_ZONE}`,
    JSON.stringify(await page.evaluate(() => { const d = new Date(); return [d.toISOString(), d.getFullYear(), d.getMonth() + 1, d.getDate()]; })),
    JSON.stringify(['2026-10-15T02:30:00.000Z', 2026, 10, 14]));
  /* every row of the card, in order: its label, its value - the date row's
     value without the note under it - and whether a note is in it */
  const allRows = () => page.evaluate(() => [...document.querySelectorAll('#coaConfirmMeta dt')].map(dt => {
    const dd = dt.nextElementSibling;
    const note = dd && dd.querySelector('#coaConfirmAgeNote');
    return [dt.textContent, dd ? (note ? dd.textContent.slice(0, -note.textContent.length) : dd.textContent) : null, note ? note.textContent : null];
  }));
  for (const c of DATED) {
    await readLink(c);
    await messageMatches('urlMessage', READ);
    const shown = await cardChecks(`COA link, ${c.name}`, 'urlPanel', 'urlMessage', c.name);
    const data = last && last.data;
    const expected = [...(c.harvest ? [[...c.harvest, null]] : []), [...c.row, c.row === UNKNOWN ? null : AGE_NOTE]];
    const want = [['Strain as printed', data.strain || 'not stated', null], ['Batch', data.batch || 'not stated', null],
      ...expected,
      ['Lab ID', data.labId || 'not stated', null], ['Product', data.productClass || 'unknown', null],
      ['Total terpenes', `${data.totalTerpenes}% — intensity, not shape`, null]];
    if (c.moisture) want.push(['Moisture', c.moisture, null], ['Water activity', c.water, null]);
    const rows = await allRows();
    const at = rows.findIndex(r => r[0] === 'Batch') + 1;
    check(`COA link, ${c.name}: straight after Batch, ${expected.map(r => `"${r[0]}" reads "${r[1]}"`).join(', then ')}${expected.at(-1)[2] ? ', with the note under it' : ', no note'}`,
      shown && JSON.stringify(rows.slice(at, at + expected.length)) === JSON.stringify(expected)
        && rows.filter(r => ['Harvested', 'Report dated', 'Tested'].includes(r[0])).length === expected.length, `rows ${JSON.stringify(rows)}`);
    check(`COA link, ${c.name}: nothing on the card calls the report old`, !/older report/i.test(await text('#coaConfirm')));
    if (!c.set) {
      check(`COA link, ${c.name}: every row of the card, in order, as written out`,
        shown && JSON.stringify(rows) === JSON.stringify(want), `rows ${JSON.stringify(rows)}\n      want ${JSON.stringify(want)}`);
    }
    if (SHOTS && shown) await shoot(`date ${c.name}`);
    await discard(`COA link, ${c.name}`, 'urlMessage');
  }

  /* the result: when the compared jar was tested */
  const resultDates = async () => [await visible('#resultDate'), await text('#resultDate')];
  const DATED_RESULTS = ['MCL-FLW-001', 'MTL-FLW-002', 'TerpLife_GrpeBblGm_flower', 'Method_DulceDeUva_flower without its sign-off, no date'].map(name => {
    const c = DATED.find(x => x.name === name);
    return [name, [true, c.row === UNKNOWN ? 'Test date unknown for this jar' : c.row.join(' ')]];
  });
  for (const [name, want] of DATED_RESULTS) {
    await readLink(DATED.find(c => c.name === name));
    await messageMatches('urlMessage', READ);
    await page.waitForSelector('#coaConfirm', { state: 'visible' });
    await page.fill('#coaConfirmName', 'Dated jar');   // some of these reports print no strain
    await page.click('#coaConfirmCompare');
    check(`result, ${name}: "${want[1]}"`, await resultDates(), want);
    if (SHOTS) { await page.waitForTimeout(300); await page.locator('#fullResult').screenshot({ path: path.join(SHOTS, `result-${name.replace(/[^A-Za-z0-9.-]+/g, '-')}.png`) }); }
  }

  /* ---- Smell words on a vote (PARSER-HANDOFF s13, since 2026-10-14) -------- */
  /* The result panel's feedback block, after the jars added above: thirteen
     word buttons drawn from the bundle's SMELL_NOTES, reached in order by
     Tab and pressed by Space or Enter; a fourth word refused with a note; then
     two words and a vote, and the POST the vote sends, taken before it
     leaves the page. Its body must carry exactly those two slugs, in the
     list's order, and no other new field. */
  {
    const votes = [];
    await page.route('**/api/match-feedback', async route => {
      votes.push(await bodyOf(page, route.request()));
      await route.fulfill({ status: 204, body: '' });
    });
    await page.click('#sampleTab');
    await page.waitForSelector('#fullResult:not([hidden])');
    const btns = () => page.$$eval('#feedbackNotes .note-btn', bs => bs.map(b => [b.dataset.note, b.textContent.replace('✓', '').trim(),
      b.getAttribute('aria-pressed'), b.type, b.tabIndex, b.disabled]));
    const LIST = [['gas', 'Gas or fuel'], ['skunk', 'Skunk'], ['savory', 'Savory or garlic'], ['chemical', 'Chemical'], ['sweet', 'Sweet'],
      ['fruity', 'Fruity or tropical'], ['hay', 'Hay'], ['citrus', 'Citrus'], ['earthy', 'Earthy'], ['spice', 'Spice'], ['pine', 'Pine'],
      ['floral', 'Floral'], ['herbal', 'Herbal']];
    const first = await btns();
    check('smell words: thirteen toggle buttons, the prompt\'s words in its order, none pressed, each a button in the Tab order',
      JSON.stringify(first) === JSON.stringify(LIST.map(([s, l]) => [s, l, 'false', 'button', 0, false])), JSON.stringify(first));
    check('smell words: the question above them reads "What did you smell? Optional, up to three.", and names their group',
      (await text('#feedbackNotesQ')) === 'What did you smell? Optional, up to three.'
        && (await page.getAttribute('.match-feedback-notes', 'aria-labelledby')) === 'feedbackNotesQ'
        && (await page.getAttribute('.match-feedback-notes', 'role')) === 'group', await text('#feedbackNotesQ'));

    /* Keyboard: from the first word, Tab walks every word in order, then
       Matched; Space and Enter press one. */
    await page.focus('#feedbackNotes .note-btn >> nth=0');
    const walk = [await page.evaluate(() => document.activeElement.dataset.note)];
    for (let i = 0; i < LIST.length; i++) {
      await page.keyboard.press('Tab');
      walk.push(await page.evaluate(() => document.activeElement.dataset.note || document.activeElement.dataset.vote || document.activeElement.id));
    }
    check('smell words: Tab reaches each word in order, then Matched', JSON.stringify(walk) === JSON.stringify([...LIST.map(w => w[0]), 'up']), JSON.stringify(walk));
    const pressed = async () => (await btns()).filter(b => b[2] === 'true').map(b => b[0]);
    await page.focus('#feedbackNotes [data-note="gas"]');
    await page.keyboard.press('Space');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Enter');
    check('smell words: Space presses Gas or fuel, Enter presses Skunk', JSON.stringify(await pressed()) === '["gas","skunk"]', JSON.stringify(await pressed()));
    await page.keyboard.press('Space');
    check('smell words: pressed again, Skunk is unpicked', JSON.stringify(await pressed()) === '["gas"]', JSON.stringify(await pressed()));

    /* A fourth word is refused, with a short note; unpicking one clears it. */
    await page.click('#feedbackNotes [data-note="pine"]');
    await page.click('#feedbackNotes [data-note="floral"]');
    check('smell words: no note while three or fewer are picked', (await text('#feedbackNotesLimit')) === '', await text('#feedbackNotesLimit'));
    await page.click('#feedbackNotes [data-note="sweet"]');
    check('smell words: a fourth is refused - Sweet stays unpicked, the three stay picked',
      JSON.stringify(await pressed()) === '["gas","pine","floral"]', JSON.stringify(await pressed()));
    check('smell words: ...and the note says so, in the status line',
      (await text('#feedbackNotesLimit')) === 'Up to three. Press a word you picked to remove it.'
        && (await page.getAttribute('#feedbackNotesLimit', 'role')) === 'status', await text('#feedbackNotesLimit'));
    await page.click('#feedbackNotes [data-note="pine"]');
    check('smell words: unpicking one clears the note', (await text('#feedbackNotesLimit')) === '' && JSON.stringify(await pressed()) === '["gas","floral"]',
      `${await text('#feedbackNotesLimit')} ${JSON.stringify(await pressed())}`);
    await page.click('#feedbackNotes [data-note="gas"]');
    await page.click('#feedbackNotes [data-note="floral"]');
    check('smell words: all unpicked again', JSON.stringify(await pressed()) === '[]', JSON.stringify(await pressed()));

    /* Two words, picked out of the list's order, then a vote. */
    await page.click('#feedbackNotes [data-note="hay"]');
    await page.click('#feedbackNotes [data-note="skunk"]');
    if (SHOTS) await page.locator('#matchFeedback').screenshot({ path: path.join(SHOTS, 'smell-words-picked.png') });
    await page.click('#matchFeedback [data-vote="down"]');
    await page.waitForFunction(() => !document.getElementById('feedbackAck').hidden);
    for (let i = 0; i < 40 && !votes.length; i++) await page.waitForTimeout(50);
    let body = null;
    try { body = JSON.parse(votes[0]); } catch {}
    check('smell words: the vote sends one POST to match-feedback', votes.length === 1 && !!body, `${votes.length} sent: ${votes.join(' | ')}`);
    check('smell words: its body carries exactly those two slugs, in the list\'s order - Skunk, then Hay',
      !!body && JSON.stringify(body.notes) === '["skunk","hay"]', body && JSON.stringify(body.notes));
    check('smell words: ...and no other new field: R1\'s six, then notes and liked',
      !!body && JSON.stringify(Object.keys(body)) === JSON.stringify(['score', 'band', 'palate', 'palateSize', 'candidate', 'vote', 'notes', 'liked']),
      body && JSON.stringify(Object.keys(body)));
    check('smell words: ...with the vote, and nothing anyone typed - no jar name from this run, the jars added here sent as custom',
      !!body && body.vote === 'down' && !/Input paths/i.test(votes[0]) && body.palate.includes('custom')
        && body.palate.every(id => /^[a-z0-9-]+$/.test(id)), votes[0]);
    const after = await btns();
    check('smell words: after the vote the words are fixed - all disabled, Skunk and Hay still shown pressed',
      after.every(b => b[5] === true) && JSON.stringify(after.filter(b => b[2] === 'true').map(b => b[0])) === '["skunk","hay"]', JSON.stringify(after));
    if (SHOTS) await page.locator('#matchFeedback').screenshot({ path: path.join(SHOTS, 'smell-words-voted.png') });

    /* A new result starts with no words. */
    await page.click('#candidateSamples .sample-chip[data-profile="pepper-grove"]');
    const fresh = await btns();
    check('smell words: a new result starts with none picked and every word pressable again',
      fresh.every(b => b[2] === 'false' && b[5] === false), JSON.stringify(fresh));
    await page.unroute('**/api/match-feedback');
  }

  /* ---- A scan receipt goes with a vote on that jar (since 2026-12-22) -------- */
  /* The archive is off here, so the handler gives none: each reply is a real
     one with a receipt added. PARSER-HANDOFF s13, "Verified votes". */
  {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    await ctx.addInitScript(BEACON_RECORDER);
    const p = await ctx.newPage();
    p.setDefaultTimeout(ENGINE === 'chromium' ? 8000 : 15000);
    p.on('pageerror', e => pageErrors.push(e.message));
    const votes = [];
    let give = null;
    await p.route('**/api/match-feedback', async route => {
      votes.push(JSON.parse(await bodyOf(p, route.request())));
      await route.fulfill({ status: 204, body: '' });
    });
    await p.route('**/api/coa', async route => {
      const reply = await handlerReply(FIXTURES.plain, route.request().postData() || '');
      await route.fulfill({ status: 200, headers: reply.headers, body: JSON.stringify({ ...JSON.parse(reply.body), voteReceipt: give }) });
    });
    await p.goto(`${BASE}/app`);
    await p.click('.ag-yes');
    /* Scan, change one value or not, compare, vote: the vote's body. */
    const voteOn = async (receipt, batch, edit, answers = []) => {
      give = { receipt, batch };
      const n = votes.length;
      await p.click('#urlTab');
      await p.fill('#coaUrl', LINK_URL);
      await p.click('#validateUrlButton');
      await p.waitForSelector('#coaConfirm:not([hidden])');
      await p.fill('#coaConfirmName', 'Verified jar');
      if (edit) await p.fill('#coaConfirmRows input >> nth=0', '0.123');
      await p.click('#coaConfirmCompare');
      for (const a of answers) await p.click(`#feedbackLiked [data-liked="${a}"]`);
      if (SHOTS && answers.length === 1) await p.locator('#matchFeedback').screenshot({ path: path.join(SHOTS, `liked-${answers[0]}.png`) });
      await p.click('#matchFeedback [data-vote="up"]');
      for (let i = 0; i < 60 && votes.length === n; i++) await p.waitForTimeout(50);
      return votes[n] || {};
    };
    const plain = await voteOn('receipt-1', 'batch-1');
    check('verified votes: a compared scan sends its receipt with the vote, last, and nothing else new',
      JSON.stringify(Object.keys(plain)) === JSON.stringify(['score', 'band', 'palate', 'palateSize', 'candidate', 'vote', 'notes', 'liked', 'receipt'])
        && plain.receipt === 'receipt-1' && plain.candidate === 'custom', JSON.stringify(plain));
    check('liked: not answered, a vote on a jar they brought says null', plain.liked === null, JSON.stringify(plain));
    await p.click('#resultAddButton');
    const kept = await p.evaluate(() => localStorage.getItem('nose-palate-v1'));
    /* A saved jar holds the batch number its report prints (13-records, "Several
       batches of one strain"), never the vote's own codes or a field for them. */
    check('verified votes: the jar added after it is saved without the receipt or its batch code',
      !!kept && !/receipt|batch-1/i.test(kept)
        && Object.keys(JSON.parse(kept).at(-1)).every(k => ['id', 'name', 'subtitle', 'terps', 'form', 'lab', 'labId', 'batch', 'testedOn', 'reportOn', 'source', 'liked'].includes(k)), kept);
    const again = await voteOn('receipt-2', 'batch-1');
    check('verified votes: the same batch scanned again sends none', again.vote === 'up' && !('receipt' in again), JSON.stringify(again));
    const edited = await voteOn('receipt-3', 'batch-3', true);
    check('verified votes: a jar whose values were changed on the card sends none', edited.vote === 'up' && !('receipt' in edited), JSON.stringify(edited));
    const other = await voteOn('receipt-4', 'batch-3');
    check('verified votes: ...and that batch, scanned again and left as printed, sends its receipt', other.receipt === 'receipt-4', JSON.stringify(other));
    /* Whether they liked it is apart from the vote, starts empty on each result,
       and is asked only of a jar they brought. */
    const no = await voteOn('receipt-5', 'batch-5', false, ['false']);
    check('liked: No goes with an up vote as false', no.liked === false && no.vote === 'up', JSON.stringify(no));
    check('liked: ...and is fixed once sent', (await p.$$eval('#feedbackLiked .note-btn', bs => bs.every(b => b.disabled))) === true);
    const yes = await voteOn('receipt-6', 'batch-6', false, ['false', 'true']);
    check('liked: a changed mind sends the last answer', yes.liked === true, JSON.stringify(yes));
    const back = await voteOn('receipt-7', 'batch-7', false, ['true', 'true']);
    check('liked: pressed twice is not answered', back.liked === null, JSON.stringify(back));
    await p.click('#sampleTab');
    await p.click('#candidateSamples .sample-chip[data-profile="pepper-grove"]');
    check('liked: not asked of a built-in sample', await p.locator('#feedbackLiked').isHidden());
    await ctx.close();
  }

  /* ---- Upload: gone since 2026-11-17 ----------------------------------------
     Reading an uploaded file was never built; the tab offered a file picker
     that read nothing, so it was taken out, and the matcher opens on Scan QR. */
  check('Upload: no Upload tab, panel or file input, and no tab between COA link and Manual',
    ...(got => [JSON.stringify(got) === JSON.stringify([null, null, null, 'scanTab urlTab manualTab sampleTab', false]), JSON.stringify(got)])(
      [await page.$('#uploadTab'), await page.$('#uploadPanel'), await page.$('#reportFile'),
       await page.$$eval('[role="tab"]', ts => ts.map(t => t.id).join(' ')),
       await page.evaluate(() => /isn['’]t available yet/.test(document.body.textContent))]));

  /* ---- a jar that is gone is never replaced by another (since 2026-11-14) --- */
  /* Delete, Remove and Load from account, each on a fresh start of
     the page's saved jars. After each, the summary line and the result name
     only jars the person can see, and a vote's body names only those.
     Until 2026-11-14 a jar that was gone was read as Lemon Tart Pucker
     (PARSER-HANDOFF s13, "A jar that is gone"). Since 2026-11-19 the palate
     is every saved jar, the sample while none is, and Manual's "Compare with
     my palate" makes a jar the new jar without saving it. */
  {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    await ctx.addInitScript(BEACON_RECORDER);
    const p = await ctx.newPage();
    p.setDefaultTimeout(ENGINE === 'chromium' ? 8000 : 15000);
    p.on('pageerror', e => pageErrors.push(e.message));
    const asked = [];
    let answer = true;
    p.on('dialog', d => { asked.push(d.message()); return answer ? d.accept() : d.dismiss(); });
    const votes = [];
    await p.route('**/api/match-feedback', async route => {
      votes.push(await bodyOf(p, route.request()));
      await route.fulfill({ status: 204, body: '' });
    });
    let account = [];
    /* jars put in this browser in bulk: Load from account, its reply stood in for */
    const loadJars = async profiles => { account = profiles; await p.click('#palateRestoreButton'); };
    await p.route('**/.netlify/functions/palate-sync', route =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ version: 1, profiles: account }) }));
    await p.goto(`${BASE}/app`);
    await p.click('.ag-yes');
    await p.waitForSelector('#palateSamples .sample-chip', { state: 'attached' });
    const t = async sel => ((await p.locator(sel).textContent()) || '').trim();
    const LEMON = 'Lemon Tart Pucker';
    const chipAt = (mode, name) => p.locator(`#${mode}Samples .sample-chip`, { has: p.locator('strong', { hasText: name }) });
    /* the chips are in the Samples tab */
    const chip = (mode, name) => ({ click: async () => { await p.click('#sampleTab'); await chipAt(mode, name).click(); } });
    const savedNames = () => p.$$eval('#savedPalateList .saved-item-name', ns => ns.map(n => n.textContent));
    async function saveManual(name) {
      await p.click('#manualTab');
      await p.fill('#manualName', name);
      const values = p.locator('#manualRows .manual-value');
      await values.nth(0).fill('0.4'); await values.nth(1).fill('0.3'); await values.nth(2).fill('0.2');
      await p.click('#saveManualButton');
      await p.waitForFunction(n => [...document.querySelectorAll('#savedPalateList .saved-item-name')].some(x => x.textContent === n), name);
    }
    /* a vote from the page as it stands: the POST's body, or null if none left */
    async function vote() {
      votes.length = 0;
      await p.evaluate(() => { const b = document.querySelector('#matchFeedback [data-vote="up"]'); if (b) b.click(); });
      for (let i = 0; i < 10 && !votes.length; i++) await p.waitForTimeout(50);
      try { return votes.length ? JSON.parse(votes[0]) : null; } catch { return null; }
    }

    /* Manual, "Compare with my palate": the new jar, and nothing saved. */
    await p.click('#manualTab');
    await p.fill('#manualName', 'Compared jar');
    const manualValues = p.locator('#manualRows .manual-value');
    await manualValues.nth(0).fill('0.4'); await manualValues.nth(1).fill('0.3'); await manualValues.nth(2).fill('0.2');
    await p.click('#compareManualButton');
    check('Manual: "Compare with my palate" makes the jar the new jar against the sample, and saves nothing',
      (await t('#manualMessage')) === 'Compared jar is the new jar, compared with your palate below.'
        && (await t('#resultNames')) === `${LEMON} compared with Compared jar` && (await t('#resultCandidateLabel')) === 'Compared jar'
        && (await savedNames()).length === 0,
      `message "${await t('#manualMessage')}", result "${await t('#resultNames')}", saved ${JSON.stringify(await savedNames())}`);

    /* Delete: an added jar is the palate alone, the sample not mixed in; then every saved jar goes. */
    await saveManual('Gone jar one');
    check('a jar that is gone: before Delete, the palate is the saved jar alone',
      (await t('#palateSummaryLine')) === 'Palate = average of 1 jar: Gone jar one', await t('#palateSummaryLine'));
    await p.click('#clearButton');
    await chip('candidate', 'Violet Hour').click();
    let summary = await t('#palateSummaryLine');
    check('a jar that is gone: after Delete, the palate is the sample again and names no saved jar',
      summary === `Palate = average of 1 jar: ${LEMON}`, `it says "${summary}"`);
    check('a jar that is gone: after Delete, the result compares the sample with the jar chosen',
      (await t('#resultNames')) === `${LEMON} compared with Violet Hour`, `the result reads "${await t('#resultNames')}"`);
    let body = await vote();
    check('a jar that is gone: after Delete, a vote names only the jars on screen',
      !!body && JSON.stringify(body.palate) === '["lemon-tart"]' && body.candidate === 'violet-hour', JSON.stringify(body));

    /* The Import button is gone (since 2026-12-29). */
    check('Import: no Import button or file input, and Export and Delete stay',
      (await p.$$('#importButton, #importFile')).length === 0 && await p.isVisible('#exportButton') && await p.isVisible('#clearButton'));

    /* Load from account asks first; Cancel changes nothing. */
    await saveManual('Gone jar two');
    const replacement = [{ id: 'saved-loaded-1', name: 'Loaded jar', subtitle: '2 measured compounds', terps: { linalool: 0.3, limonene: 0.1 } }];
    asked.length = 0; answer = false;
    await loadJars(replacement);
    await p.waitForTimeout(300);
    check('a jar that is gone: Load from account asks before replacing saved jars',
      asked.length === 1 && asked[0] === 'Replace the 1 jar in this browser with 1 from your account? What is here now will be lost.', JSON.stringify(asked));
    check('a jar that is gone: Load from account, cancelled, changes nothing',
      JSON.stringify(await savedNames()) === '["Gone jar two"]' && (await t('#palateSummaryLine')) === 'Palate = average of 1 jar: Gone jar two',
      `${JSON.stringify(await savedNames())} ${await t('#palateSummaryLine')}`);
    answer = true;
    await loadJars(replacement);
    await p.waitForFunction(() => [...document.querySelectorAll('#savedPalateList .saved-item-name')].some(x => x.textContent === 'Loaded jar'));
    summary = await t('#palateSummaryLine');
    check('a jar that is gone: after Load from account, the replaced jar leaves the palate and the loaded jar is the palate',
      summary === 'Palate = average of 1 jar: Loaded jar', `summary "${summary}", result "${await t('#resultNames')}"`);

    /* Remove: the jar being compared goes. */
    await chip('palate', LEMON).click();
    await chip('palate', 'Loaded jar').click();
    await chip('candidate', 'Loaded jar').click();
    check('a jar that is gone: before Remove, the result compares the loaded jar',
      (await t('#resultNames')) === `${LEMON} compared with Loaded jar`, await t('#resultNames'));
    await p.click('#savedPalateList .saved-item-remove');
    await p.waitForFunction(() => !document.querySelector('#savedPalateList .saved-item'));
    check('a jar that is gone: after Remove, the result compares the first sample jar, not the removed one',
      (await t('#resultNames')) === `${LEMON} compared with Cold Creek Kush`, await t('#resultNames'));
    body = await vote();
    check('a jar that is gone: after Remove, a vote names only the jars on screen',
      !!body && JSON.stringify(body.palate) === '["lemon-tart"]' && body.candidate === 'cold-creek', JSON.stringify(body));

    /* Jars that arrive without an id, or with one already used, still get an id
       each, so Remove takes only the jar clicked (since 2026-12-21). Until then
       two same-name jars got the same id and Remove took both. The twins hold
       different compounds, so the stored list says which one is left. */
    const storedJars = () => p.evaluate(() => JSON.parse(localStorage.getItem('nose-palate-v1') || '[]'));
    const jarCount = n => p.waitForFunction(k => document.querySelectorAll('#savedPalateList .saved-item').length === k, n);
    /* Same-name jars are batches of one strain since 2026-12-22, inside a closed heading: opened first. */
    const openStrains = () => p.$$eval('#savedPalateList details', ds => ds.forEach(d => { d.open = true; }));
    const removeJar = async (nth, left) => { await openStrains(); await p.locator('#savedPalateList .saved-item').nth(nth - 1).locator('.saved-item-remove').click(); await jarCount(left); };
    const clearJars = async () => { while (await p.locator('#savedPalateList .saved-item').count()) { await openStrains(); await p.locator('#savedPalateList .saved-item-remove').first().click(); } await jarCount(0); };
    const noIds = [
        { name: 'Twin jar', subtitle: '1 measured compounds', terps: { linalool: 0.3 } },
        { name: 'Twin jar', subtitle: '1 measured compounds', terps: { myrcene: 0.3 } },
        { id: 'dup', name: 'Dup one', subtitle: '1 measured compounds', terps: { limonene: 0.3 } },
        { id: 'dup', name: 'Dup two', subtitle: '1 measured compounds', terps: { pinene_a: 0.3 } },
        { id: 7, name: 'Number id', subtitle: '1 measured compounds', terps: { humulene: 0.3 } }];
    await loadJars(noIds);
    await jarCount(5);
    let jars = await storedJars();
    check('Load from account without ids: every saved jar has its own string id, a good id is kept, and the order is the copy\'s',
      jars.length === 5 && jars.every(j => typeof j.id === 'string' && j.id) && new Set(jars.map(j => j.id)).size === 5
        && jars[2].id === 'dup' && jars.map(j => j.name).join() === 'Twin jar,Twin jar,Dup one,Dup two,Number id',
      JSON.stringify(jars.map(j => [j.id, j.name])));
    check('Load from account without ids: a jar given an id has the shape of a jar saved here',
      jars.filter(j => j.id !== 'dup').every(j => /^saved-[a-z0-9-]+-\d+(-\d+)?$/.test(j.id)), JSON.stringify(jars.map(j => j.id)));
    await removeJar(1, 4);
    jars = await storedJars();
    check('Load from account without ids: Remove on one same-name jar takes only that jar',
      jars.length === 4 && jars[0].name === 'Twin jar' && Object.keys(jars[0].terps).join() === 'myrcene', JSON.stringify(jars));
    await removeJar(3, 3);
    jars = await storedJars();
    check('Load from account with a repeated id: Remove on the second takes only the second',
      jars.map(j => j.name).join() === 'Twin jar,Dup one,Number id', JSON.stringify(jars.map(j => j.name)));
    await clearJars();

    /* Load from account: the same, from an account copy that stored id null. */
    account = [
      { id: null, name: 'Account twin', subtitle: '1 measured compounds', terps: { linalool: 0.3 } },
      { id: null, name: 'Account twin', subtitle: '1 measured compounds', terps: { myrcene: 0.3 } }];
    await p.click('#palateRestoreButton');
    await jarCount(2);
    jars = await storedJars();
    check('Load from account with id null: two same-name jars have two different ids',
      jars.length === 2 && jars.every(j => typeof j.id === 'string' && j.id) && jars[0].id !== jars[1].id, JSON.stringify(jars.map(j => j.id)));
    await removeJar(2, 1);
    jars = await storedJars();
    check('Load from account with id null: Remove on one takes only that jar',
      jars.length === 1 && Object.keys(jars[0].terps).join() === 'linalool', JSON.stringify(jars));
    await clearJars();

    /* Several batches of one strain (since 2026-12-22): one heading, a bar and
       thumbs for each, the palate the liked ones, and nothing sent. */
    {
      const calls = [];
      const heard = r => { if (r.method() !== 'GET') calls.push(r.url()); };
      p.on('request', heard);
      await loadJars([
        { id: 'b2', name: 'Gelato', subtitle: '2 measured compounds', terps: { limonene: 0.2, myrcene: 0.6 }, batch: 'B-2', testedOn: '2026-11-20', lab: 'Lab B', source: 'javascript:alert(1)' },
        { id: 'b1', name: 'gelato', subtitle: '2 measured compounds', terps: { limonene: 0.6, myrcene: 0.2 }, batch: 'B-1', testedOn: '2026-10-02', lab: 'Lab A', source: 'https://lab.example/b1.pdf' }]);
      await jarCount(2);
      check('batches: two jars of one name are one heading, closed, with its count',
        (await p.locator('#savedPalateList > li').count()) === 1 && (await t('#savedPalateList summary')) === 'Gelato2 batches, 2 liked'
          && !(await p.locator('#savedPalateList .saved-item').first().isVisible()), await t('#savedPalateList'));
      await p.click('#savedPalateList summary');
      check('batches: oldest test first, a bar each, and the difference by aroma family',
        JSON.stringify(await savedNames()) === '["Batch B-1","Batch B-2"]' && (await p.locator('#savedPalateList .profile-bar:visible').count()) === 2
          && /Compared with the batch above: Citrus -50 pts, Earthy \+50 pts\./.test(await t('#savedPalateList')), await t('#savedPalateList'));
      /* The bar is an equalizer (since 2026-12-28): B-1 is 75% citrus, 25% earthy. */
      const levels = await p.locator('#savedPalateList .profile-bar').first().evaluate(b => [...b.children].map(s => {
        const track = s.querySelector('.profile-track').getBoundingClientRect(), level = s.querySelector('.profile-level').getBoundingClientRect();
        return [s.textContent, Math.round(100 * level.height / track.height), Math.abs(track.bottom - level.bottom) < 1, track.height > track.width];
      }));
      check('batches: the bar is six upright levels in the order the site draws them, each named, its height the share, the largest full',
        JSON.stringify(levels) === JSON.stringify([['Citrus', 100], ['Earthy', 33], ['Spice', 0], ['Floral', 0], ['Herbal', 0], ['Pine', 0]].map(x => [...x, true, true])), JSON.stringify(levels));
      check('batches: a report address that is not https is no link',
        JSON.stringify(await p.$$eval('#savedPalateList a', as => as.map(a => a.href))) === '["https://lab.example/b1.pdf"]');
      check('batches: the palate line counts both', (await t('#palateSummaryLine')) === 'Palate = average of 2 jars: Gelato (2 batches)', await t('#palateSummaryLine'));
      const down = p.locator('.saved-thumb[data-jar="b2"][data-liked="false"]');
      await down.focus(); await p.keyboard.press('Enter');
      check('batches: a thumbs down takes that batch alone out of the palate, the strain stays open and the thumb keeps the focus',
        (await t('#palateSummaryLine')) === 'Palate = average of 1 jar: gelato' && (await down.getAttribute('aria-pressed')) === 'true' && (await down.isVisible())
          && await down.evaluate(n => n === document.activeElement), await t('#palateSummaryLine'));
      check('batches: ...and is saved with the jar', (await storedJars()).find(j => j.id === 'b2').liked === false);
      check('batches: neither the list nor a thumb sends anything', calls.length === 0, JSON.stringify(calls));
      p.off('request', heard);
      check('batches: the page does not scroll sideways', await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await clearJars();
    }

    /* Load from account: the reply stood in for. */
    await saveManual('Gone jar three');
    await chip('candidate', 'Gone jar three').click();
    account = [{ id: 'saved-account-1', name: 'Account jar', subtitle: '2 measured compounds', terps: { pinene_a: 0.3, myrcene: 0.2 } }];
    await p.click('#palateRestoreButton');
    await p.waitForFunction(() => [...document.querySelectorAll('#savedPalateList .saved-item-name')].some(x => x.textContent === 'Account jar'));
    summary = await t('#palateSummaryLine');
    check('a jar that is gone: after Load from account, the palate is the loaded jar, and the replaced one has left it',
      summary === 'Palate = average of 1 jar: Account jar', `it says "${summary}"`);
    check('a jar that is gone: after Load from account, the result no longer compares the replaced jar',
      (await t('#resultNames')) === 'Account jar compared with Cold Creek Kush', await t('#resultNames'));
    body = await vote();
    check('a jar that is gone: after Load from account, a vote names only the jars on screen',
      !!body && JSON.stringify(body.palate) === '["custom"]' && body.candidate === 'cold-creek', JSON.stringify(body));

    /* Confidence is read from the smallest panel among the jars compared
       (since 2026-11-14, "The method page says what the code does"). Two
       saved jars of four compounds each, sharing none: averaged they hold
       eight, which until then read Moderate. */
    await loadJars([
      { id: 'saved-sparse-1', name: 'Sparse jar one', subtitle: '4 measured compounds', terps: { limonene: 0.4, myrcene: 0.3, caryophyllene: 0.2, humulene: 0.1 } },
      { id: 'saved-sparse-2', name: 'Sparse jar two', subtitle: '4 measured compounds', terps: { pinene_a: 0.4, linalool: 0.3, terpinolene: 0.2, ocimene: 0.1 } }]);
    await p.waitForFunction(() => [...document.querySelectorAll('#savedPalateList .saved-item-name')].some(x => x.textContent === 'Sparse jar two'));
    check('confidence: a palate of two jars with four compounds each, against Cold Creek Kush\'s thirteen, reads Low',
      [await t('#palateSummaryLine'), await t('#resultConfidence')].join(' | ')
        === 'Palate = average of 2 jars: Sparse jar one + Sparse jar two | Low — few measured compounds',
      [await t('#palateSummaryLine'), await t('#resultConfidence')].join(' | '));
    check('the result\'s summary line is the number and "aroma similarity", with no band word',
      /^\d+% aroma similarity$/.test(await t('#resultSummary')), await t('#resultSummary'));
    await chip('palate', LEMON).click();
    await chip('palate', 'Sparse jar one').click();
    await chip('palate', 'Sparse jar two').click();
    check('confidence: Lemon Tart Pucker\'s seven against thirteen still reads Moderate',
      (await t('#resultConfidence')) === 'Moderate — useful but incomplete', await t('#resultConfidence'));

    /* A new visit: the palate is every saved jar, not the sample (since
       2026-11-19; until then each visit opened on the sample alone). */
    {
      const q = await ctx.newPage();
      q.on('pageerror', e => pageErrors.push(e.message));
      await q.goto(`${BASE}/app`);
      if (await q.isVisible('.ag-yes')) await q.click('.ag-yes');
      await q.waitForSelector('#palateSamples .sample-chip', { state: 'attached' });
      const line = ((await q.locator('#palateSummaryLine').textContent()) || '').trim();
      check('a new visit: the palate is every saved jar, not the sample',
        line === 'Palate = average of 2 jars: Sparse jar one + Sparse jar two', `it says "${line}"`);
      await q.close();
    }

    /* On a phone (since 2026-11-19, the owner): with Saved palate long, as on
       the owner's phone, choosing COA link brings its panel to just under the
       sticky header, and so does tapping the link box after scrolling away,
       so the keyboard leaves the box in view. The result's family table fits
       the width at 390 and at 320, with no sideways scroll. */
    {
      const ph = await browser.newContext({ viewport: { width: 390, height: 844 } });
      await ph.addInitScript(() => {
        try {
          localStorage.setItem('nose-age-ok', '1');
          if (!localStorage.getItem('nose-palate-v1')) localStorage.setItem('nose-palate-v1', JSON.stringify(Array.from({ length: 16 }, (_, i) =>
            ({ id: `saved-phone-${i}`, name: `Phone jar ${i + 1}`, subtitle: '3 measured compounds', terps: { myrcene: 0.4, limonene: 0.3, caryophyllene: 0.2 } }))));
        } catch (e) {}
      });
      const q = await ph.newPage();
      q.on('pageerror', e => pageErrors.push(e.message));
      await q.goto(`${BASE}/app`);
      await q.waitForSelector('#palateSamples .sample-chip', { state: 'attached' });
      const panelTop = () => q.evaluate(() => Math.round(document.getElementById('urlPanel').getBoundingClientRect().top));
      const underHeader = timeout => q.waitForFunction(() => { const t = document.getElementById('urlPanel').getBoundingClientRect().top; return t >= 65 && t <= 100; },
        null, { timeout }).then(() => true, () => false);
      await q.click('#urlTab');
      check('phone, 16 saved jars: choosing COA link brings its panel to just under the header', await underHeader(4000), `panel top ${await panelTop()}`);
      await q.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
      await q.focus('#coaUrl');
      check('phone: tapping the link box brings its panel up first, so the box sits where the keyboard leaves it in view',
        await underHeader(2000), `panel top ${await panelTop()}`);
      const fits = () => q.evaluate(() => { const w = document.querySelector('#fullResult .data-table-wrap'); return [w.scrollWidth, w.clientWidth]; });
      const at390 = await fits();
      await q.setViewportSize({ width: 320, height: 700 });
      await q.waitForTimeout(200);
      const at320 = await fits();
      check('phone: the result\'s family table fits at 390 and at 320, with no sideways scroll',
        at390[1] > 200 && at320[1] > 150 && at390[0] <= at390[1] && at320[0] <= at320[1],   // shown, and no wider than its box
        `scroll and client widths: 390 ${JSON.stringify(at390)}, 320 ${JSON.stringify(at320)}`);

      /* The shared header's phone menu on a page without js/nose (since
         2026-11-19, "Every page gets the phone menu"): the links row is
         hidden, the button opens the menu with focus on its first link, and
         Escape closes it and gives focus back to the button. */
      await q.setViewportSize({ width: 390, height: 844 });
      await q.goto(`${BASE}/learn/`);
      const menuState = () => q.evaluate(() => [getComputedStyle(document.querySelector('.nav-links')).display,
        document.getElementById('menuButton').getAttribute('aria-expanded'), getComputedStyle(document.getElementById('mobileMenu')).display,
        document.activeElement && (document.activeElement.id || document.activeElement.textContent.trim())]);
      const closed = await menuState();
      await q.click('#menuButton');
      const opened = await menuState();
      await q.keyboard.press('Escape');
      const shut = await menuState();
      check('phone: /learn/ has the menu button; it opens the menu on its first link, and Escape closes it back to the button',
        JSON.stringify([closed.slice(0, 3), opened, shut])
          === JSON.stringify([['none', 'false', 'none'], ['none', 'true', 'block', 'Aroma families'], ['none', 'false', 'none', 'menuButton']]),
        JSON.stringify([closed, opened, shut]));
      await ph.close();
    }

    /* After "Compare with my palate" the result offers "Add to my palate"
       (since 2026-11-19, the owner): it saves the compared jar and says so,
       the comparison stays on screen, and the next comparison counts the jar
       in the palate. A sample being compared gets no such button. */
    {
      const c = await browser.newContext({ viewport: { width: 1280, height: 900 } });
      await c.addInitScript(() => { try { localStorage.setItem('nose-age-ok', '1'); } catch (e) {} });
      const q = await c.newPage();
      q.on('pageerror', e => pageErrors.push(e.message));
      await q.goto(`${BASE}/app`);
      await q.waitForSelector('#palateSamples .sample-chip', { state: 'attached' });
      const tt = async sel => ((await q.locator(sel).textContent()) || '').trim();
      const names = () => q.$$eval('#savedPalateList .saved-item-name', ns => ns.map(n => n.textContent));
      async function compareManual(name) {
        await q.click('#manualTab');
        await q.fill('#manualName', name);
        const v = q.locator('#manualRows .manual-value');
        await v.nth(0).fill('0.4'); await v.nth(1).fill('0.3'); await v.nth(2).fill('0.2');
        await q.click('#compareManualButton');
      }
      check('the result offers no "Add to my palate" while a sample is the jar compared',
        await q.isVisible('#fullResult') && !(await q.isVisible('#resultAddButton')), await tt('#resultNames'));
      await compareManual('Liked jar');
      check('after Compare, the result offers "Add to my palate"', await q.isVisible('#resultAddButton'), await tt('#resultNames'));
      const before = await tt('#resultNames');
      await q.click('#resultAddButton');
      const said = await tt('#resultAddMessage');
      check('"Add to my palate" on the result saves the compared jar, says so where the button was, and leaves the comparison on screen',
        JSON.stringify(await names()) === '["Liked jar"]' && !(await q.isVisible('#resultAddButton'))
          && said === 'Liked jar was added to your palate and saved in this browser.'
          && await q.evaluate(() => document.activeElement === document.getElementById('resultAddMessage'))
          && (await tt('#resultNames')) === before,
        `saved ${JSON.stringify(await names())}, message "${said}", result "${await tt('#resultNames')}" (was "${before}")`);
      await compareManual('Next jar');
      check('...and the next comparison counts it in the palate, the button offered again and the message gone',
        (await tt('#resultNames')) === 'Liked jar compared with Next jar' && await q.isVisible('#resultAddButton') && !(await q.isVisible('#resultAddMessage')),
        `result "${await tt('#resultNames')}"`);
      await c.close();
    }

    /* Starter picks (since 2026-12-22, PARSER-HANDOFF s13): a new shopper
       picks one to three aroma families and sees a match, labelled as resting
       on the picks; the first saved jar takes over whole; and the picks leave
       the browser in nothing - no vote, no export, no account copy. */
    {
      const c = await browser.newContext({ viewport: { width: 390, height: 844 } });
      await c.addInitScript(BEACON_RECORDER);
      await c.addInitScript(() => { try { localStorage.setItem('nose-age-ok', '1'); } catch (e) {} });
      const q = await c.newPage();
      q.setDefaultTimeout(ENGINE === 'chromium' ? 8000 : 15000);
      q.on('pageerror', e => pageErrors.push(e.message));
      q.on('dialog', d => d.accept());
      const posts = [];
      for (const url of ['**/api/match-feedback', '**/api/client-error', '**/.netlify/functions/palate-sync']) {
        await q.route(url, async route => {
          posts.push([new URL(route.request().url()).pathname, await bodyOf(q, route.request())]);
          await route.fulfill({ status: 200, contentType: 'application/json', body: '{"count":1}' });
        });
      }
      const open = async () => { await q.goto(BASE + '/app'); await q.waitForSelector('#palateSamples .sample-chip', { state: 'attached' }); };
      const tt = async sel => ((await q.locator(sel).textContent()) || '').trim();
      const key = name => q.locator('#starterKeys .note-btn', { hasText: name });
      const pressed = () => q.$$eval('#starterKeys .note-btn[aria-pressed="true"]', bs => bs.map(b => b.dataset.family).join(' '));
      const stored = name => q.evaluate(n => localStorage.getItem(n), name);
      const result = () => q.evaluate(() => ['resultNames', 'resultScore', 'resultBadge', 'resultSummary', 'resultExplanation', 'resultConfidence', 'resultPalateLabel', 'resultPalateHead', 'accessibleResultRows'].map(i => document.getElementById(i).textContent).join('|'));
      const addJar = async (name, button = '#saveManualButton') => {
        await q.click('#manualTab');
        await q.fill('#manualName', name);
        const v = q.locator('#manualRows .manual-value');
        await v.nth(0).fill('0.4'); await v.nth(1).fill('0.3'); await v.nth(2).fill('0.2');
        await q.click(button);
      };
      const chooseCandidate = async name => { await q.click('#sampleTab'); await q.locator('#candidateSamples .sample-chip', { hasText: name }).click(); };

      /* the same jar with no picks, to hold the hand-off against */
      await open();
      const asBefore = await result();
      await addJar('Liked jar'); await chooseCandidate('Violet Hour');
      const realOnly = await result();
      await q.evaluate(() => localStorage.removeItem('nose-palate-v1'));

      await open();
      check('starter picks: a first visit shows the picker with six families in order, none picked, and the sample result as before',
        await q.isVisible('#starterPicker') && !(await q.isVisible('#starterLine')) && await q.isDisabled('#starterUseButton')
          && (await q.$$eval('#starterKeys .note-btn', bs => bs.map(b => b.dataset.family).join(' '))) === 'citrus earthy spice floral herbal pine'
          && (await pressed()) === '' && (await result()) === asBefore, await result());
      for (const n of ['Herbal', 'Pine', 'Citrus', 'Floral']) await key(n).click();
      check('starter picks: a fourth family is refused, and the status line says so',
        (await pressed()) === 'citrus herbal pine' && (await tt('#starterLimit')) === 'Up to three. Press one you picked to remove it.', await pressed() + ' / ' + await tt('#starterLimit'));
      await key('Citrus').click();
      await q.click('#starterUseButton');
      const seeded = await result();
      /* pine + herbal against Forest Window: cosine over family shares, worked out here from the published maths */
      const want = await q.evaluate(() => {
        const jar = window.NoseSamples.find(j => j.id === 'forest-window'), s = window.NoseBar.familyShares(jar.terps);
        const len = Math.sqrt(Object.values(s).reduce((n, v) => n + v * v, 0));
        return { score: String(Math.floor((s.pine + s.herbal) / Math.sqrt(2) / len * 100 + 1e-9)), part: Math.round((s.pine + s.herbal) * 100) };
      });
      check('starter picks: the closest sample is compared, scored on family shares, and every label says it rests on the picks',
        (await tt('#resultNames')) === 'Your picks (Pine + Herbal) compared with Forest Window' && (await tt('#resultScore')) === want.score
          && (await tt('#resultSummary')) === 'Based on your picks' && (await tt('#resultPalateLabel')) === 'Your picks' && (await tt('#resultPalateHead')) === 'Your picks'
          && (await tt('#resultConfidence')) === 'Low — your picks, not a lab report'
          && (await tt('#resultExplanation')).startsWith('Pine and Herbal make up ' + want.part + '% of the measured aroma of this jar. Forest Window is the closest of the 5 sample jars.')
          && !/your palate/i.test(seeded), JSON.stringify([want, seeded]));
      check('starter picks: the result takes focus, and the picker becomes one line',
        await q.evaluate(() => document.activeElement.id === 'resultTitle') && !(await q.isVisible('#starterPicker')) && (await tt('#starterSaid')) === 'Your picks: Pine, Herbal.', await tt('#starterSaid'));

      /* no vote: the block is hidden, and the vote code sends nothing if pressed anyway */
      check('starter picks: the result asks for no vote', !(await q.isVisible('#matchFeedback')));
      await q.evaluate(() => { document.querySelector('#matchFeedback [data-vote="up"]').click(); window.NoseVote.send('down'); });
      check('starter picks: nothing is saved as a jar, so Export and Save to account stay off',
        (await stored('nose-palate-v1')) === null && await q.isDisabled('#exportButton') && await q.isDisabled('#palateBackupButton'));
      await open();
      check('starter picks: they are still there after a reload', (await result()) === seeded, await result());
      await addJar('Compared jar', '#compareManualButton');
      check('starter picks: a jar the shopper brings is compared with the picks, still with no vote',
        (await tt('#manualMessage')) === 'Compared jar is the new jar, compared with your picks below.'
          && (await tt('#resultNames')) === 'Your picks (Pine + Herbal) compared with Compared jar' && !(await q.isVisible('#matchFeedback')), await tt('#resultNames'));
      await q.click('#starterChangeButton');
      check('starter picks: Change picks opens the picker with the picks pressed', (await pressed()) === 'herbal pine' && (await tt('#starterSkipButton')) === 'Cancel', await pressed());
      await key('Herbal').click(); await q.click('#starterUseButton');
      check('starter picks: new picks keep the jar the shopper brought', (await tt('#resultNames')) === 'Your picks (Pine) compared with Compared jar', await tt('#resultNames'));
      await q.waitForTimeout(300);
      check('starter picks: nothing at all was sent while they were in use', posts.length === 0, JSON.stringify(posts));

      /* the hand-off */
      await q.click('#resultAddButton');
      check('starter picks: adding the compared jar puts the block away', !(await q.isVisible('#starterBlock')));
      await q.click('#savedPalateList .saved-item-remove');
      check('starter picks: with the last jar removed they stand in again, labelled',
        await q.isVisible('#starterLine') && (await tt('#resultNames')).startsWith('Your picks (Pine)') && !(await q.isVisible('#matchFeedback')), await tt('#resultNames'));
      await addJar('Liked jar'); await chooseCandidate('Violet Hour');
      check('starter picks: from the first saved jar the result is the one a shopper with no picks gets', (await result()) === realOnly, await result() + '\n        want ' + realOnly);
      /* every saved batch down: the picks stand in, and a thumbs up ends it */
      await q.click('.saved-thumb[data-liked="false"]');
      check('starter picks: with every saved batch down they stand in, labelled, with no vote, and the list says so',
        await q.isVisible('#starterLine') && (await tt('#resultNames')).startsWith('Your picks (Pine) compared with') && !(await q.isVisible('#matchFeedback'))
          && (await tt('#savedPalateSummary')).endsWith('so your aroma picks stand in for your palate.'), await tt('#resultNames') + ' / ' + await tt('#savedPalateSummary'));
      await q.click('.saved-thumb[data-liked="true"]');
      check('starter picks: a thumbs up gives the palate back whole', (await result()) === realOnly && !(await q.isVisible('#starterBlock')), await result());
      await q.click('#matchFeedback [data-vote="up"]');
      await q.click('#palateBackupButton');
      const [download] = await Promise.all([q.waitForEvent('download'), q.click('#exportButton')]);
      const exported = fs.readFileSync(await download.path(), 'utf8');
      for (let i = 0; i < 40 && posts.length < 2; i++) await q.waitForTimeout(50);
      const sent = posts.map(x => x[1]).join('\n'), voted = JSON.parse((posts.find(x => x[0] === '/api/match-feedback') || [0, '{}'])[1]);
      check('starter picks: the first vote counts the saved jar alone, and no vote, account copy or export mentions a pick',
        posts.length === 2 && JSON.stringify(voted.palate) === '["custom"]' && voted.palateSize === 1
          && Object.keys(voted).sort().join() === 'band,candidate,notes,palate,palateSize,score,vote'
          && JSON.parse(exported).profiles.length === 1 && !/starter|picks|skipped|"pine"/i.test(sent + exported), sent + '\n' + exported);
      check('starter picks: they were stored all along, so the check above means something', /pine/.test(await stored('nose-starter-v1')), await stored('nose-starter-v1'));
      await q.click('#clearButton');
      check('starter picks: Delete forgets them too', JSON.parse(await stored('nose-starter-v1')).picks.length === 0 && await q.isVisible('#starterPicker'), await stored('nose-starter-v1'));

      /* a sample chosen as the palate, skip, remove, damaged storage */
      await key('Spice').click(); await q.click('#starterUseButton');
      await q.click('#sampleTab');
      const lemon = q.locator('#palateSamples .sample-chip', { hasText: 'Lemon Tart Pucker' });
      await lemon.click();
      check('starter picks: a sample chosen as the palate is used instead, and the line says so',
        (await tt('#resultNames')).startsWith('Lemon Tart Pucker compared with') && await q.isVisible('#matchFeedback') && (await tt('#starterSaid')) === 'Your picks: Spice. Not used while a sample jar is your palate.', await tt('#starterSaid'));
      await lemon.click();
      check('...and unselecting it returns to the picks', (await tt('#resultNames')).startsWith('Your picks (Spice)'), await tt('#resultNames'));
      await q.click('#starterRemoveButton');
      check('starter picks: Remove picks opens an empty picker and the sample stands in', (await pressed()) === '' && await q.isVisible('#starterPicker') && (await tt('#resultNames')).startsWith('Lemon Tart Pucker'), await tt('#resultNames'));
      await q.click('#starterSkipButton'); await open();
      check('starter picks: Skip is remembered, leaves the sample result, and offers a way back',
        !(await q.isVisible('#starterPicker')) && (await tt('#starterSaid')) === 'No aromas picked.' && (await tt('#starterChangeButton')) === 'Pick aromas' && (await result()) === asBefore, await result());
      const damaged = [];
      for (const bad of ['{', 'null', '[]', '{"picks":"pine"}', '{"picks":["gas",7,null,"__proto__"]}']) {
        await q.evaluate(v => localStorage.setItem('nose-starter-v1', v), bad); await open();
        damaged.push(await q.isVisible('#starterPicker') && (await result()) === asBefore);
      }
      await q.evaluate(() => localStorage.setItem('nose-starter-v1', '{"picks":["herbal","pine","pine","floral","citrus"]}')); await open();
      check('starter picks: damaged storage reads as none, and more than three as three', damaged.every(Boolean) && (await tt('#starterSaid')) === 'Your picks: Citrus, Pine, Floral.', JSON.stringify(damaged) + await tt('#starterSaid'));
      await c.close();
    }

    /* Keys and announcements (since 2026-11-14, "Focus you can see, messages
       you can hear"). The tabs pattern: the selected tab is the one in the
       Tab order; Right and Left move focus and selection and wrap; Home and
       End go to the ends. From COA link, so the camera is never asked for. */
    const tabs = () => p.$$eval('[role="tab"]', ts => ts.map(x => [x.id, x.getAttribute('aria-selected'), x.tabIndex, x === document.activeElement]));
    /* Landing on Scan QR starts the camera; leave only once it has settled
       (running, or a message shown), or Chromium reports the video removed
       while it was starting. */
    const settled = () => p.waitForFunction(() => !document.getElementById('stopScannerButton').disabled
      || !document.getElementById('scannerMessage').hidden, null, { timeout: 8000 }).catch(() => {});
    const only = id => JSON.stringify(['scanTab', 'urlTab', 'manualTab', 'sampleTab'].map(x => [x, String(x === id), x === id ? 0 : -1, x === id]));
    await p.click('#urlTab');
    check('tabs: the chosen tab alone is selected, focused and in the Tab order', JSON.stringify(await tabs()) === only('urlTab'), JSON.stringify(await tabs()));
    await p.keyboard.press('ArrowRight');
    check('tabs: Right moves focus and selection to the next tab, and shows its panel',
      JSON.stringify(await tabs()) === only('manualTab') && await p.isVisible('#manualPanel') && !(await p.isVisible('#urlPanel')), JSON.stringify(await tabs()));
    await p.keyboard.press('ArrowLeft');
    check('tabs: Left moves back', JSON.stringify(await tabs()) === only('urlTab'), JSON.stringify(await tabs()));
    await p.keyboard.press('End');
    check('tabs: End goes to the last tab', JSON.stringify(await tabs()) === only('sampleTab'), JSON.stringify(await tabs()));
    await p.keyboard.press('ArrowRight');
    check('tabs: Right from the last tab wraps to the first, Scan QR', JSON.stringify(await tabs()) === only('scanTab'), JSON.stringify(await tabs()));
    await settled();
    await p.keyboard.press('ArrowLeft');
    check('tabs: Left from the first tab wraps to the last', JSON.stringify(await tabs()) === only('sampleTab'), JSON.stringify(await tabs()));
    await p.keyboard.press('Home');
    check('tabs: Home goes to the first tab', JSON.stringify(await tabs()) === only('scanTab'), JSON.stringify(await tabs()));
    await settled();
    await p.click('#urlTab');   // leaves Scan QR, which stops the camera it started

    /* Leaving Scan QR while its camera is still starting (since 2026-11-17).
       It used to remove the video mid-play(): an uncaught "The play() request
       was interrupted", and the scanner, sure it was still scanning, refused
       every later start. Now: no uncaught error (the page-error check at the
       end), and the camera starts again on coming back. */
    if (CAMERA) {
      const back = [];
      for (const wait of [0, 15, 40]) {
        await p.click('#scanTab');
        if (wait) await p.waitForTimeout(wait);
        await p.click('#urlTab');
        await p.waitForTimeout(1200);
        await p.click('#scanTab');
        back.push(await p.waitForFunction(() => !document.getElementById('stopScannerButton').disabled, null, { timeout: 8000 }).then(() => true, () => false));
        await p.click('#urlTab');
        await p.waitForTimeout(300);
      }
      check('Scan QR left while its camera starts: the camera starts again on coming back, each of three times', back.every(Boolean), JSON.stringify(back));

      /* "Start camera" passes no click event as a camera id (since
         2026-11-17): wired straight to startQrScanner, the button handed it
         the event, the request asked for that "device", and an iPhone gave a
         stream with no picture. In Chromium the library refused that id and
         the page fell back to asking for any rear camera, so the check is
         that a request names the chosen camera by its id (the first one,
         the camera list's, names none). */
      await p.evaluate(() => {
        const md = navigator.mediaDevices, real = md.getUserMedia.bind(md);
        window.__asked = [];
        md.getUserMedia = c => { const v = c && c.video; const d = v && v.deviceId; window.__asked.push(d === undefined ? 'none' : typeof (d && d.exact !== undefined ? d.exact : d)); return real(c); };
      });
      await p.click('#scanTab');
      await settled();
      await p.click('#stopScannerButton').catch(() => {});
      await p.waitForTimeout(300);
      await p.evaluate(() => { window.__asked = []; });
      await p.click('#startScannerButton');
      await p.waitForFunction(() => !document.getElementById('stopScannerButton').disabled, null, { timeout: 8000 }).catch(() => {});
      const asked = await p.evaluate(() => window.__asked);
      check('"Start camera" asks for the chosen camera by its id, as the tab does - not the click event, refused and fallen back from',
        asked.includes('string'), JSON.stringify(asked));
      await p.click('#urlTab');
      await p.waitForTimeout(300);

      const phone = await browser.newContext({ viewport: { width: 390, height: 844 } });
      await phone.addInitScript(() => { try { localStorage.setItem('nose-age-ok', '1'); } catch (e) {} });
      const q = await phone.newPage();
      q.on('pageerror', e => pageErrors.push(e.message));
      let readAt = null;
      await q.route('**/api/coa', route => { readAt ??= Date.now(); return route.fulfill({ status: 422, contentType: 'application/json', body: JSON.stringify({ error: 'stand-in' }) }); });
      await q.goto(`${BASE}/app`);
      const pressed = Date.now();
      await q.click('#startScannerButton');
      for (let k = 0; k < 100 && readAt === null; k++) await q.waitForTimeout(100);
      const left = await q.evaluate(() => document.getElementById('qrReader').childNodes.length);
      check('phone, 390 wide: "Start camera" reads the code, and the box is empty again after', readAt !== null && left === 0,
        `read ${readAt === null ? 'never' : `${readAt - pressed} ms after the press`}, ${left} left in the box`);
      await phone.close();
    }

    /* On a phone the camera's box is square and the picture fills it. iOS
       Safari fits a live camera into a size of its own, whatever the page says,
       which no browser here does: sizes that filled the box here left bands on
       the owner's iPhone. So the page draws the picture itself (since
       2027-01-01), and this reads the screen with the video made invisible. A
       stand-in camera, tall as an iPhone's and then wide, shows sixteen greys
       in the middle square of its frame and pink outside it; the box must show
       the sixteen in their places, to its very edges. Not in WebKit: on Windows
       Playwright's has no camera of any kind. */
    if (ENGINE !== 'webkit') {
      const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
      await phone.addInitScript(() => {
        try { localStorage.setItem('nose-age-ok', '1'); } catch (e) {}
        const size = /frame=(\d+)x(\d+)/.exec(location.search);
        if (!size) return;
        const c = document.createElement('canvas'), g = c.getContext('2d'), w = c.width = +size[1], h = c.height = +size[2], s = Math.min(w, h) / 4;
        const draw = () => {
          g.fillStyle = '#f0f'; g.fillRect(0, 0, w, h);
          for (let i = 0; i < 16; i++) { const v = 15 + 15 * (i * 7 % 16); g.fillStyle = `rgb(${v},${v},${v})`; g.fillRect(w / 2 + (i % 4 - 2) * s, h / 2 + ((i >> 2) - 2) * s, s, s); }
        };
        setInterval(draw, 50);
        navigator.mediaDevices.enumerateDevices = async () => [{ kind: 'videoinput', deviceId: 'stand-in', label: 'Back Camera' }];
        navigator.mediaDevices.getUserMedia = async () => {
          draw();
          const stream = c.captureStream(30);
          stream.getVideoTracks()[0].applyConstraints = async () => {};   // the 4:3 the scanner asks for: an iPhone answers with a tall 3:4 frame
          return stream;
        };
        new MutationObserver(() => { const v = document.querySelector('#qrReader video'); if (v) v.style.opacity = 0; }).observe(document, { childList: true, subtree: true });
      });
      const q = await phone.newPage(), blank = await phone.newPage();
      q.on('pageerror', e => pageErrors.push(e.message));
      for (const frame of ['480x640', '1280x720']) {
        await q.goto(`${BASE}/app?frame=${frame}`);
        await q.click('#startScannerButton');
        await q.waitForFunction(() => !document.getElementById('stopScannerButton').disabled, null, { timeout: 8000 }).catch(() => {});
        await q.waitForSelector('.scanner-view', { state: 'attached', timeout: 5000 }).catch(() => {});   // the first frame, late on a slow machine
        await q.evaluate(() => document.getElementById('qrReader').scrollIntoView({ block: 'center' }));   // clear of the header
        await q.waitForTimeout(300);
        const shot = (await q.locator('#qrReader').screenshot()).toString('base64');
        /* read just inside the box's sides and on both sides of every line of the grid */
        const wrong = await blank.evaluate(async src => {
          const i = new Image(); i.src = src; await i.decode();
          const c = document.createElement('canvas'), g = c.getContext('2d'), W = c.width = i.width, H = c.height = i.height, out = [];
          g.drawImage(i, 0, 0);
          const places = [.01, .125, .23, .27, .375, .48, .52, .625, .73, .77, .875, .99];
          for (const v of places) for (const u of places) {
            if ((u < .1 || u > .9) && (v < .1 || v > .9)) continue;   // the box's round corners
            const x = Math.floor(u * W), y = Math.floor(v * H), want = 15 + 15 * ((Math.floor(v * 4) * 4 + Math.floor(u * 4)) * 7 % 16);
            const [r, gr] = g.getImageData(x, y, 1, 1).data;
            if (Math.abs(r - want) > 6 || Math.abs(gr - want) > 6) out.push(`${x},${y}: ${r} not ${want}`);
          }
          if (Math.abs(W - H) > 1) out.push(`the box is ${W} x ${H}`);
          return out;
        }, `data:image/png;base64,${shot}`);
        check(`phone, a ${frame} camera: its middle square fills the camera's box to the edges, even with the video itself unseen`, !wrong.length, `${wrong.length} of 140 places wrong: ${wrong.slice(0, 3).join('; ')}`);
      }
      await q.click('#stopScannerButton').catch(() => {});
      await q.waitForTimeout(300);
      check('...and after "Stop camera" the box is empty, so it says where the preview goes', await q.evaluate(() => document.getElementById('qrReader').childNodes.length === 0));
      await phone.close();
    }

    /* A failed link read is said in a status region. */
    await p.route('**/api/coa', route => route.fulfill({ status: 422, contentType: 'application/json',
      body: JSON.stringify({ error: 'That report could not be read reliably.', reasons: ['made up for this check'] }) }));
    await p.click('#urlTab');
    await p.fill('#coaUrl', LINK_URL);
    await p.click('#validateUrlButton');
    await p.waitForFunction(() => /could not be read reliably/.test(document.getElementById('urlMessage').textContent));
    check('a failed link read puts its sentence in an element with role "status"',
      (await p.getAttribute('#urlMessage', 'role')) === 'status' && await p.isVisible('#urlMessage')
        && (await t('#urlMessage')) === 'That report could not be read reliably. made up for this check.', await t('#urlMessage'));
    /* Netlify's rate limit answers a plain-text 429 (since 2026-11-14,
       "Rate limits at Netlify's edge"): the page says so, not that the
       reader could not be reached. */
    await p.unroute('**/api/coa');
    await p.route('**/api/coa', route => route.fulfill({ status: 429, contentType: 'text/plain', body: 'Too Many Requests' }));
    await p.click('#validateUrlButton');
    await p.waitForFunction(() => /last minute/.test(document.getElementById('urlMessage').textContent));
    check('a 429 from Netlify\'s rate limit says to wait a minute',
      (await t('#urlMessage')) === 'Too many reports read from this connection in the last minute. Wait a minute, then try again.', await t('#urlMessage'));
    check('the Manual message is a status region too',
      (await p.getAttribute('#manualMessage', 'role')) === 'status');

    /* A manual row's remove button is named for the row's compound. */
    await p.click('#manualTab');
    const removeLabel = () => p.getAttribute('#manualRows tr:nth-child(1) .remove-row', 'aria-label');
    const was = await removeLabel();
    await p.selectOption('#manualRows tr:nth-child(1) .manual-terpene', 'linalool');
    check('a manual row\'s remove label follows its compound: "Remove Limonene", then "Remove Linalool"',
      was === 'Remove Limonene' && (await removeLabel()) === 'Remove Linalool', `${was} -> ${await removeLabel()}`);

    /* /account/reset/ (since 2026-11-14, "A password reset that finishes"; the
       link carries the code since 2026-12-14, "Email links carry the code"):
       the code leaves the address at once, nothing is sent until the button,
       then the address, the code and the new password go to auth-reset-finish
       - the request a code typed on /account/ makes. No token_hash and no
       Supabase session is ever sent. */
    const finishes = [];
    await p.route('**/.netlify/functions/auth-reset-finish', async route => {
      finishes.push(route.request().postData() || '');
      await route.fulfill({ status: 200, contentType: 'application/json',
        body: JSON.stringify({ status: 'password-set', message: 'Your password is changed, and every device was signed out. Sign in with the new one.' }) });
    });
    const fv = sel => p.inputValue(sel);
    const resetView = () => Promise.all(['#newpass-form', '#newpass-nolink', '#newpass-older', '#newpass-done'].map(s => p.isVisible(s)));
    const sentBodies = () => finishes.map(b => { try { return JSON.parse(b); } catch { return b; } });
    const here = () => { const u = new URL(p.url()); return u.pathname + u.search + u.hash; };
    const openReset = async tail => { finishes.length = 0; await p.goto('about:blank'); await p.goto(BASE + '/account/reset/' + tail); await p.waitForFunction(() => location.hash === '' && location.search === ''); };

    await openReset('#code=48291375&type=recovery');
    check('reset page: the email link\'s code (8 digits) leaves the address at once and fills the code box; the form shows, without the older-email note; nothing is sent',
      [here(), await fv('#newpass-code'), await fv('#newpass-email'), await resetView(), finishes.length], ['/account/reset/', '48291375', '', [true, false, false, false], 0]);
    await p.click('#newpass-submit');
    const noEmail = await t('#newpass-message');
    await p.fill('#newpass-email', 'kim+nose@example.test');
    await p.fill('#newpass-password', 'short');
    await p.click('#newpass-submit');
    check('reset page: no address, or under 10 characters, is refused on the page, and nothing is sent',
      [noEmail, await t('#newpass-message'), finishes.length], ['Enter the email address the code was sent to.', 'Use at least 10 characters.', 0]);
    await p.fill('#newpass-code', ' 4829 1375 ');
    await p.fill('#newpass-password', 'a brand new password');
    await p.click('#newpass-submit');
    await p.waitForSelector('#newpass-done:not([hidden])');
    check('reset page: the button sends the address as typed (the "+" kept), the code with its spaces dropped and the password - once, nothing else - and the page says to sign in',
      [sentBodies(), await p.isVisible('#newpass-form'), (await t('#newpass-done')).startsWith('Your password is changed')],
      [[{ email: 'kim+nose@example.test', code: '48291375', password: 'a brand new password' }], false, true]);

    for (const [name, tail, code] of [['6 digits', '#code=482913&type=recovery', '482913'], ['10 digits', '#code=4829137561&type=recovery', '4829137561']]) {
      await openReset(tail);
      check('reset page: a code of ' + name + ' in the link fills the box', [await fv('#newpass-code'), await resetView()], [code, [true, false, false, false]]);
    }
    for (const [name, tail] of [['no link at all', ''], ['a code of 5 digits', '#code=48291&type=recovery'], ['a code of 11 digits', '#code=48291375612&type=recovery'],
      ['a code of a sign-up link', '#code=48291375&type=signup'], ['a code after "?" (never read from the query)', '?code=48291375&type=recovery'], ['letters in the code', '#code=4829abcd&type=recovery']]) {
      await openReset(tail);
      check('reset page: ' + name + ' - it says the reset email\'s link is needed and shows no form',
        [await resetView(), finishes.length], [[false, true, false, false], 0]);
    }
    /* An email sent before 2026-12-14: its link carries a hash of the code, or Supabase's own session. Neither is sent anywhere. */
    const HASH = 'pkce_' + 'c'.repeat(40), SESSION = 'aaa.bbb.ccc';
    for (const [name, tail] of [['a token_hash after "#"', '#token_hash=' + HASH + '&type=recovery'], ['a token_hash after "?"', '?token_hash=' + HASH + '&type=recovery'],
      ['Supabase\'s session after "#"', '#access_token=' + SESSION + '&refresh_token=r&type=recovery']]) {
      await openReset(tail);
      const view = [await resetView(), await fv('#newpass-code')];
      await p.fill('#newpass-email', 'kim@example.test');
      await p.fill('#newpass-code', '12345678');
      await p.fill('#newpass-password', 'a brand new password');
      await p.click('#newpass-submit');
      await p.waitForSelector('#newpass-done:not([hidden])');
      check('reset page: an older email\'s link with ' + name + ' leaves the address, shows the form with the older-email note and an empty code box; what is sent is the address, the code typed and the password - never the hash or the session',
        [view, sentBodies(), JSON.stringify(sentBodies()).includes(HASH), JSON.stringify(sentBodies()).includes(SESSION), JSON.stringify(sentBodies()).includes('token_hash')],
        [[[true, false, true, false], ''], [{ email: 'kim@example.test', code: '12345678', password: 'a brand new password' }], false, false, false]);
    }

    /* /account/confirmed/ (since 2026-11-15, "A confirmation page"): Supabase's
       session leaves the address at once and goes nowhere. */
    const confirmCalls = [];
    p.on('request', r => { if (/\/(\.netlify\/functions|api)\//.test(new URL(r.url()).pathname)) confirmCalls.push(r.url()); });
    const vis = () => Promise.all(['#confirmed-ok', '#confirmed-failed', '#confirmed-nolink'].map(s => p.isVisible(s)));
    await p.goto('about:blank');
    await p.goto(BASE + '/account/confirmed/#access_token=' + SESSION + '&refresh_token=r&expires_in=3600&token_type=bearer&type=signup');
    await p.waitForFunction(() => location.hash === '');
    check('confirmed page: from a confirmation link, the session leaves the address at once, nothing is sent, and it says the address is confirmed',
      [new URL(p.url()).pathname + new URL(p.url()).hash, await vis(), confirmCalls.length], ['/account/confirmed/', [true, false, false], 0]);
    await p.goto('about:blank');
    await p.goto(BASE + '/account/confirmed/#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired');
    await p.waitForFunction(() => location.hash === '');
    check('confirmed page: from an expired link, it says so',
      [await vis(), confirmCalls.length], [[false, true, false], 0]);
    await p.goto('about:blank');
    await p.goto(BASE + '/account/confirmed/?error=access_denied&error_code=otp_expired');
    await p.waitForFunction(() => location.search === '');
    check('confirmed page: an error after "?" alone says expired too, and leaves the address',
      [await vis(), confirmCalls.length], [[false, true, false], 0]);

    /* Since 2026-12-14 the email's link carries the code to this page, which asks for the address and the password. */
    const confirms = [];
    let confirmAnswer = () => [200, { status: 'signed-in' }];
    await p.route('**/.netlify/functions/auth-confirm', async route => {
      confirms.push(route.request().postData());
      const [status, body] = confirmAnswer();
      await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    });
    const cview = () => Promise.all(['#confirmed-ask', '#confirmed-older', '#confirmed-ok', '#confirmed-failed', '#confirmed-nolink', '#confirmed-signin', '#confirmed-done'].map(s => p.isVisible(s)));
    const openConfirmed = async tail => { confirms.length = 0; confirmCalls.length = 0; await p.goto('about:blank'); await p.goto(BASE + '/account/confirmed/' + tail); await p.waitForFunction(() => location.hash === '' && location.search === ''); };
    const REFUSED_CONFIRM = 'That code is wrong or has expired. Check the newest email. After five tries, wait an hour.';
    await openConfirmed('#code=73920418&type=signup');
    check('confirmed page: from the new link, the code leaves the address at once and fills the box; the form shows (no older-email note, no sign-in button); nothing is sent until the button',
      [here(), await fv('#confirmed-code'), await fv('#confirmed-email'), await cview(), confirms.length, confirmCalls.length], ['/account/confirmed/', '73920418', '', [true, false, false, false, false, false, false], 0, 0]);
    await p.click('#confirmed-submit');
    const cNoEmail = await t('#confirmed-message');
    await p.fill('#confirmed-email', 'Real+Person@Example.test');
    await p.click('#confirmed-submit');
    const cNoPass = await t('#confirmed-message');
    await p.fill('#confirmed-password', 'short');
    await p.click('#confirmed-submit');
    check('confirmed page: no address, no password, or under 10 characters, is refused on the page, and nothing is sent',
      [cNoEmail, cNoPass, await t('#confirmed-message'), confirms.length], ['Enter the email address you signed up with.', 'Use at least 10 characters.', 'Use at least 10 characters.', 0]);
    await p.fill('#confirmed-password', 'the real person password');
    confirmAnswer = () => [400, { error: 'code-refused', message: REFUSED_CONFIRM }];
    await p.click('#confirmed-submit');
    await p.waitForFunction(t => document.getElementById('confirmed-message').textContent === t, REFUSED_CONFIRM);
    check('confirmed page: a refused code shows the server\'s sentence and keeps the form, with the code and the address in it, so a slip can be fixed',
      [await cview(), await fv('#confirmed-code'), await fv('#confirmed-email')], [[true, false, false, false, false, false, false], '73920418', 'Real+Person@Example.test']);
    confirmAnswer = () => [200, { status: 'signed-in' }];
    await p.click('#confirmed-submit');
    await p.waitForSelector('#confirmed-done', { state: 'visible' });
    check('confirmed page: the button sends the address as typed (the "+" kept), the code and the password - the same three fields each time, nothing else - and the page says the address is confirmed and the person signed in',
      [confirms.map(c => JSON.parse(c)), await cview(), await fv('#confirmed-password')],
      [Array(2).fill({ email: 'Real+Person@Example.test', code: '73920418', password: 'the real person password' }), [false, false, false, false, false, false, true], '']);
    for (const [name, tail] of [['a token_hash after "#"', '#token_hash=' + HASH + '&type=signup'], ['a token_hash after "?"', '?token_hash=' + HASH + '&type=signup']]) {
      await openConfirmed(tail);
      const before = [await cview(), await fv('#confirmed-code'), confirmCalls.length];
      await p.fill('#confirmed-email', 'real@example.test');
      await p.fill('#confirmed-code', '12345678');
      await p.fill('#confirmed-password', 'the real person password');
      await p.click('#confirmed-submit');
      await p.waitForSelector('#confirmed-done', { state: 'visible' });
      check('confirmed page: an older email\'s link with ' + name + ' leaves the address, shows the form with the older-email note and an empty code box; only the address, the code typed and the password are sent - never the hash',
        [before, confirms.map(c => JSON.parse(c)), confirms.join('').includes(HASH)],
        [[[true, true, false, false, false, false, false], '', 0], [{ email: 'real@example.test', code: '12345678', password: 'the real person password' }], false]);
    }
    for (const [name, tail] of [['a reset link\'s code', '#code=73920418&type=recovery'], ['a reset link\'s hash', '?token_hash=' + HASH + '&type=recovery'], ['a code of 5 digits', '#code=73920&type=signup'], ['a code after "?"', '?code=73920418&type=signup']]) {
      await openConfirmed(tail);
      check('confirmed page: ' + name + ' is not read here', [await cview(), confirmCalls.length], [[false, false, false, false, true, true, false], 0]);
    }
    await p.unroute('**/.netlify/functions/auth-confirm');
    confirmCalls.length = 0;
    await p.goto(BASE + '/account/confirmed/');
    check('confirmed page: opened without a link, it says the email\'s link is needed',
      [await vis(), confirmCalls.length], [[false, false, true], 0]);

    /* /account/: the codes (6 to 10 digits) from the confirmation and reset emails
       (since 2026-11-25, "Six-digit email codes on /account/"). Every
       account function is stood in for; what the page sends is recorded. */
    await p.unroute('**/.netlify/functions/auth-reset-finish');
    const posted = {};
    let signedIn = false, codeOk = false;
    const REFUSED_TEXT = 'That code is wrong or has expired. Check the newest email. After five tries, wait an hour.';
    const stub = (name, reply) => p.route(`**/${name}`, async route => {
      (posted[name] = posted[name] || []).push(JSON.parse(route.request().postData() || '{}'));
      const [status, body] = reply();
      await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    });
    await p.route('**/.netlify/functions/auth-me', route => route.fulfill({ status: 200, contentType: 'application/json',
      body: JSON.stringify(signedIn ? { signedIn: true, email: 'new@example.test', subscription: 'free' } : { signedIn: false, subscription: 'none' }) }));
    await stub('api/auth-signup', () => [200, { status: 'submitted', message: 'Check your email for a code, or use the link in it.' }]);
    await stub('api/auth-login', () => [403, { error: 'email-not-confirmed', message: 'Confirm your email address first — check your inbox.' }]);
    await stub('.netlify/functions/auth-confirm', () => {
      if (codeOk) signedIn = true;
      return codeOk ? [200, { status: 'signed-in' }] : [400, { error: 'code-refused', message: REFUSED_TEXT }];
    });
    await stub('.netlify/functions/auth-reset', () => [200, { status: 'submitted', message: 'If that address has an account, an email with a code is on its way.' }]);
    await stub('.netlify/functions/auth-reset-finish', () => [200, { status: 'password-set', message: 'Your password is changed, and every device was signed out. Sign in with the new one.' }]);
    const focused = () => p.evaluate(() => document.activeElement && document.activeElement.id);
    const val = sel => p.inputValue(sel);
    await p.goto(`${BASE}/account/`);
    await p.waitForSelector('#state-signedout', { state: 'visible' });
    await p.click('#tab-signup');
    await p.fill('#signup-email', 'new@example.test');
    await p.fill('#signup-password', 'a long enough password');
    await p.check('#signup-age');
    await p.click('#signup-submit');
    await p.waitForSelector('#signup-code', { state: 'visible' });
    check('account page: after sign-up, the form gives way to the code step, focus on the code, the address and the message shown',
      [await p.isVisible('#signup-form'), await focused(), await t('#signup-code-sent'), await t('#signup-code-message'),
        await p.getAttribute('#signup-code-input', 'autocomplete'), await p.getAttribute('#signup-code-input', 'inputmode'), await t('label[for="signup-code-input"]')],
      [false, 'signup-code-input', 'Enter the code from the email to new@example.test.', 'Check your email for a code, or use the link in it.',
        'one-time-code', 'numeric', 'Code from the email']);
    check('account page: the code boxes take 6 to 10 digits (the dashboard setting decides) and room for spaces in a pasted one',
      [await p.getAttribute('#signup-code-input', 'pattern'), await p.getAttribute('#signup-code-input', 'maxlength'), await p.getAttribute('#reset-code-input', 'pattern'), await p.getAttribute('#reset-code-input', 'maxlength')],
      ['\\d{6,10}', '14', '\\d{6,10}', '14']);
    const refusedOnPage = [];
    for (const bad of ['12345', '12345678901', '12a456', '']) {
      await p.fill('#signup-code-input', bad);
      await p.click('#signup-code-submit');
      refusedOnPage.push([await t('#signup-code-message'), (posted['.netlify/functions/auth-confirm'] || []).length]);
    }
    check('account page: a code of 5 or 11 digits, with a letter, or empty is refused on the page, and nothing is sent',
      refusedOnPage, Array(4).fill(['Enter the code from the email.', 0]));
    await p.fill('#signup-code-input', '000000');
    await p.press('#signup-code-input', 'Enter');
    await p.waitForFunction(t => document.getElementById('signup-code-message').textContent === t, REFUSED_TEXT);
    check('account page: Enter sends the address, the code and the password typed at sign-up; a refused code shows the server\'s sentence',
      posted['.netlify/functions/auth-confirm'], [{ email: 'new@example.test', code: '000000', password: 'a long enough password' }]);
    codeOk = true;
    await p.fill('#signup-code-input', '482913');
    await p.click('#signup-code-submit');
    await p.waitForSelector('#state-signedin', { state: 'visible' });
    check('account page: the right code signs the person in, and the signed-in view shows',
      [posted['.netlify/functions/auth-confirm'].at(-1), await p.isVisible('#state-signedout'), await t('#acct-email')],
      [{ email: 'new@example.test', code: '482913', password: 'a long enough password' }, false, 'new@example.test']);

    signedIn = false;
    await p.goto(`${BASE}/account/`);
    await p.waitForSelector('#state-signedout', { state: 'visible' });
    check('account page: opened again, sign-in shows, and no code step',
      [await p.isVisible('#panel-login'), await p.isVisible('#signup-code')], [true, false]);
    await p.fill('#login-email', 'old@example.test');
    await p.fill('#login-password', 'the password typed to sign in');
    await p.click('#login-submit');
    await p.waitForSelector('#signup-code', { state: 'visible' });
    check('account page: signing in to an address not yet confirmed opens the code step for that address, with the server\'s sentence',
      [await p.getAttribute('#tab-signup', 'aria-selected'), await focused(), await t('#signup-code-sent'), await t('#signup-code-message'), await t('#login-message')],
      ['true', 'signup-code-input', 'Enter the code from the email to old@example.test.', 'Confirm your email address first — check your inbox.', '']);
    codeOk = false;
    await p.fill('#signup-code-input', '000000');
    await p.click('#signup-code-submit');
    await p.waitForFunction(t => document.getElementById('signup-code-message').textContent === t, REFUSED_TEXT);
    check('account page: a code entered after signing in carries the password typed to sign in',
      posted['.netlify/functions/auth-confirm'].at(-1), { email: 'old@example.test', code: '000000', password: 'the password typed to sign in' });
    await p.click('#signup-code-restart');
    check('account page: "Start again" goes back to the sign-up form',
      [await p.isVisible('#signup-form'), await p.isVisible('#signup-code'), await focused()], [true, false, 'signup-email']);

    await p.click('#tab-login');
    await p.click('#show-reset');
    await p.fill('#reset-email', 'kim@example.test');
    await p.click('#reset-submit');
    await p.waitForSelector('#reset-code', { state: 'visible' });
    check('account page: after a reset request, a code and a new password are asked for, focus on the code',
      [await p.isVisible('#reset-request'), await focused(), await t('#reset-code-message'), await p.getAttribute('#reset-password', 'autocomplete'), await p.getAttribute('#reset-password', 'minlength')],
      [false, 'reset-code-input', 'If that address has an account, an email with a code is on its way.', 'new-password', '10']);
    await p.fill('#reset-code-input', '3055184271');   // ten digits: the dashboard may be set to 10
    await p.fill('#reset-password', 'short');
    await p.click('#reset-code-submit');
    check('account page: a new password under 10 characters is refused on the page, and nothing is sent',
      [await t('#reset-code-message'), (posted['.netlify/functions/auth-reset-finish'] || []).length], ['Use at least 10 characters.', 0]);
    await p.fill('#reset-password', 'a brand new password');
    await p.press('#reset-password', 'Enter');
    await p.waitForSelector('#panel-login', { state: 'visible' });
    check('account page: the code, the address and the password are sent once; then sign-in shows with the address and the server\'s sentence',
      [posted['.netlify/functions/auth-reset-finish'], await p.isVisible('#panel-reset'), await val('#login-email'), await t('#login-message'), await focused()],
      [[{ email: 'kim@example.test', code: '3055184271', password: 'a brand new password' }], false, 'kim@example.test',
        'Your password is changed, and every device was signed out. Sign in with the new one.', 'login-password']);
    check('account page: none of it sent a token_hash, and the reset went to auth-reset once',
      [JSON.stringify(posted).includes('token_hash'), posted['.netlify/functions/auth-reset']], [false, [{ email: 'kim@example.test' }]]);
    /* Log out: what the page shows when the server answers, and when it does not
       (since 2026-12-21). A refused sweep still signs this browser out. */
    const SWEEP_TEXT = 'You are signed out here, but we could not sign out your other devices. Try again, or change your password.';
    const NET_TEXT = 'Network problem. Check your connection and try again.';
    const logouts = [];
    let logoutAnswer = null;   // [status, body], or null to abort the request
    await p.route('**/.netlify/functions/auth-logout', async route => {
      logouts.push(JSON.parse(route.request().postData() || '{}'));
      if (!logoutAnswer) return route.abort();
      const [status, body] = logoutAnswer;
      if (status === 200 || status === 503) signedIn = false;
      await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    });
    const openSignedIn = async () => { signedIn = true; logouts.length = 0; await p.goto(BASE + '/account/'); await p.waitForSelector('#state-signedin', { state: 'visible' }); };
    const outcome = async () => [await p.isVisible('#state-signedin'), await p.isVisible('#state-signedout'),
      await p.isVisible('#login-message') ? await t('#login-message') : null, await p.isVisible('#session-message') ? await t('#session-message') : null];
    await openSignedIn();
    logoutAnswer = [503, { status: 'partial', everywhere: false, message: SWEEP_TEXT }];
    await p.click('#logout-all');
    await p.waitForSelector('#state-signedout', { state: 'visible' });
    await p.waitForSelector('#login-message:not([hidden])');
    check('account page: "Log out on every device" answered 503 partial shows signed out, with the server\'s sentence in the sign-in message',
      [logouts, ...await outcome()], [[{ everywhere: true }], false, true, SWEEP_TEXT, null]);
    await openSignedIn();
    logoutAnswer = null;
    await p.click('#logout-all');
    await p.waitForSelector('#session-message:not([hidden])');
    check('account page: "Log out on every device" with no reply stays signed in and says it was a network problem',
      await outcome(), [true, false, null, NET_TEXT]);
    await p.goto(BASE + '/account/');
    await p.waitForSelector('#state-signedin', { state: 'visible' });
    await p.click('#logout');
    await p.waitForSelector('#session-message:not([hidden])');
    check('account page: "Log out" with no reply stays signed in and says it was a network problem',
      await outcome(), [true, false, null, NET_TEXT]);
    await openSignedIn();
    logoutAnswer = [200, { status: 'signed-out', everywhere: true }];
    await p.click('#logout-all');
    await p.waitForSelector('#state-signedout', { state: 'visible' });
    check('account page: "Log out on every device" answered 200 shows signed out with no message',
      [logouts, ...await outcome()], [[{ everywhere: true }], false, true, null, null]);
    await p.unroute('**/.netlify/functions/auth-logout');

    for (const name of ['.netlify/functions/auth-me', ...Object.keys(posted)]) await p.unroute(`**/${name}`);

    /* A result across product forms says so (since 2026-11-16). Three jars
       as a confirmed report saves them, two with a form. */
    await p.addInitScript(() => {
      try {
        localStorage.setItem('nose-age-ok', '1');
        localStorage.setItem('nose-palate-v1', JSON.stringify([
          { id: 'saved-form-flower', name: 'Form flower', subtitle: '3 measured compounds', terps: { limonene: 0.6, myrcene: 0.3, linalool: 0.1 }, form: 'flower', testedOn: '2020-01-02' },
          { id: 'saved-form-vape', name: 'Form vape', subtitle: '3 measured compounds', terps: { limonene: 5.8, myrcene: 3.1, linalool: 1.2 }, form: 'vape', testedOn: '<b>2026</b>' },
          { id: 'saved-form-none', name: 'Form none', subtitle: '3 measured compounds', terps: { limonene: 0.5, myrcene: 0.4, linalool: 0.1 } }]));
      } catch (e) {}
    });
    await p.goto(`${BASE}/app`);
    await p.click('#sampleTab');   // the matcher opens on Scan QR since 2026-11-17
    await p.waitForSelector('#candidateSamples .sample-chip[data-profile="saved-form-vape"]');
    const pick = async (palate, candidate) => {
      for (const on of await p.$$eval('#palateSamples .sample-chip[aria-pressed="true"]', ns => ns.map(n => n.dataset.profile))) await p.click(`#palateSamples .sample-chip[data-profile="${on}"]`);
      await p.click(`#palateSamples .sample-chip[data-profile="${palate}"]`);
      await p.click(`#candidateSamples .sample-chip[data-profile="${candidate}"]`);
      return [await p.isVisible('#resultFormNote'), await p.textContent('#resultFormNote'), await p.textContent('#resultBadge')];
    };
    check('a flower palate against a vape: the result says they are different kinds of product, beside its label',
      await pick('saved-form-flower', 'saved-form-vape'),
      [true, 'These are different kinds of product: flower and a vape. The score compares the shape of their terpene profiles, not their intensity.', 'Close match']);
    check('...flower against flower: no note', (await pick('saved-form-flower', 'saved-form-flower')).slice(0, 2), [false, '']);
    check('...a jar with no form on either side: no note',
      [(await pick('saved-form-none', 'saved-form-vape'))[0], (await pick('saved-form-flower', 'saved-form-none'))[0], (await pick('lemon-tart', 'saved-form-vape'))[0]], [false, false, false]);
    /* The result's test date, from jars kept in this browser (2026-12-22). */
    const dateOf = async candidate => { await pick('saved-form-flower', candidate); return [await p.isVisible('#resultDate'), (await p.textContent('#resultDate')).replace(/ \d+ days ago$/, ' N days ago')]; };
    check('a saved jar that kept its test date shows it, an old one with no label', await dateOf('saved-form-flower'), [true, 'Tested Jan 2, 2020 · N days ago']);
    check('...a sample jar, which has no report: no date line', await dateOf('cold-creek'), [false, '']);
    check('...a saved jar with no date, or one that is not a day: unknown', [await dateOf('saved-form-none'), await dateOf('saved-form-vape')],
      [[true, 'Test date unknown for this jar'], [true, 'Test date unknown for this jar']]);
    await ctx.close();
  }

  check('no uncaught error on the page', pageErrors.length === 0, pageErrors.join(' | '));
  check('every request to the handler had a reply waiting', queue.length === 0 && sent.length === 8 + FRESHNESS.length + DATED.length + 4,
    `${sent.length} requests, ${queue.length} replies unused`);
} finally {
  await browser.close();
}
ran.push(engine);
}
ENGINE = null;
check(`the cases ran in ${ran.join(', ')}`, !process.env.NOSE_ENGINES ? ran.join() === ALL_ENGINES.join() : true);
} finally {
  server.close();
  fs.rmSync(tmp, { recursive: true, force: true });
}

finished = true;
if (failures) {
  console.log(`\ninput-paths: ${failures} failure${failures === 1 ? '' : 's'}`);
  process.exit(1);
}
console.log('\ninput-paths clean');
