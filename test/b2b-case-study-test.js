#!/usr/bin/env node
'use strict';
/* NOSE - the case study filled from a pilot's report, and the measurement
 * guide's own sums. Offline; everything here is made up.
 *
 *   node test/b2b-case-study-test.js    -> "b2b-case-study clean", or FAIL lines and exit 1
 *
 * PARSER-HANDOFF s14, "Pilot proof kit": a running pilot is refused; a short or
 * withheld one says so and gives no result; a fall reads as plainly as a rise;
 * every figure is the report's; the sample says it is made up.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const ROOT = path.resolve(__dirname, '..');
const SCRIPT = path.join(ROOT, 'scripts/b2b-case-study.js');
const study = require(SCRIPT);
const dashboard = require(path.join(ROOT, 'scripts/b2b-pilot-dashboard.js'));
const report = require(path.join(ROOT, 'scripts/b2b-pilot-report.js'));
const size = require(path.join(ROOT, 'scripts/b2b-sample-size.js'));
const { effectWords } = require('./b2b-strings-test.js');

let finished = false, failures = 0;
process.on('exit', code => { if (!finished && code === 0) { process.stderr.write('b2b-case-study: stopped before the last check - NOT clean\n'); process.exitCode = 1; } });
function check(label, actual, expected) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (!ok) failures++;
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${label}${ok ? '' : `\n        got  ${JSON.stringify(actual)}\n        want ${JSON.stringify(expected)}`}`);
}

/* The dashboard's sample with another export: buyers a group, of n shoppers. */
function inputs(buyers, { n = 450, leak = false, cents = { test: 8100, control: 8100 }, votes = null, ...over } = {}) {
  const base = dashboard.sampleInputs();
  const rows = [];
  for (const group of ['test', 'control']) for (let i = 0; i < n; i++) {
    const b = i < buyers[group];
    rows.push({ group, orders: b ? 2 : 0, inhalable_orders: b ? 1 : 0, cents: b ? cents[group] + (i % 7) * 10 : 0, soldout_sessions: 1, soldout_sessions_ordered: b ? 1 : 0,
      opted_in: (group === 'test' && b) || (leak && group === 'control' && i === 0), bought_matched: false, bought_matched_again: false });
  }
  return { ...base, exported: { rows, blank: 0 }, ...(votes ? { votes } : {}), ...over };
}
const headline = t => t.split('\n').find(l => l.startsWith('**')) || '';

(async () => {
  const more = await study.build(inputs({ test: 250, control: 150 }));
  check('more orders: the headline says so, and the figures are the report\'s',
    [/placed more inhalable orders/.test(headline(more.text)), [more.out.resultText, more.out.guardrailText, more.out.bandText].every(t => more.text.includes(t)),
      more.text.includes('| Offered NOSE | 250 | 450 | 0.556 |'), more.text.includes('| Normal menu | 150 | 450 | 0.333 |'), more.text.includes('(+66.7%)')], [true, true, true, true, true]);
  const fewer = await study.build(inputs({ test: 150, control: 250 }));
  const same = await study.build(inputs({ test: 200, control: 200 }));
  check('fewer orders, and no difference, each read as plainly', [/placed fewer inhalable orders/.test(headline(fewer.text)), /showed no difference in orders/.test(headline(same.text)),
    /more inhalable orders/.test(fewer.text + same.text)], [true, true, false]);
  const cheap = await study.build(inputs({ test: 250, control: 150 }, { cents: { test: 4000, control: 9000 } }));
  check('smaller orders are in the headline, beside the rise', [cheap.out.guardrail, /more inhalable orders.*Average order value dropped/.test(headline(cheap.text))], ['dropped', true]);
  const noVotes = await study.build(inputs({ test: 250, control: 150 }, { votes: { list: async () => ({ blobs: [] }) } }));
  check('orders rose but the votes did not show the match holds: it says so', [[more, noVotes].map(r => r.out.bandResult === 'strong'), [more, noVotes].map(r => /does not show that the match is why orders rose/.test(r.text))], [[true, false], [false, true]]);

  const leaked = await study.build(inputs({ test: 250, control: 150 }, { leak: true }));
  check('a withheld result: the reason leads, and no result is claimed', [/^\*\*The pilot gives no result:\*\* control shoppers show signs of the widget/.test(headline(leaked.text)), /placed (more|fewer)/.test(leaked.text)], [true, false]);
  const late = await study.build(inputs({ test: 250, control: 150 }, { git: args => (args[0] === 'log' ? `${'0'.repeat(40)} 2026-02-02T00:00:00+00:00\n` : dashboard.sampleInputs().git(args)) }));
  check('a plan committed late: never said to be written down first', [/How the result would be read was written down/.test(late.text), /The plan was not shown to be written down/.test(late.text), /^\*\*The pilot gives no result/.test(headline(late.text))], [false, true, true]);
  const shortA = await study.build(inputs({ test: 250, control: 50 }, { n: 300 }));
  const shortB = await study.build(inputs({ test: 50, control: 250 }, { n: 300 }));
  check('a short pilot: said so, no rate, and the same words whatever the outcomes', [/ended too small/.test(headline(shortA.text)), shortA.text === shortB.text,
    /interval|\d\.\d{3}|\bResult:/.test(shortA.text)], [true, true, false]);
  let refused = null;
  try { await study.build(inputs({ test: 1, control: 1 }, { today: '2026-02-01' })); } catch (e) { refused = [e instanceof report.Refusal, e.message]; }
  check('a running pilot is refused', refused, [true, 'the pilot is still running: its last day is 2026-04-04. A case study waits for the end']);

  /* ------------------------------------------------------------ the template */
  const all = [more, fewer, same, cheap, leaked, noVotes, late, shortA].map(r => r.text);
  check('nothing half-filled: no {{name}}, null, NaN or undefined, and the template\'s comment is gone', all.filter(t => /\{\{|\bnull\b|NaN|undefined|<!--/.test(t)).length, 0);
  check('what is left for a person', study.toFill(more.text).length, 4);
  const throws = f => { try { f(); return null; } catch (e) { return e.message; } };
  check('a name on one side only is an error', [throws(() => study.fill('{{a}} {{b}}', { a: '1' })), throws(() => study.fill('{{a}}', { a: '1', b: '2' }))],
    ['the template asks for {{b}}, which the report does not give', 'the template leaves out {{b}}']);
  check('the bands carry the labels shoppers see', study.LABEL, { Strong: 'Close match', Good: 'Related profile', Moderate: 'Partial overlap', Low: 'Different profile' });

  /* ----------------------------------------------- the guide's own numbers */
  const guide = fs.readFileSync(path.join(ROOT, 'docs/B2B-PILOT-MEASUREMENT.md'), 'utf8');
  const th = report.thousands;
  const total = k => Math.ceil(2 * k + 1.96 * Math.sqrt(2 * k));
  check('the guide\'s shoppers table is the sample-size script\'s', [0.05, 0.1, 0.15, 0.2, 0.3].filter(lift => {
    const k = size.perGroupMeans({ mean: 1.8, sd: 2.1, lift }).n;
    return !guide.includes(`| ${Math.round(lift * 100)}% | ${th(k)} | ${th(total(k))} |`);
  }), []);
  check('...and its votes table', [[0.7, 70], [0.6, 60]].filter(([p2, shown]) =>
    !guide.includes(`| 50% in Low, ${shown}% in Strong | ${size.perGroup({ baseline: 0.5, lift: p2 / 0.5 - 1 }).n} |`)), []);
  check('no effect wording', [guide, fs.readFileSync(study.TEMPLATE, 'utf8'), fs.readFileSync(SCRIPT, 'utf8'), ...all].flatMap(effectWords), []);

  /* ------------------------------------------------------------ the command */
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nose-case-'));
  const file = path.join(dir, 'sample.md');
  const cli = args => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8', timeout: 30000, env: { PATH: process.env.PATH } });
  const made = cli(['--sample', '--out', file]);
  const text = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  check('--sample writes it with no secret, the banner first and last, and lists what is left', [made.status, text.startsWith(study.BANNER), text.trimEnd().endsWith(study.BANNER), /Still to fill in by hand:\n {2}- the store's name/.test(made.stdout)], [0, true, true, true]);
  check('the banner is on nothing else', all.some(t => t.includes(dashboard.BANNER)), false);
  const noPlan = cli([path.join(dir, 'x.csv'), '--store', 'no-such-store', '--out', path.join(dir, 'no.md')]);
  check('usage, and a store with no plan', [cli([]).status, noPlan.status, /^REFUSED: there is no plan/.test(noPlan.stderr), fs.existsSync(path.join(dir, 'no.md'))], [2, 1, true, false]);
  fs.rmSync(dir, { recursive: true, force: true });

  finished = true;
  if (failures) { console.error(`\nb2b-case-study: ${failures} failure${failures === 1 ? '' : 's'}`); process.exit(1); }
  console.log('\nb2b-case-study clean');
})().catch(e => { console.error(e && e.stack); process.exit(1); });
