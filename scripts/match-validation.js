#!/usr/bin/env node
'use strict';
/* NOSE - do the votes back the match score? Offline, by hand. The findings to
 * date: docs/match-score-validation.md.
 *
 *   node scripts/match-validation.js [file]
 *
 * file is what scripts/export-votes.js writes (the default,
 * b2b-out/votes/votes.jsonl), or the JSON feedback-read answers with
 * ?limit=1000 saved to a file. It opens that one file, contacts nothing and
 * writes nothing. It prints totals only: never a record, a product or a
 * store's name.
 *
 * THREE QUESTIONS, never added together:
 *
 *   liking      "Did you like how it smelled and tasted?" Beside the app's vote
 *               since December 2026, optional, and only on a jar the person
 *               brought. The one answer that can say the score predicts liking.
 *   the app     "Did the smell and taste match the score?" Up means the score
 *               was right. A right Low score is an up vote, so a good score
 *               gives a high share in EVERY band, not a share that climbs.
 *   the widget  "Was the aroma close?" Up means it smelled close. Here a good
 *               score does give a share that climbs with the score.
 *
 * So the AUC is for liking and for the widget, never for the app's vote.
 *
 * Set aside from the app's votes: any up to 2026-10-14, the day the question
 * changed and the owner's two deploy checks were pressed (13-records, "Every
 * vote stored"); and any that names a built-in sample, on either side - nobody
 * has that jar in hand. What a person scanned or typed arrives as 'custom'.
 *
 * The score is the one stored with the vote, never worked out again. No vote
 * carries a voter, so the intervals treat each as its own
 * person's; repeats make them too narrow. */

const fs = require('fs');
const path = require('path');
const { wilson } = require('./b2b-pilot-report');
const { sampleSize, normalQuantile } = require('./b2b-sample-size');

const DEFAULT = path.resolve(__dirname, '../b2b-out/votes/votes.jsonl');
const LABELS = { Strong: 'Close match', Good: 'Related profile', Moderate: 'Partial overlap', Low: 'Different profile' };
const BANDS = Object.keys(LABELS);
const QUESTION_CHANGED = '2026-10-14';
const FEW = 10;                 // fewer up or down votes than this: no AUC interval, its formula is for large samples
const PLAN = [[0.5, 0.7], [0.5, 0.6]];   // the up shares the vote counts are planned for: assumptions, not findings
const USAGE = 'usage: node scripts/match-validation.js [file]';

/* The file's votes: { app: [record], widget: [record] }, each { band, vote, score, ... }. */
function read(text) {
  let whole = null;
  try { whole = JSON.parse(text); } catch { /* JSON lines */ }
  if (whole && Array.isArray(whole.records)) {
    if (whole.records.length !== whole.totalRecords) throw new Error(`the file holds ${whole.records.length} of ${whole.totalRecords} votes - use scripts/export-votes.js, which takes them all`);
    return { app: whole.records, widget: [] };
  }
  if (whole && whole.summary) throw new Error('that is the summary alone - ask feedback-read for ?limit=1000');
  const app = [], widget = [];
  for (const line of text.split('\n').filter(Boolean)) {
    const { store, key, value } = JSON.parse(line);
    const p = String(key).split('/');
    if (store === 'match-feedback') app.push(value);
    else if (store === 'b2b-votes' && p.length === 6 && p[0] === 'votes') widget.push({ ...value, band: p[2], vote: p[3] });   // a cap note has another key
  }
  return { app, widget };
}

const valid = r => r && Object.hasOwn(LABELS, r.band) && (r.vote === 'up' || r.vote === 'down') &&
  Number.isInteger(r.score) && r.score >= 0 && r.score <= 100;
const dayOf = r => String(r.day || r.ts || '').slice(0, 10);
const ownJars = r => r.candidate === 'custom' && Array.isArray(r.palate) && r.palate.length > 0 && r.palate.every(id => id === 'custom');

function sortApp(records) {
  const out = { counted: [], unreadable: 0, early: 0, samples: 0 };
  for (const r of records) {
    if (!valid(r)) out.unreadable++;
    else if (!(dayOf(r) > QUESTION_CHANGED)) out.early++;
    else if (!ownJars(r)) out.samples++;
    else out.counted.push(r);
  }
  return out;
}

/* The chance that an up vote carries a higher score than a down vote, a tie
   counting half; its 95% interval by Hanley and McNeil (Radiology 143, 1982,
   29-36). null without both kinds of vote. */
function auc(records) {
  const up = records.filter(r => r.vote === 'up').map(r => r.score);
  const down = records.filter(r => r.vote === 'down').map(r => r.score);
  const n1 = up.length, n0 = down.length;
  if (!n1 || !n0) return null;
  let wins = 0;
  for (const u of up) for (const d of down) wins += u > d ? 1 : u === d ? 0.5 : 0;
  const a = wins / (n1 * n0);
  const q1 = a / (2 - a), q2 = 2 * a * a / (1 + a);
  const se = Math.sqrt((a * (1 - a) + (n1 - 1) * (q1 - a * a) + (n0 - 1) * (q2 - a * a)) / (n1 * n0));
  const z = normalQuantile(0.975);
  const interval = Math.min(n1, n0) < FEW ? null : [Math.max(0, a - z * se), Math.min(1, a + z * se)];
  return { auc: a, se, interval };
}

const perBand = ([p1, p2]) => Math.ceil(sampleSize({ p1, p2 }));
const pct = p => `${(p * 100).toFixed(1)}%`;

/* The answers about liking, as up and down. */
const likedOf = counted => counted.filter(r => typeof r.liked === 'boolean').map(r => ({ ...r, vote: r.liked ? 'up' : 'down' }));

function aucLine(records) {
  const r = auc(records);
  return r ? `  AUC ${r.auc.toFixed(3)} (0.5 is chance, 1 is perfect), ${r.interval ? `95% interval ${r.interval.map(v => v.toFixed(3)).join(' to ')}` : `no interval: fewer than ${FEW} up or down votes`}`
    : '  AUC: needs at least one up and one down vote';
}
const enoughLine = records => `  ${enough(records) ? 'Close match and Different profile hold enough votes to compare.' : 'NOT ENOUGH VOTES to say anything.'}`;

function table(records, heading) {
  const lines = [`  ${'label'.padEnd(20)}${'score'.padEnd(10)}${'up'.padStart(5)}${'votes'.padStart(7)}   ${heading}`];
  const ranges = { Strong: '90-100', Good: '75-89', Moderate: '55-74', Low: '0-54' };
  for (const band of BANDS) {
    const of = records.filter(r => r.band === band);
    const up = of.filter(r => r.vote === 'up').length;
    const share = of.length ? `${pct(up / of.length)}, 95% interval ${wilson(up, of.length).map(pct).join(' to ')}` : 'no votes';
    lines.push(`  ${LABELS[band].padEnd(20)}${ranges[band].padEnd(10)}${String(up).padStart(5)}${String(of.length).padStart(7)}   ${share}`);
  }
  return lines;
}

/* Whether Strong and Low both hold the votes the larger planned gap needs. */
function enough(records) {
  const need = perBand(PLAN[0]);
  return ['Strong', 'Low'].every(b => records.filter(r => r.band === b).length >= need);
}

function report({ app, widget }) {
  const a = sortApp(app);
  const w = widget.filter(valid);
  const liked = likedOf(a.counted);
  const out = ['match-validation: does the match score predict liking?', '',
    `LIKING - "Did you like how it smelled and tasted?"   ${liked.length} answered of the app's ${a.counted.length} counted votes`,
    ...table(liked, 'share who liked it (should climb with the score)'), aucLine(liked), enoughLine(liked), '',
    `THE APP - "Did the smell and taste match the score?"   ${a.counted.length} counted of ${app.length} stored`,
    `  set aside: ${a.early} up to ${QUESTION_CHANGED} (an older question, and deploy checks), ${a.samples} on built-in samples, ${a.unreadable} unreadable`,
    ...table(a.counted, 'share who said the score was right (high in every band is good)'),
    enoughLine(a.counted), '',
    `THE STORE WIDGET - "Was the aroma close?"   ${w.length} counted of ${widget.length} stored`,
    ...table(w, 'share who said it was close (should climb with the score)'), aucLine(w), enoughLine(w), '',
    'VOTES NEEDED in Close match and again in Different profile (95% confidence, 80% power):',
    ...PLAN.map(p => `  to tell ${pct(p[0])} from ${pct(p[1])}: ${perBand(p)} each`),
    '  Those shares are planning assumptions, not findings.', '',
    'No vote carries a voter, a verified one included: one person can vote more than once, which makes the intervals too narrow.'];
  return out.join('\n');
}

function main(argv = process.argv.slice(2), { log = console.log, error = console.error } = {}) {
  if (argv.length > 1 || (argv[0] || '').startsWith('-')) { error(USAGE); return 2; }
  let text;
  try { text = fs.readFileSync(argv[0] || DEFAULT, 'utf8'); }
  catch (e) { error(`REFUSED: no vote file to read (${e.code}) - run scripts/export-votes.js first, or name the file`); return 1; }
  try { log(report(read(text))); return 0; }
  catch (e) { error(`REFUSED: ${e instanceof SyntaxError ? 'the file is not a vote export' : e.message}`); return 1; }   // a parse error quotes the file
}

module.exports = { read, sortApp, auc, enough, report, main };
if (require.main === module) process.exitCode = main();
