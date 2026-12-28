#!/usr/bin/env node
'use strict';
/* NOSE - the daily inventory (netlify/functions/b2b-inventory.js and
 * lib/b2b-inventory.js), offline. PARSER-HANDOFF s14, "The daily inventory".
 *
 *   node test/b2b-inventory-test.js     -> "b2b-inventory clean", or FAIL lines and exit 1
 *
 * On PGlite with every migration, each statement run AS nose_b2b. Two stores
 * list the same batch ids and links. Every name and number is made up. */

for (const k of ['NOSE_DB_URL', 'NOSE_DB_ADMIN_URL', 'NOSE_B2B_DB_URL', 'B2B_ENABLED']) delete process.env[k];
const fs = require('fs');
const Module = require('module');
const path = require('path');
const { EventEmitter } = require('events');
const { ROOT, makeBlobs, loadFunctions, quietly } = require('./lib/functions-harness');

const LIB = path.join(ROOT, 'netlify/functions/lib');
let finished = false, failures = 0;
process.on('exit', code => { if (!finished && code === 0) { process.stderr.write('b2b-inventory: stopped before the last check - NOT clean\n'); process.exitCode = 1; } });
function check(label, actual, expected) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (!ok) failures++;
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${label}${ok ? '' : `\n        got  ${JSON.stringify(actual)}\n        want ${JSON.stringify(expected)}`}`);
}

let pglite = null, pgFails = null;
const pgLog = [];
class FakeClient extends EventEmitter {
  async connect() {}
  async query(sql, params) {
    pgLog.push({ sql, params });
    if (pgFails === sql) throw new Error('connect ECONNREFUSED 203.0.113.9:6543');
    await pglite.exec('set role nose_b2b');
    try { return await pglite.query(sql, params); } finally { await pglite.exec('reset role'); }
  }
  async end() {}
}
const FAKE_PG = path.join(ROOT, 'test', '.b2b-inventory-test-pg.js');
{ const m = new Module(FAKE_PG, module); m.filename = FAKE_PG; m.loaded = true; m.exports = { Client: FakeClient }; require.cache[FAKE_PG] = m; }
const resolve = Module._resolveFilename;
Module._resolveFilename = function (request, ...rest) { return request === 'pg' ? FAKE_PG : resolve.call(this, request, ...rest); };

const b2b = require(path.join(LIB, 'b2b-store.js'));
const inv = require(path.join(LIB, 'b2b-inventory.js'));
const admin = require(path.join(ROOT, 'scripts/b2b-store.js'));

const read = text => inv.readInventory(Buffer.from(text));
const refusal = text => read(text).refusal || null;
const link = id => `https://reports.example/${id}.pdf`;

async function main() {
  /* ============================================================ the file */

  const H = 'product_name,strain,batch,lab_report_link,in_stock,quantity';
  check('headings: any order, case, space or hyphen; a byte-order mark; strain and one of each pair may be left out',
    ['\uFEFFQuantity,Batch,Product Name\n1,B,P\n', 'product-name,LAB REPORT LINK,In Stock\nP,https://a.example/1,yes\n'].map(t => refusal(t)), [null, null]);
  check('no name, nothing to match by, nothing about stock, or a heading twice: the whole file refused',
    ['batch,quantity\n', 'product_name,quantity\n', 'product_name,batch\n', 'product_name,batch,Batch,quantity\n'].map(t => /^refused: /.test(refusal(t))), [true, true, true, true]);
  for (const col of ['units_sold', 'price', 'store_id', 'last sale date']) {
    check(`a "${col}" column refuses the file by name`, [refusal(`${H},${col}\n`).includes('outside the format'), refusal(`${H},${col}\n`).includes(`"${col}"`)], [true, true]);
  }
  check('a column about a person refuses the file, and says no row was read', ['customer', 'Patient ID', 'email'].map(c => /about a person.*none of its rows was read/.test(refusal(`${H},${c}\n"unclosed`))), [true, true, true]);
  check('semicolons, another encoding, an unclosed quote and an empty file are refused in words',
    [/semicolons/.test(refusal('product_name;batch;quantity\n')), /UTF-8/.test(inv.readInventory(Buffer.from([0x61, 0xff, 0x0a])).refusal), /never closed/.test(refusal('product_name,batch,quantity\n"P,B,1\n')), /empty/.test(refusal(''))],
    [true, true, true, true]);

  const stock = (inStock, quantity) => { const r = read(`product_name,batch,in_stock,quantity\nP,B,${inStock},"${quantity}"\n`).rows[0]; return r.problem ? 'refused' : r.inStock; };
  check('quantity: above zero is in, zero and below are out', ['1', '0.5', '1,200', '0', '0.0', '-3'].map(q => stock('', q)), [true, true, true, false, false, false]);
  check('...and what is not a number is refused, never guessed', ['ten', 'about 10', '12 g', '1,5', '-', '.', '1e3', 'NaN'].map(q => stock('', q)), Array(8).fill('refused'));
  check('in_stock: yes, no, true, false in any case; anything else refused', ['YES', 'True', 'no', 'FALSE', '12', 'maybe'].map(v => stock(v, '')), [true, true, false, false, 'refused', 'refused']);
  check('both given: in stock only when both say so; neither given: refused', [stock('yes', '4'), stock('yes', '0'), stock('no', '4'), stock('', '')], [true, false, false, 'refused']);

  /* ======================================================== the matching */

  const batch = (batchId, over = {}) => ({ batchId, coaUrl: link(batchId), inStock: false, readable: true, ...over });
  const plan = (text, batches) => inv.planStock(read(text).rows, batches);
  const M = 'product_name,strain,batch,lab_report_link,quantity\n';
  const inAfter = p => p.changes.filter(c => c.inStock).map(c => c.batchId);
  const reasons = p => p.unused.map(u => u.reason);
  check('by batch, letter case aside; by link when no batch is given, its # part aside',
    inAfter(plan(`${M}P,,lot-1,,1\nP,,,${link('LOT-2')}#page=2,1\n`, [batch('LOT-1'), batch('LOT-2'), batch('LOT-3')])), ['LOT-1', 'LOT-2']);
  check('never by product name or strain, even when they are the batch ID or link',
    [plan(`${M}LOT-1,LOT-1,NOPE,,1\n`, [batch('LOT-1')])].map(p => [p.matched, inAfter(p), reasons(p)])[0], [0, [], ['batch "NOPE" is not in your catalog']]);
  check('a batch not in the catalog is not rescued by its link', plan(`${M}P,,NOPE,${link('LOT-1')},1\n`, [batch('LOT-1')]).matched, 0);
  check('batch and link of two different batches: neither', [plan(`${M}P,,LOT-1,${link('LOT-2')},1\n`, [batch('LOT-1'), batch('LOT-2')])].map(p => [p.matched, /different batches/.test(reasons(p)[0])])[0], [0, true]);
  const shared = [batch('A1', { coaUrl: link('S') }), batch('A2', { coaUrl: link('S') })];
  check('a link on two batches needs the batch', [/more than one batch/.test(reasons(plan(`${M}P,,,${link('S')},1\n`, shared))[0]), inAfter(plan(`${M}P,,A2,${link('S')},1\n`, shared))], [true, ['A2']]);
  check('ids that differ only in case: the exact one, or neither', [inAfter(plan(`${M}P,,ab,,1\n`, [batch('AB'), batch('ab')])), plan(`${M}P,,Ab,,1\n`, [batch('AB'), batch('ab')]).matched], [['ab'], 0]);
  check('a batch a spreadsheet rounded says so', /rounded by a spreadsheet/.test(reasons(plan(`${M}P,,6.65004E+15,,1\n`, [batch('6650039866516120')]))[0]), true);
  check('one batch on several rows is in stock if any is, in either order',
    ['1\nP,,X,,0', '0\nP,,X,,1', '0\nP,,X,,0'].map(q => inAfter(plan(`${M}P,,X,,${q}\n`, [batch('X')])).length), [1, 1, 0]);
  const swept = plan(`${M}P,,KEEP,,2\nP,,BAD,,ten\n`, [batch('KEEP'), batch('BAD', { inStock: true }), batch('GONE', { inStock: true }), batch('OLD'), batch('NOPANEL', { readable: false })]);
  check('in stock afterwards: only what a usable row says; the rest that was in is swept, an old one left alone',
    [swept.changes, swept.counts], [[{ batchId: 'KEEP', inStock: true, listed: true }, { batchId: 'BAD', inStock: false, listed: false }, { batchId: 'GONE', inStock: false, listed: false }],
      { inStock: 1, readable: 1, cameIn: 1, wentOut: 2 }]);

  /* ======================================================== the endpoint */

  const { PGlite } = await import('@electric-sql/pglite');
  pglite = new PGlite();
  const MIGRATIONS = path.join(ROOT, 'supabase/migrations');
  for (const f of fs.readdirSync(MIGRATIONS).filter(f => f.endsWith('.sql')).sort()) await pglite.exec(fs.readFileSync(path.join(MIGRATIONS, f), 'utf8'));
  const rows = async (sql, params) => (await pglite.query(sql, params)).rows;
  const makeStore = async slug => {
    const lines = [];
    await admin.runCommand(admin.parseArgs(['create', slug, '--name', slug, '--origin', `https://${slug}.example`]), { db: { query: (s, p) => pglite.query(s, p) }, log: l => lines.push(String(l)) });
    const keys = lines.join('\n').match(/n[sp]k_[0-9a-f]{64}/g);
    return { slug, secret: keys.find(k => k.startsWith('nsk_')), public: keys.find(k => k.startsWith('npk_')), id: (await rows('select id::text as id from b2b.stores where slug = $1', [slug]))[0].id };
  };
  const A = await makeStore('shop-a'), B = await makeStore('shop-b');
  const sample = fs.readFileSync(path.join(ROOT, 'b2b/inventory/sample-inventory.csv'), 'utf8');
  const DEMO = JSON.parse(fs.readFileSync(path.join(ROOT, 'b2b/demo/test-store.json'), 'utf8')).batches;
  const listed = DEMO.map(b => ({ batch_id: b.batch_id, product_id: b.product_id, list_position: b.list_position, category: b.category, route: b.route, name: b.name, brand: b.brand,
    coa_url: link(b.batch_id), product_url: b.product_url, in_stock: b.in_stock, thc_percent: b.thc_percent, cbd_percent: b.cbd_percent }));
  const db = { query: (s, p) => pglite.query(s, p) };
  for (const s of [A, B]) {
    await b2b.upsertBatches(s.id, listed, { client: db });
    for (const b of DEMO.filter(b => b.usable === true)) {
      await b2b.upsertRead(s.id, b.batch_id, { usable: true, lab: b.lab, productClass: 'flower', terps: b.terps, totalTerpenes: b.total_terpenes }, { client: db, readUrl: link(b.batch_id) });
    }
  }
  await pglite.exec('update b2b.batches set first_listed_on = first_listed_on - 5, last_listed_on = last_listed_on - 3');
  const snapshot = async id => JSON.stringify([await rows('select xmin::text, to_jsonb(b) as r from b2b.batches b where store_id = $1 order by batch_id', [id]),
    await rows('select xmin::text, to_jsonb(r) as r from b2b.batch_reads r where store_id = $1 order by batch_id', [id])]);
  const apart = async id => rows(`select to_jsonb(b) - 'in_stock' - 'last_listed_on' as r from b2b.batches b where store_id = $1 order by batch_id`, [id]);
  const inStock = async id => (await rows('select batch_id from b2b.batches where store_id = $1 and in_stock order by batch_id', [id])).map(r => r.batch_id);

  const url = new URL('postgresql://db.inventory.example');
  url.username = 'nose_b2b.test'; url.password = 'not-a-real-password'; url.port = '6543'; url.pathname = '/postgres';
  process.env.NOSE_B2B_DB_URL = url.toString();
  const version = require(path.join(LIB, 'version.js'));
  const [handler, feed] = await loadFunctions(makeBlobs(), ['netlify/functions/b2b-inventory.js', 'netlify/functions/b2b-feed.js']);
  const logged = [];
  const post = async (body, { key = A.secret, query = '', method = 'POST', headers = {} } = {}) => {
    const init = { method, headers: { ...(key ? { authorization: `Bearer ${key}` } : {}), ...headers } };
    if (method === 'POST') init.body = body;
    const { value: res, lines } = await quietly(() => handler(new Request(`https://nose-app.com/.netlify/functions/b2b-inventory${query}`, init)));
    logged.push(...lines);
    const text = await res.text();
    let data = null; try { data = JSON.parse(text); } catch { /* plain */ }
    return { status: res.status, text, data, lines, acao: res.headers.get('access-control-allow-origin') };
  };
  const startA = await snapshot(A.id), startB = await snapshot(B.id);

  version.pin({ parserVersion: 'abc1234', extractorVersion: 'abc123456789', deployContext: 'production' });
  check('switched off: a plain 404, no statement made', [(await post(sample)).status, pgLog.length], [404, 0]);
  process.env.B2B_ENABLED = '1';
  check('anything but POST is a 405', (await post(null, { method: 'GET' })).status, 405);
  const faces = [];
  for (const key of [null, A.public, b2b.newKey('secret'), b2b.newKey('view'), `${A.secret} ${B.secret}`]) { const r = await post(sample, { key }); faces.push([r.status, r.text]); }
  check('no key, a public, unknown or view key, or two keys: one and the same 401', [new Set(faces.map(String)).size, faces[0][0]], [1, 401]);
  const queries = [];
  for (const query of ['?preview=0', '?preveiw=1', '?preview=1&store=shop-b', '?store=shop-b']) queries.push((await post(sample, { query })).status);
  check('a query other than ?preview=1 is refused, so a mistyped preview is never an import', queries, [400, 400, 400, 400]);
  check('over 4 MB is a 413, declared or counted', [(await post('x', { headers: { 'content-length': '4194305' } })).status, (await post(Buffer.alloc(4 * 1024 * 1024 + 1, 0x61))).status], [413, 413]);
  check('a refused file, and a file no row of which matches, are 422', [(await post('batch,quantity\n')).status, (await post('product_name,batch,quantity\nP,NOPE,3\n')).data.error, (await post('product_name,batch,quantity\nP,DB-1101,ten\n')).status], [422, 'refused', 422]);
  check('...after all of which neither store has changed by a byte', [await snapshot(A.id) === startA, await snapshot(B.id) === startB], [true, true]);

  const preview = await post(sample, { query: '?preview=1' });
  const EXPECT = { store: 'shop-a', received: 12, inStock: 7, readable: 7, cameIn: 1, wentOut: 22, unusedCount: 2, unused: [
    { row: 12, product: 'Rolling papers', reason: 'batch "ACC-0042" is not in your catalog' },
    { row: 13, product: 'Sunset Haze 3.5g', reason: 'quantity "about 10" is not a number' }] };
  check('the sample, previewed: what it would do, and nothing written', [preview.status, preview.data, await snapshot(A.id) === startA], [200, { saved: false, ...EXPECT }, true]);
  const others = await apart(A.id), reads = JSON.stringify(JSON.parse(await snapshot(A.id))[1]);
  const done = await post(sample);
  check('...then imported: the same figures', [done.status, done.data, done.acao], [200, { saved: true, ...EXPECT }, null]);
  const NOW_IN = ['DB-1101', 'DB-1102', 'DB-1104', 'DB-1106', 'DB-1107', 'DB-1120', 'DB-1130'];
  check('store A: exactly the batches the file says are in stock', await inStock(A.id), NOW_IN);
  check('...no other column, reading or row changed', [JSON.stringify(await apart(A.id)) === JSON.stringify(others), JSON.stringify(JSON.parse(await snapshot(A.id))[1]) === reads], [true, true]);
  check('...listed today: the batches a usable row names, in stock or not, and no other',
    (await rows(`select batch_id from b2b.batches where store_id = $1 and last_listed_on = (now() at time zone 'UTC')::date order by 1`, [A.id])).map(r => r.batch_id),
    [...NOW_IN, 'DB-1103', 'DB-1105'].sort());
  check('store B, with the same batches and links: not one row touched', await snapshot(B.id) === startB, true);
  const kept = JSON.stringify(await rows('select to_jsonb(b) as r from b2b.batches b'));
  const sent = pgLog.filter(q => q.sql === b2b.APPLY_STOCK_SQL).map(q => JSON.stringify(q.params)).join();
  check('no quantity, product name or strain from the file reaches the database', ['quantity', 'SFV OG 3.5g', 'Rolling papers', 'about 10'].filter(s => kept.includes(s) || sent.includes(s)), []);
  check('every statement of the inventory carries the key\'s own store id', pgLog.filter(q => q.sql === b2b.STOCK_SQL || q.sql === b2b.APPLY_STOCK_SQL).every(q => q.params[0] === A.id), true);
  const f = await (await feed(new Request(`https://nose-app.com/.netlify/functions/b2b-feed?key=${A.public}`, { headers: { origin: 'https://shop-a.example' } }))).json();
  check('the widget\'s feed says the same, the rest still there out of stock', [f.batches.filter(b => b.in_stock).map(b => b.batch_id).sort(), f.batches.length], [NOW_IN, DEMO.length]);

  /* a catalog's new batch between the read and the write */
  const before = await b2b.stockOf(A.id, { client: db });
  await b2b.upsertBatches(A.id, [{ ...listed[0], batch_id: 'NEW-1' }], { client: db });
  await b2b.applyStock(A.id, inv.planStock(read(sample).rows, before).changes, { client: db });
  check('a batch a catalog adds while a file is being matched is left in stock', (await inStock(A.id)).includes('NEW-1'), true);
  await b2b.applyStock(A.id, [{ batchId: 'not-a-batch', inStock: true, listed: true }], { client: db });
  check('a write naming no batch of the store adds none', (await rows(`select count(*)::int as n from b2b.batches where batch_id = 'not-a-batch'`))[0].n, 0);
  const many = await post(`product_name,batch,quantity\nP,DB-1101,1\n${'P,NOPE,1\n'.repeat(700)}`, { query: '?preview=1' });
  check('at most 500 rows are spelled out, all are counted', [many.data.unusedCount, many.data.unused.length], [700, 500]);

  check('nothing logged so far', logged, []);
  for (const sql of [b2b.SECRET_KEY_SQL, b2b.STOCK_SQL, b2b.APPLY_STOCK_SQL]) {
    pgFails = sql;
    const r = await post(sample);
    check('the database not answering: 503, one fixed line, no address in either', [r.status, r.lines, /203\.0|ECONN/.test(r.text)], [503, ['error: b2b-inventory: not confirmed - the database did not answer'], false]);
  }
  pgFails = null;

  /* ============================================================ the words */

  const { effectWords } = require('./b2b-strings-test.js');
  check('no word about effects in the page, the script, the function or the format',
    ['b2b/inventory/index.html', 'b2b/inventory/sample-inventory.csv', 'docs/B2B-INVENTORY-FORMAT.md', 'netlify/functions/b2b-inventory.js', 'netlify/functions/lib/b2b-inventory.js'].flatMap(p => effectWords(fs.readFileSync(path.join(ROOT, p), 'utf8'))), []);

  finished = true;
  if (failures) { console.log(`b2b-inventory: ${failures} FAILED`); process.exit(1); }
  console.log('b2b-inventory clean');
}
main().catch(e => { console.error('b2b-inventory-test threw:', e && e.stack); process.exit(1); });
