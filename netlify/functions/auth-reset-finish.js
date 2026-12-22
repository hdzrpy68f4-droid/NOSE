// Finish a password reset: the email's code, the address and the new password.
//
// Since 2026-11-14 (PARSER-HANDOFF s13, "A password reset that finishes";
// security audit item 13). Until then nothing finished a reset: Supabase's
// email sent people to the home page with its own login tokens in the address
// after "#", and no page read them or set a password.
//
// The request is { email, code, password }, and the code (6 to 10 digits; the
// accounts project's "Email OTP Length" decides) reaches it two ways that are
// the same request: typed on /account/ (since 2026-11-25, 13-records,
// "Six-digit email codes on /account/"), or carried by the email's link, which
// since 2026-12-14 is https://nose-app.com/account/reset/#code=<code>&type=
// recovery. The page asks for the address and the new password, then sends all
// three when the button is pressed - so an email scanner that opens the link
// first does not use the code up, and nothing after "#" reaches a server.
//
// Until 2026-12-14 the link carried Supabase's token_hash, a hash of the
// address and the same short code; NOSE could count those tries only for the
// whole site, which let anyone switch every link off (SV-04). A body with a
// token_hash is now refused at once and Supabase is never asked. A Supabase
// session ({ access_token }), which Supabase's default email hands back, is
// refused as well since 2026-12-08 (13-records, "Email links are counted, and
// a Supabase session sets no password"): a password is set only from a code
// that NOSE itself counted and checked.
//
// Here:
//   1. The password is checked (isPassword: a short one uses no try), then the
//      address and the shape of the code (one of the wrong shape uses no try),
//      then the try is counted: five an hour per address, shared with
//      auth-confirm and strict (a lost race or a failing store refuses the
//      try), then the whole site's count (codeTryAllowed); then POST /verify,
//      type recovery, email, token. A wrong, expired or wrong-shaped code, an
//      address with no account and a try over the count get the one same
//      answer (codeRefused).
//   2. With that session, the password is set (PUT /user).
//   3. That Supabase session is ended (POST /logout, scope global), and every
//      NOSE session of the account is destroyed: whoever had the old password
//      is signed out everywhere. The person then signs in with the new one.
// Nothing is kept but that count: no code, no password, no address. Console
// lines name a step and a status, never the address.

import {
  gotrue, isPassword, readJsonBody, destroyAllSessions, fromThisSite, crossSite,
  OTP_CODE, isEmail, normaliseEmail, codeTryAllowed, codeRefused, refusedPassword,
} from '../lib/auth.js';
import { json, methodNotAllowed } from '../lib/http.js';

/* No address and code to check: nothing here, a Supabase session included. */
const EXPIRED = {
  error: 'link-expired',
  message: 'This reset link has expired or was already used. Ask for a new one on the account page.',
};
/* A body with a token_hash - a page cached from before 2026-12-14, or a call
   made by hand. `error` stays 'link-expired' so that page reads it as before.
   Supabase is not asked. */
const OLD_LINK = {
  error: 'link-expired',
  message: 'This link is from an older email and cannot be used here. Ask for a new one on the account page (“Forgot password”), then use its link or type its code.',
};

export default async (request) => {
  if (request.method !== 'POST') return methodNotAllowed();
  if (!fromThisSite(request)) return crossSite();

  const body = await readJsonBody(request);
  if (!body.ok) return json({ error: 'rejected', reason: body.reason }, 400);
  if (body.data.token_hash !== undefined) return json(OLD_LINK, 400);
  const { password } = body.data;
  const byCode = body.data.code !== undefined || body.data.email !== undefined;
  if (!byCode) return json(EXPIRED, 400);
  if (!isPassword(password)) return json({ error: 'bad-password', message: 'Use at least 10 characters.' }, 400);

  const email = normaliseEmail(body.data.email);
  const code = typeof body.data.code === 'string' ? body.data.code.trim() : '';
  if (!isEmail(email) || !OTP_CODE.test(code)) return codeRefused();
  if (!(await codeTryAllowed(email))) return codeRefused();
  const verified = await gotrue('/verify', { body: { type: 'recovery', email, token: code } });
  if (verified.networkError) {
    console.error('[auth-reset-finish] supabase unreachable', verified.networkError);
    return json({ error: 'unavailable' }, 503);
  }
  const accessToken = verified.ok && verified.data && verified.data.access_token;
  let userId = verified.ok && verified.data && verified.data.user && verified.data.user.id;
  if (!accessToken || !userId) return codeRefused();

  const updated = await gotrue('/user', { method: 'PUT', accessToken, body: { password } });
  if (updated.networkError) {
    console.error('[auth-reset-finish] supabase unreachable', updated.networkError);
    return json({ error: 'unavailable' }, 503);
  }
  if (!updated.ok) {
    console.warn('[auth-reset-finish] password update refused', { status: updated.status });
    const why = refusedPassword(updated)
      || (updated.data && /password/i.test(String(updated.data.error_code || updated.data.msg || ''))
        ? 'That password was refused. Choose a different one, at least 10 characters.' : null);
    if (!why) return json({ error: 'unavailable' }, 503);
    /* /verify above used up the code, so choosing again needs a new email. */
    const spent = ' Your password is unchanged, and that code is now used up. Ask for a new one on the account page (“Forgot password”).';
    return json({ error: 'bad-password', message: why + spent }, 400);
  }

  // The password is set; what follows only signs the old sessions out, so a
  // failure here is logged and the person is still told the password changed.
  const out = await gotrue('/logout?scope=global', { method: 'POST', accessToken });
  const confirmedId = updated.data && updated.data.id;
  if (confirmedId) userId = confirmedId;
  if (!out.ok) console.warn('[auth-reset-finish] supabase logout refused', { status: out.status });
  let swept = true;
  try {
    await destroyAllSessions(userId);
  } catch (err) {
    swept = false;
    console.error('[auth-reset-finish] session sweep failed', String(err && err.message));
  }

  return json({
    status: 'password-set',
    message: swept
      ? 'Your password is changed, and every device was signed out. Sign in with the new one.'
      : 'Your password is changed, but some devices could not be signed out just now. Sign in with the new one, then press “Log out on every device”.',
  }, 200);
};
