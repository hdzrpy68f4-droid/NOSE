'use strict';
/* NOSE - scan receipts: how a vote in the app is tied to a lab report this
 * server read. PARSER-HANDOFF s13, "Verified votes".
 *
 * WHAT VERIFIED MEANS. The vote spent a receipt this server gave out when it
 * fetched and read a lab report, and names that report's batch. It does NOT
 * mean the person bought the jar, that the report is genuine, or that a
 * different person cast each vote. The score, band and palate beside it are
 * what the page sent, as on every vote.
 *
 *   coa.js             issue()  a usable reading, production only
 *   match-feedback.js  spend()  a vote that carries a receipt
 *   errors-purge.js    purge()  daily: receipts past their two days
 *
 * ONE SITE-WIDE BLOBS STORE, "vote-receipts":
 *
 *   open/<UTC day>/<SHA-256 of the receipt>   { batch }   written by issue()
 *   used/<UTC day>/<SHA-256 of the receipt>   {}          written by spend()
 *
 * The receipt itself, "<UTC day>.<64 hex>", is random and is stored nowhere:
 * the browser holds it. Nothing about the person is stored, and a vote never
 * stores its receipt or the hash. The batch a vote is filed with is the one
 * in open/, never one the browser names.
 *
 * ONCE EACH: used/ is written with onlyIfNew, so of two votes spending one
 * receipt together, one wins. A write counts only with an ETag: @netlify/blobs
 * 10.x answers { modified: true } on a 401 or 503 too (lib/b2b-votes.js,
 * record). Nothing here logs, and @netlify/blobs is loaded only by open(). */

const crypto = require('crypto');

const STORE_NAME = 'vote-receipts';
const RECEIPT = /^(\d{4}-\d{2}-\d{2})\.[0-9a-f]{64}$/;
const BATCH = /^[0-9a-f]{64}$/;
const DAY_MS = 86400000;

const open = () => require('@netlify/blobs').getStore({ name: STORE_NAME, consistency: 'strong' });
const sha256 = s => crypto.createHash('sha256').update(s, 'utf8').digest('hex');
const dayOf = now => new Date(now).toISOString().slice(0, 10);
const written = res => !!(res && res.modified === true && typeof res.etag === 'string' && res.etag);

/* The batch a reading is of, as 64 hex: the lab with the batch number it
   printed; without one, the lab with its own sample ID; without either, the
   report's text. Never the PDF's bytes: a portal that builds its PDF at each
   download gives new bytes for one report. Case and runs of spaces do not
   tell two batches apart. b2b.batch_reads holds the same three printed values
   (lab, report_batch, report_lab_id), so batchRef() on such a row gives the
   same code (13-records, "Verified votes", has the exception). */
function batchRef({ lab, batch, labId, text } = {}) {
  const norm = v => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().toUpperCase() : '');
  const by = norm(lab) && norm(batch) ? ['batch', norm(lab), norm(batch)]
    : norm(lab) && norm(labId) ? ['lab-id', norm(lab), norm(labId)]
      : typeof text === 'string' && text ? ['text', text] : null;
  return by && sha256(JSON.stringify(by));
}

/* A new receipt for one reading: { receipt, batch }, or null when the reading
   names no batch. Throws when the store does not confirm the write. */
async function issue(store, reading, now = Date.now()) {
  const batch = batchRef(reading);
  if (!batch) return null;
  const day = dayOf(now);
  const receipt = `${day}.${crypto.randomBytes(32).toString('hex')}`;
  const res = await store.setJSON(`open/${day}/${sha256(receipt)}`, { batch }, { onlyIfNew: true });
  if (!written(res)) throw new Error('vote-receipts: the write was not confirmed');
  return { receipt, batch };
}

/* Spend a receipt: its batch, or null when it is not one this server gave
   out, is past its day and the next, or was spent before. */
async function spend(store, receipt, now = Date.now()) {
  const m = typeof receipt === 'string' ? RECEIPT.exec(receipt) : null;
  if (!m || (m[1] !== dayOf(now) && m[1] !== dayOf(now - DAY_MS))) return null;
  const at = `${m[1]}/${sha256(receipt)}`;
  const kept = await store.get(`open/${at}`, { type: 'json' });
  if (!kept || typeof kept.batch !== 'string' || !BATCH.test(kept.batch)) return null;
  return written(await store.setJSON(`used/${at}`, {}, { onlyIfNew: true })) ? kept.batch : null;
}

/* Delete every receipt spend() would refuse for its age. Counts only. */
async function purge(store, now = Date.now()) {
  const oldest = dayOf(now - DAY_MS);
  let deleted = 0, failed = 0;
  for (const prefix of ['open/', 'used/']) {
    for await (const page of store.list({ prefix, paginate: true })) {
      const stale = (page.blobs || []).map(b => b.key).filter(k => k.split('/')[1] < oldest);
      for (let i = 0; i < stale.length; i += 10) {
        const done = await Promise.allSettled(stale.slice(i, i + 10).map(k => store.delete(k)));
        for (const r of done) r.status === 'fulfilled' ? deleted++ : failed++;
      }
    }
  }
  return { deleted, failed };
}

module.exports = { STORE_NAME, open, batchRef, issue, spend, purge };
