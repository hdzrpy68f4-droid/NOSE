'use strict';
/* NOSE - what the site serves. scripts/make-dist.js copies exactly these into
 * dist/, the folder netlify.toml publishes, and test/dist-test.js holds dist/
 * to them. A new page or folder at the top is added here on purpose, by
 * someone who decided it is one; anything else at the top (LICENSE, build.sh,
 * a note) is simply not published. Until 2026-12-02 Netlify published the
 * repository root and check-published.js failed the build on a top-level name
 * that was neither listed here nor blocked in _redirects.
 */
const SERVED_FILES = ['404.html', 'app.html', 'index.html', 'apple-touch-icon.png', 'favicon.svg', 'robots.txt', 'sitemap.xml'];
const SERVED_PATTERNS = [/^family\.[0-9a-f]{8}\.css$/];
const SERVED_DIRS = ['about', 'account', 'aromas', 'b2b', 'css', 'dispensaries', 'images', 'js', 'learn', 'methodology', 'privacy', 'terms', 'vendor'];
/* Netlify reads these from the publish folder and never serves them: without
   them there, the site loses its CSP and headers and its /app rewrite. */
const NETLIFY_READS = ['_headers', '_redirects'];

/* Is this path (relative to the root, with "/") one dist/ holds? */
function isServed(rel) {
  const i = rel.indexOf('/');
  if (i >= 0) return SERVED_DIRS.includes(rel.slice(0, i));
  return SERVED_FILES.includes(rel) || NETLIFY_READS.includes(rel) || SERVED_PATTERNS.some(re => re.test(rel));
}

module.exports = { SERVED_FILES, SERVED_PATTERNS, SERVED_DIRS, NETLIFY_READS, isServed };
