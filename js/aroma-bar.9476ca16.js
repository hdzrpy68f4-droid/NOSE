/* NOSE - the aroma bar. ONE copy, for the app and the dispensary widget.
 *
 * The six aroma families, a profile's share in each, and the bar that shows
 * them, an equalizer like the NOSE mark since 2026-12-28: one upright level per
 * family, its height the family's share, its colour the family's, role="img" with the whole profile in its aria-label. The app
 * (js/nose.*.js, on / and /app) and the dispensary widget
 * (js/b2b-widget.*.js) both draw it with this file, so a jar's bar in a
 * store's widget is the bar NOSE shows for it. Never copy any of it
 * elsewhere. PARSER-HANDOFF s14, "The widget".
 *
 * Moved verbatim from js/nose.593b2c1b.js on 2026-10-08:
 *
 *   FAMILIES        the six families, in their fixed order: label, colour,
 *                   and the app's family-card copy and images
 *   FAMILY_ORDER    their keys, in that order
 *   familyShares()  a profile as shares of the six families - normalize()
 *                   first, so the bar shows shape, never loudness
 *   renderBar()     the bar, drawn into an element or the element of an id
 *   tenths()        six shares as whole tenths of a percent, 1000 in all
 *   createDesk()    the equalizer on a canvas (from js/hero, 2026-11-18)
 *   FRESH_REPORT_DAYS and reportAge(): when a test date counts as fresh
 *                   (2026-12-22) - words beside a jar, never its score
 *
 * FAMILIES' color and text copy css/tokens.css, which a store's page - where
 * the widget runs this file too - does not load; test/colour-tokens-test.js
 * fails unless they are equal. Five of its inks, all but citrus's, became the
 * tokens' on 2026-10-15 (PARSER-HANDOFF s13, "One home for the family colours").
 *
 * It holds no maths: normalize() and TERPENES come from NoseMatch,
 * js/match-math.<hash>.js. Loaded as a classic script after js/match-math in
 * a page (sets window.NoseBar; build.sh fails a page that loads this before
 * js/match-math, or js/nose or js/b2b-widget before this), and by require()
 * in Node (module.exports), where it takes the maths through
 * scripts/lib/match.js. build.sh fingerprints it: js/aroma-bar.<hash>.js.
 * Aroma and flavour only.
 */
(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module && module.exports) module.exports = factory(require('../scripts/lib/match.js').load());
  else root.NoseBar = factory(root.NoseMatch);
})(typeof self !== 'undefined' ? self : this, function (M) {
  'use strict';
  if (!M || typeof M.normalize !== 'function' || !M.TERPENES) {
    throw new Error('NoseBar needs js/match-math loaded before it (window.NoseMatch)');
  }
  const { TERPENES, normalize } = M;

    const FAMILIES = {
      citrus:{label:'Citrus',color:'#D19412',text:'#654700',description:'Lemon peel, orange zest, grapefruit and bright pith.',compounds:['Limonene'],image:'/images/families/citrus.jpg',width:620,height:465,alt:'Lemon peel spirals, a halved orange and juniper berries on a warm gold surface.'},
      earthy:{label:'Earthy',color:'#9C6B3F',text:'#5C3B20',description:'Damp earth, clove, musk and mossy wood.',compounds:['Myrcene'],image:'/images/families/earthy.jpg',width:620,height:496,alt:'Cloves, a mango slice, moss-covered bark and thyme on dark brown.'},
      spice:{label:'Spice',color:'#C25B2E',text:'#7E3417',description:'Black pepper, dry spice, wood and warm bite.',compounds:['β-Caryophyllene','α-Humulene'],image:'/images/families/spice.jpg',width:620,height:496,alt:'Cracked black peppercorns, whole cloves and split wood on burnt orange.'},
      pine:{label:'Pine',color:'#3E7A54',text:'#2A5439',description:'Pine needle, rosemary, fir and resinous green notes.',compounds:['α-Pinene','β-Pinene','Fenchol','Camphene'],image:'/images/families/pine.jpg',width:620,height:413,alt:'A pine sprig, rosemary stems and a fir cone on deep forest green.'},
      floral:{label:'Floral',color:'#8A6BBE',text:'#4E3878',description:'Lavender, rose, chamomile and soft perfumed spice.',compounds:['Linalool','α-Bisabolol','α-Terpineol','Nerolidol'],image:'/images/families/floral.jpg',width:620,height:620,alt:'A lavender stem, a rose and coriander seed on muted violet.'},
      herbal:{label:'Herbal',color:'#4E8D99',text:'#2C565E',description:'Fresh herbs, apple skin, tea tree and airy green notes.',compounds:['Terpinolene','Ocimene'],image:'/images/families/herbal.jpg',width:620,height:620,alt:'Fresh basil, a green apple slice and loose green tea on teal.'}
    };
    const FAMILY_ORDER = Object.keys(FAMILIES);

    /* The website's own look (2026-12-30): the families lit for a near-black
       screen, and the order their colours make a spectrum in - yellow, orange,
       red, purple, cyan, green. Copies css/tokens' --<family>-lit, held equal by
       test/colour-tokens-test.js. renderBar() and createDesk() use them only
       when asked to; the widget never asks, so a store's cards keep FAMILIES'
       colours and order. */
    const LIT = Object.freeze({citrus:'#FFD34E',earthy:'#FF9B35',spice:'#FF5C49',pine:'#00D69A',floral:'#9B62FF',herbal:'#00C9E8'});
    const SPECTRUM = Object.freeze(['citrus','earthy','spice','floral','herbal','pine']);

    function familyShares(values){ const normalized=normalize(values); const out=Object.fromEntries(FAMILY_ORDER.map(key=>[key,0])); Object.entries(normalized).forEach(([key,value])=>{ if(TERPENES[key]) out[TERPENES[key].family]+=value; }); return out; }

    /* Shares as whole tenths of a percent that add to exactly 1000: each
       rounded down, then one more to the largest remainders, a tie in family
       order. What the dispensary widget sends once a shopper agrees. */
    function tenths(shares){
      const rows=FAMILY_ORDER.map((key,i)=>{ const x=shares[key]*1000; return {key,i,n:Math.floor(x),rest:x-Math.floor(x)}; });
      const left=1000-rows.reduce((sum,r)=>sum+r.n,0);
      [...rows].sort((a,b)=>(b.rest-a.rest)||(a.i-b.i)).slice(0,left).forEach(r=>{ r.n+=1; });
      return Object.fromEntries(rows.map(r=>[r.key,r.n]));
    }

    /* What a desk says aloud: the words renderBar() gives its bar, below;
       b2b-widget-test holds the two equal. */
    function profileLabel(shares){ return `Aroma profile: ${FAMILY_ORDER.filter(key=>shares[key]>.001).map(key=>`${FAMILIES[key].label} ${Math.round(shares[key]*100)}%`).join(', ') || 'no values'}`; }

    /* The share that fills a level: the desk's own 60% (js/nose, js/b2b-widget).
       A profile with a larger share is drawn against that share instead, so
       nothing is cut off and its levels keep their true proportions. */
    const BAR_FULL=.6;

    function renderBar(target,values,lit){
      const element=typeof target==='string' ? document.getElementById(target) : target;
      const shares=familyShares(values);
      const description=FAMILY_ORDER.filter(key=>shares[key]>.001).map(key=>`${FAMILIES[key].label} ${Math.round(shares[key]*100)}%`).join(', ');
      const bar=document.createElement('div');
      bar.className='profile-bar';
      bar.setAttribute('role','img');
      bar.setAttribute('aria-label',`Aroma profile: ${description || 'no values'}`);
      const full=Math.max(BAR_FULL,...FAMILY_ORDER.map(key=>shares[key]));
      (lit?SPECTRUM:FAMILY_ORDER).forEach(key=>{
        const share=shares[key];
        const segment=document.createElement('div');
        segment.className='profile-segment';
        if(share>0) segment.title=`${FAMILIES[key].label} ${Math.round(share*100)}%`;
        const track=document.createElement('div');
        track.className='profile-track';
        track.style.color=lit?LIT[key]:FAMILIES[key].color;
        const level=document.createElement('div');
        level.className='profile-level';
        level.style.height=`${(share/full*100).toFixed(2)}%`;
        track.append(level);
        const label=document.createElement('span');
        label.textContent=FAMILIES[key].label;
        segment.append(track,label);
        bar.append(segment);
      });
      element.replaceChildren(bar);
    }

    /* ---- the desk (the equalizer), moved from js/hero on 2026-11-18 -------
       createDesk(canvas, still) draws six channels, one per family in FAMILY_ORDER,
       with no gap between them, and returns { set(levels, full), resize }: six
       numbers in that order and the value that lights a whole column. Each
       column drifts around its level on two slow sines and travels to a new
       level on the next set(). Its fills are FAMILIES' colours. Motion stops
       for prefers-reduced-motion, and always with still set; it pauses while a desk is off screen or the
       tab is hidden. A third argument asks for the website's look: { lit: true }
       for LIT's colours in SPECTRUM order (set() still takes FAMILY_ORDER's),
       rounded segments and one sweep of colour, each family's own at the middle
       of its channel; with it cols and wide (columns to a family on a phone and
       on a desktop), cell and gap (px). The opening screen's desk adds tilt
       (how far the ground climbs to the right, as a part of the width), mirror
       (a matte reflection, and no unlit segments), floor (the part of the
       height the reflection gets) and bleed (the canvas hangs out of its box
       at both sides, by a negative left, and only the glow goes there). Drawn by the app, the home page and the widget; in Node
       it is defined, never called. DESIGN.md, "The desk". */
    const createDesk = (function () {
  var FILLS = FAMILY_ORDER.map(function (k) { return FAMILIES[k].color; });
  var SWING = 0.34;   /* how far a column drifts from its level */
  var reducedMotion = typeof window !== 'undefined' && !!window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var RGB = FILLS.map(function (h) { return [parseInt(h.slice(1,3),16), parseInt(h.slice(3,5),16), parseInt(h.slice(5,7),16)]; });
  function mix(a, t) { return 'rgb(' + a.map(function (v) { return Math.round(v + (255 - v) * t); }).join(',') + ')'; }
  function tint(a, al) { return 'rgba(' + a.join(',') + ',' + al + ')'; }

  var LIT_RGB = SPECTRUM.map(function (k) { var h = LIT[k]; return [parseInt(h.slice(1,3),16), parseInt(h.slice(3,5),16), parseInt(h.slice(5,7),16)]; });
  var SEAT = SPECTRUM.map(function (k) { return FAMILY_ORDER.indexOf(k); });   /* the lit look's channels, as places in FAMILY_ORDER */
  function blend(a, b, t) { return a.map(function (v, i) { return Math.round(v + (b[i] - v) * t); }); }

  function create(canvas, still, look) {
    look = look || {};
    var bright = !!look.lit;   /* not "lit": draw() below has its own, the lit heights */
    var reduce = reducedMotion || !!still;   /* still: drawn at its levels, never moving (the widget's cards) */
    var ctx = canvas.getContext && canvas.getContext('2d');
    if (!ctx) return null;
    var W = 0, H = 0, floor = 0, side = 0, dpr = 1, cols = [], peaks = [], cur = [0,0,0,0,0,0], tgt = cur.slice(), scale = 1;
    var raf = 0, last = 0, seen = true, moved = false;
    var glass = null, glow = null, sheets = null, sheetFits = '', shown = '';   /* the lit look's */

    function resize() {
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      W = canvas.clientWidth; H = canvas.clientHeight;
      if (!W || !H) return;
      floor = bright ? Math.round(H * (look.floor || 0)) : 0;
      side = look.bleed ? Math.max(0, -canvas.offsetLeft) : 0;   /* room at each side for the glow, as the stylesheet gives it now */
      canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0); shown = '';
      var n = 6 * (W < 560 ? look.cols || 4 : look.wide || 8);
      if (cols.length !== n) {
        cols = []; peaks = [];
        for (var i = 0; i < n; i++) {
          cols.push({ p: Math.random() * 6.28, a: (.14 + Math.random() * .22) * 3.2, b: (.26 + Math.random() * .30) * 3.2 });
          peaks.push(0);
        }
      }
      draw(performance.now() / 1000);
    }

    function level(i, g, t) {
      var c = cols[i], w = reduce ? 1 : 1 + (Math.sin(t * c.a + c.p) * .55 + Math.sin(t * c.b + c.p * 1.7) * .45) * SWING;
      return Math.max(0, Math.min(1, cur[g] / scale * w));
    }

    /* the colour at u, from 0 to 1 across the desk: each family's own at the
       middle of its channel, and an even fade from there to the next one's */
    function hue(u) {
      var at = Math.max(0, Math.min(5, u * 6 - .5)), g = Math.min(4, Math.floor(at));
      return blend(LIT_RGB[g], LIT_RGB[g + 1], at - g);
    }
    function drawLit(t) {
      var wide = W - 2 * side;
      var small = W < 560, n = cols.length, gap = look.gap || (small ? 3 : 5), bW = (wide - gap * (n - 1)) / n;
      var cell = look.cell || (small ? 6 : 9), vGap = small && !look.mirror ? 2 : 3, step = cell + vGap;
      var base = H - floor, tall = Math.ceil(base * dpr), rows = Math.max(1, Math.floor((base + vGap) / step)), i, x, k, h, now = '';
      for (i = 0; i < n; i++) now += (cols[i].on = Math.round(level(i, SEAT[Math.floor(i * 6 / n)], t) * rows)) + ' ';
      if (now === shown) return;   /* no segment has changed since the last frame */
      shown = now;
      /* the angle: the ground climbs to the right, and the far end is a little
         smaller. Only heights lean, so a column stays over its label, and every
         column keeps the same number of rows. */
      var less = look.tilt ? .1 : 0, rise = Math.min((look.tilt || 0) * wide, less * base);
      function ground(px) { return base - rise * px / wide; }
      function size(px) { return 1 - less * px / wide; }

      /* Every segment is painted once for a size, on three sheets: lit, as the
         top of its column, and unlit. A frame copies the rows it needs. */
      function paint() {
        var c = document.createElement('canvas'), g = c.getContext('2d'), r = Math.min(2.5, cell / 3, bW / 3), sheet, row, up;
        c.width = canvas.width; c.height = 3 * tall;
        var sweep = g.createLinearGradient(side, 0, side + wide, 0), shade = g.createLinearGradient(0, base, 0, base * .35);
        LIT_RGB.forEach(function (rgb, f) { sweep.addColorStop((f + .5) / 6, tint(rgb, 1)); });
        shade.addColorStop(0, 'rgba(5,7,8,.13)'); shade.addColorStop(1, 'rgba(5,7,8,0)');   /* a little deeper toward the ground */
        function fill(style, alpha) { g.globalAlpha = alpha; g.fillStyle = style; g.fill(); }
        for (sheet = 0; sheet < 3; sheet++) {
          g.beginPath();
          for (i = 0; i < n; i++) for (row = 0; row < rows; row++) {
            x = i * (bW + gap); up = row * step;
            g.setTransform(dpr, dpr * (less * up - rise) / wide, 0, dpr * size(x + bW / 2), dpr * (side + x), dpr * (ground(x) - up * size(x)) + sheet * tall);
            if (g.roundRect) g.roundRect(0, -cell, bW, cell, r); else g.rect(0, -cell, bW, cell);
          }
          g.setTransform(dpr, 0, 0, dpr, 0, sheet * tall);
          fill(sweep, sheet < 2 ? 1 : look.mirror ? 0 : .085);
          if (sheet < 2) fill(shade, 1);
          if (sheet === 1) fill('#fff', look.mirror ? .1 : .42);
        }
        return c;
      }
      var fits = [W, H, side, dpr].join();
      if (fits !== sheetFits) { sheets = paint(); sheetFits = fits; }

      /* The glow, the halo and the mirror, has no fine detail: it is drawn at a
         quarter of the size and scaled up in one go, which a phone can do on
         every frame. */
      var Q = 4, soft = glow || (glow = document.createElement('canvas')), q = soft.getContext('2d');
      if (soft.width !== Math.ceil(W / Q) || soft.height !== Math.ceil(H / Q)) { soft.width = Math.ceil(W / Q); soft.height = Math.ceil(H / Q); }
      q.setTransform(1, 0, 0, 1, 0, 0); q.clearRect(0, 0, soft.width, soft.height); q.scale(1 / Q, 1 / Q);
      if (look.mirror) mirror(q, wide, n, step, rise, base);
      q.save();   /* the halo: drawn off the canvas, so only its shadow lands */
      q.shadowOffsetX = 20000 / Q; q.shadowBlur = (small ? 18 : 34) / Q; q.fillStyle = '#000';
      for (i = 0; i < n; i++) {
        if (!cols[i].on) continue;
        x = i * (bW + gap); k = x + bW / 2; h = (cols[i].on * step - vGap) * size(k);
        q.shadowColor = tint(hue((i + .5) / n), .5);
        q.fillRect(side + x - 20000, ground(k) - h, bW, h);
      }
      q.restore();
      ctx.clearRect(0, 0, W, H);
      if (look.mirror) {   /* the near edge of the glass */
        var edge = ctx.createLinearGradient(0, 0, W, 0);
        edge.addColorStop(0, 'rgba(255,255,255,0)'); edge.addColorStop(.12, 'rgba(255,255,255,.2)'); edge.addColorStop(.8, 'rgba(255,255,255,.12)'); edge.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.save(); ctx.transform(1, -rise / wide, 0, 1, 0, base + rise * side / wide);
        ctx.fillStyle = edge; ctx.fillRect(0, 2.5, W, 1); ctx.restore();
      }
      ctx.drawImage(soft, 0, 0, soft.width * Q, soft.height * Q);
      ctx.save();   /* the segments, copied pixel for pixel: a cut falls in the gap above its row */
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      function cut(row) { return row <= 0 ? tall : Math.max(0, Math.round((ground(k) - (row * step - vGap / 2) * size(k)) * dpr)); }
      function copy(sheet, top, end) { if (end > top) ctx.drawImage(sheets, x, sheet * tall + top, h, end - top, x, top, h, end - top); }
      for (i = 0; i < n; i++) {
        k = i * (bW + gap) + bW / 2;
        x = Math.max(0, Math.round((side + k - (bW + gap) / 2) * dpr)); h = Math.min(canvas.width, Math.round((side + k + (bW + gap) / 2) * dpr)) - x;
        copy(0, cut(cols[i].on - 1), tall); copy(1, cut(cols[i].on), cut(cols[i].on - 1)); if (!look.mirror) copy(2, 0, cut(cols[i].on));
      }
      ctx.restore();
    }
    /* A matte mirror: one soft streak under each column, as tall as the column
       up to the depth of the floor. Drawn very small and scaled up, which is the
       blur (canvas filters are missing from older Safari). */
    function mirror(to, wide, n, step, rise, base) {
      var PER = 4, m = glass || (glass = document.createElement('canvas')), g = m.getContext('2d'), one = wide / n, i, deep, wash;
      if (m.width !== (n + 2) * PER) { m.width = (n + 2) * PER; m.height = 32; }
      g.clearRect(0, 0, m.width, m.height);
      for (i = 0; i < n; i++) {
        if (!cols[i].on) continue;
        deep = Math.min(1, cols[i].on * step * 1.1 / floor) * m.height;
        wash = g.createLinearGradient(0, 0, 0, deep);
        [[0, .66], [.15, .46], [.5, .2], [1, 0]].forEach(function (p) { wash.addColorStop(p[0], tint(hue((i + .5) / n), p[1])); });
        g.fillStyle = wash; g.fillRect((i + 1) * PER + .15, 0, PER - .3, deep);
      }
      to.save();
      to.transform(1, -rise / wide, 0, 1, side, base);
      to.drawImage(m, -one, 3, wide + 2 * one, floor - 3);
      to.restore();
    }

    function draw(t) {
      if (!W || !H || !cols.length) return;
      if (bright) return drawLit(t);
      ctx.clearRect(0, 0, W, H);
      var per = cols.length / 6, gap = W < 560 ? 2 : 3, bW = (W - gap * (cols.length - 1)) / cols.length;
      var cell = W < 560 ? 4 : 5, vGap = 2, rows = Math.floor(H / (cell + vGap));
      var i, g, x, lit = [];
      for (i = 0; i < cols.length; i++) lit.push(Math.round(level(i, Math.floor(i / per), t) * rows));

      /* pass 1: halos only - each rect is drawn off the canvas and only its shadow lands */
      ctx.save();
      ctx.shadowBlur = (W < 560 ? 10 : 16) * dpr; ctx.shadowOffsetX = 20000 * dpr; ctx.fillStyle = '#000';
      for (i = 0; i < cols.length; i++) {
        if (!lit[i]) continue;
        g = Math.floor(i / per); x = i * (bW + gap);
        var hh = lit[i] * (cell + vGap) - vGap;
        ctx.shadowColor = tint(RGB[g], .6);
        ctx.fillRect(x - 20000, H - hh, bW, hh);
      }
      ctx.restore();

      /* pass 2: the segments, with a brighter peak marker that falls slowly */
      for (i = 0; i < cols.length; i++) {
        g = Math.floor(i / per); x = i * (bW + gap);
        peaks[i] = Math.max(lit[i], peaks[i] - (reduce ? rows : .04));
        var peak = Math.round(peaks[i]);
        for (var s = 0; s < rows; s++) {
          ctx.fillStyle = s < lit[i] ? mix(RGB[g], .3 * (s / rows))
                        : (s === peak && lit[i] > 0 ? mix(RGB[g], .55) : tint(RGB[g], .13));
          ctx.fillRect(x, H - (s + 1) * (cell + vGap) + vGap, bW, cell);
        }
      }
    }

    function frame(now) {
      var dt = Math.min(.05, (now - last) / 1000) || .016; last = now;
      var far = 0;
      for (var i = 0; i < 6; i++) { cur[i] += (tgt[i] - cur[i]) * Math.min(1, dt * 7); far = Math.max(far, Math.abs(tgt[i] - cur[i])); }
      draw(now / 1000);
      raf = (!reduce || far > .002) && seen && !document.hidden ? requestAnimationFrame(frame) : 0;
      if (!raf && reduce) { cur = tgt.slice(); draw(0); }
    }
    function run() { if (!raf && seen && !document.hidden) { last = performance.now(); raf = requestAnimationFrame(frame); } }
    function stop() { if (raf) { cancelAnimationFrame(raf); raf = 0; } }

    function onVisibility() { if (document.hidden) stop(); else run(); }
    var io = null, ro = null;
    window.addEventListener('resize', resize);
    document.addEventListener('visibilitychange', onVisibility);
    if ('IntersectionObserver' in window) {
      io = new IntersectionObserver(function (e) { seen = e[0].isIntersecting; if (!seen) stop(); else { resize(); run(); } });
      io.observe(canvas);
    }
    /* a desk in a panel that starts hidden has no size until it is shown */
    if ('ResizeObserver' in window) {
      ro = new ResizeObserver(function () { if (canvas.clientWidth !== W || canvas.clientHeight !== H) resize(); });
      ro.observe(canvas);
    }
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(resize);
    window.addEventListener('load', resize);

    return {
      set: function (levels, full) {
        tgt = levels.slice(0, 6); scale = full || 1;
        if (!moved) { cur = tgt.slice(); moved = true; }
        resize();
        if (reduce) { cur = tgt.slice(); draw(0); } else run();
      },
      resize: resize,
      /* Lets go of the page: the widget re-renders its cards, and each old
         desk held window listeners and observers on a store's page for good
         (2026-11-30 audit). */
      destroy: function () {
        stop();
        window.removeEventListener('resize', resize);
        window.removeEventListener('load', resize);
        document.removeEventListener('visibilitychange', onVisibility);
        if (io) io.disconnect();
        if (ro) ro.disconnect();
      }
    };
  }

  return create;
    })();

    /* ---- how old a lab report is (2026-12-22) ------------------------------
       THE ONE SETTING: a test date fewer than this many days ago is called
       fresh, in the app and in the widget; an older one shows its date and no
       label (the owner's choice, 2026-12-23). To change it, edit this number
       and run build.sh.
       Why 120: in the storage study the learn pages cite (Milay et al., 2020),
       terpenoid levels in dried flower fell, on average, by more than half
       within four months. That is dried flower in storage, not a rule about
       one jar. PARSER-HANDOFF s13, "The test date and fresh reports". */
    const FRESH_REPORT_DAYS = 120;

    /* An ISO day against the person's own today, in their time zone: whole
       calendar days, both as UTC midnights, so a clock change cannot make a
       day 23 hours. days is -1 for a UTC today the person has not reached yet
       (the parser's today is UTC's); any later day is not called fresh. Null for anything that is not a real
       calendar day: an unknown date stays unknown. Age never reaches a
       profile's shape or its score (PARSER-HANDOFF s4). */
    function reportAge(day, now = new Date()) {
      const m = typeof day === 'string' ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(day) : null;
      if (!m) return null;
      const [y, mo, d] = [Number(m[1]), Number(m[2]) - 1, Number(m[3])];
      const at = new Date(Date.UTC(y, mo, d));
      if (at.getUTCFullYear() !== y || at.getUTCMonth() !== mo || at.getUTCDate() !== d) return null;
      const days = Math.round((Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) - at.getTime()) / 86400000);
      return { year: y, month: mo, day: d, days, fresh: days >= -1 && days < FRESH_REPORT_DAYS };
    }

    return Object.freeze({ FRESH_REPORT_DAYS, reportAge, FAMILIES, FAMILY_ORDER, LIT, SPECTRUM, familyShares, tenths, profileLabel, renderBar, createDesk });
});
