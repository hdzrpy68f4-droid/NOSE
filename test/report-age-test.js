#!/usr/bin/env node
'use strict';
/* NOSE - when a lab report counts as old: reportAge() and OLD_REPORT_DAYS in
 * js/aroma-bar.*.js, the one setting the app and the widget read.
 * PARSER-HANDOFF s13, "The test date and older reports".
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
const { reportAge, OLD_REPORT_DAYS } = BAR;

let failures = 0;
function check(name, actual, expected) {
  const a = JSON.stringify(actual), e = JSON.stringify(expected);
  if (a === e) { console.log(`ok    ${name}`); return; }
  failures++;
  console.log(`FAIL  ${name}\n      expected ${e}\n      actual   ${a}`);
}

/* Local clock times, so the results hold in any time zone. */
const noon = new Date(2026, 9, 14, 12), late = new Date(2026, 9, 14, 23, 59), early = new Date(2026, 9, 14, 0, 1);
const short = (day, now = noon) => { const a = reportAge(day, now); return a && [a.days, a.old]; };

check('the setting is 120 days, a whole number', OLD_REPORT_DAYS, 120);
check('a day is read into its parts', reportAge('2026-06-16', noon), { year: 2026, month: 5, day: 16, days: 120, old: false });
check('120 days is not old; 121 is', [short('2026-06-16'), short('2026-06-15')], [[120, false], [121, true]]);
check('today, yesterday, and a day not reached yet: none is old', [short('2026-10-14'), short('2026-10-13'), short('2026-10-15')], [[0, false], [1, false], [-1, false]]);
check('the hour does not move the edge', [early, late].map(t => [short('2026-06-16', t), short('2026-06-15', t)]), [[[120, false], [121, true]], [[120, false], [121, true]]]);
check('whole days across both clock changes and a leap day', [short('2026-03-01', new Date(2026, 3, 1, 12)), short('2026-10-25', new Date(2026, 10, 5, 12)), short('2024-02-28', new Date(2024, 2, 1, 12))],
  [[31, false], [11, false], [2, false]]);
check('an unknown date stays unknown: nothing, a non-date and a day no calendar has are null, never old',
  [null, undefined, '', 'unknown', 20260616, '06/16/2026', '2026-6-16', '2026-06-16T00:00:00Z', '2026-02-30', '2025-02-29', '2026-13-01', '2026-00-10', {}, ['2026-06-16']].map(d => reportAge(d, noon)),
  Array(14).fill(null));

/* The setting is the only place the number lives: change it, and the edge moves. */
const src = fs.readFileSync(file('aroma-bar'), 'utf8');
const changed = src.replace(/const OLD_REPORT_DAYS = \d+;/, 'const OLD_REPORT_DAYS = 200;');
const page = { NoseMatch: M };
vm.runInNewContext(changed, { self: page, Intl, Date, Math, Object, Number, console });
check('changed to 200 in its one line, 200 is not old and 201 is',
  ['2026-03-28', '2026-03-27'].map(d => { const a = page.NoseBar.reportAge(d, noon); return [a.days, a.old]; }), [[200, false], [201, true]]);
const strings = require(file('b2b-strings'));
check('no sentence spells the number out: the widget\'s takes {days}, the app\'s counts the days itself',
  [strings.default.oldNote.includes('{days}'), strings.florida.oldNote.includes('{days}'),
    ['nose', 'b2b-widget', 'b2b-strings'].filter(s => /\b120 days|four months|OLD_REPORT_DAYS\s*=/.test(fs.readFileSync(file(s), 'utf8')))], [true, true, []]);

console.log(failures ? `\nreport-age: ${failures} FAILED` : 'report-age clean');
process.exitCode = failures ? 1 : 0;
