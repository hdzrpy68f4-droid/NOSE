#!/usr/bin/env bash
# NOSE - the shared files' load order. build.sh runs it on every page;
# test/b2b-widget-test.mjs and test/b2b-rank-test.js run it on throwaway pages.
#
#   bash scripts/load-order.sh <page.html>...
#
# Prints "FAIL: <page> loads js/<later> without js/<earlier> before it" and
# exits 1 at the first page out of order; prints nothing on success.
#
# The shared files, in the order they read each other: each reads the window
# global of the one it names when it runs, so on every page that loads it
# that one must load first, on an earlier line - deferred scripts run in
# document order (PARSER-HANDOFF s14, "The widget").
#   js/aroma-bar   after js/match-math    normalize() and TERPENES, NoseMatch
#   js/nose        after js/aroma-bar     FAMILIES and renderBar(), NoseBar
#                  after js/aroma-picks   the starter picks, NosePicks
#   js/aroma-picks after js/aroma-bar     familyShares(), NoseBar (and NoseMatch)
#   js/b2b-counter after js/aroma-picks   the picks and their score, NosePicks
#                  after js/b2b-rank      rank(), NoseRank
#   js/b2b-widget  after js/aroma-bar     renderBar(), NoseBar
#                  after js/b2b-rank      palateFrom(), rank() and the rest, NoseRank
#                  after js/b2b-strings   every word it shows, NoseStrings
#   js/b2b-rank    after js/match-math    all of its maths, NoseMatch
#   js/b2b-demand  after js/aroma-bar     every bar it draws, NoseBar (and NoseMatch)
# (js/nose reads NoseMatch too; it follows js/aroma-bar, which follows js/match-math.)
# (grep finding nothing is the normal case on most pages; "|| true" keeps
# pipefail from ending the run there.)
set -euo pipefail

for f in "$@"; do
  for pair in b2b-demand:aroma-bar aroma-bar:match-math aroma-picks:aroma-bar nose:aroma-bar nose:aroma-picks b2b-counter:aroma-picks b2b-counter:b2b-rank b2b-widget:aroma-bar b2b-widget:b2b-rank b2b-widget:b2b-strings b2b-rank:match-math; do
    later=${pair%%:*} earlier=${pair##*:}
    n=$(grep -n -m1 "/js/${later}\\.[0-9a-f]*\\.js" "$f" | cut -d: -f1 || true)
    [ -n "$n" ] || continue
    m=$(grep -n -m1 "/js/${earlier}\\.[0-9a-f]*\\.js" "$f" | cut -d: -f1 || true)
    if [ -z "$m" ] || [ "$m" -ge "$n" ]; then
      echo "FAIL: $f loads js/${later} without js/${earlier} before it"; exit 1
    fi
  done
done
