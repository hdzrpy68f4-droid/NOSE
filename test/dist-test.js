#!/usr/bin/env node
'use strict';
/* NOSE - dist/, the folder Netlify publishes, after the build.
 *
 *   node test/dist-test.js      (a gate, after bash build.sh)
 *
 * netlify.toml publishes dist/ since 2026-12-02 (until then, the repository
 * root). scripts/make-dist.js writes it. This checks that:
 *   - netlify.toml publishes dist/, and .gitignore keeps it out of git
 *   - dist/ holds exactly the tree's files scripts/lib/served.js names, each
 *     byte for byte as in the tree - no more, no fewer
 *   - _headers (the CSP among them) and _redirects are there, as committed
 *   - no source reaches it: build.sh, CLAUDE.md, LICENSE, package.json,
 *     netlify/, scripts/, test/, docs/
 *   - every page's local src and href, and every stylesheet's url(), names a
 *     file in dist/ - directly, as a folder's index.html, or through a
 *     _redirects rule whose target is one. A file the served list leaves out
 *     shows up here as a page that links to nothing.
 */
const fs = require('fs');
const path = require('path');
const { trackedFiles } = require('../scripts/lib/tracked.js');
const { isServed } = require('../scripts/lib/served.js');

const ROOT = path.resolve(__dirname, '..');
const DIST = path.join(ROOT, 'dist');

let failures = 0;
function check(label, actual, expected) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (!ok) failures++;
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${label}${ok ? '' : `\n        got  ${JSON.stringify(actual).slice(0, 600)}\n        want ${JSON.stringify(expected).slice(0, 600)}`}`);
}

check('netlify.toml publishes dist', /^\s*publish\s*=\s*"dist"\s*$/m.test(fs.readFileSync(path.join(ROOT, 'netlify.toml'), 'utf8')), true);
check('.gitignore keeps dist/ out of git', /^dist\/$/m.test(fs.readFileSync(path.join(ROOT, '.gitignore'), 'utf8')), true);
if (!fs.existsSync(DIST)) {
  console.log('FAIL  dist/ exists - run: bash build.sh');
  console.log('\ndist: 1 failure');
  process.exit(1);
}

const walk = (dir, out = []) => {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walk(full, out); else out.push(path.relative(DIST, full).split(path.sep).join('/'));
  }
  return out;
};
const inDist = walk(DIST).sort();
const want = trackedFiles(ROOT).filter(isServed);
check(`dist/ holds exactly the tree's served files (${want.length})`,
  { missing: want.filter(f => !inDist.includes(f)), extra: inDist.filter(f => !want.includes(f)) }, { missing: [], extra: [] });
const differ = want.filter(f => inDist.includes(f) && !fs.readFileSync(path.join(ROOT, f)).equals(fs.readFileSync(path.join(DIST, f))));
check('...each byte for byte as in the tree', differ, []);
check('_headers and _redirects are there, the CSP among the headers',
  [inDist.includes('_headers'), inDist.includes('_redirects'),
   inDist.includes('_headers') && /Content-Security-Policy: default-src 'self'; script-src 'self';/.test(fs.readFileSync(path.join(DIST, '_headers'), 'utf8'))],
  [true, true, true]);
const source = ['build.sh', 'CLAUDE.md', 'LICENSE', 'PARSER-HANDOFF.md', 'README.md', 'package.json', 'netlify.toml', 'netlify', 'scripts', 'test', 'docs', 'supabase', 'partials'];
check('no source reaches it: build.sh, CLAUDE.md, LICENSE, package.json, netlify/, scripts/, test/, docs/ and the rest',
  source.filter(n => fs.existsSync(path.join(DIST, n))), []);

/* --- every local link resolves inside dist/ ------------------------------ */
const redirects = new Map();   // "/from" -> "/to", for 200 rewrites and 301/302 moves
for (const line of fs.readFileSync(path.join(DIST, '_redirects'), 'utf8').split('\n')) {
  const [from, to, code] = line.trim().split(/\s+/);
  if (from && !from.startsWith('#') && /^(200|301|302)$/.test(code || '')) redirects.set(from, to);
}
const isFile = rel => { const p = path.join(DIST, rel); return fs.existsSync(p) && fs.statSync(p).isFile(); };
function resolves(url, hops = 0) {
  if (hops > 3) return false;
  const rel = url.replace(/^\//, '');
  if (rel === '' ? isFile('index.html') : isFile(rel) || isFile(path.posix.join(rel, 'index.html'))) return true;
  return redirects.has(url) && resolves(redirects.get(url), hops + 1);
}
const broken = [];
for (const f of inDist.filter(f => /\.(html|css)$/.test(f) && !f.startsWith('vendor/'))) {
  const text = fs.readFileSync(path.join(DIST, f), 'utf8').replace(/<!--[\s\S]*?-->/g, '').replace(/\/\*[\s\S]*?\*\//g, '');
  const refs = f.endsWith('.css')
    ? [...text.matchAll(/url\(\s*['"]?([^'")]+)['"]?\s*\)/g)].map(m => m[1])
    : [...text.matchAll(/\s(?:src|href)="([^"]+)"/g)].map(m => m[1]);
  for (const ref of refs) {
    if (/^(https?:|mailto:|tel:|data:|blob:|#|\/\/)/.test(ref)) continue;
    const url = (ref.startsWith('/') ? ref : '/' + path.posix.join(path.posix.dirname(f), ref)).replace(/[?#].*$/, '');
    if (/^\/(api|\.netlify)\//.test(url)) continue;   // functions, not files
    if (!resolves(url)) broken.push(`${f}: ${ref}`);
  }
}
check('every page\'s local src and href, and every stylesheet\'s url(), is a file in dist/', broken, []);

if (failures) { console.log(`\ndist: ${failures} failure${failures === 1 ? '' : 's'}`); process.exit(1); }
console.log('\ndist clean');
