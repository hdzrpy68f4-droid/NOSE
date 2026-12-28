// NOSE for dispensaries: a store sends the day's inventory, and NOSE matches
// show only what is in stock. PARSER-HANDOFF s14, "The daily inventory".
//
//   POST /.netlify/functions/b2b-inventory             import it
//   POST /.netlify/functions/b2b-inventory?preview=1   say what it would do
//   Authorization: Bearer nsk_...      the store's secret key
//   (the file itself: docs/B2B-INVENTORY-FORMAT.md)
//
// It changes whether a batch is in stock and the day it was last listed, for
// the store the KEY names, and nothing else: no batch is added, no reading
// touched. Nothing in the request but the key can name a store. The quantity,
// product name and strain in the file are never kept; the reply gives a
// product name back beside a row that was not used, to the sender alone.
//
// OFF unless b2bEnabled(). One 401 for every key that does not work. No CORS
// header: a store's server or NOSE's own /b2b/inventory/ page sends this,
// never another site's page. Logs: nothing on success, one fixed line without
// detail on failure.

import flag from './lib/b2b-flag.js';
import b2b from './lib/b2b-store.js';
import inventory from './lib/b2b-inventory.js';
import uploads from './lib/b2b-upload.js';
import { json, notFound, JSON_UTF8 } from '../lib/http.js';

const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;   // b2b-catalog.js says why
const DB_TIMEOUT_MS = 4000;
const MAX_UNUSED = 500;                     // rows spelled out in a reply; unusedCount has them all

const NOTHING_CHANGED = 'Nothing was changed.';
const SAYS = Object.freeze({
  unauthorized: `This needs the store's working secret key, sent as: Authorization: Bearer nsk_... ${NOTHING_CHANGED}`,
  method: 'Send the inventory with POST.',
  query: `The address takes ?preview=1 and nothing else. ${NOTHING_CHANGED}`,
  tooLarge: `The file is larger than ${MAX_UPLOAD_BYTES / 1024 / 1024} MB. ${NOTHING_CHANGED}`,
  unreadable: `The upload could not be read. ${NOTHING_CHANGED}`,
  noneMatched: 'refused: no row could be matched to a batch in this store\'s catalog, so nothing was changed.',
  unavailable: 'The inventory could not be saved just now. Send the same file again later.'
});
const LOG = Object.freeze({
  notConfigured: 'b2b-inventory: no database configured - nothing saved',
  failed: 'b2b-inventory: not confirmed - the database did not answer'
});

const unauthorized = () => json({ error: 'unauthorized', reason: SAYS.unauthorized }, 401, { ...JSON_UTF8, 'www-authenticate': 'Bearer' });
const tooLarge = () => json({ error: 'too-large', reason: SAYS.tooLarge }, 413, JSON_UTF8);
const unavailable = line => {
  console.error(line);
  return json({ error: 'unavailable', reason: SAYS.unavailable }, 503, JSON_UTF8);
};

export default async (request) => {
  if (!flag.b2bEnabled()) return notFound();
  if (request.method !== 'POST') return json({ error: 'method-not-allowed', reason: SAYS.method }, 405, { ...JSON_UTF8, allow: 'POST' });

  const key = uploads.bearer(request.headers.get('authorization'));
  if (b2b.keyKind(key) !== 'secret') return unauthorized();
  /* A mistyped ?preview must not become an import. */
  const query = new URL(request.url).search;
  if (query !== '' && query !== '?preview=1') return json({ error: 'bad-request', reason: SAYS.query }, 400, JSON_UTF8);
  if (Number(request.headers.get('content-length')) > MAX_UPLOAD_BYTES) return tooLarge();

  if (!b2b.configured()) return unavailable(LOG.notConfigured);
  const opts = { timeoutMs: DB_TIMEOUT_MS };
  let store;
  try { store = await b2b.storeForSecretKey(key, opts); } catch { return unavailable(LOG.failed); }
  if (!store) return unauthorized();

  const body = await uploads.readCapped(request, MAX_UPLOAD_BYTES);
  if (body.tooLarge) return tooLarge();
  if (body.unreadable) return json({ error: 'unreadable-body', reason: SAYS.unreadable }, 400, JSON_UTF8);
  const read = inventory.readInventory(body.bytes);
  if (read.refusal) return json({ error: 'refused', reason: read.refusal }, 422, JSON_UTF8);

  let plan;
  const saved = query === '';
  try {
    plan = inventory.planStock(read.rows, await b2b.stockOf(store.storeId, opts));
    /* An export of the wrong thing would take the whole menu out of stock. */
    if (plan.matched && saved) await b2b.applyStock(store.storeId, plan.changes, opts);
  } catch { return unavailable(LOG.failed); }
  const unused = { unusedCount: plan.unused.length, unused: plan.unused.slice(0, MAX_UNUSED) };
  const received = read.rows.length;
  if (!plan.matched) return json({ error: 'refused', reason: SAYS.noneMatched, store: store.slug, received, ...unused }, 422, JSON_UTF8);
  return json({ saved, store: store.slug, received, ...plan.counts, ...unused }, 200, JSON_UTF8);
};
