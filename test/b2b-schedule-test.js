#!/usr/bin/env node
'use strict';
/* NOSE - the scheduled reader (netlify/functions/b2b-read-scheduled.js) and
 * the catalog status (b2b-status.js), offline. PARSER-HANDOFF s14, "The
 * scheduled reader".
 *
 *   node test/b2b-schedule-test.js   -> "b2b-schedule clean", or FAIL lines and exit 1
 *
 * PGlite with every migration, statements run AS nose_b2b through a stand-in
 * for pg; @netlify/blobs stood in for; the clock, the pause, the fetch, the
 * text extraction and the parser injected. Nothing reaches the network. */

const fs = require('fs');
const os = require('os');
const Module = require('module');
const path = require('path');
const { EventEmitter } = require('events');
const { ROOT, makeBlobs, loadFunctions, quietly } = require('./lib/functions-harness');

const LIB = path.join(ROOT, 'netlify/functions/lib');
const MIGRATIONS = path.join(ROOT, 'supabase/migrations');
const HOST = 'db.hidden-host.example';

let finished = false;
process.on('exit', code => {
  if (!finished && code === 0) { process.stderr.write('b2b-schedule: stopped early - NOT clean\n'); process.exitCode = 1; }
});
let failures = 0;
function check(label, actual, expected) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (!ok) failures++;
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${label}${ok ? '' : `\n        got  ${JSON.stringify(actual)}\n        want ${JSON.stringify(expected)}`}`);
}

let pglite = null;
const statements = [];
let dbDown = false;
class FakeClient extends EventEmitter {
  async connect() { if (dbDown) throw new Error(`connect ECONNREFUSED ${HOST}`); }
  async query(sql, params) {
    statements.push(sql);
    await pglite.exec('set role nose_b2b');
    try { return await pglite.query(sql, params); } finally { await pglite.exec('reset role'); }
  }
  async end() {}
}
const FAKE_PG = path.join(ROOT, 'test', '.b2b-schedule-test-pg.js');
const fake = new Module(FAKE_PG, module);
fake.filename = FAKE_PG; fake.loaded = true; fake.exports = { Client: FakeClient };
require.cache[FAKE_PG] = fake;
const resolve = Module._resolveFilename;
Module._resolveFilename = function (request, ...rest) { return request === 'pg' ? FAKE_PG : resolve.call(this, request, ...rest); };

(async () => {
  const { PGlite } = await import('@electric-sql/pglite');
  pglite = new PGlite();
  for (const f of fs.readdirSync(MIGRATIONS).filter(f => f.endsWith('.sql')).sort()) {
    await pglite.exec(fs.readFileSync(path.join(MIGRATIONS, f), 'utf8'));
  }
  const sql = async (text, params) => (await pglite.query(text, params)).rows;

  require(path.join(LIB, 'version.js')).pin({ deployContext: 'production', parserVersion: 'test', extractorVersion: 'test' });
  const b2b = require(path.join(LIB, 'b2b-store.js'));
  const reading = require(path.join(LIB, 'b2b-read.js'));
  const status = require(path.join(LIB, 'b2b-status.js'));
  const schedule = require(path.join(LIB, 'b2b-schedule.js'));

  const blobs = makeBlobs();
  const [scheduled, statusFn] = await loadFunctions(blobs,
    ['netlify/functions/b2b-read-scheduled.js', 'netlify/functions/b2b-status.js']);

  const addStore = async slug => (await sql(`insert into b2b.stores (slug, display_name) values ($1, 'A shop') returning id::text as id`, [slug]))[0].id;
  const link = name => `https://reports.hidden-lab.example/${name}`;
  const addBatch = (store, id, name = id, listedDaysAgo = 0) => sql(
    `insert into b2b.batches (store_id, batch_id, product_id, list_position, category, route, name, coa_url, in_stock, first_listed_on, last_listed_on)
     values ($1, $2, $2, 1, 'flower', 'smoking', 'A jar', $3, true, (now() at time zone 'UTC')::date - $4::int, (now() at time zone 'UTC')::date - $4::int)`,
    [store, id, name === null ? null : link(name), listedDaysAgo]);
  const reads = async () => sql(`select batch_id, fetched, usable, read_url, reject_reasons as why from b2b.batch_reads order by store_id, batch_id`);
  const row = async id => (await reads()).find(r => r.batch_id === id);
  const yesterday = () => sql(`update b2b.batch_reads set read_on = read_on - 1`);

  /* The injected world. */
  let clock = Date.parse('2026-12-04T10:23:00Z');
  let cost = 0;                 // ms one fetch takes on the injected clock
  let hang = new Set();
  let gone = new Set();
  const asked = [];
  const options = (extra = {}) => ({
    now: () => clock,
    wait: async ms => { clock += ms; },
    fetch: async url => {
      const name = url.pathname.slice(1);
      asked.push(name);
      clock += cost;
      if (hang.has(name)) return new Promise(() => {});
      if (gone.has(name)) return { error: 'Could not reach that address.' };
      return { buffer: Buffer.from(name), finalUrl: url };
    },
    extract: async () => 'x'.repeat(300),
    parse: () => ({ usable: true, lab: 'A lab', productClass: 'flower', terps: { limonene: 1 }, totalTerpenes: 1, rejectReasons: [], warnings: [] }),
    ...extra
  });
  const logs = [];
  const runOnce = async extra => {
    asked.length = 0;
    const r = await quietly(() => scheduled(new Request('https://nose.test/'), {}, options(extra)));
    logs.push(...r.lines);
    return [...asked];
  };

  const env = { B2B_ENABLED: '1', NOSE_B2B_DB_URL: `postgres:${"//"}nose_b2b.abc:pw@${HOST}:6543/postgres` };

  /* ------------------------------------------------------------ switched off */
  process.env.NOSE_B2B_DB_URL = env.NOSE_B2B_DB_URL;
  delete process.env.B2B_ENABLED;
  const alpha = await addStore('alpha-hidden-shop');
  await addBatch(alpha, 'A1');
  await runOnce();
  const off = await quietly(() => statusFn(new Request('https://nose.test/')));
  check('flag off: no statement, no Blobs call, no fetch; the status function is a plain 404',
    [statements.length, blobs.calls.length, asked.length, off.value.status], [0, 0, 0, 404]);
  process.env.B2B_ENABLED = '1';

  /* ------------------------------------------------------------ the status */
  const ask = async () => { const r = await quietly(() => statusFn(new Request('https://nose.test/'))); logs.push(...r.lines); return [r.value.status, await r.value.text()]; };
  check('no run recorded yet: 503', await ask(), [503, '{"stale":true}']);
  const realNow = Date.now();
  clock = realNow;
  check('a run reads the one due link', await runOnce(), ['A1']);
  check('a fresh run, a fresh catalog: 200, and nothing but the yes/no', await ask(), [200, '{"stale":false}']);
  check('...the record holds a time and a yes/no', Object.keys(blobs.read('b2b-status', 'catalog')), ['ranAt', 'stale']);
  statements.length = 0;
  await ask();
  check('...asking makes no database statement', statements.length, 0);
  const today = '2026-12-04';
  const s = (slug, lastListedOn) => status.anyStale([{ slug, lastListedOn }], today);
  check('stale after more than 2 days; never uploaded is not stale; the test store is left out',
    [s('x', '2026-12-02'), s('x', '2026-12-01'), s('x', null), s('nose-test-store', '2026-01-01')], [false, true, false, false]);
  check('an old or malformed record is stale', [
    status.verdict({ ranAt: new Date(realNow - status.MAX_RUN_AGE_MS - 1).toISOString(), stale: false }, realNow),
    status.verdict({ stale: false }, realNow), status.verdict(null, realNow),
    status.verdict({ ranAt: new Date(realNow).toISOString(), stale: true }, realNow)], [true, true, true, true]);

  const testShop = await addStore('nose-test-store');
  await addBatch(testShop, 'T1', null, 30);
  await addStore('never-uploaded-hidden-shop');
  await runOnce();
  check('an old test store and a store that never uploaded: still 200', (await ask())[0], 200);
  await sql(`update b2b.batches set first_listed_on = first_listed_on - 3, last_listed_on = last_listed_on - 3 where store_id = $1`, [alpha]);
  await runOnce();
  check('a real store with no upload for 3 days: 503', await ask(), [503, '{"stale":true}']);
  await sql(`update b2b.batches set last_listed_on = last_listed_on + 3 where store_id = $1`, [alpha]);
  dbDown = true;
  const before = blobs.read('b2b-status', 'catalog').ranAt;
  clock += 3600e3;
  check('database down: no fetch, and the record is not renewed, so it ages out', [await runOnce(), blobs.read('b2b-status', 'catalog').ranAt === before], [[], true]);
  dbDown = false;

  /* ------------------------------------------------------------ what is due */
  statements.length = 0;
  check('nothing due: no fetch', await runOnce(), []);
  check('...and nothing written', statements.filter(q => /insert/i.test(q)).length, 0);

  const beta = await addStore('beta-hidden-shop');
  await addBatch(alpha, 'A2');
  await addBatch(alpha, 'A3');
  await addBatch(beta, 'B1');
  await addBatch(beta, 'B2');
  gone = new Set(['A2']);
  const first = await runOnce();
  check('stores take turns', [first.length, first[0][0] !== first[1][0], first[1][0] !== first[2][0]], [4, true, true]);
  check('a link that gave no report is not tried again the same day', await runOnce(), []);
  await yesterday();
  await addBatch(beta, 'B3');
  check('the next day: never-read first, then the one that gave no report', await runOnce(), ['B3', 'A2']);

  const order = [];
  for (const [i, ids] of [['C1', 'D1'], ['C2', 'D2'], ['C3', 'D3'], ['C4', 'D4']].entries()) {
    await addBatch(alpha, ids[0]); await addBatch(beta, ids[1]);
    clock = Date.parse('2026-12-05T00:23:00Z') + i * 3600e3;
    order.push((await runOnce())[0][0]);
  }
  check('which store goes first changes from run to run', new Set(order).size, 2);

  /* ------------------------------------------------------------ the budget */
  for (const n of [1, 2, 3, 4, 5, 6]) await addBatch(alpha, `E${n}`);
  cost = 5000;
  const some = await runOnce();
  check('no new read starts after 12 s: reads of 5 s with a 1 s pause start at 0, 6 and no later', some.length, 2);
  cost = 0;
  check('...the rest come on later runs', (await runOnce()).length, 4);

  /* ------------------------------------------------------------ a dead read */
  await addBatch(alpha, 'H1');
  await addBatch(alpha, 'H2');
  hang = new Set(['H1']);
  const hung = await runOnce({ hardStopMs: 50 });
  check('a read that never returns: the run ends, starting nothing more', hung, ['H1']);
  const dead = await row('H1');
  check('...and the attempt row is left: not fetched, today\'s, in plain words',
    [dead.fetched, dead.usable, dead.read_url, dead.why], [false, false, link('H1'), [reading.ATTEMPT_REASON]]);
  check('...the next run the same day takes the others, not the dead one', await runOnce(), ['H2']);
  await yesterday();
  hang = new Set();
  check('...and a day later it is read', [(await runOnce()).includes('H1'), (await row('H1')).fetched], [true, true]);

  /* ------------------------- a stale or late write takes no served row */
  const feedRow = async () => (await sql(b2b.FEED_SQL, [alpha])).find(r => r.batch_id === 'H1');
  const served = JSON.stringify(await feedRow());
  const stored = async () => JSON.stringify(await sql(`select * from b2b.batch_reads where batch_id = 'H1'`));
  const kept = await stored();
  const output = { usable: true, lab: 'Late lab', productClass: 'flower', terps: { myrcene: 2 }, totalTerpenes: 2 };
  const refusal = { usable: false, rejectReasons: ['no'] };
  const stands = async w => [w.written, await stored() === kept, JSON.stringify(await feedRow()) === served];
  const old = link('an-older-link');
  check('the served reading is there to begin with', JSON.parse(served).usable, true);
  check('a "no report" for a link the batch no longer has writes nothing', await stands(await b2b.upsertUnfetched(alpha, 'H1', old, 'x')), [false, true, true]);
  check('...nor a reading of that link', await stands(await b2b.upsertRead(alpha, 'H1', output, { readUrl: old })), [false, true, true]);
  check('...nor a refusal of that link', await stands(await b2b.upsertRead(alpha, 'H1', refusal, { readUrl: old })), [false, true, true]);
  check('...nor a reading given with no link', await stands(await b2b.upsertRead(alpha, 'H1', output)), [false, true, true]);
  check('a late "no report" for the same link leaves its successful reading', await stands(await b2b.upsertUnfetched(alpha, 'H1', link('H1'), 'x')), [false, true, true]);
  await addBatch(alpha, 'G1');
  const first1 = await b2b.upsertRead(alpha, 'G1', output, { readUrl: old });
  const first2 = await b2b.upsertUnfetched(alpha, 'G1', old, 'x');
  check('a stale write makes no first row either', [first1.written, first2.written, await row('G1')], [false, false, undefined]);
  /* The overlap itself: while the scheduled read is in flight another writer
     stores a reading - of a new link the catalog now has, or of the same one. */
  for (const [what, changed, lost] of [['the link changed, a late reading', true, false], ['the link changed, a late "no report"', true, true],
    ['the same link, a late "no report"', false, true]]) {
    await sql(`update b2b.batches set coa_url = $1 where batch_id = 'G1'`, [link('G1')]);
    await sql(`delete from b2b.batch_reads where batch_id = 'G1'`);
    const real = options();
    const theirs = changed ? link('G1-new') : link('G1');
    let ran = false;
    await runOnce({ fetch: async url => {
      ran = true;
      await sql(`update b2b.batches set coa_url = $1 where batch_id = 'G1'`, [theirs]);
      await b2b.upsertRead(alpha, 'G1', { ...output, lab: 'Their lab' }, { readUrl: theirs });
      return lost ? { error: 'Could not reach that address.' } : real.fetch(url);
    } });
    const [after] = await sql(`select read_url, usable, lab from b2b.batch_reads where batch_id = 'G1'`);
    check(`a run overlapped: ${what} - the other writer's reading stands`, [ran, after.read_url, after.usable, after.lab], [true, theirs, true, 'Their lab']);
  }
  await b2b.upsertRead(alpha, 'H1', refusal, { readUrl: link('H1') });
  check('a reading of the batch\'s own link still replaces the one before (--reread after a parser change)', (await row('H1')).usable, false);

  /* ------------------------------- a file past the limits on reading a PDF */
  /* The real extractor and parser read here: only the fetch is stood in. A
     file that asks for far more memory than a report does, and one that keeps
     the reader busy past its limit (lib/extract-guard.js), are each refused in
     their own turn; the run goes on to the other links, and none of them is
     the read that runs past the run's own clock. The time limit is set short
     for this run so that the test is. */
  const heavy = require('./lib/heavy-pdf');
  const { SCANNER } = require(path.join(LIB, 'read-report.js'));
  const bytesOf = { Z1: await heavy.bigStream(400, true), Z2: fs.readFileSync(path.join(ROOT, 'test/fixtures/pdf/KAY-CAR-001.pdf')),
                    Z3: fs.readFileSync(path.join(ROOT, 'test/fixtures/pdf/KAY-PRR-001.pdf')), Z4: heavy.nestedForms(26) };
  for (const id of ['Z1', 'Z2', 'Z4']) await addBatch(alpha, id);
  await addBatch(beta, 'Z3');
  const { extractCoaTextGuarded } = require(path.join(LIB, 'extract-guard.js'));
  const logsBefore = logs.length;
  const began = Date.now();
  const viaRun = await runOnce({ extract: data => extractCoaTextGuarded(data, { limits: { WALL_MS: 2500 } }), parse: undefined,
    fetch: async url => { const name = url.pathname.slice(1); asked.push(name); return { buffer: bytesOf[name] || Buffer.from(name), finalUrl: url }; } });
  const took = Date.now() - began;
  const [z1, z2, z3, z4] = [await row('Z1'), await row('Z2'), await row('Z3'), await row('Z4')];
  check('a run with two links whose files are refused: every link is tried', ['Z1', 'Z2', 'Z3', 'Z4'].map(n => viaRun.includes(n)), [true, true, true, true]);
  check('...each refused one is written as a PDF that could not be read, in the scanner\'s own sentence',
    [z1, z4].map(z => [z.fetched, z.usable, z.why]), [[true, false, [SCANNER.unreadable]], [true, false, [SCANNER.unreadable]]]);
  check('...and the other two are read and kept as usual', [z2.usable, z3.usable], [true, true]);
  check('...the refused ones cost this run a few seconds, not its time: no read ran past the run\'s clock',
    [took < 12000, logs.slice(logsBefore).some(l => l.includes(schedule.LOG.late))], [true, false]);

  /* a reader that cannot start, or is slow to start, refuses the file - and the run goes on to the next link */
  for (const id of ['S1', 'S2']) await addBatch(alpha, id);
  const noStartFile = path.join(os.tmpdir(), 'nose-schedule-never-ready.js');
  fs.writeFileSync(noStartFile, "setInterval(() => {}, 1000);");
  const bytesS = fs.readFileSync(path.join(ROOT, 'test/fixtures/pdf/KAY-CAR-001.pdf'));
  const viaSlowStart = await runOnce({ extract: data => extractCoaTextGuarded(data, { workerFile: noStartFile, limits: { START_MS: 200 } }), parse: undefined,
    fetch: async url => { asked.push(url.pathname.slice(1)); return { buffer: bytesS, finalUrl: url }; } });
  fs.unlinkSync(noStartFile);
  const [s1, s2] = [await row('S1'), await row('S2')];
  check('a reader that is not ready within its start window: every link is tried, each refused as a PDF that could not be read - none read without the limit',
    [['S1', 'S2'].map(n => viaSlowStart.includes(n)), [s1, s2].map(z => [z.fetched, z.usable, z.why])],
    [[true, true], [[true, false, [SCANNER.unreadable]], [true, false, [SCANNER.unreadable]]]]);

  /* ------------------------------------------------------------ the logs */
  await addBatch(alpha, 'F1');
  await sql(`update b2b.batches set coa_url = $1 where batch_id = 'F1'`, ['https://10.0.0.7/private']);
  check('a private address is never requested', await runOnce(), []);
  check('...and its row keeps the scanner\'s words', (await row('F1')).fetched, false);
  dbDown = true;
  await runOnce();
  dbDown = false;
  check('the logs hold fixed lines and a count: no store, link, batch or host',
    [logs.length > 0, logs.filter(l => /hidden|example|nose-test-store|https?:|\b[A-H]\d\b/.test(l))], [true, []]);
  check('every line is one of the fixed ones', logs.filter(l => !Object.values(schedule.LOG).some(x => l.includes(x)) && !l.includes(require(path.join(LIB, 'extract-guard.js')).LOG.noWorker) && !/b2b-read: \d+ read$/.test(l)), []);
  check('the schedule is hourly', (await import(require('url').pathToFileURL(path.join(ROOT, 'netlify/functions/b2b-read-scheduled.js')).href)).config.schedule, '23 * * * *');

  finished = true;
  if (failures) { console.log(`b2b-schedule: ${failures} FAILED`); process.exitCode = 1; }
  else console.log('b2b-schedule clean');
})().catch(e => { console.log(`FAIL  ${e && e.stack}`); process.exitCode = 1; });
