'use strict';
/* NOSE - the one flow behind scripts/set-writer-password.js and
 * scripts/set-b2b-password.js: give an application role a fresh random
 * password through the admin connection, prove it works, print its address
 * once.
 *
 * A DRY RUN BY DEFAULT, as every other admin script here is (dry run unless
 * --apply, --yes). The old scripts rotated on a bare run, and a rotation takes
 * the live site's database login away at once: the site keeps the old value
 * until it is changed in Netlify. A bare run now checks the admin address and
 * says what --apply would do, without opening a connection.
 *
 * Only a SCRAM-SHA-256 verifier is sent to the server, never the password: if
 * statement logging is on, a plaintext ALTER ROLE ... PASSWORD lands in
 * Supabase's logs. Every message that can reach the screen from an error goes
 * through db.js's scrub(): no address, host, key or quoted value.
 *
 * Everything that touches the world is a parameter (Client, log, error,
 * sleep), so test/set-password-test.js runs the whole flow with a stand-in
 * and never connects.
 */

const crypto = require('crypto');
const path = require('path');

const LIB = path.resolve(__dirname, '../../netlify/functions/lib');
const need = require('./need-secret');

const VERIFIER_SHAPE = /^SCRAM-SHA-256\$4096:[A-Za-z0-9+/=]+\$[A-Za-z0-9+/=]+:[A-Za-z0-9+/=]+$/;
const SAFE_NAME = /^[A-Za-z0-9_.-]{1,64}$/;

/* RFC 5802 / RFC 7677, as Postgres stores it. */
function scramVerifier(password, { salt = crypto.randomBytes(16), iterations = 4096 } = {}) {
  const salted = crypto.pbkdf2Sync(password, salt, iterations, 32, 'sha256');
  const clientKey = crypto.createHmac('sha256', salted).update('Client Key').digest();
  const storedKey = crypto.createHash('sha256').update(clientKey).digest();
  const serverKey = crypto.createHmac('sha256', salted).update('Server Key').digest();
  return `SCRAM-SHA-256$${iterations}:${salt.toString('base64')}$${storedKey.toString('base64')}:${serverKey.toString('base64')}`;
}

/* Host and project ref come from the string copied from Connect - never typed
 * or composed by hand. A name that does not look like a role name is not
 * echoed: a mis-pasted address must not put its pieces on the screen. */
function parseAdminUrl(raw) {
  let u;
  try { u = new URL(raw); }
  catch { throw new Error('NOSE_DB_ADMIN_URL is not a valid URL - copy the Session pooler string from Connect again'); }
  const user = decodeURIComponent(u.username);
  const m = /^postgres\.([a-z0-9]+)$/.exec(user);
  if (!m) throw new Error(`NOSE_DB_ADMIN_URL user is "${SAFE_NAME.test(user) ? user : '(not shown)'}" - it should be postgres.<project-ref>, from the Session pooler tab`);
  if (!u.hostname.endsWith('.pooler.supabase.com')) throw new Error('NOSE_DB_ADMIN_URL host is not the pooler - use the Session pooler tab, not Direct');
  if (u.port !== '5432') throw new Error(`NOSE_DB_ADMIN_URL port is ${/^\d{1,5}$/.test(u.port) ? u.port : u.port ? '(not shown)' : 'missing'} - the Session pooler uses 5432`);
  return { ref: m[1], host: u.hostname };
}

/* Built with the URL API so the source never contains a user:password@ literal
 * (build.sh refuses any such pattern in the repository). */
function roleUrl({ ref, host }, role, password) {
  const u = new URL(`postgresql://${host}`);
  u.username = `${role}.${ref}`;
  u.password = password;
  u.port = '6543';
  u.pathname = '/postgres';
  return u.toString();
}

/* run - what the script does. Returns the exit code.
 *   role        'nose_writer' | 'nose_b2b'
 *   alterSql    verifier -> the one statement that sets it (each script spells
 *               its own, so a reader of either sees what is sent)
 *   urlName     the variable the result is saved as ('NOSE_DB_URL', ...)
 *   script      the file name, for the usage line
 *   saveLines   what to tell the person about keeping the result
 *   scramVerifier, parseAdminUrl   the helpers to use (set-b2b-password.js
 *               passes set-writer-password.js's, not copies)
 * Parameters for tests: env, argv, Client, log, error, sleep, password. */
async function run({
  role, alterSql, urlName, script, saveLines,
  scramVerifier: makeVerifier = scramVerifier, parseAdminUrl: parseAdmin = parseAdminUrl,
  env = process.env, argv = process.argv.slice(2),
  Client = null, log = console.log, error = console.error,
  sleep = ms => new Promise(r => setTimeout(r, ms)),
  password = null
}) {
  const { clientConfig } = require(path.join(LIB, 'store.js'));
  const { scrub } = require(path.join(LIB, 'db.js'));
  const usage = `usage: node scripts/${script} [--apply]`;
  const fail = msg => { error(`\nFAIL: ${msg}`); return 1; };

  const bad = argv.filter(a => a !== '--apply');
  if (bad.length) { error(`unknown: ${bad.join(' ')}\n${usage}`); return 2; }
  const apply = argv.includes('--apply');

  const missing = need.missingSentence(['NOSE_DB_ADMIN_URL'], env);
  if (missing) return fail(missing);
  const admin = env.NOSE_DB_ADMIN_URL;
  let target;
  try { target = parseAdmin(admin); }
  catch (e) { return fail(e.message); }

  if (!apply) {
    log(`${script} (dry run): the admin address is well formed, and nothing was changed - no connection was made.`);
    log(`  --apply would give ${role} a new random password and print its new ${urlName} once.`);
    log(`  The old password stops working AT ONCE. The live site (Netlify) holds the old ${urlName} until you change it there,`);
    log('  so do not run it unless you can finish the saving steps it prints straight afterwards.');
    log(`  to do it: node scripts/${script} --apply`);
    return 0;
  }

  const Pg = Client || require('pg').Client;
  const secret = password || crypto.randomBytes(32).toString('hex');
  const verifier = makeVerifier(secret);
  /* ALTER ROLE cannot take a bind parameter, so the literal is checked to
   * contain nothing but base64 and SCRAM punctuation before it is inlined. */
  if (!VERIFIER_SHAPE.test(verifier)) return fail('internal: verifier has an unexpected shape');

  const hint = e => {
    const m = String((e && e.message) || '');
    return (/tenant or user not found/i.test(m) ? '\n  "Tenant or user not found" means the host or username is wrong, not the password.' : '') +
           (/does not exist/i.test(m) ? '\n  Has the migration been pushed? npx supabase db push --db-url "$NOSE_DB_ADMIN_URL"' : '');
  };

  let a = null;
  try {
    a = new Pg(clientConfig(admin, { name: 'NOSE_DB_ADMIN_URL', timeoutMs: 5000 }));
    if (typeof a.on === 'function') a.on('error', () => {});
    await a.connect();
    await a.query(alterSql(verifier));
  } catch (e) {
    return fail(`could not set the password as admin: ${scrub(e)}${hint(e)}`);
  } finally {
    if (a) await Promise.resolve().then(() => a.end()).catch(() => {});
  }

  const url = roleUrl(target, role, secret);

  /* Prove it before anyone saves it: connect exactly the way production will,
   * through the transaction pooler with TLS verified. The pooler can take a
   * moment to see a new password, so allow a few attempts. */
  let who = null;
  let lastError = null;
  for (let attempt = 1; attempt <= 4 && !who; attempt++) {
    let w = null;
    try {
      w = new Pg(clientConfig(url, { name: urlName, timeoutMs: 5000 }));
      if (typeof w.on === 'function') w.on('error', () => {});
      await w.connect();
      who = (await w.query('select current_user as u')).rows[0].u;
    } catch (e) {
      lastError = e;
      await sleep(2000 * attempt);
    } finally {
      if (w) await Promise.resolve().then(() => w.end()).catch(() => {});
    }
  }
  if (who !== role) {
    return fail(`the new password was set but logging in as ${role} failed: ${lastError ? scrub(lastError) : `connected as another role`}` +
                `${lastError ? hint(lastError) : ''}\n  The new password was not shown and cannot be read back: run this again with --apply to set another.`);
  }

  log(`\n${role} password set, and a TLS-verified login through the transaction pooler succeeded.`);
  log(`\n${urlName} - shown once, copy it now:\n`);
  log(`  ${url}\n`);
  for (const line of saveLines) log(line);
  log('\nThen close this terminal with the trash-can icon at the top right of the');
  log('terminal panel, so the address does not stay on screen.');
  return 0;
}

module.exports = { run, scramVerifier, parseAdminUrl, roleUrl, VERIFIER_SHAPE };
