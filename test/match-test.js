'use strict';
/* NOSE - the matching algorithm has one home, and it still gives the scores it
 * gave before it moved there.
 *
 *   node test/match-test.js      -> "match clean", or FAIL lines and exit 1
 *
 * js/match-math.<hash>.js holds TERPENES, sanitizeTerps, normalize,
 * averageProfiles, cosine, matchBand and shownScore. The app loads it before
 * js/nose.<hash>.js and reads them from window.NoseMatch; the Codespace
 * scripts load the same file through scripts/lib/match.js. This checks:
 *
 *   - there is one such file, it loads in Node and as a browser script alike,
 *     and scripts/lib/match.js hands out that one
 *   - the app bundle defines none of the maths itself and takes all of it
 *     from window.NoseMatch; every page that loads the bundle loads the maths
 *     first; nothing else in the repo holds a copy
 *   - every value in test/fixtures/match-golden.json - written from the
 *     pre-move bundle (js/nose.81d6bb53.js at b596508) by
 *     test/match-golden-make.js - comes back identical to the last bit:
 *     1830 pair scores, 65 palates, normalised vectors, bands, coerce()
 *   - every score is shown and sent as shownScore() gives it (floored, since
 *     2026-09-24): the hero, the result, its summary, the feedback vote and
 *     scripts/drift.js; no golden score is shown outside its band; and the
 *     worked examples on learn/intensity-versus-character/ are the numbers
 *     the app shows for the jars that page describes
 *   - a profile carrying harvestOn, reportOn and totalTerpenes normalises
 *     exactly as it does without them: age never reaches the shape
 *
 * No database, no network.
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const matchLib = require(path.join(ROOT, 'scripts/lib/match.js'));
const { builtFiles } = require(path.join(ROOT, 'scripts/lib/built.js'));
const { trackedFiles } = require(path.join(ROOT, 'scripts/lib/tracked.js'));
const golden = require(path.join(ROOT, 'test/fixtures/match-golden.json'));

let failures = 0;
const check = (label, actual, expected) => {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (!ok) failures++;
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${label}${ok ? '' : `\n        got  ${JSON.stringify(actual)}\n        want ${JSON.stringify(expected)}`}`);
};
/* Numbers compared to the last bit: Object.is, so -0 and NaN count too. */
const sameNumbers = (a, b) => a.length === b.length && a.every((x, i) => Object.is(x, b[i]));
const decode = v => (v && typeof v === 'object' && !Array.isArray(v) && typeof v.$ === 'string' ? Number(v.$) : v);

/* --- one file, loadable both ways ---------------------------------------- */
const jsDir = path.join(ROOT, 'js');
const files = builtFiles(jsDir, 'match-math', 'js');
check('exactly one js/match-math.<hash>.js', files.length, 1);
const file = path.join(jsDir, files[0]);
const M = matchLib.load();
check('scripts/lib/match.js loads that file', matchLib.matchFile(), file);
check('it exports the maths, frozen',
  [Object.keys(M).sort(), Object.isFrozen(M)],
  [['TERPENES', 'TERP_ALIAS', 'averageProfiles', 'coerce', 'cosine', 'matchBand', 'normalize', 'sanitizeTerps', 'shownScore', 'total'], true]);
{
  /* As the browser runs it: a classic script, no module, `self` the window. */
  const win = {};
  win.self = win;
  vm.runInNewContext(fs.readFileSync(file, 'utf8'), win, { filename: files[0] });
  const B = win.NoseMatch;
  check('as a browser script it sets window.NoseMatch, with the same functions',
    B ? Object.keys(B).map(k => typeof B[k] === 'function' ? B[k].toString() === M[k].toString() : JSON.stringify(B[k]) === JSON.stringify(M[k])) : null,
    Object.keys(M).map(() => true));
  check('...and gives the same score', B && B.cosine(B.normalize(golden.profiles[0].terps), B.normalize(golden.profiles[1].terps)), golden.pairs[0]);
}

/* --- the app takes all of it from there, and nothing else holds a copy ---- */
const bundles = builtFiles(jsDir, 'nose', 'js');
check('exactly one js/nose.<hash>.js', bundles.length, 1);
const app = fs.readFileSync(path.join(jsDir, bundles[0]), 'utf8');
const MATHS = /\bfunction\s+(normalize|cosine|matchBand|shownScore|sanitizeTerps|averageProfiles|coerce|total)\s*\(|\bconst\s+(TERPENES|TERP_ALIAS)\s*=/g;
check('the app bundle defines none of the maths', app.match(MATHS), null);
check('...and takes it from window.NoseMatch',
  /const \{ TERPENES, normalize, averageProfiles, cosine, matchBand, shownScore \} = window\.NoseMatch;/.test(app), true);
check('...before anything that uses it',
  app.indexOf('= window.NoseMatch;') < Math.min(...['normalize(', 'cosine(', 'matchBand(', 'shownScore(', 'averageProfiles(', 'TERPENES[']
    .map(t => app.indexOf(t)).filter(i => i >= 0)), true);

/* The tree as git has it (scripts/lib/tracked.js): never dist/, the build's
   copy for Netlify, nor anything else .gitignore keeps out. */
const tree = trackedFiles(ROOT);
const under = (f, dirs) => f.split('/').slice(0, -1).some(d => dirs.includes(d));
const html = tree.filter(f => f.endsWith('.html') && !under(f, ['vendor', 'test'])).map(f => path.join(ROOT, f));
const loaders = html.filter(p => /\/js\/nose(\.[0-9a-f]{8})?\.js/.test(fs.readFileSync(p, 'utf8')));
check('the pages that load the app bundle', loaders.map(p => path.relative(ROOT, p).split(path.sep).join('/')).sort(), ['app.html', 'index.html']);
check('...each load js/match-math first, from the same build',
  loaders.map(p => {
    const s = fs.readFileSync(p, 'utf8');
    const m = s.indexOf(`/js/${files[0]}"`);
    return m >= 0 && m < s.indexOf(`/js/${bundles[0]}"`);
  }), loaders.map(() => true));

/* Nothing else that runs may carry the maths. wip/ kept an unfinished,
   unloaded copy of an older bundle until 2026-11-14; none may come back. */
const COPY = /\bfunction\s+(cosine|normalize|matchBand|averageProfiles)\s*\(\s*(a\s*,\s*b|values|score|list)\s*\)/;
const copies = tree.filter(f => /\.(c|m)?js$/.test(f) && !under(f, ['vendor']) && path.join(ROOT, f) !== file && COPY.test(fs.readFileSync(path.join(ROOT, f), 'utf8')));
check('no other file in the repo holds a copy of the maths (the stale draft in wip/ was deleted on 2026-11-14)',
  copies, []);
check('...and nothing loads that draft',
  html.concat(fs.readdirSync(jsDir).map(f => path.join(jsDir, f))).filter(p => /nose-farnesene-wip/.test(fs.readFileSync(p, 'utf8'))).length, 0);

/* --- the scores it gave before it moved ---------------------------------- */
const all = [...golden.profiles, ...golden.edges];
const normalized = all.map(p => M.normalize(p.terps));
check(`normalize() of ${all.length} profiles, key order included`, JSON.stringify(normalized), JSON.stringify(golden.normalized));
check('total() of each', sameNumbers(all.map(p => M.total(p.terps)), golden.totals), true);
check('sanitizeTerps() of the lab spellings, strings, cannabinoids and isomers',
  JSON.stringify(golden.edges.map(e => M.sanitizeTerps(e.terps))), JSON.stringify(golden.sanitized));
const pairs = [];
for (let i = 0; i < golden.profiles.length; i++) {
  for (let j = i + 1; j < golden.profiles.length; j++) pairs.push(M.cosine(normalized[i], normalized[j]));
}
check(`cosine() of all ${golden.pairs.length} pairs, to the last bit`, sameNumbers(pairs, golden.pairs), true);
check('...and of each profile with itself', sameNumbers(golden.profiles.map((p, i) => M.cosine(normalized[i], M.normalize(p.terps))), golden.self), true);
const lemon = golden.profiles.find(p => p.name === 'demo:lemon-tart').terps;
check('...and of each edge case against the demo lemon-tart',
  sameNumbers(golden.edges.map((e, k) => M.cosine(normalized[golden.profiles.length + k], M.normalize(lemon))), golden.edgeScores), true);
const palates = golden.palates.map(s => {
  const vector = M.averageProfiles(s.members.map(m => all[m]));
  return { vector, score: M.cosine(vector, M.normalize(all[s.candidate].terps)) };
});
check(`averageProfiles() palates, ${golden.palates.length} of them`,
  JSON.stringify(palates.map(p => p.vector)), JSON.stringify(golden.palates.map(p => p.vector)));
check('...scored against their candidates', sameNumbers(palates.map(p => p.score), golden.palates.map(p => p.score)), true);
check(`matchBand() at every band edge and golden score (${golden.bands.length})`,
  golden.bands.map(b => M.matchBand(b.score)), golden.bands.map(b => b.band));
check(`coerce() on ${golden.coerce.length} raw values`,
  golden.coerce.map(c => M.coerce(decode(c.in))).map(v => (Number.isFinite(v) ? v : String(v))),
  golden.coerce.map(c => decode(c.out)).map(v => (Number.isFinite(v) ? v : String(v))));

/* --- the number shown: shownScore(), floored since 2026-09-24 ------------- */
/* The band a whole number sits in by the published method - 90 and up, 75,
   55 - named as matchBand() names its bands. */
const bandOfShown = n => (n >= 90 ? 'Strong' : n >= 75 ? 'Good' : n >= 55 ? 'Moderate' : 'Low');
check('shownScore() floors: 0.7452 shows 74, 0.8963 shows 89, each edge shows itself, a score a hair under 1 shows 100',
  [0, 0.5499, 0.55, 0.7452381945084086, 0.75, 0.8963249695099686, 0.9, 1, 0.9999999999999998, 0.9999999999999999, 1.0000000000000002]
    .map(M.shownScore), [0, 54, 55, 74, 75, 89, 90, 100, 100, 100, 100]);
const realScores = [...golden.pairs, ...golden.self, ...golden.edgeScores, ...golden.palates.map(p => p.score)];
check(`every real golden score (${realScores.length}: pairs, self-scores, edge cases, palates) is shown inside its own band`,
  realScores.filter(s => bandOfShown(M.shownScore(s)) !== M.matchBand(s)[1]), []);
check('the 1e-9: every profile scored against itself shows 100, where a plain floor shows 99 for 14 of the 61 - 12 of them fixtures',
  [golden.self.every(s => M.shownScore(s) === 100), golden.self.filter(s => Math.floor(s * 100) === 99).length,
   golden.self.filter((s, i) => golden.profiles[i].name.startsWith('fixture:') && Math.floor(s * 100) === 99).length],
  [true, 14, 12]);
check('...and its cost, pinned: one step below 0.90, 0.75 and 0.55 - band-edge probes, not scores - shows the edge beside the band below',
  golden.bands.filter(b => bandOfShown(M.shownScore(b.score)) !== b.band[1]).map(b => [b.score, M.shownScore(b.score), b.band[1]]),
  [[0.8999999999999999, 90, 'Good'], [0.7499999999999999, 75, 'Moderate'], [0.5499999999999999, 55, 'Low']]);

check('the app shows and sends every score through shownScore(): the hero, the result, its summary, the feedback vote',
  [/getElementById\('heroScore'\)\.textContent=shownScore\(score\);/.test(app),
   /* score is the palate's; starter picks, which are no palate, show theirs (since 2026-12-22) */
   /const shown=seeded\?starterScore\(b\):score;/.test(app) && /getElementById\('resultScore'\)\.textContent=shownScore\(shown\);/.test(app),
   /`\$\{shownScore\(score\)\}% aroma similarity/.test(app),
   /\bscore:shownScore\(score\),/.test(app)], [true, true, true, true]);
/* The methodology page defines the four labels (since 2026-11-14, PARSER-HANDOFF
   s13, "The method page says what the code does"). Each label and the shown
   score it starts at are read from matchBand() itself, so the page cannot
   drift from the code. */
{
  const page = fs.readFileSync(path.join(ROOT, 'methodology/index.html'), 'utf8');
  const starts = [];
  for (let n = 0; n <= 100; n++) {
    const label = M.matchBand(n / 100)[0];
    if (!starts.some(s => s[0] === label)) starts.push([label, n]);
  }
  const rows = starts.map(([label, n], i) => {
    const range = i === 0 ? `below ${starts[1][1]}` : i === starts.length - 1 ? `${n} and up` : `${n} to ${starts[i + 1][1] - 1}`;
    return [label, range, page.includes(`<tr><th scope="row">${label}</th><td>${range}</td></tr>`)];
  });
  check('the methodology page prints each of matchBand()\'s four labels beside the scores it covers',
    rows, [['Different profile', 'below 55', true], ['Partial overlap', '55 to 74', true], ['Related profile', '75 to 89', true], ['Close match', '90 and up', true]]);
  check('...and says the number shown is rounded down; the result\'s summary line carries no band word',
    [page.includes('rounded down, so a 74.9 shows 74'), /confidence band/.test(app)], [true, false]);
}
check('...and scripts/drift.js prints it the same way',
  /M\.shownScore\(p\.score\)/.test(fs.readFileSync(path.join(ROOT, 'scripts/drift.js'), 'utf8')), true);
const ROUNDED = /Math\.round\(\s*[\w.]*score\s*\*\s*100\s*\)|Math\.round\(\s*100\s*\*\s*[\w.]*score\s*\)/i;
const rounded = [];
const scanForRounding = dir => {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) scanForRounding(p);
    else if (/\.(c|m)?js$/.test(e.name) && ROUNDED.test(fs.readFileSync(p, 'utf8'))) rounded.push(path.relative(ROOT, p).split(path.sep).join('/'));
  }
};
scanForRounding(jsDir);
scanForRounding(path.join(ROOT, 'scripts'));
check('no file in js/ or scripts/ rounds a score for display', rounded, []);

/* learn/intensity-versus-character/ says its scores "are exactly what NOSE's
   matcher returns" for jars it describes in words. Those jars: */
const article = fs.readFileSync(path.join(ROOT, 'learn/intensity-versus-character/index.html'), 'utf8');
const jarA = { myrcene: 0.48, limonene: 0.36, caryophyllene: 0.24, linalool: 0.12 };
const jarB = Object.fromEntries(Object.entries(jarA).map(([k, v]) => [k, v * 3]));
const jarC = { pinene_a: 0.48, terpinolene: 0.36, limonene: 0.24, myrcene: 0.12 };
const quiet = { limonene: 0.40, myrcene: 0.20, caryophyllene: 0.20 };
const loud = { myrcene: 1.60, pinene_a: 0.96, caryophyllene: 0.64 };
check('the article describes those jars',
  ['Jar A: myrcene 0.48, limonene 0.36, β-caryophyllene 0.24, linalool 0.12 (% of sample). Jar B: every value three times higher. Jar C: α-pinene 0.48, terpinolene 0.36, limonene 0.24, myrcene 0.12.',
   'Quiet jar: limonene 0.40, myrcene 0.20, β-caryophyllene 0.20. Loud jar: myrcene 1.60, α-pinene 0.96, β-caryophyllene 0.64.']
    .map(s => article.includes(s)), [true, true]);
/* Its desks (since 2026-11-18) are lit to data-shares: each jar's family shares, whole percents in the desk's order. */
const DESK = ['citrus', 'earthy', 'spice', 'pine', 'floral', 'herbal'];
const deskShares = jar => {
  const fam = Object.fromEntries(DESK.map(f => [f, 0])), sum = Object.values(jar).reduce((a, b) => a + b, 0);
  for (const [k, v] of Object.entries(jar)) fam[M.TERPENES[k].family] += v;
  return DESK.map(f => Math.round(fam[f] / sum * 100)).join(',');
};
check("...and its three desks are lit to those jars' family shares",
  [...article.matchAll(/data-shares="([^"]*)"/g)].map(m => m[1]), [jarA, jarB, jarC].map(deskShares));
const bySharesPalate = M.averageProfiles([{ terps: quiet }, { terps: loud }]);          // what NOSE does
const byRawPalate = {};                                                                  // the page's counterfactual
for (const jar of [quiet, loud]) for (const [k, v] of Object.entries(jar)) byRawPalate[k] = (byRawPalate[k] || 0) + v / 2;
const worked = [
  M.cosine(M.normalize(jarA), M.normalize(jarB)), M.cosine(M.normalize(jarA), M.normalize(jarC)),
  M.cosine(bySharesPalate, M.normalize(quiet)), M.cosine(bySharesPalate, M.normalize(loud)),
  M.cosine(M.normalize(byRawPalate), M.normalize(quiet)), M.cosine(M.normalize(byRawPalate), M.normalize(loud))
].map(M.shownScore);
const cells = re => { const m = re.exec(article); return m ? m.slice(1).map(Number) : [null]; };
check('...and its two tables print the numbers the app shows for them',
  [cells(/Jar A and Jar B<\/th><td><span class="num">(\d+)</), cells(/Jar A and Jar C<\/th><td><span class="num">(\d+)</),
   cells(/Shares \(what NOSE does\)<\/th><td class="num">(\d+)<\/td><td class="num">(\d+)</),
   cells(/Raw values<\/th><td class="num">(\d+)<\/td><td class="num">(\d+)</)].flat(), worked);
check('...and so do its sentences',
  [`NOSE scores them ${worked[0]}.`, `and it scores ${worked[1]}.`,
   `the resulting palate scores ${worked[2]} against the quiet jar and ${worked[3]} against the loud one.`,
   `That palate would score ${worked[5]} against the loud jar and only ${worked[4]} against the quiet one`]
    .map(s => article.includes(s)), [true, true, true, true]);

/* Since 2026-11-18 the rest of the two guides' numbers, computed once on 2026-10-14 (open.md). */
const pct = v => `${Math.round(v * 100)}%`;
const shareA = M.normalize(jarA);
const cutoffRows = [['Myrcene', 'myrcene'], ['Limonene', 'limonene'], ['β-Caryophyllene', 'caryophyllene'], ['Linalool', 'linalool']]
  .map(([name, k]) => `<tr><th scope="row">${name}</th><td class="num">${jarA[k].toFixed(2)}%</td>`
    + (jarB[k] > 0.5 ? `<td><span class="num">${jarB[k].toFixed(2)}%</span> over</td>` : `<td class="num">${jarB[k].toFixed(2)}%</td>`)
    + `<td class="num">${pct(shareA[k])}</td></tr>`);
const over = jar => Object.values(jar).filter(v => v > 0.5).length;
const WORDS = ['none', 'one', 'two', 'three', 'four'];
check('...its 0.5% cutoff table: each value, which are over, the shares, and how many are over, as the matcher and arithmetic give them',
  [...cutoffRows, `<tr><th scope="row">Over 0.5%</th><td>${WORDS[over(jarA)]}</td><td>${WORDS[over(jarB)]}</td><td>—</td></tr>`]
    .filter(row => !article.includes(row)), []);
check('...and its sentences on the cutoff',
  [`Jar A has no terpene above 0.5%. Jar B, the same jar three times louder, has ${WORDS[over(jarB)]}.`, `NOSE scores the pair ${worked[0]}.`]
    .map(s => over(jarA) === 0 && article.includes(s)), [true, true]);

const smell = fs.readFileSync(path.join(ROOT, 'learn/what-a-lab-report-cant-smell/index.html'), 'utf8');
const jarD = { myrcene: 0.50, limonene: 0.30, caryophyllene: 0.25, linalool: 0.10, humulene: 0.08 };
const jarE = { myrcene: 0.48, limonene: 0.32, caryophyllene: 0.24, linalool: 0.11, humulene: 0.08 };
const jarF = { caryophyllene: 0.40, limonene: 0.30, myrcene: 0.15, humulene: 0.12, linalool: 0.05 };
const jarG = { myrcene: 0.50, pinene_a: 0.25, terpinolene: 0.15, limonene: 0.12, caryophyllene: 0.10 };
const smellPairs = [[jarD, jarE], [jarF, jarG]].map(([a, b]) => M.cosine(M.normalize(a), M.normalize(b)));
check('learn/what-a-lab-report-cant-smell/ describes jars D to G',
  smell.includes('Jar D: myrcene 0.50, limonene 0.30, β-caryophyllene 0.25, linalool 0.10, α-humulene 0.08. Jar E: myrcene 0.48, limonene 0.32, β-caryophyllene 0.24, linalool 0.11, α-humulene 0.08. Jar F: β-caryophyllene 0.40, limonene 0.30, myrcene 0.15, α-humulene 0.12, linalool 0.05. Jar G: myrcene 0.50, α-pinene 0.25, terpinolene 0.15, limonene 0.12, β-caryophyllene 0.10.'), true);
check('...and its table and sentences print the scores and labels the app shows for them',
  [`<tr><th scope="row">D and E</th><td>Nearly the same terpene mix</td><td><span class="num">${M.shownScore(smellPairs[0])}</span> · ${M.matchBand(smellPairs[0])[0]}</td></tr>`,
   `<tr><th scope="row">F and G</th><td>Different terpene mixes</td><td><span class="num">${M.shownScore(smellPairs[1])}</span> · ${M.matchBand(smellPairs[1])[0]}</td></tr>`,
   `the score would still be ${M.shownScore(smellPairs[0])}.`, `more alike than ${M.shownScore(smellPairs[1])} suggests.`]
    .filter(s => !smell.includes(s)), []);

/* The anchors, in words. */
const heroScore = M.cosine(M.normalize(lemon), M.normalize(golden.profiles.find(p => p.name === 'demo:cold-creek').terps));
check('the home page hero, lemon-tart against cold-creek: 0.7452..., shown as 74, banded "Partial overlap"',
  [heroScore === golden.anchors.heroDefault.score, M.shownScore(heroScore), M.matchBand(heroScore)], [true, 74, ['Partial overlap', 'Moderate']]);
check('three times the intensity is the same shape: 100', M.shownScore(golden.anchors.tripled), 100);
check('THCA, THC and CBD never enter the vector: still 100', M.shownScore(golden.anchors.withCannabinoids), 100);

/* Age never reaches the shape (PARSER-HANDOFF s4, since 2026-10-14): the card
   shows a report's harvest or report day, and a profile that carried those
   days and its total as keys would normalise exactly as it does without them -
   sanitizeTerps() drops every key that is not a terpene. */
const withDates = golden.profiles.map(p => M.normalize({ harvestOn: '2026-08-10', reportOn: '2026-08-17', totalTerpenes: 4.124, ...p.terps }));
check(`normalize() ignores harvestOn, reportOn and totalTerpenes: all ${golden.profiles.length} profiles as without them, key order included`,
  JSON.stringify(withDates), JSON.stringify(normalized.slice(0, golden.profiles.length)));

if (failures) {
  console.error(`\nmatch-test: ${failures} failure${failures === 1 ? '' : 's'}`);
  process.exit(1);
}
console.log('\nmatch clean');
