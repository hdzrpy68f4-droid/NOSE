/* NOSE - aroma picks: one to three aroma families, chosen by hand, and a
 * profile scored against them. ONE copy, for the app's starter picks
 * (js/nose.*.js) and budtender mode (js/b2b-counter.*.js).
 *
 * Moved from js/nose.dc3c51dd.js on 2026-12-28; no score changed.
 * PARSER-HANDOFF s13, "Starter picks", and s14, "Budtender mode".
 *
 *   MAX_PICKS       three
 *   picksProfile()  the picks as a profile the bar and the desk can draw
 *   picksScore()    the match score of a profile against the picks: cosine()
 *                   over the six family shares. A family is all a pick says,
 *                   so spreading it over compounds would make up a lab reading
 *   picksPart()     how much of a profile the picked families make up, 0..1
 *   mountKeys()     the six keys, drawn into an element, with their limit line;
 *                   in family order, or the order given
 *
 * It keeps nothing and sends nothing. The maths is NoseMatch's and the shares
 * are NoseBar's. A classic script after js/aroma-bar (window.NosePicks), and
 * by require() in Node. Aroma only.
 */
(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module && module.exports) {
    const fs = require('fs'), path = require('path');
    const bar = fs.readdirSync(__dirname).find(f => /^aroma-bar(\.[0-9a-f]{8})?\.js$/.test(f));
    module.exports = factory(require('../scripts/lib/match.js').load(), require(path.join(__dirname, bar)));
  } else root.NosePicks = factory(root.NoseMatch, root.NoseBar);
})(typeof self !== 'undefined' ? self : this, function (M, BAR) {
  'use strict';
  if (!M || !BAR) throw new Error('NosePicks needs js/match-math and js/aroma-bar loaded before it');
  const { FAMILIES, FAMILY_ORDER, familyShares } = BAR;
  const { TERPENES, cosine } = M;

  const MAX_PICKS = 3;
  const LIMIT_WORDS = 'Up to three. Press one you picked to remove it.';

  /* Equal parts, each held by one compound of its family. Only its family
     shares are ever read. */
  function picksProfile(picks) {
    return Object.fromEntries(picks.map(key => [Object.keys(TERPENES).find(terp => TERPENES[terp].family === key), 1]));
  }
  function picksScore(picks, terps) { return cosine(familyShares(picksProfile(picks)), familyShares(terps)); }
  function picksPart(picks, terps) { const shares = familyShares(terps); return picks.reduce((sum, key) => sum + shares[key], 0); }

  /* Six keys in family order, up to MAX_PICKS pressed; a fourth is refused in
     words. onChange(picks) runs after a press, never after set(). */
  function mountKeys(keys, limit, onChange, order) {
    let picked = new Set();
    const draw = () => keys.querySelectorAll('.note-btn').forEach(btn => btn.setAttribute('aria-pressed', String(picked.has(btn.dataset.family))));
    const get = () => FAMILY_ORDER.filter(key => picked.has(key));
    keys.replaceChildren(...(order || FAMILY_ORDER).map(key => {
      const btn = document.createElement('button'); btn.type = 'button'; btn.className = 'note-btn'; btn.dataset.family = key; btn.setAttribute('aria-pressed', 'false');
      const tick = document.createElement('span'); tick.className = 'note-tick'; tick.setAttribute('aria-hidden', 'true'); tick.textContent = '✓';
      btn.append(tick, document.createTextNode(FAMILIES[key].label));
      return btn;
    }));
    keys.addEventListener('click', event => {
      const btn = event.target.closest('.note-btn'); if (!btn) return;
      const key = btn.dataset.family, full = !picked.has(key) && picked.size >= MAX_PICKS;
      limit.textContent = full ? LIMIT_WORDS : '';
      if (full) return;
      if (!picked.delete(key)) picked.add(key);
      draw(); onChange(get());
    });
    return { get, set(picks) { picked = new Set(picks); limit.textContent = ''; draw(); } };
  }

  return Object.freeze({ MAX_PICKS, LIMIT_WORDS, picksProfile, picksScore, picksPart, mountKeys });
});
