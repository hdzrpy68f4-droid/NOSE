#!/usr/bin/env node
'use strict';
/* NOSE - the operator's alert record, offline: netlify/functions/lib/ops-alerts.js,
 * the public yes-or-no netlify/functions/ops-status.js, and the daily purge in
 * errors-purge.js.
 *
 *   node test/ops-alerts-test.js     -> "ops-alerts clean", or FAIL lines and exit 1
 *
 * Driven through the same stand-in for @netlify/blobs the other function tests
 * use (test/lib/functions-harness.js). What it pins down:
 *   - one entry per <kind>/<UTC day>/<key>, written once, then counted; a warm
 *     instance does not touch Blobs again within a minute
 *   - nothing personal reaches the store: a key that is a link, an address or an
 *     email is replaced, the time is rounded to the hour
 *   - raiseAlert never throws, and never waits past its limit for a hung Blobs
 *   - pendingAlerts counts 72 hours and answers kinds only
 *   - the purge deletes what is older and keeps what is not
 *   - ops-status answers 200/503 with the one word, cached a minute, GET and HEAD
 *     only, never behind the dispensary switch, and says nothing of kind or key
 */
for (const k of ['NETLIFY_SITE_ID', 'NETLIFY_AUTH_TOKEN', 'NETLIFY_BLOBS_CONTEXT', 'B2B_ENABLED']) delete process.env[k];

const fs = require('fs');
const path = require('path');
const { ROOT, makeBlobs, loadFunctions, quietly } = require('./lib/functions-harness.js');

let finished = false;
process.on('exit', code => {
  if (!finished && code === 0) { process.stderr.write('ops-alerts: stopped before the last check - NOT clean\n'); process.exitCode = 1; }
});
let failures = 0;
function check(label, actual, expected) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (!ok) failures++;
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${label}${ok ? '' : `\n        got  ${JSON.stringify(actual)}\n        want ${JSON.stringify(expected)}`}`);
}

const HOUR = 3600e3;
const TODAY = () => new Date().toISOString().slice(0, 10);

async function main() {
  const ops = require(path.join(ROOT, 'netlify/functions/lib/ops-alerts.js'));
  const blobs = makeBlobs();
  const [status, purge] = await loadFunctions(blobs, ['netlify/functions/ops-status.js', 'netlify/functions/errors-purge.js']);
  ops._setStoreFactory(o => blobs.getStore(o));
  const raw = () => blobs.stores.get('ops-alerts') || new Map();
  const entries = () => [...raw().keys()].sort();
  const val = k => JSON.parse(raw().get(k).text);
  const reset = () => { blobs.stores.delete('ops-alerts'); blobs.calls.length = 0; blobs.opened.length = 0; ops._forgetRaised(); };
  const put = (kind, at, key = 'x') => blobs.getStore('ops-alerts').setJSON(`${kind}/${new Date(at).toISOString().slice(0, 10)}/${key}`, { at, count: 1 });
  const ask = (method = 'GET') => quietly(() => status(new Request('https://nose-app.com/.netlify/functions/ops-status', { method })));

  /* ------------------------------------------------------------ raiseAlert */
  check('the public surface: three functions, three kinds, one store',
    [typeof ops.raiseAlert, typeof ops.pendingAlerts, typeof ops.purgeAlerts, ops.KINDS, ops.STORE_NAME],
    ['function', 'function', 'function', ['archive-cap', 'vote-cap', 'auth-spike'], 'ops-alerts']);
  check('...and an ES module function gets the same names from the CommonJS file',
    Object.keys(await import(require('url').pathToFileURL(path.join(ROOT, 'netlify/functions/lib/ops-alerts.js')).href)).includes('raiseAlert'), true);

  reset();
  const t0 = Date.now();
  const r1 = await ops.raiseAlert('archive-cap', TODAY());
  check('a first raise writes one entry under <kind>/<UTC day>/<key>: at (rounded to the hour) and a count of 1',
    [r1, entries(), val(`archive-cap/${TODAY()}/${TODAY()}`).count, val(`archive-cap/${TODAY()}/${TODAY()}`).at % HOUR === 0,
      Math.abs(val(`archive-cap/${TODAY()}/${TODAY()}`).at - t0) < HOUR + 1000],
    [true, [`archive-cap/${TODAY()}/${TODAY()}`], 1, true, true]);
  check('...in the strongly consistent store "ops-alerts"', blobs.opened.every(o => o.name === 'ops-alerts' && o.consistency === 'strong'), true);
  const callsAfterFirst = blobs.calls.length;
  await ops.raiseAlert('archive-cap', TODAY());
  check('a warm instance does not touch Blobs again for the same entry within the minute', blobs.calls.length, callsAfterFirst);

  ops._forgetRaised();
  await ops.raiseAlert('archive-cap', TODAY());
  ops._forgetRaised();
  await ops.raiseAlert('archive-cap', TODAY());
  check('another instance raising it again adds to the count and writes no second entry',
    [entries().length, val(`archive-cap/${TODAY()}/${TODAY()}`).count], [1, 3]);

  reset();
  await ops.raiseAlert('vote-cap', 'nose-test-store');
  await ops.raiseAlert('auth-spike');
  await ops.raiseAlert('vote-cap', 'another-store');
  check('each kind and each key is its own entry; no key is "_"',
    entries(), [`auth-spike/${TODAY()}/_`, `vote-cap/${TODAY()}/another-store`, `vote-cap/${TODAY()}/nose-test-store`]);

  reset();
  const personal = ['203.0.113.7', '2001:db8::1', 'https://lab.example/r.pdf', 'someone@example.test', 'a b', 'x'.repeat(41), '', null, 7, { a: 1 }, 'a/b'];
  for (const p of personal) { ops._forgetRaised(); await ops.raiseAlert('auth-spike', p); }
  check('a key that is an address, a link, an email, long, odd or not text is replaced by "_" - one entry, never the key',
    [entries(), JSON.stringify([...raw().values()]).includes('example')], [[`auth-spike/${TODAY()}/_`], false]);

  reset();
  const never = [];
  for (const [k, key] of [['nope', 'x'], [undefined, undefined], [null, null], [{}, {}], ['archive-cap/x', 'y'], ['__proto__', 'z']]) {
    try { never.push(await ops.raiseAlert(k, key)); } catch { never.push('THREW'); }
  }
  check('an unknown or malformed kind is refused quietly: false, nothing written, nothing thrown', [never, entries()], [never.map(() => false), []]);

  /* never throws, never waits long */
  const quietLines = [];
  const hung = { setJSON: () => new Promise(() => {}), getWithMetadata: async () => null };
  ops._forgetRaised();
  const h0 = Date.now();
  const hungRun = await quietly(() => ops.raiseAlert('archive-cap', 'hung', { store: hung }));
  const waited = Date.now() - h0;
  check('Blobs that never answers: false after the limit (400 ms), not later, one fixed line with no detail',
    [hungRun.value, waited >= 350 && waited < 1000, hungRun.lines], [false, true, ['error: ops-alerts: an alert could not be recorded']]);
  const throwing = { setJSON: async () => { throw new Error('connect ECONNREFUSED 203.0.113.7:6543 SECRET-MARKER'); } };
  ops._forgetRaised();
  const thrown = await quietly(() => ops.raiseAlert('archive-cap', 'k', { store: throwing }));
  check('a store that throws: false, the reason is not logged', [thrown.value, thrown.lines], [false, ['error: ops-alerts: an alert could not be recorded']]);
  ops._forgetRaised();
  const noEtag = await quietly(() => ops.raiseAlert('archive-cap', 'k', { store: { setJSON: async () => ({ modified: true }) } }));
  check('a conditional write answered "modified" with no ETag is not counted as recorded (@netlify/blobs 10.x does that on a 401, 403, 503)',
    noEtag.value, false);
  ops._forgetRaised();
  const failedOpen = await quietly(() => ops.raiseAlert('archive-cap', 'k', { store: undefined }));
  /* with the test factory still installed the default store works; with none, the real package is asked and refuses outside Netlify */
  const was = ops._setStoreFactory(() => { throw new Error('no Netlify environment'); });
  ops._forgetRaised();
  const noEnv = await quietly(() => ops.raiseAlert('archive-cap', 'k'));
  ops._setStoreFactory(was);
  check('no Blobs environment at all: false, one fixed line, nothing thrown', [noEnv.value, noEnv.lines], [false, ['error: ops-alerts: an alert could not be recorded']]);
  check('(the raise before it, with the test store installed, simply worked)', failedOpen.value, true);

  /* ---------------------------------------------------------- pendingAlerts */
  reset();
  const now = Date.now();
  check('no entry: attention false, no kinds', await ops.pendingAlerts(now), { attention: false, kinds: [] });
  await put('archive-cap', now - 71 * HOUR);
  check('an alert 71 hours old is pending: kinds only, no key, no count, no time',
    await ops.pendingAlerts(now), { attention: true, kinds: ['archive-cap'] });
  await put('vote-cap', now - 2 * HOUR, 'store-a');
  await put('vote-cap', now - 3 * HOUR, 'store-b');
  check('two stores in one kind give the kind once; kinds are sorted', await ops.pendingAlerts(now), { attention: true, kinds: ['archive-cap', 'vote-cap'] });
  check('the same record read 2 hours later: the 71-hour alert has aged out (73 hours), the others stay',
    await ops.pendingAlerts(now + 2 * HOUR), { attention: true, kinds: ['vote-cap'] });
  check('...and 80 hours on, nothing is pending', await ops.pendingAlerts(now + 80 * HOUR), { attention: false, kinds: [] });
  await blobs.getStore('ops-alerts').setJSON('stray/2026-01-01/x', { at: now });
  await blobs.getStore('ops-alerts').set('archive-cap/not-a-day/x', '{"at":1}');
  check('an entry that is not one of ours, or has no day, never counts', (await ops.pendingAlerts(now + 80 * HOUR)).attention, false);
  const brokenList = makeBlobs(); brokenList.failList.add('ops-alerts');
  let threw = null;
  try { await ops.pendingAlerts(now, { store: brokenList.getStore('ops-alerts') }); } catch (e) { threw = String(e.message); }
  check('a store that cannot be listed makes pendingAlerts throw (the caller decides what that means)', threw !== null, true);

  /* ------------------------------------------------------------ purgeAlerts */
  reset();
  await put('archive-cap', now - 73 * HOUR, 'old');
  await put('auth-spike', now - 200 * HOUR, 'older');
  await put('vote-cap', now - 71 * HOUR, 'fresh');
  await blobs.getStore('ops-alerts').setJSON('stray/2026-01-01/x', { at: now });
  const purged = await ops.purgeAlerts(now);
  check('purgeAlerts deletes entries older than 72 hours and strays, keeps the rest, and counts',
    [purged, entries().map(k => k.split('/')[0])], [{ scanned: 4, deleted: 3, failed: 0 }, ['vote-cap']]);
  blobs.failDelete.add('ops-alerts');
  await put('auth-spike', now - 100 * HOUR, 'stuck');
  check('a delete that fails is counted, not thrown', (await ops.purgeAlerts(now)).failed, 1);
  blobs.failDelete.clear();

  /* The daily purge function runs it, whatever else it does. */
  reset();
  await put('archive-cap', Date.now() - 90 * HOUR, 'old');
  await put('archive-cap', Date.now() - 1 * HOUR, 'fresh');
  const day = n => new Date(Date.now() - n * 86400e3).toISOString().slice(0, 10);
  await blobs.getStore('client-errors').setJSON(`errors/${day(91)}/aaaaaaaaaaaa/${'a'.repeat(32)}`, { v: 2 });
  const purgeRun = await quietly(() => purge());
  check('errors-purge also clears alerts older than 72 hours, and its own reply is unchanged',
    [purgeRun.value.status, JSON.parse(await purgeRun.value.text()).deleted, entries().map(k => k.split('/')[2]), purgeRun.lines.length],
    [200, 1, ['fresh'], 2]);
  check('...its extra log line holds counts only', purgeRun.lines.filter(l => /ops alerts/.test(l)), ['log: [errors-purge] ops alerts {"deleted":1,"failed":0}']);
  const quietPurge = await quietly(() => purge());
  check('with nothing to clear it logs no extra line (the original single line stands)', quietPurge.lines.length, 1);
  blobs.failList.add('ops-alerts');
  const failedPurge = await quietly(() => purge());
  check('an alert store that cannot be listed does not stop the error-report purge: still 200, one fixed extra line',
    [failedPurge.value.status, failedPurge.lines.filter(l => /ops alerts/.test(l))], [200, ['error: [errors-purge] ops alerts could not be purged']]);
  blobs.failList.clear();

  /* ------------------------------------------------------------- ops-status */
  reset();
  let res = (await ask()).value;
  check('nothing raised: 200 {"attention":false}, cached for a minute, JSON',
    [res.status, await res.text(), res.headers.get('cache-control'), res.headers.get('content-type')],
    [200, '{"attention":false}', 'public, max-age=60', 'application/json; charset=utf-8']);
  await ops.raiseAlert('archive-cap', TODAY());
  res = (await ask()).value;
  const body = await res.text();
  check('an alert pending: 503 {"attention":true} and nothing else - no kind, key, count or time',
    [res.status, body, res.headers.get('cache-control')], [503, '{"attention":true}', 'public, max-age=60']);
  check('...HEAD answers the same status', (await ask('HEAD')).value.status, 503);
  check('POST, PUT and DELETE are 405 naming GET and HEAD',
    await (async () => { const out = []; for (const m of ['POST', 'PUT', 'DELETE']) { const r = (await ask(m)).value; out.push([r.status, r.headers.get('allow')]); } return out; })(),
    [[405, 'GET, HEAD'], [405, 'GET, HEAD'], [405, 'GET, HEAD']]);
  /* the whole alert record can be anything: the reply stays two fixed strings */
  reset();
  await put('vote-cap', Date.now(), 'secret-looking-store');
  const odd = (await ask()).value;
  check('with a store name in the record, the reply is still only the word', [odd.status, await odd.text()], [503, '{"attention":true}']);
  reset();
  await put('archive-cap', Date.now() - 100 * HOUR);
  check('an alert older than 72 hours does not hold the status red', [(await ask()).value.status], [200]);
  blobs.failList.add('ops-alerts');
  const unreadable = await ask();
  check('the record unreadable: 503 attention (a monitor that cannot see is not all clear), one fixed log line, no detail',
    [unreadable.value.status, await unreadable.value.text(), unreadable.lines], [503, '{"attention":true}', ['error: ops-status: the alert record could not be read']]);
  blobs.failList.clear();
  const wasOff = process.env.B2B_ENABLED;
  check('the dispensary switch is off in this run, and the status answers anyway (it is not B2B)', [wasOff, (await ask()).value.status !== 404], [undefined, true]);

  /* ---------------------------------------------- the source says the same */
  const src = fs.readFileSync(path.join(ROOT, 'netlify/functions/ops-status.js'), 'utf8').replace(/\/\/[^\n]*/g, '');
  check('ops-status.js reads nothing of the request but its method, and never the dispensary flag',
    [/request\.(headers|url|text|json|formData|arrayBuffer)/.test(src), /b2b-flag|b2bEnabled/.test(src)], [false, false]);
  const lib = fs.readFileSync(path.join(ROOT, 'netlify/functions/lib/ops-alerts.js'), 'utf8');
  check('ops-alerts.js takes neither a request nor Netlify\'s context', [/request|context\.|headers/i.test(lib.replace(/\/\*[\s\S]*?\*\//g, ''))], [false]);

  finished = true;
  if (failures) { console.log(`\nops-alerts: ${failures} failure${failures === 1 ? '' : 's'}`); process.exit(1); }
  console.log('\nops-alerts clean');
}
main().catch(e => { console.error(e); process.exit(1); });
