// Creates an account. Email + password only.
//
// ENUMERATION RESISTANCE: this endpoint returns the identical neutral response
// whether the address is new, already registered, or rejected by Supabase. An
// attacker cannot use it to discover who has a NOSE account — which matters
// more here than on a normal site, because the answer would reveal an interest
// in cannabis attached to a real email address.
//
// The cost is a slightly vaguer message for legitimate users, which the UI
// absorbs by telling everyone to check their email.
//
// ONE EXCEPTION (since 2026-12-08): a password Supabase refuses is said so.
// Supabase judges the password before it looks for the account (its source,
// signup.go, read that day), so the answer depends on the password alone and
// says nothing about the address. Told to check their email instead, the
// person would wait for one that was never sent.
//
// AGE: the site's 21+ gate is self-attested and the terms say so. Signing up
// records the attestation timestamp in user metadata so there is a record of
// what was claimed and when. It is NOT verification and must never be
// described as verification anywhere on the site.

import {
  gotrue, isEmail, isPassword, normaliseEmail, readJsonBody,
  rateLimit, createSession, sessionCookie, tooMany, fromThisSite, crossSite, refusedPassword,
} from '../lib/auth.js';
import { json, methodNotAllowed } from '../lib/http.js';

/* Where the confirmation email's link lands, after Supabase (since 2026-11-15,
   PARSER-HANDOFF s13, "A confirmation page"): the page clears Supabase's
   session from the address. It must be in the accounts project's Redirect
   URLs, or Supabase sends the link to its Site URL instead. */
const CONFIRM_PAGE = 'https://nose-app.com/account/confirmed/';

// Deliberately identical for every outcome. Since 2026-11-25 the email
// carries a six-digit code beside its link, typed on /account/ (auth-confirm).
const NEUTRAL = {
  status: 'submitted',
  message: 'Check your email for a six-digit code, or use the link in it.',
};

/* Netlify's rate limit at its edge, counted per IP address over 60 seconds,
   since 2026-11-15 (PARSER-HANDOFF s13, "Five rate limits on Netlify Pro"):
   request 11 in a minute from one address gets Netlify's 429. Each sign-up can send an email; this keeps one address from sending many. A
   function's rule applies only with a path of its own, so it is served at
   /api/auth-signup, not /.netlify/functions/auth-signup. NOSE stores no address. */
export const config = {
  path: '/api/auth-signup',
  rateLimit: { windowLimit: 10, windowSize: 60, aggregateBy: ['ip', 'domain'] },
};

export default async (request) => {
  if (request.method !== 'POST') return methodNotAllowed();
  if (!fromThisSite(request)) return crossSite();

  const body = await readJsonBody(request);
  if (!body.ok) return json({ error: 'rejected', reason: body.reason }, 400);
  const d = body.data;

  const email = normaliseEmail(d.email);
  if (!isEmail(email)) return json({ error: 'bad-email' }, 400);

  if (!isPassword(d.password)) {
    return json({ error: 'bad-password', message: 'Use at least 10 characters.' }, 400);
  }

  // Must be an explicit true, not merely truthy — an unchecked box must not
  // pass because the client sent the string "false".
  if (d.ageAttested !== true) return json({ error: 'age-not-attested' }, 400);

  const allowed = await rateLimit('signup', email, { limit: 5, windowSeconds: 3600 });
  if (!allowed) return tooMany();

  const res = await gotrue(`/signup?redirect_to=${encodeURIComponent(CONFIRM_PAGE)}`, {
    body: {
      email,
      password: d.password,
      data: {
        age_attested_at: new Date().toISOString(),
      },
    },
  });

  if (res.networkError) {
    console.error('[auth-signup] supabase unreachable', res.networkError);
    return json({ error: 'unavailable' }, 503);
  }

  const refused = refusedPassword(res);
  if (refused) {
    console.warn('[auth-signup] password refused', { status: res.status });
    return json({ error: 'bad-password', message: refused }, 400);
  }

  // Anything else other than success is logged and swallowed. "User already
  // registered" must not be distinguishable from success by the client.
  if (!res.ok) {
    console.warn('[auth-signup] non-ok from supabase', {
      status: res.status,
      code: res.data && (res.data.error_code || res.data.code),
    });
    return json(NEUTRAL, 200);
  }

  // If email confirmation is DISABLED in the Supabase dashboard, /signup
  // returns a session immediately. Set the cookie so the account page finds
  // them signed in — but keep the response body neutral, because varying it
  // would reintroduce the enumeration signal.
  const user = res.data && res.data.user;
  const hasSession = Boolean(res.data && res.data.session);

  if (hasSession && user && user.id) {
    try {
      const { id } = await createSession(user);
      return json(NEUTRAL, 200, { 'set-cookie': sessionCookie(id) });
    } catch (err) {
      console.error('[auth-signup] session create failed', String(err && err.message));
    }
  }

  return json(NEUTRAL, 200);
};
