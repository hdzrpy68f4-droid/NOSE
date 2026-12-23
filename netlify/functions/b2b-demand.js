// NOSE for dispensaries: one shopper's aroma mix, added to the store's weekly
// totals. Sent by the widget, only after the shopper said yes to its own
// question about sharing. PARSER-HANDOFF s14, "Aroma demand".
//
//   POST /.netlify/functions/b2b-demand
//   Content-Type: text/plain;charset=UTF-8
//   {"key":"npk_...","mix":{"citrus":190,...},"close":["<product_id>"],"related":[]}
//
// FOUR FIELDS, all required, nothing else accepted:
//   key      the store's PUBLIC key
//   mix      the six families, whole tenths of a percent, 1000 in all
//   close    product ids the shopper's palate is a Close match for
//   related  product ids it is a Related profile for
//
// OFF unless demandEnabled() (lib/b2b-demand.js): every request gets the same
// plain 404. The feed's origin rule. text/plain, so no preflight, as b2b-vote.
// It reads nothing about the caller beyond Origin and the body, and keeps no
// contribution: the totals are all that is written. Like a vote, a contribution
// is not verified. Over the week's cap it is dropped and the reply is the same.

import b2b from './lib/b2b-store.js';
import demand from './lib/b2b-demand.js';
import { isInt, noContent, rejected } from '../lib/beacon.js';
import { readJsonBody, json, notFound, JSON_UTF8 } from '../lib/http.js';

const MAX_BODY_CHARS = 131072;
const MAX_PRODUCTS = 500;
const DB_TIMEOUT_MS = 4000;
const FIELDS = ['key', 'mix', 'close', 'related'];
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;

const SAYS = Object.freeze({
  method: 'Send an aroma mix with POST.',
  mediaType: 'Send it as a text/plain body.',
  key: 'This needs the store\'s working public key (npk_...). Nothing was kept.',
  origin: 'This is taken only from a page at one of the store\'s own origins. Nothing was kept.',
  unavailable: 'It could not be kept just now.'
});
const LOG = Object.freeze({
  notConfigured: 'b2b-demand: no database configured - nothing kept',
  failed: 'b2b-demand: the database did not answer - nothing confirmed',
  capped: 'b2b-demand: a store reached its weekly cap - dropped, reply unaffected'
});
const unavailable = () => json({ error: 'unavailable', reason: SAYS.unavailable }, 503, JSON_UTF8);

const isProductId = v => typeof v === 'string' && v !== '' && v === v.trim() && Array.from(v).length <= 200 && !CONTROL.test(v);

function problem(d) {
  if (Object.keys(d).some(k => !FIELDS.includes(k))) return 'unknown-field';
  if (FIELDS.some(f => !Object.hasOwn(d, f))) return 'missing-field';
  if (b2b.keyKind(d.key) !== 'public') return 'bad-key';
  const m = d.mix;
  if (!m || typeof m !== 'object' || Array.isArray(m) || Object.keys(m).length !== demand.MIX_KEYS.length
      || !demand.MIX_KEYS.every(f => Object.hasOwn(m, f) && isInt(m[f], 0, demand.TENTHS))
      || demand.MIX_KEYS.reduce((n, f) => n + m[f], 0) !== demand.TENTHS) return 'bad-mix';
  if (!Array.isArray(d.close) || !Array.isArray(d.related)) return 'bad-products';
  const all = [...d.close, ...d.related];
  if (all.length > MAX_PRODUCTS || !all.every(isProductId) || new Set(all).size !== all.length) return 'bad-products';
  return null;
}

export default async (request) => {
  if (!demand.demandEnabled()) return notFound();
  if (request.method !== 'POST') return json({ error: 'method-not-allowed', reason: SAYS.method }, 405, { ...JSON_UTF8, allow: 'POST' });
  if ((request.headers.get('content-type') || '').split(';')[0].trim().toLowerCase() !== 'text/plain') {
    return json({ error: 'unsupported-media-type', reason: SAYS.mediaType }, 415, JSON_UTF8);
  }
  const declared = Number(request.headers.get('content-length'));
  if (declared > MAX_BODY_CHARS) return rejected('body-too-large');
  const body = await readJsonBody(request, { limit: MAX_BODY_CHARS });
  if (!body.ok) return rejected(body.reason);
  const wrong = problem(body.data);
  if (wrong) return rejected(wrong);

  if (!b2b.configured()) {
    console.error(LOG.notConfigured);
    return unavailable();
  }
  const origin = request.headers.get('origin');
  let outcome;
  try { outcome = await demand.contribute(body.data.key, origin, body.data, { timeoutMs: DB_TIMEOUT_MS }); }
  catch {
    console.error(LOG.failed);
    return unavailable();
  }
  if (outcome && outcome.refused) return json({ error: 'forbidden', reason: SAYS[outcome.refused] }, 403, JSON_UTF8);
  if (outcome === 'capped') console.error(LOG.capped);

  const done = noContent();
  done.headers.set('access-control-allow-origin', origin);
  done.headers.set('vary', 'Origin');
  done.headers.set('cache-control', 'no-store');
  return done;
};
