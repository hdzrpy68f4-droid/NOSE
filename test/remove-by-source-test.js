#!/usr/bin/env node
'use strict';
/* NOSE - scripts/remove-by-source.js, against real Postgres semantics (PGlite)
 * and a stand-in for Netlify Blobs, offline.
 *
 *   node test/remove-by-source-test.js      -> "remove-by-source clean", or FAIL lines and exit 1
 *
 * The flood itself is built, the way a real one fills the archive: a hundred
 * invented reports, every one first fetched from the same host on the same UTC
 * day, saved through the real nose.save_scan, each with its PDF in Blobs - the
 * day's cap reached, a real report refused. Around it: reports from a lab's own
 * host, a report from the same host on another day, one from a subdomain, and a
 * second address holding the same text as one forged report. Then the script:
 * --sources shows the day at its cap and the host; a dry run changes nothing and
 * prints no address; --apply takes every one of the hundred out - rows, PDFs,
 * fingerprints - leaves the others, and frees the day, so the next real scan is
 * kept and the same forged file is refused. A Blobs failure is finished by a
 * second run. Nothing printed may hold report text, an address with a path, a
 * strain or a full fingerprint.
 */

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const store = require(path.join(ROOT, 'netlify/functions/lib/store.js'));
const { removeBySource, listSources, parseArgs } = require(path.join(ROOT, 'scripts/remove-by-source.js'));
const { UsageError, Refusal } = require(path.join(ROOT, 'scripts/remove-document.js'));

const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const SECRET_TEXT = 'PRIVATE-FORGED-TEXT-MARKER';
const FORGER = 'forger.example';
const PRIVATE = [SECRET_TEXT, 'Forged Strain', 'Real Strain', '/r0.pdf', '/real.pdf', 'https://', 'http://'];
const day = n => new Date(Date.now() - n * 86400e3).toISOString().slice(0, 10);

/* Netlify Blobs as @netlify/blobs 10.x answers list(), getWithMetadata() and delete(). */
function standInBlobs() {
  const objects = new Map();
  const deleted = [];
  let failFor = null;
  return {
    objects, deleted,
    failOn(key) { failFor = key; },
    put(key, data, metadata = {}) { objects.set(key, { data: Buffer.from(data), metadata }); },
    async list() { return { blobs: [...objects.keys()].map(key => ({ key, etag: '"e"' })), directories: [] }; },
    async getWithMetadata(key) {
      const o = objects.get(key);
      if (!o) return null;
      return { data: o.data.buffer.slice(o.data.byteOffset, o.data.byteOffset + o.data.length), etag: '"e"', metadata: o.metadata };
    },
    async delete(key) {
      if (key === failFor) throw new Error('Netlify Blobs has generated an internal error (503 status code)');
      deleted.push(key);
      objects.delete(key);
    }
  };
}

async function run(db, log = console.log) {
  let failures = 0;
  const check = (label, actual, expected) => {
    const ok = JSON.stringify(actual) === JSON.stringify(expected);
    if (!ok) failures++;
    log(`${ok ? 'ok  ' : 'FAIL'}  ${label}${ok ? '' : `\n        got  ${JSON.stringify(actual)}\n        want ${JSON.stringify(expected)}`}`);
  };
  const rows = async (sql, params) => (await db.query(sql, params)).rows;
  const rejects = async fn => { try { await fn(); return null; } catch (e) { return e; } };
  const printed = [];
  const capture = () => { const lines = []; return { lines, log: l => { lines.push(l); printed.push(l); } }; };

  const dir = path.join(ROOT, 'supabase/migrations');
  for (const f of fs.readdirSync(dir).filter(f => f.endsWith('.sql')).sort()) await db.exec(fs.readFileSync(path.join(dir, f), 'utf8'));

  const blobs = standInBlobs();
  const report = lab => ({ lab, strain: 'Real Strain', productClass: 'flower', readBy: 'forward', usable: true, totalTerpenes: 1.5,
    terpenesTested: true, terps: { limonene: 0.7, myrcene: 0.4 }, warnings: [], rejectReasons: [], novelty: [] });
  const bytesOf = name => Buffer.from(`%PDF-1.4 stand-in ${name}`);
  const save = async (name, { url, on = 0, context = 'production', lab = 'Kaycha Labs', text = null }) => {
    const bytes = bytesOf(name);
    const res = await store.saveScan({ sha256: sha(bytes), byteSize: bytes.length, sourceUrl: url, fetchedAt: `${day(on)}T12:00:00Z`,
      extractorVersion: 'x1', text: text || `Certificate of Analysis ${name}\n${SECRET_TEXT}`, parserVersion: 'abc1234', context,
      output: { ...report(lab), strain: name.startsWith('forged') ? 'Forged Strain' : 'Real Strain' } }, { client: db });
    if (res.documentWritten) blobs.put(sha(bytes), bytes, { sourceUrl: url, fetchedAt: day(on) });
    return { key: sha(bytes), res };
  };

  /* --- the archive before the flood: a lab's own reports, an older forger report, a subdomain --- */
  const S = {};
  S.old = await save('real-old', { url: 'https://real-lab.example/old.pdf', on: 30, context: 'backfill', lab: 'ACS Laboratory' });
  S.real1 = await save('real-1', { url: 'https://real-lab.example/real.pdf', on: 2, lab: 'ACS Laboratory' });
  S.real2 = await save('real-2', { url: 'https://real-lab.example/real2.pdf', on: 2, lab: 'ACS Laboratory' });
  S.older = await save('forged-older', { url: `https://${FORGER}/older.pdf`, on: 3, context: 'backfill' });
  S.sub = await save('forged-sub', { url: `https://a.${FORGER}/sub.pdf`, on: 1, context: 'backfill' });
  S.other = await save('real-other-port', { url: `https://${FORGER}:8443/other.pdf`, on: 1, context: 'backfill' });

  /* --- the flood: 100 invented reports from one host today, then a real one --- */
  const flood = [];
  for (let i = 0; i < 100; i++) flood.push(await save(`forged-${i}`, { url: `https://${FORGER}/r${i}.pdf` }));
  const refusedReal = await save('real-late', { url: 'https://real-lab.example/late.pdf', lab: 'Kaycha Labs' });
  check('the flood: 100 forged reports kept, then a real one is refused by the daily cap',
    [flood.filter(f => f.res.documentWritten).length, refusedReal.res.capped === true, blobs.objects.has(refusedReal.key)], [100, true, false]);

  /* a second address holding the same text as forged report 0, as the old save_scan left copies */
  const copyBytes = bytesOf('copy-of-0');
  const copyDoc = (await rows(`insert into nose.documents (sha256, byte_size, first_source_url, first_fetched_on) values ($1, 1, 'https://cdn.example/copy.pdf', $2)
                               returning id::text as id`, [sha(copyBytes), day(0)]))[0].id;
  await db.query(`insert into nose.extractions (document_id, extractor_version, text)
                  select $1::bigint, 'x1', text from nose.extractions where document_id = (select id from nose.documents where sha256 = $2)`, [copyDoc, flood[0].key]);
  blobs.put(sha(copyBytes), copyBytes);
  const docsOfHost = async (host, days) => (await rows(`select count(*)::int as n from nose.documents where lower(split_part(first_source_url, '/', 3)) = $1
                                                        and ($2::date[] is null or first_fetched_on = any($2::date[]))`, [host, days || null]))[0].n;
  const counts = async () => (await rows(`select (select count(*) from nose.documents)::int as d, (select count(*) from nose.extractions)::int as e,
                                                 (select count(*) from nose.parses)::int as p, (select count(*) from nose.removals)::int as r,
                                                 (select count(*) from nose.withheld)::int as w`))[0];
  const start = await counts();
  const startBlobs = blobs.objects.size;
  check('the archive as the flood leaves it: 107 documents (100 forged today, six others around them, one copy) and a PDF for each',
    [start.d, startBlobs], [107, 107]);

  const run1 = async (opts = {}) => {
    const c = capture();
    const res = await removeBySource({ db, blobs, host: FORGER, day: [day(0)], reason: 'notreport', log: c.log, ...opts });
    return { res, lines: c.lines, text: c.lines.join('\n') };
  };

  /* --- parseArgs ------------------------------------------------------------ */
  const parse = line => { try { return parseArgs(line.split(' ')); } catch (e) { return e instanceof UsageError ? 'usage' : e.message; } };
  check('parseArgs refuses what is not a host, a day or a reason, and a removal with no reason',
    ['--host', '--host https://forger.example/r0.pdf', '--host forger.example/x', '--host forger.example', '--host forger.example --reason maybe',
      '--host forger.example --reason notreport --day 2026-13-01', '--host forger.example --reason notreport --limit 0', '--sources --host forger.example',
      '--sources --apply', '--force', '--days 7', '--host a b --reason notreport'].map(parse),
    ['usage', 'usage', 'usage', 'usage', 'usage', 'usage', 'usage', 'usage', 'usage', 'usage', 'usage', 'usage']);
  check('a wildcard must name a whole domain: *.com, *.localhost, *.co.uk, *.com.au, *.127.0.0.1, *.[::1] and *.com:443 are refused; *.example.com and *.example.co.uk are not',
    ['*.com', '*.localhost', '*.co.uk', '*.com.au', '*.127.0.0.1', '*.com:443', '*.[::1]', '*.example.com', '*.example.co.uk', 'localhost'].map(h => parse(`--host ${h} --reason notreport`) === 'usage'),
    [true, true, true, true, true, true, true, false, false, false]);
  check('...and reads a good line, the host in lower case, days given twice, no --apply unless said',
    [parseArgs(['--host', 'Forger.Example', '--day', '2026-12-14', '--day', '2026-12-13', '--reason', 'notreport']),
     parseArgs(['--host', '*.forger.example', '--reason', 'notreport', '--apply']).apply, parseArgs(['--sources', '--days', '3'])],
    [{ sources: false, days: 7, host: 'forger.example', day: ['2026-12-14', '2026-12-13'], reason: 'notreport', limit: 200, apply: false }, true,
     { sources: true, days: 3, host: null, day: [], reason: null, limit: 200, apply: false }]);

  /* --- refusals before anything is touched ----------------------------------- */
  await db.exec('set role nose_writer');
  let asWriter;
  try { asWriter = await rejects(() => run1()); } finally { await db.exec('reset role'); }
  check('as nose_writer it refuses before reading anything', !!asWriter && asWriter instanceof Refusal && /connected as nose_writer/.test(asWriter.message), true);
  const noReason = await rejects(() => removeBySource({ db, blobs, host: FORGER, reason: null, log: () => {} }));
  check('no reason: a usage error', !!noReason && noReason instanceof UsageError, true);

  /* --- --sources: where the day went ----------------------------------------- */
  const s = capture();
  const listed = await listSources({ db, days: 7, log: s.log });
  const st = s.lines.join('\n');
  check('--sources: today is at the cap, and says so', s.lines.some(l => l.startsWith(day(0)) && /AT THE CAP \(100\)/.test(l)), true);
  const hostLine = h => (s.lines.find(l => l.startsWith(h.padEnd(40))) || '').trim().split(/\s+/);
  check('...the forger host: 101 documents (100 today and the older one), first seen 3 days ago, new in the window',
    [hostLine(FORGER)[1], hostLine(FORGER)[2], hostLine(FORGER).slice(-1)[0]], ['101', day(3), 'yes']);
  check('...the lab\'s own host, which had a report 30 days ago, is "seen before"', /real-lab\.example\s+2\s.*no - seen before/.test(st), true);
  check('...the subdomain and the other port are hosts of their own', [/a\.forger\.example\s+1\s/.test(st), /forger\.example:8443\s+1\s/.test(st)], [true, true]);
  check('...it names no path, no scheme and no fingerprint', [/https?:\/\//.test(st), /[0-9a-f]{16}/.test(st)], [false, false]);
  check('...and returns its counts', [listed.capDays, listed.hosts >= 5], [1, true]);

  /* --- the dry run ------------------------------------------------------------ */
  const dry = await run1();
  check('dry run: 100 reports, by day and reading, 100 PDFs, one copy elsewhere, 100 removals - and nothing changed',
    [dry.res.matched, dry.text.includes(`100 stored reports first came from that host`), dry.text.includes('PDFs in Blobs: 100 of 100'),
     /1 other document holds the same text under another address \(cdn\.example\)/.test(dry.text), /would record: 100 removals/.test(dry.text),
     /dry run - nothing was changed; --apply removes them/.test(dry.text), await counts(), blobs.objects.size, blobs.deleted],
    [100, true, true, true, true, true, start, startBlobs, []]);
  check('...it shows the first twenty ids and counts the rest', [dry.lines.filter(l => /^ {4}#\d+/.test(l)).length, dry.text.includes('... and 80 more')], [20, true]);
  const dryDays = await run1({ day: [] });
  check('without --day every day counts: the older forger report joins (101), the port 8443 one does not (another host)',
    [dryDays.res.matched, await docsOfHost(FORGER), await docsOfHost(`${FORGER}:8443`)], [101, 101, 1]);
  const wild = await run1({ host: `*.${FORGER}`, day: [] });
  check('*.host takes the domain and its subdomains, not another port or look-alike: 102', wild.res.matched, 102);
  await save('look-alike', { url: 'https://notforger.example/x.pdf', on: 1, context: 'backfill' });
  check('...a look-alike host (notforger.example) is not caught by it', (await run1({ host: `*.${FORGER}`, day: [] })).res.matched, 102);
  const none = await run1({ host: 'nobody.example' });
  check('a host nothing came from: says so, changes nothing', [none.res.matched, /nothing to do/.test(none.text)], [0, true]);
  const before = await counts();

  const tooWide = await Promise.all(['*.com', '*.co.uk'].map(h => rejects(() => run1({ host: h, day: [], apply: true }))));
  check('the function itself refuses a wildcard that is too wide, too, before anything is touched', [tooWide.map(e => !!e && e instanceof UsageError), await counts()], [[true, true], before]);

  /* --- the limit --------------------------------------------------------------- */
  const tooMany = await rejects(() => run1({ apply: true, limit: 50 }));
  check('--apply past --limit is refused before anything is touched, naming the limit',
    [!!tooMany && tooMany instanceof Refusal && /more than --limit 50/.test(tooMany.message), await counts(), blobs.deleted.length], [true, before, 0]);

  /* --- apply: a Blobs failure on one PDF, then finished ------------------------- */
  blobs.failOn(flood[7].key);
  const a1 = await run1({ apply: true });
  check('--apply: 100 forged reports and the copy removed, one PDF that would not delete reported, exit state failed',
    [a1.res.matched, a1.res.documents, a1.res.failed, a1.res.remaining, /FAIL/.test(a1.text), /run the same command again/.test(a1.text)], [100, 101, 1, 0, true, true]);
  const mid = await counts();
  check('...the database first: every row of every forged report is gone, the other reports\' rows are not',
    [mid.d, mid.e, mid.p, await docsOfHost(FORGER, [day(0)]), await docsOfHost(FORGER, [day(3)]), await docsOfHost('real-lab.example')], [before.d - 101, before.e - 101, before.p - 100, 0, 1, 3]);
  check('...one removal row each, and the fingerprints of every file and every text withheld',
    [mid.r, mid.w], [100, 201]);
  check('...the PDF whose delete failed is left in Blobs, withheld; the rest are gone', [blobs.objects.has(flood[7].key), blobs.deleted.length], [true, 100]);
  blobs.failOn(null);
  const a2 = await run1({ apply: true });
  check('a second run: nothing of the host is stored; it says so (the withheld PDF is finished with remove-document.js on its fingerprint)',
    [a2.res.matched, /nothing to do/.test(a2.text)], [0, true]);
  const fin = await removeBySource({ db, blobs, host: FORGER, day: [], reason: 'notreport', apply: false, log: () => {} });
  check('(the older forger report on the same host is still there: --day was today)', fin.matched, 1);

  /* --- what stands --------------------------------------------------------------- */
  const stand = await rows(`select count(*)::int as n from nose.documents where lower(split_part(first_source_url, '/', 3)) = any($1)`, [['real-lab.example', `a.${FORGER}`, `${FORGER}:8443`, 'notforger.example']]);
  check('every other report stays, with its PDF: the lab\'s, the subdomain\'s, the other port\'s, the look-alike\'s',
    [stand[0].n, [S.old, S.real1, S.real2, S.sub, S.other, S.older].every(x => blobs.objects.has(x.key))], [6, true]);
  const w = await rows(`select kind, count(*)::int as n from nose.withheld group by kind order by kind`);
  check('...the withheld fingerprints: a file for each of the 101 documents removed, a text for each of the 100 reports (the copy shares one)', w.map(r => `${r.kind}:${r.n}`), ['file:101', 'text:100']);
  check('...removals are the day and one word: notreport', await rows(`select reason, count(*)::int as n from nose.removals group by reason`), [{ reason: 'notreport', n: 100 }]);

  const again = await save('forged-3', { url: `https://${FORGER}/r3.pdf` });
  check('the same forged file again: withheld, not kept', [again.res.withheld === true, blobs.objects.has(again.key)], [true, false]);
  const freed = await save('real-late-2', { url: 'https://real-lab.example/late.pdf', lab: 'Kaycha Labs' });
  check('the day is free again: the next real scan is kept (it was refused by the cap before)', [freed.res.documentWritten, freed.res.capped === undefined], [true, true]);

  /* --- hygiene -------------------------------------------------------------------- */
  const all = printed.join('\n');
  check('nothing printed holds report text, a strain, a scheme or a path, or a full fingerprint',
    [PRIVATE.filter(p => all.includes(p)), flood.concat(Object.values(S)).filter(x => all.includes(x.key)).length], [[], 0]);
  check('...the only host names printed are the ones named or stored: forger.example, a.forger.example, real-lab.example, the copy\'s cdn.example',
    [...new Set((all.match(/\b[a-z0-9-]+(\.[a-z0-9-]+)*\.example(:\d+)?\b/g) || []))].sort(),
    ['a.forger.example', 'cdn.example', 'forger.example', 'forger.example:8443', 'nobody.example', 'real-lab.example'].filter(h => all.includes(h)).sort());

  /* --- the command line ------------------------------------------------------------ */
  const bare = { PATH: process.env.PATH, HOME: process.env.HOME || os.tmpdir() };
  const cli = args => spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'remove-by-source.js'), ...args], { env: bare, encoding: 'utf8', timeout: 20000 });
  const noSecrets = cli(['--host', FORGER, '--reason', 'notreport']);
  check('with no secrets it refuses', noSecrets.status === 1 && /^REFUSED: NOSE_DB_ADMIN_URL, NETLIFY_SITE_ID, NETLIFY_AUTH_TOKEN are not set/.test(noSecrets.stderr), true);
  const usage = cli(['--force']);
  check('an unknown option prints its usage and exits 2', usage.status === 2 && /usage: node scripts\/remove-by-source\.js/.test(usage.stderr), true);
  const noHost = cli([]);
  check('no arguments: usage, exit 2', noHost.status === 2 && /usage:/.test(noHost.stderr), true);
  const src = fs.readFileSync(path.join(ROOT, 'scripts/remove-by-source.js'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  check('the script never deletes or writes itself: it asks removeDocument, the one removal path',
    [/\b(insert|update|delete|truncate)\s+(into|from|nose)/i.test(src), /removeDocument\(/.test(src)], [false, true]);
  return failures;
}

async function main() {
  let PGlite;
  try { ({ PGlite } = await import('@electric-sql/pglite')); }
  catch {
    console.error('FAIL: @electric-sql/pglite is not installed - run: npm install');
    process.exit(1);
  }
  const pg = new PGlite();
  const db = { exec: sql => pg.exec(sql), query: (sql, params) => pg.query(sql, params) };
  let failures;
  try { failures = await run(db); }
  catch (e) { console.error('remove-by-source-test threw:', e && e.stack); await pg.close(); process.exit(1); }
  await pg.close();
  if (failures) {
    console.error(`\nremove-by-source-test: ${failures} failure${failures === 1 ? '' : 's'}`);
    process.exit(1);
  }
  console.log('\nremove-by-source clean');
}

module.exports = { run };
if (require.main === module) main();
