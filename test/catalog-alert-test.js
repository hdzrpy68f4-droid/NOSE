#!/usr/bin/env node
'use strict';
/* NOSE - scripts/catalog-alert.sh against a stand-in site on this machine:
 * green only on 200, tried three times otherwise, GET only; offline.
 *
 *   node test/catalog-alert-test.js  -> "catalog-alert clean", or FAIL lines and exit 1 */

const http = require('http');
const path = require('path');
const { spawn } = require('child_process');

const SCRIPT = path.resolve(__dirname, '..', 'scripts', 'catalog-alert.sh').replace(/\\/g, '/');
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
  let replies = [];
  let got = [];
  const server = http.createServer((req, res) => {
    got.push(`${req.method} ${req.url}`);
    res.statusCode = replies.length > 1 ? replies.shift() : replies[0];
    res.end('{}');
  });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  const site = `http://127.0.0.1:${server.address().port}/`;
  const ask = async list => { replies = list; got = []; return run([site]); };

  let r = await ask([200]);
  check('200: clean, asked once', r.code === 0 && /^catalog-alert clean$/m.test(r.out) && got.length === 1, r.out);
  check('...a GET of the status address', got[0] === 'GET /.netlify/functions/b2b-status', got[0]);
  r = await ask([503]);
  check('503 three times: red, saying stale', r.code === 1 && /stale/.test(r.out) && got.length === 3, r.out);
  r = await ask([503, 200]);
  check('503 then 200: clean', r.code === 0 && got.length === 2, r.out);
  r = await ask([404]);
  check('another answer: red, naming it', r.code === 1 && /\(404\)/.test(r.out), r.out);
  server.close();
  r = await run([site]);
  check('no answer at all: red', r.code === 1 && /\(000\)/.test(r.out), r.out);
  r = await run([]);
  check('no site: usage, exit 2', r.code === 2 && /^usage:/m.test(r.out), r.out);

  if (failures) { console.log(`catalog-alert: ${failures} FAILED`); process.exitCode = 1; }
  else console.log('catalog-alert clean');
})();
