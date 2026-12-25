#!/usr/bin/env node
'use strict';
/* NOSE - scripts/match-validation.js, offline, on made-up votes.
 *
 *   node test/match-validation-test.js   -> "match-validation clean", or FAIL lines and exit 1 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const V = require('../scripts/match-validation');

let failures = 0;
function check(label, actual, expected) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (!ok) failures++;
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${label}${ok ? '' : `\n        got  ${JSON.stringify(actual)}\n        want ${JSON.stringify(expected)}`}`);
}
const many = (n, r) => Array.from({ length: n }, () => ({ ...r }));

/* Hanley and McNeil 1982, table II: 58 normal and 51 abnormal CT images on a
   five-point scale; the paper gives an area of 0.893 and a standard error of 0.032. */
const paper = [];
[33, 6, 6, 11, 2].forEach((n, i) => paper.push(...many(n, { vote: 'down', score: i + 1 })));
[3, 2, 2, 11, 33].forEach((n, i) => paper.push(...many(n, { vote: 'up', score: i + 1 })));
const got = V.auc(paper);
check('AUC and its standard error: the published worked example', [got.auc.toFixed(3), got.se.toFixed(3)], ['0.893', '0.032']);
check('no AUC from one kind of vote', V.auc(many(5, { vote: 'up', score: 90 })), null);
check('few votes: an AUC, no interval', V.auc([{ vote: 'up', score: 90 }, { vote: 'down', score: 20 }]).interval, null);

const own = { day: '2026-12-01', band: 'Low', vote: 'up', score: 0, candidate: 'custom', palate: ['custom', 'custom'], liked: false };
const s = V.sortApp([
  own,
  { ...own, day: '2026-10-14' }, { ...own, day: undefined, ts: '2026-08-01T10:00:00.000Z' }, { ...own, day: undefined },
  { ...own, candidate: 'cold-creek' }, { ...own, palate: ['custom', 'lemon-tart'] }, { ...own, palate: [] },
  { ...own, band: 'Weak' }, { ...own, score: '90' }, { ...own, vote: 'constructor' }, null
]);
check('app votes: the old question, samples and unreadable records are set aside; a score of 0 counts',
  [s.counted.length, s.early, s.samples, s.unreadable], [1, 3, 3, 4]);

const line = (store, key, value) => JSON.stringify({ store, key, value });
const jsonl = [
  line('match-feedback', 'votes/low/up/2026-12-01/aa', own),
  line('b2b-votes', 'votes/hidden-shop/Strong/up/2026-12-01/bb', { candidate: 'secret-product', score: 95, palateSize: 2 }),
  line('b2b-votes', 'votes/hidden-shop/Low/down/2026-12-01/cc', { candidate: 'secret-product', score: 20, palateSize: 2 }),
  line('b2b-votes', 'votes/hidden-shop/capped/2026-12-01/100', {})
].join('\n') + '\n';
const both = V.read(jsonl);
check('the export: the widget\'s band and vote come from its key, a cap note is no vote',
  [both.app.length, both.widget.map(r => [r.band, r.vote, r.score])], [1, [['Strong', 'up', 95], ['Low', 'down', 20]]]);
check('one line alone is still an export', V.read(jsonl.split('\n')[0]).app.length, 1);
check('feedback-read\'s JSON', V.read(JSON.stringify({ totalRecords: 1, records: [own] })).app.length, 1);

const text = V.report(both);
check('totals only: no store, product or jar in the output', /hidden-shop|secret-product|custom|cold-creek/.test(text), false);
check('liking is its own answer: an up vote that says not liked counts as not liked, and all three questions have too few', [/1 answered of the app's 1 counted/.test(text), (text.match(/Different profile   0-54 +0      1   0\.0%/g) || []).length, (text.match(/NOT ENOUGH VOTES/g) || []).length], [true, 2, 3]);
check('votes needed, as b2b-sample-size gives them', [/50\.0% from 70\.0%: 93 each/.test(text), /50\.0% from 60\.0%: 388 each/.test(text)], [true, true]);
check('no votes at all is a report, not a crash', (V.report({ app: [], widget: [] }).match(/no votes/g) || []).length, 12);
check('enough needs both ends: 93 Close match and 93 Different profile', [
  V.enough([...many(93, { band: 'Strong' }), ...many(93, { band: 'Low' })]),
  V.enough([...many(500, { band: 'Strong' }), ...many(92, { band: 'Low' })])], [true, false]);
check('no effect words', /relax|calm|sleep|energ|focus|uplift|euphor|sedat|mood/i.test(text), false);

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nose-validation-'));
const run = (body) => {
  const file = path.join(dir, 'votes'); fs.writeFileSync(file, body);
  const said = []; const code = V.main([file], { log: t => said.push(t), error: t => said.push(t) });
  return [code, said.join('\n')];
};
check('a cut-off answer is refused', run(JSON.stringify({ totalRecords: 1200, records: [own] })), [1, 'REFUSED: the file holds 1 of 1200 votes - use scripts/export-votes.js, which takes them all']);
check('a file that is no export is refused without quoting it', run('private words'), [1, 'REFUSED: the file is not a vote export']);
check('a good file', run(jsonl)[0], 0);
fs.rmSync(dir, { recursive: true, force: true });

console.log(failures ? `${failures} FAILED` : 'match-validation clean');
process.exitCode = failures ? 1 : 0;
