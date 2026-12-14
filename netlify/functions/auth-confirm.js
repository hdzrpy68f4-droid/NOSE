// Confirm a new account's email address: the code from the confirmation link,
// or (since 2026-11-25) the code from the same email (6 to 10 digits), typed on
// /account/.
//
// Since 2026-11-16 (PARSER-HANDOFF s13, "Email links that come to NOSE").
// Until then the confirmation email's link went to Supabase's own site, which
// checked it and sent the browser on to /account/confirmed/. Now the email's
// link is /account/confirmed/#token_hash=...&type=signup on this site. A
// browser sends nothing after "#" to a server, so the code is in no request
// log; the page sends it here when the person presses the button - so an
// email scanner that opens the link first does not use the code up, and the
// person's browser never visits Supabase.
// Here, for { token_hash }:
//   1. The try is counted, 20 an hour for the whole site (linkTryAllowed, since
//      2026-12-08); then Supabase checks it (POST /verify, type signup). A used,
//      expired or made-up one is refused with one plain sentence.
//   2. Supabase answers a good code with a session of its own. NOSE signs
//      people in with its own sessions, so that one is ended at once (POST
//      /logout, scope global) and the person signs in with their password.
//      No cookie is read or set on this path.
// For { email, code, password } (13-records, "Six-digit email codes on
// /account/" and "A code sets the password typed with it"):
//   1. The password, the one typed to sign up or to sign in, is asked for
//      before anything is counted: without it no try is used.
//   2. Every try is counted for the address, whether or not it has an account
//      ('code' bucket, five an hour, shared with auth-reset-finish), before
//      Supabase is asked. Over the count, Supabase is not asked. The count is
//      strict (rateLimit's strict option): a lost race or a store that fails
//      refuses the try. Then the whole site's brake, 300 tries an hour from
//      all addresses together (codeTryAllowed in lib/auth.js).
//   3. Supabase checks the code (POST /verify, type signup, email, token).
//   4. The account must end with this person's password. Supabase keeps the
//      first one given for an address not yet confirmed, which need not be
//      theirs. A sign-in with it is tried; if refused, it is set (PUT /user).
//   5. Supabase's session is ended as above, every NOSE session of the account
//      is destroyed, and the person is signed in to NOSE at once (the owner's
//      decision), as auth-login.js does it: any session this browser had is
//      destroyed and a new one set. If step 4 failed, nobody is signed in and
//      the person is sent to "Forgot password".
//   A wrong, expired or wrong-shaped code, an address with no account and a
//   try over the count all get the one same answer (codeRefused).
// Nothing is kept but the count: no code, no password, no address. Console
// lines name a step and a status, never the address.

import {
  gotrue, readJsonBody, fromThisSite, crossSite, TOKEN_HASH, OTP_CODE,
  isEmail, isPassword, normaliseEmail, codeTryAllowed, codeRefused, linkTryAllowed,
  readSession, destroySession, destroyAllSessions, createSession, sessionCookie,
} from '../lib/auth.js';
import { json, methodNotAllowed } from '../lib/http.js';

const EXPIRED = {
  error: 'link-expired',
  message: 'This confirmation link has expired or was already used. Try signing in; if your address is not confirmed yet, signing up again with it sends a new link.',
};
/* Links are counted for the whole site (since 2026-12-08, linkTryAllowed). */
const LINKS_BUSY = {
  error: 'rate-limited',
  message: 'Email links cannot be checked just now. Try again a little later, or type the code from the same email on the account page.',
};
/* A page opened before this was asked for sends none. */
const NO_PASSWORD = {
  error: 'password-needed',
  message: 'Reload this page, then sign in with your email and password to come back to this step.',
};
const NOT_SAVED = {
  error: 'password-not-saved',
  message: 'Your address is confirmed, but your password was not saved. Use “Forgot password” to set it.',
};

export default async (request) => {
  if (request.method !== 'POST') return methodNotAllowed();
  if (!fromThisSite(request)) return crossSite();

  const body = await readJsonBody(request);
  if (!body.ok) return json({ error: 'rejected', reason: body.reason }, 400);
  const tokenHash = body.data.token_hash;
  if (tokenHash === undefined && (body.data.code !== undefined || body.data.email !== undefined)) return byCode(request, body.data);
  if (typeof tokenHash !== 'string' || !TOKEN_HASH.test(tokenHash)) return json(EXPIRED, 400);
  if (!(await linkTryAllowed())) return json(LINKS_BUSY, 429);

  const verified = await gotrue('/verify', { body: { type: 'signup', token_hash: tokenHash } });
  if (verified.networkError) {
    console.error('[auth-confirm] supabase unreachable', verified.networkError);
    return json({ error: 'unavailable' }, 503);
  }
  const accessToken = verified.ok && verified.data && verified.data.access_token;
  if (!accessToken) return json(EXPIRED, 400);

  // The address is confirmed; ending Supabase's session is tidying, so a
  // failure here is logged and the person is still told it is confirmed.
  const out = await gotrue('/logout?scope=global', { method: 'POST', accessToken });
  if (!out.ok) console.warn('[auth-confirm] supabase logout refused', { status: out.status });

  return json({ status: 'confirmed', message: 'Your email address is confirmed. Sign in with it and your password.' }, 200);
};

async function byCode(request, d) {
  const email = normaliseEmail(d.email);
  const code = typeof d.code === 'string' ? d.code.trim() : '';
  if (!isEmail(email) || !OTP_CODE.test(code)) return codeRefused();
  if (!isPassword(d.password)) return json(NO_PASSWORD, 400);
  if (!(await codeTryAllowed(email))) return codeRefused();

  /* GoTrue's POST /verify with type, email and token. Newer Supabase docs call
     this type "email"; a live sign-up is the first real proof of this body. */
  const verified = await gotrue('/verify', { body: { type: 'signup', email, token: code } });
  if (verified.networkError) {
    console.error('[auth-confirm] supabase unreachable', verified.networkError);
    return json({ error: 'unavailable' }, 503);
  }
  const accessToken = verified.ok && verified.data && verified.data.access_token;
  if (!accessToken) return codeRefused();
  const user = verified.data.user;

  const saved = await takePassword(email, d.password, accessToken);

  const out = await gotrue('/logout?scope=global', { method: 'POST', accessToken });
  if (!out.ok) console.warn('[auth-confirm] supabase logout refused', { status: out.status });

  if (!user || !user.id) {
    console.error('[auth-confirm] verify response had no user');
    return json({ error: 'unavailable' }, 503);
  }
  try {
    await destroyAllSessions(user.id);
  } catch (err) {
    console.error('[auth-confirm] session sweep failed', String(err && err.name));
  }
  if (!saved) return json(NOT_SAVED, 400);

  // Session rotation, as auth-login.js: a fixated cookie cannot survive.
  const existing = await readSession(request);
  if (existing) await destroySession(existing.id, existing.userId).catch(() => {});
  const { id } = await createSession(user);
  return json({ status: 'signed-in' }, 200, { 'set-cookie': sessionCookie(id) });
}

/* True when the account's password is the one given: a sign-in with it works,
   or it is set now. The sign-in comes first, so an ordinary sign-up changes
   nothing and does not depend on what Supabase allows a password change. */
async function takePassword(email, password, accessToken) {
  const tried = await gotrue('/token?grant_type=password', { body: { email, password } });
  if (tried.ok) return true;
  const set = await gotrue('/user', { method: 'PUT', accessToken, body: { password } });
  if (set.ok || (set.data && set.data.error_code === 'same_password')) return true;
  console.error('[auth-confirm] password not saved', { signIn: tried.status, update: set.status });
  return false;
}
