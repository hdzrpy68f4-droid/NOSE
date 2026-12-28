'use strict';
/* NOSE - run the app's bundle, js/nose.*.js, whole, in Node: a stand-in page
 * with no elements, so each init step leaves the page alone, and the maths
 * from js/match-math.*.js. Returns the bundle's window, where it publishes
 * NoseSamples (the demo jars) and NoseVote (the vote code). `globals` adds or
 * replaces page globals, such as a navigator whose beacon records; NoseBar
 * among them is js/aroma-bar's, for a test that needs the family shares. */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const JS = path.resolve(__dirname, '../../js');
const PICKS = require(path.join(JS, fs.readdirSync(JS).find(f => /^aroma-picks(\.[0-9a-f]{8})?\.js$/.test(f))));

function runApp(src, filename, NoseMatch, globals = {}) {
  const window = { NoseMatch, NoseBar: globals.NoseBar || {}, NosePicks: PICKS, addEventListener() {}, console };
  const ctx = vm.createContext({
    window, console, location: { pathname: '/app' },
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    localStorage: { getItem: () => null, setItem() {} },
    navigator: { userAgent: '' },
    document: { addEventListener() {}, getElementById: () => null, querySelectorAll: () => [], querySelector: () => null },
    ...globals,
  });
  vm.runInContext(src, ctx, { filename });
  return window;
}

module.exports = { runApp };
