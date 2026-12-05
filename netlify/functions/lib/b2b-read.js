'use strict';
/* NOSE for dispensaries - which batches are due a reading, and the read.
 * PARSER-HANDOFF s14, "The scheduled reader". One home since 2026-12-04, for
 * scripts/b2b-read-catalog.js (by hand) and lib/b2b-schedule.js (the scheduled
 * function). The link is read by lib/read-report.js, so the scanner's URL
 * guards apply to both. Nothing here logs. */

const reportReader = require('./read-report');
const b2b = require('./b2b-store');

const { STAGES } = reportReader;

/* What a read can end in. scripts/b2b-coverage.js takes these three. */
const READ_OUTCOMES = Object.freeze({ accepted: 'accepted', refused: 'refused', fetchFailed: 'fetch failed' });

/* The reason written BEFORE the scheduled reader starts on a link, so that a
   run killed mid-read leaves the batch to be tried again on a later day, not
   first in line at the next run. Shown where a link that gave no report is
   shown: scripts/b2b-coverage.js --store (report.md and report.csv), which a
   store may be sent. Never in the feed. */
const ATTEMPT_REASON = 'NOSE started reading this link and did not finish. It is tried again on a later day.';

/* A batch with no reading of the link it has now. */
const neverRead = b => !b.reading || !b.reading.sameLink;

/* The batches of listedInWindow() that are due: a link, and no current
   reading (or any link, with reread). With today (the database's UTC day,
   YYYY-MM-DD) a link that gave no report today is left for tomorrow: the
   scheduled reader's rule. By hand it is tried on every run. */
function dueBatches(listed, { reread = false, today = null } = {}) {
  return listed.filter(b => {
    if (!b.coaUrl) return false;
    if (reread) return true;
    if (b.reading && b.reading.current) return false;
    return !(today && !neverRead(b) && b.reading.readOn >= today);
  });
}

/* A link validateUrl has passed, read as the scanner reads it: readReport
   (which checks the link again - a pure check that asks no server anything).
   Nothing is kept but the reading. */
async function readFetched(url, { extract, parse, fetch } = {}) {
  const read = await reportReader.readReport(url, { extract, parse, fetch });
  if (read.stage === STAGES.link || read.stage === STAGES.fetch) return { outcome: READ_OUTCOMES.fetchFailed, reasons: [read.sentence] };
  if (read.stage === STAGES.accepted) return { outcome: READ_OUTCOMES.accepted, reasons: [], output: read.output };
  if (read.stage === STAGES.refused) {
    /* The parser's reasons, or the scanner's sentence for a refusal that came with none. */
    const reasons = Array.isArray(read.reasons) && read.reasons.length ? read.reasons.map(String) : [read.sentence];
    return { outcome: READ_OUTCOMES.refused, reasons, output: read.output || null };
  }
  /* Refused by the scanner itself - an unreadable PDF, no text, a parse that
     threw, or a layout it does not read yet: its own sentence, and no reading. */
  return { outcome: READ_OUTCOMES.refused, reasons: [read.sentence] };
}

/* Keep what readFetched() answered as the batch's reading. */
function writeReading(storeId, batch, got, opts = {}) {
  if (got.outcome === READ_OUTCOMES.fetchFailed) {
    return b2b.upsertUnfetched(storeId, batch.batchId, batch.coaUrl, got.reasons[0], opts);
  }
  /* The reasons the report gives: the parser's, or the scanner's sentence for
     a refusal that came with none. A PDF the scanner refused before the parser
     saw it keeps its own sentence and nothing the parser would have said. */
  const output = !got.output ? { usable: false, rejectReasons: got.reasons }
    : got.outcome === READ_OUTCOMES.accepted ? got.output : { ...got.output, rejectReasons: got.reasons };
  return b2b.upsertRead(storeId, batch.batchId, output, { ...opts, readUrl: batch.coaUrl });
}

module.exports = { READ_OUTCOMES, ATTEMPT_REASON, neverRead, dueBatches, readFetched, writeReading };
