#!/usr/bin/env node
'use strict';
/* NOSE - did the rotation work? PASS or FAIL for each value, and nothing else.
 *
 *   bash scripts/verify-rotation.sh before     BEFORE you change anything: the old values must still WORK
 *   bash scripts/verify-rotation.sh after      AFTER the changes: the old values must be REFUSED, the ones you keep must still work
 *
 * (the .sh asks for a value with a hidden prompt when it is not already in
 * this terminal's environment; this file only reads the environment.)
 *
 * What it reads - names only here, values only from the environment:
 *   NOSE_DB_ADMIN_URL    the admin address this terminal holds. The OLD one is what you test.
 *   NETLIFY_AUTH_TOKEN   the Netlify token this terminal holds. The OLD one.
 *   NOSE_DB_URL          nose_writer's address: must keep working
 *   NOSE_B2B_DB_URL      nose_b2b's address: must keep working (optional)
 *   VERIFY_NEW_ADMIN_URL the NEW admin address, to show you can still run migrations (optional, `after` only)
 *
 * What it prints: one line per check, PASS / FAIL / NOT PROVEN, the HTTP status
 * code where there is one, and a one-word reason for a check it could not
 * decide. Never a value, an address, a host or a message of the server's
 * (--explain adds the message after db.js's scrub(): no address, host or key).
 *
 * THE RULES IT HOLDS TO
 *   - PASS needs the specific answer: a password refusal for a database
 *     address, HTTP 401 for the token. A timeout, a name that does not
 *     resolve, a certificate problem, "Tenant or user not found", any other
 *     status or no answer at all is NOT PROVEN - never PASS.
 *   - `before` is the positive control: it shows the check can see a live
 *     value, so that "refused" in `after` means the value changed and not
 *     that the network was down.
 *   - A value that still works after the rotation is FAIL.
 *   - The Netlify token is sent only to https://api.netlify.com (or to
 *     127.0.0.1 / localhost, for the test). Anything else is refused before a
 *     request is made.
 *
 * Exit: 0 every check PASS; 1 at least one FAIL; 3 nothing FAILED but at least
 * one check is NOT PROVEN or was skipped; 2 a bad command line.
 */

const path = require('path');

const API_BASE = 'https://api.netlify.com';
const SITE = 'https://nose-app.com';
const USAGE = 'usage: bash scripts/verify-rotation.sh before|after [--explain] [--site https://nose-app.com]';

/* What the server's refusal looks like, as a category. Only a password
   refusal proves a value was changed. */
function classify(err) {
  const m = String((err && err.message) || '');
  const c = String((err && err.code) || '');
  if (c === '28P01' || /password authentication failed|authentication failed|wrong password|invalid password/i.test(m)) return 'refused';
  if (/tenant or user not found/i.test(m)) return 'unknown-user';
  if (/certificate|self.signed|unable to verify|altnames/i.test(m)) return 'tls';
  if (/ENOTFOUND|EAI_AGAIN/.test(`${c} ${m}`)) return 'dns';
  if (/timeout|timed out|gave up/i.test(m) || c === 'ETIMEDOUT') return 'timeout';
  if (/ECONNREFUSED|ECONNRESET|EPIPE/.test(`${c} ${m}`)) return 'network';
  return 'other';
}

/* The token may go only where it is meant. */
function apiBaseOk(base) {
  let u;
  try { u = new URL(base); } catch { return false; }
  if (u.origin === API_BASE) return true;
  return u.protocol === 'http:' && (u.hostname === '127.0.0.1' || u.hostname === 'localhost');
}

/* verify - returns { results, code }. Everything it touches is a parameter, so
   test/verify-rotation-test.js runs it with a stand-in database client and a
   local HTTP server and never leaves the machine. */
async function verify({
  mode, env = process.env, Client = null, fetchImpl = globalThis.fetch, log = console.log,
  apiBase = API_BASE, site = SITE, explain = false, timeoutMs = 8000
}) {
  if (mode !== 'before' && mode !== 'after') throw new TypeError('mode is before or after');
  const { clientConfig } = require(path.resolve(__dirname, '../netlify/functions/lib/store.js'));
  const { scrub } = require(path.resolve(__dirname, '../netlify/functions/lib/db.js'));
  const Pg = Client || null;
  const results = [];
  const note = (id, verdict, text, detail = '') => {
    results.push({ id, verdict });
    log(`${verdict.padEnd(10)} ${text}${detail ? `  (${detail})` : ''}`);
  };
  const why = e => (explain ? `${classify(e)}: ${scrub(e)}` : classify(e));

  /* One database address, asked who it is. Returns { ok, user } or { err }. */
  async function ask(name, value = env[name]) {
    const Cls = Pg || require('pg').Client;
    let c = null;
    try {
      c = new Cls(clientConfig(value, { name, timeoutMs, queryTimeoutMs: timeoutMs }));
      if (typeof c.on === 'function') c.on('error', () => {});
      await c.connect();
      const user = String((await c.query('select current_user as u')).rows[0].u || '');
      return { ok: true, user };
    } catch (e) {
      return { err: e };
    } finally {
      if (c) await Promise.resolve().then(() => c.end()).catch(() => {});
    }
  }

  /* An address that must keep working (the site signs in with it). */
  async function mustWork(id, urlEnv, role, label) {
    if (!env[urlEnv]) return note(id, 'SKIPPED', `${label}: ${urlEnv} is not set in this terminal`);
    const r = await ask(urlEnv);
    if (r.ok) {
      return r.user.split('.')[0] === role
        ? note(id, 'PASS', `${label} still works (connects as ${role})`)
        : note(id, 'FAIL', `${label} connects as a different role than ${role}`);
    }
    const kind = classify(r.err);
    if (kind === 'refused') return note(id, 'FAIL', `${label} is REFUSED - the site signs in with this value: put the right one back in Netlify`);
    return note(id, 'NOT PROVEN', `${label}: could not tell`, why(r.err));
  }

  /* The old admin address. */
  if (!env.NOSE_DB_ADMIN_URL) {
    note('old-admin', 'SKIPPED', 'the old admin address: NOSE_DB_ADMIN_URL is not set in this terminal');
  } else {
    const r = await ask('NOSE_DB_ADMIN_URL');
    if (mode === 'before') {
      if (r.ok) note('old-admin', 'PASS', 'before: the admin address works (this is what the rotation will turn off)');
      else note('old-admin', classify(r.err) === 'refused' ? 'FAIL' : 'NOT PROVEN',
        'before: the admin address does not work, so this check could not show the change later', why(r.err));
    } else if (r.ok) {
      note('old-admin', 'FAIL', 'the OLD admin address STILL WORKS - the password was not changed (or this is not the old address)');
    } else if (classify(r.err) === 'refused') {
      note('old-admin', 'PASS', 'the old admin address is refused (a password error)');
    } else {
      note('old-admin', 'NOT PROVEN', 'the old admin address: refused for a reason that proves nothing about the password', why(r.err));
    }
  }

  /* The old Netlify token. */
  if (!env.NETLIFY_AUTH_TOKEN) {
    note('old-token', 'SKIPPED', 'the old Netlify token: NETLIFY_AUTH_TOKEN is not set in this terminal');
  } else if (!apiBaseOk(apiBase)) {
    note('old-token', 'FAIL', 'refusing to send a token anywhere but api.netlify.com - nothing was sent');
  } else {
    let status = null;
    try {
      const res = await fetchImpl(`${apiBase.replace(/\/+$/, '')}/api/v1/user`, {
        method: 'GET', headers: { authorization: `Bearer ${env.NETLIFY_AUTH_TOKEN}` }, signal: AbortSignal.timeout(timeoutMs)
      });
      status = res.status;
      await res.arrayBuffer().catch(() => {});
    } catch (e) {
      note('old-token', 'NOT PROVEN', 'the Netlify token: no answer', explain ? scrub(e) : 'no response');
    }
    if (status !== null) {
      if (mode === 'before') {
        note('old-token', status === 200 ? 'PASS' : 'NOT PROVEN',
          status === 200 ? 'before: the Netlify token works (this is what deleting it will turn off)' : 'before: the Netlify token did not work, so this check could not show the change later',
          `HTTP ${status}`);
      } else if (status === 401) {
        note('old-token', 'PASS', 'the old Netlify token is refused', 'HTTP 401');
      } else if (status === 200) {
        note('old-token', 'FAIL', 'the old Netlify token STILL WORKS - it was not deleted (or this is not the old one)', 'HTTP 200');
      } else {
        note('old-token', 'NOT PROVEN', 'the old Netlify token: an answer that is not "refused"', `HTTP ${status}`);
      }
    }
  }

  /* What must keep working. */
  await mustWork('writer', 'NOSE_DB_URL', 'nose_writer', 'the site\'s archive address (NOSE_DB_URL)');
  await mustWork('b2b', 'NOSE_B2B_DB_URL', 'nose_b2b', 'the dispensary address (NOSE_B2B_DB_URL)');

  /* The new admin address, after the reset. */
  if (mode === 'after') {
    if (!env.VERIFY_NEW_ADMIN_URL) {
      note('new-admin', 'SKIPPED', 'the new admin address: not given');
    } else if (env.VERIFY_NEW_ADMIN_URL === env.NOSE_DB_ADMIN_URL) {
      note('new-admin', 'FAIL', 'the "new" admin address is the same text as the old one');
    } else {
      const r = await ask('VERIFY_NEW_ADMIN_URL');
      if (r.ok) note('new-admin', r.user.split('.')[0] === 'postgres' ? 'PASS' : 'FAIL', r.user.split('.')[0] === 'postgres'
        ? 'the NEW admin address works (you can still run migrations)' : 'the new admin address connects as a role that is not postgres');
      else note('new-admin', classify(r.err) === 'refused' ? 'FAIL' : 'NOT PROVEN', 'the NEW admin address', why(r.err));
    }
  }

  /* The public site: no secret, a status code. */
  {
    const url = `${String(site).replace(/\/+$/, '')}/.netlify/functions/b2b-status`;
    try {
      const res = await fetchImpl(url, { method: 'GET', signal: AbortSignal.timeout(timeoutMs) });
      await res.arrayBuffer().catch(() => {});
      if (res.status === 200) note('site', 'PASS', 'the site\'s catalog status answers "not stale"', 'HTTP 200');
      else note('site', 'NOT PROVEN', res.status === 503
        ? 'the site\'s catalog status says stale: wait for the next full hour after the change and run again'
        : 'the site\'s catalog status gave an answer that is not "not stale"', `HTTP ${res.status}`);
    } catch (e) {
      note('site', 'NOT PROVEN', 'the site: no answer', explain ? scrub(e) : 'no response');
    }
  }

  const failed = results.filter(r => r.verdict === 'FAIL').length;
  const unproven = results.filter(r => r.verdict === 'NOT PROVEN' || r.verdict === 'SKIPPED').length;
  const code = failed ? 1 : unproven ? 3 : 0;
  log('');
  log(`verify-rotation (${mode}): ${failed ? `FAIL - ${failed} check${failed === 1 ? '' : 's'} failed` : unproven ? `NOT PROVEN - ${unproven} check${unproven === 1 ? '' : 's'} could not be decided or were skipped` : 'PASS - every check passed'}`);
  return { results, code };
}

async function main(argv = process.argv.slice(2)) {
  const [mode, ...rest] = argv;
  let explain = false;
  let site = SITE;
  for (let i = 0; i < rest.length; i++) {
    if (rest[i] === '--explain') explain = true;
    else if (rest[i] === '--site' && rest[i + 1]) site = rest[++i];
    else { console.error(USAGE); return 2; }
  }
  if (mode !== 'before' && mode !== 'after') { console.error(USAGE); return 2; }
  const apiBase = process.env.VERIFY_ROTATION_API_BASE || API_BASE;
  const { code } = await verify({ mode, explain, site, apiBase });
  return code;
}

module.exports = { verify, classify, apiBaseOk, API_BASE, SITE, USAGE };
if (require.main === module) {
  main().then(code => { process.exitCode = code; })
    .catch(e => {
      const { scrub } = require(path.resolve(__dirname, '../netlify/functions/lib/db.js'));
      console.error(`verify-rotation stopped: ${scrub(e)}`);
      process.exitCode = 1;
    });
}
