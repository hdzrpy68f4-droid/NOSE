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
async function run(fake, argv, extraEnv = {}, answers = {}, pauseMs = null) {
  const out = [], err = [];
  const env = { SBCHECK_URL: fake.url, SBCHECK_KEY: fake.cfg.publishableKey, ...extraEnv };
  const io = {
    out: l => out.push(l), err: l => err.push(l),
    pause: async ms => { fake.advance(ms); },
    fetch: (...a) => fetch(...a),
    ask: async (spec, e) => {
      if (spec.env && typeof e[spec.env] === 'string' && e[spec.env].length) return e[spec.env];
      if (answers[spec.id] !== undefined) return typeof answers[spec.id] === 'function' ? answers[spec.id](spec) : answers[spec.id];
      const x = new Error('no answer'); x.code = 'NO_TERMINAL'; throw x;
    },
  };
  const before = fake.calls.length;
  const code = await sc.main(argv, env, io);
  return { code, out, err, text: [...out, ...err].join('\n'), sent: fake.calls.length - before };
}
const lineOf = (r, needle) => r.out.find(l => l.includes(needle)) || '';

async function main() {
  const fake = createFake();
  await fake.start();

  /* ---------------------------------------------------------- arguments */
  const refusedArgs = [
    ['data-api', 'sb_publishable_abcdefghijklmnopqrstu'], ['data-api', 'eyJhbGciOiJIUzI1NiJ9.e30.x'], ['auth-headers', 'someone@example.test'],
    ['data-api', 'https://abcdefghij.supabase.co'], ['data-api', '--label', 'sb_secret_abcdefghijklmnop'], ['data-api', '--nope'], ['nope'], [], ['data-api', '--label', 'a b'],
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
    sc.keyKind('sb_secret_abcdefgh') === 'secret'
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

  r = await run(fake, ['data-api'], { SBCHECK_KEY: 'sb_secret_ABCDEFGHIJKLMNOPQRSTUV' });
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
  await fake2.stop();

  finished = true;
  if (failures) { console.log(`\nsupabase-check: ${failures} check(s) FAILED`); process.exit(1); }
  console.log('supabase-check clean');
}

main().catch(e => { console.error('supabase-check test crashed:', e && e.stack || e); process.exit(1); });
