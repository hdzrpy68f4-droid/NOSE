#!/usr/bin/env node
'use strict';
/* NOSE - scripts/catalog-alert.sh against a stand-in site on this machine:
 * green only when BOTH status addresses answer 200, each tried three times
 * otherwise, GET only; offline.
 *
 *   node test/catalog-alert-test.js  -> "catalog-alert clean", or FAIL lines and exit 1
 *
 * The two asks: /.netlify/functions/b2b-status (a catalog gone stale) and
 * /.netlify/functions/ops-status (an abuse or cap alert pending). The second
 * message names no kind of alert: a run's log on a public repository is public. */

const http = require('http');
const path = require('path');
const { spawn } = require('child_process');

const SCRIPT = path.resolve(__dirname, '..', 'scripts', 'catalog-alert.sh').replace(/\\/g, '/');
const CATALOG = '/.netlify/functions/b2b-status';
const OPS = '/.netlify/functions/ops-status';
let failures = 0;
const check = (name, ok, detail) => {
  if (ok) return console.log(`ok    ${name}`);
  failures++;
  console.log(`FAIL  ${name}${detail ? ` - ${detail}` : ''}`);
};

const run = args => new Promise(resolve => {
  const child = spawn('bash', [SCRIPT, ...args], { env: { ...process.env, CATALOG_ALERT_WAIT: '0', NO_PROXY: '127.0.0.1' } });
  let out = '';
  child.stdout.on('data', d => { out += d; });
  child.stderr.on('data', d => { out += d; });
  child.on('close', code => resolve({ code, out }));
});

(async () => {
  /* One queue of replies per address: a number is that status, 'reset' drops the connection. */
  let replies = { [CATALOG]: [200], [OPS]: [200] };
  let got = [];
  const server = http.createServer((req, res) => {
    got.push(`${req.method} ${req.url}`);
    const queue = replies[req.url] || [404];
    const next = queue.length > 1 ? queue.shift() : queue[0];
    if (next === 'reset') return req.socket.destroy();
    res.statusCode = next;
    res.end('{}');
  });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  const site = `http://127.0.0.1:${server.address().port}/`;
  const ask = async (catalog, ops) => { replies = { [CATALOG]: catalog, [OPS]: ops }; got = []; return run([site]); };
  const times = (url) => got.filter(g => g.endsWith(url)).length;

  let r = await ask([200], [200]);
  check('both 200: clean, each asked once', r.code === 0 && /^catalog-alert clean$/m.test(r.out) && got.length === 2 && times(CATALOG) === 1 && times(OPS) === 1, r.out);
  check('...a GET of each status address', got.includes(`GET ${CATALOG}`) && got.includes(`GET ${OPS}`), got.join());
  r = await ask([503], [200]);
  check('catalog 503 three times: red, saying stale; the ops address is still asked', r.code === 1 && /stale/.test(r.out) && times(CATALOG) === 3 && times(OPS) === 1 && !/clean/.test(r.out), r.out);
  r = await ask([503, 200], [200]);
  check('catalog 503 then 200: clean', r.code === 0 && times(CATALOG) === 2, r.out);
  r = await ask([404], [200]);
  check('catalog another answer: red, naming it', r.code === 1 && /\(404\)/.test(r.out), r.out);

  r = await ask([200], [503]);
  check('ops 503 three times: red, saying an abuse or cap alert is pending and to check the ops report',
    r.code === 1 && /an abuse or cap alert is pending: check the ops report/.test(r.out) && times(OPS) === 3 && !/clean/.test(r.out), r.out);
  check('...and naming no kind of alert, no store and no count (the log of a public repository is public)',
    !/archive|vote|auth|spike|sign-in|store|\d+ (alert|time)/i.test(r.out.replace(/a store's catalog/g, '')) , r.out);
  r = await ask([200], [503, 200]);
  check('ops 503 then 200: clean', r.code === 0 && times(OPS) === 2, r.out);
  r = await ask([200], [404]);
  check('ops 404 (not deployed yet): red, saying it did not answer as expected, and the code', r.code === 1 && /ops status address did not answer as expected \(404\)/.test(r.out), r.out);
  r = await ask([200], [500]);
  check('ops 500: red, the same', r.code === 1 && /\(500\)/.test(r.out), r.out);
  r = await ask([200], ['reset']);
  check('ops unreachable (the connection is dropped), catalog fine: red, code 000 - a check that cannot see is not a clear sign',
    r.code === 1 && /ops status address did not answer as expected \(000\)/.test(r.out) && !/stale/.test(r.out), r.out);
  r = await ask([503], [503]);
  check('both red: both messages in one run, exit 1', r.code === 1 && /stale/.test(r.out) && /abuse or cap alert is pending/.test(r.out), r.out);

  server.close();
  r = await run([site]);
  check('no answer at all: red for both', r.code === 1 && (r.out.match(/\(000\)/g) || []).length === 2, r.out);
  r = await run([]);
  check('no site: usage, exit 2', r.code === 2 && /^usage:/m.test(r.out), r.out);

  if (failures) { console.log(`catalog-alert: ${failures} FAILED`); process.exitCode = 1; }
  else console.log('catalog-alert clean');
})();
