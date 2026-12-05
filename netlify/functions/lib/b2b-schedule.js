'use strict';
/* NOSE for dispensaries - one scheduled run: note whether any catalog is
 * stale, then read what is due, as far as the time allows. PARSER-HANDOFF s14,
 * "The scheduled reader".
 *
 * Netlify stops a scheduled function at 30 s (docs.netlify.com, "Scheduled
 * functions", read 2026-12-04). So: no new read starts after START_BUDGET_MS;
 * a read still running at HARD_STOP_MS is given up on; and before a link is
 * fetched the attempt is written, so a run that dies leaves the batch to a
 * later day.
 *
 * Logs: fixed lines, and a count of reads. Never a store, a batch, a link or
 * a host. */

const b2b = require('./b2b-store');
const reading = require('./b2b-read');
const status = require('./b2b-status');
const { validateUrl } = require('./fetch-report');
const { b2bEnabled } = require('./b2b-flag');

const START_BUDGET_MS = 12000;
const HARD_STOP_MS = 26000;
const PAUSE_MS = 1000;             // between two fetches, as by hand
const ROTATE_MS = 60 * 60 * 1000;  // which store goes first changes each hour

const LOG = Object.freeze({
  notConfigured: 'b2b-read: no database configured - nothing done',
  stores: 'b2b-read: the database did not answer - nothing done',
  status: 'b2b-read: the status could not be saved',
  list: 'b2b-read: a store could not be listed',
  failed: 'b2b-read: a read or its write failed',
  late: 'b2b-read: a read ran past the time allowed - left for a later day'
});

const LATE = Symbol('late');

/* Every store's queue, one from each in turn. */
function takeTurns(queues) {
  const out = [];
  for (let i = 0; queues.some(q => i < q.length); i++) for (const q of queues) if (i < q.length) out.push(q[i]);
  return out;
}

/* status: a Blobs store (setJSON). The rest is for the test: a clock, a
   pause, the time limits, and read-report's fetch, extract and parse. */
async function run({ statusStore, now = Date.now, wait = ms => new Promise(r => setTimeout(r, ms)),
                     hardStopMs = HARD_STOP_MS, fetch, extract, parse, env = process.env } = {}) {
  const result = { read: 0 };
  if (!b2bEnabled(env)) return result;
  if (!b2b.configured(env)) { console.error(LOG.notConfigured); return result; }
  const started = now();
  const elapsed = () => now() - started;

  let stores, today;
  try { ({ stores, today } = await b2b.storesForSchedule()); }
  catch { console.error(LOG.stores); return result; }

  /* First, so a run that dies while reading has still said it ran. */
  try {
    await statusStore().setJSON(status.KEY, { ranAt: new Date(started).toISOString(), stale: status.anyStale(stores, today) });
  } catch { console.error(LOG.status); }

  const first = stores.length ? Math.floor(started / ROTATE_MS) % stores.length : 0;
  const never = [];
  const again = [];
  for (const store of [...stores.slice(first), ...stores.slice(0, first)]) {
    if (elapsed() >= START_BUDGET_MS) break;
    let listed;
    try { listed = await b2b.listedInWindow(store.storeId); }
    catch { console.error(LOG.list); continue; }
    const due = reading.dueBatches(listed, { today }).map(batch => ({ store, batch }));
    never.push(due.filter(d => reading.neverRead(d.batch)));
    again.push(due.filter(d => !reading.neverRead(d.batch)).sort((a, b) => a.batch.reading.readOn.localeCompare(b.batch.reading.readOn)));
  }

  let requested = 0;
  for (const { store, batch } of [...takeTurns(never), ...takeTurns(again)]) {
    if (elapsed() >= START_BUDGET_MS) break;
    const checked = validateUrl(batch.coaUrl);
    if (!checked.error && requested > 0) {
      await wait(PAUSE_MS);
      if (elapsed() >= START_BUDGET_MS) break;
    }
    let timer;
    try {
      const attempt = await b2b.upsertUnfetched(store.storeId, batch.batchId, batch.coaUrl, reading.ATTEMPT_REASON);
      /* The link changed since it was listed, or a reading of it is there
         now: leave the batch alone. */
      if (!attempt.written) continue;
      let got;
      if (checked.error) got = { outcome: reading.READ_OUTCOMES.fetchFailed, reasons: [checked.error] };
      else {
        requested++;
        const giveUp = new Promise(resolve => { timer = setTimeout(resolve, Math.max(0, hardStopMs - elapsed()), LATE); });
        got = await Promise.race([reading.readFetched(checked.url, { fetch, extract, parse }), giveUp]);
        if (got === LATE) { console.error(LOG.late); break; }
      }
      await reading.writeReading(store.storeId, batch, got);
      result.read++;
    } catch {
      console.error(LOG.failed);
    } finally {
      clearTimeout(timer);
    }
  }
  if (result.read) console.log(`b2b-read: ${result.read} read`);
  return result;
}

module.exports = { run, takeTurns, START_BUDGET_MS, HARD_STOP_MS, PAUSE_MS, LOG };
