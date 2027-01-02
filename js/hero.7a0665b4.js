/* NOSE desk: the equalizer's pages. External file (CSP: script-src 'self').
 *
 * The desk's motion and sizing are js/aroma-bar's createDesk(), which the
 * dispensary widget runs too. How the website draws it (2026-12-30) is here,
 * so that a store's page never loads it: this file sets window.NoseDesk for
 * js/nose, and lights the desks of the pages below. Load it after
 * js/match-math and js/aroma-bar. DESIGN.md, "The desk".
 *
 *   - the home page: one sample jar at a time, on the opening screen's desk
 *     (#hero-eq, percent by weight, so a louder jar stands taller) and on the
 *     loudness meter (#loudMeter); and Cold Creek Kush's own figures.
 *     The jars are the app's own samples (window.NoseSamples, set by js/nose)
 *     and the terpene-to-family map is js/match-math's; this file copies neither.
 *   - the matcher's desks and the home page's others (js/nose calls
 *     NoseDesk.create), and the home page's picker (NoseDesk.ribbon).
 *   - a reading page's worked examples: a canvas.result-eq with data-shares,
 *     six whole percents in family order, full at 60% as the matcher's are.
 * The printed figures beside a desk are exact; the motion is a meter's shimmer
 * around them, and a tap stops it there.
 */
(function () {
  var BAR = window.NoseBar;
  if (!BAR || !BAR.createDesk) throw new Error('js/hero needs js/match-math and js/aroma-bar loaded before it (window.NoseBar)');
  var ORDER = BAR.FAMILY_ORDER, SPECTRUM = BAR.SPECTRUM, LABEL = function (k) { return BAR.FAMILIES[k].label; };
  var LIGHT = SPECTRUM.map(function (k) { return [1, 3, 5].map(function (i) { return parseInt(BAR.LIT[k].slice(i, i + 2), 16); }); });
  function tint(rgb, alpha) { return 'rgba(' + rgb.join(',') + ',' + alpha + ')'; }
  function layer() { return document.createElement('canvas'); }
  var still = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* ---- the website's desk: rounded segments in one sweep of colour -------
     Each look's numbers are a pair, for a desk under 560px and for a wider
     one, and are read again whenever the desk is resized or turned. cell is a
     segment's height, row the space above it, gap the space beside it and halo
     how far its light spreads (px); per is the columns to a family, else as
     many as keep a segment's shape; floor is the part of the height the matte
     mirror gets; head is the room above a full column (px). A canvas wider
     than its box hangs out at both sides. Only light goes there, and into
     the head. */
  var LOOKS = {
    opening: { cell: [8, 12], row: [3, 3], gap: [3, 4], halo: [18, 34], per: [3, 3], floor: .28, head: 0 },   /* the home page's first screen */
    matcher: { cell: [8, 10], row: [3, 3], gap: [3, 4], halo: [18, 20], floor: .25, head: 16 }   /* every other desk */
  };

  /* A desk drifts for show. Tapped, it settles at its true levels and stays
     there, to be read or compared, and so do the other desks of its section or
     figure. They move on at the next tap, or once that section has left the
     screen. The key lies over the whole desk (css/world, .desk-hold) and, unless
     the page prints them under the desk, shows each family's figure over its
     columns. A picture of a desk (aria-hidden) has no key, nor has one that
     never moves. */
  function held(key) { return !!key && key.getAttribute('aria-pressed') === 'true'; }
  function hold(place, on) { [].forEach.call(place.querySelectorAll('.desk-hold'), function (key) { key.setAttribute('aria-pressed', String(on)); }); }
  var away = 'IntersectionObserver' in window && new IntersectionObserver(function (seen) { seen.forEach(function (e) { if (!e.isIntersecting) hold(e.target, false); }); });

  function create(canvas, name, printed) {
    var own, key = null, seats = [], shares = [], goal = [0,0,0,0,0,0], at = goal, calm = 0, last = 0, told = false;
    var desk = BAR.createDesk(canvas, false, function (canvas, ctx) {
      own = lit(LOOKS[name])(canvas, ctx);
      return {
        size: function (w, h, dpr) { told = false; return seats = own.size(w, h, dpr); },
        draw: function (levels) {
          var now = performance.now(), dt = Math.min(.05, (now - last) / 1000); last = now;
          calm = Math.max(0, Math.min(1, calm + (held(key) ? dt : -dt) / .3));
          at = at.map(function (v, g) { var far = goal[g] - v; return Math.abs(far) < .002 ? goal[g] : v + far * Math.min(1, dt * 7); });
          own.draw(levels.map(function (v, i) { var level = at[seats[i]]; return calm === 1 ? level : v + (level - v) * calm; }));
          if (key) tell(calm === 1 && at.join() === goal.join());
        }
      };
    });
    if (!desk) return null;
    function tell(on) {
      if (on === told) return;
      told = on; key.classList.toggle('is-held', on);
      if (on) [].forEach.call(key.children, function (b, f) {
        var g = ORDER.indexOf(SPECTRUM[f]);
        b.textContent = Math.round(shares[g] * 100) + '%'; b.style.marginBottom = own.top(f, goal[g]) + 'px';
      });
    }
    var place = canvas.closest('section,figure'), set = desk.set;
    if (!still && place && !canvas.parentNode.closest('[aria-hidden="true"]')) {
      key = document.createElement('button');
      key.type = 'button'; key.className = 'desk-hold'; key.setAttribute('aria-label', 'Pause the bars'); key.setAttribute('aria-pressed', 'false');
      if (!printed) SPECTRUM.forEach(function () { key.append(document.createElement('b')); });
      key.addEventListener('click', function () { hold(place, !held(key)); });
      canvas.after(key); if (away) away.observe(place);
    }
    desk.set = function (levels, full) { shares = levels; goal = levels.map(function (v) { return Math.min(1, v / full); }); set(levels, full); };
    return desk;
  }

  /* the colour at u, from 0 to 1 across the desk: each family's own at the
     middle of its channel, and an even fade from there to the next one's */
  function hue(u) {
    var at = Math.max(0, Math.min(5, u * 6 - .5)), g = Math.min(4, Math.floor(at));
    return LIGHT[g].map(function (v, i) { return Math.round(v + (LIGHT[g + 1][i] - v) * (at - g)); });
  }

  function lit(look) {
    return function (canvas, ctx) {
      var W, H, dpr, side, wide, n, cell, row, gap, halo, step, bW, base, floor, rows, rise, tall;
      var soft = layer(), glass = layer(), sheets = null, fits = '', shown = '', less = .1;

      function size(w, h, d) {
        var s = w < 560 ? 0 : 1, seats = [];
        W = w; H = h; dpr = d;
        side = Math.max(0, (W - canvas.parentNode.clientWidth) / 2); wide = W - 2 * side;
        cell = look.cell[s]; row = look.row[s]; gap = look.gap[s]; halo = look.halo[s]; step = cell + row;
        n = 6 * (look.per ? look.per[s] : Math.max(3, Math.round(wide / 6 / (2.4 * cell + gap))));
        bW = (wide - gap * (n - 1)) / n;
        floor = Math.round(H * look.floor); base = H - floor; tall = Math.ceil(base * dpr); rows = Math.max(1, Math.floor((base - look.head + row) / step));
        /* the angle: the ground climbs to the right, and the far end is a little
           smaller. Only heights lean, so a column stays over its label, and every
           column keeps the same number of rows. */
        rise = Math.min(.04 * wide, less * base);
        shown = '';
        if (fits !== (fits = [W, H, side, dpr].join())) sheets = null;
        for (var i = 0; i < n; i++) seats.push(ORDER.indexOf(SPECTRUM[Math.floor(i * 6 / n)]));
        return seats;
      }
      function ground(x) { return base - rise * x / wide; }
      function shrink(x) { return 1 - less * x / wide; }
      /* how far over the foot of the desk a family's figure stands at a level (px) */
      function top(f, level) { var mid = (f + .5) * wide / 6; return H - ground(mid) + Math.round(level * rows) * step * shrink(mid) + 4; }

      function draw(levels) {
        var on = levels.map(function (v) { return Math.round(v * rows); });
        /* the unlit segments: only while nothing plays, so that the desk is
           never an empty strip */
        var rest = Math.max(0, 1 - 8 * Math.max.apply(null, levels));
        var now = on.join(' ') + ' ' + rest.toFixed(2);
        if (now === shown) return;   /* no segment has changed since the last frame */
        shown = now; sheets = sheets || paint();
        glow(on);
        ctx.clearRect(0, 0, W, H);
        /* the near edge of the glass */
        var edge = ctx.createLinearGradient(0, 0, W, 0);
        edge.addColorStop(0, 'rgba(255,255,255,0)'); edge.addColorStop(.12, 'rgba(255,255,255,.2)'); edge.addColorStop(.8, 'rgba(255,255,255,.12)'); edge.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.save(); ctx.transform(1, -rise / wide, 0, 1, 0, base + rise * side / wide);
        ctx.fillStyle = edge; ctx.fillRect(0, 0, W, 1); ctx.restore();
        mirror(on);
        ctx.drawImage(soft, 0, 0, soft.width * 4, soft.height * 4);
        /* the segments, copied pixel for pixel: a cut falls in the gap above its row */
        ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0);
        on.forEach(function (lights, i) {
          var mid = i * (bW + gap) + bW / 2;
          var x = Math.max(0, Math.round((side + mid - (bW + gap) / 2) * dpr)), w = Math.min(canvas.width, Math.round((side + mid + (bW + gap) / 2) * dpr)) - x;
          function cut(r) { return r <= 0 ? tall : Math.max(0, Math.round((ground(mid) - (r * step - row / 2) * shrink(mid)) * dpr)); }
          function copy(sheet, top, end) { if (end > top) ctx.drawImage(sheets, x, sheet * tall + top, w, end - top, x, top, w, end - top); }
          copy(0, cut(lights - 1), tall); copy(1, cut(lights), cut(lights - 1));
          if (rest) { ctx.globalAlpha = rest; copy(2, 0, cut(lights)); ctx.globalAlpha = 1; }
        });
        ctx.restore();
      }

      /* Every segment is painted once for a size, on three sheets: lit, as the
         top of its column, and unlit. A frame copies the rows it needs. */
      function paint() {
        var c = layer(), g = c.getContext('2d'), r = Math.min(2.5, cell / 3, bW / 3), sheet, i, up, x;
        c.width = canvas.width; c.height = 3 * tall;
        var sweep = g.createLinearGradient(side, 0, side + wide, 0), shade = g.createLinearGradient(0, base, 0, base * .35);
        LIGHT.forEach(function (rgb, f) { sweep.addColorStop((f + .5) / 6, tint(rgb, 1)); });
        shade.addColorStop(0, 'rgba(5,7,8,.13)'); shade.addColorStop(1, 'rgba(5,7,8,0)');   /* a little deeper toward the ground */
        function fill(style, alpha) { g.globalAlpha = alpha; g.fillStyle = style; g.fill(); }
        for (sheet = 0; sheet < 3; sheet++) {
          g.beginPath();
          for (i = 0; i < n; i++) for (up = 0; up < rows * step; up += step) {
            x = i * (bW + gap);
            g.setTransform(dpr, dpr * (less * up - rise) / wide, 0, dpr * shrink(x + bW / 2), dpr * (side + x), dpr * (ground(x) - up * shrink(x)) + sheet * tall);
            if (g.roundRect) g.roundRect(0, -cell, bW, cell, r); else g.rect(0, -cell, bW, cell);
          }
          g.setTransform(dpr, 0, 0, dpr, 0, sheet * tall);
          fill(sweep, sheet < 2 ? 1 : .085);
          if (sheet < 2) fill(shade, 1);
          if (sheet === 1) fill('#fff', .1);
        }
        return c;
      }

      /* The halo has no fine detail: it is drawn at a quarter of the size and
         scaled up in one go, which a phone can do on every frame. */
      function glow(on) {
        var q = soft.getContext('2d'), w = Math.ceil(W / 4), h = Math.ceil(H / 4);
        if (soft.width !== w || soft.height !== h) { soft.width = w; soft.height = h; }
        q.setTransform(1, 0, 0, 1, 0, 0); q.clearRect(0, 0, w, h); q.scale(1 / 4, 1 / 4);
        q.save();   /* drawn off the canvas, so only its shadow lands */
        q.shadowOffsetX = 20000 / 4; q.shadowBlur = halo / 4; q.fillStyle = '#000';
        on.forEach(function (lights, i) {
          if (!lights) return;
          var x = i * (bW + gap), mid = x + bW / 2, up = (lights * step - row) * shrink(mid);
          q.shadowColor = tint(hue((i + .5) / n), .5);
          q.fillRect(side + x - 20000, ground(mid) - up, bW, up);
        });
        q.restore();
      }

      /* A matte mirror: one soft streak under each column, as tall as the column
         up to the depth of the floor. Drawn very small and scaled up, which is
         the blur (canvas filters are missing from older Safari). It starts behind
         the columns' feet: an iPhone cuts the edge of a slanted picture in whole
         pixels, and a gap there opened and closed in steps. */
      function mirror(on) {
        var PER = 4, g = glass.getContext('2d'), one = wide / n;
        if (glass.width !== (n + 2) * PER) { glass.width = (n + 2) * PER; glass.height = 32; }
        g.clearRect(0, 0, glass.width, glass.height);
        on.forEach(function (lights, i) {
          if (!lights) return;
          var deep = Math.min(1, lights * step * 1.1 / floor) * glass.height, wash = g.createLinearGradient(0, 0, 0, deep);
          [[0, .66], [.15, .46], [.5, .2], [1, 0]].forEach(function (p) { wash.addColorStop(p[0], tint(hue((i + .5) / n), p[1])); });
          g.fillStyle = wash; g.fillRect((i + 1) * PER + .15, 0, PER - .3, deep);
        });
        ctx.save();
        ctx.transform(1, -rise / wide, 0, 1, side, base);
        ctx.drawImage(glass, -one, -1, wide + 2 * one, floor + 1);
        ctx.restore();
      }

      return { size: size, draw: draw, top: top };
    };
  }

  /* ---- the ribbon: a strand to a family, the picked ones raised and bright -- */
  function ribbon(canvas) {
    var ctx = canvas.getContext && canvas.getContext('2d');
    if (!ctx) return null;
    var goal = SPECTRUM.map(function () { return .8; }), now = goal.slice(), raf = 0, seen = true, W = 0, H = 0;
    function draw(t) {
      ctx.clearRect(0, 0, W, H);
      ctx.globalCompositeOperation = 'lighter';
      LIGHT.forEach(function (rgb, g) {
        var a = now[g], wash = ctx.createLinearGradient(0, 0, W, 0);
        [[0, 0], [.22, .8], [.78, .8], [1, 0]].forEach(function (s) { wash.addColorStop(s[0], tint(rgb, (s[1] * a).toFixed(3))); });
        ctx.strokeStyle = wash;
        for (var line = 0; line < 9; line++) {
          ctx.globalAlpha = line ? .3 - line * .026 : 1; ctx.lineWidth = line ? 1 : 1.75;
          ctx.beginPath();
          for (var x = 0; x <= W; x += 6) {
            var u = x / W, env = Math.sin(Math.PI * u);
            var y = H / 2 + env * H * (.1 + .3 * a) * Math.sin(u * (5.2 + g * .42) + t * (.24 + g * .03) + g * 1.05 + line * .075) * (1 - line * .055);
            if (x) ctx.lineTo(x, y); else ctx.moveTo(x, y);
          }
          ctx.stroke();
        }
      });
      ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
    }
    function size() {
      var d = Math.min(window.devicePixelRatio || 1, 2);
      W = canvas.clientWidth; H = canvas.clientHeight; if (!W || !H) return;
      canvas.width = Math.round(W * d); canvas.height = Math.round(H * d); ctx.setTransform(d, 0, 0, d, 0, 0);
      draw(still ? 2 : performance.now() / 1000);
    }
    function frame(ms) {
      for (var i = 0; i < 6; i++) now[i] += (goal[i] - now[i]) * .07;
      draw(ms / 1000);
      raf = seen && !document.hidden ? requestAnimationFrame(frame) : 0;
    }
    function run() { if (!still && !raf && seen && !document.hidden) raf = requestAnimationFrame(frame); }
    if ('IntersectionObserver' in window) new IntersectionObserver(function (e) { seen = e[0].isIntersecting; run(); }).observe(canvas);
    document.addEventListener('visibilitychange', run);
    window.addEventListener('resize', size);
    size(); run();
    return { set: function (picks) {
      goal = SPECTRUM.map(function (k) { return !picks.length ? .8 : picks.indexOf(k) >= 0 ? 1 : .1; });
      if (still) { now = goal.slice(); draw(2); }
    } };
  }
  window.NoseDesk = Object.freeze({ create: create, ribbon: ribbon });

  /* ---- the home page ---------------------------------------------------- */
  function home() {
    var canvas = document.getElementById('hero-eq');
    var samples = window.NoseSamples, match = window.NoseMatch;
    if (!canvas || !samples || !samples.length || !match || !match.TERPENES) return;
    var FIRST = 'cold-creek';   /* the jar the page is served showing */
    var FULL = 1.05;            /* percent by weight that lights a whole column */
    var byId = function (id) { return document.getElementById(id); };
    var jars = samples.map(function (p) {
      var fam = [0,0,0,0,0,0], total = 0;
      Object.keys(p.terps).forEach(function (k) {
        var t = match.TERPENES[k], v = +p.terps[k];
        if (!t || !(v > 0)) return;
        fam[ORDER.indexOf(t.family)] += v; total += v;
      });
      return { id: p.id, name: p.name, sub: p.subtitle, fam: fam, total: total, terps: p.terps };
    });
    jars.sort(function (a, b) { return (b.id === FIRST) - (a.id === FIRST); });
    var desk = create(canvas, 'opening', true);
    if (!desk) return;
    var at = 0, vals = document.querySelectorAll('.ch-val');   /* in SPECTRUM order, as the page lists them */

    /* The meter: forty columns, a tenth of a percent each, so a jar reaches as
       far along as it is loud. The lit part is shared out among the families
       by weight, so its colours are the jar's own. */
    var meter = byId('loudMeter'), cells = [], keys = byId('loudJars');
    for (var i = 0; i < 40; i++) {
      var c = document.createElement('i');
      c.style.height = (30 + 70 * Math.pow(i / 39, .8)).toFixed(1) + '%'; c.style.transitionDelay = i * 9 + 'ms';
      cells.push(c); meter.append(c);
    }
    jars.forEach(function (j, n) {
      var b = document.createElement('button');
      b.type = 'button'; b.className = 'pill'; b.textContent = j.name;
      b.addEventListener('click', function () { at = n; show(); });
      keys.append(b);
    });

    function show() {
      var j = jars[at], sum = 0, ends = SPECTRUM.map(function (k) { return sum += j.fam[ORDER.indexOf(k)]; });
      byId('jarName').textContent = j.name;
      byId('jarSub').textContent = j.sub;
      ['vol', 'loudVol'].forEach(function (id) { byId(id).textContent = j.total.toFixed(2); });
      SPECTRUM.forEach(function (k, n) { var v = j.fam[ORDER.indexOf(k)]; if (vals[n]) vals[n].textContent = v ? v.toFixed(2) + '%' : '0%'; });
      cells.forEach(function (c, n) {
        var mid = (n + .5) / 10, on = mid < j.total;
        c.className = on ? 'on bg-' + SPECTRUM[ends.findIndex(function (e) { return mid < e; })] : '';
      });
      byId('loudSaid').textContent = j.name + ': ' + j.total.toFixed(2) + '% total terpenes, by weight.';
      [].forEach.call(keys.children, function (b, n) { b.setAttribute('aria-pressed', String(n === at)); });
      desk.set(j.fam, FULL);
    }
    function turn(by) { at = (at + by + jars.length) % jars.length; show(); }
    byId('jarPrev').addEventListener('click', function () { turn(-1); });
    byId('jarNext').addEventListener('click', function () { turn(1); });
    show();

    /* Cold Creek Kush: its top five terpenes */
    var jar = jars[0];
    var top = Object.keys(jar.terps).filter(function (k) { return match.TERPENES[k]; }).sort(function (a, b) { return jar.terps[b] - jar.terps[a]; });
    byId('jarCount').textContent = top.length;
    byId('jarTotal').textContent = jar.total.toFixed(2) + '%';
    byId('jarTerps').replaceChildren.apply(byId('jarTerps'), top.slice(0, 5).map(function (k) {
      var li = document.createElement('li'), name = document.createElement('span'), track = document.createElement('i'), fill = document.createElement('b'), v = document.createElement('strong');
      name.textContent = match.TERPENES[k].name; v.textContent = jar.terps[k].toFixed(2) + '%';
      fill.className = 'bg-' + match.TERPENES[k].family; fill.style.width = (100 * jar.terps[k] / jar.terps[top[0]]).toFixed(1) + '%';
      track.append(fill); li.append(name, track, v); return li;
    }));
  }
  /* js/nose sets window.NoseSamples when it runs, and the pages list this file
     before it (js/nose draws its own desks with NoseDesk). Deferred scripts run
     while readyState is already 'interactive' and have all run by
     DOMContentLoaded, so the home page waits for that. */
  function examples() {
    [].forEach.call(document.querySelectorAll('canvas.result-eq[data-shares]'), function (c) {
      var desk = create(c, 'matcher', true);
      if (desk) desk.set(c.getAttribute('data-shares').split(',').map(function (v) { return v / 100; }), 0.6);
    });
  }
  function start() { home(); examples(); }
  if (document.readyState === 'complete') start();
  else document.addEventListener('DOMContentLoaded', start);
})();
