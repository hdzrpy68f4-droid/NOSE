#!/usr/bin/env node
'use strict';
/* Give nose_writer a fresh random password, prove it works, and print its
 * NOSE_DB_URL once.
 *
 *   node scripts/set-writer-password.js            a dry run: checks the admin address, changes nothing
 *   node scripts/set-writer-password.js --apply    does it
 *
 * Needs NOSE_DB_ADMIN_URL - the Session pooler string from the dashboard's
 * Connect button (user postgres.<project-ref>, port 5432), in the environment
 * of this one session (a bare run says how to type it without saving it).
 * Needs the root certificate embedded first (scripts/embed-supabase-ca.js).
 *
 * Only a SCRAM-SHA-256 verifier is sent to the server, never the password: if
 * statement logging is on, a plaintext ALTER ROLE ... PASSWORD lands in
 * Supabase's logs. The password is 64 hex characters, which needs no
 * percent-encoding in a URL and no SASLprep normalisation.
 *
 * With --apply the old password stops working immediately, and the live site
 * holds it in Netlify until it is changed there: update that straight after.
 * Until 2026-12-14 a bare run did this (V-24); now it takes --apply, as every
 * other admin script here takes --apply or --yes. The flow itself is in
 * scripts/lib/set-password.js, shared with set-b2b-password.js.
 */

const path = require('path');
const setPassword = require('./lib/set-password');
const { scramVerifier, parseAdminUrl, roleUrl } = setPassword;

const ROLE = 'nose_writer';

/* The address the proof connection and the printed result use. */
const writerUrl = (target, password) => roleUrl(target, ROLE, password);

const SAVE = [
  'Save it here:',
  '  1. Netlify -> project -> Project configuration -> Environment variables -> NOSE_DB_URL',
  '     (tick "Contains secret values", and give it a Production value), then trigger a new deploy.',
  '  2. Your password manager.',
  'Do NOT add it as a Codespaces secret unless you have decided to keep a standing copy there: anything',
  'that runs in a Codespace of this repository can read one.'
];

const run = (opts = {}) => setPassword.run({
  role: ROLE, alterSql: verifier => `alter role nose_writer password '${verifier}'`,
  urlName: 'NOSE_DB_URL', script: 'set-writer-password.js', saveLines: SAVE, ...opts
});

module.exports = { scramVerifier, parseAdminUrl, writerUrl, run, ROLE };
if (require.main === module) {
  run().then(code => { process.exitCode = code; })
    .catch(e => {
      const { scrub } = require(path.resolve(__dirname, '../netlify/functions/lib/db.js'));
      console.error(`\nFAIL: ${scrub(e)}`);
      process.exitCode = 1;
    });
}
