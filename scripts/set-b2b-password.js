#!/usr/bin/env node
'use strict';
/* Give nose_b2b - the dispensary role (PARSER-HANDOFF s14) - a fresh random
 * password, prove it works, and print its NOSE_B2B_DB_URL once.
 *
 *   node scripts/set-b2b-password.js            a dry run: checks the admin address, changes nothing
 *   node scripts/set-b2b-password.js --apply    does it
 *
 * As scripts/set-writer-password.js does for nose_writer, and with its two
 * helpers, not copies: needs NOSE_DB_ADMIN_URL (the Session pooler string,
 * user postgres.<project-ref>, port 5432) in the environment of this one
 * session, and the root certificate embedded; sends the server only a
 * SCRAM-SHA-256 verifier, never the password, so no statement log can hold it;
 * the password is 64 hex characters, which a URL carries without
 * percent-encoding.
 *
 * NOSE_B2B_DB_URL is nose_b2b.<project-ref> through the TRANSACTION pooler
 * (port 6543) - the form Supabase gives a custom role on the shared pooler
 * ("[ROLE].[PROJECT-REF]", docs: Connect to your database) - with no sslmode,
 * exactly like NOSE_DB_URL: TLS is verified in code, against the embedded
 * certificate, and store.js refuses a URL carrying sslmode.
 *
 * It lives in Netlify's Production context (the dispensary endpoints read it
 * there). With --apply the old password stops working at once, so the live
 * dispensary endpoints fail until Netlify has the new value and a new deploy
 * has gone out: update it straight after. A bare run changes nothing (since
 * 2026-12-14; it used to rotate - V-24).
 */

const crypto = require('crypto');
const path = require('path');
const { clientConfig } = require(path.resolve(__dirname, '../netlify/functions/lib/store.js'));
const { scramVerifier, parseAdminUrl } = require(path.resolve(__dirname, 'set-writer-password.js'));
const setPassword = require('./lib/set-password');

const ROLE = 'nose_b2b';

/* Built with the URL API so the source never contains a user:password@ literal
 * (check-published.js refuses any such pattern in the repository). */
function b2bUrl({ ref, host }, password) {
  const u = new URL(`postgresql://${host}`);
  u.username = `${ROLE}.${ref}`;
  u.password = password;
  u.port = '6543';
  u.pathname = '/postgres';
  return u.toString();
}

const SAVE = [
  'Save it here:',
  '  1. Netlify -> project -> Project configuration -> Environment variables -> NOSE_B2B_DB_URL',
  '     (tick "Contains secret values", Production value), then trigger a new deploy.',
  '  2. Your password manager.',
  'Do NOT add it as a Codespaces secret unless you have decided to keep a standing copy there: it can read',
  'and change every dispensary\'s data, and anything that runs in a Codespace of this repository can read it.'
];

/* The statement is spelled here, so a reader of this file sees what is sent. */
const run = (opts = {}) => setPassword.run({
  role: ROLE, alterSql: verifier => `alter role ${ROLE} password '${verifier}'`,
  urlName: 'NOSE_B2B_DB_URL', script: 'set-b2b-password.js', saveLines: SAVE,
  scramVerifier, parseAdminUrl, ...opts
});

module.exports = { b2bUrl, run, ROLE };
if (require.main === module) {
  run().then(code => { process.exitCode = code; })
    .catch(e => {
      const { scrub } = require(path.resolve(__dirname, '../netlify/functions/lib/db.js'));
      console.error(`\nFAIL: ${scrub(e)}`);
      process.exitCode = 1;
    });
}
