// Confirm a new account's email address, by the code from the confirmation
// email (6 to 10 digits; the accounts project's "Email OTP Length" decides).
// The code reaches this function two ways, and both are the same request:
// typed on /account/, or carried by the email's link - since 2026-12-14 that
// link is https://nose-app.com/account/confirmed/#code=<code>&type=signup, and
// the page asks for the address and the password, then sends them with the
// code (13-records, "Email links carry the code"). A browser sends nothing
// after "#" to a server, so the code is in no request log; the page sends it
// only when the person presses the button, so an email scanner that opens the
// link first does not use the code up.
//
// Until 2026-12-14 the link carried Supabase's token_hash, which is a hash of
// the address and the same short code: whoever could try hashes could try
// codes, and NOSE could only count those tries for the whole site, which
// switched every link off for everyone (SV-04). A body with a token_hash is
// now refused at once and Supabase is never asked.
//
// For { email, code, password } (13-records, "Six-digit email codes on
// /account/" and "A code sets the password typed with it"):
//   1. The code's shape and the address are checked, then the password (the
//      one typed to sign up or to sign in, or on the confirmation page), before
//      anything is counted: a wrong shape, a short password or no password
//      uses no try.
//   2. Every try is counted for the address, whether or not it has an account
//      ('code' bucket, five an hour, shared with auth-reset-finish), before
//      Supabase is asked. Over the count, Supabase is not asked. The count is
//      strict (rateLimit's strict option): a lost race or a store that fails
//      refuses the try. Then the whole site's count (codeTryAllowed in
//      lib/auth.js).
//   3. Supabase checks the code (POST /verify, type signup, email, token).
//   4. The account must end with this person's password. Supabase keeps the
//      first one given for an address not yet confirmed, which need not be
//      theirs (so an email link no longer confirms with whatever password the
//      first sign-up chose: SV-07). A sign-in with it is tried; if refused, it
//      is set (PUT /user).
//   5. Supabase's session is ended (POST /logout, scope global), every NOSE
//      session of the account is destroyed, and the person is signed in to NOSE
//      at once (the owner's decision), as auth-login.js does it: any session
//      this browser had is destroyed and a new one set. If step 4 failed,
//      nobody is signed in and the person is sent to "Forgot password".
//   A wrong, expired or wrong-shaped code, an address with no account and a
//   try over the count all get the one same answer (codeRefused).
// Nothing is kept but the count: no code, no password, no address. Console
// lines name a step and a status, never the address.

import {
  gotrue, readJsonBody, fromThisSite, crossSite, OTP_CODE,
  isEmail, isPassword, normaliseEmail, codeTryAllowed, codeRefused,
  readSession, destroySession, destroyAllSessions, createSession, sessionCookie,
} from '../lib/auth.js';
import { json, methodNotAllowed } from '../lib/http.js';

/* A body with a token_hash - a page cached from before 2026-12-14, or a call
   made by hand. `error` stays 'link-expired' because that older page reads it
   to say "expired"; the sentence is for anything else. Supabase is not asked. */
const OLD_LINK = {
  error: 'link-expired',
  message: 'This link is from an older email and cannot be used here. Open the newest email, or use “Create account” again on the account page for a new one, and type the code from it.',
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
  if (body.data.token_hash !== undefined) return json(OLD_LINK, 400);
  return byCode(request, body.data);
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
  let id;
  try {
    ({ id } = await createSession(user));
  } catch (err) {
    console.error('[auth-confirm] could not create a session', String(err && err.name));
    return json({
      error: 'unavailable',
      message: 'Your address is confirmed and that code is now used up, but we could not sign you in just now. Sign in with your password in a moment.',
    }, 503);
  }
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
