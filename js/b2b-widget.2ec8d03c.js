/* NOSE - <nose-matches>, the element a dispensary places on its page.
 *
 *   <nose-matches key="npk_..." mode="rail" category="flower"
 *                 routes='["smoking","inhalation"]' consent="unknown"
 *                 purchases='[{"batchId":"...","day":"2026-09-28"}]'>
 *   </nose-matches>
 *
 * The store's page hands it the shopper's purchases - batch IDs and UTC days -
 * and the widget builds the palate and ranks here, in the shopper's browser,
 * with js/b2b-rank. Only two kinds of request ever leave the page from it: the
 * feed (GET, the store's public key and nothing else - the same reply for
 * every visitor of the store) and a vote (POST, b2b-vote's six fields).
 * Nothing about what the shopper bought is in either. PARSER-HANDOFF s14,
 * "The widget".
 *
 * Attributes:
 *   key        the store's public key, npk_ and 64 hex characters; anything
 *              else (a secret nsk_ key above all) and nothing is sent or shown
 *   mode       rail (the default) | sold-out | vote
 *   category   rail: flower | pre-roll | vape | concentrate - the batches it
 *              ranks, and the purchases its palate is made of: suggestions
 *              across forms stay off
 *   routes     JSON, the shopper's routes, e.g. ["smoking","inhalation"]
 *   purchases  JSON, [{ "batchId": "...", "day": "YYYY-MM-DD" }] - ignored
 *              entirely, never read, unless consent is "granted"
 *   consent    granted | denied | unknown. Unknown shows one button and one
 *              sentence; the button fires nose:consent, and the page records
 *              the shopper's answer and sets this attribute. NOSE records
 *              nothing. Denied shows nothing.
 *   group      test | control - control shows nothing and sends nothing
 *   product    vote: the product_id the vote is about
 *   strings    default | florida - which words js/b2b-strings shows
 *   feed       a file on NOSE's own origin to read the feed from in place of
 *              b2b-feed - the demo's test store; never another origin
 *   theme      light (the default: cream) | dark (NOSE's forest field), for a
 *              store page that is itself dark; the stylesheet alone reads it.
 *              look="nose" only: a native look takes the page's own colours
 *   look       nose (the default: NOSE's own panel and typefaces) | native (the
 *              page's own font, colour and size; no typeface is fetched)
 *   tailor     native only: inherit (the default) | tokens (reads only
 *              --nose-accent, --nose-surface, --nose-radius and --nose-gap from
 *              the page, each checked against an allow-list)
 *   size       compact (three rows, then more on request) | full (the cards); a native
 *              look with no size is compact, a nose look is full. Not for vote
 *   display    inline (the default) | discreet: a launcher only, and no request
 *              of any kind until the shopper opens it. Not for vote
 *   launcher   discreet: chip (the default) | strip | link | corner
 *   demand     off (the default) | on: under a rail, asks the shopper apart from
 *              consent whether their aroma mix may be added to the store's
 *              weekly totals, and sends it at most once a week after a yes
 *
 * Events, each bubbling out of the element: nose:consent { consent },
 * nose:palate-removed and nose:palate-restored { batchId, removed } - the
 * batches the shopper has taken out of the palate, also kept in this
 * browser's storage on the store's own origin, so the page can keep them too.
 *
 * Three more, so a store can count the widget in its own analytics. They are
 * DOM events on the store's page and nothing else: nothing is sent or kept.
 *   nose:shown { mode, count, scored }   a rail or sold-out panel with a card,
 *              a rail with only its empty message, or the vote question was
 *              rendered - not "in view". count: cards shown, scored or not (a
 *              vote question is 1); scored: those with a score. At count 0
 *              also empty: 'history' (nothing to rank from) | 'stock' (nothing
 *              in stock to rank). Once per element per mode: a redraw does not
 *              repeat it
 *   nose:opened { mode }         the shopper opened a discreet launcher, each
 *              time, with consent granted
 *   nose:product-click { mode, productId, batchId, position }  a card's
 *              product link was clicked, by pointer, keyboard or middle button;
 *              the link goes on as it would. position counts from 1
 * No score, band, palate, purchase or vote is in any of them. Control, denied,
 * consent not granted and a launcher not yet opened fire none.
 *
 * It holds no maths and shows no words of its own: every number comes from
 * js/b2b-rank (and through it js/match-math), shown with shownScore() and
 * labelled with matchBand()'s own names; every profile is js/aroma-bar's
 * desk (createDesk(), the matcher's equalizer, since 2026-11-18; its bar,
 * renderBar(), where a canvas cannot be drawn); every word on the page is js/b2b-strings' or
 * the store's catalog's. A batch without a terpene panel NOSE can read is
 * never scored, guessed or looked up by name: its card says so. Cards link
 * to the store's product page; nothing here adds to a cart. One console line,
 * once, and without detail, says when it shows nothing for a wrong attribute
 * or a feed that did not come.
 *
 * A classic script, loaded after js/match-math, js/aroma-bar, js/b2b-rank
 * and js/b2b-strings (build.sh fails a page that loads it before any of
 * them). No inline script or style and no eval: it runs under a store's CSP
 * of script-src, style-src and connect-src naming NOSE's origin. Its
 * stylesheet, css/b2b-widget.<hash>.css, is linked inside its shadow root;
 * build.sh writes that name into this file before fingerprinting it. A
 * pinned release (scripts/b2b-release.js) writes its own stylesheet's name
 * and that file's sha384 into STYLESHEET and STYLESHEET_INTEGRITY, so the
 * browser checks the stylesheet as the store's page checks this script.
 * Since 2026-11-18 it also fetches NOSE's two typefaces, each checked by its
 * sha384 (FONTS). Nothing it asks for carries the page's address, and the
 * feed, the vote, the fonts and a release's stylesheet carry no cookie either.
 * Aroma and flavour only.
 */
(function () {
  'use strict';
  const BAR = window.NoseBar, RANK = window.NoseRank, STRINGS = window.NoseStrings;
  if (!BAR || typeof BAR.renderBar !== 'function' || typeof BAR.createDesk !== 'function' || !RANK || typeof RANK.rank !== 'function'
      || !STRINGS || !STRINGS.default || !STRINGS.florida) {
    throw new Error('<nose-matches> needs js/match-math, js/aroma-bar, js/b2b-rank and js/b2b-strings loaded before it');
  }

  /* NOSE's origin: where this file came from, and so where the feed, the vote
     and the stylesheet are. Read once, while the script runs. */
  const SCRIPT = document.currentScript && document.currentScript.src;
  const ORIGIN = SCRIPT ? new URL(SCRIPT).origin : null;
  const STYLESHEET = '/css/b2b-widget.642e0de3.css';
  /* null on NOSE's own site; a pinned release names its stylesheet's sha384 here. */
  const STYLESHEET_INTEGRITY = null;
  /* b2b-release: shadow module */
  /* That line has scripts/b2b-release.js wrap the five files in a block where
     `module` is undefined, so a store page's own global of that name does not
     send the shared files down their Node branch. */
  const FEED_PATH = '/.netlify/functions/b2b-feed';
  const VOTE_PATH = '/.netlify/functions/b2b-vote';
  const DEMAND_PATH = '/.netlify/functions/b2b-demand';
  const PUBLIC_KEY = /^npk_[0-9a-f]{64}$/;
  const MODES = ['rail', 'sold-out', 'vote'];
  const CATEGORIES = ['flower', 'pre-roll', 'vape', 'concentrate'];
  const RAIL_MAX = 12;
  const FEED_TIMEOUT_MS = 8000;
  const FEED_RETRY_MS = 30000;               /* how long a feed that did not come is remembered */
  /* shortcut: a compact row shows CBD only from this figure (a percent) up, or when it is above THC - 1 is the reviewer's choice, the owner can change it. */
  const CBD_SHOWN_AT = 1;
  const COMPACT_N = 3;                       /* results shown by default when size="compact", and per press of the more button */
  const COMPACT_MAX = 6;                     /* ...and the most a compact list ever shows */
  const LAUNCHERS = ['chip', 'strip', 'link', 'corner'];
  
  /* ======================================================================
     colour maths, tokens and the contrast guard (look="native"). Pure
     functions first; none is reachable from a page.
     ====================================================================== */

  const HEX_RE = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;
  const RGB_RE = /^rgb\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)$/i;
  const AA = Object.freeze({ body: 4.5, large: 3, ui: 3 });

  const clamp255 = n => Math.max(0, Math.min(255, Math.round(n)));
  /* What may reach the text of a constructable sheet: a six-digit hex colour or a
     small px length, and nothing else (every value is made by toHex() or
     cleanPx() first; this is the second lock). A name and a value, or nothing. */
  const SAFE_VALUE = /^(?:#[0-9a-f]{6}|\d{1,2}(?:\.\d{1,2})?px)$/;
  const decl = (prop, v) => (typeof v === 'string' && SAFE_VALUE.test(v) ? prop + ':' + v + ';' : '');
  const toHex = c => '#' + c.slice(0, 3).map(v => clamp255(v).toString(16).padStart(2, '0')).join('');

  /* A colour as [r, g, b, a], or null: #rgb, #rrggbb, rgb()/rgba() in the comma
     or the space form, and the color(srgb ...) form a browser may compute. */
  function parseColor(v) {
    if (Array.isArray(v)) return v.length >= 3 && v.slice(0, 3).every(n => typeof n === 'number' && Number.isFinite(n)) ? [v[0], v[1], v[2], v.length > 3 ? v[3] : 1] : null;
    if (typeof v !== 'string') return null;
    const s = v.trim();
    if (HEX_RE.test(s)) {
      const h = s.slice(1);
      const f = h.length === 3 ? h.split('').map(c => c + c).join('') : h;
      return [parseInt(f.slice(0, 2), 16), parseInt(f.slice(2, 4), 16), parseInt(f.slice(4, 6), 16), 1];
    }
    let m = /^rgba?\(\s*([\d.]+)\s*[, ]\s*([\d.]+)\s*[, ]\s*([\d.]+)\s*(?:[,/]\s*([\d.]+%?)\s*)?\)$/i.exec(s);
    if (m) {
      const a = m[4] === undefined ? 1 : m[4].endsWith('%') ? parseFloat(m[4]) / 100 : parseFloat(m[4]);
      const rgb = [m[1], m[2], m[3]].map(Number);
      if (rgb.some(n => !(n >= 0 && n <= 255)) || !(a >= 0 && a <= 1)) return null;
      return [...rgb, a];
    }
    m = /^color\(\s*srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)\s*(?:\/\s*([\d.]+%?)\s*)?\)$/i.exec(s);
    if (m) {
      const a = m[4] === undefined ? 1 : m[4].endsWith('%') ? parseFloat(m[4]) / 100 : parseFloat(m[4]);
      const rgb = [m[1], m[2], m[3]].map(x => Number(x) * 255);
      if (rgb.some(n => !(n >= 0 && n <= 255.0001)) || !(a >= 0 && a <= 1)) return null;
      return [...rgb, a];
    }
    return null;
  }
  function luminance(c) {
    const p = parseColor(c);
    if (!p) return null;
    const lin = v => { const x = v / 255; return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4); };
    return 0.2126 * lin(p[0]) + 0.7152 * lin(p[1]) + 0.0722 * lin(p[2]);
  }
  /* WCAG 2 contrast ratio, 1 to 21, or null when either colour is not one. */
  function contrast(a, b) {
    const la = luminance(a), lb = luminance(b);
    if (la === null || lb === null) return null;
    return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
  }
  function rgbToHsl(c) {
    const r = c[0] / 255, g = c[1] / 255, b = c[2] / 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2, d = max - min;
    if (d === 0) return [0, 0, l];
    const s = d / (1 - Math.abs(2 * l - 1));
    const h = max === r ? ((g - b) / d + (g < b ? 6 : 0)) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return [h * 60, s, l];
  }
  function hslToRgb(h, s, l) {
    const k = n => (n + h / 30) % 12;
    const a = s * Math.min(l, 1 - l);
    const f = n => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
    return [f(0) * 255, f(8) * 255, f(4) * 255];
  }
  /* The colour nearest to fg, in lightness (hue and saturation kept), that
     reaches `min` against bg: fg itself when it already does. A hex string, or
     null for input that is not a colour. */
  function nearestSafe(fg, bg, min) {
    const f = parseColor(fg), b = parseColor(bg);
    if (!f || !b || typeof min !== 'number' || !(min >= 1)) return null;
    if (contrast(f, b) >= min) return toHex(f);
    const [h, s, l0] = rgbToHsl(f);
    const STEPS = 400;
    const scan = dir => {
      for (let i = 1; i <= STEPS; i++) {
        const l = Math.max(0, Math.min(1, l0 + dir * i / STEPS));
        const c = parseColor(toHex(hslToRgb(h, s, l)));   /* judged as the 8-bit colour it will be */
        if (contrast(c, b) >= min) return { l, d: i, ok: true };
        if (l === 0 || l === 1) return { l, d: i, ok: false, c: contrast(c, b) };
      }
      return { l: l0, d: STEPS, ok: false, c: 0 };
    };
    const up = scan(1), down = scan(-1);
    const pick = up.ok && down.ok ? (up.d <= down.d ? up : down) : up.ok ? up : down.ok ? down : ((up.c || 0) >= (down.c || 0) ? up : down);
    return toHex(hslToRgb(h, s, pick.l));
  }
  /* The allow-list: a hex colour or rgb() of whole numbers; a radius of 0 to
     24px; a gap of 4 to 24px. Anything else is null and so ignored. */
  function cleanColour(v) {
    if (typeof v !== 'string') return null;
    const s = v.trim();
    if (HEX_RE.test(s)) return toHex(parseColor(s));
    const m = RGB_RE.exec(s);
    if (!m) return null;
    const n = [m[1], m[2], m[3]].map(Number);
    return n.every(x => x <= 255) ? toHex(n) : null;
  }
  function cleanPx(v, min, max) {
    if (typeof v !== 'string') return null;
    const m = /^(\d{1,2}(?:\.\d{1,2})?)px$/.exec(v.trim());
    if (!m) return null;
    const n = Number(m[1]);
    return n >= min && n <= max ? `${n}px` : null;
  }
  const cleanRadius = v => cleanPx(v, 0, 24);
  const cleanGap = v => cleanPx(v, 4, 24);
  const KEYS = Object.freeze({ accent: cleanColour, surface: cleanColour, radius: cleanRadius, gap: cleanGap });

  /* The host's own computed colours, and the first non-transparent ground
     above it (transparent layers on top of it are laid over it), else white. */
  function groundOf(host) {
    const layers = [];
    for (let n = host; n; n = n.parentNode && n.parentNode.host && n.parentNode.nodeType === 11 ? n.parentNode.host : n.parentNode) {
      if (n.nodeType !== 1) continue;
      const c = parseColor(window.getComputedStyle(n).backgroundColor);
      if (c && c[3] > 0) { layers.push(c); if (c[3] >= 1) break; }
    }
    let base = [255, 255, 255];
    for (let i = layers.length - 1; i >= 0; i--) {
      const c = layers[i];
      base = [0, 1, 2].map(k => c[k] * c[3] + base[k] * (1 - c[3]));
    }
    return base.map(clamp255);
  }

  let adjustedOnce = false;
  function noteAdjusted() {
    if (adjustedOnce || !window.console) return;
    adjustedOnce = true;
    console.warn('nose-matches: a colour was adjusted for contrast');
  }

  /* The four keys the page may offer, from the host's computed custom
     properties (tailor="tokens"): --nose-accent, --nose-surface, --nose-radius
     and --nose-gap. Nothing else is ever read, and each value is checked first. */
  function offered(host) {
    const out = {};
    if (host.getAttribute('tailor') === 'tokens') {
      const cs = window.getComputedStyle(host);
      for (const k of Object.keys(KEYS)) {
        const v = KEYS[k](cs.getPropertyValue('--nose-' + k));
        if (v) out[k] = v;
      }
    }
    return out;
  }

  /* What a native widget paints with, and where the contrast guard moved a
     colour. Pairs held: the page's text on its ground (4.5), card text on a
     surface the store offered (4.5), the accent against the ground (3, as a
     button's fill or border), and the text on the accent (4.5). */
  function resolveLook(host, withTokens) {
    const cs = window.getComputedStyle(host);
    const bg = groundOf(host);
    let text = (parseColor(cs.color) || [0, 0, 0, 1]).slice(0, 3);
    let changed = false;
    const o = withTokens ? offered(host) : {};
    const out = { bg: toHex(bg), dark: luminance(bg) < 0.179, text: null, accent: null, onAccent: null, surface: null, fresh: null, radius: o.radius || null, gap: o.gap || null };
    if (contrast(text, bg) < AA.body) {
      text = parseColor(nearestSafe(text, bg, AA.body));
      out.text = toHex(text); changed = true;
    }
    if (o.surface) {
      let s = o.surface;
      if (contrast(s, text) < AA.body) { s = nearestSafe(s, text, AA.body); changed = true; }
      out.surface = s;
    }
    /* the green of a recent test date's tag: the bright one on a dark ground, the deep one on a
       light one, moved in lightness only where neither reads (4.5) */
    const under = out.surface || out.bg;
    out.fresh = nearestSafe(luminance(parseColor(under)) < 0.179 ? '#5FE08C' : '#0B7A3B', under, AA.body);
    if (o.accent) {
      let a = o.accent;
      if (contrast(a, bg) < AA.ui) { a = nearestSafe(a, bg, AA.ui); changed = true; }
      const white = '#ffffff', black = '#000000';
      let on = contrast(white, a) >= contrast(black, a) ? white : black;
      if (contrast(on, a) < AA.body) {
        const moved = nearestSafe(a, on, AA.body);
        if (moved && contrast(moved, bg) >= AA.ui) { a = moved; changed = true; }
        else if (moved) { /* both cannot hold on this ground: keep the fill clear of the page, and pick the text that reads best */ }
      }
      on = contrast(white, a) >= contrast(black, a) ? white : black;
      out.accent = a; out.onAccent = on;
    }
    if (changed) noteAdjusted();
    return out;
  }

  /* ------------------------------------------------------------- helpers */

  const fill = (template, vars) => template.replace(/\{(\w+)\}/g, (m, k) => (vars && k in vars ? String(vars[k]) : m));
  function node(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined && text !== null) n.textContent = text;
    return n;
  }
  /* A batch's profile on the desk, held still so it reads at a glance: each
     family's share, full at 60%, the six names under it. The bar where a
     canvas cannot be drawn. */
  const DESKS = new WeakMap();   // canvas -> its desk, let go of when the card leaves the view
  const LINKS = new WeakMap();   // a card's product link -> what nose:product-click says of it
  const dropDesks = view => view.querySelectorAll('canvas.nm-eq').forEach(c => { const d = DESKS.get(c); if (d) d.destroy(); });
  function profile(terps) {
    const box = node('div', 'nm-bar');
    const canvas = node('canvas', 'nm-eq');
    canvas.setAttribute('aria-hidden', 'true');
    box.append(canvas);
    const desk = BAR.createDesk(canvas, true);
    if (!desk) { BAR.renderBar(box, terps); return box; }
    DESKS.set(canvas, desk);
    const shares = BAR.familyShares(terps);
    box.setAttribute('role', 'img');
    box.setAttribute('aria-label', BAR.profileLabel(shares));
    const names = node('ol', 'nm-channels');
    names.setAttribute('aria-hidden', 'true');
    for (const k of BAR.FAMILY_ORDER) names.append(node('li', null, BAR.FAMILIES[k].label));
    box.append(names);
    desk.set(BAR.FAMILY_ORDER.map(k => shares[k]), 0.6);
    return box;
  }

  /* size="compact": the same equalizer as the full card's - js/aroma-bar's
     createDesk on a canvas.nm-eq, same role and label - small, to the right of the row's
     words, and no family names under it. renderBar()'s bar is only the desk's own fallback
     (where a canvas cannot be drawn), exactly as in the full card. */
  function miniProfile(terps) {
    const box = node('div', 'nm-mini');
    const canvas = node('canvas', 'nm-eq');
    canvas.setAttribute('aria-hidden', 'true');
    box.append(canvas);
    const desk = BAR.createDesk(canvas, true);
    if (!desk) { BAR.renderBar(box, terps); return box; }
    DESKS.set(canvas, desk);
    const shares = BAR.familyShares(terps);
    box.setAttribute('role', 'img');
    box.setAttribute('aria-label', BAR.profileLabel(shares));
    desk.set(BAR.FAMILY_ORDER.map(k => shares[k]), 0.6);
    return box;
  }

  /* NOSE's two typefaces, fetched by the widget itself so that each is checked
     by its sha384, sent with no referrer and no cookie, and named for the
     widget alone: the store's own text never takes them. Asked for once, with
     the first thing shown. A page whose connect-src leaves them out keeps the
     stylesheet's fallbacks. The files are named by their hash, so a release
     keeps finding them; a renamed file only leaves an older release on the
     fallbacks. */
  const FONTS = Object.freeze([
    ['NOSE Fraunces', '/css/fonts/fraunces.7234ed86.woff2', 'sha384-rd5cxsB6g16LQFKAzR0EuYfuNNZ1iLtzK5wHf1cLGG/fNWZrv1rQetp2EJOPuRd7'],
    ['NOSE Hanken Grotesk', '/css/fonts/hanken-grotesk.e9201edd.woff2', 'sha384-tngDj7Lr+r8DK9l7kfx97wxuPIN73KLe8tkthwr7yrLYgQhOoNWvqYcRdIxb+goH']
  ]);
  let fontsAsked = false;
  function askFonts() {
    if (fontsAsked || !document.fonts || typeof FontFace !== 'function') return;
    fontsAsked = true;
    for (const [family, file, integrity] of FONTS) {
      fetch(new URL(file, ORIGIN).href, { integrity, referrerPolicy: 'no-referrer', credentials: 'omit', mode: 'cors' })
        .then(r => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(String(r.status)))))
        .then(data => new FontFace(family, data, { weight: '100 900' }).load())
        .then(face => document.fonts.add(face))
        .catch(() => {});
    }
  }

  function json(text) {
    if (typeof text !== 'string') return undefined;
    try { return JSON.parse(text); } catch (e) { return undefined; }
  }
  /* A link only to an https address: the upload refuses any other product
     link, and a hand-made feed gets no javascript: link either. */
  function httpsUrl(u) {
    if (typeof u !== 'string') return null;
    try { const url = new URL(u); return url.protocol === 'https:' ? url.href : null; } catch (e) { return null; }
  }
  const isFigure = v => typeof v === 'number' && Number.isFinite(v);
  let quietOnce = false;
  function quiet() {
    if (quietOnce || !window.console) return;
    quietOnce = true;
    console.warn('nose-matches: nothing to show - check the key, the attributes and that this page\'s origin is allowed');
  }

  /* -------------------------------------------- what this browser keeps */

  /* The batches the shopper took out of the palate, and the products they
     voted on, in this browser's storage on the store's own origin - never
     sent anywhere. When storage is unavailable they last as long as the page. */
  const REMOVED_KEY = 'nose-matches-removed';
  const VOTED_KEY = 'nose-matches-voted';
  const memory = {};
  function readList(k) {
    if (!memory[k]) {
      let list = [];
      try { const v = JSON.parse(window.localStorage.getItem(k) || '[]'); if (Array.isArray(v)) list = v.filter(x => typeof x === 'string'); } catch (e) {}
      memory[k] = list;
    }
    return memory[k].slice();
  }
  function writeList(k, list) {
    memory[k] = list.slice();
    try { window.localStorage.setItem(k, JSON.stringify(list)); } catch (e) {}
  }

  /* ---------------------------------------------------------------- feed */

  /* One request per feed for the whole page, however many widgets it holds;
     no cookie, no referrer, and given up after 8 seconds. A feed that did not
     come is remembered for FEED_RETRY_MS, so a page that redraws often does
     not ask again each time; the first render after that asks once more.
     Nothing retries by itself. */
  const FEEDS = new Map();
  const FAILED = new Map();   /* url -> when its feed did not come */
  function feedUrl(el) {
    if (!ORIGIN) return null;
    const own = el.getAttribute('feed');
    if (own !== null) {
      let u;
      try { u = new URL(own, ORIGIN); } catch (e) { return null; }
      return u.origin === ORIGIN ? u.href : null;
    }
    return `${ORIGIN}${FEED_PATH}?key=${el.getAttribute('key')}`;
  }
  function loadFeed(url) {
    if (FAILED.has(url) && Date.now() - FAILED.get(url) >= FEED_RETRY_MS) { FAILED.delete(url); FEEDS.delete(url); }
    if (!FEEDS.has(url)) {
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), FEED_TIMEOUT_MS);
      FEEDS.set(url, fetch(url, { method: 'GET', mode: 'cors', credentials: 'omit', referrerPolicy: 'no-referrer', signal: ctl.signal })
        .then(r => (r.ok ? r.json() : null))
        .then(f => (f && typeof f === 'object' && Array.isArray(f.batches) && f.store && typeof f.store === 'object' ? f : null))
        .catch(() => null)
        .then(f => { if (!f) FAILED.set(url, Date.now()); return f; })
        .finally(() => clearTimeout(timer)));
    }
    return FEEDS.get(url);
  }

  /* The purchases of one category - batches the feed lists in it - and the
     rest. Of a batch_id listed twice the first counts, as in js/b2b-rank. */
  function byCategory(feed, purchases, category) {
    const index = new Map();
    for (const b of feed.batches) if (b && typeof b.batch_id === 'string' && !index.has(b.batch_id)) index.set(b.batch_id, b);
    const mine = [], others = [];
    for (const p of purchases) {
      const b = p && typeof p.batchId === 'string' ? index.get(p.batchId) : undefined;
      (b && b.category === category ? mine : others).push(p);
    }
    return { mine, others };
  }

  /* --------------------------------------------------------------- views */

  /* 1st, 2nd, 3rd, 4th ... 11th, 12th, 13th, 21st. */
  const ordinal = k => {
    const t = k % 100, u = k % 10;
    return k + (t >= 11 && t <= 13 ? 'th' : u === 1 ? 'st' : u === 2 ? 'nd' : u === 3 ? 'rd' : 'th');
  };
  /* Where a scored card sits among the in-stock batches with a panel it was
     ranked with (since 2026-11-15): the label alone gave the top band on
     nearly every flower card (PARSER-HANDOFF s14, "How a flower score reads"). */
  const placeOf = (S, k, n) => (k === 1 ? fill(S.placeFirst, { n }) : fill(S.placeNth, { ord: ordinal(k), n }));

  /* When the batch's lab report was tested, else the day it is dated, else
     that it is unknown (2026-12-22). A recent test date is called fresh; an
     older one has no label (2026-12-23). Words only: the ranking never reads it. */
  function testedLine(S, b) {
    const tested = BAR.reportAge(b.tested_on), age = tested || BAR.reportAge(b.report_on);
    const line = node('p', 'nm-tested');
    if (!age) { line.textContent = S.testedUnknown; return line; }
    const date = `${S.months[age.month].slice(0, 3)} ${age.day}, ${age.year}`;
    line.textContent = fill(tested ? S.tested : S.reportDated, { date });
    if (tested && tested.fresh) line.append(' ', node('span', 'nm-fresh', S.fresh));
    return line;
  }

  function card(S, entry, k, n, compact) {
    const b = entry.batch;
    const li = node('li', 'nm-card');
    const name = node('h3', 'nm-name');
    const href = httpsUrl(b.product_url);
    if (href) { const a = node('a', null, b.name); a.href = href; name.append(a); }
    else name.textContent = b.name;
    if (compact) {
      const head = node('div', 'nm-head');
      head.append(name);
      if (b.brand) head.append(node('p', 'nm-brand', b.brand));
      if (!entry.unscored) head.append(testedLine(S, b));
      li.append(head);
    } else {
      li.append(name);
      if (b.brand) li.append(node('p', 'nm-brand', b.brand));
    }
    /* A compact row keeps the THC figure, worded as the full card words it,
       in a column of its own at the right, under the equalizer; CBD is left
       to the full card. */
    const aside = compact ? node('div', 'nm-aside') : null;
    if (entry.unscored) {
      li.append(node('p', 'nm-nopanel', S.noPanel));
    } else {
      const match = node('p', 'nm-match');
      match.dataset.band = entry.band;
      const place = placeOf(S, k, n);
      const seen = node('span', null, fill(S.matchLine, { label: entry.label, shown: entry.shown, place }));
      seen.setAttribute('aria-hidden', 'true');
      match.append(seen, node('span', 'nm-sr', fill(S.matchAria, { label: entry.label, shown: entry.shown, place })));
      li.append(match);
      if (compact) aside.append(miniProfile(b.terps)); else li.append(profile(b.terps));
    }
    if (compact) {
      const showCbd = isFigure(b.cbd_percent) && (b.cbd_percent >= CBD_SHOWN_AT || (isFigure(b.thc_percent) && b.cbd_percent > b.thc_percent));
      if (isFigure(b.thc_percent) || showCbd) {
        const facts = node('p', 'nm-facts nm-thc');
        if (isFigure(b.thc_percent)) facts.append(node('span', null, fill(S.thc, { value: b.thc_percent })));
        if (showCbd) facts.append(node('span', null, fill(S.cbd, { value: b.cbd_percent })));
        aside.append(facts);
      }
    }
    if (compact && aside.children.length) li.append(aside);
    /* THC and CBD as the store's catalog gives them: plain facts, never
       rounded. A missing THC figure is said; a missing CBD figure shows
       nothing (the owner, 2026-12-04). (The compact row is above.) */
    if (!compact) {
      const facts = node('p', 'nm-facts');
      facts.append(node('span', null, isFigure(b.thc_percent) ? fill(S.thc, { value: b.thc_percent }) : S.thcMissing));
      if (isFigure(b.cbd_percent)) facts.append(node('span', null, fill(S.cbd, { value: b.cbd_percent })));
      li.append(facts);
      if (!entry.unscored) li.append(testedLine(S, b));
    }
    return li;
  }

  /* entries: the cards shown; scoredTotal: how many in-stock batches with a
     panel they were ranked among, shown or not. A compact list
     holds all of them, those past the third hidden until the more button is pressed. */
  function cards(S, entries, label, scoredTotal, widget) {
    const compact = widget && widget._compact();
    const list = node('ul', compact ? 'nm-cards nm-list' : 'nm-cards');
    list.setAttribute('aria-label', label);
    if (compact) list.id = 'nm-list';
    let k = 0;
    entries.forEach((e, i) => {
      const li = card(S, e, e.unscored ? 0 : ++k, scoredTotal, compact);
      if (compact && i >= (widget._shown || COMPACT_N)) li.hidden = true;
      const a = li.querySelector('.nm-name a');
      if (a) LINKS.set(a, { productId: e.batch.product_id, batchId: e.batch.batch_id, position: i + 1 });
      list.append(li);
    });
    return list;
  }

  /* size="compact": under the list one quiet row - the more / fewer
     button, the how-this-works button, and the attribution - and the method note,
     folded until asked for. */
  function compactTail(S, widget, list, total) {
    const foot = node('div', 'nm-foot');
    const cap = Math.min(total, COMPACT_MAX);
    if (cap > COMPACT_N) {
      const shown = () => widget._shown || COMPACT_N;
      const more = node('button', 'nm-button nm-quiet nm-more', shown() >= cap ? S.showFewer : S.showMore);
      more.type = 'button';
      more.setAttribute('aria-expanded', String(shown() > COMPACT_N));
      more.setAttribute('aria-controls', list.id);
      more.addEventListener('click', () => {
        widget._shown = shown() >= cap ? COMPACT_N : Math.min(cap, shown() + COMPACT_N);
        [...list.children].forEach((li, i) => { li.hidden = i >= widget._shown; });
        more.textContent = widget._shown >= cap ? S.showFewer : S.showMore;
        more.setAttribute('aria-expanded', String(widget._shown > COMPACT_N));
      });
      foot.append(more);
    }
    const method = node('p', 'nm-method', S.method);
    method.id = 'nm-method';
    method.hidden = widget._howOpen !== true;
    const how = node('button', 'nm-button nm-quiet nm-how', S.howButton);
    how.type = 'button';
    how.setAttribute('aria-expanded', String(!method.hidden));
    how.setAttribute('aria-controls', method.id);
    how.addEventListener('click', () => {
      widget._howOpen = method.hidden;
      method.hidden = !method.hidden;
      how.setAttribute('aria-expanded', String(!method.hidden));
    });
    foot.append(how, node('p', 'nm-attribution', S.attribution));
    return [foot, method];
  }
  const scoredIn = list => list.filter(e => !e.unscored).length;

  const firstOf = (list, by) => {
    const seen = new Set();
    return list.filter(x => { const k = by(x); if (seen.has(k)) return false; seen.add(k); return true; });
  };

  /* What the rail's palate is made of: the batches it uses, each with its
     remove button; those taken out, each with its put-back button; and what
     it does not use. */
  function basis(S, widget, palate, category, others) {
    const used = palate.basis.used;
    const skipped = palate.basis.skipped;
    const removed = firstOf(skipped.filter(s => s.reason === RANK.REASONS.REMOVED), s => s.batchId);
    const panelLess = firstOf(skipped.filter(s => s.reason === RANK.REASONS.NO_READ || s.reason === RANK.REASONS.REFUSED), s => s.batchId);
    const otherCount = others.length + skipped.filter(s => ![RANK.REASONS.REMOVED, RANK.REASONS.NO_READ, RANK.REASONS.REFUSED].includes(s.reason)).length;
    if (!used.length && !removed.length && !panelLess.length && !otherCount) return null;

    /* Drawn again after every change, so it stays open if the shopper opened it. */
    const details = node('details', 'nm-basis');
    details.open = widget._basisOpen === true;
    details.addEventListener('toggle', () => { widget._basisOpen = details.open; });
    let summary;
    if (used.length) {
      const first = used.map(u => u.days[0]).sort()[0];
      const month = `${S.months[Number(first.slice(5, 7)) - 1]} ${first.slice(0, 4)}`;
      summary = fill(used.length === 1 ? S.basisOne : S.basisMany, { n: used.length, category: S.categories[category], month });
    } else summary = S.basisNone;
    const sum = node('summary');
    if (widget._compact() && used.length) {
      /* one line: the short wording is shown, the full sentence is read aloud */
      const short = node('span', 'nm-basis-short', fill(used.length === 1 ? S.basisShortOne : S.basisShortMany, { n: used.length, category: S.categories[category] }));
      short.setAttribute('aria-hidden', 'true');
      sum.append(short, node('span', 'nm-sr', summary));
    } else sum.textContent = summary;
    details.append(sum);

    const line = (b, text, button) => {
      const li = node('li', 'nm-basis-item');
      li.append(node('span', 'nm-basis-name', text));
      if (button) {
        const el = node('button', 'nm-button nm-quiet', button.text);
        el.type = 'button';
        el.dataset.batch = b.batch_id;
        el.dataset.action = button.action;
        el.setAttribute('aria-label', fill(button.aria, { name: b.name }));
        el.addEventListener('click', () => widget._palate(button.action, b.batch_id));
        li.append(el);
      }
      return li;
    };
    const named = b => (b.brand ? `${b.name} · ${b.brand}` : b.name);

    if (used.length) {
      const list = node('ul', 'nm-basis-list');
      used.forEach(u => list.append(line(u.batch, named(u.batch), { text: S.remove, aria: S.removeAria, action: 'remove' })));
      details.append(list);
    }
    if (removed.length) {
      details.append(node('p', 'nm-basis-title', S.removedTitle));
      const list = node('ul', 'nm-basis-list');
      removed.forEach(s => list.append(line(s.batch, named(s.batch), { text: S.putBack, aria: S.putBackAria, action: 'restore' })));
      details.append(list);
    }
    if (panelLess.length || otherCount) {
      details.append(node('p', 'nm-basis-title', S.notUsedTitle));
      const list = node('ul', 'nm-basis-list');
      panelLess.forEach(s => list.append(line(s.batch, fill(S.notUsedPanel, { name: s.batch.name }))));
      if (otherCount) list.append(line(null, fill(otherCount === 1 ? S.notUsedOthersOne : S.notUsedOthersMany, { n: otherCount })));
      details.append(list);
    }
    return details;
  }

  /* A section named by its own heading. */
  function section(cls, title, small) {
    const s = node('section', cls);
    const h = node('h2', small ? 'nm-title nm-small' : 'nm-title', title);
    h.id = `${cls}-title`;
    s.setAttribute('aria-labelledby', h.id);
    s.append(h);
    return s;
  }

  /* The rail: the in-stock batches of one category, closest to the palate
     made of the shopper's purchases in that category. */
  function railView(S, widget, feed, purchases, removed, category, routes) {
    const { mine, others } = byCategory(feed, purchases, category);
    const palate = RANK.palateFrom(feed, mine, removed);
    const ranked = RANK.rank(feed, palate, { category, routes });
    const compact = widget._compact();
    const s = section('nm-rail', S.railTitle, compact);
    let list = null;
    /* data-empty: which of the two empty messages, for nose:shown */
    if (!palate.basis.used.length) { s.dataset.empty = 'history'; s.append(node('p', 'nm-empty', S.railEmpty)); }
    else if (!ranked.length) { s.dataset.empty = 'stock'; s.append(node('p', 'nm-empty', S.railNone)); }
    else { list = cards(S, ranked.slice(0, compact ? COMPACT_MAX : RAIL_MAX), S.railTitle, scoredIn(ranked), widget); s.append(list); }
    const b = basis(S, widget, palate, category, others);
    if (compact) {
      if (list) s.append(...compactTail(S, widget, list, ranked.length));
      if (b) s.append(b);
      return s;
    }
    if (b) s.append(b);
    if (ranked.length) s.append(node('p', 'nm-method', S.method), node('p', 'nm-attribution', S.attribution));
    return s;
  }

  /* The sold-out panel: when the product the shopper buys most has no batch
     in stock, what is closest to its last batch. Nothing when it is in stock. */
  function soldOutView(S, widget, feed, purchases, removed, routes) {
    const found = RANK.soldOut(feed, purchases, { removed, routes });
    if (!found) return null;
    const title = fill(S.soldOutTitle, { name: found.batch.name });
    const compact = widget._compact();
    const s = section('nm-soldout', title, compact);
    if (!Object.keys(found.palate.vector).length) s.append(node('p', 'nm-empty', S.soldOutNoPanel));
    else if (!found.ranked.length) s.append(node('p', 'nm-empty', S.soldOutNone));
    else if (compact) {
      const list = cards(S, found.ranked.slice(0, COMPACT_MAX), title, scoredIn(found.ranked), widget);
      s.append(node('p', 'nm-lead', S.soldOutLead), list, ...compactTail(S, widget, list, found.ranked.length));
    }
    else {
      const list = cards(S, found.ranked.slice(0, RAIL_MAX), title, scoredIn(found.ranked));
      s.append(node('p', 'nm-lead', S.soldOutLead), list, node('p', 'nm-method', S.method), node('p', 'nm-attribution', S.attribution));
    }
    return s;
  }

  /* The vote, on order history: for a product the shopper bought and NOSE
     could score against the rest of their purchases in its category. One
     vote per product in this browser. The label and score it was matched at
     are shown only once the shopper has answered (since 2026-11-16): shown
     above the question, as they were, they told the shopper NOSE's answer
     before asking for theirs, and the votes exist to test that answer
     (PARSER-HANDOFF s14, "The vote asks before it tells"). */
  function voteView(S, feed, purchases, removed, product, key) {
    const listed = feed.batches.find(b => b && b.product_id === product);
    if (!listed) return null;
    const { mine } = byCategory(feed, purchases, listed.category);
    const v = RANK.voteScore(feed, mine, product, { removed });
    if (!v) return null;
    const s = node('section', 'nm-vote');
    const question = node('p', 'nm-question', S.voteQuestion);
    question.id = 'nm-vote-question';
    s.setAttribute('aria-labelledby', question.id);
    s.append(question);
    const matched = node('p', 'nm-lead', fill(S.voteMatched, { label: v.label, shown: v.shown }));
    const thanks = node('p', 'nm-thanks');
    thanks.setAttribute('role', 'status');
    if (readList(VOTED_KEY).includes(product)) {
      thanks.textContent = S.voteThanks;
      s.append(thanks, matched);
      return s;
    }
    const group = node('div', 'nm-vote-buttons');
    group.setAttribute('role', 'group');
    group.setAttribute('aria-labelledby', question.id);
    const buttons = [['up', S.voteUp], ['down', S.voteDown]].map(([vote, text]) => {
      const button = node('button', 'nm-button', text);
      button.type = 'button';
      button.dataset.vote = vote;
      button.setAttribute('aria-pressed', 'false');
      button.addEventListener('click', () => {
        /* b2b-vote's six fields, named one by one: nothing else rides along.
           A string body, so text/plain and no preflight; cors, so the
           store's Origin always goes; no cookie and no referrer, so neither
           the shopper's cookies nor the order page's address go with it; and
           kept alive if the shopper leaves the page at once. */
        const body = JSON.stringify({ key, candidate: v.payload.candidate, score: v.payload.score,
                                      band: v.payload.band, palateSize: v.payload.palateSize, vote });
        try {
          fetch(ORIGIN + VOTE_PATH, { method: 'POST', mode: 'cors', credentials: 'omit', referrerPolicy: 'no-referrer', keepalive: true, body })
            .catch(() => {});
        } catch (e) {}
        writeList(VOTED_KEY, readList(VOTED_KEY).concat([product]));
        buttons.forEach(b => { b.disabled = true; b.setAttribute('aria-pressed', String(b === button)); });
        thanks.textContent = S.voteThanks;
        s.append(matched);
      });
      return button;
    });
    group.append(...buttons);
    s.append(group, thanks);
    return s;
  }

  /* demand="on" (2026-12-22): under a rail, one question of its own - may this
     shopper's aroma mix be added to the store's weekly totals? Never taken
     from consent="granted", which was given for sorting the menu. The answer
     and the week last sent stay in this browser, as [answer, week]; where they
     cannot be kept nothing is asked, since once a week could not be held to. */
  const DEMAND_KEY = 'nose-matches-demand';
  function demandState() {
    try {
      window.localStorage.setItem(DEMAND_KEY + '-check', '1');
      window.localStorage.removeItem(DEMAND_KEY + '-check');
      const v = JSON.parse(window.localStorage.getItem(DEMAND_KEY) || '[]');
      return Array.isArray(v) ? v : [];
    } catch (e) { return null; }
  }
  const keepDemand = (answer, week) => { try { window.localStorage.setItem(DEMAND_KEY, JSON.stringify([answer, week || null])); return true; } catch (e) { return false; } };
  const thisWeek = () => { const d = new Date(); d.setUTCDate(d.getUTCDate() - (d.getUTCDay() + 6) % 7); return d.toISOString().slice(0, 10); };

  function demandView(S, feed, purchases, removed, key) {
    const mine = RANK.demand(feed, purchases, { removed });
    const first = demandState();
    if (!first || first[0] === 'no' || (!mine && first[0] !== 'yes')) return null;
    const box = node('section', 'nm-demand');
    box.setAttribute('aria-label', S.demandQuestion);
    const button = (text, act) => {
      const b = node('button', 'nm-button nm-quiet', text);
      b.type = 'button';
      b.addEventListener('click', act);
      return b;
    };
    /* The week is noted before anything goes: a reply that is lost costs one
       contribution, never adds a second. */
    const send = () => {
      const [answer, sent] = demandState() || [];
      const week = thisWeek();
      if (!mine || answer !== 'yes' || sent === week || !keepDemand('yes', week)) return;
      const body = JSON.stringify({ key, mix: BAR.tenths(BAR.familyShares(mine.vector)), close: mine.close, related: mine.related });
      try {
        fetch(ORIGIN + DEMAND_PATH, { method: 'POST', mode: 'cors', credentials: 'omit', referrerPolicy: 'no-referrer', body }).catch(() => {});
      } catch (e) {}
    };
    const answer = value => {
      const sent = (demandState() || [])[1];
      if (!keepDemand(value, sent)) return;
      draw(value);
      (box.querySelector('button') || box.firstChild).focus();
    };
    const draw = value => {
      if (value === 'yes') {
        send();
        box.replaceChildren(node('p', 'nm-note', S.demandOn), button(S.demandStop, () => answer('no')));
      } else if (value === 'no') {
        const off = node('p', 'nm-note', S.demandOff);
        off.tabIndex = -1;
        box.replaceChildren(off);
      } else {
        const group = node('div', 'nm-vote-buttons');
        group.append(button(S.demandYes, () => answer('yes')), button(S.demandNo, () => answer('no')));
        box.replaceChildren(node('p', 'nm-basis-title', S.demandQuestion), node('p', 'nm-note', S.demandNote), group);
      }
    };
    draw(first[0]);
    return box;
  }

  /* ------------------------------------------------------------ element */

  const LIVE = new Set();

  /* display="discreet": the launcher's own stylesheet, a
     constructable one (new CSSStyleSheet, replaceSync, adoptedStyleSheets), so
     it needs no <link> and no inline style - nothing is asked for from the
     network and a store's style-src is not asked to allow anything. Every
     colour is the host's own (currentColor, inherited font); --nl-bg is set
     from the page's ground by script, for the floating corner only. */
  const KB = ':focus-visible';
  const LAUNCHER_CSS = [
    ':host{display:block}',
    ':host([hidden]){display:none}',
    '[hidden]{display:none !important}',
    '*{box-sizing:border-box}',
    '.nl-btn{font:inherit;color:inherit;background:none;border:0;margin:0;padding:0;cursor:pointer;min-height:44px;min-width:44px;display:inline-flex;align-items:center;text-align:start;line-height:inherit;outline:none}',
    '.nl-face{display:inline-block}',
    '.nl-btn' + KB + ' .nl-face{outline:2px solid currentColor;outline-offset:2px}',
    '.nl-btn[data-kind=chip] .nl-face,.nl-btn[data-kind=close] .nl-face{border:1px solid currentColor;border-radius:999px;padding:3px 12px;font-size:.875em;line-height:1.4}',
    '.nl-btn[data-kind=chip] .nl-face::after,.nl-btn[data-kind=strip] .nl-face::after{content:"";display:inline-block;width:.4em;height:.4em;margin-inline-start:.55em;border-right:1.5px solid currentColor;border-bottom:1.5px solid currentColor;transform:translateY(-.15em) rotate(45deg)}',
    '.nl-btn[aria-expanded=true][data-kind=chip] .nl-face::after,.nl-btn[aria-expanded=true][data-kind=strip] .nl-face::after{transform:translateY(.1em) rotate(-135deg)}',
    '.nl-btn[data-kind=strip]{display:flex;width:100%;border-top:1px solid color-mix(in srgb,currentColor 25%,transparent);border-bottom:1px solid color-mix(in srgb,currentColor 25%,transparent)}',
    '.nl-btn[data-kind=strip] .nl-face{display:flex;width:100%;justify-content:space-between;align-items:center;font-size:.9375em}',
    '.nl-btn[data-kind=link] .nl-face{text-decoration:underline;text-underline-offset:.2em}',
    '.nl-btn[data-kind=corner]{position:fixed;right:16px;bottom:16px;z-index:2147483000}',
    '.nl-btn[data-kind=corner][aria-expanded=true]{display:none}',
    '.nl-btn[data-kind=corner] .nl-face{border:1px solid currentColor;border-radius:10px;padding:8px 14px;font-size:.9375em;background:var(--nl-bg,Canvas);box-shadow:0 2px 8px rgba(0,0,0,.25)}',
    '.nl-panel{display:block;margin-top:8px}',
    '.nl-panel{outline:none}',
    '.nl-panel' + KB + '{outline:2px solid currentColor;outline-offset:2px}',
    '.nl-panel[data-kind=corner]{position:fixed;z-index:2147483001;margin:0;padding:4px 12px 16px;overflow:auto;background:var(--nl-bg,Canvas);box-shadow:0 0 24px rgba(0,0,0,.3);left:0;right:0;bottom:0;max-height:85vh;border-top:1px solid currentColor;border-radius:12px 12px 0 0}',
    '@media (min-width:768px){.nl-panel[data-kind=corner]{left:auto;top:0;bottom:0;right:0;width:360px;max-height:none;border-top:0;border-left:1px solid currentColor;border-radius:0}}',
    '.nl-head{display:flex;justify-content:flex-end}'
  ].join('\n');

  class NoseMatches extends HTMLElement {
    static get observedAttributes() {
      return ['key', 'mode', 'category', 'routes', 'purchases', 'consent', 'group', 'product', 'strings', 'feed',
              'look', 'tailor', 'size', 'display', 'launcher', 'demand'];
    }
    constructor() {
      super();
      this._shadow = this.attachShadow({ mode: 'open' });
      this._view = node('div', 'nm');
      this._view.hidden = true;
      this._shadow.append(this._view);
      this._style = null;
      this._token = 0;
      this._queued = false;
      this._launchSheet = null; /* the discreet launcher's constructable sheet, and this instance's own (see _flush) */
      this._dynSheet = null;
      this._dyn = { view: '', launcher: '' };
      this._panel = null;       /* discreet: the launcher button and the panel holding the view */
      this._btn = null;
      this._opened = false;
      this._shown = COMPACT_N;  /* compact: rows shown, 3 then 6 */
      this._howOpen = false;    /* compact: the method note shown */
      this._told = new Set();   /* the modes nose:shown has been fired for */
      this._mode = null;        /* the mode of what is drawn */
      const linkUsed = e => {
        if (e.type === 'auxclick' && e.button !== 1) return;   /* the right button follows no link */
        const a = e.target.closest ? e.target.closest('a') : null;
        const link = a && LINKS.get(a);
        if (link) this._tell('nose:product-click', { mode: this._mode, ...link });
      };
      this._view.addEventListener('click', linkUsed);
      this._view.addEventListener('auxclick', linkUsed);
      this._onKey = e => {
        if (e.key !== 'Escape' || !this._opened) return;
        if (this._kind() === 'corner' || e.composedPath().includes(this)) this._close(true);
      };
    }
    connectedCallback() {
      LIVE.add(this);
      /* a panel the page moved while open: disconnecting took the listener */
      if (this._opened) document.addEventListener('keydown', this._onKey);
      this._schedule();
    }
    disconnectedCallback() { LIVE.delete(this); dropDesks(this._view); document.removeEventListener('keydown', this._onKey); }
    attributeChangedCallback() { this._schedule(); }

    /* size: compact is explicit; look="native" with no size is compact too;
       size="full" is the full cards. A vote prompt has no size. */
    _compact() {
      if ((this.getAttribute('mode') || 'rail') === 'vote') return false;
      const size = this.getAttribute('size');
      return size === 'compact' || (size !== 'full' && this._native());
    }
    /* display="discreet" applies to the rail and the sold-out panel, not to a vote prompt. */
    _discreet() { return this.getAttribute('display') === 'discreet' && (this.getAttribute('mode') || 'rail') !== 'vote'; }
    _native() { return this.getAttribute('look') === 'native'; }
    _kind() { const k = this.getAttribute('launcher'); return LAUNCHERS.includes(k) ? k : 'chip'; }

    _schedule() {
      if (this._queued) return;
      this._queued = true;
      queueMicrotask(() => { this._queued = false; this._render(); });
    }

    /* The view's class and its own custom properties, set through the CSSOM
       (a store's CSP allows that): native look, compact size, and - in a
       native look - what resolveLook() found. The stylesheet reads only these. */
    _paint() {
      const v = this._view, native = this._native();
      v.className = 'nm' + (native ? ' nm-native' : '') + (this._compact() ? ' nm-compact' : '');
      this._dyn.view = '';
      if (!native) { this._flush(); return; }
      const l = resolveLook(this, true);
      let d = decl('color', l.text);
      if (l.dark) v.classList.add('nm-ondark');
      if (l.accent) { d += decl('--nmi-accent', l.accent) + decl('--nmi-on-accent', l.onAccent); v.classList.add('nm-accented'); }
      if (l.surface) { d += decl('--nmi-surface', l.surface); v.classList.add('nm-surfaced'); }
      d += decl('--nmi-fresh', l.fresh);
      d += decl('--nmi-radius', l.radius) + decl('--nmi-gap', l.gap);
      this._dyn.view = d ? '.nm.nm-native{' + d + '}' : '';
      this._flush();
    }

    /* The widget's sheets, adopted into its shadow root: the discreet
       launcher's, then one of this instance's own that holds the colours and
       lengths the contrast code and the allow-list resolved (see decl()). No
       inline style is ever written. Where the browser has no constructable
       sheets the page's own colours simply stand. */
    _flush() {
      const list = [];
      if (this._launchSheet) list.push(this._launchSheet);
      const text = this._dyn.view + this._dyn.launcher;
      if (text) {
        try {
          if (!this._dynSheet) this._dynSheet = new CSSStyleSheet();
          this._dynSheet.replaceSync(text);
          list.push(this._dynSheet);
        } catch (e) {}
      }
      if ('adoptedStyleSheets' in this._shadow && (list.length || this._shadow.adoptedStyleSheets.length)) this._shadow.adoptedStyleSheets = list;
    }

    _show(content) {
      dropDesks(this._view);
      if (!content) { this._view.replaceChildren(); return; }
      if (!this._style) {
        /* Linked on the first thing shown, so a widget that shows nothing
           loads nothing. The view waits for it, so it never flashes
           unstyled - and shows anyway if the stylesheet cannot load. */
        const link = document.createElement('link');
        link.rel = 'stylesheet';
        link.referrerPolicy = 'no-referrer';
        /* A release's stylesheet is checked by its hash, which only a CORS
           request can be: the release's reply allows any origin. */
        if (STYLESHEET_INTEGRITY) { link.integrity = STYLESHEET_INTEGRITY; link.crossOrigin = 'anonymous'; }
        link.href = new URL(STYLESHEET, ORIGIN).href;
        const ready = () => { this._view.hidden = false; };
        link.addEventListener('load', ready, { once: true });
        link.addEventListener('error', ready, { once: true });
        /* first in the shadow root: the view may sit inside the discreet panel */
        this._shadow.insertBefore(link, this._shadow.firstChild);
        this._style = link;
        if (!this._native()) askFonts();   /* a native look fetches no fonts */
      }
      this._paint();
      this._view.replaceChildren(content);
    }

    /* ---- the discreet launcher ---------------------------- */

    /* The shell around the view when display="discreet": a button and a
       panel; and the shell taken away again for display="inline". */
    _shell(discreet, S) {
      if (!discreet) {
        if (!this._panel) return;
        this._opened = false;
        document.removeEventListener('keydown', this._onKey);
        this._shadow.append(this._view);
        this._btn.remove(); this._panel.remove();
        this._btn = this._panel = null;
        this._launchSheet = null;
        this._dyn.launcher = '';
        this._flush();
        return;
      }
      if (!this._panel) {
        if (typeof CSSStyleSheet === 'function' && 'adoptedStyleSheets' in this._shadow) {
          try { const sheet = new CSSStyleSheet(); sheet.replaceSync(LAUNCHER_CSS); this._launchSheet = sheet; } catch (e) {}
        }
        const btn = node('button', 'nl-btn');
        btn.type = 'button';
        btn.append(node('span', 'nl-face'));
        btn.setAttribute('aria-expanded', 'false');
        btn.setAttribute('aria-controls', 'nl-panel');
        btn.addEventListener('click', () => (this._opened ? this._close(true) : this._open()));
        const panel = node('div', 'nl-panel');
        panel.id = 'nl-panel';
        panel.tabIndex = -1;
        panel.hidden = true;
        panel.append(this._view);
        this._shadow.append(btn, panel);
        this._btn = btn; this._panel = panel;
      }
      const kind = this._kind();
      this._btn.dataset.kind = kind;
      this._panel.dataset.kind = kind;
      this._btn.firstChild.textContent = S.launcherLabel;
      this._panel.setAttribute('aria-label', S.launcherLabel);
      this._panel.setAttribute('role', kind === 'corner' ? 'dialog' : 'region');
      this._panel.querySelectorAll('.nl-head').forEach(h => h.remove());
      if (kind === 'corner') {
        const head = node('div', 'nl-head');
        const close = node('button', 'nl-btn');
        close.type = 'button';
        close.dataset.kind = 'close';
        close.append(node('span', 'nl-face', S.close));
        close.addEventListener('click', () => this._close(true));
        head.append(close);
        this._panel.prepend(head);
      }
      /* The launcher reads like the store's own text: its colour and font
         are the host's; script only steps in if that text is not readable on
         the page's ground, and gives the corner button a ground to stand on. */
      const l = resolveLook(this, false);
      const d = decl('color', l.text) + decl('--nl-bg', l.bg);
      this._dyn.launcher = d ? '.nl-btn[aria-expanded],.nl-panel{' + d + '}' : '';
      this._flush();
    }
    _open() {
      if (this._opened) return;
      this._opened = true;
      this._btn.setAttribute('aria-expanded', 'true');
      this._panel.hidden = false;
      document.addEventListener('keydown', this._onKey);
      this._render();
      this._panel.focus();
      if (this.getAttribute('consent') === 'granted' && this.getAttribute('group') !== 'control') {
        this._tell('nose:opened', { mode: this.getAttribute('mode') || 'rail' });
      }
    }
    _close(returnFocus) {
      if (!this._opened) return;
      this._opened = false;
      this._token++;
      document.removeEventListener('keydown', this._onKey);
      this._btn.setAttribute('aria-expanded', 'false');
      this._panel.hidden = true;
      dropDesks(this._view);
      this._view.replaceChildren();
      if (returnFocus) this._btn.focus();
    }
    /* Nothing to show (a wrong attribute, a denied shopper, a feed that did not
       come): the launcher goes too, so a shopper is never offered an empty panel. */
    _none() {
      if (this._opened) { this._opened = false; document.removeEventListener('keydown', this._onKey); }
      if (this._panel) { this._btn.hidden = true; this._panel.hidden = true; this._btn.setAttribute('aria-expanded', 'false'); }
      this._show(null);
    }
    _launcherOnly() {
      this._btn.hidden = false;
      this._panel.hidden = true;
      this._show(null);
    }

    _strings() { return this.getAttribute('strings') === 'florida' ? STRINGS.florida : STRINGS.default; }

    async _render() {
      const token = ++this._token;
      const S = this._strings();
      const discreet = this._discreet();
      this._shell(discreet, S);
      if (discreet && this._btn) this._btn.hidden = false;
      if (this.getAttribute('group') === 'control') { this._none(); return; }
      const consent = this.getAttribute('consent');
      if (consent === 'denied') { this._none(); return; }
      /* no address of its own (the script's text placed in the page): say so */
      if (!ORIGIN) { this._none(); quiet(); return; }
      if (consent !== 'granted') {
        if (discreet && !this._opened) { this._launcherOnly(); return; }
        this._show(this._consentView(S)); return;
      }

      /* Everything the mode needs, checked before anything is fetched. */
      const mode = this.getAttribute('mode') || 'rail';
      const key = this.getAttribute('key');
      const category = this.getAttribute('category');
      const product = this.getAttribute('product');
      const routes = mode === 'vote' ? [] : json(this.getAttribute('routes'));
      const url = MODES.includes(mode) && PUBLIC_KEY.test(key || '') ? feedUrl(this) : null;
      if (!url || !Array.isArray(routes) || (mode === 'rail' && !CATEGORIES.includes(category))
          || (mode === 'vote' && !product)) {
        this._none(); quiet(); return;
      }
      /* Discreet and not yet opened: the launcher and nothing else. No feed,
         no stylesheet, no font - until the shopper opens it. */
      if (discreet && !this._opened) { this._launcherOnly(); return; }
      const given = json(this.getAttribute('purchases'));
      const purchases = Array.isArray(given) ? given : [];
      const removed = readList(REMOVED_KEY);

      const feed = await loadFeed(url);
      if (token !== this._token) return;
      if (!feed) { this._none(); quiet(); return; }
      const content = mode === 'rail' ? railView(S, this, feed, purchases, removed, category, routes)
        : mode === 'sold-out' ? soldOutView(S, this, feed, purchases, removed, routes)
        : voteView(S, feed, purchases, removed, product, key);
      if (!content) { this._none(); return; }
      /* never from the demo's feed file: its store is made up */
      if (mode === 'rail' && this.getAttribute('demand') === 'on' && !this.hasAttribute('feed') && content.querySelector('li.nm-card')) {
        const ask = demandView(S, feed, purchases, removed, key);
        if (ask) content.append(ask);
      }
      this._show(content);
      this._mode = mode;
      const count = mode === 'vote' ? 1 : content.querySelectorAll('li.nm-card').length;
      if ((count || mode === 'rail') && this.isConnected && !this._told.has(mode)) {
        this._told.add(mode);
        const scored = mode === 'vote' ? 1 : content.querySelectorAll('li.nm-card .nm-match').length;
        this._tell('nose:shown', count ? { mode, count, scored } : { mode, count, scored, empty: content.dataset.empty });
      }
      /* After a remove or a put-back, the button that undoes it is the
         active one, so the keyboard keeps its place. */
      const f = this._landOn;
      this._landOn = null;
      if (f) {
        const button = [...this._view.querySelectorAll('button[data-batch]')].find(b => b.dataset.batch === f.batchId && b.dataset.action === f.action);
        if (button) button.focus();
      }
    }

    /* To the store's page and nowhere else. */
    _tell(type, detail) {
      this.dispatchEvent(new CustomEvent(type, { bubbles: true, composed: true, detail }));
    }

    _consentView(S) {
      const wrap = node('div', 'nm-consent');
      const button = node('button', 'nm-button nm-primary', S.consentButton);
      button.type = 'button';
      const note = node('p', 'nm-note', S.consentNote);
      note.id = 'nm-consent-note';
      button.setAttribute('aria-describedby', note.id);
      button.addEventListener('click', () => {
        this.dispatchEvent(new CustomEvent('nose:consent', { bubbles: true, composed: true, detail: { consent: 'granted' } }));
      });
      wrap.append(button, note);
      return wrap;
    }

    /* A batch out of the palate, or back in it: kept here, told to the page,
       and every widget on the page drawn again. */
    _palate(action, batchId) {
      const now = readList(REMOVED_KEY).filter(id => id !== batchId);
      if (action === 'remove') now.push(batchId);
      writeList(REMOVED_KEY, now);
      const type = action === 'remove' ? 'nose:palate-removed' : 'nose:palate-restored';
      this.dispatchEvent(new CustomEvent(type, { bubbles: true, composed: true, detail: { batchId, removed: now.slice() } }));
      this._landOn = { batchId, action: action === 'remove' ? 'restore' : 'remove' };
      LIVE.forEach(w => w._schedule());
    }
  }

  if (!window.customElements.get('nose-matches')) window.customElements.define('nose-matches', NoseMatches);
})();
