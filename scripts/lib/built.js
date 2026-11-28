'use strict';
/* NOSE - the copies of one bundle in a folder, as build.sh leaves them:
 * <stem>.<ext> before a build fingerprints it, <stem>.<8 hex>.<ext> after.
 * One pattern for the scripts and the tests that look for a built file;
 * each caller decides what a count other than one means. */

const fs = require('fs');

const builtFiles = (dir, stem, ext) =>
  fs.readdirSync(dir).filter(f => new RegExp(`^${stem}(\\.[0-9a-f]{8})?\\.${ext}$`).test(f));

module.exports = { builtFiles };
