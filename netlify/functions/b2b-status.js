// NOSE for dispensaries: is every store's catalog fresh? PARSER-HANDOFF s14,
// "The scheduled reader".
//
//   GET /.netlify/functions/b2b-status
//   200 {"stale":false}   the last scheduled run is recent and found none stale
//   503 {"stale":true}    otherwise: a stale catalog, or the run is old or
//                         missing, or its record cannot be read
//
// No database query, no store name, no count: it reads the one record the
// scheduled run keeps in Netlify Blobs (lib/b2b-status.js). Off with the rest
// of B2B (lib/b2b-flag.js): a plain 404. Reads nothing about the caller, logs
// nothing but one fixed line when the record cannot be read.

import { getStore } from '@netlify/blobs';
import flag from './lib/b2b-flag.js';
import status from './lib/b2b-status.js';
import { json, notFound, methodNotAllowed, within, JSON_UTF8 } from '../lib/http.js';

export default async (request) => {
  if (!flag.b2bEnabled()) return notFound();
  if (request.method !== 'GET' && request.method !== 'HEAD') return methodNotAllowed('GET, HEAD');
  let record = null;
  try {
    const store = getStore({ name: status.STORE_NAME, consistency: 'strong' });
    record = await within(store.get(status.KEY, { type: 'json' }), 4000);
  } catch {
    console.error('b2b-status: the record could not be read');
  }
  const stale = status.verdict(record, Date.now());
  return json({ stale }, stale ? 503 : 200, { ...JSON_UTF8, 'cache-control': 'public, max-age=60' });
};
