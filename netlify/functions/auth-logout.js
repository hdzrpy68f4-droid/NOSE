// Destroys the session server-side and clears the cookie.
//
// POST rather than GET, so a third-party <img src> cannot log people out.
// Returns 200 with a cleared cookie, even if there was no session — there is
// nothing to protect by distinguishing, and the client should be able to fire
// this blindly to recover from a bad state. A failed single-device destroy is
// logged and still 200: the stranded record expires on its own.
//
// { "everywhere": true } destroys every session for the user, not just this
// browser. That is the control someone reaches for after losing a device, so
// when the sweep fails it is NOT reported as done: the cookie is still cleared
// but the reply is 503 { status: 'partial' }. The sweep may or may not have
// removed this device's own session before it failed.

import {
  readSession, destroySession, destroyAllSessions, readJsonBody, clearedCookie,
  fromThisSite, crossSite,
} from '../lib/auth.js';
import { json, methodNotAllowed } from '../lib/http.js';

export default async (request) => {
  if (request.method !== 'POST') return methodNotAllowed();
  if (!fromThisSite(request)) return crossSite();

  const session = await readSession(request);
  if (!session) {
    return json({ status: 'signed-out' }, 200, { 'set-cookie': clearedCookie() });
  }

  let everywhere = false;
  const body = await readJsonBody(request);
  if (body.ok && body.data.everywhere === true) everywhere = true;

  try {
    if (everywhere) {
      await destroyAllSessions(session.userId);
    } else {
      await destroySession(session.id, session.userId);
    }
  } catch (err) {
    // The cookie is cleared regardless. A stranded record expires on its own.
    console.error('[auth-logout] destroy failed', String(err && err.message));
    if (everywhere) {
      return json({
        status: 'partial',
        everywhere: false,
        message: 'This device is signed out, but your other devices could not be signed out just now. Sign in again and press “Log out on every device” once more.',
      }, 503, { 'set-cookie': clearedCookie() });
    }
  }

  return json({ status: 'signed-out', everywhere }, 200, { 'set-cookie': clearedCookie() });
};
