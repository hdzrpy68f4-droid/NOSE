#!/usr/bin/env node
'use strict';
/* NOSE - verified votes: a vote is tied to a lab report this server read, or
 * it is kept as unverified. PARSER-HANDOFF s13, "Verified votes".
 *
 *   node test/vote-receipts-test.js     -> "vote-receipts clean", or FAIL lines and exit 1
 *
 * The real coa.js, match-feedback.js, feedback-read.js, errors-purge.js and
 * parser, offline; only the PDF's download, its text extraction and Netlify
 * Blobs are stood in for. The app's half runs the whole bundle in a stand-in
 * page (test/lib/nose-app.js); the confirm card is input-paths-test's.
 */

for (const k of ['NOSE_DB_URL', 'NOSE_DB_ADMIN_URL', 'FEEDBACK_READ_TOKEN']) delete process.env[k];

const crypto = require('crypto');
const fs = require('fs');
const Module = require('module');
const path = require('path');
const { ROOT, makeBlobs, loadFunctions, quietly } = require('./lib/functions-harness.js');
const { runApp } = require('./lib/nose-app.js');
const { builtFiles } = require('../scripts/lib/built.js');
const LIB = path.join(ROOT, 'netlify/functions/lib');

let finished = false;
process.on('exit', code => {
  if (!finished && code === 0) { process.stderr.write('vote-receipts: stopped before the last check - NOT clean\n'); process.exitCode = 1; }
});
let failures = 0;
function check(label, actual, expected) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (!ok) failures++;
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${label}${ok ? '' : `\n        got  ${JSON.stringify(actual)}\n        want ${JSON.stringify(expected)}`}`);
}
const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const DAY = n => new Date(Date.now() - n * 86400e3).toISOString().slice(0, 10);

/* A scan whose text is a real fixture's: only the download and unpdf are not real. */
function install(file, exports) {
  const m = new Module(file, module);
  m.filename = file; m.loaded = true; m.exports = exports;
  require.cache[file] = m;
}
let text = '';
install(path.join(LIB, 'extract-guard.js'), { extractCoaTextGuarded: async () => ({ text, pages: 1 }) });
globalThis.fetch = async () => new Response(Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(700, 0x20)]),
  { status: 200, headers: { 'content-type': 'application/pdf' } });
const fixture = name => fs.readFileSync(path.join(ROOT, 'test/fixtures/extracted', `${name}.txt`), 'utf8');

const receipts = require(path.join(LIB, 'vote-receipts.js'));
const version = require(path.join(LIB, 'version.js'));
const stamp = deployContext => version.pin({ parserVersion: 'c0ffee1', extractorVersion: '0123456789ab', deployContext });

async function main() {
  const blobs = makeBlobs();
  const [coa, vote, read, purge] = await loadFunctions(blobs, ['coa', 'match-feedback', 'feedback-read', 'errors-purge'].map(f => `netlify/functions/${f}.js`));
  receipts.open = () => blobs.getStore({ name: receipts.STORE_NAME, consistency: 'strong' });

  const scan = async name => {
    text = fixture(name);
    const { value, lines } = await quietly(() => coa(new Request('https://nose-app.com/api/coa', { method: 'POST',
      headers: { 'content-type': 'application/json', cookie: 'nose_session=s3ss10n', 'x-nf-client-connection-ip': '203.0.113.9' },
      body: JSON.stringify({ url: 'https://lab.example.com/report.pdf' }) })));
    return { status: value.status, data: await value.json(), lines };
  };
  const post = async (extra = {}) => {
    const before = blobs.keys('match-feedback');
    const body = { vote: 'up', band: 'Good', score: 80, candidate: 'custom', palate: ['lemon-tart'], palateSize: 1, notes: [], ...extra };
    const { value, lines } = await quietly(() => vote(new Request('https://nose-app.com/api/match-feedback', { method: 'POST',
      headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })));
    const added = blobs.keys('match-feedback').filter(k => !before.includes(k));
    const r = added.length === 1 ? blobs.read('match-feedback', added[0]) : {};
    return { status: value.status, n: added.length, key: added[0] || '', verified: r.verified, batch: r.batch, record: r, lines };
  };
  const brief = r => [r.status, r.n, r.verified, r.batch, /-v$/.test(r.key)];
  const UNVERIFIED = [204, 1, false, null, false];

  /* ------------------------------------------------------------ the scan */

  stamp('deploy-preview');
  check('off the production deploy a scan gives no receipt and keeps nothing',
    [(await scan('KAY-FLW-001')).data.voteReceipt ?? null, blobs.keys('vote-receipts')], [null, []]);
  stamp('production');

  const one = await scan('KAY-FLW-001');
  const R = one.data.voteReceipt;
  check('a usable scan gives { receipt, batch }: a day and 64 random hex, and the batch the report printed, as a code',
    [one.status, Object.keys(R), /^\d{4}-\d{2}-\d{2}\.[0-9a-f]{64}$/.test(R.receipt), R.batch === receipts.batchRef(one.data), one.lines],
    [200, ['receipt', 'batch'], true, true, []]);
  check('...and the server keeps the scan itself: one record under the receipt\'s hash, holding the batch alone, never the receipt or the person',
    [blobs.keys('vote-receipts'), blobs.read('vote-receipts', blobs.keys('vote-receipts')[0]),
     /203\.0\.113|s3ss10n/.test(JSON.stringify([...blobs.stores.get('vote-receipts')])) || JSON.stringify([...blobs.stores.get('vote-receipts')]).includes(R.receipt)],
    [[`open/${DAY(0)}/${sha(R.receipt)}`], { batch: R.batch }, false]);
  const refused = await scan('GreenRoadsFullSpectrumCBDOil750mgLot24007');
  check('a report the parser refuses gives none', [refused.status, 'voteReceipt' in refused.data, blobs.keys('vote-receipts').length], [422, false, 1]);
  {
    const { open } = receipts;
    receipts.open = () => ({ setJSON: async () => ({ modified: true }) });   // @netlify/blobs on a 503: no ETag
    const noTag = await scan('KAY-FLW-001');
    receipts.open = () => { throw new Error('stand-in: no blobs'); };
    const none = await scan('KAY-FLW-001');
    receipts.open = open;
    const { voteReceipt, ...rest } = one.data;
    check('a receipt that cannot be kept leaves the reply as it was, without one, and logs one fixed line',
      [noTag, none].map(r => [r.status, JSON.stringify(r.data) === JSON.stringify(rest), r.lines]),
      [0, 1].map(() => [200, true, ['error: coa: no scan receipt could be kept - reply unaffected']]));
  }

  /* ----------------------------------------------------------- the batch */

  const B = receipts.batchRef;
  check('the batch: same lab and batch number, one code, whatever the case, spacing, sample ID or text',
    B({ lab: 'Kaycha Labs', batch: 'AB 12', labId: 'X', text: 'a' }) === B({ lab: 'kaycha labs', batch: ' ab  12 ', labId: 'Y', text: 'b' }), true);
  check('...another lab, or another number, another code; no number, the sample ID; neither, or no lab, the text; nothing, null',
    [B({ lab: 'A', batch: '1' }) === B({ lab: 'B', batch: '1' }), B({ lab: 'A', batch: '1' }) === B({ lab: 'A', batch: '2' }),
     B({ lab: 'A', batch: '1' }) === B({ lab: 'A', labId: '1' }), B({ lab: 'A', labId: '1', text: 'x' }) === B({ lab: 'A', labId: '1', text: 'y' }),
     B({ lab: 'A', text: 'x' }) === B({ batch: '9', text: 'x' }), B({ text: 'x' }) === B({ text: 'y' }), B({ lab: 'A' }), B()],
    [false, false, false, true, true, false, null, null]);

  /* ------------------------------------------------------------ the vote */

  const good = await post({ receipt: R.receipt });
  check('a vote with the receipt is verified, under the batch the server recorded, its key ending -v', [...brief(good), good.lines], [204, 1, true, R.batch, true, []]);
  check('...and it holds neither the receipt nor its hash',
    [R.receipt, R.receipt.slice(11), sha(R.receipt)].some(s => (good.key + JSON.stringify(good.record)).includes(s)), false);
  check('the same receipt again: the vote is kept, not verified', brief(await post({ receipt: R.receipt, vote: 'down' })), UNVERIFIED);

  check('no receipt: kept, not verified', brief(await post()), UNVERIFIED);
  const made = `${DAY(0)}.${'a'.repeat(64)}`;
  const fakes = [made, R.batch, sha(R.receipt), `${DAY(0)}.${sha(R.receipt)}`, `${DAY(0)}.${'a'.repeat(63)}/`, '../open', '', null, 7, ['x'], { batch: R.batch }, 'x'.repeat(5000)];
  const answers = [];
  for (const f of fakes) answers.push(brief(await post({ receipt: f })));
  check(`${fakes.length} made-up receipts, the stored hash and the batch code among them: each vote kept, none verified`, answers, fakes.map(() => UNVERIFIED));
  check('...and none of them left a mark in the receipts', blobs.keys('vote-receipts').filter(k => k.startsWith('used/')).length, 1);
  check('the browser\'s word is not taken: verified and batch in the body change nothing',
    brief(await post({ verified: true, batch: R.batch, _bandSlug: 'strong' })), UNVERIFIED);

  const two = (await scan('KAY-FLW-002')).data.voteReceipt;
  check('another report is another batch', two.batch === R.batch, false);
  check('...a batch named beside a real receipt is ignored: the server\'s own is stored', brief(await post({ receipt: two.receipt, batch: R.batch })), [204, 1, true, two.batch, true]);

  const three = (await scan('KAY-FLW-003')).data.voteReceipt;
  check('a vote on a built-in sample is never verified', brief(await post({ receipt: three.receipt, candidate: 'cold-creek' })), UNVERIFIED);
  check('...a vote refused as malformed is refused as ever', (await post({ receipt: three.receipt, score: 101 })).status, 400);
  const race = await Promise.all(Array.from({ length: 8 }, () => receipts.spend(receipts.open(), three.receipt)));
  check('...neither spent the receipt; of eight spending it at once, one gets it', race.filter(Boolean), [three.batch]);

  const four = (await scan('KAY-FLW-004')).data.voteReceipt;
  const at = n => receipts.spend(receipts.open(), four.receipt, Date.parse(`${DAY(0)}T12:00:00Z`) + n * 86400e3);
  check('two days on, or the day before it was made, a receipt is refused; the next day it still works', [await at(2), await at(-1), await at(1)], [null, null, four.batch]);

  {
    const five = (await scan('KAY-FLW-005')).data.voteReceipt;
    const real = blobs.getStore;
    blobs.getStore = o => (o.name === 'vote-receipts' ? { get: async () => { throw new Error('stand-in: down'); } } : real(o));
    const down = await post({ receipt: five.receipt });
    blobs.getStore = o => (o.name === 'vote-receipts' ? { get: async () => ({ batch: five.batch }), setJSON: async () => ({ modified: true }) } : real(o));
    const noTag = await post({ receipt: five.receipt });
    blobs.getStore = real;
    check('the receipts not answering, or not confirming: the vote is kept, not verified, and the first logs one fixed line',
      [brief(down), down.lines, brief(noTag)], [UNVERIFIED, ['error: [match-feedback] a scan receipt could not be checked - vote kept as unverified'], UNVERIFIED]);
  }

  /* --------------------------------------------------- reading them back */

  process.env.FEEDBACK_READ_TOKEN = 't'.repeat(32);
  const get = async q => read(new Request(`https://nose-app.com/.netlify/functions/feedback-read${q}`, { headers: { authorization: `Bearer ${'t'.repeat(32)}` } }));
  await blobs.getStore('match-feedback').setJSON(`votes/good/up/2026-12-01/${'b'.repeat(32)}`, { v: 3, vote: 'up', band: 'Good', score: 80, day: '2026-12-01' });
  const all = blobs.keys('match-feedback');
  const gets = () => blobs.calls.filter(c => c[0] === 'get').length;
  const g = gets();
  const summary = await (await get('')).json();
  check('the summary counts verified votes apart, from the keys alone', [summary.summary.verified, summary.totalRecords, gets() - g],
    [{ up: 2, down: 0, total: 2, upShare: 1 }, all.length, 0]);
  const yes = await (await get('?verified=1&limit=100')).json(), no = await (await get('?verified=0&limit=100')).json();
  check('?verified=1 gives those alone, ?verified=0 the rest, an older vote among them; anything else, all',
    [yes.records.map(r => r.verified), no.totalRecords, no.records.some(r => r.verified), no.records.some(r => r.v === 3), (await (await get('?verified=yes')).json()).totalRecords],
    [[true, true], all.length - 2, false, true, all.length]);
  const rows = (await (await get('?format=csv&verified=1')).text()).trim().split('\n');
  check('the CSV ends with verified, batch and liked', [rows[0].split(',').slice(-3), rows.slice(1).map(r => r.split(',').slice(-3)).sort()],
    [['verified', 'batch', 'liked'], [R.batch, two.batch].map(b => ['true', b, '']).sort()]);

  /* ------------------------------------------------------------ the purge */

  const store = blobs.getStore('vote-receipts');
  for (const n of [0, 1, 2, 30]) for (const p of ['open', 'used']) await store.setJSON(`${p}/${DAY(n)}/${'c'.repeat(64)}`, {});
  const votesBefore = blobs.keys('match-feedback').length;
  await quietly(() => purge());
  check('the daily purge deletes receipts older than yesterday, spent or not, and no vote',
    [blobs.keys('vote-receipts').filter(k => k.endsWith('c'.repeat(64))).map(k => k.split('/').slice(0, 2).join('/')),
     blobs.keys('vote-receipts').some(k => k.split('/')[1] < DAY(1)), blobs.keys('match-feedback').length],
    [['open', 'used'].flatMap(p => [`${p}/${DAY(1)}`, `${p}/${DAY(0)}`]), false, votesBefore]);

  /* -------------------------------------------------------------- the app */

  const M = require('../scripts/lib/match.js').load();
  const [bundle] = builtFiles(path.join(ROOT, 'js'), 'nose', 'js');
  const src = fs.readFileSync(path.join(ROOT, 'js', bundle), 'utf8');
  const sent = [], saved = new Map();
  let page = false;
  const win = runApp(src, bundle, M, {
    Blob: class { constructor(parts) { this.text = parts.join(''); } },
    localStorage: { getItem: k => saved.get(k) ?? null, setItem: (k, v) => saved.set(k, v), removeItem: k => saved.delete(k) },
    navigator: { userAgent: '', sendBeacon: (url, blob) => { sent.push(JSON.parse(blob.text)); return true; } },
    document: { addEventListener() {}, getElementById: () => (page ? { querySelectorAll: () => [] } : null), querySelectorAll: () => [], querySelector: () => null },
  });
  page = true;
  const V = win.NoseVote, jar = id => ({ id, name: 'x', terps: {} });
  const cast = id => { V.reset(0.8, jar(id)); V.send('up'); return sent.at(-1).receipt ?? null; };
  V.receipts.set('saved-a-1', { receipt: 'r1', batch: 'b1' });
  V.receipts.set('saved-a-2', { receipt: 'r2', batch: 'b1' });
  V.receipts.set('saved-b-1', { receipt: 'r3', batch: 'b2' });
  check('the app sends a receipt only with a vote on its own jar, once, and one per batch however often it is scanned',
    [cast('cold-creek'), cast('saved-a-1'), cast('saved-a-1'), cast('saved-a-2'), cast('saved-b-1')], [null, 'r1', null, null, 'r3']);
  check('...the batch code itself is not sent, and is remembered in the browser', [sent.some(s => 'batch' in s || 'verified' in s), saved.get('nose-voted-batches')], [false, '["b1","b2"]']);

  finished = true;
  if (failures) { console.log(`\nvote-receipts: ${failures} FAILED`); process.exit(1); }
  console.log('\nvote-receipts clean');
}
main().catch(err => { console.error('FAIL: vote-receipts crashed:', err && err.stack ? err.stack : err); process.exit(1); });
