#!/usr/bin/env node
'use strict';
/* NOSE - several batches of one strain. PARSER-HANDOFF s13, "Several batches
 * of one strain".
 *
 *   node test/batch-history-test.js     -> "batch-history clean", or FAIL lines and exit 1
 *
 * Runs the app's bundle whole (test/lib/nose-app.js) on a stand-in browser
 * store. What it pins down:
 *   - jars saved before batches are one liked batch each: nothing is rewritten
 *     on load, and the palate is the same, bit for bit, as averageProfiles()
 *     of the old list; code from before batches still reads the new list
 *   - a strain groups by name only; names without Latin letters stay apart
 *   - the palate is the liked batches, each counted once
 *   - one lab report is saved once
 *   - a thumbs down survives export, import and the account copy
 * The screen is input-paths-test's. Offline; writes nothing.
 */
const fs = require('fs');
const path = require('path');
const { isDeepStrictEqual } = require('util');
const ROOT = path.resolve(__dirname, '..');
const M = require(path.join(ROOT, 'scripts/lib/match.js')).load();
const { builtFiles } = require(path.join(ROOT, 'scripts/lib/built.js'));
const { runApp } = require(path.join(ROOT, 'test/lib/nose-app.js'));
const JS = path.join(ROOT, 'js');
const BAR = require(path.join(JS, builtFiles(JS, 'aroma-bar', 'js')[0]));
const FILE = path.join(JS, builtFiles(JS, 'nose', 'js')[0]);
const SRC = fs.readFileSync(FILE, 'utf8');
const KEY = 'nose-palate-v1';

let failed = 0;
const plain = v => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));   // the bundle's objects come from another realm
function check(name, got, want) {
  if (isDeepStrictEqual(plain(got), plain(want))) return;
  failed++;
  console.log(`FAIL  ${name}\n      got  ${JSON.stringify(got)}\n      want ${JSON.stringify(want)}`);
}
function open(saved, picks) {
  const store = { text: saved === undefined ? null : JSON.stringify(saved), writes: 0 };
  const localStorage = { getItem: k => (k === KEY ? store.text : k === 'nose-starter-v1' && picks ? JSON.stringify({ picks }) : null), setItem(k, v) { if (k === KEY) { store.text = v; store.writes++; } } };
  const app = runApp(SRC, FILE, M, { localStorage, NoseBar: BAR, URL });
  return { J: app.NoseJars, store, list: () => JSON.parse(store.text) };
}
const jar = (id, name, terps, more = {}) => ({ id, name, subtitle: '2 measured compounds', terps, ...more });

/* ---- the move from one profile per name ---- */
const OLD = [
  jar('saved-gelato-1', 'Gelato', { limonene: 0.5, myrcene: 0.2 }, { form: 'flower' }),
  jar('saved-kush-2', 'Kush', { myrcene: 0.6, caryophyllene: 0.3 }),
  jar('saved-gelato-3', ' gelato ', { limonene: 0.2, linalool: 0.4 }),
];
{
  const { J, store, list } = open(OLD);
  check('old jars: opening the app writes nothing', [store.writes, list()], [0, OLD]);
  check('old jars: each is one batch, and each is liked', J.saved().map(J.isLiked), [true, true, true]);
  check('old jars: the palate is what it was, bit for bit', J.palateVector(), M.averageProfiles(OLD));
  check('old jars: two with one name are two batches of one strain', J.strainGroups().map(g => [g.name, g.batches.map(b => b.id)]),
    [['Gelato', ['saved-gelato-1', 'saved-gelato-3']], ['Kush', ['saved-kush-2']]]);
  J.rateBatch('saved-gelato-3', false);
  check('old jars: a thumb adds one field and moves nothing else', list(), [OLD[0], OLD[1], { ...OLD[2], liked: false }]);
  check('rollback: the loader from before batches reads every jar of the new list, values unchanged',
    list().filter(item => item && item.name && item.terps).map(j => [j.id, j.name, j.terps]), OLD.map(j => [j.id, j.name, j.terps]));
}
for (const text of ['not json', '{}', 'null']) {
  const app = runApp(SRC, FILE, M, { localStorage: { getItem: () => text, setItem() { throw new Error('written'); } }, NoseBar: BAR, URL });
  check(`a stored list that reads ${text} opens as no jars, and is not written over`, app.NoseJars.saved(), []);
}

/* ---- the palate reads batches ---- */
{
  const a = jar('a', 'Gelato', { limonene: 1 }), b = jar('b', 'Gelato', { myrcene: 1 }), c = jar('c', 'Kush', { linalool: 1 });
  const { J } = open([a, b, c]);
  const near = v => Object.fromEntries(Object.entries(plain(v)).map(([k, n]) => [k, Number(n.toFixed(9))]).sort());
  check('palate: two liked batches of one strain count as two', near(J.palateVector()), { limonene: 0.333333333, linalool: 0.333333333, myrcene: 0.333333333 });
  check('palate: they are named once, with their count', J.palateLabel(), 'Gelato (2 batches) + Kush');
  J.rateBatch('b', false);
  check('palate: a batch with a thumbs down is out, its strain\'s other batch stays', near(J.palateVector()), { limonene: 0.5, linalool: 0.5 });
  J.rateBatch('b', true);
  check('palate: a thumbs up brings it back', J.palateVector(), M.averageProfiles([a, b, c]));
  ['a', 'b', 'c'].forEach(id => J.rateBatch(id, false));
  check('palate: with every batch down, the sample stands in, as when nothing is saved', J.palateProfiles().map(p => p.id), ['lemon-tart']);
  const picked = open([a, b], ['pine']).J;
  check('palate: starter picks weigh nothing beside a liked batch', picked.palateVector(), M.averageProfiles([a, b]));
  ['a', 'b'].forEach(id => picked.rateBatch(id, false));
  check('palate: with every batch down and picks made, no sample stands in', picked.palateProfiles().length, 0);
  picked.rateBatch('a', true);
  check('palate: one thumbs up and the picks stop counting again', picked.palateVector(), M.averageProfiles([a]));
}

/* ---- grouping, order, labels, differences ---- */
{
  const { J } = open([
    jar('n', 'Gelato', { limonene: 1 }),
    jar('late', 'GELATO', { limonene: 1, myrcene: 1 }, { testedOn: '2026-11-20', batch: 'B-9' }),
    jar('early', 'Gelato  ', { limonene: 3, myrcene: 1 }, { reportOn: '2026-10-02' }),
    jar('x', '\u9752\u8336', { limonene: 1 }), jar('y', '\u7d05\u8336', { limonene: 1 })]);
  const [g, ...rest] = J.strainGroups();
  check('order: by test day or report day, oldest first, then those with neither', g.batches.map(b => b.id), ['early', 'late', 'n']);
  check('names without Latin letters are not one strain', rest.length, 2);
  check('labels: the batch number, else the day, else the place in the list', g.batches.map(J.batchLabel), ['Report dated Oct 2, 2026', 'Batch B-9', 'saved batch 3']);
  check('a jar alone under its name is called by the name', J.jarName(rest[0].batches[0]), '\u9752\u8336');
  check('differences: from the shares the bars draw, largest first', J.batchShift(g.batches[0], g.batches[1]), 'Citrus -25 pts, Earthy +25 pts');
  check('differences: none is said so', J.batchShift(g.batches[0], g.batches[0]), 'the same balance of families');
}

/* ---- one report is saved once ---- */
{
  const { J, store } = open([]);
  const scan = (id, more) => jar(id, 'Gelato', { limonene: 1 }, { lab: 'Lab A', ...more });
  const saved = (id, more) => J.saveBatch(scan(id, more)).saved;
  check('one report: the same lab and lab ID a second time is refused; another ID, or another lab, is a batch',
    [saved('1', { labId: 'L1' }), saved('2', { labId: 'L1' }), saved('3', { labId: 'L2' }), saved('4', { lab: 'Lab B', labId: 'L1' })], [true, false, true, true]);
  check('one report: with no lab ID, the lab, the batch and every value must agree',
    [saved('5', { batch: 'B' }), saved('6', { batch: 'B' }), saved('7', { batch: 'C' }), saved('8', {}), saved('9', {})], [true, false, true, true, true]);
  check('one report: what was saved is what is stored, each liked', JSON.parse(store.text).map(j => [j.id, j.liked]), ['1', '3', '4', '5', '7', '8', '9'].map(id => [id, true]));
}

/* ---- export, import, the account copy ---- */
{
  const full = jar('a', 'Gelato', { limonene: 1 }, { liked: false, lab: 'Lab A', labId: 'L1', batch: 'B1', testedOn: '2026-11-20', reportOn: '2026-11-21', form: 'flower', source: 'https://lab.example/r.pdf' });
  const { J } = open([full, jar('b', 'Old', { myrcene: 1 })]);
  const { form, source, ...copy } = full;
  check('account copy: the thumb and the report\'s names go; the product form and the report address do not; an old jar sends its four fields',
    J.saved().map(J.accountCopy), [copy, jar('b', 'Old', { myrcene: 1 })]);
  check('import: a thumbs down and the report\'s names come back as they were', J.withUniqueIds(plain(J.saved())), [full, jar('b', 'Old', { myrcene: 1 })]);
  const odd = open([jar('o', 'Odd', { limonene: 1 }, { batch: { x: 1 }, lab: 7, testedOn: 'soon', liked: 'no' })]).J;
  check('import: odd values in the new fields are ignored', [odd.batchLabel(odd.saved()[0]), odd.accountCopy(odd.saved()[0]), odd.isLiked(odd.saved()[0])],
    ['saved batch 1', jar('o', 'Odd', { limonene: 1 }), true]);
}

if (failed) { console.log(`batch-history: ${failed} failed`); process.exit(1); }
console.log('batch-history clean');
