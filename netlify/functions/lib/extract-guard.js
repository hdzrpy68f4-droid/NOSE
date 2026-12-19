'use strict';
/* NOSE - a lab report's text, read with a limit on time and on memory.
 *
 *   const { extractCoaTextGuarded } = require('./extract-guard');
 *   const { text, pages } = await extractCoaTextGuarded(bytes);   // or throws
 *
 * What it is for. lib/extract-text.js reads a PDF with pdf.js, which has no
 * limit of its own: a small file can ask it for seconds of work and gigabytes
 * of memory, and a timer on the same thread cannot stop that work, because
 * pdf.js runs as one long chain of promises that the timer never gets a turn
 * in. So here the reading happens in a worker thread, and the thread that
 * called it keeps the clock and the memory gauge:
 *
 *   time     the worker is stopped (terminate()) at WALL_MS, its own start-up
 *            included
 *   memory   the process's memory is read every SAMPLE_MS, and the worker is
 *            stopped when it has grown by RSS_GROWTH_MB since the call began.
 *            pdf.js holds a decoded stream in ArrayBuffers, which a V8 heap
 *            limit does not count, so the gauge is the whole process's memory
 *            (resident set size), not the worker's heap
 *   heap     the worker's own heap is capped as well (resourceLimits), so a
 *            reader that exhausts it dies alone, not the function
 *   text     more than MAX_TEXT_CHARS of text is not a lab report
 *
 * A reading that runs past any of these ends as a thrown Error whose `code` is
 * LIMIT_CODE and whose `reason` says which ('time', 'memory', 'text', 'worker', 'start').
 * lib/read-report.js catches every throw from its extractor and answers with
 * its one sentence for a PDF that could not be read, so a refused file reads to
 * the person exactly as an unreadable one always has. Nothing here is shown.
 *
 * The extractor is lib/extract-text.js, UNCHANGED and required by the worker
 * itself (its Math.sumPrecise polyfill is per thread, and without it pdf.js
 * returns empty pages). So the text is the text it always gave, and the
 * extractor stamp (lib/version.js hashes extract-text.js) does not move.
 *
 * HOW THE WORKER STARTS. Netlify bundles each function into one file with
 * esbuild, and a second file is not bundled for it. So the worker is this same
 * module, run again as a worker: new Worker(__filename) loads the function's
 * own bundle, and the check just below, at the top of this module, sees that
 * it is a worker and answers the parent instead of doing anything else. Run
 * from the source files (a test, a script) __filename is this file. Whether a
 * deployed function can start itself like that is only known on a deploy: if
 * the worker cannot start (no __filename, a throw from the constructor, an
 * error or exit before it says it is ready, or no "ready" within START_MS),
 * the PDF is REFUSED like one past a limit (reason 'start'), and one fixed
 * line says so: a reading with no limit on it is what this file exists to
 * prevent, and a loaded or cold instance must not turn the limit off. The
 * same goes for a worker that has said it is ready and then misbehaves:
 * refused, never retried in the function. (Until 2026-12-14 a worker that
 * did not start meant an unguarded reading in the function itself.)
 *
 * The bytes are copied to the worker, never handed over: coa.js keeps the
 * buffer to archive it after the reading.
 *
 * Logs: fixed lines. Never a link, a file's text or an error's message. */

const { Worker, isMainThread, parentPort, workerData } = require('node:worker_threads');

const LIMITS = Object.freeze({
  WALL_MS: 4500,           // the whole reading, worker start-up included
  START_MS: 2500,          // the worker says ready within this, or it did not start
  SAMPLE_MS: 20,           // how often the memory gauge is read
  RSS_GROWTH_MB: 400,      // process memory growth that ends a reading
  HEAP_MB: 256,            // the worker's own V8 heap
  MAX_TEXT_CHARS: 1000000  // the largest fixture's text is 30 KB; the parser's time grows with the text
});

const LIMIT_CODE = 'NOSE_EXTRACT_LIMIT';
const WORKER_TAG = 'nose-extract-worker-1';
const LOG = Object.freeze({
  noWorker: 'extract: the isolated reader could not start - the PDF is refused, not read without a limit'
});

/* ------------------------------------------------------------ the worker */

if (!isMainThread && workerData && workerData.tag === WORKER_TAG) {
  const { extractCoaText } = require('./extract-text');
  const maxText = workerData.maxTextChars;
  parentPort.once('message', async msg => {
    try {
      const { text, pages } = await extractCoaText(new Uint8Array(msg.bytes));
      if (text.length > maxText) return parentPort.postMessage({ type: 'limit', reason: 'text' });
      parentPort.postMessage({ type: 'done', text, pages });
    } catch (err) {
      parentPort.postMessage({ type: 'error', name: String(err && err.name || 'Error'), message: String(err && err.message || '').slice(0, 200) });
    }
  });
  parentPort.postMessage({ type: 'ready' });
}

/* ------------------------------------------------------------ the caller */

const SELF = typeof __filename === 'string' ? __filename : null;
let warned = false;

function limitError(reason) {
  const e = new Error('the PDF is beyond what this reader will take');
  e.code = LIMIT_CODE;
  e.reason = reason;
  return e;
}

/* One reading in one worker. Resolves { kind, ... }: done, limit, error (the
   extractor threw: a damaged PDF, a password), or nostart. */
function readInWorker(data, L, file) {
  return new Promise(resolve => {
    let worker;
    let ready = false;
    let settled = false;
    let wall = null;
    let startTimer = null;
    let gauge = null;
    const baseline = process.memoryUsage.rss();
    const growthBytes = L.RSS_GROWTH_MB * 1048576;

    const finish = outcome => {
      if (settled) return;
      settled = true;
      clearTimeout(wall); clearTimeout(startTimer); clearInterval(gauge);
      if (worker) worker.terminate().catch(() => {});
      resolve(outcome);
    };

    try {
      worker = new Worker(file, {
        workerData: { tag: WORKER_TAG, maxTextChars: L.MAX_TEXT_CHARS },
        resourceLimits: { maxOldGenerationSizeMb: L.HEAP_MB, maxYoungGenerationSizeMb: 32 },
        env: {}            // the function's secrets are not the reader's business
      });
    } catch { return finish({ kind: 'nostart' }); }

    /* Always listened to: an unhandled 'error' on a Worker is an uncaught
       exception in the function. */
    worker.on('error', err => {
      if (!ready) return finish({ kind: 'nostart' });
      return finish({ kind: 'limit', reason: err && err.code === 'ERR_WORKER_OUT_OF_MEMORY' ? 'memory' : 'worker' });
    });
    worker.on('exit', () => finish(ready ? { kind: 'limit', reason: 'worker' } : { kind: 'nostart' }));
    worker.on('message', msg => {
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === 'ready' && !ready) {
        ready = true;
        clearTimeout(startTimer);
        const copy = new Uint8Array(data);                    // a copy: the caller's bytes stay theirs
        worker.postMessage({ bytes: copy.buffer }, [copy.buffer]);
      } else if (msg.type === 'done' && ready) {
        finish({ kind: 'done', value: { text: String(msg.text), pages: msg.pages } });
      } else if (msg.type === 'limit' && ready) {
        finish({ kind: 'limit', reason: msg.reason === 'text' ? 'text' : 'worker' });
      } else if (msg.type === 'error' && ready) {
        finish({ kind: 'error', name: msg.name, message: msg.message });
      }
    });

    startTimer = setTimeout(() => finish({ kind: 'nostart' }), L.START_MS);
    wall = setTimeout(() => finish({ kind: 'limit', reason: 'time' }), L.WALL_MS);
    gauge = setInterval(() => {
      if (process.memoryUsage.rss() - baseline > growthBytes) finish({ kind: 'limit', reason: 'memory' });
    }, L.SAMPLE_MS);
  });
}

/**
 * Extract the text layer of a COA PDF with a limit on time and memory.
 * @param {Buffer|Uint8Array} data raw PDF bytes
 * @param {{limits?: object, workerFile?: string}} [opts] for a test: other limits, or a worker script of its own
 * @returns {Promise<{text: string, pages: number}>}
 */
async function extractCoaTextGuarded(data, opts = {}) {
  const L = { ...LIMITS, ...(opts.limits || {}) };
  const file = opts.workerFile || SELF;
  const out = file ? await readInWorker(data, L, file) : { kind: 'nostart' };
  if (out.kind === 'done') return out.value;
  if (out.kind === 'limit') throw limitError(out.reason);
  if (out.kind === 'error') {
    const e = new Error(out.message);
    e.name = out.name;
    throw e;
  }
  /* nostart: refused, never read without a limit. The line is logged once per instance. */
  if (!warned) { warned = true; console.error(LOG.noWorker); }
  throw limitError('start');
}

/* extractCoaText is the same function under the name extract-text.js gives it,
   so a harness that takes an extractor's path (test/extraction-parity.js) can
   be pointed at this file. */
module.exports = { extractCoaTextGuarded, extractCoaText: extractCoaTextGuarded, LIMITS, LIMIT_CODE, LOG };
