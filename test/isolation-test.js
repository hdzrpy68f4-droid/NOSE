#!/usr/bin/env node
'use strict';
/* NOSE - can one dispensary, or one account, reach another's data? The
 * authorization boundaries, offline. PARSER-HANDOFF s14.
 *
 *   node test/isolation-test.js             -> "isolation clean", or FAIL lines and exit 1
 *   node test/isolation-test.js --verbose   every check by name
 *
 * The real handlers, on PGlite with every migration: b2b-catalog, b2b-inventory, b2b-feed,
 * b2b-menu, b2b-vote, b2b-status, b2b-read-scheduled, scripts/b2b-store.js (delete-store,
 * rotate-keys, revoke), auth-login, auth-me, auth-logout, palate-sync and
 * account-delete. pg is stood in for (every statement runs AS nose_b2b),
 * @netlify/blobs too, and fetch answers only a made-up Supabase. Opening a
 * socket fails the run.
 *
 * Two stores, "rose" (A) and "rose-city" (B), list the SAME batch_id and
 * product_id values; everything else of B's is marked, so a leak shows. Two
 * accounts, where the second's user id begins with the whole of the first's.
 *
 * Every refusal is paired with the same call succeeding with one thing
 * changed, so a broken harness fails rather than passes.
 *
 * Not covered here: Supabase's own API roles (PGlite has none), a real login
 * as either database role (SET ROLE stands in), Netlify's cache and routing.
 * No key is written in this file: every one is made when the test runs.
 */

for (const k of ['NOSE_DB_URL', 'NOSE_DB_ADMIN_URL', 'NOSE_B2B_DB_URL', 'B2B_ENABLED', 'B2B_VOTE_DAILY_CAP',
                 'NETLIFY_SITE_ID', 'NETLIFY_AUTH_TOKEN', 'NETLIFY_BLOBS_CONTEXT', 'SUPABASE_PUBLISHABLE_KEY',
                 'NOSE_THROTTLE_SECRET']) delete process.env[k];
process.env.SUPABASE_URL = 'https://supabase.test/';
process.env.SUPABASE_SERVICE_KEY = 'service-key-for-the-test';

const crypto = require('crypto');
const fs = require('fs');
const Module = require('module');
const net = require('net');
const path = require('path');
const { EventEmitter } = require('events');
const { ROOT, makeBlobs, loadFunctions, quietly } = require('./lib/functions-harness');

const LIB = path.join(ROOT, 'netlify/functions/lib');
const MIGRATIONS = path.join(ROOT, 'supabase/migrations');
const VERBOSE = process.argv.includes('--verbose');

let finished = false;
process.on('exit', code => {
  if (!finished && code === 0) { process.stderr.write('isolation: stopped before the last check - NOT clean\n'); process.exitCode = 1; }
});
let checks = 0;
let failures = 0;
function check(label, actual, expected) {
  checks++;
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (!ok) failures++;
  if (!ok) console.log(`FAIL  ${label}\n        got  ${JSON.stringify(actual)}\n        want ${JSON.stringify(expected)}`);
  else if (VERBOSE) console.log(`ok    ${label}`);
}

/* ------------------------------------------------------------- stand-ins */

const sockets = [];
net.Socket.prototype.connect = function () { sockets.push('connect'); throw new Error('isolation-test: no network'); };

let pglite = null;
async function asRole(role, fn) {
  await pglite.exec(`set role ${role}`);
  try { return await fn(); } finally { await pglite.exec('reset role'); }
}
class FakeClient extends EventEmitter {
  async connect() {}
  async query(sql, params) { return asRole('nose_b2b', () => pglite.query(sql, params)); }
  async end() {}
}
const blobs = makeBlobs();
/* lib/b2b-votes.js reaches Blobs by require(), the functions by import: both
   get the one stand-in. */
function install(name, exports) {
  const file = path.join(ROOT, 'test', name);
  const m = new Module(file, module);
  m.filename = file; m.loaded = true; m.exports = exports;
  require.cache[file] = m;
  return file;
}
const FAKES = {
  pg: install('.isolation-test-pg.js', { Client: FakeClient }),
  '@netlify/blobs': install('.isolation-test-blobs.js', { getStore: o => blobs.getStore(o) })
};
const resolve = Module._resolveFilename;
Module._resolveFilename = function (request, ...rest) {
  return Object.prototype.hasOwnProperty.call(FAKES, request) ? FAKES[request] : resolve.call(this, request, ...rest);
};

/* Supabase's auth API: the routes these functions call. */
const supa = { users: new Map(), calls: [], strays: [] };
const reply = (status, data) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
const userById = id => [...supa.users.values()].find(u => u.id === id);
globalThis.fetch = async (url, init = {}) => {
  const u = new URL(String(url));
  if (u.host !== 'supabase.test') { supa.strays.push(u.host); throw new Error('isolation-test: no network'); }
  const method = init.method || 'GET';
  const p = u.pathname.replace(/^\/auth\/v1/, '') + u.search;
  supa.calls.push(`${method} ${p}`);
  if (method === 'POST' && p === '/token?grant_type=password') {
    const body = JSON.parse(init.body);
    const user = supa.users.get(body.email);
    if (!user || user.password !== body.password) return reply(400, { error_code: 'invalid_credentials' });
    return reply(200, { access_token: 'made-up-token', user: { id: user.id, email: user.email } });
  }
  const m = /^\/admin\/users\/([^/?]+)$/.exec(p);
  const user = m && userById(decodeURIComponent(m[1]));
  if (user && method === 'GET') return reply(200, { id: user.id, email: user.email, user_metadata: {}, app_metadata: {}, created_at: '2026-01-02T03:04:05.000Z' });
  if (user && method === 'DELETE') { supa.users.delete(user.email); return reply(200, {}); }
  return reply(404, { msg: 'stand-in: no such route' });
};

/* A fake address for NOSE_B2B_DB_URL, built so that no password-bearing URL is
   written in this file (check-published.js refuses one in git). */
function fakeB2bUrl() {
  const u = new URL('postgresql://db.isolation.example');
  u.username = 'nose_b2b.test'; u.password = 'not-a-real-password'; u.port = '6543'; u.pathname = '/postgres';
  return u.toString();
}

async function main() {
  const { PGlite } = await import('@electric-sql/pglite');
  pglite = new PGlite();
  for (const f of fs.readdirSync(MIGRATIONS).filter(f => f.endsWith('.sql')).sort()) {
    await pglite.exec(fs.readFileSync(path.join(MIGRATIONS, f), 'utf8'));
  }
  const rows = async (sql, params) => (await pglite.query(sql, params)).rows;

  require(path.join(LIB, 'version.js')).pin({ deployContext: 'production', parserVersion: 'test', extractorVersion: 'test' });
  const b2b = require(path.join(LIB, 'b2b-store.js'));
  const votesLib = require(path.join(LIB, 'b2b-votes.js'));
  const admin = require(path.join(ROOT, 'scripts/b2b-store.js'));
  process.env.NOSE_B2B_DB_URL = fakeB2bUrl();
  process.env.B2B_ENABLED = '1';

  const [catalog, inventory, feed, menu, vote, status, scheduled, login, me, logout, palate, accountDelete] = await loadFunctions(blobs, [
    'netlify/functions/b2b-catalog.js', 'netlify/functions/b2b-inventory.js', 'netlify/functions/b2b-feed.js', 'netlify/functions/b2b-menu.js', 'netlify/functions/b2b-vote.js',
    'netlify/functions/b2b-status.js', 'netlify/functions/b2b-read-scheduled.js', 'netlify/functions/auth-login.js',
    'netlify/functions/auth-me.js', 'netlify/functions/auth-logout.js', 'netlify/functions/palate-sync.js',
    'netlify/functions/account-delete.js']);

  /* ---------------------------------------------------------- the drivers */

  const logged = [];
  const refusals = [];       // every dispensary reply that was not 2xx
  async function send(handler, url, init) {
    const { value: res, lines } = await quietly(() => handler(new Request(url, init)));
    logged.push(...lines);
    const text = await res.text();
    let data = null;
    try { data = JSON.parse(text); } catch { /* plain or empty */ }
    return { status: res.status, text, data, headers: Object.fromEntries(res.headers),
             acao: res.headers.get('access-control-allow-origin'), cookie: res.headers.get('set-cookie') };
  }
  const dispensary = async (handler, url, init) => {
    const r = await send(handler, url, init);
    if (r.status >= 300) refusals.push(r);
    return r;
  };
  const FN = 'https://nose-app.com/.netlify/functions/';
  const upload = (key, csv, { query = '', headers = {} } = {}) => dispensary(catalog, `${FN}b2b-catalog${query}`, {
    method: 'POST', body: csv,
    headers: { 'content-type': 'text/csv; charset=utf-8', ...(key === null ? {} : { authorization: `Bearer ${key}` }), ...headers }
  });
  const sendStock = (key, ids, { headers = {} } = {}) => dispensary(inventory, `${FN}b2b-inventory`, {
    method: 'POST', body: `product_name,batch,lab_report_link,quantity\n${ids.map(id => `x,${id},1`).join('\n')}\n`,
    headers: { authorization: `Bearer ${key}`, ...headers }
  });
  const getFeed = (key, origin, { query = `?key=${key}`, method = 'GET' } = {}) =>
    dispensary(feed, `${FN}b2b-feed${query}`, { method, headers: origin === null ? {} : { origin } });
  const getMenu = (query, { method = 'GET', headers = {} } = {}) => dispensary(menu, `${FN}b2b-menu${query}`, { method, headers });
  const sendVote = (key, origin, candidate, { extra = {}, method = 'POST' } = {}) => dispensary(vote, `${FN}b2b-vote`, {
    method,
    headers: { 'content-type': 'text/plain;charset=UTF-8', ...(origin === null ? {} : { origin }) },
    ...(method === 'POST' ? { body: JSON.stringify({ key, candidate, score: 80, band: 'Good', palateSize: 2, vote: 'up', ...extra }) } : {})
  });

  /* ------------------------------------------------------------ two stores */

  const adminDb = { query: (sql, params) => pglite.query(sql, params) };
  const voteStore = () => votesLib.open({ siteID: 'site-of-the-test', token: 'token-of-the-test' });
  const adminCmd = async (argv, db = adminDb) => {
    const lines = [];
    const r = await admin.runCommand(admin.parseArgs(argv), { db, votes: voteStore(), log: l => lines.push(String(l)) });
    const keys = lines.join('\n').match(/n[sp]k_[0-9a-f]{64}/g) || [];
    return { r, secret: keys.find(k => k.startsWith('nsk_')), public: keys.find(k => k.startsWith('npk_')) };
  };

  const SLUG_A = 'rose', SLUG_B = 'rose-city';
  const ORIGIN_A = 'https://a.example.com', ORIGIN_B = 'https://b.example.com';
  const A = await adminCmd(['create', SLUG_A, '--name', 'Alpha Shop', '--origin', ORIGIN_A]);
  const B = await adminCmd(['create', SLUG_B, '--name', 'Bravo Shop', '--origin', ORIGIN_B]);
  const idOf = async slug => (await rows('select id::text as id from b2b.stores where slug = $1', [slug]))[0].id;
  const idA = await idOf(SLUG_A), idB = await idOf(SLUG_B);
  const ALL_KEYS = [A.secret, A.public, B.secret, B.public];

  const MARK = { alpha: { thc: '11.11', cbd: '0.11', origin: ORIGIN_A }, bravo: { thc: '22.22', cbd: '0.22', origin: ORIGIN_B } };
  const HEADER = 'product_id,batch_id,category,route,name,brand,coa_url,in_stock,product_url,thc_percent,cbd_percent';
  const linkOf = (who, name) => `https://reports.example.org/${who}/${name}.pdf`;
  const line = (who, batch, product, { link = batch, name = batch } = {}) =>
    [product, batch, 'flower', 'smoking', `${who} name ${name}`, `${who} brand`, linkOf(who, link), 'yes',
     `${MARK[who].origin}/${who}/${product}`, MARK[who].thc, MARK[who].cbd].join(',');
  const csvOf = lines => `${HEADER}\n${lines.join('\n')}\n`;

  const seed = [
    await upload(A.secret, csvOf([line('alpha', 'LOT-1', 'SKU-1'), line('alpha', 'LOT-2', 'SKU-2'), line('alpha', 'LOT-A', 'SKU-A')])),
    await upload(B.secret, csvOf([line('bravo', 'LOT-1', 'SKU-1'), line('bravo', 'LOT-2', 'SKU-2'), line('bravo', 'LOT-B', 'SKU-B')]))
  ];
  check('control: each store uploads its own catalog, sharing batch and product ids',
    seed.map(r => [r.status, r.data && r.data.upserted]), [[200, 3], [200, 3]]);

  /* ------------------------------------------- 6. the scheduled reader */

  let clock = Date.now();
  const asked = [];
  const runReader = async () => {
    asked.length = 0;
    const { lines } = await quietly(() => scheduled(new Request('https://nose.test/'), {}, {
      now: () => clock,
      wait: async ms => { clock += ms; },
      fetch: async url => { asked.push(url.href); return { buffer: Buffer.from(url.href), finalUrl: url }; },
      extract: async buffer => buffer.toString().padEnd(300, ' '),
      /* The reading says which link it was made from. */
      parse: text => {
        const [, who, name] = /example\.org\/(\w+)\/([\w-]+)\.pdf/.exec(text);
        const total = who === 'alpha' ? 1.111 : 2.222;
        return { usable: true, lab: `${who} lab ${name}`, productClass: 'flower', totalTerpenes: total,
                 terps: who === 'alpha' ? { limonene: total } : { myrcene: total },
                 harvestOn: who === 'alpha' ? '2026-01-11' : '2026-02-22', rejectReasons: [], warnings: [] };
      }
    }));
    logged.push(...lines);
    return [...asked].sort();
  };
  const readings = () => rows(`select s.slug, r.batch_id, r.read_url, r.lab from b2b.batch_reads r
                                 join b2b.stores s on s.id = r.store_id order by s.slug, r.batch_id collate "C"`);
  const expected = (slug, who, batch, link = batch) => ({ slug, batch_id: batch, read_url: linkOf(who, link), lab: `${who} lab ${link}` });
  check('the reader fetches each store\'s own link, the same batch_id twice over', await runReader(),
    [linkOf('alpha', 'LOT-1'), linkOf('alpha', 'LOT-2'), linkOf('alpha', 'LOT-A'),
     linkOf('bravo', 'LOT-1'), linkOf('bravo', 'LOT-2'), linkOf('bravo', 'LOT-B')]);
  check('...and writes each reading to the store that listed that link, no other', await readings(), [
    expected(SLUG_A, 'alpha', 'LOT-1'), expected(SLUG_A, 'alpha', 'LOT-2'), expected(SLUG_A, 'alpha', 'LOT-A'),
    expected(SLUG_B, 'bravo', 'LOT-1'), expected(SLUG_B, 'bravo', 'LOT-2'), expected(SLUG_B, 'bravo', 'LOT-B')]);

  /* B's days are moved back one, so that a write reaching B today would show;
     xmin and ctid show a row rewritten with the same values. */
  await pglite.query('update b2b.batches set first_listed_on = first_listed_on - 1, last_listed_on = last_listed_on - 1 where store_id = $1', [idB]);
  await pglite.query('update b2b.batch_reads set read_on = read_on - 1 where store_id = $1', [idB]);
  const snapshot = async id => {
    const out = {};
    for (const [t, col] of [['stores', 'id'], ['store_keys', 'store_id'], ['batches', 'store_id'], ['batch_reads', 'store_id']]) {
      out[t] = await rows(`select t.xmin::text as xmin, t.ctid::text as ctid, to_jsonb(t)::text as row from b2b.${t} t where t.${col} = $1 order by 3`, [id]);
    }
    return out;
  };
  const B_AT_START = await snapshot(idB);
  const bUntouched = async label => check(`B unchanged, every row of it: ${label}`, await snapshot(idB), B_AT_START);
  check('control: the snapshot of B holds its store, two keys, three batches and three readings',
    Object.values(B_AT_START).map(v => v.length), [1, 2, 3, 3]);

  const output = { usable: true, lab: 'crossed', productClass: 'flower', terps: { linalool: 3 }, totalTerpenes: 3 };
  const A_BEFORE = await snapshot(idA);
  const crossed = [
    await b2b.upsertRead(idA, 'LOT-1', output, { readUrl: linkOf('bravo', 'LOT-1') }),
    await b2b.upsertUnfetched(idA, 'LOT-1', linkOf('bravo', 'LOT-1'), 'x')
  ];
  check('a reading of B\'s link is not written to A\'s batch of the same id', [crossed.map(w => w.written), await snapshot(idA)], [[false, false], A_BEFORE]);
  await bUntouched('after that');

  /* ------------------------------------------- 1. A's upload stays A's */

  const aFile = [line('alpha', 'LOT-1', 'SKU-1', { link: 'LOT-1-v2', name: 'LOT-1 again' }),
                 line('alpha', 'LOT-A', 'SKU-A'), line('alpha', 'LOT-B', 'SKU-A2')];
  for (const column of ['store_id', 'store', 'slug', 'store_slug']) {
    const value = column === 'store_id' ? idB : SLUG_B;
    const r = await upload(A.secret, `${HEADER},${column}\n${aFile.map(l => `${l},${value}`).join('\n')}\n`);
    check(`a "${column}" column naming B: the whole file refused, neither store touched`,
      [r.status, /outside the format/.test(r.text), JSON.stringify(await snapshot(idA)) === JSON.stringify(A_BEFORE)], [422, true, true]);
    await bUntouched(`after the "${column}" column`);
  }
  const ragged = await upload(A.secret, csvOf(aFile.map(l => `${l},${idB}`)));
  check('an extra value on every row naming B: every row refused, A untouched', [ragged.status, await snapshot(idA)], [422, A_BEFORE]);
  await bUntouched('after the extra values');

  const done = await upload(A.secret, csvOf(aFile), {
    query: `?store=${SLUG_B}&store_id=${idB}&slug=${SLUG_B}`,
    headers: { 'x-store-id': idB, 'x-nose-store': SLUG_B, origin: ORIGIN_B }
  });
  check('control: A\'s upload lands - LOT-1 changed, LOT-B added, LOT-2 swept out of stock - whatever query and headers name B',
    [done.status, done.data, done.acao],
    [200, { received: 3, upserted: 3, markedOutOfStock: 1, refused: [] }, null]);
  const stock = async id => Object.fromEntries((await rows('select batch_id, in_stock from b2b.batches where store_id = $1 order by batch_id collate "C"', [id]))
    .map(r => [r.batch_id, r.in_stock]));
  check('...the sweep took A\'s LOT-2 and left B\'s LOT-2 and B-only LOT-B in stock', [await stock(idA), await stock(idB)],
    [{ 'LOT-1': true, 'LOT-2': false, 'LOT-A': true, 'LOT-B': true }, { 'LOT-1': true, 'LOT-2': true, 'LOT-B': true }]);
  await bUntouched('after A\'s upload');
  /* The daily inventory, 2026-12-28: a sweep, a link of B's, then A as it was. */
  const swept = await sendStock(A.secret, ['LOT-1,'], { headers: { 'x-store-id': idB, 'x-nose-store': SLUG_B, origin: ORIGIN_B } });
  check('A\'s inventory sweeps A\'s stock alone, whatever its headers name', [swept.status, swept.data.store, swept.acao, await stock(idA)],
    [200, SLUG_A, null, { 'LOT-1': true, 'LOT-2': false, 'LOT-A': false, 'LOT-B': false }]);
  await bUntouched('after A\'s inventory');
  const crossLink = await sendStock(A.secret, [`,${linkOf('bravo', 'LOT-1')}`]);
  check('...a link only B\'s catalog has matches nothing', [crossLink.status, crossLink.data.unused[0].reason], [422, 'the lab report link is not in your catalog']);
  check('...and A\'s stock put back', [(await sendStock(A.secret, ['LOT-1,', 'LOT-A,', 'LOT-B,'])).status, await stock(idA)],
    [200, { 'LOT-1': true, 'LOT-2': false, 'LOT-A': true, 'LOT-B': true }]);
  await bUntouched('after both');
  check('the next run reads only A\'s two new links', await runReader(), [linkOf('alpha', 'LOT-1-v2'), linkOf('alpha', 'LOT-B')]);
  check('...into A\'s rows', (await readings()).filter(r => r.slug === SLUG_A), [
    expected(SLUG_A, 'alpha', 'LOT-1', 'LOT-1-v2'), expected(SLUG_A, 'alpha', 'LOT-2'), expected(SLUG_A, 'alpha', 'LOT-A'),
    expected(SLUG_A, 'alpha', 'LOT-B')]);
  await bUntouched('after the reader read A\'s');

  /* ------------------------------------------- 2. the feed is the key's */

  const feedA = await getFeed(A.public, ORIGIN_A);
  const feedB = await getFeed(B.public, ORIGIN_B);
  check('control: each public key gets a feed from its own origin, that origin echoed with Vary',
    [[feedA.status, feedA.acao, feedA.headers.vary], [feedB.status, feedB.acao, feedB.headers.vary]],
    [[200, ORIGIN_A, 'Origin'], [200, ORIGIN_B, 'Origin']]);
  check('A\'s feed holds A\'s four batches and no other', feedA.data.batches.map(x => x.batch_id).sort(), ['LOT-1', 'LOT-2', 'LOT-A', 'LOT-B']);
  check('...every one with A\'s name, brand, page, percents, lab and terpenes',
    feedA.data.batches.filter(x => !(x.name.startsWith('alpha ') && x.brand === 'alpha brand' && x.product_url.startsWith(ORIGIN_A) &&
      x.thc_percent === 11.11 && x.cbd_percent === 0.11 && x.lab.startsWith('alpha lab') && JSON.stringify(x.terps) === '{"limonene":1.111}')), []);
  const B_MARKS = ['bravo', 'b.example.com', '22.22', '2.222', '0.22', 'myrcene', '2026-02-22', 'SKU-B'];
  check('control: those marks of B are all in B\'s own feed', B_MARKS.filter(m => !feedB.text.includes(m)), []);
  check('...and none is in A\'s', B_MARKS.filter(m => feedA.text.includes(m)), []);
  const hashes = (await rows('select key_sha256 from b2b.store_keys')).map(r => r.key_sha256);
  /* Budtender mode's menu: the same key, the same batches, only those in stock. */
  const menuA = await getMenu(`?key=${A.public}`), menuB = await getMenu(`?key=${B.public}`);
  check('the menu: each store\'s name and its batches in stock, as its feed gives them, no CORS header, 60 seconds',
    [[menuA, feedA], [menuB, feedB]].map(([m, f]) => [m.status, m.acao, m.headers['cache-control'], m.data.name, Object.keys(m.data),
      JSON.stringify(m.data.batches) === JSON.stringify(f.data.batches.filter(x => x.in_stock))]),
    [[200, null, 'public, max-age=60', 'Alpha Shop', ['name', 'batches'], true], [200, null, 'public, max-age=60', 'Bravo Shop', ['name', 'batches'], true]]);
  check('...A\'s sold-out LOT-2 is not in it, and none of B\'s marks', [menuA.data.batches.map(x => x.batch_id).sort(), B_MARKS.filter(m => menuA.text.includes(m)), menuA.text.includes('Bravo')],
    [['LOT-1', 'LOT-A', 'LOT-B'], [], false]);
  check('...it takes one public key and nothing else', [
    (await getMenu('')).status, (await getMenu(`?key=${A.secret}`)).status, (await getMenu(`?key=${A.public}&key=${B.public}`)).status,
    (await getMenu(`?key=${A.public}&picks=citrus`)).status, (await getMenu(`?key=${b2b.newKey('public')}`)).status, (await getMenu(`?key=${A.public}`, { method: 'POST' })).status],
    [400, 400, 400, 400, 403, 405]);
  delete process.env.B2B_ENABLED;
  check('...and with B2B switched off it is a plain 404', await quietly(async () => { const r = await menu(new Request(`${FN}b2b-menu?key=${A.public}`)); return [r.status, await r.text()]; }).then(r => r.value), [404, 'Not Found']);
  process.env.B2B_ENABLED = '1';

  for (const [who, f] of [['A', feedA], ['B', feedB]]) {
    check(`${who}'s feed carries no lab-report link and no key or key hash`,
      [/coa_url|read_url|reports\.example\.org|n[sp]k_/.test(f.text), [...ALL_KEYS.map(k => k.slice(4)), ...hashes].filter(s => f.text.includes(s.slice(0, 12)))],
      [false, []]);
    check(`...and only these fields`, [Object.keys(f.data), Object.keys(f.data.store).sort(), [...new Set(f.data.batches.flatMap(x => Object.keys(x)))].sort()],
      [['store', 'batches'], ['guardrail_cbd_points', 'guardrail_thc_points', 'window_months'],
       ['batch_id', 'brand', 'category', 'cbd_percent', 'harvest_on', 'in_stock', 'lab', 'list_position', 'name', 'product_id',
        'product_url', 'report_on', 'route', 'terps', 'tested_on', 'thc_percent', 'total_terpenes', 'usable']]);
  }
  for (const [what, query] of [['a store parameter', `?key=${A.public}&store=${SLUG_B}`], ['two keys', `?key=${A.public}&key=${B.public}`]]) {
    const r = await getFeed(A.public, ORIGIN_A, { query });
    check(`the feed takes one key and nothing else: ${what} is a 400`, [r.status, r.acao, r.data.batches], [400, null, undefined]);
  }

  /* ------------------------------------------- 4. the origin rule */

  const votesIn = () => blobs.keys('b2b-votes');
  const okVote = await sendVote(A.public, ORIGIN_A, 'SKU-1');
  check('control: A\'s key from A\'s origin votes', [okVote.status, okVote.acao, votesIn().length], [204, ORIGIN_A, 1]);
  const kept = votesIn();
  const BAD_ORIGINS = [ORIGIN_B, null, 'null', '*', 'https://a.example.com.evil.com', 'https://a.example.com/', 'HTTPS://A.EXAMPLE.COM',
    'https://A.example.com', 'http://a.example.com', 'https://a.example.com:443', 'https://a.example.com:8443',
    'https://sub.a.example.com', 'https://a.example.co', 'https://evil-a.example.com', `${ORIGIN_A}, ${ORIGIN_B}`];
  for (const origin of BAD_ORIGINS) {
    const f = await getFeed(A.public, origin);
    const v = await sendVote(A.public, origin, 'SKU-1');
    check(`Origin ${JSON.stringify(origin)}: A's feed and vote 403, no CORS header, no data, no vote kept`,
      [f.status, f.acao, f.data && f.data.batches, v.status, v.acao, votesIn()], [403, null, undefined, 403, null, kept]);
  }
  const mirrored = [await getFeed(B.public, ORIGIN_A), await sendVote(B.public, ORIGIN_A, 'SKU-1')];
  check('...nor does B\'s key work from A\'s origin', [mirrored.map(r => [r.status, r.acao]), votesIn()], [[[403, null], [403, null]], kept]);
  const preflight = [await getFeed(A.public, ORIGIN_A, { method: 'OPTIONS' }), await sendVote(A.public, ORIGIN_A, 'SKU-1', { method: 'OPTIONS' })];
  check('...no preflight is answered', preflight.map(r => [r.status, r.acao]), [[405, null], [405, null]]);

  /* ------------------------------------------- 5. where a vote goes */

  const under = slug => votesIn().filter(k => k.startsWith(`votes/${slug}/`));
  check('an accepted vote is stored under votes/<A\'s slug>/ and nowhere else', [under(SLUG_A).length, votesIn().length], [1, 1]);
  const foreign = await sendVote(A.public, ORIGIN_A, 'SKU-B');
  check('A\'s key voting on a product only B lists: refused, nothing kept',
    [foreign.status, foreign.data, foreign.acao, votesIn()], [400, { error: 'rejected', reason: 'bad-candidate' }, null, kept]);
  const named = [];
  for (const extra of [{ slug: SLUG_B }, { store: SLUG_B }, { store_id: idB }]) named.push((await sendVote(A.public, ORIGIN_A, 'SKU-1', { extra })).data);
  check('...and a vote naming a store in its body is refused', [named, votesIn()], [Array(3).fill({ error: 'rejected', reason: 'unknown-field' }), kept]);
  const bVotes = [];
  for (const c of ['SKU-B', 'SKU-1', 'SKU-2']) bVotes.push((await sendVote(B.public, ORIGIN_B, c)).status);
  check('control: B\'s key votes on that product and two shared ones, all under B\'s slug',
    [bVotes, under(SLUG_B).length, under(SLUG_A).length], [[204, 204, 204], 3, 1]);
  process.env.B2B_VOTE_DAILY_CAP = '3';
  await sendVote(A.public, ORIGIN_A, 'SKU-A');
  await sendVote(B.public, ORIGIN_B, 'SKU-B');
  delete process.env.B2B_VOTE_DAILY_CAP;
  const noRecord = k => !k.includes('/capped/');
  check('the daily cap is each store\'s own: B full at 3 does not count against A, though A\'s slug begins B\'s',
    [under(SLUG_A).filter(noRecord).length, under(SLUG_B).filter(noRecord).length], [2, 3]);
  check('...and B\'s day is the one recorded as at its cap, under B\'s own slug only',
    [under(SLUG_A).filter(k => !noRecord(k)), under(SLUG_B).filter(k => !noRecord(k)).length], [[], 1]);
  check('a slug cannot be written so as to reach outside its folder', ['', 'rose/', 'rose/..', 'rose%', 'Rose'].map(s => {
    try { return votesLib.storePrefix(s); } catch (e) { return 'refused'; }
  }), Array(5).fill('refused'));
  await bUntouched('after the feeds and votes');

  /* ------------------------------------------- 8. the public status */

  const askStatus = (query = '') => send(status, `${FN}b2b-status${query}`, {});
  const fresh = await askStatus(`?store=${SLUG_B}`);
  check('b2b-status answers {stale} and nothing else, a query naming a store ignored',
    [fresh.status, fresh.text, Object.keys(fresh.headers).sort()], [200, '{"stale":false}', ['cache-control', 'content-type']]);
  const record = blobs.stores.get('b2b-status').get('catalog');
  record.text = JSON.stringify({ ...JSON.parse(record.text), stores: [SLUG_A, SLUG_B], count: 2, note: 'bravo' });
  check('...nothing else in the kept record is passed on', (await askStatus()).text, '{"stale":false}');
  record.text = JSON.stringify({ ranAt: new Date().toISOString(), stale: true, stores: [SLUG_B] });
  const old = await askStatus();
  check('...and a stale catalog does not say whose', [old.status, old.text], [503, '{"stale":true}']);

  /* ------------------------------------------- 3. keys */

  const CSV = csvOf(aFile);
  const A_NOW = await snapshot(idA);
  const unchanged = async () => JSON.stringify(await snapshot(idA)) === JSON.stringify(A_NOW);
  const face = r => [r.status, r.text, r.headers];
  const neverIssued = await upload(b2b.newKey('secret'), CSV);
  check('an unknown secret key on upload is a 401', [neverIssued.status, neverIssued.acao], [401, null]);
  const wrongOnUpload = {
    'A\'s public key': A.public,
    'A\'s public key renamed nsk_': `nsk_${A.public.slice(4)}`,
    'the stored hash of A\'s secret key': `nsk_${b2b.keyHash(A.secret)}`,
    'no key': null,
    'two keys': `${A.secret} ${B.secret}`
  };
  for (const [what, key] of Object.entries(wrongOnUpload)) {
    check(`upload with ${what}: the same status, headers and body as an unknown key`, face(await upload(key, CSV)), face(neverIssued));
  }
  check('...and none of them wrote', await unchanged(), true);
  const secretOnWidget = [await getFeed(A.secret, ORIGIN_A), await sendVote(A.secret, ORIGIN_A, 'SKU-1')];
  check('the secret key is refused on the feed and the vote', secretOnWidget.map(r => [r.status, r.acao, r.data.batches]),
    [[400, null, undefined], [400, null, undefined]]);
  const renamed = [await getFeed(`npk_${A.secret.slice(4)}`, ORIGIN_A), await sendVote(`npk_${A.secret.slice(4)}`, ORIGIN_A, 'SKU-1')];
  check('...also renamed npk_', renamed.map(r => [r.status, r.acao]), [[403, null], [403, null]]);

  const refusedEverywhere = async (what, secret, publicKey) => {
    const before = votesIn();
    const u = await upload(secret, CSV);
    const f = await getFeed(publicKey, ORIGIN_A);
    const v = await sendVote(publicKey, ORIGIN_A, 'SKU-1');
    check(`${what}: refused on upload, exactly as an unknown key`, face(u), face(neverIssued));
    check(`${what}: refused on the inventory`, (await sendStock(secret, ['LOT-1,'])).status, 401);
    check(`${what}: refused on the feed as an unknown key is, and on the vote`,
      [face(f), v.status, f.acao, v.acao, votesIn()], [face(await getFeed(b2b.newKey('public'), ORIGIN_A)), 403, null, null, before]);
    check(`${what}: refused on the menu as an unknown key is`, face(await getMenu(`?key=${publicKey}`)), face(await getMenu(`?key=${b2b.newKey('public')}`)));
  };
  const A2 = await adminCmd(['rotate-keys', SLUG_A]);
  ALL_KEYS.push(A2.secret, A2.public);
  await refusedEverywhere('a rotated-out key', A.secret, A.public);
  check('control: the new keys work on all three',
    [(await upload(A2.secret, CSV)).status, (await getFeed(A2.public, ORIGIN_A)).status, (await sendVote(A2.public, ORIGIN_A, 'SKU-1')).status], [200, 200, 204]);
  await adminCmd(['revoke', SLUG_A]);
  await refusedEverywhere('a revoked key', A2.secret, A2.public);
  check('...and B\'s keys still work', (await getFeed(B.public, ORIGIN_B)).text, feedB.text);
  await bUntouched('after A\'s keys were rotated and revoked');
  /* The prefix and the table's kind must both agree: rows the admin script
     would never write. */
  const odd = { secret: b2b.newKey('secret'), public: b2b.newKey('public') };
  await pglite.query('insert into b2b.store_keys (store_id, kind, key_sha256) values ($1, $2, $3), ($1, $4, $5)',
    [idA, 'public', b2b.keyHash(odd.secret), 'secret', b2b.keyHash(odd.public)]);
  check('a key filed under the other kind opens neither door',
    [(await upload(odd.secret, CSV)).status, (await getFeed(odd.public, ORIGIN_A)).status, (await sendVote(odd.public, ORIGIN_A, 'SKU-1')).status], [401, 403, 403]);

  check('no refusal anywhere carried Access-Control-Allow-Origin', [refusals.length > 40, refusals.filter(r => r.acao !== null).length], [true, 0]);
  check('no refusal was an outage standing in for a "no"', refusals.filter(r => r.status === 404 || r.status >= 500).map(r => r.status), []);

  /* ------------------------------------------- 7. the database roles */

  const relations = schema => rows(`select c.relname as name, c.relkind as kind from pg_class c join pg_namespace n on n.oid = c.relnamespace
                                     where n.nspname = $1 and c.relkind in ('r','v','m','p','f') order by 1`, [schema]);
  const columnOf = async (schema, table) => (await rows(`select column_name as c from information_schema.columns
      where table_schema = $1 and table_name = $2 and is_identity = 'NO' and is_generated = 'NEVER' order by ordinal_position limit 1`, [schema, table]))[0].c;
  const statements = async (schema, { name, kind }) => {
    const t = `${schema}.${name}`;
    if (kind !== 'r') return { select: `select * from ${t} limit 0` };
    const c = await columnOf(schema, name);
    return { select: `select * from ${t} limit 0`, insert: `insert into ${t} (${c}) select ${c} from ${t} where false`,
             update: `update ${t} set ${c} = ${c} where false`, delete: `delete from ${t} where false`, truncate: `truncate ${t} cascade` };
  };
  /* 'ran', or the SQLSTATE. Rolled back either way. */
  const tryAs = async (role, sql) => {
    await pglite.exec('begin');
    try {
      if (role) await pglite.exec(`set local role ${role}`);
      await pglite.query(sql);
      return 'ran';
    } catch (e) { return e.code; }
    finally { await pglite.exec('rollback'); }
  };
  const denied = async (role, schema, table, verbs) => {
    const sql = await statements(schema, table);
    for (const verb of verbs.filter(v => sql[v])) {
      check(`${role} may not ${verb} ${schema}.${table.name}: 42501, from a statement that is otherwise good`,
        [await tryAs(null, sql[verb]), await tryAs(role, sql[verb])], ['ran', '42501']);
    }
  };
  const EVERY = ['select', 'insert', 'update', 'delete', 'truncate'];
  const noseRelations = await relations('nose'), b2bRelations = await relations('b2b');
  check('control: both schemas have the tables expected',
    [noseRelations.some(r => r.name === 'documents' && r.kind === 'r'), b2bRelations.map(r => r.name)],
    [true, ['batch_reads', 'batches', 'demand_products', 'demand_weeks', 'store_keys', 'stores']]);
  for (const t of noseRelations) await denied('nose_b2b', 'nose', t, EVERY);
  for (const t of b2bRelations) {
    await denied('nose_writer', 'b2b', t, EVERY);
    await denied('nose_b2b', 'b2b', t, ['delete', 'truncate']);
    if (t.name === 'stores' || t.name === 'store_keys') await denied('nose_b2b', 'b2b', t, ['insert', 'update']);
  }
  check('control: nose_b2b does read the four tables, and write batches and readings',
    [await tryAs('nose_b2b', 'select * from b2b.stores'), await tryAs('nose_b2b', 'select * from b2b.store_keys'),
     await tryAs('nose_b2b', 'update b2b.batches set name = name'), await tryAs('nose_b2b', 'update b2b.batch_reads set lab = lab')],
    ['ran', 'ran', 'ran', 'ran']);
  /* The grants themselves, so a schema refusal does not hide a table grant. */
  const PRIVILEGES = ['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER'];
  const held = async (role, schema) => Object.fromEntries(await Promise.all((await relations(schema)).map(async ({ name }) => [name,
    (await rows(`select p from unnest($1::text[]) as p where has_table_privilege($2, $3, p)
                    or (p in ('SELECT','INSERT','UPDATE','REFERENCES') and has_any_column_privilege($2, $3, p))`,
      [PRIVILEGES, role, `${schema}.${name}`])).map(r => r.p).join(' ')])));
  const nothing = list => Object.fromEntries(list.map(r => [r.name, '']));
  check('nose_b2b holds no privilege on any table or view of nose', await held('nose_b2b', 'nose'), nothing(noseRelations));
  check('nose_writer holds none on any of b2b', await held('nose_writer', 'b2b'), nothing(b2bRelations));
  check('nose_b2b holds exactly these in b2b', await held('nose_b2b', 'b2b'),
    { batch_reads: 'SELECT INSERT UPDATE', batches: 'SELECT INSERT UPDATE', demand_products: 'SELECT INSERT UPDATE',
      demand_weeks: 'SELECT INSERT UPDATE', store_keys: 'SELECT', stores: 'SELECT' });
  const runnable = async (role, schema) => (await rows(`select p.proname as f from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = $2 and has_function_privilege($1, p.oid, 'EXECUTE') order by 1`, [role, schema])).map(r => r.f);
  check('nose_b2b may execute no function of nose, nose_writer none of b2b, and nose_b2b only the two checks in b2b',
    [await runnable('nose_b2b', 'nose'), await runnable('nose_writer', 'b2b'), await runnable('nose_b2b', 'b2b')],
    [[], [], ['holds_no_person', 'terps_ok']]);
  const call_b2b = `select b2b.holds_no_person('{}'::jsonb)`;
  check('...so nose_writer calling one is 42501', [await tryAs(null, call_b2b), await tryAs('nose_writer', call_b2b)], ['ran', '42501']);
  check('neither role may use or create in the other\'s schema, or create in its own or in public',
    (await rows(`select r, s, p from unnest(array['nose_b2b','nose_writer']) r, unnest(array['nose','b2b','public']) s, unnest(array['USAGE','CREATE']) p
                  where has_schema_privilege(r, s, p) and not (s = 'public' and p = 'USAGE') order by 1, 2, 3`)),
    [{ r: 'nose_b2b', s: 'b2b', p: 'USAGE' }, { r: 'nose_writer', s: 'nose', p: 'USAGE' }]);
  check('neither role is a member of another role, or holds a role attribute that would get round the grants',
    [(await rows(`select 1 from pg_auth_members m join pg_roles r on r.oid = m.member where r.rolname in ('nose_b2b','nose_writer')`)).length,
     await rows(`select rolname, rolsuper or rolcreaterole or rolcreatedb or rolbypassrls or rolreplication as powerful
                   from pg_roles where rolname in ('nose_b2b','nose_writer') order by 1`)],
    [0, [{ rolname: 'nose_b2b', powerful: false }, { rolname: 'nose_writer', powerful: false }]]);
  check('no function of b2b or nose runs with its owner\'s rights',
    await rows(`select n.nspname, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('nose','b2b') and p.prosecdef`), []);

  /* ------------------------------------------- delete-store */

  const everything = async () => [await snapshot(idA), await snapshot(idB), votesIn()];
  const votesOf = slug => under(slug).map(k => [k, blobs.stores.get('b2b-votes').get(k).text, blobs.stores.get('b2b-votes').get(k).etag]);
  const before = await everything();
  for (const role of ['nose_b2b', 'nose_writer']) {
    const asDb = { query: (sql, params) => asRole(role, () => pglite.query(sql, params)) };
    let refused = null;
    try { await adminCmd(['delete-store', SLUG_B, '--yes'], asDb); } catch (e) { refused = e instanceof admin.Refusal; }
    check(`delete-store refuses to run as ${role}`, [refused, await everything()], [true, before]);
  }
  const dry = await adminCmd(['delete-store', SLUG_A]);
  check('delete-store without --yes changes nothing', [dry.r.deleted, await everything()], [false, before]);
  const bVotesBefore = votesOf(SLUG_B);
  check('control: both stores hold votes to delete or keep - B\'s three and the record of its day at its cap', [under(SLUG_A).length > 0, bVotesBefore.length], [true, 4]);
  const gone = await adminCmd(['delete-store', SLUG_A, '--yes']);
  check('delete-store rose --yes removes rose: its rows and its votes',
    [gone.r.deleted, Object.values(await snapshot(idA)).map(v => v.length), under(SLUG_A)], [true, [0, 0, 0, 0], []]);
  check('...and not one vote of rose-city', votesOf(SLUG_B), bVotesBefore);
  await bUntouched('after rose was deleted');
  check('...whose feed is the same bytes', (await getFeed(B.public, ORIGIN_B)).text, feedB.text);

  /* ------------------------------------------- 9. consumer accounts */

  const PASSWORD = 'correct horse battery';
  const alice = { id: crypto.randomUUID(), email: 'alice@example.test', password: PASSWORD };
  const bob = { id: `${alice.id}0`, email: 'bob@example.test', password: PASSWORD };
  supa.users.set(alice.email, alice).set(bob.email, bob);
  const call = (handler, method, { cookie, body, query = '', headers = {} } = {}) => send(handler, `${FN}x${query}`, {
    method,
    headers: { 'sec-fetch-site': 'same-origin', ...(body === undefined ? {} : { 'content-type': 'application/json' }),
               ...(cookie ? { cookie } : {}), ...headers },
    ...(body === undefined ? {} : { body: JSON.stringify(body) })
  });
  const signIn = async user => {
    const r = await call(login, 'POST', { body: { email: user.email, password: PASSWORD } });
    return (/^(nose_session=[^;]+);/.exec(r.cookie || '') || [])[1];
  };
  const aliceCookie = await signIn(alice), aliceOther = await signIn(alice), bobCookie = await signIn(bob);
  const jar = who => ({ profiles: [{ id: `${who}-jar`, name: `${who} private jar`, terps: { limonene: 1 } }] });
  const saved = [await call(palate, 'PUT', { cookie: aliceCookie, body: jar('alice') }), await call(palate, 'PUT', { cookie: bobCookie, body: jar('bob') })];
  check('control: two accounts sign in and each saves a palate', saved.map(r => r.status), [200, 200]);
  const bobSessionId = bobCookie.split('=')[1];
  const raw = (store, key) => { const e = (blobs.stores.get(store) || new Map()).get(key); return e ? [e.text, e.etag] : null; };
  /* Everything held for one person: palate, sessions, their index, the
     sign-in count and the identity. */
  const holdings = user => {
    const digest = crypto.createHash('sha256').update(user.email).digest('hex').slice(0, 32);
    const sessions = blobs.keys('auth-sessions').filter(k => k.startsWith(`by-user/${user.id}/`));
    return {
      palate: raw('palates', `palates/${user.id}`),
      sessions: sessions.map(k => [raw('auth-sessions', k), raw('auth-sessions', `sessions/${k.split('/').pop()}`)]),
      throttle: raw('auth-ratelimit', `rl/login/${digest}`),
      identity: supa.users.has(user.email)
    };
  };
  const BOB = holdings(bob);
  const bobAsHeld = label => check(`bob's palate, sessions, sign-in count and identity unchanged: ${label}`, holdings(bob), BOB);
  check('control: all of those are there to begin with', [!!BOB.palate, BOB.sessions.length, !!BOB.throttle, BOB.identity], [true, 1, true, true]);

  const naming = { query: `?userId=${bob.id}&user_id=${bob.id}&id=${bob.id}&email=${bob.email}`, headers: { 'x-user-id': bob.id } };
  const read = await call(palate, 'GET', { cookie: aliceCookie, ...naming });
  check('alice, naming bob in the query and a header, reads her own palate',
    [read.status, read.data.profiles.map(p => p.name)], [200, ['alice private jar']]);
  const wrote = await call(palate, 'PUT', { cookie: aliceCookie, ...naming,
    body: { userId: bob.id, user_id: bob.id, id: bob.id, email: bob.email, key: `palates/${bob.id}`, ...jar('alice-second') } });
  check('...naming him in the body of a write writes her own, and keeps nothing of the name',
    [wrote.status, JSON.parse(raw('palates', `palates/${alice.id}`)[0]).profiles[0].name, raw('palates', `palates/${alice.id}`)[0].includes(bob.id),
     blobs.keys('palates')], [200, 'alice-second private jar', false, [`palates/${alice.id}`, `palates/${bob.id}`]]);
  await bobAsHeld('after alice wrote');
  const dropped = await call(palate, 'DELETE', { cookie: aliceCookie, ...naming });
  check('...and a delete naming him removes hers', [dropped.status, blobs.keys('palates')], [200, [`palates/${bob.id}`]]);
  await bobAsHeld('after alice deleted her palate');
  await call(palate, 'PUT', { cookie: aliceCookie, body: jar('alice') });

  const from = supa.calls.length;
  const who = await call(me, 'GET', { cookie: aliceCookie, ...naming });
  check('auth-me answers for the session\'s user only, and asks Supabase about no other',
    [who.data.email, who.text.includes(bob.email), supa.calls.slice(from)], [alice.email, false, [`GET /admin/users/${alice.id}`]]);

  const forged = {
    'a well-formed id never issued': `nose_session=${crypto.randomBytes(32).toString('base64url')}`,
    'bob\'s user id': `nose_session=${bob.id}`,
    'bob\'s session id with one character changed': `nose_session=${bobSessionId.slice(0, -1)}${bobSessionId.endsWith('A') ? 'B' : 'A'}`,
    'a path to bob\'s session': `nose_session=${encodeURIComponent(`../sessions/${bobSessionId}`)}`,
    'the index entry of bob\'s session': `nose_session=${encodeURIComponent(`by-user/${bob.id}/${bobSessionId}`)}`,
    'a made-up token naming bob': `nose_session=${[{ alg: 'none' }, { sub: bob.id }].map(o => Buffer.from(JSON.stringify(o)).toString('base64url')).join('.')}.`,
    'bob\'s id as JSON': `nose_session=${encodeURIComponent(JSON.stringify({ userId: bob.id }))}`,
    'bob\'s session under another cookie name': `session=${bobSessionId}; NOSE_SESSION=${bobSessionId}; xnose_session=${bobSessionId}`,
    'no cookie, his session id as a Bearer token': ''
  };
  for (const [what, cookie] of Object.entries(forged)) {
    const headers = cookie ? {} : { authorization: `Bearer ${bobSessionId}` };
    const got = [await call(palate, 'GET', { cookie, headers }), await call(palate, 'PUT', { cookie, headers, body: jar('forger') }),
                 await call(palate, 'DELETE', { cookie, headers }), await call(accountDelete, 'POST', { cookie, headers, body: { confirm: 'DELETE' } }),
                 await call(me, 'GET', { cookie, headers })];
    check(`${what}: not a session`, [got.map(r => r.status), got[4].data.signedIn, got.some(r => r.text.includes('private jar') || r.text.includes('@'))],
      [[401, 401, 401, 401, 200], false, false]);
  }
  await bobAsHeld('after the forged cookies');
  const crossSite = { 'sec-fetch-site': 'cross-site', origin: 'https://evil.example' };
  const away = [await call(palate, 'PUT', { cookie: bobCookie, headers: crossSite, body: jar('forger') }),
                await call(palate, 'DELETE', { cookie: bobCookie, headers: crossSite }),
                await call(accountDelete, 'POST', { cookie: bobCookie, headers: crossSite, body: { confirm: 'DELETE' } })];
  check('another site cannot use bob\'s own cookie to write or delete', away.map(r => r.status), [403, 403, 403]);
  await bobAsHeld('after the cross-site tries');

  await call(logout, 'POST', { cookie: aliceOther, ...naming, body: { everywhere: true, userId: bob.id } });
  check('alice logging out everywhere ends her sessions', holdings(alice).sessions.length, 0);
  await bobAsHeld('after alice logged out everywhere');

  const aliceAgain = await signIn(alice), aliceSecond = await signIn(alice);
  check('control: alice holds a palate, two sessions and a sign-in count to delete',
    [!!holdings(alice).palate, holdings(alice).sessions.length, !!holdings(alice).throttle], [true, 2, true]);
  const mark = supa.calls.length;
  const left = await call(accountDelete, 'POST', { cookie: aliceAgain, ...naming,
    body: { confirm: 'DELETE', userId: bob.id, user_id: bob.id, email: bob.email } });
  check('account-delete, naming bob, deletes alice and everything of hers',
    [left.status, left.data, holdings(alice)], [200, { status: 'deleted' }, { palate: null, sessions: [], throttle: null, identity: false }]);
  check('...asking Supabase to delete her alone', supa.calls.slice(mark), [`DELETE /admin/users/${alice.id}`]);
  check('...and leaving no session record of hers',
    blobs.keys('auth-sessions').filter(k => k.startsWith('sessions/')), [`sessions/${bobSessionId}`]);
  check('...her other cookie is dead too', (await call(palate, 'GET', { cookie: aliceSecond })).status, 401);
  await bobAsHeld('after alice\'s account was deleted, though her id begins his');
  check('...and bob still reads his palate', (await call(palate, 'GET', { cookie: bobCookie })).data.profiles[0].name, 'bob private jar');

  /* ------------------------------------------- the whole run */

  const SECRETS = [...ALL_KEYS, ...hashes, PASSWORD, alice.email, bob.email, 'private jar', bobSessionId, 'service-key-for-the-test'];
  check('no console line from any function holds a key, hash, password, address, session or jar name',
    logged.filter(l => SECRETS.some(s => l.includes(s))).length, 0);
  check('nothing tried to leave the machine', [sockets, supa.strays], [[], []]);
}

main().then(() => {
  finished = true;
  if (VERBOSE) console.log(`${checks} checks, ${failures} failed`);
  if (failures) { console.log(`isolation: ${failures} FAILED`); process.exitCode = 1; }
  else console.log('isolation clean');
}, e => { finished = true; console.log(`FAIL  ${(e && e.stack) || e}`); process.exitCode = 1; });
