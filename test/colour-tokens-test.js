#!/usr/bin/env node
'use strict';
/* The six aroma families' colours have one home, css/tokens.<hash>.css, and
 * every copy that cannot read it equals it.
 *
 *   node test/colour-tokens-test.js      expect: colour-tokens clean
 *
 * A gate after the build (scripts/gates.sh, 'colour tokens'), so it sees the
 * files as they deploy: the fingerprinted names and the rewritten links.
 * Offline; reads files only. PARSER-HANDOFF.md section 13, "One home for the
 * family colours". It checks:
 *   1. exactly one tokens file, css/tokens.<hash>.css (or an edited, unbuilt
 *      css/tokens.css), holding one :root block of the eighteen properties -
 *      --citrus, --citrus-text and so on to --herbal-text, then --citrus-lit
 *      to --herbal-lit (the site's near-black look, 2026-12-30), in family order,
 *      each a #RRGGBB colour - and nothing else but comments
 *   2. no other stylesheet or page defines any of the eighteen, or writes any
 *      of the six fills, inks or lights as a colour: #RRGGBB, or an opaque rgb()
 *      or rgba(). A translucent tint of a fill (rgba(..., .16)) is a
 *      different colour and is not counted. Every .css and .html in the
 *      tree, skipping node_modules, .git, vendor, b2b-out and wip/ (a stale
 *      draft loaded by nothing); the six aroma pages' theme-color is checked
 *      in 4 instead
 *   3. every page outside test/ and partials/ links the tokens file, once, before any other
 *      stylesheet
 *   4. the copies that cannot read it equal it: js/aroma-bar's FAMILIES,
 *      loaded as Node loads it (color is the fill, text the ink, in family
 *      order; the desk's fills too, since 2026-11-18), favicon.svg's six bars, and each aroma
 *      page's <meta name="theme-color">
 *   5. every ink reaches 4.5:1 - WCAG 2.2 AA for text, SC 1.4.3 - on white,
 *      on #F3F3EE (--paper), on its fill at 10% over white (the old family.css's
 *      .note) and at 11% over #F3F3EE (its .hero), using WCAG 2.2's
 *      relative luminance and contrast ratio. A mixed background is scored
 *      both as computed and with its channels rounded to whole numbers, as a
 *      screen paints it, and the lower ratio counts.
 * Prints one line per check, then "colour-tokens clean"; otherwise each
 * failure, and exits 1.
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const FAMILY_KEYS = ['citrus', 'earthy', 'spice', 'pine', 'floral', 'herbal'];
const NAMES = [...FAMILY_KEYS.flatMap(f => [`--${f}`, `--${f}-text`]), ...FAMILY_KEYS.map(f => `--${f}-lit`)];
const SPECTRUM = ['citrus', 'earthy', 'spice', 'floral', 'herbal', 'pine'];   // the order the site draws the lit six in
const SKIP_DIRS = new Set(['node_modules', '.git', 'vendor', 'b2b-out', 'wip', '.netlify']);
const { builtFiles } = require(path.join(ROOT, 'scripts/lib/built.js'));
const { trackedFiles } = require(path.join(ROOT, 'scripts/lib/tracked.js'));
const MIN_RATIO = 4.5;

let failures = 0;
function check(name, ok, detail) {
  if (ok) console.log(`ok    ${name}`);
  else { failures++; console.log(`FAIL  ${name}${detail ? `\n        ${detail}` : ''}`); }
  return ok;
}

const rel = p => path.relative(ROOT, p).split(path.sep).join('/');
const read = p => fs.readFileSync(path.join(ROOT, p), 'utf8');
const stripCss = s => s.replace(/\/\*[\s\S]*?\*\//g, '');
const stripHtml = s => s.replace(/<!--[\s\S]*?-->/g, '');
const up = s => String(s).toUpperCase();

/* The tree's stylesheets and pages, as scripts/lib/tracked.js lists it:
   nothing .gitignore keeps out (research/), no folder in SKIP_DIRS. */
const walk = root => trackedFiles(root).filter(f => /\.(css|html)$/.test(f) && !f.split('/').slice(0, -1).some(d => SKIP_DIRS.has(d)));

/* ---- 1. one tokens file, eighteen properties, nothing else ---------------- */
const tokenFiles = builtFiles(path.join(ROOT, 'css'), 'tokens', 'css').map(f => `css/${f}`);
const tokens = {};
let tokensPath = null;
if (check(`one tokens file: ${tokenFiles.join(', ') || 'none'}`, tokenFiles.length === 1,
          'expected exactly one css/tokens.<hash>.css - run: bash build.sh')) {
  tokensPath = tokenFiles[0];
  const body = stripCss(read(tokensPath)).replace(/\s+/g, '');
  const m = /^:root\{([^{}]*)\}$/.exec(body);
  const decls = m ? m[1].split(';').filter(Boolean).map(d => d.split(':')) : [];
  const names = decls.map(d => d[0]);
  const colours = decls.every(d => d.length === 2 && /^#[0-9a-fA-F]{6}$/.test(d[1]));
  check(`${tokensPath} holds one :root block of the eighteen properties, in family order, each a #RRGGBB colour, and nothing else`,
        m && colours && JSON.stringify(names) === JSON.stringify(NAMES),
        m ? `found ${names.join(' ')}` : 'not a single :root { ... } block');
  if (m && colours) for (const [n, v] of decls) tokens[n] = up(v);
}
const haveTokens = NAMES.every(n => tokens[n]);
const fill = f => tokens[`--${f}`];
const ink = f => tokens[`--${f}-text`];
const lit = f => tokens[`--${f}-lit`];

/* ---- 2. no other stylesheet or page defines them or writes them --------- */
const files = walk(ROOT).filter(f => f !== tokensPath).sort();
const THEME_META = /<meta\s+name="theme-color"\s+content="[^"]*"\s*\/?>/g;
const AROMA_PAGE = /^aromas\/(citrus|earthy|spice|pine|floral|herbal)\/index\.html$/;

function coloursIn(text) {   // [{ at, rgb: [r, g, b], opaque }]
  const out = [];
  for (const m of text.matchAll(/#([0-9a-fA-F]{6})(?![0-9a-fA-F])/g))
    out.push({ at: m[0], rgb: [0, 2, 4].map(i => parseInt(m[1].slice(i, i + 2), 16)), opaque: true });
  for (const m of text.matchAll(/rgba?\(\s*(\d+)\s*[,\s]\s*(\d+)\s*[,\s]\s*(\d+)\s*(?:[,/]\s*([\d.]+%?)\s*)?\)/gi)) {
    const a = m[4] === undefined ? 1 : /%$/.test(m[4]) ? parseFloat(m[4]) / 100 : parseFloat(m[4]);
    out.push({ at: m[0], rgb: [m[1], m[2], m[3]].map(Number), opaque: a >= 1 });
  }
  return out;
}
const hexOf = rgb => '#' + rgb.map(c => c.toString(16).padStart(2, '0')).join('').toUpperCase();

if (haveTokens) {
  const known = new Map(FAMILY_KEYS.flatMap(f => [[fill(f), `${f}'s fill`], [ink(f), `${f}'s ink`], [lit(f), `${f}'s light`]]));
  const defines = [], writes = [];
  for (const f of files) {
    let text = f.endsWith('.css') ? stripCss(read(f)) : stripHtml(read(f));
    if (AROMA_PAGE.test(f)) text = text.replace(THEME_META, '');
    const lines = text.split('\n');
    lines.forEach((line, i) => {
      for (const m of line.matchAll(/(--(?:citrus|earthy|spice|pine|floral|herbal)(?:-text|-lit)?)\s*:/g))
        defines.push(`${f}:${i + 1} defines ${m[1]}`);
      for (const c of coloursIn(line))
        if (c.opaque && known.has(hexOf(c.rgb))) writes.push(`${f}:${i + 1} writes ${known.get(hexOf(c.rgb))} as ${c.at}`);
    });
  }
  check(`no other stylesheet or page defines any of the eighteen (${files.length} files)`, !defines.length, defines.join('\n        '));
  check('...or writes any of the six fills, inks or lights as a colour', !writes.length, writes.join('\n        '));
}

/* ---- 3. every page links the tokens file first --------------------------- */
/* partials/ holds the header and footer stamped into the pages (since
   2026-11-14), fragments with no <head>: not pages. */
const pages = files.filter(f => f.endsWith('.html') && !f.startsWith('test/') && !f.startsWith('partials/'));
if (tokensPath) {
  const want = `/${tokensPath}`;
  const bad = [];
  for (const p of pages) {
    const sheets = [...stripHtml(read(p)).matchAll(/<link\b[^>]*>/gi)].map(m => m[0])
      .filter(tag => /\brel\s*=\s*["']?stylesheet\b/i.test(tag))
      .map(tag => (/\bhref\s*=\s*["']([^"']*)["']/i.exec(tag) || [])[1] || '(no href)');
    const tokenLinks = sheets.filter(h => /\/css\/tokens(\.[0-9a-f]+)?\.css$/.test(h));
    if (!tokenLinks.length) bad.push(`${p} does not link ${want}`);
    else if (tokenLinks.length > 1) bad.push(`${p} links the tokens ${tokenLinks.length} times`);
    else if (tokenLinks[0] !== want) bad.push(`${p} links ${tokenLinks[0]}, not ${want}`);
    else if (sheets[0] !== want) bad.push(`${p} links ${sheets[0]} before ${want}`);
  }
  check(`every page outside test/ and partials/ (${pages.length}) links ${want} once, before any other stylesheet`,
        pages.length > 0 && !bad.length, bad.join('\n        ') || 'no pages found');
}

/* ---- 4. the copies that cannot read it ---------------------------------- */
if (haveTokens) {
  const same = (a, b) => JSON.stringify(a.map(up)) === JSON.stringify(b.map(up));

  const bars = builtFiles(path.join(ROOT, 'js'), 'aroma-bar', 'js');
  if (check(`one js/aroma-bar: ${bars.join(', ') || 'none'}`, bars.length === 1)) {
    let bar = null, err = '';
    try { bar = require(path.join(ROOT, 'js', bars[0])); } catch (e) { err = e.message; }
    const F = bar && bar.FAMILIES;
    check(`js/${bars[0]}'s FAMILIES, loaded as Node loads it, are the six in family order, each color the fill and each text the ink`,
          !!F && same(bar.FAMILY_ORDER, FAMILY_KEYS) && same(Object.keys(F), FAMILY_KEYS)
            && FAMILY_KEYS.every(f => up(F[f].color) === fill(f) && up(F[f].text) === ink(f)),
          F ? FAMILY_KEYS.filter(f => !F[f] || up(F[f].color) !== fill(f) || up(F[f].text) !== ink(f))
                .map(f => F[f] ? `${f}: color ${F[f].color} text ${F[f].text}, tokens ${fill(f)} ${ink(f)}` : `${f}: missing`).join('; ')
              || `order ${bar.FAMILY_ORDER}` : `could not load it: ${err}`);
  }

  if (bars.length === 1) {
    const bar = require(path.join(ROOT, 'js', bars[0]));
    check(`js/${bars[0]}'s LIT is the six lights, and its SPECTRUM the order the site draws them in`,
      FAMILY_KEYS.every(f => up(bar.LIT[f]) === lit(f)) && same(bar.SPECTRUM, SPECTRUM), JSON.stringify([bar.LIT, bar.SPECTRUM]));
  }

  const heroes = builtFiles(path.join(ROOT, 'js'), 'hero', 'js');
  /* js/hero's FILLS went on 2026-11-18: the desk moved into js/aroma-bar and takes FAMILIES' colours. */
  check(`js/hero holds no copy of the fills: ${heroes.join(', ') || 'none'}`,
    heroes.length === 1 && !/#[0-9A-Fa-f]{6}/.test(read(`js/${heroes[0]}`)));

  const g = /<g\b[^>]*>([\s\S]*?)<\/g>/.exec(read('favicon.svg'));
  const icon = g ? [...g[1].matchAll(/\bfill="([^"]*)"/g)].map(m => m[1]) : [];
  check("favicon.svg's six bars are the six lights, in the site's order", same(icon, SPECTRUM.map(lit)), `found ${JSON.stringify(icon)}`);

  const metas = FAMILY_KEYS.map(f => {
    const found = [...read(`aromas/${f}/index.html`).matchAll(/<meta\s+name="theme-color"\s+content="([^"]*)"/g)].map(m => m[1]);
    return found.length === 1 && up(found[0]) === fill(f) ? null : `aromas/${f}/index.html: ${JSON.stringify(found)}, fill ${fill(f)}`;
  }).filter(Boolean);
  check("each aroma page's theme-color is its family's fill", !metas.length, metas.join('; '));
}

/* ---- 5. every ink reaches 4.5:1 ----------------------------------------- */
if (haveTokens) {
  // WCAG 2.2, "relative luminance" and "contrast ratio" (glossary).
  const channel = c => { const s = c / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
  const luminance = ([r, g, b]) => 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
  const ratio = (a, b) => { const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };
  const rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
  const mix = (top, share, under) => top.map((c, i) => c * share + under[i] * (1 - share));   // color-mix(in srgb, ...)
  const WHITE = [255, 255, 255], PAPER = rgb('#F3F3EE');
  let lowest = Infinity, where = '';
  const below = [];
  for (const f of FAMILY_KEYS) {
    const backgrounds = [
      ['white', WHITE], ['#F3F3EE', PAPER],
      ['its fill at 10% over white', mix(rgb(fill(f)), 0.10, WHITE)],
      ['its fill at 11% over #F3F3EE', mix(rgb(fill(f)), 0.11, PAPER)],
    ];
    for (const [name, bg] of backgrounds) {
      const r = Math.min(ratio(rgb(ink(f)), bg), ratio(rgb(ink(f)), bg.map(Math.round)));
      if (r < lowest) { lowest = r; where = `${f} ${ink(f)} on ${name}`; }
      if (r < MIN_RATIO) below.push(`${f} ${ink(f)} on ${name}: ${r.toFixed(2)}:1`);
    }
  }
  check(`every ink reaches ${MIN_RATIO}:1 on the four backgrounds (lowest ${lowest.toFixed(2)}:1, ${where})`,
        !below.length, below.join('; '));
}

/* ---- 6. the focus ring reaches 3:1 --------------------------------------- */
/* Since 2026-11-14 (PARSER-HANDOFF s13, "Focus you can see"). The site's ring
   was rgba(47,97,68,.38), 1.81:1 over the page; WCAG 2.2 SC 1.4.11 asks 3:1
   of a focus indicator. No stylesheet of the site draws an outline in a
   translucent colour now (the dispensary widget's own sheet is a pinned
   release and is not read here), and css/world's ring, which every page
   draws, reaches 3:1 on the field and on a raised panel (the footer stands on
   the field). Until 2026-11-18 this read css/shell's ring, which css/world
   had drawn over since the redesign; css/app keeps css/shell's green rings
   on the matcher's card inputs and saved-jar buttons as they were, 2.43:1 on
   a raised panel, for design work (docs/handoff/open.md). Same formulas as
   check 5. */
{
  const channel = c => { const s = c / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
  const luminance = ([r, g, b]) => 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
  const ratio = (a, b) => { const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };
  const rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
  const sheets = [...fs.readdirSync(path.join(ROOT, 'css')).filter(f => f.endsWith('.css') && !f.startsWith('b2b-widget')).map(f => `css/${f}`),
    ...builtFiles(ROOT, 'family', 'css')];
  const faint = sheets.filter(f => /outline(-color)?\s*:[^;}]*rgba\(/.test(stripCss(read(f))));
  check('no stylesheet of the site draws an outline in a translucent colour', !faint.length, faint.join(', '));
  const world = sheets.find(f => /^css\/world(\.[0-9a-f]{8})?\.css$/.test(f));
  const css = world ? stripCss(read(world)) : '';
  const root = (/:root\s*\{([^}]*)\}/.exec(css) || [])[1] || '';
  const token = name => (new RegExp(`--${name}:(#[0-9A-Fa-f]{6})`).exec(root) || [])[1];
  const ringName = (/:focus-visible\s*\{\s*outline:3px solid var\(--([a-z-]+)\)/.exec(css) || [])[1];
  const ring = ringName && token(ringName), field = token('field'), raised = token('raised');
  const pairs = ring && field && raised
    ? [[ring, field], [ring, raised]].map(([a, b]) => [a, b, ratio(rgb(a), rgb(b))]) : [];
  check(`the focus ring reaches 3:1 on the field and on a raised panel (${pairs.map(p => `${p[0]} on ${p[1]} ${p[2].toFixed(2)}:1`).join(', ')})`,
    pairs.length === 2 && pairs.every(p => p[2] >= 3), `ring --${ringName} ${ring}, field ${field}, raised ${raised}`);
}

if (failures) process.exit(1);
console.log('colour-tokens clean');
