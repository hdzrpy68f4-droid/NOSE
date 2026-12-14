#!/usr/bin/env node
'use strict';
/* scripts/staging-auth-harness.js, offline: the site's real account functions
 * (netlify/functions/auth-*.js) run against a stand-in for the sign-in service
 * (test/lib/fake-supabase.js) on 127.0.0.1, with Blobs stood in for in memory.
 *
 *   node test/staging-harness-test.js     -> "staging-harness clean"
 *
 * What it pins down:
 *   - every scenario runs and says PASS on this tree where the tree behaves as
 *     the scenario expects, with the expectation printed beside the actual
 *   - negative controls: a copy of the tree with the per-address count taken
 *     out, with the code pattern loosened, or with an account-revealing reply
 *     makes the matching scenario FAIL (run in a child process: the module hook
 *     loads one tree per process)
 *   - a tree whose code pattern is six digits only, on a project that emails
 *     eight, is reported as its own row, and the rows that need a real code
 *     say NOT-TESTED
 *   - requests leave for the staging host and nowhere else; the process
 *     environment is put back; nothing secret reaches the output
 * Needs no network beyond loopback and no secret.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { createFake } = require('./lib/fake-supabase.js');

const ROOT = path.resolve(__dirname, '..');
const SCRIPT = process.env.HARNESS_TEST_SCRIPT ? path.resolve(process.env.HARNESS_TEST_SCRIPT) : path.resolve(__dirname, '../scripts/staging-auth-harness.js');
const h = require(SCRIPT);

let finished = false;
process.on('exit', code => {
  if (!finished && code === 0) { process.stderr.write('staging-harness: stopped before the last check - NOT clean\n'); process.exitCode = 1; }
});
let failures = 0;
function check(label, ok, detail = '') {
  if (!ok) failures++;
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${label}${!ok && detail ? `\n        ${String(detail).slice(0, 1500)}` : ''}`);
}

async function run(fake, argv, extraEnv = {}, answers = {}, pauseFn = null) {
  const out = [], err = [];
  const env = {
    SBCHECK_URL: fake.url, SBCHECK_KEY: fake.cfg.publishableKey, SBCHECK_SERVICE_KEY: fake.cfg.secretKey, SBCHECK_EMAIL: 'owner@example.test',
    SBCHECK_CONFIRM_WORD: 'staging', SBCHECK_CONFIRM_HOST: '127.0.0.1', ...extraEnv,
  };
  const io = {
    out: l => out.push(l), err: l => err.push(l),
    pause: pauseFn || (async ms => { fake.advance(ms); }),
    fetch: (...a) => fetch(...a),
    ask: async (spec, e) => {
      if (spec.env && typeof e[spec.env] === 'string' && e[spec.env].length) return e[spec.env];
      if (answers[spec.id] !== undefined) return answers[spec.id](spec);
      const x = new Error('no answer'); x.code = 'NO_TERMINAL'; throw x;
    },
  };
  const before = fake.calls.length;
  const code = await h.main(argv, env, io);
  return { code, out, err, text: [...out, ...err].join('\n'), sent: fake.calls.length - before };
}

const cleanEnv = extra => {
  const e = {};
  for (const k of ['PATH', 'Path', 'SystemRoot', 'SYSTEMROOT', 'TEMP', 'TMP', 'HOME', 'USERPROFILE']) if (process.env[k]) e[k] = process.env[k];
  return { ...e, ...extra };
};
const child = (argv, env) => new Promise(resolve => {
  const p = spawn(process.execPath, [SCRIPT, ...argv], { env: cleanEnv(env), stdio: ['pipe', 'pipe', 'pipe'] });
  let so = '', se = '';
  p.stdout.on('data', d => { so += d; }); p.stderr.on('data', d => { se += d; });
  p.on('close', code => resolve({ code, all: so + se }));
  p.stdin.end('');
});

/* a minimal copy of the tree: the six account functions and the two helpers */
function copyTree(mutate = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nose-tree-'));
  fs.mkdirSync(path.join(dir, 'netlify/functions'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'netlify/lib'), { recursive: true });
  for (const f of ['auth-signup', 'auth-confirm', 'auth-login', 'auth-reset', 'auth-reset-finish', 'auth-logout']) fs.copyFileSync(path.join(ROOT, 'netlify/functions', `${f}.js`), path.join(dir, 'netlify/functions', `${f}.js`));
  fs.mkdirSync(path.join(dir, 'netlify/functions/lib'), { recursive: true });
  fs.copyFileSync(path.join(ROOT, 'netlify/functions/lib/ops-alerts.js'), path.join(dir, 'netlify/functions/lib/ops-alerts.js'));
  for (const f of ['auth', 'http']) fs.copyFileSync(path.join(ROOT, 'netlify/lib', `${f}.js`), path.join(dir, 'netlify/lib', `${f}.js`));
  for (const [file, [from, to]] of Object.entries(mutate)) {
    const p = path.join(dir, file);
    const s = fs.readFileSync(p, 'utf8');
    if (!s.includes(from)) throw new Error(`mutation target not found in ${file}`);
    fs.writeFileSync(p, s.split(from).join(to));
  }
  return dir;
}

const problems = r => r.text.split('\n').filter(l => !l.startsWith('|') && /FAIL|INCONCLUSIVE|NOT-TESTED|STOPPED|REFUSED/.test(l)).join('\n') + `\n(exit ${r.code})`;

async function main() {
  const fake = createFake({ otpExp: 60 });
  await fake.start();
  const mailAnswers = { code: () => fake.mailbox[fake.mailbox.length - 1].code, hash: () => fake.mailbox[fake.mailbox.length - 1].hash };
  let r;

  /* ------------------------------------------------------------- guards */
  r = await run(fake, ['--digits', '6']);
  check('no --tree: usage, nothing sent', r.code === 2 && r.sent === 0);
  r = await run(fake, ['--tree', path.join(os.tmpdir(), 'no-such-tree-xyz')]);
  check('a tree without the account functions is refused, nothing sent', r.code === 2 && r.sent === 0 && /does not hold the account functions/.test(r.text));
  r = await run(fake, ['--tree', ROOT, '--only', 'nonsense']);
  check('an unknown scenario is refused', r.code === 2 && r.sent === 0 && /no such scenario/.test(r.text));
  for (const [what, env] of [['a wrong word', { SBCHECK_CONFIRM_WORD: 'prod' }], ['a wrong host', { SBCHECK_CONFIRM_HOST: 'localhost' }]]) {
    r = await run(fake, ['--tree', ROOT], env);
    check(`staging guard: ${what}, nothing sent`, r.code === 2 && r.sent === 0 && /REFUSED/.test(r.text), r.text);
  }
  r = await run(fake, ['--tree', ROOT, '--source', 'admin'], { SBCHECK_SERVICE_KEY: fake.cfg.publishableKey });
  check('a key that is not a secret key is refused, nothing sent', r.code === 2 && r.sent === 0, r.text);

  /* the guarded fetch reaches the staging host only */
  {
    const seen = [];
    const gf = h.guardedFetch(async u => { seen.push(u); return { status: 200 }; }, 'http://127.0.0.1:9');
    await gf('http://127.0.0.1:9/auth/v1/verify');
    let blocked = false;
    try { await gf('https://api.resend.com/emails'); } catch { blocked = true; }
    check('requests to any host but the staging one are blocked and counted not at all', blocked && seen.length === 1 && gf.log.length === 1 && gf.log[0].cat === 'verify');
  }

  /* ------------------------------------------ all scenarios, codes minted */
  const envBefore = ['SUPABASE_URL', 'SUPABASE_PUBLISHABLE_KEY', 'SUPABASE_SERVICE_KEY'].map(k => process.env[k]);
  const fetchBefore = globalThis.fetch;
  r = await run(fake, ['--tree', ROOT, '--source', 'admin', '--digits', '6', '--expiry-seconds', '60']);
  check('main tree, codes minted, 6 digits: every row PASS or OBSERVED, exit 0', r.code === 0 && !/FAIL|INCONCLUSIVE/.test(r.text) && r.out.filter(l => !l.startsWith('|') && l.includes('=> PASS')).length > 40, problems(r));
  check('the process environment and fetch are put back after the run', ['SUPABASE_URL', 'SUPABASE_PUBLISHABLE_KEY', 'SUPABASE_SERVICE_KEY'].every((k, i) => process.env[k] === envBefore[i]) && globalThis.fetch === fetchBefore);
  check('the expectation is printed beside the actual, with the number of service calls', /wrong code, try 6: refused, the service is not asked +HTTP 400 +expect 400 code-refused verify=0; got 400 code-refused verify=0 +=> PASS/.test(r.text), r.text);
  check('count: five tries reach the service, the sixth and the right code afterwards do not', /wrong code, try 5 .*verify=1; got 400 code-refused verify=1 +=> PASS/.test(r.text) && /RIGHT code after five tries.*verify=0; got 400 code-refused verify=0 +=> PASS/.test(r.text));
  check('wrong-length: shapes that are not N digits never reach the service; a code of N digits still does', r.out.filter(l => /^(reset|confirm): a code of \d+ digits/.test(l) && l.includes('verify=0; got 400 code-refused verify=0')).length === 8 && /after all of those, a code of 6 digits still reaches the service.*verify=1; got 400 code-refused verify=1 +=> PASS/.test(r.text));
  check('sign-in does not reveal accounts: wrong password and no such account answer identically', /same answer: wrong password vs no such account .*identical +=> PASS/.test(r.text));
  check('the session path: a real service session handed to the reset function is refused by this tree, as stated', /REAL service session \(the tree should: refused\).*PASS/.test(r.text));
  check('the link hash: a real one is refused by this tree and the service is not asked (the site takes the code, not the hash), and the code from the same email still works', /REAL link hash \(refused.*PASS/.test(r.text) && /made-up link hash \(refused.*PASS/.test(r.text) && /control: the code from the same email still works.*PASS/.test(r.text));
  check('expired: the control passes and the late code is refused, asking the service', /control: a fresh code, used at once.*PASS/.test(r.text) && /the code, 65 seconds after it was sent .*verify=1; got 400 code-refused verify=1 +=> PASS/.test(r.text));
  check('sign-up and confirmation by email is NOT-TESTED when codes are minted, and says why', /NOT-TESTED \(it needs the emailed code; run with --source email\)/.test(r.text));
  check('every request the functions made went to the stand-in', fake.calls.every(c => c.path.startsWith('/auth/v1/')));
  check('users the harness made are deleted again', [...fake.users.keys()].every(e => !e.includes('nosestg')));

  /* ----------------------------------------------- the emailed path too */
  r = await run(fake, ['--tree', ROOT, '--source', 'email', '--digits', '6', '--expiry-seconds', '60'], {}, mailAnswers);
  check('main tree, emailed codes typed by the owner, 6 digits: every row PASS or OBSERVED, exit 0', r.code === 0 && !/FAIL|INCONCLUSIVE|NOT-TESTED/.test(r.text) && r.text.includes('emails this run: 7') && /emails sent this run: 7/.test(r.text), problems(r));
  check('signup-confirm: the right code confirms and signs in; the same code again is refused', /confirm with the right code and the password: signed in .*cookie.*PASS/.test(r.text) && /the same code again \(reuse\) .*PASS/.test(r.text));
  check('the emailed code has the stated number of digits', /emailed code has 6 digits \(as stated\) .*PASS/.test(r.text));

  /* ----------------------------------- the tree takes 6 digits, the project 8 */
  /* Since 2026-12-14 the tree takes 6 to 10 digits. An older tree (pattern of six only) on a project that emails 8 is the negative: a copy with that pattern, in a child process. */
  const baseEnv = { SBCHECK_URL: fake.url, SBCHECK_KEY: fake.cfg.publishableKey, SBCHECK_SERVICE_KEY: fake.cfg.secretKey, SBCHECK_EMAIL: 'owner@example.test', SBCHECK_CONFIRM_WORD: 'staging', SBCHECK_CONFIRM_HOST: '127.0.0.1' };
  const sixOnly = copyTree({ 'netlify/lib/auth.js': ['export const OTP_CODE = /^\\d{6,10}$/;', 'export const OTP_CODE = /^\\d{6}$/;'] });
  fake.cfg.otpLength = 8;
  r = await child(['--tree', sixOnly, '--source', 'admin', '--digits', '8', '--only', 'recovery-code,wrong-length'], baseEnv);
  check('NEGATIVE: a project that emails 8 digits, a tree that takes only 6: its own FAIL row, and the rows that need a real code are NOT-TESTED',
    r.code === 1 && /the tree takes a code of 8 digits \(it asks the service\).*FAIL \(the service was asked 0 times\)/.test(r.all) && /NOT-TESTED \(the tree refuses codes of this length\)/.test(r.all) && /refuses a code of 8 digits before it reaches the service/.test(r.all), r.all);
  fs.rmSync(sixOnly, { recursive: true, force: true });
  fake.cfg.otpLength = 6;
  /* the tree as it is takes 7 and 9 as well as 6 and 8 and 10 (the dashboard's length can change without a deploy): the rows say PASS */
  for (const n of [7, 9]) {
    fake.cfg.otpLength = n;
    r = await run(fake, ['--tree', ROOT, '--source', 'admin', '--digits', String(n), '--only', 'recovery-code,wrong-length']);
    check(`this tree, a project that emails ${n} digits: the tree takes them (it asks the service), 5 and 11 are refused unasked, every row PASS`,
      r.code === 0 && !/FAIL|NOT-TESTED/.test(r.text) && new RegExp(`a code of ${n} digits \\(it asks the service\\).*PASS`).test(r.text) && /reset: a code of 11 digits.*PASS/.test(r.text) && /reset: a code of 5 digits.*PASS/.test(r.text), problems(r));
  }
  fake.cfg.otpLength = 6;
  r = await run(fake, ['--tree', ROOT, '--source', 'admin', '--digits', '6', '--only', 'old-link', '--session-path', 'accepted']);
  check('NEGATIVE: the owner states a tree that accepts a service session; this tree refuses it, so that is FAIL', r.code === 1 && /REAL service session \(the tree should: accepted\).*FAIL \(status 400, reply link-expired\)/.test(r.text), problems(r));

  /* ------------------------------ a service that does not answer is not a PASS */
  fake.cfg.bare401 = true;
  r = await run(fake, ['--tree', ROOT, '--source', 'admin', '--only', 'recovery-code']);
  check('a service that refuses everything: INCONCLUSIVE, exit 3, not one PASS on a code row', r.code === 3 && /INCONCLUSIVE/.test(r.text) && !/wrong code.*PASS/.test(r.text), r.text);
  fake.cfg.bare401 = false;

  fake.cfg.authDown = true;
  r = await run(fake, ['--tree', ROOT, '--source', 'admin', '--only', 'signin-neutral']);
  check('a service that answers 503 to sign-in: the control row is FAIL, never PASS, exit 1 (the tree reports it as wrong credentials)', r.code === 1 && /control: sign-in, account, right password.*FAIL/.test(r.text) && !/control: sign-in, account, right password.*PASS/.test(r.text), problems(r));
  fake.cfg.authDown = false;

  /* --------------------------------------- negative controls: changed trees */
  const base = baseEnv;
  const mutations = [
    ['the per-address count taken out', { 'netlify/lib/auth.js': ['export async function codeTryAllowed(email) {', 'export async function codeTryAllowed(email) {\n  if (true) return true;'] }, 'count', /wrong code, try 6.*FAIL \(the service was asked\)/],
    ['the code pattern loosened to any length of 4 to 12 digits', { 'netlify/lib/auth.js': ['export const OTP_CODE = /^\\d{6,10}$/;', 'export const OTP_CODE = /^\\d{4,12}$/;'] }, 'wrong-length', /a code of 5 digits.*FAIL \(the service was asked\)/],
    ['a link hash handed on to the service (the reset function asks it)', { 'netlify/functions/auth-reset-finish.js': ['if (body.data.token_hash !== undefined) return json(OLD_LINK, 400);', "if (body.data.token_hash !== undefined) { await gotrue('/verify', { body: { type: 'recovery', token_hash: body.data.token_hash } }); return json(OLD_LINK, 400); }"] }, 'old-link', /REAL link hash.*FAIL|made-up link hash.*FAIL/],
    ['an unknown address answered differently', { 'netlify/functions/auth-login.js': ['if (!res.ok) return json(BAD_CREDENTIALS, 400);', "if (!res.ok) return json(BAD_CREDENTIALS, email.startsWith('nobody') ? 401 : 400);"] }, 'signin-neutral', /FAIL \(status 401\)|same answer: wrong password vs no such account .*FAIL/],
  ];
  const trees = [];
  for (const [what, mutate, scenario, expect] of mutations) {
    const dir = copyTree(mutate); trees.push(dir);
    const c = await child(['--tree', dir, '--source', 'admin', '--digits', '6', '--only', scenario], base);
    check(`NEGATIVE: a tree with ${what}: scenario ${scenario} FAILs`, c.code === 1 && expect.test(c.all), `exit ${c.code}\n${c.all}`);
  }
  {
    const dir = copyTree({}); trees.push(dir);
    const c = await child(['--tree', dir, '--source', 'admin', '--digits', '6', '--only', 'count,wrong-length,signin-neutral,recovery-code'], base);
    check('CONTROL: the same copy of the tree, unchanged, passes those four scenarios (so the failures above come from the change)', c.code === 0 && !/FAIL/.test(c.all), c.all);
    const secrets = [fake.cfg.publishableKey, fake.cfg.secretKey, 'owner@', 'nosestg', 'example.test', 'CANARY', 'nose_session', fake.url, '127.0.0.1:', ...fake.minted.flatMap(m => [m.code, m.hash])];
    const hits = secrets.filter(x => c.all.includes(x));
    check('canary: the harness prints none of the keys, addresses, codes, hashes, tokens, passwords or cookies', hits.length === 0 && c.all.length > 500 && fake.minted.length >= 4, `leaked: ${hits.map(x => x.slice(0, 6)).join(',')}\n${c.all.slice(0, 400)}`);
  }
  for (const n of [8, 10]) {
    fake.cfg.otpLength = n;
    const dir = copyTree({}); trees.push(dir);
    const c = await child(['--tree', dir, '--source', 'admin', '--digits', String(n), '--only', 'recovery-code,wrong-length,count,old-link'], base);
    check(`the tree as it is, on a project that emails ${n} digits: every row PASS`, c.code === 0 && !/FAIL|NOT-TESTED/.test(c.all) && new RegExp(`a code of ${n} digits \\(it asks the service\\).*PASS`).test(c.all), c.all.split('\n').filter(l => /FAIL|NOT-TESTED/.test(l)).join('\n'));
  }
  fake.cfg.otpLength = 6;
  for (const d of trees) fs.rmSync(d, { recursive: true, force: true });
  await fake.stop();

  finished = true;
  if (failures) { console.log(`\nstaging-harness: ${failures} check(s) FAILED`); process.exit(1); }
  console.log('staging-harness clean');
}

main().catch(e => { console.error('staging-harness test crashed:', e && e.stack || e); process.exit(1); });
