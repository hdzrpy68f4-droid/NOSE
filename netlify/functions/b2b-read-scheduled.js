// NOSE for dispensaries: the scheduled run. Reads the lab reports that are due
// and notes whether any store's catalog is stale. PARSER-HANDOFF s14, "The
// scheduled reader"; the run itself is lib/b2b-schedule.js.
//
// OFF unless b2bEnabled() (lib/b2b-flag.js): then no database and no Blobs.
//
// Hourly. Netlify bills a function by memory and time: at the default 1 GB and
// the 30 s limit, 744 runs in a month are at most 6.2 GB-hours, 62 credits.
//
// Netlify runs a scheduled function itself; it has no URL anyone can call
// (docs.netlify.com, "Scheduled functions", read 2026-12-04).

import { getStore } from '@netlify/blobs';
import schedule from './lib/b2b-schedule.js';
import status from './lib/b2b-status.js';

export const config = { schedule: '23 * * * *' };

/* options: the test's clock and stand-ins. Netlify passes two arguments. */
export default async (request, context, options = {}) => {
  await schedule.run({ statusStore: () => getStore({ name: status.STORE_NAME, consistency: 'strong' }), ...options });
  return new Response(null, { status: 204 });
};
