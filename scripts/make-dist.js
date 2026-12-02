#!/usr/bin/env node
'use strict';
/* NOSE - write dist/, the folder Netlify publishes (netlify.toml).
 *
 *   node scripts/make-dist.js      (run by build.sh, after the fingerprints)
 *
 * Empties dist/, then copies into it every file of the tree (as
 * scripts/lib/tracked.js lists it: never what .gitignore keeps out) that
 * scripts/lib/served.js names - the pages, js/, css/, images/, vendor/ and
 * _headers and _redirects, which Netlify reads from the publish folder.
 * Nothing else reaches the site. dist/ is gitignored: it is written on every
 * build and never committed. test/dist-test.js checks what it holds.
 */
const fs = require('fs');
const path = require('path');
const { trackedFiles } = require('./lib/tracked.js');
const { isServed } = require('./lib/served.js');

const ROOT = path.resolve(__dirname, '..');
const DIST = path.join(ROOT, 'dist');

fs.rmSync(DIST, { recursive: true, force: true });
const files = trackedFiles(ROOT).filter(isServed);
for (const f of files) {
  const to = path.join(DIST, f);
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.copyFileSync(path.join(ROOT, f), to);
}
for (const f of ['index.html', '_headers', '_redirects']) {
  if (!files.includes(f)) { console.log(`FAIL: dist/ has no ${f}`); process.exit(1); }
}
console.log(`==> dist/: ${files.length} files`);
