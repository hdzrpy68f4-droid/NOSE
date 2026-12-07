// Shared helpers for the two beacon endpoints (match-feedback, client-error).
//
// Lives OUTSIDE netlify/functions on purpose: anything inside that directory
// risks being registered as a function. Imported via a relative path and
// inlined by esbuild at build time.

import { createHash, randomBytes } from 'node:crypto';
import { readJsonBody as readBody } from './http.js';

export const VOTES_STORE = 'match-feedback';
export const ERRORS_STORE = 'client-errors';

// sendBeacon caps at ~64KB. A typical payload is a few hundred bytes, but the
// palate is unbounded in the UI, so this has to leave room for a genuinely
// large one: ~490 ids fit in 4KB, which is reachable for a heavy user, and a
// body-size rejection happens BEFORE validation and would silently discard a
// real vote. 16KB is still a hard garbage-injection bound (~1900 ids) while
// being far above anything a person will actually build.
export const MAX_BODY_BYTES = 16384;

/**
 * Read and parse a JSON beacon body under that cap: http.js's readJsonBody,
 * shared with the auth endpoints, each with its own limit.
 * Returns { ok:true, data } or { ok:false, reason }.
 */
export const readJsonBody = (request) => readBody(request, { limit: MAX_BODY_BYTES });

/** Slug-shaped identifier: matches every built-in profile id plus the opaque
 *  privacy tokens 'custom' and 'unknown'. Deliberately a character-class check
 *  rather than an allowlist of known ids, so adding a sample profile to the
 *  client does not require redeploying this function. */
const ID_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
export const isId = (v) => typeof v === 'string' && ID_RE.test(v);

export const isInt = (v, min, max) =>
  typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;

/** Clamp a string and strip control characters (log-injection guard). A string
 *  or a number; anything else is empty, since String() throws on an object
 *  whose toString is not a function. */
export const clean = (v, max) =>
  (typeof v === 'string' || typeof v === 'number' ? String(v) : '')
    .replace(/[\u0000-\u001F\u007F]/g, ' ').slice(0, max);

/** Short hash used only to GROUP records at analysis time. Derived entirely
 *  from fields already stored, so it reveals nothing new. NOT a user id:
 *  two different people voting on the same built-in pair collide by design. */
export function contextHash(parts) {
  return createHash('sha256').update(parts.join('|')).digest('hex').slice(0, 12);
}

export function dayKey(iso) {
  return iso.slice(0, 10); // YYYY-MM-DD
}

/** A key's last part: 16 random bytes as hex, as lib/b2b-votes.js's is. No
 *  time: until 2026-11-14 it began with the time of day to the millisecond,
 *  which could be lined up with a request in Netlify's logs (PARSER-HANDOFF
 *  s13, "Votes and error reports keep the day, not the time"). Keys must be
 *  unique per write; there is no read-modify-write anywhere in this design,
 *  so nothing can be clobbered. */
export function keySuffix() {
  return randomBytes(16).toString('hex');
}

/** Today's UTC day, YYYY-MM-DD: all a vote or an error report keeps of when. */
export const utcDay = () => new Date().toISOString().slice(0, 10);

export const noContent = () => new Response(null, { status: 204 });

/** Malformed input gets a 400 with a machine-readable reason. The beacon
 *  ignores the response entirely; this exists for curl and for logs. */
export const rejected = (reason) =>
  new Response(JSON.stringify({ error: 'rejected', reason }), {
    status: 400,
    headers: { 'content-type': 'application/json' },
  });
