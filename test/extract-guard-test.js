#!/usr/bin/env node
'use strict';
/* NOSE - the limit on reading a PDF (netlify/functions/lib/extract-guard.js), offline.
 *
 *   node test/extract-guard-test.js   -> "extract-guard clean", or FAIL lines and exit 1
 *
 * What it holds, each case in a process of its own so that what it measures is
 * that process's:
 *   - the reading of a real report is the text lib/extract-text.js gives, and
 *     the bytes handed in are not touched
 *   - a PDF that asks for far more memory than a report ever does is refused,
 *     quickly, and the process's peak memory stays well below what it takes
 *     unlimited (the unlimited figures are in the 2026-12-14 report)
 *   - a PDF that keeps the reader busy for longer than the limit is cut at the
 *     limit, while the calling thread's timers go on running (the point of the
 *     worker: a timer on the reader's own thread is not given a turn)
 *   - a reading that ends in the worker's death, or that never starts, is told
 *     apart from a limit: dead after it said ready is a refusal; never ready
 *     is a reading in the function itself and one fixed log line
 *   - lib/read-report.js and the scheduled reader's limits agree: a refused PDF
 *     reaches the person as the sentence a PDF that could not be read has
 *     always had
 * The inputs are built in memory by test/lib/heavy-pdf.js and never committed. */

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const LIB = path.join(ROOT, 'netlify/functions/lib');
const FIX = path.join(ROOT, 'test/fixtures/pdf');

/* ----------------------------------------------------------------- the child */
/* One reading, printed as one JSON line:
     node test/extract-guard-test.js --child <pdf file> '<limits json>' */
if (process.argv[2] === '--child') {
  (async () => {
    const { extractCoaTextGuarded } = require(path.join(LIB, 'extract-guard.js'));
    const bytes = fs.readFileSync(process.argv[3]);
    const before = crypto.createHash('sha1').update(bytes).digest('hex');
    const limits = JSON.parse(process.argv[4] || '{}');
    let last = Date.now(), gap = 0;
    const beat = setInterval(() => { const now = Date.now(); gap = Math.max(gap, now - last - 25); last = now; }, 25);
    const t = Date.now();
    const out = { outcome: 'ok' };
    try { const r = await extractCoaTextGuarded(bytes, { limits }); out.textChars = r.text.length; out.pages = r.pages; }
    catch (e) { out.outcome = e && e.code === 'NOSE_EXTRACT_LIMIT' ? 'refused' : 'error'; out.reason = e.reason || null; out.name = e.name; }
    out.ms = Date.now() - t;
    clearInterval(beat);
    gap = Math.max(gap, Date.now() - last - 25);
    out.loopGapMs = gap;
    out.bytesIntact = bytes.length > 0 && crypto.createHash('sha1').update(bytes).digest('hex') === before;
    out.maxRssMB = Math.round(process.resourceUsage().maxRSS / 1024);
    process.stdout.write(JSON.stringify(out) + '\n');
    process.exit(0);
  })();
  return;
}

/* ----------------------------------------------------------------- the checks */
let finished = false;
process.on('exit', code => {
  if (!finished && code === 0) { process.stderr.write('extract-guard: stopped early - NOT clean\n'); process.exitCode = 1; }
});
let failures = 0;
function check(label, actual, expected) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (!ok) failures++;
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${label}${ok ? '' : `\n        got  ${JSON.stringify(actual)}\n        want ${JSON.stringify(expected)}`}`);
}
const within = (v, lo, hi) => typeof v === 'number' && v >= lo && v <= hi;

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nose-guard-'));
const put = (name, buf) => { const f = path.join(tmp, name); fs.writeFileSync(f, buf); return f; };
/* Each case a fresh process; a process that does not answer in `cap` ms is a FAIL. */
function child(file, limits = {}, cap = 30000) {
  const r = spawnSync(process.execPath, [__filename, '--child', file, JSON.stringify(limits)], { encoding: 'utf8', timeout: cap, maxBuffer: 1 << 24 });
  if (r.error && r.error.code === 'ETIMEDOUT') return { outcome: 'no answer within ' + cap + ' ms' };
  try { return JSON.parse(r.stdout.trim().split('\n').pop()); } catch { return { outcome: `child died: exit ${r.status} ${r.signal || ''}` }; }
}

(async () => {
  const heavy = require('./lib/heavy-pdf');
  const guard = require(path.join(LIB, 'extract-guard.js'));
  const { extractCoaText } = require(path.join(LIB, 'extract-text.js'));
  const { LIMITS } = guard;
  const readReport = require(path.join(LIB, 'read-report.js'));
  const schedule = require(path.join(LIB, 'b2b-schedule.js'));
  const fetchLimits = require(path.join(LIB, 'fetch-report.js')).LIMITS;

  /* ---------------------------------------- the limits, against the reader's clock */
  check('the limits are fixed and named', Object.keys(LIMITS).sort(), ['HEAP_MB', 'MAX_TEXT_CHARS', 'RSS_GROWTH_MB', 'SAMPLE_MS', 'START_MS', 'WALL_MS']);
  check('a read starting at the scheduled reader\'s last moment - its pause, a full fetch, then this limit - ends before it gives up on the read',
    schedule.START_BUDGET_MS + schedule.PAUSE_MS + fetchLimits.TOTAL_BUDGET_MS + LIMITS.WALL_MS + 300 < schedule.HARD_STOP_MS, true);
  check('read-report reads through the guard by default', /require\('\.\/extract-guard'\)/.test(fs.readFileSync(path.join(LIB, 'read-report.js'), 'utf8')), true);

  /* ------------------------------------------------ a real report reads as it always did */
  const names = ['KAY-CAR-001.pdf', 'ACS-PRR-001.pdf', 'Grease_monkey_live_resin.pdf'];
  for (const n of names) {
    const bytes = fs.readFileSync(path.join(FIX, n));
    const direct = await extractCoaText(bytes);
    const guarded = await guard.extractCoaTextGuarded(bytes);
    check(`${n}: the guarded text is the extractor's text, page for page`, [guarded.text === direct.text, guarded.pages === direct.pages, guarded.text.length > 200], [true, true, true]);
  }
  const one = child(path.join(FIX, 'ACS-PRR-001.pdf'));
  check('the biggest fixture, in a process of its own: read, bytes untouched, inside the limits',
    [one.outcome, one.bytesIntact, within(one.ms, 1, LIMITS.WALL_MS - 1000), within(one.maxRssMB, 1, 300)], ['ok', true, true, true]);

  /* ------------------------------------------------ asks for far too much memory */
  const big = put('memory.pdf', await heavy.bigStream(400, true));
  check('the input is a file of a few KB', fs.statSync(big).size < 16384, true);
  const mem = child(big);
  check('far too much memory: refused for memory, in well under the time limit, the calling thread never stalled',
    [mem.outcome, mem.reason, within(mem.ms, 1, LIMITS.WALL_MS - 500), mem.loopGapMs < 400], ['refused', 'memory', true, true]);
  check(`...and the process's peak memory stayed within ${LIMITS.RSS_GROWTH_MB} MB of its start (unlimited, this input takes about 890 MB)`,
    within(mem.maxRssMB, 1, LIMITS.RSS_GROWTH_MB + 250), true);

  /* ------------------------------------------------ more text than any report has */
  const wordy = child(put('wordy.pdf', heavy.bigText(3)));
  check(`three MB of text on a page: refused for text (the cap is ${LIMITS.MAX_TEXT_CHARS} characters; the largest real report has about 30,000)`,
    [wordy.outcome, wordy.reason, wordy.ms < LIMITS.WALL_MS], ['refused', 'text', true]);
  const fits = child(put('fits.pdf', heavy.bigText(0.5)));
  check('half a MB of text, under the cap: read in full', [fits.outcome, fits.textChars > 400000], ['ok', true]);

  /* ------------------------------------------------ keeps the reader busy for too long */
  const slow = [
    ['one content stream of many operators, cut by a short limit', heavy.manyOps(40), 400, 350, 1400, ['time']],
    ['forms that draw the next form twice, 26 deep (never finishes unlimited)', heavy.nestedForms(26), 1500, 1400, 2900, ['time']],
    ['a font map of two million entries', heavy.bigCMap(2), 1500, 1400, 2900, ['time']],
    /* 40 pages decoding one heavy stream at once: the clock or the memory gauge, whichever is first */
    ['40 pages sharing one heavy content stream (never finishes unlimited)', heavy.sharedPages(40, 10), 1500, 100, 2900, ['time', 'memory']]
  ];
  for (const [label, pdf, wall, lo, hi, reasons] of slow) {
    const r = child(put('slow.pdf', pdf), { WALL_MS: wall });
    check(`${label}: refused inside the limit (${wall} ms), the calling thread's timers kept running`,
      [r.outcome, reasons.includes(r.reason), within(r.ms, lo, hi), r.loopGapMs < 400], ['refused', true, true, true]);
  }
  const saves = child(put('saves.pdf', heavy.deepSaves(20)), { WALL_MS: 1500 });
  check('twenty million nested saves: refused by a limit (time or memory), well inside the clock',
    [saves.outcome, ['time', 'memory'].includes(saves.reason), saves.ms < 3500], ['refused', true, true]);

  /* ------------------------------------------------ a damaged file is still an error, not a limit */
  const damaged = child(put('damaged.pdf', heavy.report().subarray(0, 500)));
  check('a cut-off file: the extractor\'s own error comes through, as it did before, and it is not a limit',
    [damaged.outcome, damaged.reason, damaged.name], ['error', null, 'InvalidPDFException']);

  /* ------------------------------------------------ a worker that dies, or never starts */
  const script = (name, body) => put(name, `const { parentPort } = require('node:worker_threads');\n${body}\n`);
  const bytes = fs.readFileSync(path.join(FIX, 'KAY-CAR-001.pdf'));
  const direct = await extractCoaText(bytes);
  const logged = [];
  const savedError = console.error;
  console.error = (...a) => logged.push(a.join(' '));
  const attempt = async (workerFile, limits) => {
    const t = Date.now();
    try { const r = await guard.extractCoaTextGuarded(bytes, { workerFile, limits }); return { ok: true, same: r.text === direct.text, ms: Date.now() - t }; }
    catch (e) { return { ok: false, code: e.code, reason: e.reason, ms: Date.now() - t }; }
  };
  const missing = await attempt(path.join(tmp, 'no-such-worker.js'));
  check('a worker that cannot start: the PDF is refused (start), never read without a limit', [missing.ok, missing.code, missing.reason], [false, 'NOSE_EXTRACT_LIMIT', 'start']);
  check('...with one fixed log line, naming nothing', logged, [guard.LOG.noWorker]);
  const never = await attempt(script('never.js', 'setInterval(() => {}, 1000);'), { START_MS: 300 });
  check('a worker that never says it is ready: given up on at START_MS, then refused (start), not read in the function',
    [never.ok, never.reason, within(never.ms, 290, 3000)], [false, 'start', true]);
  const slowStart = await attempt(script('slow-start.js', "setTimeout(() => parentPort.postMessage({ type: 'ready' }), 700); parentPort.once('message', () => {});"), { START_MS: 200 });
  check('a worker that is ready only after the start window (a loaded instance): refused (start), the PDF is not read unguarded', [slowStart.ok, slowStart.reason], [false, 'start']);
  check('...the line is not repeated for every reading', logged.length, 1);
  logged.length = 0;
  const dies = await attempt(script('dies.js', "parentPort.postMessage({ type: 'ready' }); parentPort.once('message', () => process.exit(3));"));
  check('a worker that says ready and then dies: a refusal (worker), never a second reading in the function',
    [dies.ok, dies.code, dies.reason, logged.length], [false, 'NOSE_EXTRACT_LIMIT', 'worker', 0]);
  const throws = await attempt(script('throws.js', "parentPort.postMessage({ type: 'ready' }); parentPort.once('message', () => { throw new Error('boom'); });"));
  check('a worker that throws after ready: the same refusal, the process is still here', [throws.ok, throws.reason], [false, 'worker']);
  const oom = await attempt(script('oom.js', "parentPort.postMessage({ type: 'ready' }); parentPort.once('message', () => { const a = []; for (;;) a.push(new Array(1e5).fill({ x: 1 })); });"), { HEAP_MB: 32 });
  check('a worker that fills its own heap: refused for memory, the process is still here', [oom.ok, oom.reason], [false, 'memory']);
  const hang = await attempt(script('hangs.js', "parentPort.postMessage({ type: 'ready' }); parentPort.once('message', () => { for (;;) {} });"), { WALL_MS: 500 });
  check('a worker stuck in a loop that never yields: cut at the limit', [hang.ok, hang.reason, within(hang.ms, 450, 1500)], [false, 'time', true]);
  console.error = savedError;
  check('the buffer handed in is still whole after all of this', [bytes.length > 1000, (await extractCoaText(bytes)).text === direct.text], [true, true]);

  /* ------------------------------------------------ what the person sees */
  const { readReport: read, STAGES, SCANNER } = readReport;
  const link = 'https://93.184.216.34/report.pdf';
  const stand = buffer => async () => ({ buffer, finalUrl: new URL(link) });
  const refused = await read(link, { fetch: stand(await heavy.bigStream(400, true)) });
  check('a refused PDF: stops at the extract stage with the sentence a PDF that could not be read has always had',
    [refused.stage, refused.sentence, refused.parsed], [STAGES.extract, SCANNER.unreadable, false]);
  const good = await read(link, { fetch: stand(fs.readFileSync(path.join(FIX, 'KAY-CAR-001.pdf'))) });
  check('a real report through the same default: accepted', [good.stage, good.parsed], [STAGES.accepted, true]);

  for (const f of fs.readdirSync(tmp)) fs.unlinkSync(path.join(tmp, f));
  fs.rmdirSync(tmp);
  finished = true;
  if (failures) { console.log(`extract-guard: ${failures} FAILED`); process.exitCode = 1; }
  else console.log('extract-guard clean');
})().catch(e => { console.log(`FAIL  ${e && e.stack}`); process.exitCode = 1; });
