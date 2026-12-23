#!/usr/bin/env node
'use strict';
/* NOSE - the staging build and its check, offline.
 *
 *   node test/staging-site-test.js  -> "staging-site clean", or FAIL lines and exit 1
 *
 *   - scripts/staging-site.js: a live build and a build off Netlify are left
 *     alone; a test build is refused outside the branch staging in the
 *     production context, with a live project's address, or with one it cannot
 *     read; no value is ever printed
 *   - scripts/live-check.sh --staging against a stand-in site: clean only when
 *     the site names the commit and says noindex; the live site is refused
 *   - .github/workflows/staging.yml pushes to refs/heads/staging only
 */
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const path = require('path');
const { spawn, execFileSync } = require('child_process');
const site = require('../scripts/staging-site.js');

const ROOT = path.resolve(__dirname, '..');
let failures = 0;
const check = (name, ok, detail) => {
  if (ok) return console.log(`ok    ${name}`);
  failures++;
  console.log(`FAIL  ${name}${detail ? ` - ${detail}` : ''}`);
};
const run = (cmd, args, env) => new Promise(resolve => {
  const child = spawn(cmd, args, { cwd: ROOT, env: { ...process.env, ...env } });
  let out = '';
  child.stdout.on('data', d => { out += d; });
  child.stderr.on('data', d => { out += d; });
  child.on('close', code => resolve({ code, out }));
});

/* Made-up projects. The addresses are put together here so that no line of
   this public file looks like a connection string (check-published.js). */
const LIVE = 'livelivelivelivelive', TEST = 'testtesttesttesttest', PASSWORD = 'not-a-real-password';
const hashes = [crypto.createHash('sha256').update(LIVE).digest('hex')];
const api = ref => ['https://', ref, '.supabase', '.co'].join('');
const pooler = (role, ref) => {
  const u = new URL('postgresql://example.pooler.supabase' + '.com:6543/postgres');
  u.username = `${role}.${ref}`; u.password = PASSWORD;
  return u.toString();
};
const STAGING = { NETLIFY: 'true', BRANCH: 'staging', CONTEXT: 'production' };
const refused = env => site.check(env, hashes).problems.length > 0;

(async () => {
  /* ---------------------------------------------------------- the guard */
  const liveEnv = { SUPABASE_URL: api(LIVE), NOSE_DB_URL: pooler('nose_writer', LIVE) };
  for (const [name, env] of [
    ['a build of live', { NETLIFY: 'true', BRANCH: 'live', CONTEXT: 'production' }],
    ['a build off Netlify', { BRANCH: 'staging', CONTEXT: 'production' }],
    ['a build with no BRANCH', { NETLIFY: 'true', CONTEXT: 'production' }]
  ]) check(`${name} is left alone, live addresses and all`, !site.check({ ...env, ...liveEnv }, hashes).test && !refused({ ...env, ...liveEnv }));

  check('staging with no address at all is built', !refused(STAGING));
  check('staging with its own project is built', !refused({ ...STAGING, SUPABASE_URL: api(TEST), NOSE_DB_URL: pooler('nose_writer', TEST), NOSE_B2B_DB_URL: pooler('nose_b2b', TEST) }));
  for (const [name, value] of [
    ['SUPABASE_URL', api(LIVE)], ['SUPABASE_URL', `${api(LIVE).toUpperCase().replace('HTTPS', 'https')}/`],
    ['NOSE_DB_URL', pooler('nose_writer', LIVE)], ['NOSE_B2B_DB_URL', pooler('nose_b2b', LIVE)],
    ['NOSE_DB_ADMIN_URL', pooler('postgres', LIVE)], ['NOSE_DB_URL', `postgresql://db.${LIVE}.supabase` + '.co:5432/postgres'],
    ['NOSE_DB_URL', 'not an address'], ['SUPABASE_URL', 'https://example.test'], ['NOSE_DB_URL', pooler('nose_writer', '')]
  ]) {
    const r = site.check({ ...STAGING, [name]: value }, hashes);
    check(`staging is refused: ${name} live or unreadable`, r.problems.length === 1 && r.problems[0].startsWith(name), JSON.stringify(r));
    check('...and the refusal prints no part of the value', ![LIVE, PASSWORD, 'example.test', 'not an address'].some(s => JSON.stringify(r).includes(s)));
  }
  for (const [branch, context] of [['staging', 'branch-deploy'], ['staging', 'deploy-preview'], ['feat/x', 'production'], ['feat/x', 'deploy-preview']])
    check(`${branch} in ${context} is refused`, refused({ ...STAGING, BRANCH: branch, CONTEXT: context }));
  check('the real list of live projects is in use, two of them',
    require('../scripts/supabase-check.js').PRODUCTION_REF_SHA256.filter(h => /^[0-9a-f]{64}$/.test(h)).length === 2);

  const clear = { SUPABASE_URL: '', NOSE_DB_URL: '', NOSE_B2B_DB_URL: '', NOSE_DB_ADMIN_URL: '' };
  const cli = (mode, env) => run('node', ['scripts/staging-site.js', mode], { ...clear, ...env });
  const [good, bad, live] = await Promise.all([
    cli('check', STAGING), cli('check', { ...STAGING, NOSE_DB_URL: 'x' }), cli('check', { ...STAGING, BRANCH: 'live' })]);
  check('as build.sh runs it: 0, 1 and a silent 0 on live', good.code === 0 && bad.code === 1 && live.code === 0 && live.out === '', JSON.stringify([good, bad, live]));
  const build = fs.readFileSync(path.join(ROOT, 'build.sh'), 'utf8');
  check('build.sh checks before it changes anything, and marks after dist/ is written',
    build.indexOf('staging-site.js check || exit 1') > 0 &&
    build.indexOf('staging-site.js check') < build.indexOf('stamp-chrome.js ||') &&
    build.indexOf('staging-site.js mark || exit 1') > build.indexOf('make-dist.js || exit 1'));

  /* ---------------------------------------------------------- the marks */
  const head = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim();
  const headers = fs.readFileSync(path.join(ROOT, '_headers'), 'utf8');
  const marked = site.marked(headers, head);
  const added = marked.split('\n').filter(l => !headers.split('\n').includes(l));
  check('the marks are two lines in the first block, the rest as committed',
    added.length === 2 && marked.startsWith(`/*\n${added.join('\n')}\n`) && marked.replace(`${added.join('\n')}\n`, '') === headers, JSON.stringify(added));
  let threw = false;
  try { site.marked(headers, 'main'); } catch { threw = true; }
  check('no mark without a full commit id', threw);

  /* ------------------------------------- live-check.sh --staging, a stand-in */
  const page = f => execFileSync('git', ['show', `HEAD:${f}`], { cwd: ROOT, maxBuffer: 1 << 26 });
  const home = page('index.html'), app = page('app.html');
  const serve = ({ commit = head, robots = 'noindex, nofollow' } = {}) => new Promise(resolve => {
    const server = http.createServer((req, res) => {
      if (commit) res.setHeader('X-Nose-Staging', commit);
      if (robots) res.setHeader('X-Robots-Tag', robots);
      res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'");
      if (req.url === '/') return res.end(home);
      if (req.url === '/app') return res.end(app);
      if (req.url === '/privacy/' || req.url === '/methodology/') return res.end('page');
      if (req.url === '/api/coa') { req.resume(); return res.end('{"error":"Could not read that request."}'); }
      res.statusCode = 404; res.end();
    });
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
  const live_ = (args) => run('bash', ['scripts/live-check.sh', ...args], { LIVE_CHECK_TRIES: '1', LIVE_CHECK_WAIT: '0', NO_PROXY: '127.0.0.1' });
  const against = async (options, commit = head) => {
    const server = await serve(options);
    const r = await live_(['--staging', `http://127.0.0.1:${server.address().port}`, commit]);
    server.close();
    return r;
  };
  const [clean, old, plain, indexed, real, none] = await Promise.all([
    against({}), against({ commit: '0'.repeat(40) }), against({ commit: null }), against({ robots: null }),
    live_(['--staging', 'https://nose-app.com', head]), live_(['--staging', 'https://staging.example.test'])]);
  check('a staging site serving the commit is clean', clean.code === 0 && /^live-check clean$/m.test(clean.out), clean.out);
  check('...naming another commit is not, though its pages look the same', old.code === 1 && /not serving/.test(old.out), old.out);
  check('...a site that is no staging build is not', plain.code === 1 && /not serving/.test(plain.out), plain.out);
  check('...nor one open to search engines', indexed.code === 1 && /search engines/.test(indexed.out), indexed.out);
  check('the live site is refused, nothing asked', real.code === 1 && real.out.trim() === 'FAIL  that is the live site, not staging', real.out);
  check('no commit is a usage error', none.code === 2, none.out);

  /* ------------------------------------------------------- the workflow */
  const yml = fs.readFileSync(path.join(ROOT, '.github/workflows/staging.yml'), 'utf8').split('\n').filter(l => !/^\s*#/.test(l)).join('\n');
  const pushes = yml.match(/git push.*/g) || [];
  check('the workflow pushes once, to refs/heads/staging', pushes.length === 1 && pushes[0].endsWith('"$sha:refs/heads/staging"'), JSON.stringify(pushes));
  check('a pull request without the build guard is refused before the push', yml.indexOf('git cat-file -e "$sha:scripts/staging-site.js"') > 0 && yml.indexOf('git cat-file -e') < yml.indexOf('git push'));
  check('it starts by hand only, and reads no secret', /^on:\n {2}workflow_dispatch:/m.test(yml) && !/^ {2}(push|pull_request|pull_request_target|schedule):/m.test(yml) && !/secrets\./.test(yml));

  if (failures) { console.log(`\nstaging-site: ${failures} check(s) FAILED`); process.exit(1); }
  console.log('\nstaging-site clean');
})().catch(e => { console.error(e); process.exit(1); });
