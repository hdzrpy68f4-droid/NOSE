#!/usr/bin/env node
'use strict';
/* NOSE - the pilot's report as a page, offline.
 *
 *   node test/b2b-pilot-dashboard-test.js    -> "b2b-pilot-dashboard clean", or FAIL lines and exit 1
 *
 * What it pins down (PARSER-HANDOFF s14, "Pilot plan and report"): the page
 * keeps the report's gating - while the pilot runs or is short, no rate,
 * interval or result, and two exports that differ only in outcomes give the
 * same bytes; a withheld result shows its reason; every text is escaped; the
 * sample says it is made up, and no other page does; nothing is fetched and
 * no script runs; no effect wording. Everything here is made up.
 */

delete process.env.NETLIFY_SITE_ID;
delete process.env.NETLIFY_AUTH_TOKEN;

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const SCRIPT = path.join(ROOT, 'scripts/b2b-pilot-dashboard.js');
const dashboard = require(SCRIPT);
const report = require(path.join(ROOT, 'scripts/b2b-pilot-report.js'));
const { EFFECT } = require('./b2b-strings-test.js');

let finished = false;
process.on('exit', code => {
  if (!finished && code === 0) {
    process.stderr.write('b2b-pilot-dashboard: stopped before the last check - NOT clean\n');
    process.exitCode = 1;
  }
});

let failures = 0;
function check(label, actual, expected) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (!ok) failures++;
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${label}${ok ? '' : `\n        got  ${JSON.stringify(actual)}\n        want ${JSON.stringify(expected)}`}`);
}

/* The sample's inputs with another export: n shoppers a group. */
function withExport(buyers, { n = 450, leak = false, ...over } = {}) {
  const inputs = dashboard.sampleInputs();
  const rows = [];
  for (const group of ['test', 'control']) {
    for (let i = 0; i < n; i++) {
      const buyer = i < buyers[group];
      rows.push({ group, orders: buyer ? 2 : 0, inhalable_orders: buyer ? 1 : 0, cents: buyer ? 8100 : 0, soldout_sessions: 1,
        soldout_sessions_ordered: buyer ? 1 : 0, opted_in: (group === 'test' && buyer) || (leak && group === 'control' && i === 0),
        bought_matched: false, bought_matched_again: false });
    }
  }
  return { ...inputs, exported: { rows, blank: 0 }, ...over };
}
const body = html => html.replace(/<style>[\s\S]*?<\/style>/, '');
const RESULTISH = /%|interval of|confidence interval|per shopper \||up share|RESULTS WITHHELD|Guardrail|Primary result|more inhalable|fewer inhalable|no difference shown|drawn a larger/;

async function main() {
  /* ------------------------------------------------------------ gating */
  for (const [what, opts] of [['running', { today: '2026-02-01' }], ['short', { n: 300 }]]) {
    const a = await dashboard.build(withExport({ test: 250, control: 50 }, opts));
    /* the other way round, and every vote the other way too: the same totals */
    const flipped = dashboard.sampleInputs().votes;
    const votes = { list: async q => ({ blobs: (await flipped.list(q)).blobs.map(({ key }) => ({ key: key.replace(/\/(up|down)\//, (m, v) => (v === 'up' ? '/down/' : '/up/')) })) }) };
    const b = await dashboard.build(withExport({ test: 20, control: 280 }, { ...opts, votes }));
    check(`${what}: the page is the same whatever the outcomes were`, [a.out.state, a.html === b.html], [what, true]);
    check(`${what}: no rate, interval or result anywhere, and it says so`,
      [(body(a.html).match(RESULTISH) || [])[0] || null, /no rate, interval or result is shown/.test(a.html)], [null, true]);
    check(`${what}: the object it renders holds no result either`,
      ['primary', 'buyers', 'soldOut', 'optIn', 'matched', 'aov', 'bands', 'resultText', 'guardrailText', 'bandText', 'spreadNote']
        .filter(k => a.out[k] !== undefined && a.out[k] !== null), []);
  }
  const done = await dashboard.build(withExport({ test: 250, control: 150 }));
  check('complete: the report\'s result, guardrail and band texts, and the four sections',
    [done.out.state, [done.out.resultText, done.out.guardrailText, done.out.bandText].every(t => done.html.includes(dashboard.esc(t))),
      ['Executive overview', 'Test-group engagement and votes', 'Commercial comparison', 'Data quality and limitations']
        .every(h => done.html.includes(`<h2>${h}</h2>`)), /RESULTS WITHHELD/.test(done.html)], ['complete', true, true, false]);
  /* The votes: raw and trusted apart, the flagged days with their reasons, and the plain sentence that votes are not verified -
     on the page of a finished pilot, a run still going and a short one. */
  const sentence = dashboard.esc(report.UNVERIFIED.trim());
  const runningPage = await dashboard.build(withExport({ test: 250, control: 50 }, { today: '2026-02-01' }));
  const shortPage = await dashboard.build(withExport({ test: 250, control: 50 }, { n: 300 }));
  check('the votes are said to be unverified, in the plain words, on the page of a finished pilot, a run still going and a short one',
    [done, runningPage, shortPage].map(p => p.html.includes(sentence)), [true, true, true]);
  const sumOf = fl => fl.reduce((a, f) => a + f.votes, 0);
  check('the sample\'s votes, raw and trusted apart: 315 sent in the pilot, two flagged days (a burst, a day at the cap) left out of the trusted ones - the table says both, and the page names the days',
    [done.out.votes.rawTotal, done.out.votes.rawTotal - done.out.votes.trustedTotal === sumOf(done.out.votes.flagged), done.out.votes.flagged.map(f => f.day),
      done.out.votes.flagged.map(f => f.reasons.map(r => r.kind).join('+')), done.html.includes('<th>raw votes</th><th>trusted votes</th>'),
      done.html.includes('Flagged days (left out of the trusted figures; their votes stay in the raw ones)')],
    [315, true, ['2026-02-18', '2026-03-09'], ['burst', 'cap+burst'], true, true]);
  check('...each flagged day with its votes and its reasons, escaped',
    done.out.votes.flagged.every(f => done.html.includes(`<th>${f.day}</th><td>${report.thousands(f.votes)}</td><td>${dashboard.esc(f.reasons.map(r => r.text).join('; '))}</td>`)), true);
  check('a run still going or short: raw and trusted counts, no rate',
    [runningPage, shortPage].map(p => [p.html.includes('<th>raw votes (observed)</th><th>trusted votes (observed)</th>'), (body(p.html).match(RESULTISH) || [])[0] || null]),
    [[true, null], [true, null]]);
  const leaked = await dashboard.build(withExport({ test: 250, control: 150 }, { leak: true }));
  check('withheld: the reason is shown, in place of each result',
    [leaked.out.result, leaked.out.guardrail, leaked.html.includes('RESULTS WITHHELD: control shoppers show signs of the widget'),
      leaked.html.includes('none - control shoppers show signs of the widget.'), /more inhalable orders per/.test(leaked.html)],
    [null, null, true, true, false]);
  check('what is not collected is said, never shown as zero',
    ['Widget availability: not collected', 'Widget load time: not collected', 'Recommendations generated: not collected',
      'Recommendation clicks: not collected', 'Missing events: not collected', 'Inventory sync accuracy: not collected',
      'from the coverage report, not in this file', 'Purchases attributed to recommendations: not collected']
      .filter(t => !done.html.includes(t)), []);

  const none = withExport({ test: 250, control: 150 });
  none.exported.rows.forEach(r => { r.soldout_sessions = 0; r.soldout_sessions_ordered = 0; });
  const unknown = (await dashboard.build(none)).html;
  check('no sold-out visits: a dash, never a zero share',
    [unknown.includes('<td>0 of 0 visits, from 0 shoppers</td><td>-</td><td>-</td>'), />0\.0%</.test(unknown)], [true, false]);

  /* ---------------------------------------------------------- escaping */
  const nasty = '<img src=x onerror=a()>"\'&';
  const escaped = await dashboard.build(withExport({ test: 1, control: 1 }, { exportName: nasty, planRel: nasty }));
  check('text from outside is escaped', [escaped.html.includes('<img'), escaped.html.includes('&lt;img src=x onerror=a()&gt;&quot;&#39;&amp;')], [false, true]);

  /* ------------------------------------------------- one file, on its own */
  const sample = await dashboard.build(dashboard.sampleInputs(), { sample: true });
  check('the banner is on the sample and on no other page',
    [sample.html.includes(`<div class="banner">${dashboard.BANNER}</div>`), done.html.includes(dashboard.BANNER)], [true, false]);
  check('no script, no link, no address, nothing fetched',
    [sample.html, done.html].map(h => /<script|<link|<img|<iframe|\ssrc=|\shref=|url\(|@import|https?:\/\//i.test(h)), [false, false]);
  check('no effect wording in the pages or the script',
    [sample.html, done.html, leaked.html, fs.readFileSync(SCRIPT, 'utf8')].flatMap(t => t.match(EFFECT) || []), []);

  /* -------------------------------------------------------- the command */
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nose-dash-'));
  const file = path.join(dir, 'sample.html');
  const cli = args => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8', timeout: 30000, env: { PATH: process.env.PATH } });
  const made = cli(['--sample', '--out', file]);
  check('--sample --out writes the page with no secret set',
    [made.status, fs.existsSync(file) && fs.readFileSync(file, 'utf8').includes(dashboard.BANNER)], [0, true]);
  check('usage: nothing given, --sample with a store, --out with no file',
    [cli([]).status, cli(['--sample', '--store', 'a']).status, cli(['--sample', '--out']).status], [2, 2, 2]);
  const noPlan = path.join(dir, 'no-plan.html');
  const refused = cli([path.join(dir, 'export.csv'), '--store', 'no-such-store', '--out', noPlan]);
  check('a store with no plan is refused, and no page is written', [refused.status, /^REFUSED: there is no plan/.test(refused.stderr), fs.existsSync(noPlan)], [1, true, false]);
  fs.rmSync(dir, { recursive: true, force: true });
  check('the report exports what the page formats with', ['pct', 'points', 'money', 'thousands', 'figure', 'signed'].filter(k => typeof report[k] !== 'function'), []);

  finished = true;
  if (failures) {
    console.error(`\nb2b-pilot-dashboard-test: ${failures} failure${failures === 1 ? '' : 's'}`);
    process.exit(1);
  }
  console.log('\nb2b-pilot-dashboard clean');
}
main().catch(e => { console.error(e && e.stack); process.exit(1); });
