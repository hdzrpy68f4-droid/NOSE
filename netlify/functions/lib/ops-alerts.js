'use strict';
/* NOSE - the operator's alert record: "something needs a person to look".
 *
 *   const { raiseAlert, pendingAlerts, purgeAlerts } = require('./ops-alerts');
 *   await raiseAlert('archive-cap', '2026-12-14');   // best effort, never throws
 *   const { attention, kinds } = await pendingAlerts();
 *
 * WHAT IT IS FOR. Three things can go wrong quietly, because each is a limit
 * that holds and answers the visitor as if nothing happened: the archive's
 * daily cap fills (archive-cap), a dispensary's daily vote cap fills
 * (vote-cap), and sign-in failures spike (auth-spike). Each calls raiseAlert()
 * once it sees it. functions/ops-status.js answers a bare yes or no from
 * pendingAlerts(), and scripts/catalog-alert.sh asks it once a day, so a red
 * GitHub run - emailed by GitHub - is the alert. Nothing else reads this.
 *
 * STORAGE. One Netlify Blobs store, "ops-alerts", strongly consistent. One
 * entry per `<kind>/<UTC day>/<key>`:
 *
 *     { at: <ms, rounded down to the hour>, count: <how many times raised> }
 *
 * The first raise writes the entry (onlyIfNew); later raises of the same
 * entry only add to its count, once a minute per function instance at most.
 * So a flood that fills a cap writes one entry, not thousands of writes.
 * The count is "at least": a warm instance remembers a raise for a minute and
 * does not touch Blobs again.
 *
 * NOTHING PERSONAL. `kind` is one of three fixed words. `key` is a short
 * label the CALLER chooses: a store slug, a UTC day. Never an address, an IP,
 * a link or an email: a key that is not plain label characters (letters,
 * digits, . _ -, up to 40) or that is an IP address is replaced by "_".
 * `at` is rounded to the hour: no time of day finer than that is kept, and
 * nothing about a request is read or stored.
 *
 * ENTRIES LAST 72 HOURS. pendingAlerts() counts only entries whose `at` is
 * within the last 72 hours; purgeAlerts() deletes the older ones (errors-
 * purge.js runs it daily), so nothing accumulates.
 *
 * raiseAlert NEVER THROWS and never waits long. A durable write cannot be a
 * few milliseconds, so it waits at most WAIT_MS (400 ms) for Blobs, then
 * gives up and lets the request go on. It logs one fixed line when an alert
 * could not be recorded - so a broken alert path leaves a trace - and nothing
 * on success.
 *
 * pendingAlerts() and purgeAlerts() DO throw when the store cannot be read:
 * the caller decides what that means (ops-status.js answers "attention").
 *
 * FORMAT. A CommonJS file like every file in netlify/functions/lib: the test
 * harness (test/lib/functions-harness.js) and lib/archive.js both load this
 * directory as CommonJS. An ES module function imports it either way:
 *   import ops from './lib/ops-alerts.js';  ops.raiseAlert(...)   (as the repo does)
 *   import { raiseAlert } from './lib/ops-alerts.js';             (also works)
 *
 * TESTS. By default @netlify/blobs is required on first use, so a test that
 * stands in for it through require (as test/archive-wiring-test.js does) is
 * answered. A test that uses the ES-module harness gives the store directly,
 * through the optional last argument ({ store }) or _setStoreFactory().
 */

const net = require('node:net');

const STORE_NAME = 'ops-alerts';
const KINDS = Object.freeze(['archive-cap', 'vote-cap', 'auth-spike']);
const WINDOW_MS = 72 * 60 * 60 * 1000;
const WAIT_MS = 400;                  // the most raiseAlert waits for Blobs
const MEMO_MS = 60 * 1000;            // a warm instance does not repeat a raise within this
const MAX_LISTED = 500;               // entries read at most; the store holds a handful
const HOUR_MS = 60 * 60 * 1000;
const KEY_OK = /^[A-Za-z0-9._-]{1,40}$/;
const FAILED_LINE = 'ops-alerts: an alert could not be recorded';

const utcDay = (ms = Date.now()) => new Date(ms).toISOString().slice(0, 10);
const hourOf = ms => Math.floor(ms / HOUR_MS) * HOUR_MS;

/* The caller's key, made safe to store: a plain label or "_". */
function safeKey(key) {
  const k = typeof key === 'string' ? key : '';
  if (!k) return '_';
  if (!KEY_OK.test(k) || net.isIP(k)) return '_';
  return k;
}

let storeFactory = null;
/* For tests: answer every open with this function (name, consistency), or put
   the default back with null. Returns the one it replaced. */
function _setStoreFactory(fn) { const was = storeFactory; storeFactory = fn; return was; }

function openStore(opts) {
  if (opts && opts.store) return opts.store;
  if (storeFactory) return storeFactory({ name: STORE_NAME, consistency: 'strong' });
  return require('@netlify/blobs').getStore({ name: STORE_NAME, consistency: 'strong' });
}

/* A warm instance's memory of what it raised lately: entry -> when. */
const recent = new Map();
const remember = (entry, now) => {
  if (recent.size > 200) for (const [k, t] of recent) if (now - t > MEMO_MS) recent.delete(k);
  recent.set(entry, now);
};
function _forgetRaised() { recent.clear(); }

/* Write the entry once, then count. True when the entry is in the store. */
async function record(store, entry, now) {
  const first = { at: hourOf(now), count: 1 };
  const res = await store.setJSON(entry, first, { onlyIfNew: true });
  /* A conditional write that landed comes back with the ETag the store gives
     every object it keeps; "modified: true" alone is also what @netlify/blobs
     10.x answers to some failed statuses (lib/pdf-store.js says which). */
  if (res && res.modified === true && typeof res.etag === 'string' && res.etag) return true;
  if (!res || res.modified !== false) return false;
  /* It exists: raised before, today. Count it - one try, no loop; losing a
     race here loses one count and nothing else. */
  try {
    const cur = await store.getWithMetadata(entry, { type: 'json' });
    if (cur && cur.data && typeof cur.etag === 'string' && cur.etag) {
      const count = Number.isFinite(Number(cur.data.count)) ? Number(cur.data.count) + 1 : 2;
      await store.setJSON(entry, { at: Number.isFinite(cur.data.at) ? cur.data.at : first.at, count }, { onlyIfMatch: cur.etag });
    }
  } catch { /* the entry stands; only the count is lost */ }
  return true;
}

async function raiseAlert(kind, key = '', opts = {}) {
  try {
    if (!KINDS.includes(kind)) return false;
    const now = Date.now();
    const entry = `${kind}/${utcDay(now)}/${safeKey(key)}`;
    if (recent.has(entry) && now - recent.get(entry) < MEMO_MS) return true;
    let timer;
    const done = await Promise.race([
      Promise.resolve().then(() => record(openStore(opts), entry, now)).catch(() => false),
      new Promise(resolve => { timer = setTimeout(() => resolve(false), WAIT_MS); })
    ]).finally(() => clearTimeout(timer));
    if (done) { remember(entry, now); return true; }
    console.error(FAILED_LINE);
    return false;
  } catch {
    try { console.error(FAILED_LINE); } catch { /* nothing left to try */ }
    return false;
  }
}

/* [{ key, kind, day, at }] for every entry in the store, oldest information
   treated as old: an entry whose value cannot be read counts as raised at the
   start of its day. Throws when the store cannot be listed. */
async function entries(store) {
  const listed = await store.list();
  const out = [];
  for (const b of (listed && listed.blobs) || []) {
    if (out.length >= MAX_LISTED) break;
    const [kind, day] = String(b.key).split('/');
    const known = KINDS.includes(kind) && /^\d{4}-\d\d-\d\d$/.test(day || '');
    let at = known ? Date.parse(`${day}T00:00:00Z`) : 0;
    if (known) {
      try {
        const v = await store.get(b.key, { type: 'json' });
        if (v && Number.isFinite(v.at)) at = v.at;
      } catch { /* an unreadable value is treated as old */ }
    }
    out.push({ key: b.key, kind: known ? kind : null, at });
  }
  return out;
}

async function pendingAlerts(now = Date.now(), opts = {}) {
  const store = openStore(opts);
  const kinds = new Set();
  for (const e of await entries(store)) {
    if (e.kind && now - e.at < WINDOW_MS && e.at <= now + HOUR_MS) kinds.add(e.kind);
  }
  return { attention: kinds.size > 0, kinds: [...kinds].sort() };
}

/* Delete every entry raised more than 72 hours ago, and any entry that is not
   one of ours. Returns { scanned, deleted, failed }. Throws when the store
   cannot be listed. */
async function purgeAlerts(now = Date.now(), opts = {}) {
  const store = openStore(opts);
  const all = await entries(store);
  let deleted = 0, failed = 0;
  for (const e of all) {
    if (e.kind && now - e.at < WINDOW_MS) continue;
    try { await store.delete(e.key); deleted++; } catch { failed++; }
  }
  return { scanned: all.length, deleted, failed };
}

module.exports = {
  raiseAlert, pendingAlerts, purgeAlerts,
  STORE_NAME, KINDS, WINDOW_MS, WAIT_MS,
  _setStoreFactory, _forgetRaised, _safeKey: safeKey
};
