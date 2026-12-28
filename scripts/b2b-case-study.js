#!/usr/bin/env node
'use strict';
/* NOSE for dispensaries - a finished pilot as a case study, for the operator.
 * PARSER-HANDOFF s14, "Pilot proof kit".
 *
 *   node scripts/b2b-case-study.js <export.csv> --store <slug> [--out FILE]
 *   node scripts/b2b-case-study.js --sample [--out FILE]
 *
 * Fills docs/B2B-CASE-STUDY.md from the object scripts/b2b-pilot-report.js's
 * pilotReport() returns, and computes no statistic. The report's gating holds:
 * a pilot still running is refused; one that ended short, or whose result is
 * withheld, says so and why, and gives no rate. A fall reads as plainly as a rise.
 *
 * Writes one Markdown file, by default b2b-out/<slug>/case-study.md
 * (gitignored), and lists what a person must still fill in. It publishes
 * nothing. --sample uses the dashboard's made-up shoppers and votes, under a
 * banner. Otherwise it needs the report's secrets, for the votes.
 */

const fs = require('fs');
const path = require('path');
const report = require('./b2b-pilot-report.js');
const dashboard = require('./b2b-pilot-dashboard.js');
const b2bVotes = require('../netlify/functions/lib/b2b-votes.js');
const rerun = require('./lib/rerun');
const M = require('./lib/match.js').load();

const ROOT = path.resolve(__dirname, '..');
const TEMPLATE = path.join(ROOT, 'docs/B2B-CASE-STUDY.md');
const USAGE = 'usage: node scripts/b2b-case-study.js <export.csv> --store <slug> [--out FILE]\n' +
  '       node scripts/b2b-case-study.js --sample [--out FILE]';
const BANNER = `> **${dashboard.BANNER}.** Made-up shoppers and votes, to show the layout. Never quote a figure from it.`;
/* The label a shopper sees for each band the votes are kept under. */
const LABEL = Object.fromEntries([1, .8, .6, 0].map(score => { const [shown, band] = M.matchBand(score); return [band, shown]; }));

const n = v => report.thousands(v);
const none = '-';
const num = v => (v === null ? none : report.figure(v, 3));
const pct = v => (v === null ? none : report.pct(v));
const cash = (cents, sign) => (cents === null ? none : report.money(cents / 100, sign));
const range = (iv, f) => (iv ? `${f(iv[0])} to ${f(iv[1])}` : none);
const table = (head, rows) => [head, head.map(() => '---'), ...rows].map(r => `| ${r.join(' | ')} |`).join('\n');

/* The words for each {{name}} in the template. */
function parts(out) {
  const common = { first_day: out.plan.firstDay, last_day: out.plan.lastDay, per_group: n(out.plan.perGroup),
    test_shoppers: `${n(out.groups.test)} shoppers`, control_shoppers: n(out.groups.control),
    lift: `${report.figure(Number(out.plan.lift) * 100, 1)}%`, plan: out.planRel,
    registered: out.checks.preRegistered === true ? 'How the result would be read was written down before the first day.'
      : '**The plan was not shown to be written down before the first day**, so no result can be claimed.' };
  const [top] = b2bVotes.BANDS;
  const bottom = b2bVotes.BANDS[b2bVotes.BANDS.length - 1];

  if (out.state === 'short') {
    const no = 'Not shown. The pilot ended short of its planned size, so no rate or result is given.';
    return { ...common,
      headline: `**The pilot ended too small to give a result.** The test group was ${n(out.short.test)} shoppers short and the control group ${n(out.short.control)}.`,
      orders: no, order_value: no,
      votes: `${no}\n\n${table(['Match shown', 'Votes counted'], b2bVotes.BANDS.map(b => [LABEL[b], n(out.votes.trusted[b])]))}`,
      secondary: '- Nothing else is shown, for the same reason.', limits: '- It ended short, so it says nothing either way about orders or matches.' };
  }

  const { primary: pr, aov, bands, soldOut: so, optIn, matched } = out;
  const dropped = out.guardrail === 'dropped' ? ' Average order value dropped in the group that was offered it.' : '';
  const headline = (out.stops.length ? `**The pilot gives no result:** ${out.stops.join('; ')}. The figures below decide nothing.`
    : out.result === 'more' ? '**Shoppers who were offered NOSE placed more inhalable orders than shoppers who were not.**'
      : out.result === 'fewer' ? '**Shoppers who were offered NOSE placed fewer inhalable orders than shoppers who were not.**'
        : out.result === null ? `**The pilot gives no result:** ${out.resultText}`
          : '**The pilot showed no difference in orders between shoppers who were offered NOSE and shoppers who were not.** It could not tell; that is not proof there was none.') + dropped;

  const recovery = g => [g === 'test' ? 'Offered NOSE' : 'Normal menu', `${n(so[g].x)} of ${n(so[g].n)}`, pct(so[g].p), range(so[g].interval, pct)];
  const limits = [];
  if (out.result === 'more' && out.bandResult !== 'strong') limits.push('- It does not show that the match is why orders rose: the votes did not show that closer matches smell closer.');
  if (out.repeatNote) limits.push(`- ${out.repeatNote.trim()}`);
  if (out.votes.flagged.length) limits.push(`- ${n(out.votes.flaggedVotes)} of ${n(out.votes.rawTotal)} votes came on days with unusual voting, and were left out by a rule set before the pilot.`);

  return { ...common, headline,
    orders: [table(['Group', 'Inhalable orders', 'Shoppers', 'Per shopper'], [['Offered NOSE', n(pr.totals.test), n(pr.test.n), num(pr.test.m)],
      ['Normal menu', n(pr.totals.control), n(pr.control.n), num(pr.control.m)]]),
    `Difference: ${pr.diff === null ? none : report.signed(pr.diff, 3)} orders a shopper${pr.relative === null ? '' : ` (${report.signed(pr.relative, 1)}%)`}. ` +
      `${out.level} interval: ${range(pr.interval, v => report.signed(v, 3))}.`,
    `Result: ${out.resultText}`].join('\n\n'),
    order_value: [table(['Group', 'Average order'], [['Offered NOSE', cash(aov.test.mean)], ['Normal menu', cash(aov.control.mean)]]),
      `Result: ${out.guardrailText}`].join('\n\n'),
    votes: [table(['Match shown', 'Said yes', 'Share', '95% interval'], b2bVotes.BANDS.map(b => {
      const c = bands.counts[b];
      return [LABEL[b], `${n(c.up)} of ${n(c.up + c.down)}`, pct(bands.shares[b].p), range(bands.shares[b].interval, pct)];
    })), `Result, ${LABEL[top]} (${top}) against ${LABEL[bottom]} (${bottom}): ${out.bandText}`].join('\n\n'),
    secondary: ['None of these decides anything.', '',
      `- Turned NOSE on: ${n(optIn.x)} of ${n(optIn.n)} offered it (${pct(optIn.p)})`,
      `- Bought a matched product again within 60 days: ${n(matched.x)} of ${n(matched.n)} who bought one (${pct(matched.p)})`,
      '- When their usual was sold out, visits that still ended in an inhalable order:', '',
      table(['Group', 'Visits', 'Share', '95% interval'], [recovery('test'), recovery('control')])].join('\n'),
    limits: limits.join('\n') };
}

/* The template with every {{name}} filled. A name on one side only is an error:
   nothing is left blank or dropped quietly. */
function fill(template, values) {
  const used = new Set();
  const text = template.replace(/^<!--[\s\S]*?-->\n/, '').replace(/\{\{(\w+)\}\}/g, (whole, name) => {
    if (typeof values[name] !== 'string') throw new Error(`the template asks for {{${name}}}, which the report does not give`);
    used.add(name);
    return values[name];
  });
  const left = Object.keys(values).filter(k => !used.has(k));
  if (left.length) throw new Error(`the template leaves out ${left.map(k => `{{${k}}}`).join(', ')}`);
  return text;
}
const toFill = text => [...text.matchAll(/\[TO FILL: ([^\]]+)\]/g)].map(m => m[1].replace(/\s+/g, ' '));

async function build(inputs, { sample = false, template = fs.readFileSync(TEMPLATE, 'utf8') } = {}) {
  const out = await report.pilotReport({ ...inputs, log: () => {} });
  if (out.state === 'running') throw new report.Refusal(`the pilot is still running: its last day is ${out.plan.lastDay}. A case study waits for the end`);
  const body = fill(template, parts(out));
  return { out, text: sample ? `${BANNER}\n\n${body}\n${BANNER}\n` : body };
}

async function main(argv = process.argv.slice(2), env = process.env) {
  let opts;
  try { opts = dashboard.parseArgs(argv); }
  catch (e) {
    if (e instanceof report.UsageError) { console.error(`${e.message}\n${USAGE}`); process.exit(2); }
    throw e;
  }
  const inputs = dashboard.inputsFor(opts, env);
  try {
    const { text } = await build(inputs, { sample: opts.sample });
    const file = path.resolve(opts.out || path.join(ROOT, 'b2b-out', inputs.slug, 'case-study.md'));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
    console.log(`wrote ${file.split(path.sep).join('/')}${opts.sample ? ` (${dashboard.BANNER})` : ''}`);
    console.log('Still to fill in by hand:');
    for (const item of toFill(text)) console.log(`  - ${item}`);
  } catch (e) {
    console.error(e instanceof report.Refusal ? `REFUSED: ${e.message}` : `case study failed: ${rerun.explain(e)}`);
    process.exitCode = 1;
  }
}

module.exports = { TEMPLATE, BANNER, LABEL, parts, fill, toFill, build, main };
if (require.main === module) {
  main().catch(e => { console.error('case study failed:', require('../netlify/functions/lib/db.js').scrub(e)); process.exit(1); });
}
