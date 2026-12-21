#!/usr/bin/env node
'use strict';
/* Undo a flood: take out every stored report that first came from one host.
 * Run by hand, admin only. Changes nothing without --apply.
 *
 *   node scripts/remove-by-source.js --sources [--days N]
 *       which hosts the last N days' reports first came from (7), and the days
 *       that reached the daily cap
 *   node scripts/remove-by-source.js --host <host> [--day <YYYY-MM-DD>]... --reason <why>
 *       what would go; changes nothing
 *   node scripts/remove-by-source.js --host <host> [--day <YYYY-MM-DD>]... --reason <why> --apply
 *       remove them
 *
 *   <host>   a host name as the archive holds it - "lab.example.com", with ":8443"
 *            if the port was not the usual one - or "*.example.com" for that
 *            domain and every name under it. Nothing else is read as an address.
 *   --day    only reports first fetched on that UTC day; give it more than once
 *            for a flood that crossed midnight. Without it, every day.
 *   <why>    one word, as scripts/remove-document.js: request, personal,
 *            notreport (what a forged report is), legal.
 *   --limit  the most documents one --apply may take: 200 unless said. A host
 *            with more than that is a host with real reports on it: look first.
 *
 * WHY: nothing but a daily cap stops anyone from sending the scanner a page of
 * made-up text that reads as a lab report, and a report is not checked for being
 * genuine (PARSER-HANDOFF s13). Such a flood fills the day's 100 places and puts
 * forgeries into the data that is analysed. The alert (lib/ops-alerts.js, kind
 * archive-cap) says a day filled; --sources shows from where; this takes the
 * reports back out. It cannot tell a forgery from a real report: it takes what
 * is on the host, so a real report that happens to live on the same host, on the
 * same day, goes with it. Read the dry run.
 *
 * HOW: each document goes through removeDocument() of scripts/remove-document.js,
 * the one path that takes a report out - its parses, extractions, row and PDF in
 * Netlify Blobs, and the other documents holding the same text (copies of one
 * report), with the fingerprints of the file and of its text withheld so that
 * save_scan never keeps either again. One removal row per document, each the
 * day and the one word. The database first, the PDF after, as there.
 *
 * WHICH HOST: the document's FIRST address - documents.first_source_url, origin
 * and path, https only, query and fragment never kept. A report first fetched
 * from a lab's own site and later scanned from the forger's is not caught, and a
 * forged report first sent from one host and then another is on the first. A
 * flood spread over many hosts shows in --sources as many hosts with one report
 * each: run it once per host, or remove the day's reports one by one with
 * remove-document.js.
 *
 * Prints host names the owner named or the archive holds, counts, days, ids and
 * short fingerprints: no address beyond a host name, no text, no strain, no
 * client. Needs NOSE_DB_ADMIN_URL, NETLIFY_SITE_ID and NETLIFY_AUTH_TOKEN
 * (--sources and a dry run read the database only, but ask for the same).
 */

const path = require('path');
const rerun = require('./lib/rerun');
const { removeDocument, REASONS, UsageError, Refusal } = require('./remove-document');

const { LIB } = rerun;
const USAGE = `usage: node scripts/remove-by-source.js --sources [--days N]
       node scripts/remove-by-source.js --host <host> [--day YYYY-MM-DD]... --reason ${REASONS.join('|')} [--limit N] [--apply]`;
const SECRETS = ['NOSE_DB_ADMIN_URL', 'NETLIFY_SITE_ID', 'NETLIFY_AUTH_TOKEN'];
/* A wildcard names a domain and its subdomains, so its domain must be a whole registered one: at least two labels (so not *.com), not an
   address, and not a shared second-level suffix such as co.uk. Anything wider takes real reports with it. */
const SHARED_SUFFIX = /^(co|com|org|net|gov|edu|ac)\.[a-z]{2}$/;
function wildcardTooWide(host) {
  if (!String(host).startsWith('*.')) return false;
  const base = String(host).slice(2).replace(/:\d{1,5}$/, '');
  const labels = base.split('.');
  return base.startsWith('[') || labels.length < 2 || labels.every(l => /^\d+$/.test(l)) || SHARED_SUFFIX.test(base);
}
const WIDE_MESSAGE = '--host *.<domain> needs a whole domain such as *.example.com: not a bare ending (*.com), a shared one (*.co.uk) or an address';
const HOST = /^(\*\.)?(\[[0-9a-f:.]+\]|[a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?)(:\d{1,5})?$/;
const DAY = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const DEFAULT_LIMIT = 200;
const DEFAULT_DAYS = 7;
const SHOWN = 20;

const plural = (n, word, many = `${word}s`) => `${n} ${n === 1 ? word : many}`;
const utcToday = () => new Date().toISOString().slice(0, 10);

function parseArgs(argv) {
  const o = { sources: false, days: DEFAULT_DAYS, host: null, day: [], reason: null, limit: DEFAULT_LIMIT, apply: false };
  const value = (i, flag) => {
    if (i >= argv.length || argv[i].startsWith('--')) throw new UsageError(`${flag} needs a value\n${USAGE}`);
    return argv[i];
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--sources') o.sources = true;
    else if (a === '--apply') o.apply = true;
    else if (a === '--days') {
      const n = Number(value(++i, a));
      if (!Number.isInteger(n) || n < 1 || n > 90) throw new UsageError(`--days is a whole number from 1 to 90\n${USAGE}`);
      o.days = n;
    } else if (a === '--host') {
      const h = value(++i, a).toLowerCase();
      if (!HOST.test(h)) throw new UsageError(`--host is a host name such as lab.example.com, or *.example.com - not an address with a path\n${USAGE}`);
      if (wildcardTooWide(h)) throw new UsageError(`${WIDE_MESSAGE}\n${USAGE}`);
      o.host = h;
    } else if (a === '--day') {
      const d = value(++i, a);
      if (!DAY.test(d)) throw new UsageError(`--day is a UTC day, YYYY-MM-DD\n${USAGE}`);
      if (!o.day.includes(d)) o.day.push(d);
    } else if (a === '--reason') {
      const r = value(++i, a);
      if (!REASONS.includes(r)) throw new UsageError(`--reason must be one of: ${REASONS.join(', ')}\n${USAGE}`);
      o.reason = r;
    } else if (a === '--limit') {
      const n = Number(value(++i, a));
      if (!Number.isInteger(n) || n < 1 || n > 5000) throw new UsageError(`--limit is a whole number from 1 to 5000\n${USAGE}`);
      o.limit = n;
    } else {
      throw new UsageError(`unknown: ${a}\n${USAGE}`);
    }
  }
  if (o.sources && (o.host || o.day.length || o.reason || o.apply)) throw new UsageError(`--sources takes only --days\n${USAGE}`);
  if (!o.sources) {
    if (!o.host) throw new UsageError(USAGE);
    if (!o.reason) throw new UsageError(`say why they go: --reason ${REASONS.join('|')}\n${USAGE}`);
  }
  return o;
}

/* The host part of a stored address: documents.first_source_url is
   "https://host[:port]/path", so the third piece between slashes. */
const HOST_OF = `lower(split_part(d.first_source_url, '/', 3))`;

/* $1 the host, or the domain when wildcarded; $2 the days (null: every day). */
function matchSql(wild) {
  return `${wild ? `(${HOST_OF} = $1 or right(${HOST_OF}, length($1) + 1) = '.' || $1)` : `${HOST_OF} = $1`}
      and ($2::date[] is null or d.first_fetched_on = any($2::date[]))`;
}
const hostParam = host => (host.startsWith('*.') ? host.slice(2) : host);

const SOURCES_SQL = `
  with addressed as (
    select ${HOST_OF} as host, d.first_fetched_on as day from nose.documents d where d.first_source_url is not null),
  recent as (
    select host, count(*)::int as documents, min(day)::text as first_day, max(day)::text as last_day
      from addressed where day >= $1::date group by host)
  select r.host, r.documents, r.first_day, r.last_day,
         exists (select 1 from addressed o where o.host = r.host and o.day < $1::date) as seen_before
    from recent r
   order by r.documents desc, r.host
   limit 40`;
const PERDAY_SQL = `
  select d.first_fetched_on::text as day, count(*)::int as documents,
         count(*) filter (where p.context = 'production')::int as live
    from nose.documents d
    left join lateral (select y.context from nose.extractions x join nose.parses y on y.extraction_id = x.id
                        where x.document_id = d.id order by y.id limit 1) p on true
   where d.first_fetched_on >= $1::date
   group by 1 order by 1`;
const CAP_SQL = 'select nose.daily_document_cap()::int as cap';

const DOCS_SQL = wild => `
  select d.id::text as id, d.sha256, d.first_fetched_on::text as day, l.lab, l.usable,
         (select count(*) from nose.extractions x where x.document_id = d.id)::int as extractions,
         (select count(*) from nose.extractions x join nose.parses p on p.extraction_id = x.id where x.document_id = d.id)::int as parses
    from nose.documents d
    left join nose.latest_parses l on l.document_id = d.id
   where ${matchSql(wild)}
   order by d.id`;
const EXISTS_SQL = 'select 1 from nose.documents where id = $1::bigint';
/* Documents NOT on the host that hold a text a matched document holds: one hop,
   a copy of the same report under another address. removeDocument follows the
   chain to its end; this says that there is one. */
const COPIES_SQL = `
  select d2.id::text as id, split_part(d2.first_source_url, '/', 3) as host
    from nose.documents d2
   where d2.id <> all($1::bigint[])
     and exists (select 1 from nose.extractions e2 join nose.extractions e1 on e1.text_sha256 = e2.text_sha256
                  where e2.document_id = d2.id and e1.document_id = any($1::bigint[]))
   order by d2.id`;

async function requireAdmin(db) {
  const who = (await db.query('select current_user as u')).rows[0].u;
  if (who === 'nose_writer') {
    throw new Refusal('connected as nose_writer, which can only read and insert - this needs NOSE_DB_ADMIN_URL, the admin connection');
  }
  return who;
}

/* --sources: where the recent reports first came from, and the days that filled. */
async function listSources({ db, days = DEFAULT_DAYS, log = console.log, now = new Date() }) {
  const who = await requireAdmin(db);
  const since = new Date(now.getTime() - (days - 1) * 86400e3).toISOString().slice(0, 10);
  const cap = (await db.query(CAP_SQL)).rows[0].cap;
  log(`remove-by-source --sources: first fetched since ${since} (UTC), connected as ${who}`);
  log('');
  log('day          new documents   from live scans');
  const perDay = (await db.query(PERDAY_SQL, [since])).rows;
  for (const r of perDay) log(`${r.day}   ${String(r.documents).padStart(13)}   ${String(r.live).padStart(15)}${r.live >= cap ? `   AT THE CAP (${cap})` : ''}`);
  if (!perDay.length) log('(nothing in that window)');
  log('');
  const hosts = (await db.query(SOURCES_SQL, [since])).rows;
  log('host                                    documents   first day    last day     new in window');
  for (const h of hosts) {
    log(`${h.host.padEnd(40).slice(0, 40)} ${String(h.documents).padStart(9)}   ${h.first_day}   ${h.last_day}   ${h.seen_before ? 'no - seen before' : 'yes'}`);
  }
  if (!hosts.length) log('(no address on any document in that window)');
  log('');
  log('a flood from one host shows as one host with many documents, mostly on one day, and "new in window"');
  log(`next: node scripts/remove-by-source.js --host <host> --day <day> --reason notreport`);
  return { hosts: hosts.length, days: perDay.length, capDays: perDay.filter(r => r.live >= cap).length };
}

/* --host: list, and with apply remove. */
async function removeBySource({ db, blobs, host, day = [], reason, apply = false, limit = DEFAULT_LIMIT, extract = null, log = console.log }) {
  if (!HOST.test(String(host))) throw new UsageError(`--host is a host name such as lab.example.com, or *.example.com\n${USAGE}`);
  if (wildcardTooWide(host)) throw new UsageError(`${WIDE_MESSAGE}\n${USAGE}`);
  if (!REASONS.includes(reason)) throw new UsageError(`--reason must be one of: ${REASONS.join(', ')}\n${USAGE}`);
  const wild = host.startsWith('*.');
  const params = [hostParam(host), day.length ? day : null];
  const pdfStore = require(path.join(LIB, 'pdf-store.js'));
  const { reason: scrub } = require(path.join(LIB, 'archive.js'));

  const who = await requireAdmin(db);
  const counts = { matched: 0, documents: 0, extractions: 0, parses: 0, pdfs: 0, withheldFiles: 0, withheldTexts: 0, failed: 0, remaining: null };
  log(`remove-by-source${apply ? ' --apply' : ' (dry run)'}: ${host}${day.length ? `, ${day.join(' ')}` : ', every day'}, connected as ${who}`);

  const docs = (await db.query(DOCS_SQL(wild), params)).rows;
  counts.matched = docs.length;
  if (!docs.length) {
    log('no stored report first came from that host' + (day.length ? ' on those days' : '') + ' - nothing to do');
    counts.remaining = 0;
    return counts;
  }
  const inBlobs = new Set(await pdfStore.keys(blobs));
  const tally = (list, key) => list.reduce((m, d) => m.set(key(d), (m.get(key(d)) || 0) + 1), new Map());
  const sorted = m => [...m].sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0])));
  const line = pairs => pairs.map(([k, n]) => `${k} ${n}`).join(', ');

  log('');
  log(`${plural(docs.length, 'stored report')} first came from that host`);
  log(`  by day:      ${line(sorted(tally(docs, d => d.day)).sort((a, b) => String(a[0]).localeCompare(String(b[0]))))}`);
  log(`  by reading:  ${line(sorted(tally(docs, d => (d.usable === true ? 'usable' : d.usable === false ? 'refused by the parser' : 'no reading'))))}`);
  log(`  by lab:      ${line(sorted(tally(docs, d => d.lab || '(no lab)')).slice(0, 8))}`);
  log(`  PDFs in Blobs: ${docs.filter(d => inBlobs.has(d.sha256)).length} of ${docs.length}`);
  for (const d of docs.slice(0, SHOWN)) log(`    #${d.id}  ${d.day}  ${rerun.short(d.sha256)}  ${d.lab || '(no lab)'}`);
  if (docs.length > SHOWN) log(`    ... and ${docs.length - SHOWN} more`);

  const ids = docs.map(d => d.id);
  const copies = (await db.query(COPIES_SQL, [ids])).rows;
  if (copies.length) {
    const hosts = [...new Set(copies.map(c => c.host || '(no address)'))].slice(0, 10);
    log('');
    log(`${plural(copies.length, 'other document')} hold${copies.length === 1 ? 's' : ''} the same text under another address (${hosts.join(', ')}): ` +
        'the same report, so they go too');
  }
  const ext = docs.reduce((n, d) => n + d.extractions, 0);
  const par = docs.reduce((n, d) => n + d.parses, 0);
  log('');
  log(`${apply ? 'removing' : 'would remove'}: ${plural(docs.length, 'document')} (${plural(ext, 'extraction')}, ${plural(par, 'parse')}) and their PDFs` +
      `${copies.length ? `, and at least ${plural(copies.length, 'copy', 'copies')}` : ''}`);
  log(`${apply ? 'recording' : 'would record'}: ${plural(docs.length, 'removal')} on ${utcToday()} (UTC), reason ${reason} - the same file, or any file with the same text, is not kept again`);

  if (!apply) {
    log('dry run - nothing was changed; --apply removes them');
    return counts;
  }
  if (docs.length > limit) {
    throw new Refusal(`${docs.length} reports match, more than --limit ${limit}: a host with that many has real reports on it. ` +
                      'Narrow it with --day, or raise --limit once the dry run has been read');
  }

  /* One document at a time, through the one removal path. A document already
     taken out as a copy of an earlier one is not asked for again. */
  let n = 0;
  for (const d of docs) {
    if ((await db.query(EXISTS_SQL, [d.id])).rows.length === 0) continue;
    const r = await removeDocument({
      db, blobs, fingerprint: d.sha256, reason, yes: true, extract,
      log: l => { if (/^FAIL/.test(l)) log(`  #${d.id}: ${l}`); }
    });
    for (const k of ['documents', 'extractions', 'parses', 'pdfs', 'withheldFiles', 'withheldTexts', 'failed']) counts[k] += r[k] || 0;
    if (++n % 25 === 0) log(`  ... ${n} of ${docs.length}`);
  }
  counts.remaining = (await db.query(DOCS_SQL(wild), params)).rows.length;
  log('');
  log(`done: ${plural(counts.documents, 'document')} (${plural(counts.extractions, 'extraction')}, ${plural(counts.parses, 'parse')}) and ` +
      `${plural(counts.pdfs, 'PDF')} removed, ${plural(counts.withheldFiles, 'file fingerprint')} and ${plural(counts.withheldTexts, 'text fingerprint')} withheld, ` +
      `${counts.failed} failed; ${counts.remaining} of the host's reports still stored`);
  if (counts.failed || counts.remaining) {
    log('run the same command again to finish: a PDF that would not delete is withheld already, and a second run deletes it');
  }
  return counts;
}

async function main(argv = process.argv.slice(2)) {
  let opts;
  try { opts = parseArgs(argv); }
  catch (e) {
    console.error(e.message);
    process.exit(2);
  }
  const missing = rerun.missingSecrets(SECRETS, process.env);
  if (missing) {
    console.error(`REFUSED: ${missing}`);
    process.exit(1);
  }
  const { Client } = require('pg');
  const { clientConfig } = require(path.join(LIB, 'store.js'));
  let db = null;
  try {
    db = new Client(clientConfig(process.env.NOSE_DB_ADMIN_URL, { name: 'NOSE_DB_ADMIN_URL', timeoutMs: 10000, queryTimeoutMs: 60000 }));
    db.on('error', () => {});
    await db.connect();
    if (opts.sources) {
      await listSources({ db, days: opts.days });
    } else {
      const blobs = rerun.openBlobs();
      const counts = await removeBySource({ db, blobs, ...opts });
      if (counts.failed) process.exitCode = 1;
    }
  } catch (e) {
    if (e instanceof UsageError) { console.error(e.message); process.exitCode = 2; }
    else if (e instanceof Refusal) { console.error(`REFUSED: ${e.message}`); process.exitCode = 1; }
    else { console.error(`remove-by-source stopped: ${rerun.explain(e)}`); process.exitCode = 1; }
  } finally {
    if (db) await db.end().catch(() => {});
  }
}

module.exports = { removeBySource, listSources, parseArgs, USAGE, DEFAULT_LIMIT, HOST };
if (require.main === module) {
  main().catch(e => { console.error('remove-by-source failed:', require('../netlify/functions/lib/db.js').scrub(e)); process.exit(1); });
}
