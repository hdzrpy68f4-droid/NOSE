'use strict';
/* NOSE - the files of the tree: what git tracks, plus new files it does not
 * ignore yet, so a page added but not yet committed still counts. Anything
 * .gitignore names (research/, b2b-out/, build-info.json) is left out, as a
 * deploy, which builds from a git checkout, leaves it out. Paths relative to
 * root, with "/", sorted, only those on disk. Outside a git checkout (a test's
 * temporary folder) it walks the folder instead, skipping .git and node_modules.
 *
 *   node scripts/lib/tracked.js [root]    prints the list, one per line (build.sh)
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

function walk(root, dir = root, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === '.git' || e.name === 'node_modules') continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walk(root, full, out);
    else if (e.isFile()) out.push(path.relative(root, full).split(path.sep).join('/'));
  }
  return out;
}

function trackedFiles(root) {
  let list;
  try {
    const top = execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    const same = (a, b) => process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
    if (!same(path.resolve(top), path.resolve(root))) throw new Error('not the top of a checkout');
    list = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: root, encoding: 'utf8', maxBuffer: 64 << 20 })
      .split('\0').filter(Boolean);
  } catch {
    list = walk(root);
  }
  return [...new Set(list)].filter(f => fs.existsSync(path.join(root, f)) && fs.statSync(path.join(root, f)).isFile()).sort();
}

module.exports = { trackedFiles };

if (require.main === module) {
  process.stdout.write(trackedFiles(path.resolve(process.argv[2] || '.')).map(f => `${f}\n`).join(''));
}
