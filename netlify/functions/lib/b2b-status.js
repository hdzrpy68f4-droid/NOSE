'use strict';
/* NOSE for dispensaries - is any store's catalog stale? PARSER-HANDOFF s14,
 * "The scheduled reader". The rules only: the scheduled function writes one
 * small record to Netlify Blobs and b2b-status.js answers from it. The record
 * holds a time and a yes/no - no store, no count. Nothing here logs. */

const STORE_NAME = 'b2b-status';
const KEY = 'catalog';

/* A catalog is stale when the last day any upload listed a batch is MORE than
   this many UTC days before today. Uploads are daily (docs/B2B-ONBOARDING.md
   step 9); 2 lets one be missed without a warning. */
const STALE_AFTER_DAYS = 2;
/* The scheduled run is hourly: three missed runs is a dead schedule. */
const MAX_RUN_AGE_MS = 3 * 60 * 60 * 1000;
/* b2b.stores has no field for "this is a test store". Until a migration adds
   one, the production test store is named here. */
const TEST_STORE_SLUGS = Object.freeze(['nose-test-store']);

const dayNumber = day => Date.parse(`${day}T00:00:00Z`) / 86400000;

/* stores: [{ slug, lastListedOn }]; today: the database's UTC day. A store
   that never uploaded (no lastListedOn) is not stale. */
function anyStale(stores, today) {
  return stores.some(s => !TEST_STORE_SLUGS.includes(s.slug) && s.lastListedOn &&
                          dayNumber(today) - dayNumber(s.lastListedOn) > STALE_AFTER_DAYS);
}

/* What the public reply says for the record kept: true (503) unless a run no
   older than MAX_RUN_AGE_MS said nothing is stale. */
function verdict(record, now) {
  if (!record || record.stale !== false) return true;
  const ran = Date.parse(record.ranAt);
  return !(Number.isFinite(ran) && now - ran <= MAX_RUN_AGE_MS);
}

module.exports = { STORE_NAME, KEY, STALE_AFTER_DAYS, MAX_RUN_AGE_MS, TEST_STORE_SLUGS, anyStale, verdict };
