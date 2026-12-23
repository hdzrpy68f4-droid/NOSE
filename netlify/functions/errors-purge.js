// Scheduled daily. Deletes client-error records older than 90 days.
//
// Netlify Blobs has no TTL, so a retention promise in the privacy policy is
// only true if something actually enforces it. This is that something.
//
// Votes are NOT touched: they are kept indefinitely by decision (anonymous,
// and they are the evidence base for the aroma-shape hypothesis).

import { getStore } from '@netlify/blobs';
import { ERRORS_STORE } from '../lib/beacon.js';
import ops from './lib/ops-alerts.js';
import receipts from './lib/vote-receipts.js';

export const config = { schedule: '@daily' };

const RETAIN_DAYS = 90;
const CONCURRENCY = 10;

/* The operator's alert record (lib/ops-alerts.js) keeps an entry for 72 hours.
   This daily run is what removes the older ones, so the store never grows.
   Its own failure changes nothing about the purge below: one fixed line, no
   detail. Nothing is logged when it deleted nothing. */
async function purgeOpsAlerts() {
  try {
    const store = getStore({ name: ops.STORE_NAME, consistency: 'strong' });
    const { deleted, failed } = await ops.purgeAlerts(Date.now(), { store });
    if (deleted || failed) console.log('[errors-purge] ops alerts', { deleted, failed });
  } catch {
    console.error('[errors-purge] ops alerts could not be purged');
  }
}

/* Scan receipts (lib/vote-receipts.js) work for their day and the next, and
   the privacy page says they are then deleted. Run last, so a
   long list of them never keeps the 90-day purge from running. */
async function purgeReceipts() {
  try {
    const store = getStore({ name: receipts.STORE_NAME, consistency: 'strong' });
    const { deleted, failed } = await receipts.purge(store);
    if (deleted || failed) console.log('[errors-purge] scan receipts', { deleted, failed });
  } catch {
    console.error('[errors-purge] scan receipts could not be purged');
  }
}

async function purgeErrors() {
  await purgeOpsAlerts();
  const cutoff = new Date(Date.now() - RETAIN_DAYS * 24 * 3600e3).toISOString().slice(0, 10);
  const store = getStore(ERRORS_STORE);

  const stale = [];
  try {
    for await (const page of store.list({ prefix: 'errors/', paginate: true })) {
      for (const blob of page.blobs || []) {
        const day = blob.key.split('/')[1];
        if (day && day < cutoff) stale.push(blob.key); // ISO dates sort lexically
      }
    }
  } catch (err) {
    console.error('[errors-purge] list failed', err);
    return new Response('list failed', { status: 500 });
  }

  let deleted = 0, failed = 0;
  for (let i = 0; i < stale.length; i += CONCURRENCY) {
    const batch = stale.slice(i, i + CONCURRENCY);
    const results = await Promise.allSettled(batch.map((k) => store.delete(k)));
    for (const r of results) r.status === 'fulfilled' ? deleted++ : failed++;
  }

  console.log('[errors-purge] done', { cutoff, deleted, failed, scanned: stale.length });
  return new Response(JSON.stringify({ cutoff, deleted, failed }), {
    status: 200, headers: { 'content-type': 'application/json' },
  });
};

export default async () => {
  const result = await purgeErrors();
  await purgeReceipts();
  return result;
};
