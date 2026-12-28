'use strict';
/* NOSE - aroma demand: the sums, the ten-shopper rule, and that store A cannot
 * read store B.
 *
 *   node test/b2b-demand-test.js            expect: b2b-demand clean
 *   node test/b2b-demand-test.js --verbose  every check
 *
 * Offline: the two endpoints in front of PGlite holding the repository's
 * migrations, each query run AS nose_b2b, and an in-memory vote store. The
 * palates are made up. Every refusal is paired with the same call succeeding.
 *
 * Not covered: Supabase's transaction pooler, a real login as nose_b2b (SET
 * ROLE stands in), and whether a contribution came from a real shopper -
 * nothing can tell, which is why the page calls its figures unverified. */

for (const k of ['NOSE_DB_URL', 'NOSE_DB_ADMIN_URL', 'NOSE_B2B_DB_URL', 'B2B_ENABLED', 'B2B_DEMAND_ENABLED',
                 'NETLIFY_SITE_ID', 'NETLIFY_AUTH_TOKEN', 'NETLIFY_BLOBS_CONTEXT']) delete process.env[k];

const fs = require('fs');
const Module = require('module');
const net = require('net');
const path = require('path');
const { EventEmitter } = require('events');
const { ROOT, makeBlobs, loadFunctions, quietly } = require('./lib/functions-harness');
const { builtFiles } = require('../scripts/lib/built.js');
const { effectWords } = require('./b2b-strings-test.js');

const LIB = path.join(ROOT, 'netlify/functions/lib');
const MIGRATIONS = path.join(ROOT, 'supabase/migrations');
const VERBOSE = process.argv.includes('--verbose');

let finished = false, checks = 0, failures = 0;
process.on('exit', code => {
  if (!finished && code === 0) { process.stderr.write('b2b-demand: stopped before the last check - NOT clean\n'); process.exitCode = 1; }
});
function check(label, actual, expected) {
  checks++;
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (!ok) failures++;
  if (!ok) console.log(`FAIL  ${label}\n        got  ${JSON.stringify(actual)}\n        want ${JSON.stringify(expected)}`);
  else if (VERBOSE) console.log(`ok    ${label}`);
}

const sockets = [];
net.Socket.prototype.connect = function () { sockets.push('connect'); throw new Error('b2b-demand-test: no network'); };
let pglite = null;
let dbDown = false;
class FakeClient extends EventEmitter {
  async connect() { if (dbDown) throw new Error('made-up outage'); }
  async query(sql, params) {
    await pglite.exec('set role nose_b2b');
    try { return await pglite.query(sql, params); } finally { await pglite.exec('reset role').catch(() => {}); }
  }
  async end() {}
}
const blobs = makeBlobs();
function install(name, exports) {
  const file = path.join(ROOT, 'test', name);
  const m = new Module(file, module);
  m.filename = file; m.loaded = true; m.exports = exports;
  require.cache[file] = m;
  return file;
}
const FAKES = { pg: install('.b2b-demand-test-pg.js', { Client: FakeClient }),
                '@netlify/blobs': install('.b2b-demand-test-blobs.js', { getStore: o => blobs.getStore(o) }) };
const resolve = Module._resolveFilename;
Module._resolveFilename = function (request, ...rest) {
  return Object.hasOwn(FAKES, request) ? FAKES[request] : resolve.call(this, request, ...rest);
};

const js = stem => require(path.join(ROOT, 'js', builtFiles(path.join(ROOT, 'js'), stem, 'js')[0]));
const M = require('../scripts/lib/match.js').load();
const BAR = js('aroma-bar'), RANK = js('b2b-rank'), PAGE = js('b2b-demand');

async function main() {
  const { PGlite } = await import('@electric-sql/pglite');
  pglite = new PGlite();
  for (const f of fs.readdirSync(MIGRATIONS).filter(f => f.endsWith('.sql')).sort()) await pglite.exec(fs.readFileSync(path.join(MIGRATIONS, f), 'utf8'));
  const rows = async (sql, params) => (await pglite.query(sql, params)).rows;

  require(path.join(LIB, 'version.js')).pin({ deployContext: 'production', parserVersion: 'test', extractorVersion: 'test' });
  const b2b = require(path.join(LIB, 'b2b-store.js'));
  const demand = require(path.join(LIB, 'b2b-demand.js'));
  const votesLib = require(path.join(LIB, 'b2b-votes.js'));
  const admin = require('../scripts/b2b-store.js');
  const url = new URL('postgresql://db.demand.example');
  url.username = 'nose_b2b.test'; url.password = 'not-a-real-password'; url.port = '6543'; url.pathname = '/postgres';
  process.env.NOSE_B2B_DB_URL = url.toString();
  const [receive, view, catalog, feed, vote] = await loadFunctions(blobs, ['b2b-demand', 'b2b-demand-view', 'b2b-catalog', 'b2b-feed', 'b2b-vote'].map(f => `netlify/functions/${f}.js`));

  const logged = [];
  async function send(handler, init, query = '') {
    const { value: r, lines } = await quietly(() => handler(new Request(`https://nose-app.com/.netlify/functions/x${query}`, init)));
    logged.push(...lines);
    const text = await r.text();
    let data = null; try { data = JSON.parse(text); } catch { /* empty */ }
    return { status: r.status, text, data, headers: Object.fromEntries(r.headers) };
  }
  const contribute = (key, origin, body, over = {}) => send(receive, { method: 'POST',
    headers: { 'content-type': 'text/plain;charset=UTF-8', ...(origin ? { origin } : {}), ...(over.headers || {}) },
    body: typeof body === 'string' ? body : JSON.stringify({ key, ...body }) });
  const read = (key, { query = '', headers = {} } = {}) => send(view, { headers: { ...(key ? { authorization: `Bearer ${key}` } : {}), ...headers } }, query);

  /* --------------------------------------------------------- the two stores */

  const db = { query: (sql, params) => pglite.query(sql, params) };
  const cmd = async argv => {
    const lines = [];
    const r = await admin.runCommand(admin.parseArgs(argv), { db, votes: votesLib.open({ siteID: 's', token: 't' }), log: l => lines.push(String(l)) });
    const text = lines.join('\n');
    const find = p => (text.match(new RegExp(`${p}_[0-9a-f]{64}`)) || [])[0];
    return { r, text, secret: find('nsk'), public: find('npk'), view: find('nvk') };
  };
  const OA = 'https://a.example.com', OB = 'https://b.example.com';
  const A = await cmd(['create', 'rose', '--name', 'Alpha Shop', '--origin', OA]);
  const B = await cmd(['create', 'rose-city', '--name', 'Bravo Shop', '--origin', OB]);
  check('create makes no view key: it is made only when asked for', [A.view, !!A.secret, !!A.public], [undefined, true, true]);
  const Av = await cmd(['rotate-keys', 'rose', '--view']), Bv = await cmd(['rotate-keys', 'rose-city', '--view']);
  check('rotate-keys --view makes a view key and leaves the other two alone',
    [b2b.keyKind(Av.view), Av.secret, Av.public, (await b2b.storeForSecretKey(A.secret)).slug, (await b2b.storeForKey(A.public)).slug],
    ['view', undefined, undefined, 'rose', 'rose']);
  const idOf = async s => (await rows('select id::text as id from b2b.stores where slug = $1', [s]))[0].id;
  const idA = await idOf('rose'), idB = await idOf('rose-city');

  /* The same product ids in both stores; B alone has SKU-B. */
  const PANELS = { 'SKU-1': { limonene: 1 }, 'SKU-2': { myrcene: 0.6, limonene: 0.2 }, 'SKU-3': { caryophyllene: 1 } };
  const list = async (id, who, skus) => {
    const batches = skus.map((s, i) => ({ batch_id: `LOT-${s}`, product_id: s, list_position: i + 2, category: 'flower', route: 'smoking', name: `${who} ${s}`,
      brand: null, coa_url: `https://lab.example/${who}/${s}.pdf`, product_url: null, in_stock: true, thc_percent: null, cbd_percent: null }));
    await b2b.applyCatalog(id, batches, batches.map(x => x.batch_id));
    for (const x of batches) if (PANELS[x.product_id]) {
      await b2b.upsertRead(id, x.batch_id, { usable: true, lab: 'Made-up Lab', productClass: 'flower', terps: PANELS[x.product_id], totalTerpenes: 1 }, { readUrl: x.coa_url });
    }
  };
  await list(idA, 'alpha', ['SKU-1', 'SKU-2', 'SKU-3', 'SKU-4']);
  await list(idB, 'bravo', ['SKU-1', 'SKU-2', 'SKU-B']);

  /* ------------------------------------------------------------ the switch */

  const MIX = { citrus: 190, earthy: 260, spice: 310, pine: 70, floral: 110, herbal: 60 };
  const body = { mix: MIX, close: ['SKU-1'], related: ['SKU-2'] };
  const off = [];
  for (const env of [{}, { B2B_ENABLED: '1' }, { B2B_DEMAND_ENABLED: '1' }]) {
    delete process.env.B2B_ENABLED; delete process.env.B2B_DEMAND_ENABLED;
    Object.assign(process.env, env);
    off.push((await contribute(A.public, OA, body)).status, (await read(Av.view)).status);
  }
  check('both endpoints are a 404 unless both switches are on', off, Array(6).fill(404));
  process.env.B2B_ENABLED = '1'; process.env.B2B_DEMAND_ENABLED = '1';
  check('...and nothing was written', (await rows('select 1 from b2b.demand_weeks')).length, 0);

  /* ---------------------------------------------------------- what is taken */

  const first = await contribute(A.public, OA, body);
  check('a contribution is a bare 204 for that origin alone',
    [first.status, first.text, first.headers['access-control-allow-origin'], first.headers.vary, first.headers['cache-control']], [204, '', OA, 'Origin', 'no-store']);
  const weekRows = id => rows(`select contributions, citrus::int, earthy::int, spice::int, pine::int, floral::int, herbal::int from b2b.demand_weeks where store_id = $1`, [id]);
  const productRows = id => rows(`select product_id, close, related from b2b.demand_products where store_id = $1 order by product_id`, [id]);
  check('...and adds one to the week and its six shares to the sums', await weekRows(idA), [{ contributions: 1, ...MIX }]);
  const held = async () => JSON.stringify([await weekRows(idA), await productRows(idA), await weekRows(idB), await productRows(idB)]);
  const before = await held();
  const bad = {
    'an extra field': [{ ...body, email: 'x' }, 'unknown-field'], 'a store named in it': [{ ...body, store_id: idB }, 'unknown-field'],
    'a missing field': [{ mix: MIX, close: [] }, 'missing-field'], 'shares that make 999': [{ ...body, mix: { ...MIX, citrus: 189 } }, 'bad-mix'],
    'a seventh family': [{ ...body, mix: { ...MIX, other: 0 } }, 'bad-mix'], 'a negative share': [{ ...body, mix: { ...MIX, citrus: -10, pine: 270 } }, 'bad-mix'],
    'a fraction': [{ ...body, mix: { ...MIX, citrus: 189.5, pine: 70.5 } }, 'bad-mix'],
    'a product in both lists': [{ ...body, related: ['SKU-1'] }, 'bad-products'], 'a product twice': [{ ...body, close: ['SKU-1', 'SKU-1'] }, 'bad-products'],
    '501 products': [{ ...body, close: Array.from({ length: 501 }, (_, i) => `P${i}`) }, 'bad-products']
  };
  for (const [what, [b, reason]] of Object.entries(bad)) {
    const r = await contribute(A.public, OA, b);
    check(`refused: ${what}`, [r.status, r.data && r.data.reason, r.headers['access-control-allow-origin']], [400, reason, undefined]);
  }
  check('refused: the wrong origin, no origin, a revoked-looking key, the secret and the view key',
    [(await contribute(A.public, OB, body)).status, (await contribute(A.public, null, body)).status, (await contribute(b2b.newKey('public'), OA, body)).status,
     (await contribute(A.secret, OA, body)).status, (await contribute(Av.view, OA, body)).status], [403, 403, 403, 400, 400]);
  check('refused: JSON content type', (await contribute(A.public, OA, body, { headers: { 'content-type': 'application/json' } })).status, 415);
  check('...and none of those wrote anything', await held(), before);
  await contribute(A.public, OA, { mix: MIX, close: ['SKU-B', 'NOT-LISTED'], related: [] });
  check('a product this store does not list in stock is not counted', (await productRows(idA)).map(r => r.product_id), ['SKU-1', 'SKU-2']);

  await pglite.query(`update b2b.demand_weeks set contributions = 5000, citrus = 5000000, earthy = 0, spice = 0, pine = 0, floral = 0, herbal = 0 where store_id = $1`, [idA]);
  const full = await held();
  check('over the weekly cap the reply is the same and nothing is added', [(await contribute(A.public, OA, body)).status, await held()], [204, full]);
  await pglite.exec('delete from b2b.demand_products; delete from b2b.demand_weeks');

  /* --------------------------------------- the mean is averageProfiles' mean */

  const names = Object.keys(M.TERPENES);
  const palate = i => M.averageProfiles([0, 1, 2].map(j => ({ terps: Object.fromEntries(names.map((t, k) => [t, ((i * 7 + j * 5 + k * 3) % 11) / 10])) })));
  const PALATES = Array.from({ length: 12 }, (_, i) => palate(i + 1));
  const tenthsOf = v => BAR.tenths(BAR.familyShares(v));
  check('six shares always add to exactly 1000, one-family and empty-family palates included',
    [...PALATES, { limonene: 1 }, { limonene: 1, myrcene: 1, caryophyllene: 1 }].map(v => Object.values(tenthsOf(v)).reduce((a, b) => a + b, 0)).filter(n => n !== 1000), []);
  /* moves this week's rows back n weeks, as time would */
  const age = async (id, n) => {
    await pglite.query(`insert into b2b.demand_weeks select store_id, week - 7 * $2::int, contributions, citrus, earthy, spice, pine, floral, herbal from b2b.demand_weeks where store_id = $1 and week = date_trunc('week', now() at time zone 'UTC')::date`, [id, n]);
    await pglite.query(`insert into b2b.demand_products select store_id, week - 7 * $2::int, product_id, close, related from b2b.demand_products where store_id = $1 and week = date_trunc('week', now() at time zone 'UTC')::date`, [id, n]);
    await pglite.query(`delete from b2b.demand_products where store_id = $1 and week = date_trunc('week', now() at time zone 'UTC')::date`, [id]);
    await pglite.query(`delete from b2b.demand_weeks where store_id = $1 and week = date_trunc('week', now() at time zone 'UTC')::date`, [id]);
  };
  const give = async (key, origin, palates, products = i => ({ close: [], related: [] })) => {
    for (const [i, v] of palates.entries()) await contribute(key, origin, { mix: tenthsOf(v), ...products(i) });
  };
  /* SKU-1: 12 matched, both kinds 10 and 2; SKU-2: 10 exactly; SKU-3: 9 */
  await give(A.public, OA, PALATES, i => ({ close: [...(i < 10 ? ['SKU-1', 'SKU-2'] : []), ...(i < 9 ? ['SKU-3'] : [])], related: i >= 10 ? ['SKU-1'] : [] }));
  const running = await read(Av.view);
  check('the week still running is never shown, twelve shoppers or not',
    [running.data.weeks.map(w => w.enough), running.data.products, /"shoppers"/.test(running.text)], [Array(8).fill(false), [], false]);
  await age(idA, 1);
  const a1 = (await read(Av.view)).data;
  const last = a1.weeks[7];
  const truth = BAR.familyShares(M.averageProfiles(PALATES.map(terps => ({ terps }))));
  check('the week\'s mix is averageProfiles() over every palate, as familyShares(), to within the 0.1% rounding',
    BAR.FAMILY_ORDER.filter(f => Math.abs(last.mix[f] - truth[f] * 100) > 0.1001), []);
  check('...with its count, and the six families in the site\'s order', [last.enough, last.shoppers, Object.keys(last.mix)],
    [true, 12, ['citrus', 'earthy', 'spice', 'pine', 'floral', 'herbal']]);
  check('...which is the bar\'s own order', [...demand.MIX_KEYS], [...BAR.FAMILY_ORDER]);
  check('products: most matched first; ten shown, nine not; Close and Related apart only when both have ten', a1.products,
    [{ product_id: 'SKU-1', name: 'alpha SKU-1', brand: null, matched: 12 }, { product_id: 'SKU-2', name: 'alpha SKU-2', brand: null, matched: 10 }]);
  check('...and apart when they do', demand.productOf({ product_id: 'x', name: 'x', brand: null, close: 10, related: 11 }),
    { product_id: 'x', name: 'x', brand: null, matched: 21, close: 10, related: 11 });
  check('the menu: every in-stock batch counted, only readable panels sent', [a1.menu.inStock, a1.menu.panels], [4, Object.values(PANELS)]);

  /* -------------------------------------------------- the ten-shopper rule */

  await give(A.public, OA, PALATES.slice(0, 9), () => ({ close: ['SKU-1'], related: [] })); await age(idA, 2);
  await give(A.public, OA, PALATES.slice(0, 10)); await age(idA, 3);
  const nine = await read(Av.view);
  check('nine shoppers: hidden, count and all; ten: shown', [nine.data.weeks[6], nine.data.weeks[5].enough, nine.data.weeks[5].shoppers],
    [{ week: nine.data.weeks[6].week, enough: false }, true, 10]);
  check('a week nobody shared in looks exactly like one of nine', Object.keys(nine.data.weeks[4]), Object.keys(nine.data.weeks[6]));
  check('eight weeks, Mondays, seven days apart, ending before this one',
    [nine.data.weeks.length, nine.data.weeks.every(w => new Date(w.week).getUTCDay() === 1), Date.parse(nine.data.nextWeekOn) - Date.parse(nine.data.weeks[7].week)], [8, true, 14 * 86400000]);
  check('fields of the reply, and no others', [Object.keys(nine.data), Object.keys(nine.data.weeks[7])],
    [['store', 'minimum', 'nextWeekOn', 'weeks', 'products', 'menu', 'month', 'votes'], ['week', 'enough', 'shoppers', 'mix']]);

  const lastWeek = nine.data.weeks[7].week;
  const putVotes = (slug, n, tail = 'up') => { for (let i = 0; i < n; i++) blobs.getStore('b2b-votes').set(`votes/${slug}/Good/${tail}/${lastWeek}/${slug}-${i}`, '{}'); };
  putVotes('rose', 9); putVotes('rose-city', 40);
  blobs.getStore('b2b-votes').set(`votes/rose/capped/${lastWeek}/100`, '{}');
  check('nine votes are "fewer than 10": no number; a cap record is no vote; the neighbour\'s forty are not counted', (await read(Av.view)).data.votes[7], { week: lastWeek, votes: null });
  putVotes('rose', 1, 'down');
  check('...ten are ten', (await read(Av.view)).data.votes[7].votes, 10);
  blobs.failList.add('b2b-votes');
  const noVotes = await read(Av.view);
  check('...and a vote store that does not answer is said to be so, never none', [noVotes.status, noVotes.data.votes], [200, null]);
  blobs.failList.clear();

  /* ---------------------------------------------------- the monthly report */

  const mb = demand.monthBefore;
  check('the month before: a week is in the month its Monday is in; four or five of them; ready when the last is over',
    [mb('2026-12-28'), mb('2027-01-04'), mb('2026-06-01')],
    [{ month: '2026-11', from: '2026-11-02', end: '2026-12-07', count: 5, nextOn: '2027-01-04' }, { month: '2026-12', from: '2026-12-07', end: '2027-01-04', count: 4, nextOn: '2027-02-01' },
     { month: '2026-05', from: '2026-05-04', end: '2026-06-01', count: 4, nextOn: '2026-07-06' }]);
  const mondays = Array.from({ length: 800 }, (_, i) => new Date(Date.UTC(2026, 0, 5) + i * 7 * 86400000).toISOString().slice(0, 10));
  check('...on every Monday for fifteen years: Mondays, over by then, and each month takes up where the last ended',
    mondays.filter((w, i) => { const p = mb(w), q = mb(mondays[i + 1] || w);
      return new Date(p.from).getUTCDay() !== 1 || p.end > w || p.nextOn <= w || p.from.slice(0, 7) !== p.month || ![4, 5].includes(p.count) || (q.month !== p.month && (q.from !== p.end || mondays[i + 1] !== p.nextOn)); }), []);

  const P5 = mb('2026-12-28'), wk = i => new Date(Date.parse(P5.from) + i * 7 * 86400000).toISOString().slice(0, 10);
  const wrow = (i, n, o = {}) => ({ week: wk(i), contributions: n, citrus: '0', earthy: '0', spice: '0', pine: '0', floral: '0', herbal: '0', ...o });
  const prow = (id, i, matched) => ({ product_id: id, week: wk(i), matched });
  const item = (id, o = {}) => ({ product_id: id, name: id, brand: null, in_stock: true, readable: true, first_listed_on: '2026-01-01', ...o });
  const fake = demand.monthOf(P5, [wrow(0, 9, { pine: '9000' }), wrow(1, 40, { citrus: '40000' }), wrow(2, 60, { citrus: '30000', earthy: '30000' })],
    [prow('sold-out', 1, 20), prow('sold-out', 2, 30), prow('part', 2, 12), prow('mid', 1, 10), prow('mid', 2, 20)],
    [item('mid'), item('part'), item('never'), item('unread', { readable: false }), item('new', { first_listed_on: wk(2) }), item('sold-out', { in_stock: false })]);
  check('a week of nine is left out of everything, its count too', [fake.weeks[0], fake.weeks.map(w => w.enough), fake.counts, fake.busiest], [{ week: wk(0), enough: false }, [false, true, true, false, false], 100, 60]);
  check('the month\'s mix weighs each shopper alike, not each week: 70 of 100 citrus', fake.mix, { citrus: 70, earthy: 30, spice: 0, pine: 0, floral: 0, herbal: 0 });
  check('top: a sold-out product counts and says so; a held-back week makes a count "at least"', fake.top.map(p => [p.product_id, p.matched, p.exact, p.inStock]),
    [['sold-out', 50, true, false], ['mid', 30, true, true], ['part', 12, false, true]]);
  check('few: at the most it can have been, under one in four; never a sold-out, unread or newly listed one, nor one already in the top', fake.few,
    { judged: 3, found: 1, products: [{ product_id: 'never', name: 'never', brand: null, atMost: 18, exact: false }] });
  const few = n => demand.monthOf(P5, [wrow(0, n, { citrus: String(n * 1000) })], [], [item('x')]).few;
  check('...thirty-six shoppers cannot tell nine from one in four, thirty-seven can', [few(36), few(37).found], [null, 1]);
  check('a month with no week of ten has no figure', demand.monthOf(P5, [wrow(0, 9, { citrus: '9000' }), wrow(1, 9, { citrus: '9000' })], [prow('x', 0, 9)], [item('x')]),
    { month: '2026-11', nextOn: '2027-01-04', weeks: [0, 1, 2, 3, 4].map(i => ({ week: wk(i), enough: false })), enough: false });

  /* the same through the endpoint and the database, in both stores at once */
  await pglite.exec(`create temp table keep_w as select * from b2b.demand_weeks; create temp table keep_p as select * from b2b.demand_products;
    delete from b2b.demand_products; delete from b2b.demand_weeks`);
  const now = mb((await rows(`select date_trunc('week', now() at time zone 'UTC')::date::text as d`))[0].d);
  const put = async (id, back, n, products) => {
    await pglite.query(`insert into b2b.demand_weeks values ($1, $2::date + $3::int, $4::int, $4::int * 1000, 0, 0, 0, 0, 0)`, [id, now.from, back * 7, n]);
    for (const [sku, close, related] of products) await pglite.query(`insert into b2b.demand_products values ($1, $2::date + $3::int, $4, $5, $6)`, [id, now.from, back * 7, sku, close, related]);
  };
  await put(idA, 0, 40, [['SKU-1', 20, 5], ['SKU-2', 9, 0], ['SKU-3', 5, 5]]);
  await put(idA, 1, 44, [['SKU-1', 20, 0], ['SKU-2', 1, 8]]);
  await put(idA, 2, 9, [['SKU-1', 9, 0]]);
  await put(idA, now.count, 77, [['SKU-1', 77, 0]]);    // the month after, and the one before
  await put(idA, -1, 78, [['SKU-1', 78, 0]]);
  await put(idB, 0, 555, [['SKU-1', 444, 0], ['SKU-B', 333, 0]]);
  await pglite.query(`update b2b.batches set first_listed_on = '2026-01-01' where store_id = $1`, [idA]);
  await pglite.query(`update b2b.batches set in_stock = false where store_id = $1 and product_id = 'SKU-3'`, [idA]);
  const mr = await read(Av.view), mm = mr.data.month;
  check('through the endpoint: A\'s month alone, neither the week before it nor the week after',
    [mm.month, mm.nextOn, mm.weeks.length, mm.counts, mm.busiest, mm.mix.citrus], [now.month, now.nextOn, now.count, 84, 44, 100]);
  check('...its products, named; 9 and 9 are never a number; a product with no panel is not looked at', [mm.top, mm.few],
    [[{ product_id: 'SKU-1', name: 'alpha SKU-1', brand: null, inStock: true, matched: 45, exact: true }, { product_id: 'SKU-3', name: 'alpha SKU-3', brand: null, inStock: false, matched: 10, exact: false }],
     { judged: 2, found: 1, products: [{ product_id: 'SKU-2', name: 'alpha SKU-2', brand: null, atMost: 18, exact: false }] }]);
  check('...and nothing of B\'s', /bravo|SKU-B|555|444|333/.test(JSON.stringify(mm)), false);
  check('fields of the month, and no others', [Object.keys(mm), Object.keys(mm.weeks[0])], [['month', 'nextOn', 'weeks', 'enough', 'counts', 'busiest', 'mix', 'top', 'few'], ['week', 'enough', 'shoppers']]);
  await pglite.exec(`delete from b2b.demand_products; delete from b2b.demand_weeks; insert into b2b.demand_weeks select * from keep_w; insert into b2b.demand_products select * from keep_p;
    update b2b.batches set in_stock = true`);

  /* ------------------------------------------------- store A, never store B */

  const bravo = Array.from({ length: 33 }, () => ({ limonene: 1 }));
  await give(B.public, OB, bravo, () => ({ close: ['SKU-1', 'SKU-B'], related: ['SKU-2'] })); await age(idB, 1);
  const readB = await read(Bv.view);
  check('control: B\'s key reads B: 33 shoppers, all citrus, its own names',
    [readB.data.store, readB.data.weeks[7].shoppers, readB.data.weeks[7].mix.citrus, readB.data.products.map(p => p.name)],
    ['Bravo Shop', 33, 100, ['bravo SKU-1', 'bravo SKU-2', 'bravo SKU-B']]);
  const plainA = await read(Av.view);
  check('A\'s reply holds nothing of B\'s, though they share product ids and a week', [/bravo|SKU-B|(shoppers|counts|busiest|matched)":33\b/i.test(plainA.text), plainA.data.weeks[7].shoppers], [false, 12]);
  const tricks = [{ query: `?store=rose-city&store_id=${idB}&key=${Bv.view}` }, { headers: { 'x-store-id': idB, origin: OB, cookie: `store=${idB}` } }];
  for (const t of tricks) check('...nor when the request names B every way it can', (await read(Av.view, t)).text, plainA.text);
  const refused = [];
  for (const k of [null, A.public, A.secret, b2b.newKey('view'), `nvk_${A.public.slice(4)}`, `nvk_${b2b.keyHash(Av.view)}`, `${Av.view} ${Bv.view}`]) refused.push(await read(k));
  check('no key, a public, secret, unknown, renamed or hashed key, or two keys: one and the same 401',
    [refused.map(r => r.status), new Set(refused.map(r => r.text)).size], [Array(7).fill(401), 1]);
  const misfiled = b2b.newKey('view');
  await pglite.query(`update b2b.store_keys set revoked_on = created_on where store_id = $1 and kind = 'public' and key_sha256 <> $2`, [idA, b2b.keyHash(misfiled)]);
  await pglite.query(`insert into b2b.store_keys (store_id, kind, key_sha256) values ($1, 'public', $2)`, [idA, b2b.keyHash(misfiled)]);
  const filed = async () => (await rows(`select count(*)::int as n from b2b.store_keys where key_sha256 = $1`, [b2b.keyHash(misfiled)]))[0].n;
  check('a view-shaped key filed as another kind opens nothing', [await filed(), (await read(misfiled)).status], [1, 401]);
  await pglite.query('delete from b2b.store_keys where key_sha256 = $1', [b2b.keyHash(misfiled)]);
  await pglite.query(`update b2b.store_keys set revoked_on = null where key_sha256 = $1`, [b2b.keyHash(A.public)]);
  check('the reply is never cached and has no CORS header', [plainA.headers['cache-control'], plainA.headers['access-control-allow-origin']], ['no-store', undefined]);

  /* and by the database itself, whatever the code asked */
  const asStore = async (id, sql) => {
    await pglite.exec('begin');
    try {
      await pglite.exec('set local role nose_b2b');
      if (id !== null) await pglite.query(`select set_config('b2b.store_id', $1, true)`, [id]);
      const r = await pglite.query(sql);
      return r.rows.length ? r.rows : r.affectedRows || 0;
    } catch (e) { return e.code; } finally { await pglite.exec('rollback'); }
  };
  const stores = t => `select distinct store_id::text as s from b2b.${t} order by 1`;
  for (const t of ['demand_weeks', 'demand_products']) {
    check(`the database, ${t}: every store's rows asked for, only the set store's given; none with nothing set`,
      [await asStore(idA, stores(t)), await asStore(idB, stores(t)), await asStore(null, stores(t)), await asStore('', stores(t))], [[{ s: idA }], [{ s: idB }], 0, 0]);
  }
  const zero = `${lastWeek.slice(0, 4) - 1}-01-05`;
  const monday = (await rows(`select date_trunc('week', $1::date)::date::text as d`, [zero]))[0].d;
  const insert = id => `insert into b2b.demand_weeks values (${id}, '${monday}', 1, 1000, 0, 0, 0, 0, 0)`;
  check('...writing: A may add its own row, not B\'s; an update of B\'s rows touches none, of its own does',
    [await asStore(idA, insert(idA)), await asStore(idA, insert(idB)), await asStore(idA, `update b2b.demand_weeks set week = week where store_id = ${idB}`),
     await asStore(idB, `update b2b.demand_weeks set week = week where store_id = ${idB}`)], [1, '42501', 0, 1]);
  await read(Av.view);
  check('...and the setting does not outlive the request', (await rows(`select nullif(current_setting('b2b.store_id', true), '') as s`))[0].s, null);
  check('both tables have row level security on', (await rows(`select relrowsecurity as r from pg_class where relname in ('demand_weeks', 'demand_products')`)).map(r => r.r), [true, true]);

  /* ------------------------------------------------- what a view key is not */

  const csv = 'product_id,batch_id,category,route,name,brand,coa_url,in_stock\nSKU-1,LOT-9,flower,smoking,x,x,https://lab.example/x.pdf,yes\n';
  const post = (h, k, b, type) => send(h, { method: 'POST', headers: { 'content-type': type, origin: OA, authorization: `Bearer ${k}` }, body: b });
  const ballot = k => JSON.stringify({ key: k, candidate: 'SKU-1', score: 80, band: 'Good', palateSize: 2, vote: 'up' });
  const getFeed = k => send(feed, { headers: { origin: OA } }, `?key=${k}`);
  check('a view key uploads nothing, reads no feed and votes on nothing', [(await post(catalog, Av.view, csv, 'text/csv')).status, (await getFeed(Av.view)).status, (await post(vote, Av.view, ballot(Av.view), 'text/plain')).status], [401, 400, 400]);
  check('control: the right keys do', [(await getFeed(A.public)).status, (await post(vote, '', ballot(A.public), 'text/plain')).status], [200, 204]);

  dbDown = true;
  check('a database that does not answer is a 503 on both, never an empty page', [(await read(Av.view)).status, (await contribute(A.public, OA, body)).status], [503, 503]);
  dbDown = false;

  /* ----------------------------------------------- the browser's own sums */

  const today = '2026-12-22';
  const F = { store: { window_months: 12 }, batches: ['a', 'b', 'c', 'd'].map((id, i) => ({ batch_id: id, product_id: `P${id}`, list_position: i, category: i === 3 ? 'vape' : 'flower',
    route: i === 3 ? 'inhalation' : 'smoking', name: id, in_stock: i > 0, usable: true, terps: [{ limonene: 1 }, { limonene: 1, myrcene: 0.1 }, { limonene: 1, myrcene: 0.9 }, { limonene: 1 }][i] })) };
  const bought = ids => ids.map(batchId => ({ batchId, day: '2026-12-01' }));
  check('under three batches nothing is made to send', RANK.demand(F, bought(['a', 'b']), { today }), null);
  const mine = RANK.demand(F, bought(['a', 'b', 'd']), { today });
  const all = RANK.palateFrom(F, bought(['a', 'b', 'd']), [], { today });
  const bandOf = b => M.matchBand(M.cosine(M.normalize(all.vector), M.normalize(b.terps)))[1];
  const inStock = F.batches.filter(b => b.in_stock);
  check('from three: palateFrom()\'s own palate over every category, and the in-stock products matchBand() calls Strong and Good',
    [mine.vector, [...mine.close].sort(), [...mine.related].sort()],
    [all.vector, inStock.filter(b => bandOf(b) === 'Strong').map(b => b.product_id), inStock.filter(b => bandOf(b) === 'Good').map(b => b.product_id)]);
  check('...of both kinds in this feed, so the check says something', [mine.close.length > 0, mine.related.length > 0], [true, true]);

  const flat = { citrus: 20, earthy: 20, spice: 20, pine: 20, floral: 10, herbal: 10 };
  const flags = (d, m, n) => PAGE.gaps({ ...flat, ...d }, { ...flat, ...m }, n).filter(r => r.flagged).map(r => r.family);
  check('a gap: 5.0 points and 1.25 times flags, 4.9 points does not', [flags({ citrus: 25 }, {}, 30), flags({ citrus: 24.9 }, {}, 30)], [['citrus'], []]);
  check('...5 points on a large share is not 1.25 times', flags({ citrus: 45 }, { citrus: 40 }, 30), []);
  check('...29 shoppers flag nothing', flags({ citrus: 60 }, {}, 29), []);
  check('...a family the menu lacks can be flagged; demand under the menu never', [flags({ pine: 6 }, { pine: 0 }, 30), flags({ citrus: 1 }, { citrus: 90 }, 30)], [['pine'], []]);
  check('change: last week less the one before; null when either is hidden',
    [PAGE.change([{ enough: true, mix: flat }, { enough: true, mix: { ...flat, citrus: 23.4 } }]).citrus, PAGE.change([{ enough: false }, { enough: true, mix: flat }])], [3.4, null]);
  const menu = PAGE.menuMix([...Object.values(PANELS), {}]);
  const want = BAR.familyShares(M.averageProfiles(Object.values(PANELS).map(terps => ({ terps }))));
  check('the menu mix is averageProfiles() over the readable panels, an empty one left out',
    [menu.readable, BAR.FAMILY_ORDER.filter(f => Math.abs(menu.mix[f] - want[f] * 100) > 0.1001)], [3, []]);
  check('...and no panel is no mix', PAGE.menuMix([]), { mix: null, readable: 0 });
  check('a mix drawn through asTerps() comes back as itself', BAR.FAMILY_ORDER.filter(f => Math.abs(BAR.familyShares(PAGE.asTerps(flat))[f] * 100 - flat[f]) > 1e-9), []);

  /* --------------------------------------------------------- end of license */

  const dry = await cmd(['delete-store', 'rose', '--yes']);
  check('delete-store takes the store\'s totals with it, and leaves B\'s', [dry.r.deleted, (await weekRows(idA)).length, (await productRows(idA)).length, (await read(Bv.view)).text], [true, 0, 0, readB.text]);
  check('...and its key opens nothing', (await read(Av.view)).status, 401);
  await cmd(['revoke', 'rose-city']);
  check('a bare revoke ends the view key too', (await read(Bv.view)).status, 401);

  /* ----------------------------------------------------------------- words */

  const files = ['netlify/functions/b2b-demand.js', 'netlify/functions/b2b-demand-view.js', 'netlify/functions/lib/b2b-demand.js', 'b2b/demand/index.html',
    `js/${builtFiles(path.join(ROOT, 'js'), 'b2b-demand', 'js')[0]}`, `css/${builtFiles(path.join(ROOT, 'css'), 'b2b-demand', 'css')[0]}`,
    'supabase/migrations/20261222120000_nose_b2b_demand.sql'];
  /* .focus() and :focus are the browser's own names for the keyboard's place */
  check('no word about effects in any of these files, comments included',
    files.flatMap(f => effectWords(fs.readFileSync(path.join(ROOT, f), 'utf8').replace(/\.focus\(\)|:focus\b/g, '')).map(w => `${f}: ${w}`)), []);
  check('no console line holds a key or an origin', logged.filter(l => /n[spv]k_|example\.com/.test(l)), []);
  check('nothing tried to leave the machine', sockets, []);
}

main().then(() => {
  finished = true;
  if (VERBOSE) console.log(`${checks} checks, ${failures} failed`);
  if (failures) { console.log(`b2b-demand: ${failures} FAILED`); process.exitCode = 1; }
  else console.log('b2b-demand clean');
}, e => { finished = true; console.log(`FAIL  ${(e && e.stack) || e}`); process.exitCode = 1; });
