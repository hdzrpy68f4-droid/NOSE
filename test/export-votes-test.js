#!/usr/bin/env node
'use strict';
/* NOSE - the vote export (scripts/export-votes.js), offline: the real
 * @netlify/blobs client over a stand-in fetch that pages its listings, so more
 * than 1000 keys take more than one page.
 *
 *   node test/export-votes-test.js   -> "export-votes clean", or FAIL lines and exit 1 */

const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const { main, STORES } = require(path.join(ROOT, 'scripts/export-votes.js'));

let finished = false;
process.on('exit', code => {
  if (!finished && code === 0) { process.stderr.write('export-votes: stopped early - NOT clean\n'); process.exitCode = 1; }
});
let failures = 0;
function check(label, actual, expected) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (!ok) failures++;
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${label}${ok ? '' : `\n        got  ${JSON.stringify(actual)}\n        want ${JSON.stringify(expected)}`}`);
}

const PAGE = 1000;
const data = { 'match-feedback': new Map(), 'b2b-votes': new Map() };
for (let i = 0; i < 2345; i++) data['match-feedback'].set(`votes/strong/up/2026-12-01/${String(i).padStart(32, '0')}`, { v: 3, score: i % 101 });
for (let i = 0; i < 1001; i++) data['b2b-votes'].set(`votes/hidden-shop/Strong/up/2026-12-01/${String(i).padStart(32, '0')}`, { candidate: `p${i}`, score: 90, palateSize: 2 });

const methods = new Set();
let pages = 0;
let failAfter = Infinity;
let gets = 0;
async function standIn(input, init = {}) {
  const url = new URL(String(input.url || input));
  methods.add(String(init.method || 'get').toUpperCase());
  if (url.host === 'signed.test') {
    const [name, key] = [url.searchParams.get('s'), url.searchParams.get('k')];
    return new Response(JSON.stringify(data[name].get(key)), { status: 200 });
  }
  const m = /\/blobs\/[^/]+\/site:([^/]+)\/?(.*)$/.exec(url.pathname);
  const name = m[1];
  const key = decodeURIComponent(m[2]);
  if (!key) {
    pages++;
    const all = [...data[name].keys()];
    const from = Number(url.searchParams.get('cursor') || 0);
    return new Response(JSON.stringify({
      blobs: all.slice(from, from + PAGE).map(k => ({ key: k, etag: '"e"', size: 1, last_modified: '' })),
      next_cursor: from + PAGE < all.length ? String(from + PAGE) : undefined
    }), { status: 200 });
  }
  if (++gets > failAfter) return new Response('refused', { status: 401 });
  return new Response(JSON.stringify({ url: `https://signed.test/?s=${name}&k=${encodeURIComponent(key)}` }), { status: 200 });
}

(async () => {
  const { getStore } = require('@netlify/blobs');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nose-votes-'));
  const out = path.join(tmp, 'votes', 'votes.jsonl');
  const printed = [];
  const run = (extra = {}) => {
    printed.length = 0;
    return main([], { env: { NETLIFY_SITE_ID: 'site', NETLIFY_AUTH_TOKEN: 'secret-token' }, out,
      log: l => printed.push(l), error: l => printed.push(l), getStore: o => getStore({ ...o, fetch: standIn }), ...extra });
  };
  const lines = () => fs.readFileSync(out, 'utf8').trim().split('\n').map(JSON.parse);

  check('the two stores are the ones the functions write', [
    /VOTES_STORE = 'match-feedback'/.test(fs.readFileSync(path.join(ROOT, 'netlify/lib/beacon.js'), 'utf8')),
    /STORE_NAME = 'b2b-votes'/.test(fs.readFileSync(path.join(ROOT, 'netlify/functions/lib/b2b-votes.js'), 'utf8')),
    [...STORES]], [true, true, ['match-feedback', 'b2b-votes']]);

  const code = await run();
  const got = lines();
  check('every vote of both stores, past 1000 keys, over several pages', [code, got.length, pages], [0, 3346, 5]);
  check('...round trip: each line is a key and the value Blobs holds',
    got.filter(l => JSON.stringify(data[l.store].get(l.key)) !== JSON.stringify(l.value)).length + (new Set(got.map(l => l.store + l.key)).size - 3346), 0);
  check('...counts printed, no key, store slug or token', [printed[0], /hidden|secret-token|2026-12/.test(printed.join(' '))],
    ['export-votes: match-feedback: 2345, b2b-votes: 1001', false]);
  check('...read-only: nothing but GET reached Blobs', [...methods], ['GET']);
  if (process.platform !== 'win32') check('...mode 600', fs.statSync(out).mode & 0o777, 0o600);

  data['match-feedback'].delete([...data['match-feedback'].keys()][0]);
  await run();
  check('a later export replaces the earlier one', [lines().length, fs.readdirSync(path.dirname(out))], [3345, ['votes.jsonl']]);

  const kept = fs.readFileSync(out, 'utf8');
  failAfter = gets + 1500;
  const failed = await run();
  failAfter = Infinity;
  check('a run that fails part way keeps the earlier export whole, and leaves no part file',
    [failed, fs.readFileSync(out, 'utf8') === kept, fs.readdirSync(path.dirname(out))], [1, true, ['votes.jsonl']]);
  check('...and says so without a key', /hidden|votes\//.test(printed.join('\n')), false);

  data['match-feedback'].clear();
  data['b2b-votes'].clear();
  const empty = await run();
  check('both stores listing empty never replaces a copy with votes', [empty, fs.readFileSync(out, 'utf8') === kept], [1, true]);

  const noSecrets = await run({ env: {} });
  check('without the secrets: refused', noSecrets, 1);
  check('the default output is under the gitignored b2b-out/',
    /path\.join\(ROOT, 'b2b-out', 'votes', 'votes\.jsonl'\)/.test(fs.readFileSync(path.join(ROOT, 'scripts/export-votes.js'), 'utf8')), true);

  fs.rmSync(tmp, { recursive: true, force: true });
  finished = true;
  if (failures) { console.log(`export-votes: ${failures} FAILED`); process.exitCode = 1; }
  else console.log('export-votes clean');
})().catch(e => { console.log(`FAIL  ${e && e.stack}`); process.exitCode = 1; });
