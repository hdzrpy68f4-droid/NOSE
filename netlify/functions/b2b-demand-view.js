// NOSE for dispensaries: what a store's own aroma demand page shows.
// PARSER-HANDOFF s14, "Aroma demand".
//
//   GET /.netlify/functions/b2b-demand-view
//   Authorization: Bearer nvk_...      the store's view key
//
// The key names the store, and nothing else in the request can: a query, a
// header or a body naming another is never read. Every refusal is the same 401.
// What is held back (weeks and products under 10 shoppers, the running week) is
// held back in lib/b2b-demand.js, so it is never in this reply. No CORS header:
// only NOSE's own page reads it. Never cached. OFF unless demandEnabled().

import b2b from './lib/b2b-store.js';
import demand from './lib/b2b-demand.js';
import votes from './lib/b2b-votes.js';
import { json, notFound, within, JSON_UTF8 } from '../lib/http.js';

const DB_TIMEOUT_MS = 4000;
const BLOBS_TIMEOUT_MS = 4000;
const LOG = Object.freeze({
  notConfigured: 'b2b-demand-view: no database configured',
  failed: 'b2b-demand-view: the database did not answer',
  votes: 'b2b-demand-view: the vote store did not answer - votes not counted'
});
const unauthorized = () => json({ error: 'unauthorized', reason: 'This needs the store\'s working view key (nvk_...).' }, 401,
  { ...JSON_UTF8, 'www-authenticate': 'Bearer' });
const unavailable = () => json({ error: 'unavailable', reason: 'The figures could not be read just now.' }, 503, JSON_UTF8);

export default async (request) => {
  if (!demand.demandEnabled()) return notFound();
  if (request.method !== 'GET') return json({ error: 'method-not-allowed', reason: 'Read this with GET.' }, 405, { ...JSON_UTF8, allow: 'GET' });
  const m = /^bearer[ \t]+(\S+)[ \t]*$/i.exec(request.headers.get('authorization') || '');
  if (!m || b2b.keyKind(m[1]) !== 'view') return unauthorized();
  if (!b2b.configured()) {
    console.error(LOG.notConfigured);
    return unavailable();
  }
  let found;
  try { found = await demand.demandFor(m[1], { timeoutMs: DB_TIMEOUT_MS }); }
  catch {
    console.error(LOG.failed);
    return unavailable();
  }
  if (!found) return unauthorized();

  let counted = null;   // null: the vote store did not answer, which is not "none"
  try {
    const keys = await within(votes.storeVoteKeys(votes.open(), found.slug), BLOBS_TIMEOUT_MS);
    counted = demand.votesByWeek(keys, found.page.weeks, votes.BANDS);
  } catch { console.error(LOG.votes); }
  return json({ ...found.page, votes: counted }, 200, JSON_UTF8);
};
