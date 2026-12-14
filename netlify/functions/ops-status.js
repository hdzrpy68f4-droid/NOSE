// NOSE: does anything need the operator's eyes? One yes or no, and nothing else.
//
//   GET /.netlify/functions/ops-status
//   200 {"attention":false}   no alert raised in the last 72 hours
//   503 {"attention":true}    an alert is pending, or the alert record cannot
//                             be read (a monitor that cannot see is not a
//                             clear sign)
//
// The alerts are lib/ops-alerts.js's: the archive's daily cap filling, a
// dispensary's daily vote cap filling, a spike of failed sign-ins. This says
// THAT one is pending - never which, when, for whom or how many: the reply
// carries no kind, key, count or time, and takes nothing from the request. A
// person finds out which in the operator's report, not here.
// scripts/catalog-alert.sh asks it once a day, and a red GitHub run is the
// email.
//
// Public and not behind the dispensary switch (lib/b2b-flag.js): the archive's
// alerts are not about dispensaries. In the style of b2b-status.js, which it
// follows: GET and HEAD only, cached for a minute, one fixed log line when the
// record cannot be read, nothing about the caller read or logged.

import { getStore } from '@netlify/blobs';
import ops from './lib/ops-alerts.js';
import { json, methodNotAllowed, within, JSON_UTF8 } from '../lib/http.js';

export default async (request) => {
  if (request.method !== 'GET' && request.method !== 'HEAD') return methodNotAllowed('GET, HEAD');
  let attention = true;
  try {
    const store = getStore({ name: ops.STORE_NAME, consistency: 'strong' });
    const pending = await within(ops.pendingAlerts(Date.now(), { store }), 4000);
    attention = pending.attention === true;
  } catch {
    console.error('ops-status: the alert record could not be read');
  }
  return json({ attention }, attention ? 503 : 200, { ...JSON_UTF8, 'cache-control': 'public, max-age=60' });
};
