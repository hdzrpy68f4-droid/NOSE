// Receives anonymous match-accuracy votes and writes them to Netlify Blobs.
//
// This is the instrument that tests NOSE's core hypothesis: that a shared
// aroma shape predicts shared enjoyment. /methodology/ says out loud that the
// hypothesis is not yet validated and that this mechanism exists to start
// testing it. A vote therefore means "the match was / wasn't right about how
// this smells" — never anything about effects.
//
// PRIVACY CONTRACT (mirrors reportableId() in js/nose.*.js — do not weaken):
//   * only built-in sample ids arrive by name; user-created profiles arrive as
//     the opaque token 'custom'
//   * no strain names, no terpene values, no user identifiers, no IP address
//   * smell words only from the fixed list below (NOTES), never free text
//   * accounts exist, but votes carry NO account id and NO session cookie is
//     read here — records stay anonymous and unlinkable BY DESIGN, not by
//     absence of an account system. Do not add a user id to this payload:
//     account-delete.js relies on votes having nothing to erase.
//   * since 2026-12-22 a vote may carry a scan receipt (lib/vote-receipts.js):
//     a random code from the reply to a scan. It says which report was read,
//     never who read it. It is spent and dropped; the vote keeps the batch the
//     SERVER recorded for it. Never store the receipt, or its hash, in a vote.
// Adding a field here means changing the published privacy policy.
//
// VERIFIED (PARSER-HANDOFF s13, "Verified votes"): a vote is verified only
// when its receipt is one this server gave out, not spent and not expired.
// Anything else - none, made up, spent, expired, storage failing - is kept as
// an unverified vote, with the same 204. A "verified" or "batch" field in the
// body is never read.

import { getStore } from '@netlify/blobs';
import {
  VOTES_STORE, readJsonBody, isId, isInt,
  contextHash, utcDay, keySuffix, noContent, rejected,
} from '../lib/beacon.js';
import { methodNotAllowed, within } from '../lib/http.js';
import receipts from './lib/vote-receipts.js';

// matchBand()'s own four names (js/match-math.*.js), strongest first: the app
// sends matchBand(score)[1]. Anything else is not a band this app can produce,
// a lowercase name included. Until 2026-10-13 this held Partial and Weak,
// names the app never sent, so every vote on a Moderate or Low match was
// refused with bad-band and lost (PARSER-HANDOFF s13, "Every vote stored").
const BANDS = { Strong: 'strong', Good: 'good', Moderate: 'moderate', Low: 'low' };
const MAX_PALATE = 500;

// The smell words a vote may carry, since 2026-10-14: the slugs of
// SMELL_NOTES in js/nose.*.js, in the same order - test/match-feedback-test.js
// checks the two lists match. Up to three, each once. A lab report measures
// terpenes; a word beside a vote says which smell the matching may have
// missed (PARSER-HANDOFF s13, "Smell words on a vote"). Only these words are
// ever stored: nothing a person types reaches this function.
const NOTES = ['gas', 'skunk', 'savory', 'chemical', 'sweet', 'fruity', 'hay', 'citrus', 'earthy', 'spice', 'pine', 'floral', 'herbal'];
const MAX_NOTES = 3;
const RECEIPT_MS = 3000;


/* Netlify's rate limit at its edge, counted per IP address over 60 seconds:
   request 31 in a minute from one address gets Netlify's 429 and never
   reaches this code. NOSE stores no address - Netlify counts it, a minute at a
   time, and NOSE never sees the count. The page sends one vote per result, so 30 a minute is far above a person and far below a flood. The Personal plan allows two
   rules per project, and this is one of them (Netlify, "Rate limiting",
   https://docs.netlify.com/manage/security/secure-access-to-sites/rate-limiting/,
   last updated 2026-09-17, read 2026-11-14). PARSER-HANDOFF s13, "Rate limits
   at Netlify's edge".
   A function's rate limit applies only when its config also sets a path
   (the same page: "You must also have a `path` for the function defined in
   this object"), and a function with a path is "only available at that path
   - not at the default /.netlify/functions/<name> URL" (Netlify, "Functions
   configuration", last updated 2026-09-17, read 2026-11-14). So it moved,
   the day the rule went in. */
export const config = {
  path: '/api/match-feedback',
  rateLimit: { windowLimit: 30, windowSize: 60, aggregateBy: ['ip', 'domain'] },
};

export default async (request) => {
  if (request.method !== 'POST') return methodNotAllowed();

  const body = await readJsonBody(request);
  if (!body.ok) return rejected(body.reason);
  const data = body.data;

  const record = validate(data);
  if (!record.ok) return rejected(record.reason);

  const batch = await scannedBatch(data);
  record.value.verified = batch !== null;
  record.value.batch = batch;

  try {
    await persist(record.value);
  } catch (err) {
    // Storage must never surface to the user: sendBeacon discards the response
    // and sendFeedback() swallows exceptions. But it must not vanish either —
    // this line is the only place a lost vote is visible.
    console.error('[match-feedback] persist failed', {
      band: record.value.band,
      vote: record.value.vote,
      error: err && err.message ? err.message : String(err),
    });
  }

  return noContent();
};

/* The batch of the report behind this vote, or null. Only a jar the person
   made can have been scanned, and it arrives as 'custom'; a vote on a built-in
   sample spends nothing. Spent before the vote is stored: if storing then
   fails, a vote is lost, never counted twice. */
async function scannedBatch(d) {
  if (d.candidate !== 'custom' || typeof d.receipt !== 'string') return null;
  try {
    const store = getStore({ name: receipts.STORE_NAME, consistency: 'strong' });
    return await within(receipts.spend(store, d.receipt), RECEIPT_MS);
  } catch {
    console.error('[match-feedback] a scan receipt could not be checked - vote kept as unverified');
    return null;
  }
}

function validate(d) {
  const vote = d.vote;
  if (vote !== 'up' && vote !== 'down') return { ok: false, reason: 'bad-vote' };

  // A string, and an own key: a plain lookup would take "constructor" as a
  // band and file the vote under a function's source text, or ["Strong"] as
  // Strong and store the array.
  const bandSlug = typeof d.band === 'string' && Object.hasOwn(BANDS, d.band) ? BANDS[d.band] : null;
  if (!bandSlug) return { ok: false, reason: 'bad-band' };

  // NOTE: the previous stub used `Number(d.score) || null`, which silently
  // turned a legitimate score of 0 (a real Low match, and exactly the kind of
  // vote worth having) into null. Validate the range instead of coercing.
  if (!isInt(d.score, 0, 100)) return { ok: false, reason: 'bad-score' };

  // Deliberately NOT cross-checked against the band. The client derives the
  // band from the raw cosine value. Until 2026-09-24 it rounded the score, so
  // a stored boundary vote can carry a number from the band above (cosine
  // 0.895 → band Good, score 90). Since then it sends shownScore(), which
  // floors, so the two agree - except in a window 1e-11 wide below each edge
  // (js/match-math.*.js). A strict check would throw away real votes either
  // way. PARSER-HANDOFF s13.

  if (!isId(d.candidate)) return { ok: false, reason: 'bad-candidate' };

  if (!Array.isArray(d.palate) || d.palate.length > MAX_PALATE) {
    return { ok: false, reason: 'bad-palate' };
  }
  if (!d.palate.every(isId)) return { ok: false, reason: 'bad-palate-id' };

  if (!isInt(d.palateSize, 0, MAX_PALATE)) return { ok: false, reason: 'bad-palate-size' };

  // Optional. Absent, as from a page opened before the words existed, it is
  // stored as null - that vote was never asked - which is not the same as []
  // (asked, none picked). Present, it must be an array of at most three
  // distinct words from NOTES, or the whole vote is refused and nothing is
  // stored. Kept in the list's order whatever order it arrived in.
  let notes = null;
  if (Object.hasOwn(d, 'notes')) {
    const n = d.notes;
    if (!Array.isArray(n) || n.length > MAX_NOTES
        || !n.every((w) => typeof w === 'string' && NOTES.includes(w))
        || new Set(n).size !== n.length) {
      return { ok: false, reason: 'bad-notes' };
    }
    notes = NOTES.filter((w) => n.includes(w));
  }

  // Optional: did the person like how the jar smelled and tasted. true, false,
  // or null - not answered, or never asked (an older page, a built-in sample).
  // Kept apart from the vote, which says whether the SCORE was right.
  const liked = Object.hasOwn(d, 'liked') ? d.liked : null;
  if (liked !== null && typeof liked !== 'boolean') return { ok: false, reason: 'bad-liked' };

  const day = utcDay();

  return {
    ok: true,
    value: {
      v: 5,                              // schema version: 5 added liked (2026-12-23); 4 added verified and batch, last (2026-12-22); 3 keeps the day, no time (2026-11-14); 2 added notes (2026-10-14); 1 had none
      vote,
      band: d.band,                      // canonical casing preserved
      score: d.score,
      candidate: d.candidate,
      palate: d.palate,
      palateSize: d.palateSize,
      day,                               // the server's UTC day; never a time. A ts from a page opened before 2026-12-07 is ignored.
      ctx: contextHash([d.band, d.score, d.candidate, d.palateSize, d.palate.join(',')]),
      notes,                             // smell words, in NOTES order; null when the page sent none
      liked,                             // true, false or null; apart from vote
      _bandSlug: bandSlug,               // key building only, stripped below
    },
  };
}

// KEY LAYOUT — the whole design, because Blobs is a key-value store and not a
// query engine:
//
//   votes/<band>/<vote>/<YYYY-MM-DD>/<32 hex>       not verified
//   votes/<band>/<vote>/<YYYY-MM-DD>/<32 hex>-v     verified, since 2026-12-22
//
// The last part is random (beacon.js keySuffix()), never a time, since
// 2026-11-14: votes on one day cannot be put back in arrival order, and two
// repeat votes can no longer be told apart by when they came.
//
// The band and the vote are IN THE KEY, so the primary hypothesis question —
// "for a given band, what share of votes were up?" — is answered by listing
// keys and counting them, with zero blob reads. Date is the next segment, so
// string prefixes give free year/month/day filtering. The full record is still
// the value, for when score / palateSize / candidate analysis is wanted.
//
// One blob per vote, append-only, never read-modify-write. That means no
// aggregate counter to go stale or lose a concurrent increment, and every
// derived number is rebuildable from the log. It also keeps the write to a
// single round trip, which matters: a beacon fires as the page is unloading
// and cannot be relied on to stay connected.
async function persist(record) {
  const { _bandSlug, ...value } = record;
  // Strong consistency deliberately: the default is eventual, and a vote
  // that is invisible for up to a minute after it lands looks exactly like a
  // vote that was dropped. feedback-read.js already reads strongly; a writer
  // that does not match it turns every spot-check into a false alarm.
  const store = getStore({ name: VOTES_STORE, consistency: 'strong' });
  const key = `votes/${_bandSlug}/${record.vote}/${record.day}/${keySuffix()}${record.verified ? '-v' : ''}`;
  await store.setJSON(key, value);
}

// REPEAT VOTES — a decision, not an accident.
//
// Every vote is stored as its own record; nothing is deduplicated at write
// time. There is no identifier to dedupe BY, and the only available proxy —
// the context fields — is genuinely ambiguous: two different people voting on
// the same pair of built-in samples produce identical context. Collapsing
// those would delete real signal to remove an imagined duplicate.
//
// So duplicates are resolved at READ time instead. The `ctx` field groups
// records with identical context; a reload-and-revote shows up as the same ctx
// on the same day (the record keeps the day, never a time, since 2026-11-14,
// so repeats cannot be told apart by when they came), and can be collapsed in
// analysis with the caveat above made explicit. This is the conservative direction:
// over-counting is visible and fixable later, whereas a discarded vote is not.
//
// The corpus therefore counts VOTES, not VOTERS, and no headline figure should
// be phrased as though it counted people.
