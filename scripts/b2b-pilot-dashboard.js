#!/usr/bin/env node
'use strict';
/* NOSE for dispensaries - the pilot's report as one page, for the operator.
 * PARSER-HANDOFF s14, "Pilot plan and report".
 *
 *   node scripts/b2b-pilot-dashboard.js <export.csv> --store <slug> [--out FILE]
 *   node scripts/b2b-pilot-dashboard.js --sample [--out FILE]
 *
 * It computes no statistic. It runs scripts/b2b-pilot-report.js's
 * pilotReport() on the same inputs and lays out the object that returns, with
 * that script's own formatting. So its rule holds here: while the pilot runs
 * or is short, the object carries no rate, interval or result, and the page
 * says only how far short the run is; a withheld result shows its reason.
 *
 * Writes one HTML file, by default b2b-out/<slug>/pilot-report.html
 * (gitignored): no script, no link, nothing fetched. --sample builds it from
 * made-up shoppers and votes, under a banner that says so, and needs no plan,
 * export or secret. Without it: the same secrets as the report, for the votes.
 */

const fs = require('fs');
const path = require('path');
const report = require('./b2b-pilot-report.js');
const b2bVotes = require('../netlify/functions/lib/b2b-votes.js');
const format = require('../netlify/functions/lib/b2b-catalog-format.js');
const rerun = require('./lib/rerun');

const ROOT = path.resolve(__dirname, '..');
const USAGE = 'usage: node scripts/b2b-pilot-dashboard.js <export.csv> --store <slug> [--out FILE]\n' +
  '       node scripts/b2b-pilot-dashboard.js --sample [--out FILE]';
const BANNER = 'SYNTHETIC SAMPLE - NOT REAL DATA';

/* ============================================================ the page */

const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const n = v => report.thousands(v);
const none = '-';
const num = (v, d = 3) => (v === null || v === undefined ? none : report.figure(v, d));
const plus = v => (v === null || v === undefined ? none : report.signed(v, 3));
const pc = v => (v === null || v === undefined ? none : report.pct(v));
const cash = (cents, sign) => (cents === null || cents === undefined ? none : report.money(cents / 100, sign));
const range = (iv, f) => (iv ? `${f(iv[0])} to ${f(iv[1])}` : none);

const p = (text, cls) => `<p${cls ? ` class="${cls}"` : ''}>${esc(text)}</p>`;
function table(head, rows) {
  const cell = (tag, v) => `<${tag}>${esc(v)}</${tag}>`;
  return `<div class="scroll"><table><thead><tr>${head.map(h => cell('th', h)).join('')}</tr></thead><tbody>` +
    rows.map(r => `<tr>${r.map((v, i) => cell(i ? 'td' : 'th', v)).join('')}</tr>`).join('') + '</tbody></table></div>';
}
const section = (title, parts) => `<section><h2>${esc(title)}</h2>${parts.filter(Boolean).join('\n')}</section>`;
const list = items => `<ul>${items.map(i => `<li>${esc(i)}</li>`).join('')}</ul>`;
const verdict = (label, text) => `<p class="verdict"><strong>${esc(label)}:</strong> ${esc(text)}</p>`;

const MARK = { true: 'OK', false: 'FAIL', wait: 'WAIT', short: 'SHORT' };

/* One metric, test against control. The report gives a relative difference and
   a deciding interval for some metrics only; what it does not give is said. */
function metric(title, { head, test, control, absolute, relative, interval, deciding, note }) {
  const rows = [['Absolute difference (test - control)', absolute],
    ['Relative difference', relative || 'not computed by the report'],
    ['95% confidence interval of the difference', interval]];
  if (deciding) rows.push(deciding);
  return `<h3>${esc(title)}</h3>` + table(['group', ...head], [['test', ...test], ['control', ...control]]) +
    table(['difference', 'observed'], rows) + (note ? p(note, 'note') : '');
}

function render(out, { sample = false } = {}) {
  const done = out.state === 'complete';
  const plan = out.plan;
  const [top] = b2bVotes.BANDS;
  const bottom = b2bVotes.BANDS[b2bVotes.BANDS.length - 1];
  const notYet = `Not shown: the run is ${out.state === 'running' ? 'still running' : 'short'}. Until the last day has passed and both ` +
    `groups hold ${n(plan.perGroup)} shoppers, no rate, interval or result is shown.`;
  const state = { running: 'Still running', short: 'Ended short of the planned size', complete: 'Complete' }[out.state];

  const overview = [
    verdict('State', state),
    done ? verdict('Primary result (inhalable orders per assigned shopper)', out.resultText) : p(notYet, 'verdict'),
    done ? verdict('Guardrail (average order value)', out.guardrailText) : '',
    '<h3>Group sizes</h3>',
    table(['group', 'assigned shoppers (observed)', 'planned (assumed)', 'still short'], ['test', 'control'].map(g =>
      [g, n(out.groups[g]), n(plan.perGroup), out.short && out.short[g] ? n(out.short[g]) : 'reached'])),
    '<h3>Plan figures - assumed before the pilot, not observed</h3>',
    table(['figure', 'value'], [['first day (UTC)', plan.firstDay], ['last day (UTC)', plan.lastDay],
      ['inhalable orders a shopper', plan.mean], ['standard deviation', plan.sd], ['lift looked for', plan.lift],
      ['alpha', plan.alpha], ['power', plan.power], ['shoppers per group', n(plan.perGroup)], ['votes per band', n(plan.votesPerBand)]])
  ];

  /* Raw and trusted apart. The trusted votes are those of the days the report did not flag; the up, down, share and interval are
     the trusted ones, which the band check reads. */
  const votesHead = done ? ['band', 'raw votes', 'trusted votes', 'trusted up', 'trusted down', 'up share (trusted)', '95% interval (trusted)']
    : ['band', 'raw votes (observed)', 'trusted votes (observed)'];
  const votesRows = b2bVotes.BANDS.map(b => {
    if (!done) return [b, n(out.votes.raw[b]), n(out.votes.trusted[b])];
    const c = out.bands.counts[b];
    const s = out.bands.shares[b];
    return [b, n(out.votes.raw[b]), n(out.votes.trusted[b]), n(c.up), n(c.down), pc(s.p), range(s.interval, pc)];
  });
  const flagged = out.votes.flagged;
  const flaggedPart = flagged.length
    ? [`<h3>Flagged days (left out of the trusted figures; their votes stay in the raw ones)</h3>`,
      table(['day', 'votes', 'reasons'], flagged.map(fd => [fd.day, n(fd.votes), fd.reasons.map(r => r.text).join('; ')])),
      p(`${n(out.votes.flaggedVotes)} of ${n(out.votes.rawTotal)} raw votes${done ? ` (${pc(out.votes.flaggedVotes / out.votes.rawTotal)})` : ''} are on flagged days.`, 'note')]
    : [p('Flagged days: none - the raw and the trusted votes are the same.', 'note')];
  const performance = [
    done ? '' : p(notYet),
    done ? '<h3>Opt-in and repeat purchase (test group only)</h3>' + table(['measure', 'count', 'share', '95% interval'], [
      ['opted in', `${n(out.optIn.x)} of ${n(out.optIn.n)} test shoppers`, pc(out.optIn.p), range(out.optIn.interval, pc)],
      ['matched product bought again within 60 days', `${n(out.matched.x)} of ${n(out.matched.n)} who bought one (${n(out.matched.x)} of ${n(out.matched.ofAll)} in all)`,
        pc(out.matched.p), range(out.matched.interval, pc)]]) : '',
    done && out.repeatNote ? p(out.repeatNote.trim(), 'note') : '',
    '<h3>"Was the flavor close?" votes by band</h3>',
    p(report.UNVERIFIED.trim(), 'note'),
    table(votesHead, votesRows),
    ...flaggedPart,
    p(`A day is flagged when the site recorded it at its daily cap (without a record: when it holds as many votes as the cap the report was given, ${n(out.votes.cap)}), or when it holds at least ${out.votes.rule.minVotes} votes and at least ${out.votes.rule.ratio} times this store's busy day - the 90th percentile of the pilot's other days, empty ones counted. A sender who stays under these limits is not seen.`, 'note'),
    done ? verdict(`Band check (${top} against ${bottom})`, out.bandText) : p(`The band check needs ${n(plan.votesPerBand)} votes each in ${top} and ${bottom}.`, 'note'),
    p('The match score is a hypothesis about aroma and flavor similarity that these votes exist to test.', 'note'),
    '<h3>Not collected today</h3>',
    list(['Widget availability: not collected.', 'Widget load time: not collected.', 'Recommendations generated: not collected.',
      'Recommendation clicks: not collected by NOSE.', 'Purchases attributed to recommendations: not collected. "Bought matched" is the store\'s own yes or no per shopper, not an attribution to a recommendation.'])
  ];

  let commercial = [p(notYet)];
  if (done) {
    const pr = out.primary;
    const by = out.buyers;
    const so = out.soldOut;
    const av = out.aov;
    const pts = v => `${report.points(v)} points`;
    const mean = (g) => [`${n(pr.totals[g])} / ${n(pr[g].n)}`, num(pr[g].m),
      range(pr.groupIntervals[g], v => num(v))];
    const buyers = g => [`${n(by[g].x)} of ${n(by[g].n)}`, pc(by[g].p), range(by[g].iv, pc)];
    const recovery = g => [`${n(so[g].x)} of ${n(so[g].n)} visits, from ${n(so[g].from)} shoppers`, pc(so[g].p), range(so[g].interval, pc)];
    const value = g => [`${cash(av[g].cents)} / ${n(av[g].orders)} orders`, cash(av[g].mean), range(av[g].interval, v => cash(v))];
    commercial = [
      /* A withheld result: the report still prints the figures, with the reason
         in place of each result. So does this page, the reason first. */
      out.stops.length ? p(`RESULTS WITHHELD: ${out.stops.join('; ')}. The figures below decide nothing.`, 'withheld') : '',
      metric('Primary: inhalable orders per assigned shopper (decides the result)', {
        head: ['orders / shoppers', 'per shopper', '95% interval'], test: mean('test'), control: mean('control'),
        absolute: plus(pr.diff), relative: pr.relative === null ? (pr.control.m === 0 ? 'not computed: control is 0' : 'not computed') : `${report.signed(pr.relative, 1)}%`,
        interval: range(pr.interval95, plus), deciding: [`${out.level} interval of the difference (the plan's, decides)`, range(pr.interval, plus)] }),
      verdict('Result', out.resultText),
      '<h3>Shoppers with an inhalable order (decides nothing)</h3>',
      table(['group', 'shoppers', 'share', '95% interval'], [['test', ...buyers('test')], ['control', ...buyers('control')]]),
      table(['difference', 'observed'], [['Absolute difference (test - control)', out.buyersDiff === null ? none : pts(out.buyersDiff)],
        ['Relative difference', 'not computed by the report'], ['95% confidence interval of the difference', by.interval ? `${report.points(by.interval[0])} to ${pts(by.interval[1])}` : none]]),
      metric('Sold-out recovery (decides nothing)', { head: ['visits ending in an order', 'share', '95% interval'], test: recovery('test'), control: recovery('control'),
        absolute: so.diff ? pts(so.diff.d) : none, interval: so.diff ? `${report.points(so.diff.interval[0])} to ${pts(so.diff.interval[1])}` : none }),
      metric('Average order value (guardrail)', { head: ['revenue / orders', 'average', '95% interval'], test: value('test'), control: value('control'),
        absolute: av.diff ? cash(av.diff.d, true) : none, interval: av.diff ? range(av.diff.interval, v => cash(v, true)) : none,
        deciding: [`${out.level} interval of the difference (the plan's, decides)`, range(av.interval, v => cash(v, true))],
        note: 'In the plan\'s currency, tax and discount basis.' }),
      verdict('Guardrail', out.guardrailText)
    ];
  }

  const quality = [
    '<h3>Checks</h3>',
    table(['status', 'check'], out.checkList.map(c => [MARK[c.ok], c.text])),
    '<h3>This file</h3>',
    list([`Export: ${out.exportName}; ${n(out.groups.blank)} blank rows skipped. A row that cannot be read refuses the whole file.`,
      `Plan: ${out.planRel}. Read on ${out.today} (UTC).`,
      ...(done ? [`Vote keys on days outside the pilot, not counted: ${n(out.bands.outside)}.`,
        `Vote keys not in the vote layout, not counted: ${n(out.bands.unread)}.`,
        `Days flagged and left out of the trusted votes: ${flagged.length ? flagged.map(fd => fd.day).join(', ') : 'none'}.`] : [])]),
    done && out.spreadNote ? p(out.spreadNote.trim()) : '',
    '<h3>Limitations</h3>',
    list(['Missing events: not collected.', 'Inventory sync accuracy: not collected.',
      'Lab report (COA) coverage and its history: from the coverage report, not in this file.',
      'Copy and route incidents: kept by hand in the plan\'s incident log, not in this file.',
      'Widget availability, load time, recommendations generated and clicks: not collected (see above).',
      'Votes are not verified: a vote is a count, never proof of who sent it. Flagged days are left out of the trusted votes and kept in the raw ones.',
      'Shoppers are the unit randomised by the store\'s page; NOSE cannot see which shopper is in which group.',
      'A dash means unknown or not computed. It is never zero.',
      'Observed figures come from the export and the vote keys. Assumed figures are the plan\'s.'])
  ];

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>${sample ? `${BANNER}: ` : ''}Pilot report - ${esc(out.slug)}</title>
<style>
body{margin:0 auto;max-width:860px;padding:16px;font:16px/1.5 system-ui,sans-serif;color:#1b1f1c;background:#fff}
h1{font-size:1.5rem}h2{font-size:1.2rem;margin-top:2rem;border-bottom:2px solid #1b1f1c}h3{font-size:1rem;margin-bottom:.25rem}
.scroll{overflow-x:auto}
table{border-collapse:collapse;width:100%;margin:.25rem 0 .75rem;font-size:.875rem}
th,td{border:1px solid #bbb;padding:4px 8px;text-align:left;vertical-align:top}
thead th{background:#eee}
.verdict{padding:8px 12px;border-left:4px solid #1b1f1c;background:#f4f4f2}
.withheld{padding:8px 12px;border:2px solid #8a1c1c;color:#8a1c1c;font-weight:700}
.banner{position:sticky;top:0;padding:12px;background:#8a1c1c;color:#fff;font-size:1.25rem;font-weight:800;text-align:center}
.note{font-size:.875rem;color:#454a46}
p,li{overflow-wrap:anywhere}
@media (max-width:480px){th,td{padding:3px 4px;font-size:.8125rem}}
</style>
</head>
<body>
${sample ? `<div class="banner">${BANNER}</div>` : ''}
<h1>Pilot report - ${esc(out.slug)}</h1>
${p('Aroma and flavor only. A match score compares the terpene profiles two lab reports measured.', 'note')}
${section('Executive overview', overview)}
${section('Test-group engagement and votes', performance)}
${section('Commercial comparison', commercial)}
${section('Data quality and limitations', quality)}
</body>
</html>
`;
}

/* The report, run, and its object laid out. */
async function build(inputs, opts) {
  const out = await report.pilotReport({ ...inputs, log: () => {} });
  return { out, html: render(out, opts) };
}

/* ============================================================ --sample */

/* Made-up shoppers, votes, plan and git history, fed to the real report. The
   same every time. */
function sampleInputs() {
  const slug = 'sample-store';
  const values = { store: slug, first_day: '2026-01-05', last_day: '2026-04-04', mean: '0.45', sd: '0.75', lift: '0.35',
    alpha: '0.05', power: '0.8', shoppers_per_group: '437', votes_per_band: '40' };
  const checked = report.checkPlan(values, slug);
  if (checked.error) throw new Error(checked.error);
  const lines = [report.COLUMNS.join(',')];
  for (const [group, buyers] of [['test', 190], ['control', 175]]) {
    for (let i = 0; i < 450; i++) {
      const buyer = i < buyers;
      const inh = buyer ? 1 + (i % 2) : 0;
      const orders = inh + (i % 3 === 0 ? 1 : 0);
      const soldout = i % 5 === 0 ? 1 : 0;
      const test = group === 'test';
      const r = { group, orders, inhalable_orders: inh, revenue: (orders * (35 + (i % 11))).toFixed(2), soldout_sessions: soldout,
        soldout_sessions_ordered: soldout && buyer ? 1 : 0, opted_in: test && i % 3 === 0 ? 'yes' : 'no',
        bought_matched: test && buyer && i % 4 === 0 ? 'yes' : 'no', bought_matched_again: test && buyer && i % 8 === 0 ? 'yes' : 'no' };
      lines.push(report.COLUMNS.map(c => r[c]).join(','));
    }
  }
  /* A store's votes come a few at a time over the pilot's days; two days are not like the rest, so the page shows what a flagged
     day looks like: 2026-02-18 holds 24 more votes than a day should, and 2026-03-09 is a day the site recorded at its cap. */
  const keys = [];
  let k = 0;
  for (const [band, up, down] of [['Strong', 34, 16], ['Good', 29, 21], ['Moderate', 22, 24], ['Low', 18, 27]]) {
    for (const [vote, count] of [['up', up], ['down', down]]) {
      for (let i = 0; i < count; i++, k++) keys.push(b2bVotes.voteKey(slug, band, vote, report.addDays(values.first_day, (k * 37) % 88)));
    }
  }
  for (let i = 0; i < 24; i++) keys.push(b2bVotes.voteKey(slug, 'Low', 'up', '2026-02-18'));
  for (let i = 0; i < 100; i++) keys.push(b2bVotes.voteKey(slug, i < 60 ? 'Strong' : 'Low', i < 60 ? 'down' : 'up', '2026-03-09'));
  keys.push(b2bVotes.cappedKey(slug, '2026-03-09', 100));
  const block = '```pilot\n' + report.PLAN_KEYS.map(k => `${k}: ${values[k]}`).join('\n') + '\n```\n';
  const git = args => ({ 'rev-parse': 'false\n', status: '', log: `${'0'.repeat(40)} 2026-01-02T00:00:00+00:00\n`, show: block }[args[0]]);
  return { plan: checked.plan, planRel: 'a made-up plan (no file)', values, exported: report.readExport(Buffer.from(`${lines.join('\n')}\n`)),
    exportName: 'made-up export (no file)', slug, today: '2026-06-10', git,
    votes: { list: async ({ prefix }) => ({ blobs: keys.filter(k => k.startsWith(prefix)).map(key => ({ key })) }) } };
}

/* ========================================================= the command */

function parseArgs(argv) {
  let out = null;
  let sample = false;
  const rest = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--sample') sample = true;
    else if (argv[i] === '--out') {
      if (out !== null) throw new report.UsageError('--out given twice');
      out = argv[++i];
      if (!out || out.startsWith('--')) throw new report.UsageError('--out needs a file');
    } else rest.push(argv[i]);
  }
  if (sample) {
    if (rest.length) throw new report.UsageError('--sample takes no export or store');
    return { sample, out };
  }
  return { ...report.parseArgs(rest), sample, out };
}

function refused(text) { console.error(text); process.exit(1); }

/* What pilotReport() needs, for a parsed command line: the made-up sample, or
   the plan, the export and the votes. Exits with the reason when one is
   refused. scripts/b2b-case-study.js reads the same inputs through it. */
function inputsFor(opts, env) {
  if (opts.sample) return sampleInputs();
  let loaded;
  try { loaded = report.loadPlan(ROOT, opts.store); }
  catch (e) {
    if (e instanceof report.Refusal) refused(`REFUSED: ${e.message}`);
    throw e;
  }
  let size;
  try { size = fs.statSync(opts.file).size; }
  catch { refused('REFUSED: the export file cannot be read'); }
  if (size > format.MAX_FILE_BYTES) refused(`refused: the file is larger than ${format.MAX_FILE_BYTES / 1024 / 1024} MB`);
  const exported = report.readExport(fs.readFileSync(opts.file));
  if (exported.refusal) refused(exported.refusal);
  const missing = rerun.missingSecrets(report.SECRETS, env);
  if (missing) refused(`REFUSED: ${missing} - the band table lists the store's votes in Netlify Blobs`);
  return { plan: loaded.plan, planRel: loaded.rel, values: loaded.values, exported, exportName: path.basename(opts.file),
    slug: opts.store, votes: b2bVotes.open({ siteID: env.NETLIFY_SITE_ID, token: env.NETLIFY_AUTH_TOKEN }),
    today: new Date().toISOString().slice(0, 10), git: report.gitIn(ROOT) };
}

async function main(argv = process.argv.slice(2), env = process.env) {
  let opts;
  try { opts = parseArgs(argv); }
  catch (e) {
    if (e instanceof report.UsageError) { console.error(`${e.message}\n${USAGE}`); process.exit(2); }
    throw e;
  }
  const inputs = inputsFor(opts, env);
  try {
    const { html } = await build(inputs, { sample: opts.sample });
    const file = path.resolve(opts.out || path.join(ROOT, 'b2b-out', inputs.slug, 'pilot-report.html'));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, html);
    console.log(`wrote ${file.split(path.sep).join('/')}${opts.sample ? ` (${BANNER})` : ''}`);
  } catch (e) {
    console.error(`pilot dashboard failed: ${rerun.explain(e)}`);
    process.exitCode = 1;
  }
}

module.exports = { BANNER, USAGE, esc, render, build, sampleInputs, inputsFor, parseArgs, main };
if (require.main === module) {
  main().catch(e => { console.error('pilot dashboard failed:', require('../netlify/functions/lib/db.js').scrub(e)); process.exit(1); });
}
