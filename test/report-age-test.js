#!/usr/bin/env node
'use strict';
/* NOSE - when a test date counts as fresh: reportAge() and FRESH_REPORT_DAYS in
 * js/aroma-bar.*.js, the one setting the app and the widget read.
 * PARSER-HANDOFF s13, "The test date and fresh reports".
 *
 *   node test/report-age-test.js     expect: report-age clean
 *
 * Offline, no browser. How the words look on a page is input-paths-test's and
 * b2b-widget-test's.
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.resolve(__dirname, '..');
const { builtFiles } = require(path.join(ROOT, 'scripts/lib/built.js'));
const M = require(path.join(ROOT, 'scripts/lib/match.js')).load();

const file = stem => {
  const found = builtFiles(path.join(ROOT, 'js'), stem, 'js');
  if (found.length !== 1) { console.error(`expected one js/${stem}.<hash>.js, found ${found.length} - run: bash build.sh`); process.exit(1); }
  return path.join(ROOT, 'js', found[0]);
};
const BAR = require(file('aroma-bar'));
const { reportAge, FRESH_REPORT_DAYS } = BAR;

let failures = 0;
function check(name, actual, expected) {
  const a = JSON.stringify(actual), e = JSON.stringify(expected);
  if (a === e) { console.log(`ok    ${name}`); return; }
  failures++;
  console.log(`FAIL  ${name}\n      expected ${e}\n      actual   ${a}`);
}

/* Local clock times, so the results hold in any time zone. */
const noon = new Date(2026, 9, 14, 12), late = new Date(2026, 9, 14, 23, 59), early = new Date(2026, 9, 14, 0, 1);
const N = FRESH_REPORT_DAYS;
/* the ISO day n days before 2026-10-14 */
const back = n => new Date(Date.UTC(2026, 9, 14) - n * 86400000).toISOString().slice(0, 10);
const short = (day, now = noon) => { const a = reportAge(day, now); return a && [a.days, a.fresh]; };

/* The owner's number: any whole number of days from 14 to 730 passes every
   gate, so changing it needs no test changed. */
check(`the setting, ${N} days, is a whole number from 14 to 730`, Number.isInteger(N) && N >= 14 && N <= 730, true);
check('a day is read into its parts', reportAge('2026-06-16', noon), { year: 2026, month: 5, day: 16, days: 120, fresh: 120 < N });
check(`${N - 1} days is fresh; ${N} is not`, [short(back(N - 1)), short(back(N))], [[N - 1, true], [N, false]]);
check('today, yesterday and a UTC today the person has not reached are fresh; a day further ahead is not', [0, 1, -1, -2].map(n => short(back(n))), [[0, true], [1, true], [-1, true], [-2, false]]);
check('the hour does not move the edge', [early, late].map(t => [short(back(N - 1), t), short(back(N), t)]), Array(2).fill([[N - 1, true], [N, false]]));
check('whole days across both clock changes and a leap day', [short('2026-03-01', new Date(2026, 3, 1, 12)), short('2026-10-25', new Date(2026, 10, 5, 12)), short('2024-02-28', new Date(2024, 2, 1, 12))],
  [31, 11, 2].map(n => [n, n < N]));
check('an unknown date stays unknown: nothing, a non-date and a day no calendar has are null, never fresh',
  [null, undefined, '', 'unknown', 20260616, '06/16/2026', '2026-6-16', '2026-06-16T00:00:00Z', '2026-02-30', '2025-02-29', '2026-13-01', '2026-00-10', {}, ['2026-06-16']].map(d => reportAge(d, noon)),
  Array(14).fill(null));

/* The setting is the only place the number lives: change it, and the edge moves. */
const src = fs.readFileSync(file('aroma-bar'), 'utf8');
const changed = src.replace(/const FRESH_REPORT_DAYS = \d+;/, `const FRESH_REPORT_DAYS = ${N + 80};`);
const page = { NoseMatch: M };
vm.runInNewContext(changed, { self: page, Intl, Date, Math, Object, Number, console });
check(`changed to ${N + 80} in its one line, the edge moves with it`,
  [back(N + 79), back(N + 80)].map(d => { const a = page.NoseBar.reportAge(d, noon); return [a.days, a.fresh]; }), [[N + 79, true], [N + 80, false]]);
const strings = require(file('b2b-strings'));
check('no store sees the words "older report", and both variants have the Fresh tag', [strings.default, strings.florida].map(v => /older report/i.test(JSON.stringify(v)) || v.fresh !== 'Fresh'), [false, false]);
check('the number lives in no other file', ['nose', 'b2b-widget', 'b2b-strings'].filter(s => /\b\d+ days old|four months|FRESH_REPORT_DAYS\s*=/.test(fs.readFileSync(file(s), 'utf8'))), []);

console.log(failures ? `\nreport-age: ${failures} FAILED` : 'report-age clean');
process.exitCode = failures ? 1 : 0;
