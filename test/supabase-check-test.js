#!/usr/bin/env node
'use strict';
/* scripts/supabase-check.js, offline: against a stand-in for a Supabase
 * project (test/lib/fake-supabase.js) on 127.0.0.1. No network beyond
 * loopback, no real key, address or account.
 *
 *   node test/supabase-check-test.js     -> "supabase-check clean"
 *
 * What it pins down:
 *   - a verdict is PASS only when the control reached the database service;
 *     a bare gateway 401 is INCONCLUSIVE, never a pass (negative controls)
 *   - a leaked table, an exposed schema, a listing, a visible bucket, open
 *     introspection, a token accepted without the key, a keyless answer and an
 *     accepted all-zero token are each FAIL
 *   - staging-only modes refuse a wrong word, a wrong host and a production
 *     host before a single request is sent
 *   - no key, address, password, code, token, hash or Location fragment ever
 *     reaches stdout or stderr: canary strings run through every mode in a
 *     child process with a clean environment
 * The script under test can be replaced with SBCHECK_TEST_SCRIPT (a path) to
 * run the same checks against a mutated copy.
 */
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { PassThrough } = require('stream');
const { createFake } = require('./lib/fake-supabase.js');

const SCRIPT = process.env.SBCHECK_TEST_SCRIPT ? path.resolve(process.env.SBCHECK_TEST_SCRIPT) : path.resolve(__dirname, '../scripts/supabase-check.js');
const sc = require(SCRIPT);

let finished = false;
process.on('exit', code => {
  if (!finished && code === 0) { process.stderr.write('supabase-check: stopped before the last check - NOT clean\n'); process.exitCode = 1; }
});
let failures = 0;
function check(label, ok, detail = '') {
  if (!ok) failures++;
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${label}${!ok && detail ? `\n        ${detail}` : ''}`);
}

const ACCOUNT = 'tester@example.test';
const PASSWORD = 'CANARY-PASSWORD-correct-horse';

/* run main() in this process with the fake's address and keys in an env object */
async function run(fake, argv, extraEnv = {}, answers = {}, pauseFn = null, opts = {}) {
  const out = [], err = [];
  const env = { SBCHECK_URL: fake.url, SBCHECK_KEY: fake.cfg.publishableKey, ...extraEnv };
  const io = {
    out: l => out.push(l), err: l => err.push(l),
    pause: pauseFn || (async ms => { fake.advance(ms); }),
    fetch: (...a) => fetch(...a),
    ask: async (spec, e) => {
      if (spec.env && typeof e[spec.env] === 'string' && e[spec.env].length) return e[spec.env];
      if (answers[spec.id] !== undefined) return typeof answers[spec.id] === 'function' ? answers[spec.id](spec) : answers[spec.id];
      const x = new Error('no answer'); x.code = 'NO_TERMINAL'; throw x;
    },
  };
  const before = fake.calls.length;
  const code = await sc.main(argv, env, io, opts);
  return { code, out, err, text: [...out, ...err].join('\n'), sent: fake.calls.length - before };
}
const lineOf = (r, needle) => r.out.find(l => l.includes(needle)) || '';

async function main() {
  const fake = createFake();
  await fake.start();

  /* ---------------------------------------------------------- arguments */
  const refusedArgs = [
    ['data-api', 'sb_publishable_abcdefghijklmnopqrstu'], ['data-api', 'eyJhbGciOiJIUzI1NiJ9.e30.x'], ['auth-headers', 'someone@example.test'],
    ['data-api', 'https://abcdefghij.supabase.co'], ['data-api', '--label', 'sb_secret_' + 'abcdefghijklmnop'], ['data-api', '--nope'], ['nope'], [], ['data-api', '--label', 'a b'],
    ['lifecycle', '--digits', '5'], ['lifecycle', '--source', 'carrier-pigeon'],
  ];
  for (const argv of refusedArgs) check(`arguments refused: ${argv.length ? argv.join(' ').replace(/sb_\w+|eyJ[\w.]+|\S+@\S+|https?:\/\/\S+/g, '<secret-shaped>') : '(none)'}`, Boolean(sc.parseArgs(argv).error));
  check('arguments accepted: data-api --label accounts --names --tables nose:documents', !sc.parseArgs(['data-api', '--label', 'accounts', '--names', '--tables', 'nose:documents']).error);

  /* ------------------------------------------------------- address, key */
  for (const good of ['https://abcdefghij.supabase.co', 'https://abcdefghij.supabase.co/', 'http://127.0.0.1:4010', 'http://localhost:4010']) check(`address accepted: ${good.replace('abcdefghij', 'xxxxxxxxxx')}`, Boolean(sc.cleanUrl(good)));
  for (const bad of ['https://evil.example', 'https://abcdefghij.supabase.co.evil.example', 'http://abcdefghij.supabase.co', 'https://u:p@abcdefghij.supabase.co', 'https://abcdefghij.supabase.co/rest/v1', 'https://abcdefghij.supabase.co?x=1', 'ftp://127.0.0.1', 'abcdefghij.supabase.co', 'http://example.com:80'])
    check(`address refused: ${bad.replace('abcdefghij', 'xxxxxxxxxx')}`, sc.cleanUrl(bad) === null);
  check('key: surrounding whitespace and a trailing carriage return are trimmed', sc.cleanKey('  sb_publishable_ABCDEFGHIJKLMNOPQR\r\n') === 'sb_publishable_ABCDEFGHIJKLMNOPQR');
  for (const bad of ['sb_publishable_ABCDEFGH\rIJKLMNOPQR', 'sb_publishable_ABCDEFGH IJKLMNOPQR', 'sb_publishable_"quoted"_ABCDEFGHI', 'short', 'sb_publishable_ABCDEFGHéIJKLMNOPQR'])
    check('key refused: embedded space, carriage return, quote, accent or too short', sc.cleanKey(bad) === null);
  check('key kind: sb_secret_ and a service_role JWT are secret keys; sb_publishable_ is not',
    sc.keyKind('sb_secret_' + 'abcdefgh') === 'secret'
    && sc.keyKind(['e30', Buffer.from('{"role":"service_role"}').toString('base64url'), 'c2ln'].join('.')) === 'secret'
    && sc.keyKind(['e30', Buffer.from('{"role":"anon"}').toString('base64url'), 'c2ln'].join('.')) === 'jwt'
    && sc.keyKind('sb_publishable_abcdefgh') === 'other');

  /* -------------------------------------------------------- hidden prompt */
  {
    const stdin = new PassThrough(); stdin.isTTY = true; stdin.setRawMode = () => {};
    const shown = []; const stderr = { write: s => shown.push(String(s)) };
    const p = sc.hiddenQuestion('Key (hidden): ', stdin, stderr);
    stdin.write('TYPED-SECRET-VALUE\n');
    const got = await p;
    check('hidden prompt: returns what was typed, and writes none of it to the terminal', got === 'TYPED-SECRET-VALUE' && !shown.join('').includes('TYPED-SECRET'), shown.join('|'));
  }

  /* ---------------------------------------------------- data-api: healthy */
  let r = await run(fake, ['data-api', '--label', 'nose']);
  check('data-api, a locked-down project: exit 0', r.code === 0, `${r.code}\n${r.text}`);
  check('data-api: the control reached the database service', /control: made-up table .*CONTROL-OK \(key reached/.test(r.text));
  check('data-api: nose and b2b profiles are PASS (not exposed)', /schema nose: made-up table.*PASS \(schema not exposed\)/.test(r.text) && /schema b2b: made-up table.*PASS \(schema not exposed\)/.test(r.text));
  check('data-api: public and graphql_public are EXPOSED (Supabase default), not FAIL', /schema public: made-up table.*EXPOSED \(Supabase default\)/.test(r.text) && !/schema (public|graphql_public).*FAIL/.test(r.text));
  check('data-api: all 13 NOSE tables PASS with limit=0', r.out.filter(l => /^GET (nose|b2b)\./.test(l) && l.includes('PASS (refused or not visible)')).length === 13);
  check('data-api: the exposed-schema list is counted (2), not named', r.text.includes('the exposed-schema list has 2 schemas, neither nose nor b2b') && !r.text.includes('graphql_public, ') && !/exposed: /.test(r.text));
  check('data-api: no listing with a publishable key (the documented 401) is a PASS', /GET \/rest\/v1\/ \(listing\) .*PASS \(no listing\)/.test(r.text));
  check('data-api: no key at all is refused six times', r.out.filter(l => !l.startsWith('|') && l.includes('(no key)') && l.includes('PASS (key required)')).length === 6);
  check('data-api: the record table is printed with the host prefix, never the address', r.text.includes('| check | HTTP | answer | verdict |') && !r.text.includes(fake.url) && !r.text.includes(String(new URL(fake.url).port + ' ')) );

  /* ------------------------------------------------ data-api: negative controls */
  fake.cfg.leaks = ['nose.documents'];
  fake.cfg.exposedSchemas = ['public', 'graphql_public', 'nose'];
  r = await run(fake, ['data-api', '--keyed-only']);
  check('NEGATIVE: a table the key can read is FAIL, and the run exits 1', r.code === 1 && /GET nose\.documents .*FAIL \(readable with the key\)/.test(r.text), r.text);
  fake.cfg.leaks = [];

  fake.cfg.exposedSchemas = ['public', 'graphql_public', 'nose'];
  fake.cfg.tables.nose = fake.cfg.tables.nose.slice();
  r = await run(fake, ['data-api', '--keyed-only']);
  check('NEGATIVE: schema nose in the exposed list is FAIL', r.code === 1 && /schema nose: made-up table .*FAIL \(schema is in the exposed list\)/.test(r.text), r.text);
  fake.cfg.exposedSchemas = ['public', 'graphql_public'];

  fake.cfg.listingForPublishable = true;
  r = await run(fake, ['data-api', '--keyed-only']);
  check('NEGATIVE: an OpenAPI listing for the key is FAIL, counts only, names withheld', r.code === 1 && /listing\) .*tables=1 functions=0.*FAIL/.test(r.text) && r.text.includes('listed names withheld') && !r.text.includes('/documents'), r.text);
  r = await run(fake, ['data-api', '--keyed-only', '--names']);
  check('--names prints the listed names', r.text.includes('listed: / /documents'));
  fake.cfg.listingForPublishable = false;

  fake.cfg.buckets = ['avatars'];
  r = await run(fake, ['data-api', '--keyed-only']);
  check('NEGATIVE: a visible bucket is FAIL, counted, never named', r.code === 1 && /bucket .*buckets=1.*FAIL/.test(r.text) && !r.text.includes('avatars'));
  fake.cfg.buckets = [];

  fake.cfg.graphqlPresent = true; fake.cfg.graphqlIntrospection = true;
  r = await run(fake, ['data-api', '--keyed-only']);
  check('NEGATIVE: open GraphQL introspection is FAIL (field count only)', r.code === 1 && /introspection .*fields=1.*FAIL/.test(r.text) && !r.text.includes('documentsCollection'));
  fake.cfg.graphqlIntrospection = false;
  r = await run(fake, ['data-api', '--keyed-only']);
  check('GraphQL present but introspection off: __typename is EXPOSED, introspection PASS', /__typename .*EXPOSED/.test(r.text) && /introspection .*PASS/.test(r.text) && r.code === 0, r.text);
  fake.cfg.graphqlPresent = false;

  fake.cfg.similarHint = true;
  r = await run(fake, ['data-api', '--keyed-only']);
  check('a hint on the made-up table is flagged without printing the table it names', r.text.includes('hint on the made-up table: present') && !r.text.includes('Perhaps you meant'));
  fake.cfg.similarHint = false;

  fake.cfg.bare401 = true;
  r = await run(fake, ['data-api', '--keyed-only']);
  check('NEGATIVE: a bare 401 everywhere is INCONCLUSIVE, exit 3, and not one PASS', r.code === 3 && /INCONCLUSIVE/.test(r.text) && !/PASS/.test(r.text), r.text);
  fake.cfg.bare401 = false;

  fake.cfg.restBare401 = true;
  r = await run(fake, ['data-api', '--keyed-only']);
  check('NEGATIVE: the key is good for sign-in but /rest/v1 gives only a gateway 401: INCONCLUSIVE, no PASS on the Data API lines',
    r.code === 3 && /control: made-up table .*INCONCLUSIVE/.test(r.text) && !r.out.filter(l => /^(schema |GET (nose|b2b)\.|POST rpc)/.test(l)).some(l => l.includes('PASS')), r.text);
  fake.cfg.restBare401 = false;

  fake.cfg.controlBlind = true;
  r = await run(fake, ['data-api', '--keyed-only']);
  check('NEGATIVE: the control gets no database answer but later requests do: those PASS lines are INCONCLUSIVE, never PASS', r.code === 3 && /control: made-up table .*INCONCLUSIVE/.test(r.text) && r.out.filter(l => /^(schema (nose|b2b)|GET (nose|b2b)\.|POST rpc)/.test(l)).length > 10 && !r.out.filter(l => /^(schema (nose|b2b)|GET (nose|b2b)\.|POST rpc)/.test(l)).some(l => l.includes('PASS')), r.text);
  fake.cfg.controlBlind = false;

  fake.cfg.dataApi = false;
  r = await run(fake, ['data-api', '--keyed-only']);
  check('the Data API switched off (404): control INCONCLUSIVE, no PASS on its lines', r.code === 3 && /control: made-up table .*INCONCLUSIVE/.test(r.text) && !r.out.filter(l => /^(schema |GET (nose|b2b)\.)/.test(l)).some(l => l.includes('PASS')), r.text);
  fake.cfg.dataApiOffStyle = '503-text';
  r = await run(fake, ['data-api', '--keyed-only']);
  check('the Data API switched off (503, not JSON): the same', r.code === 3 && /control: made-up table .*INCONCLUSIVE/.test(r.text));
  fake.cfg.dataApi = true; fake.cfg.dataApiOffStyle = '404-json';

  fake.cfg.keyless = true;
  r = await run(fake, ['data-api', '--no-key']);
  check('NEGATIVE: endpoints that answer with no key are FAIL', r.code === 1 && r.out.filter(l => !l.startsWith('|') && l.includes('(no key)') && l.includes('FAIL (answers with no key)')).length >= 3, r.text);
  fake.cfg.keyless = false;
  r = await run(fake, ['data-api', '--no-key'], { SBCHECK_KEY: '' });
  check('--no-key needs no key and sends only keyless requests', r.code === 0 && r.sent === 6, `${r.code} sent=${r.sent}`);

  r = await run(fake, ['data-api'], { SBCHECK_KEY: 'sb_secret_' + 'ABCDEFGHIJKLMNOPQRSTUV' });
  check('a secret key is refused before any request', r.code === 2 && r.sent === 0 && /secret key/.test(r.text));
  r = await run(fake, ['data-api'], { SBCHECK_KEY: fake.cfg.publishableKey.replace('KEY0', 'KE\rY0') });
  check('a key with a carriage return inside is refused before any request, and not echoed', r.code === 2 && r.sent === 0 && !r.text.includes('KE'), r.text);
  r = await run(fake, ['data-api'], { SBCHECK_KEY: fake.cfg.publishableKey + '\r\n' });
  check('a key pasted with a trailing carriage return works (trimmed)', r.code === 0 && /control: \/auth\/v1\/settings with the key .*CONTROL-OK/.test(r.text));
  r = await run(fake, ['data-api'], { SBCHECK_URL: 'https://evil.example' });
  check('an address that is not a Supabase project is refused, nothing sent', r.code === 2 && r.sent === 0);
  r = await run(fake, ['data-api'], { SBCHECK_KEY: undefined }, {});
  check('a hidden prompt without a terminal is refused, with the way round it', r.code === 2 && r.sent === 0 && /read -rs SBCHECK_KEY/.test(r.text), r.text);
  r = await run(fake, ['data-api'], { SBCHECK_KEY: 'sb_publishable_WRONGKEYWRONGKEYWRONG' });
  check('a key this project does not accept stops the run: INCONCLUSIVE, exit 3', r.code === 3 && /INCONCLUSIVE \(the key is not accepted/.test(r.text) && !r.text.includes('WRONGKEY'), r.text);

  /* ------------------------------------------------------- auth-headers */
  fake.addUser(ACCOUNT, PASSWORD, true);
  const creds = { SBCHECK_EMAIL: ACCOUNT, SBCHECK_PASSWORD: PASSWORD };
  r = await run(fake, ['auth-headers'], creds);
  check('auth-headers: control 200, every other header combination refused: RELEASE GATE 2: PASS', r.code === 0 && r.text.includes('RELEASE GATE 2: PASS') && /refused 5 of 5/.test(r.text), r.text);
  check('auth-headers: the token is not accepted as the Data API key', /Data API: token as apikey and Bearer .*PASS/.test(r.text));
  fake.cfg.acceptTokenAsBearerNoKey = true;
  r = await run(fake, ['auth-headers'], creds);
  check('NEGATIVE: a token accepted as Bearer with no key is FAIL, gate 2 FAIL', r.code === 1 && /token as Bearer, no apikey .*FAIL/.test(r.text) && r.text.includes('RELEASE GATE 2: FAIL'), r.text);
  fake.cfg.acceptTokenAsBearerNoKey = false;
  fake.cfg.acceptTokenAsKey = true;
  r = await run(fake, ['auth-headers'], creds);
  check('NEGATIVE: a token accepted as the apikey is FAIL', r.code === 1 && /token as apikey and Bearer .*FAIL/.test(r.text) && /Data API: token as apikey and Bearer .*FAIL/.test(r.text), r.text);
  fake.cfg.acceptTokenAsKey = false;
  r = await run(fake, ['auth-headers'], { SBCHECK_EMAIL: ACCOUNT, SBCHECK_PASSWORD: 'not-the-password-0' });
  check('auth-headers: a failed sign-in is INCONCLUSIVE and nothing else runs', r.code === 3 && r.sent === 1 && /could not sign in/.test(r.text), `${r.code} ${r.sent}`);
  r = await run(fake, ['auth-headers'], { SBCHECK_EMAIL: 'not an address', SBCHECK_PASSWORD: PASSWORD });
  check('auth-headers: a malformed address is refused before any request', r.code === 2 && r.sent === 0);

  /* ------------------------------------------------------- verify-keyless */
  r = await run(fake, ['verify-keyless']);
  check('verify-keyless: POST with an all-zero hash answers otp_expired for every type with no key', r.out.filter(l => l.startsWith('POST verify') && l.includes('otp_expired')).length === 6, r.text);
  check('verify-keyless: GET answers 303 with a Location whose fragment is an error; the value is never printed',
    r.out.filter(l => l.startsWith('GET verify') && l.includes('303') && l.includes('location=present fragment=error/otp_expired')).length === 6 && !r.text.includes('site.example') && !r.text.includes('error_description'), r.text);
  check('verify-keyless: settings are printed from the fields GoTrue really returns', /disable_signup=false {2}mailer_autoconfirm=false {2}phone_autoconfirm=false/.test(r.text) && r.text.includes('providers enabled (1): email'), r.text);
  check('verify-keyless: a numeric field about OTP is printed; strings and other keys are not', r.text.includes('mailer_otp_length=8') && !r.text.includes('CANARYSETTING') && !r.text.includes('smtp_pass_hint'));
  check('verify-keyless: names the OTP field the endpoint did return, and still lists what it did not', r.text.includes('fields about OTP, MFA or passwords that this endpoint DID return: mailer_otp_length=8') && r.text.includes('OTP expiry, MFA, password length: not returned'));
  check('verify-keyless: health prints the service and its version', r.text.includes('service=GoTrue version=v2.199.0'));
  fake.cfg.acceptZeroHash = true;
  fake.addUser('first@example.test', 'x'.repeat(12), true);
  r = await run(fake, ['verify-keyless']);
  check('NEGATIVE: an accepted all-zero token is FAIL', r.code === 1 && /verify type=signup .*FAIL \(an all-zero token was accepted\)/.test(r.text) && r.out.some(l => l.startsWith('GET verify') && l.includes('FAIL')), r.text);
  fake.cfg.acceptZeroHash = false;
  fake.cfg.extraSettings = {};
  r = await run(fake, ['verify-keyless']);
  check('verify-keyless: with no OTP field returned it says so and tells the owner to read the dashboard', r.text.includes('OTP length, OTP expiry, MFA, password length: not returned by this endpoint (read them in the dashboard)'), r.text);
  fake.cfg.extraSettings = { mailer_otp_length: 8, smtp_pass_hint: 'CANARYSETTING', secret_note: 'CANARYSETTING' };
  fake.cfg.keylessVerify = false;
  r = await run(fake, ['verify-keyless']);
  check('verify-keyless: if the gateway wants a key for /verify that is reported, not guessed', r.text.includes('key required') && r.text.includes('OBSERVED (the gateway wants a key)'));
  fake.cfg.keylessVerify = true;

  /* ------------------------------------------------- staging-only guard */
  fake.cfg.otpLength = 6;
  const SERVICE = fake.cfg.secretKey;
  const stg = { SBCHECK_EMAIL: 'owner@example.test', SBCHECK_SERVICE_KEY: SERVICE, SBCHECK_CONFIRM_WORD: 'staging', SBCHECK_CONFIRM_HOST: '127.0.0.1' };
  const mailAnswers = { code: () => fake.mailbox[fake.mailbox.length - 1].code, hash: () => fake.mailbox[fake.mailbox.length - 1].hash };
  for (const [what, env, opts] of [
    ['a wrong word', { ...stg, SBCHECK_CONFIRM_WORD: 'stagin' }, {}],
    ['a wrong host', { ...stg, SBCHECK_CONFIRM_HOST: 'localhost' }, {}],
    ['no word at all', { ...stg, SBCHECK_CONFIRM_WORD: undefined }, {}],
    ['a production host (its reference hashed in the deny list)', stg, { denyRefSha256: [crypto.createHash('sha256').update('127').digest('hex')] }],
  ]) {
    for (const mode of ['lifecycle', 'disable-check']) {
      r = await run(fake, [mode], env, {}, null, opts);
      check(`staging guard: ${mode} refuses ${what} and sends nothing`, r.code === 2 && r.sent === 0 && /REFUSED/.test(r.text), `${r.code} sent=${r.sent} ${r.text}`);
    }
  }
  check('staging guard: the host\'s first six characters are printed for the eye', (await run(fake, ['lifecycle', '--only', 'verify-direct'], { ...stg, SBCHECK_CONFIRM_WORD: 'x' })).text.includes('staging host starts: 127.0.'));
  check('staging guard: the deny list holds two SHA-256 hashes and no reference', sc.PRODUCTION_REF_SHA256.length === 2 && sc.PRODUCTION_REF_SHA256.every(h => /^[0-9a-f]{64}$/.test(h)));
  r = await run(fake, ['lifecycle', '--only', 'verify-direct'], { ...stg, SBCHECK_SERVICE_KEY: fake.cfg.publishableKey });
  check('lifecycle: a key that is not a secret key is refused before any request', r.code === 2 && r.sent === 0 || /not a secret key/.test(r.text), r.text);

  /* ------------------------------------------------------------ lifecycle */
  const lifeEnv = { ...stg };
  r = await run(fake, ['lifecycle', '--digits', '6', '--only', 'verify-direct,signup-code,signup-hash,recovery-code,recovery-hash,supersede'], lifeEnv, mailAnswers);
  check('lifecycle (emailed codes, 6 digits): every step PASS, exit 0', r.code === 0 && !/FAIL/.test(r.text) && !/INCONCLUSIVE/.test(r.text), r.text);
  check('lifecycle: the expectation is printed next to the actual', /wrong code of the right length +HTTP 403 +expect REFUSED, got REFUSED otp_expired +=> PASS/.test(r.text));
  check('lifecycle: the emailed code has the stated number of digits and the hash is SHA-224(address + code)', /emailed code has 6 digits \(as stated\).*PASS/.test(r.text) && /link hash = SHA-224\(address \+ code\) .*MATCH +=> PASS/.test(r.text));
  check('lifecycle: the password change without an apikey is refused, the control with the key goes through', /PUT \/user with the recovery session as Bearer and NO apikey +HTTP 401 +expect REFUSED, got REFUSED +=> PASS/.test(r.text) && /PUT \/user with the publishable key and the session \(control\) +HTTP 200 +expect ACCEPTED, got ACCEPTED +=> PASS/.test(r.text));
  check('lifecycle: reuse of a code and of a hash is refused; an older code is refused after a newer one', r.out.filter(l => !l.startsWith('|') && /(again \(reuse\)|after the hash was used|FIRST code after a second)/.test(l) && l.includes('=> PASS')).length >= 6, r.text);
  check('lifecycle: emails are counted (6) and the test users are deleted', r.text.includes('emails this run: 6') && r.text.includes('emails sent this run: 6') && /test users created: (\d+), deleted: \1/.test(r.text) && !r.text.includes('deleted: 0'), r.text);
  check('lifecycle: no test user is left behind on the project', [...fake.users.keys()].every(e => !e.includes('nosestg')), [...fake.users.keys()].join(','));

  fake.cfg.otpExp = 60;
  r = await run(fake, ['lifecycle', '--digits', '6', '--only', 'expired', '--expiry-seconds', '60'], lifeEnv, mailAnswers);
  check('lifecycle expired (emailed code): the code and the hash are refused after the stated expiry', r.code === 0 && /the code, 65 seconds after it was sent .*PASS/.test(r.text) && /its link hash, 65 seconds after it was sent .*PASS/.test(r.text) && /link hash = SHA-224.*MATCH/.test(r.text), r.text);
  fake.cfg.otpExp = 3600;
  fake.cfg.otpLength = 10;
  r = await run(fake, ['lifecycle', '--source', 'admin', '--digits', '10', '--only', 'verify-direct,signup-code,signup-hash,recovery-code,recovery-hash,supersede'], lifeEnv, {});
  check('lifecycle (codes minted with the secret key, 10 digits): every step PASS, no email counted, and it says what it does not test', r.code === 0 && !/FAIL/.test(r.text) && r.text.includes('emails this run: 0') && /does NOT test what the project actually emails/.test(r.text), r.text);
  r = await run(fake, ['lifecycle', '--source', 'admin', '--digits', '6', '--only', 'signup-code'], lifeEnv, {});
  check('NEGATIVE: the owner states 6 digits, the project sends 10: FAIL', r.code === 1 && /emailed code has 6 digits \(as stated\).*FAIL \(the code has 10 digits, not 6\)/.test(r.text), r.text);
  fake.cfg.otpLength = 8;
  r = await run(fake, ['lifecycle', '--digits', '8', '--only', 'signup-code,recovery-hash'], lifeEnv, mailAnswers);
  check('lifecycle (emailed codes, 8 digits): PASS', r.code === 0 && /emailed code has 8 digits/.test(r.text) && !/FAIL/.test(r.text), r.text);
  fake.cfg.otpLength = 6;

  fake.cfg.acceptTokenAsBearerNoKey = true;
  r = await run(fake, ['lifecycle', '--source', 'admin', '--only', 'recovery-code'], lifeEnv, {});
  check('NEGATIVE: a password set with the session and no apikey is FAIL', r.code === 1 && /NO apikey +HTTP 200.*FAIL \(it was accepted: a password was set without the project key\)/.test(r.text), r.text);
  fake.cfg.acceptTokenAsBearerNoKey = false;
  fake.cfg.acceptTokenAsKey = true;
  r = await run(fake, ['lifecycle', '--source', 'admin', '--only', 'recovery-code'], lifeEnv, {});
  check('NEGATIVE: a password set with the session as the apikey is FAIL', r.code === 1 && /as the apikey and as Bearer.*FAIL/.test(r.text), r.text);
  fake.cfg.acceptTokenAsKey = false;
  fake.cfg.reusable = true;
  r = await run(fake, ['lifecycle', '--source', 'admin', '--only', 'signup-code,recovery-hash'], lifeEnv, {});
  check('NEGATIVE: a code or hash that works twice is FAIL', r.code === 1 && r.out.filter(l => !l.startsWith('|') && /reuse|after the hash was used/.test(l) && l.includes('FAIL')).length >= 2, r.text);
  fake.cfg.reusable = false;
  fake.cfg.oneTokenOnly = false;
  r = await run(fake, ['lifecycle', '--source', 'admin', '--only', 'supersede'], lifeEnv, {});
  check('NEGATIVE: an older code that still works after a newer one is FAIL', r.code === 1 && /FIRST code after a second was issued.*FAIL/.test(r.text), r.text);
  fake.cfg.oneTokenOnly = true;
  fake.cfg.otpExp = 3600;
  r = await run(fake, ['lifecycle', '--source', 'admin', '--only', 'expired', '--expiry-seconds', '60'], lifeEnv, {});
  check('NEGATIVE: the owner states 60 seconds but the project allows an hour: the late code works, FAIL', r.code === 1 && /65 seconds after it was sent .*FAIL/.test(r.text) && /control: a fresh code, used at once.*PASS/.test(r.text), r.text);
  fake.cfg.otpExp = 60;
  r = await run(fake, ['lifecycle', '--source', 'admin', '--only', 'expired'], lifeEnv, {});
  check('lifecycle expired: without --expiry-seconds it says so and tests nothing', r.code === 3 && /INCONCLUSIVE \(pass --expiry-seconds/.test(r.text));
  fake.cfg.otpExp = 3600;
  r = await run(fake, ['lifecycle', '--only', 'supersede'], lifeEnv, mailAnswers, async () => {});
  check('NEGATIVE: a rate-limited request (429) is INCONCLUSIVE, never a PASS, and the step stops', r.code === 3 && /recovery request .*HTTP 429.*INCONCLUSIVE \(rate limited/.test(r.text) && !/the SECOND code/.test(r.text), r.text);
  r = await run(fake, ['lifecycle', '--only', 'nonsense'], lifeEnv, {});
  check('lifecycle: an unknown step is refused', r.code === 2 && /no such step/.test(r.text));

  /* ---------------------------------------------------------- disable-check */
  fake.addUser('dc@example.test', 'a-long-password-for-dc', true);
  const dcEnv = { ...stg, SBCHECK_EMAIL: 'dc@example.test', SBCHECK_PASSWORD: 'a-long-password-for-dc' };
  r = await run(fake, ['disable-check'], dcEnv, {});
  check('NEGATIVE: with the Data API still on, disable-check says it still answers (FAIL)', r.code === 1 && r.out.filter(l => !l.startsWith('|') && l.includes('FAIL (the Data API still answers)')).length >= 2, r.text);
  fake.cfg.dataApi = false;
  fake.advance(61000);
  r = await run(fake, ['disable-check'], dcEnv, {});
  check('disable-check, Data API off (404 JSON): refused, sign-in, /verify and recovery work: exit 0', r.code === 0 && /sign in with the test account .*PASS/.test(r.text) && /POST \/recover for the test account.*PASS/.test(r.text) && /POST \/verify, all-zero hash, no key .*PASS/.test(r.text) && !/FAIL/.test(r.text), r.text);
  fake.cfg.dataApiOffStyle = '503-text';
  fake.advance(61000);
  r = await run(fake, ['disable-check'], dcEnv, {});
  check('disable-check, Data API off (503, not JSON): the same', r.code === 0, r.text);
  fake.cfg.authNeedsDataApi = true;
  fake.advance(61000);
  r = await run(fake, ['disable-check'], dcEnv, {});
  check('NEGATIVE: if switching the Data API off breaks sign-in, that is FAIL', r.code === 1 && /sign in with the test account .*FAIL \(sign-in does not work\)/.test(r.text), r.text);
  fake.cfg.authNeedsDataApi = false; fake.cfg.dataApiOffStyle = '404-json';
  fake.cfg.dataApi = false;
  fake.advance(61000);
  r = await run(fake, ['disable-check'], { ...dcEnv, SBCHECK_PASSWORD: 'not-the-password-0' }, {});
  check('disable-check: wrong test credentials are INCONCLUSIVE, not a sign-in failure', r.code === 3 && /sign in with the test account .*INCONCLUSIVE/.test(r.text), r.text);
  fake.cfg.dataApi = true;

  await fake.stop();

  /* ---------------------------------------------- no secret in any output */
  const fake2 = createFake({ extraSettings: { mailer_otp_length: 8, smtp_pass_hint: 'CANARYSETTING' } });
  await fake2.start();
  fake2.addUser(ACCOUNT, PASSWORD, true);
  const cleanEnv = extra => {
    const e = {};
    for (const k of ['PATH', 'Path', 'SystemRoot', 'SYSTEMROOT', 'TEMP', 'TMP', 'HOME', 'USERPROFILE']) if (process.env[k]) e[k] = process.env[k];
    return { ...e, ...extra };
  };
  const child = (argv, env, stdin = '') => new Promise(resolve => {
    const p = spawn(process.execPath, [SCRIPT, ...argv], { env: cleanEnv(env), stdio: ['pipe', 'pipe', 'pipe'] });
    let so = '', se = '';
    p.stdout.on('data', d => { so += d; }); p.stderr.on('data', d => { se += d; });
    p.on('close', code => resolve({ code, so, se, all: so + se }));
    p.stdin.end(stdin);
  });
  const SECRETS = () => [fake2.cfg.publishableKey, fake2.cfg.secretKey, PASSWORD, ACCOUNT, 'CANARY', fake2.url, '127.0.0.1:', 'error_description', 'access_token', 'site.example'];
  const envBase = { SBCHECK_URL: fake2.url, SBCHECK_KEY: fake2.cfg.publishableKey, SBCHECK_EMAIL: ACCOUNT, SBCHECK_PASSWORD: PASSWORD };
  for (const argv of [['data-api', '--label', 'canary'], ['data-api', '--no-key', '--names'], ['auth-headers'], ['verify-keyless']]) {
    const c = await child(argv, envBase);
    const hits = SECRETS().filter(s => c.all.includes(s));
    check(`canary: ${argv[0]}${argv[1] ? ' ' + argv.slice(1).join(' ') : ''} prints none of the key, address, password, token, hash or fragment`, hits.length === 0 && c.all.length > 200, `leaked: ${hits.map(h => h.slice(0, 6)).join(',')} (exit ${c.code})\n${c.all.slice(0, 600)}`);
  }
  {
    const c = await child(['data-api', '--label', 'canary'], { ...envBase, SBCHECK_KEY: fake2.cfg.publishableKey + 'x\r"' });
    check('canary: a key with a stray quote and carriage return is refused and not echoed', c.code === 2 && !c.all.includes(fake2.cfg.publishableKey) && !c.all.includes('CANARY'), c.all);
  }
  {
    const c = await child(['verify-keyless'], { ...envBase, SBCHECK_URL: 'http://127.0.0.1:1' });
    check('canary: a connection that fails prints the kind of failure only', /INCONCLUSIVE/.test(c.all) && !c.all.includes('127.0.0.1:1') && !c.all.includes(fake2.cfg.publishableKey), c.all.slice(0, 400));
  }
  {
    const c = await child(['data-api'], { SBCHECK_URL: fake2.url });
    check('canary: no key and no terminal: refused with the way round, nothing printed from the project', c.code === 2 && /read -rs SBCHECK_KEY/.test(c.all) && !c.all.includes('127.0.0.1:'), c.all);
  }
  {
    const c = await child(['data-api', 'sb_publishable_CANARYKEY0000000000001'], envBase);
    check('canary: a key typed as an argument is refused without being printed', c.code === 2 && !c.all.includes('CANARYKEY'), c.all);
  }
  {
    const stgChild = { ...envBase, SBCHECK_EMAIL: 'owner@example.test', SBCHECK_SERVICE_KEY: fake2.cfg.secretKey, SBCHECK_CONFIRM_WORD: 'staging', SBCHECK_CONFIRM_HOST: '127.0.0.1' };
    const c = await child(['lifecycle', '--source', 'admin', '--only', 'verify-direct,signup-code,signup-hash,recovery-code,recovery-hash,supersede'], stgChild);
    const minted = fake2.minted.flatMap(m => [m.code, m.hash]);
    const hits = [...SECRETS(), fake2.cfg.secretKey, 'owner@', 'nosestg', 'example.test', ...minted].filter(x => c.all.includes(x));
    check('canary: lifecycle prints none of the keys, addresses, codes, hashes, tokens or passwords', c.code === 0 && minted.length >= 8 && hits.length === 0 && c.all.length > 500, `leaked: ${hits.map(h => h.slice(0, 6)).join(',')} (exit ${c.code}, minted ${minted.length})\n${c.all.slice(0, 500)}`);
    fake2.cfg.dataApi = false;
    fake2.advance(61000);
    const d = await child(['disable-check'], { ...envBase, SBCHECK_CONFIRM_WORD: 'staging', SBCHECK_CONFIRM_HOST: '127.0.0.1' });
    const dh = [...SECRETS(), fake2.cfg.secretKey, 'tester', 'example.test'].filter(x => d.all.includes(x));
    check('canary: disable-check prints none of the key, address, password or token', d.code === 0 && dh.length === 0 && d.all.length > 300, `leaked: ${dh.map(h => h.slice(0, 6)).join(',')} (exit ${d.code})\n${d.all.slice(0, 500)}`);
    const g = await child(['lifecycle', '--source', 'admin'], { ...stgChild, SBCHECK_CONFIRM_HOST: 'not-this-host' });
    check('canary: a lifecycle run with the wrong host typed stops before sending anything', g.code === 2 && /REFUSED/.test(g.all) && !g.all.includes('CANARY'), g.all);
  }
  await fake2.stop();

  finished = true;
  if (failures) { console.log(`\nsupabase-check: ${failures} check(s) FAILED`); process.exit(1); }
  console.log('supabase-check clean');
}

main().catch(e => { console.error('supabase-check test crashed:', e && e.stack || e); process.exit(1); });
