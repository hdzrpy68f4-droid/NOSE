#!/usr/bin/env bash
# NOSE build — run before deploying.
#   1. fails unless the committed QR library matches its pinned SHA-256 (no download)
#   2. re-fingerprints js/ and css/ bundles and rewrites all references
#   3. fails the build if the CSP has been loosened or inline code crept back
#   4. fails the build if an image the engine references is missing
#   5. writes dist/, the folder Netlify publishes: the served files and nothing else
set -euo pipefail
cd "$(dirname "$0")"

# On Netlify, a build of any branch but live is a test build: refused if it
# could reach the live site's data (scripts/staging-site.js). Elsewhere, and on
# live, this does nothing.
node scripts/staging-site.js check || exit 1

# Every HTML file in the tree but vendor/: what git tracks or would (a new page
# counts), never what .gitignore keeps out, such as research/ (scripts/lib/tracked.js).
mapfile -t HTML < <(node scripts/lib/tracked.js | grep -E '\.html$' | grep -vE '^(vendor|node_modules)/' | sed 's#^#./#')
[ ${#HTML[@]} -gt 0 ] || { echo "FAIL: no HTML files found"; exit 1; }
echo "==> ${#HTML[@]} HTML files in scope"

# The QR library is committed, and the build makes no request for it. It runs
# on the page that holds camera permission, so the build fails unless the
# committed file is html5-qrcode 2.3.8 byte for byte - the SHA-256 jsDelivr
# publishes for it. vendor/README.md says how to restore it or upgrade it.
QR_LIB=vendor/html5-qrcode.min.js
QR_LIB_SHA256=660b12437b1d747e3e68b8be0685c08cb728140110ad213f167b14b66f8b1d8e
echo "==> checking the committed html5-qrcode"
if [ ! -f "$QR_LIB" ]; then
  echo "FAIL: $QR_LIB is missing - expected html5-qrcode 2.3.8, SHA-256 $QR_LIB_SHA256 (see vendor/README.md)"
  exit 1
fi
qr_got=$(sha256sum "$QR_LIB" | cut -d' ' -f1)
if [ "$qr_got" != "$QR_LIB_SHA256" ]; then
  echo "FAIL: $QR_LIB has SHA-256 $qr_got - expected html5-qrcode 2.3.8, SHA-256 $QR_LIB_SHA256 (see vendor/README.md)"
  exit 1
fi
echo "    $QR_LIB matches its pinned SHA-256"

# The site header and footer live once, in partials/, and are stamped into
# every page between its nose:header and nose:footer markers - before the
# fingerprints, so the stamped pages get the renamed bundles too. A marker
# missing, doubled or unclosed fails the build (scripts/stamp-chrome.js;
# PARSER-HANDOFF.md section 13, "One header and one footer").
echo "==> stamping the header and footer"
node scripts/stamp-chrome.js || exit 1

# Content-hash a bundle and rewrite every reference to it.
#   $1 = directory ("" for repo root)   $2 = filename stem   $3 = extension
#
# Accepts the source file either un-hashed (css/hero.css — what you get after
# uploading a fresh copy) or already hashed (css/hero.a1b2c3d4.css — what is in
# the repo after a previous build). The un-hashed name wins when both exist,
# because that is the newly uploaded file; stale hashed siblings are deleted so
# orphans do not pile up.
#
# The rewrite also strips any ?v=N cache-busting query, which is no longer
# needed once the filename itself changes on every edit.
fingerprint() {
  local dir=$1 prefix=$2 ext=$3
  local base="" old new hash m
  [ -n "$dir" ] && base="$dir/"

  # NB: nullglob only drops *wildcard* patterns that match nothing, so the
  # un-hashed literal name must be tested with -f before being added.
  local matches=()
  [ -f "${base}${prefix}.${ext}" ] && matches+=("${base}${prefix}.${ext}")
  shopt -s nullglob
  matches+=("${base}${prefix}".*."${ext}")
  shopt -u nullglob
  if [ ${#matches[@]} -eq 0 ]; then
    echo "FAIL: no ${base}${prefix}.${ext} (or ${base}${prefix}.<hash>.${ext}) to fingerprint"
    exit 1
  fi

  old=${matches[0]}
  # An empty or near-empty source file means something upstream wrote nothing
  # (an editor saving a blank buffer, a failed heredoc). Fingerprinting it
  # silently replaces working code with nothing — this has happened twice.
  if [ "$(wc -c < "$old")" -lt 32 ]; then
    echo "FAIL: $old is $(wc -c < "$old") bytes — refusing to fingerprint an empty file"
    exit 1
  fi
  # Every script bundle is syntax-checked here, so the fingerprint list below is the only list of bundles.
  if [ "$ext" = js ]; then
    node --check "$old" || { echo "FAIL: $old has a syntax error"; exit 1; }
  fi
  hash=$(sha256sum "$old" | cut -c1-8)
  new="${base}${prefix}.${hash}.${ext}"

  # drop any other copies (stale hashes from earlier builds)
  for m in "${matches[@]}"; do
    [ "$m" = "$old" ] && continue
    rm -f "$m"
  done

  [ "$old" != "$new" ] && mv "$old" "$new"

  # HTML: match the un-hashed name, any old hash, and any ?v=N query.
  for f in "${HTML[@]}"; do
    [ -f "$f" ] || continue
    sed -i -E "s#/${base}${prefix}(\\.[0-9a-f]+)?\\.${ext}(\\?v=[0-9]+)?#/${new}#g" "$f"
  done

  # _redirects: only ever rewrite an already-hashed target. The un-hashed
  # /js/nose.js on the left-hand side is a deliberate legacy alias — rewriting
  # it would point the redirect at itself.
  if [ -f _redirects ]; then
    sed -i -E "s#/${base}${prefix}\\.[0-9a-f]+\\.${ext}#/${new}#g" _redirects
  fi
  echo "==> $new"
}
fingerprint js  nose    js
fingerprint js  match-math js
fingerprint js  aroma-bar js
fingerprint js  aroma-picks js
fingerprint css aroma-picks css
fingerprint js  b2b-rank js
fingerprint js  b2b-strings js
# The dispensary widget links its own stylesheet inside its shadow root, by
# the name its source carries ('/css/b2b-widget.css', STYLESHEET), which no
# page names. So the name fingerprint() gives the stylesheet is written into
# the widget's source here, BEFORE the widget is fingerprinted, so the
# widget's hash covers the name it carries (PARSER-HANDOFF s14, "The widget").
fingerprint css b2b-widget css
shopt -s nullglob
widget_css=(css/b2b-widget.*.css)
shopt -u nullglob
[ ${#widget_css[@]} -eq 1 ] || { echo "FAIL: expected one css/b2b-widget.<hash>.css, found ${#widget_css[@]}"; exit 1; }
for f in js/b2b-widget.js js/b2b-widget.*.js; do
  [ -f "$f" ] || continue
  sed -i -E "s#'/css/b2b-widget(\\.[0-9a-f]+)?\\.css'#'/${widget_css[0]}'#g" "$f"
done
grep -q "'/${widget_css[0]}'" js/b2b-widget*.js \
  || { echo "FAIL: js/b2b-widget does not name its stylesheet, /${widget_css[0]}"; exit 1; }
fingerprint js  b2b-widget js
fingerprint js  b2b-demo js
fingerprint css b2b-demo css
fingerprint js  b2b-demand js
fingerprint css b2b-demand css
fingerprint js  b2b-counter js
fingerprint css b2b-counter css
fingerprint js  b2b-inventory js
fingerprint js  b2b-sample js
fingerprint css b2b-sample css
fingerprint css tokens  css
fingerprint css app     css
fingerprint css world   css
fingerprint css home    css
fingerprint css dispensaries css
fingerprint css aroma   css
fingerprint css page    css
fingerprint js  hero    js
fingerprint css agegate css
fingerprint js  agegate js
fingerprint js  menu    js   # the phone menu in the shared header, on every page with one (2026-11-19)
fingerprint css reading css
fingerprint css account css
fingerprint js  account js

echo "==> recording build info"

# What every stored parse is stamped with, and whether this deploy may store
# anything at all. Netlify does NOT pass build environment variables through to
# functions at runtime -- only URL, SITE_NAME, SITE_ID and variables explicitly
# given Functions scope -- so an exported shell variable here would be gone by
# the time a function runs. lib/version.js writes build-info.json instead,
# which esbuild bundles into the function:
#   parserVersion     git short SHA
#   extractorVersion  short hash of extract-text.js + the installed unpdf
#   deployContext     $CONTEXT - only "production" stores anything, because
#                     deploy previews share the site's Blobs store and would
#                     write into the real archive
# Generated and gitignored; unset CONTEXT (a Codespace) records "dev".
node netlify/functions/lib/version.js --write \
  || { echo "FAIL: could not write netlify/functions/lib/build-info.json"; exit 1; }

echo "==> sanity checks"

grep -q "script-src 'self';" _headers || { echo "FAIL: script-src loosened"; exit 1; }
grep -q "style-src 'self';"  _headers || { echo "FAIL: style-src loosened";  exit 1; }

# The pages, test/ and netlify/ left out (their HTML is fixtures and templates).
mapfile -t SITE < <(printf '%s\n' "${HTML[@]}" | grep -vE '^\./(test|netlify)/')
[ "$(grep -ho 'style="' "${SITE[@]}" | wc -l)" -eq 0 ] \
  || { echo "FAIL: inline style attribute reintroduced"; exit 1; }
[ "$(grep -ho '<style' "${SITE[@]}" | wc -l)" -eq 0 ] \
  || { echo "FAIL: inline <style> reintroduced"; exit 1; }

# Executable inline scripts only. type="application/ld+json" is structured data,
# is never executed, and is not covered by script-src. The pattern alone would
# match it, because the JSON's opening "{" satisfies [^<].
for f in "${HTML[@]}"; do
  if grep -oE '<script[^>]*>[^<]' "$f" | grep -qv 'application/ld+json'; then
    echo "FAIL: inline script in $f"; exit 1
  fi
done

# The shared files load in the order they read each other: the rule and its
# reasons are in scripts/load-order.sh, which the widget and rank tests run too.
bash scripts/load-order.sh "${HTML[@]}"

# Nothing published may name the database, and nothing in git may hold a
# credential. The repo is public; connection strings live only in Netlify
# environment variables and Codespaces secrets.
node scripts/check-published.js || exit 1

# The About page once promised that NOSE kept nothing. Lab reports are kept now
# (PARSER-HANDOFF.md s13, the privacy page), so that promise may not come back:
# not in a page, a bundle, a meta description or a server reply.
node scripts/check-trust.mjs || exit 1

echo "==> asset checks"

# The engine builds <picture> as AVIF -> WebP -> JPEG, at 1x and 2x. A missing
# file here produces a build that passes and a page with holes in it.
# The six family images are named in FAMILIES, which lives in js/aroma-bar
# since 2026-10-08 (js/nose until then). A check that finds no image passes on
# nothing, so finding other than six fails the build.
fail=0
mapfile -t FAMILY_IMAGES < <(grep -ohE '/images/families/[a-z]+\.jpg' js/aroma-bar.*.js | sort -u)
[ ${#FAMILY_IMAGES[@]} -eq 6 ] \
  || { echo "FAIL: expected the six family images in js/aroma-bar, found ${#FAMILY_IMAGES[@]}"; exit 1; }
for ref in "${FAMILY_IMAGES[@]}"; do
  stem="${ref%.jpg}"
  for ext in jpg webp avif; do
    [ -f ".${stem}.${ext}" ] || { echo "FAIL: missing ${stem}.${ext}"; fail=1; }
    [ -f ".${stem}@2x.${ext}" ] \
      || echo "warn: missing ${stem}@2x.${ext} (retina will fall back to 1x)"
  done
done

# Referenced by every page's <link rel="icon">.
[ -f "./favicon.svg" ] || { echo "FAIL: missing /favicon.svg"; fail=1; }

# The picture a page is shared with. /images/* is cached for a year, so a new
# card takes a new name, and a page left naming one that is gone would be
# shared with no picture: nothing on the page itself would show it.
mapfile -t SHARED < <(grep -ohE 'https://nose-app\.com/images/[^"]+' "${HTML[@]}" | sort -u)
[ ${#SHARED[@]} -gt 0 ] || { echo "FAIL: no page names a sharing picture"; fail=1; }
for ref in "${SHARED[@]}"; do
  [ -f ".${ref#https://nose-app.com}" ] || { echo "FAIL: missing ${ref#https://nose-app.com}"; fail=1; }
done

# Progressive enhancement — warn only.
[ -f "./apple-touch-icon.png" ] \
  || echo "warn: missing /apple-touch-icon.png (iOS home-screen icon)"

[ "$fail" -eq 0 ] || exit 1

# The folder Netlify publishes (netlify.toml): the served files only, so a
# new top-level file such as LICENSE is never public (scripts/make-dist.js).
node scripts/make-dist.js || exit 1
node scripts/staging-site.js mark || exit 1   # the staging build only

if grep -rql 'nose\.example' --include='*.html' --include='*.xml' --include='*.txt' . 2>/dev/null; then
  echo
  echo "warn: the nose.example placeholder domain is still present."
  echo "      Canonicals, Open Graph and JSON-LD will point at a domain you do not own."
  echo "      Fix with:  grep -rl 'nose.example' . | xargs sed -i 's/nose\\.example/YOURDOMAIN/g'"
  echo
fi

echo "OK — ready to deploy"
