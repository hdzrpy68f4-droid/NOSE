{
  const D = Draft, $ = id => document.getElementById(id);
  const state = { A: 'cold-creek', B: 'e85' };
  const still = matchMedia('(prefers-reduced-motion: reduce), (max-width: 860px)');   // still on phones, to spare the battery
  const mounts = {};

  /* ten color points shared out by the report: a family with 30% of the aroma gets about three of them */
  function points(sh) {
    const out = [];
    D.top(sh).forEach(k => { for (let i = 0; i < Math.round(sh[k] / 10); i++) out.push(D.FAMILIES[k].color); });
    return out.slice(0, 10);
  }
  function fill(side, sh) {
    $('layers' + side).innerHTML = D.top(sh).map(k => `<span style="flex:${sh[k]};background:var(--${k})"></span>`).join('');
    const colors = points(sh), P = window.PaperMesh;
    if (!P) return;
    const u = { u_colors: colors.map(P.color), u_colorsCount: colors.length, u_distortion: .75, u_swirl: .25, u_grainMixer: 0, u_grainOverlay: 0,
      u_fit: P.fit.cover, u_scale: 1, u_rotation: 0, u_offsetX: 0, u_offsetY: 0, u_originX: .5, u_originY: .5, u_worldWidth: 0, u_worldHeight: 0 };
    try {
      if (mounts[side]) mounts[side].setUniforms(u);
      else mounts[side] = new P.ShaderMount($('air' + side), P.frag, u, undefined, still.matches ? 0 : .22, side === 'A' ? 4000 : 21000, 1, 700000);
    } catch { $('air' + side).remove(); window.PaperMesh = null; }   // no WebGL: the flat layers stay
  }
  function draw() {
    const a = D.jar(state.A), b = D.jar(state.B), sa = D.shares(D.vector(a)), sb = D.shares(D.vector(b)), m = D.match(D.vector(a), b);
    [['A', a, sa], ['B', b, sb]].forEach(([s, j, sh]) => {
      fill(s, sh);
      $('facts' + s).innerHTML = `<b>${D.total(j)} total terpenes</b>${D.esc(D.source(j))}`;
      $('name' + s).textContent = j.name;
    });
    $('score').textContent = m.score; $('band').textContent = m.band;
    const gap = D.KEYS.slice().sort((x, y) => Math.abs(sb[y] - sa[y]) - Math.abs(sb[x] - sa[x]))[0], d = sb[gap] - sa[gap];
    $('differTitle').textContent = d === 0 ? 'These are the same report' : `${(d > 0 ? b : a).name} leans further into ${D.FAMILIES[gap].label.toLowerCase()}`;
    const most = Math.max(...D.KEYS.flatMap(k => [sa[k], sb[k]]));
    $('rows').innerHTML = D.KEYS.map(k => { const bar = v => `<span class="bar" style="width:calc((100% - 52px) * ${v / most});background:var(--${k})"></span><span>${v}%</span>`;
      return `<li><span class="side">${bar(sa[k])}</span><span class="fam">${D.FAMILIES[k].label}</span><span class="side">${bar(sb[k])}</span></li>`; }).join('');
  }
  [['A', 'A jar you liked'], ['B', 'A jar you\'re eyeing']].forEach(([s, text]) => {
    $('jar' + s).innerHTML = `<div class="lid" aria-hidden="true"></div><div class="neck" aria-hidden="true"></div><div class="glass"><div class="layers" id="layers${s}" aria-hidden="true"></div><div class="air" id="air${s}" aria-hidden="true"></div>
      <div class="label"><label for="pick${s}">${text}</label><select id="pick${s}"></select><p class="facts" id="facts${s}"></p></div></div>`;
    D.options($('pick' + s), state[s]);
    $('pick' + s).addEventListener('change', e => { state[s] = e.target.value; draw(); });
  });
  $('famList').innerHTML = D.KEYS.map(k => { const f = D.FAMILIES[k]; return `<div><i style="background:var(--${k})" aria-hidden="true"></i><dt>${f.label}</dt><dd>${f.more}</dd><dd>From ${f.from.toLowerCase()}</dd></div>`; }).join('');
  still.addEventListener('change', () => Object.values(mounts).forEach(m => m.setSpeed(still.matches ? 0 : .22)));
  D.scanButtons();
  draw();
}
