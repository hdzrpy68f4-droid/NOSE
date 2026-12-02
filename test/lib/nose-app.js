'use strict';
/* NOSE - run the app's bundle, js/nose.*.js, whole, in Node: a stand-in page
 * with no elements, so each init step leaves the page alone, and the maths
 * from js/match-math.*.js. Returns the bundle's window, where it publishes
 * NoseSamples (the demo jars) and NoseVote (the vote code). `globals` adds or
 * replaces page globals, such as a navigator whose beacon records. */
const vm = require('vm');

function runApp(src, filename, NoseMatch, globals = {}) {
  const window = { NoseMatch, NoseBar: {}, addEventListener() {}, console };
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
