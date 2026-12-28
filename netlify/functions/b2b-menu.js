// NOSE for dispensaries: a store's menu, for budtender mode (/b2b/counter/).
// PARSER-HANDOFF s14, "Budtender mode".
//
//   GET /.netlify/functions/b2b-menu?key=npk_...
//
// The store's name and its batches in stock, each as b2b-feed gives it, for
// the store's working public key. It takes nothing else: what a shopper likes
// is asked, scored and forgotten in the page, and never reaches this function.
// It writes nothing.
//
// NO ORIGIN RULE, unlike b2b-feed: NOSE's own page asks, and a browser sends no
// Origin with a same-origin GET. No CORS header either, so no other site's page
// can read the reply. What it gives, any visitor's browser on the store's own
// site can already read, but for the name.
//
// Cacheable for 60 seconds as the feed is, keyed by its query. OFF unless
// b2bEnabled(). Logs: nothing on success, one fixed line on a failure.

import flag from './lib/b2b-flag.js';
import b2b from './lib/b2b-store.js';
import { json, notFound, JSON_UTF8 } from '../lib/http.js';

const DB_TIMEOUT_MS = 4000;
const LOG = Object.freeze({
  notConfigured: 'b2b-menu: no database configured',
  failed: 'b2b-menu: the database did not answer'
});
const unavailable = () => json({ error: 'unavailable', reason: 'The menu could not be read just now.' }, 503, JSON_UTF8);

export default async (request) => {
  if (!flag.b2bEnabled()) return notFound();
  if (request.method !== 'GET') return json({ error: 'method-not-allowed', reason: 'Read the menu with GET.' }, 405, { ...JSON_UTF8, allow: 'GET' });
  const params = [...new URL(request.url).searchParams];
  const key = params.length === 1 && params[0][0] === 'key' ? params[0][1] : null;
  if (b2b.keyKind(key) !== 'public') {
    return json({ error: 'bad-request', reason: 'Ask with the store\'s public key (npk_...) and nothing else.' }, 400, JSON_UTF8);
  }
  if (!b2b.configured()) {
    console.error(LOG.notConfigured);
    return unavailable();
  }
  let found;
  try { found = await b2b.menuFor(key, { timeoutMs: DB_TIMEOUT_MS }); }
  catch {
    console.error(LOG.failed);
    return unavailable();
  }
  if (found && found.refused) return json({ error: 'forbidden', reason: 'This needs the store\'s working public key (npk_...).' }, 403, JSON_UTF8);
  if (!found || !found.menu) return unavailable();
  return json(found.menu, 200, { ...JSON_UTF8, 'cache-control': 'public, max-age=60' });
};
