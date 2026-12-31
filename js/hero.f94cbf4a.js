/* NOSE desk: the equalizer's pages. External file (CSP: script-src 'self').
 *
 * The desk itself is js/aroma-bar's createDesk(), so the dispensary widget
 * draws the same one; this file sets window.NoseDesk to its lit look (the
 * website's, 2026-12-30) for js/nose, and lights the desks of the pages
 * below. Load it after js/match-math and js/aroma-bar. DESIGN.md, "The desk".
 *
 *   - the home page: one sample jar at a time, on the opening screen's desk
 *     (#hero-eq, percent by weight, so a louder jar stands taller) and on the
 *     loudness meter (#loudMeter); and Cold Creek Kush's own figures.
 *     The jars are the app's own samples (window.NoseSamples, set by js/nose)
 *     and the terpene-to-family map is js/match-math's; this file copies neither.
 *   - the matcher's result (js/nose calls NoseDesk.create), and the home
 *     page's picker (NoseDesk.ribbon).
 *   - a reading page's worked examples: a canvas.result-eq with data-shares,
 *     six whole percents in family order, lit as the matcher's result is
 *     (full at 60%).
 * The printed figures beside a desk are exact; the motion is a meter's shimmer
 * around them.
 */
(function () {
  var BAR = window.NoseBar;
  if (!BAR || !BAR.createDesk) throw new Error('js/hero needs js/match-math and js/aroma-bar loaded before it (window.NoseBar)');
  var ORDER = BAR.FAMILY_ORDER, SPECTRUM = BAR.SPECTRUM, LABEL = function (k) { return BAR.FAMILIES[k].label; };
  function create(canvas, look) { return BAR.createDesk(canvas, false, Object.assign({ lit: true, cell: 5, gap: 3 }, look)); }

  /* ---- the ribbon: a strand to a family, the picked ones raised and bright -- */
  function ribbon(canvas) {
    var ctx = canvas.getContext && canvas.getContext('2d');
    if (!ctx) return null;
    var still = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    var goal = SPECTRUM.map(function () { return .8; }), now = goal.slice(), raf = 0, seen = true, W = 0, H = 0;
    function draw(t) {
      ctx.clearRect(0, 0, W, H);
      ctx.globalCompositeOperation = 'lighter';
      SPECTRUM.forEach(function (k, g) {
        var a = now[g], wash = ctx.createLinearGradient(0, 0, W, 0), rgb = [1, 3, 5].map(function (i) { return parseInt(BAR.LIT[k].slice(i, i + 2), 16); }).join(',');
        [[0, 0], [.22, .8], [.78, .8], [1, 0]].forEach(function (s) { wash.addColorStop(s[0], 'rgba(' + rgb + ',' + (s[1] * a).toFixed(3) + ')'); });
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
    var phone = canvas.clientWidth < 560;
    var desk = create(canvas, { cols: 3, wide: 3, cell: phone ? 8 : 12, gap: phone ? 3 : 4, tilt: .04, mirror: true, floor: .28, bleed: true });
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
      var desk = create(c);
      if (desk) desk.set(c.getAttribute('data-shares').split(',').map(function (v) { return v / 100; }), 0.6);
    });
  }
  function start() { home(); examples(); }
  if (document.readyState === 'complete') start();
  else document.addEventListener('DOMContentLoaded', start);
})();
