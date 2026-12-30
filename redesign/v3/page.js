{
  const D = Draft, $ = id => document.getElementById(id);
  const state = { one: 'cold-creek', two: 'pina-loca' };
  const img = k => `<img src="../shared/img/${k}.jpg" alt="" width="620" height="480">`;
  /* a box is cut in two near the middle of its weight, along its longer side, until each family has its own */
  function cut(items, x, y, w, h, ratio, out = []) {
    if (items.length === 1) { out.push({ ...items[0], x, y, w, h }); return out; }
    const sum = items.reduce((s, i) => s + i.v, 0);
    let n = 1, part = items[0].v;
    while (n < items.length - 1 && Math.abs(sum / 2 - part - items[n].v) < Math.abs(sum / 2 - part)) part += items[n++].v;
    const f = part / sum;
    if (w * ratio >= h) { cut(items.slice(0, n), x, y, w * f, h, ratio, out); cut(items.slice(n), x + w * f, y, w * (1 - f), h, ratio, out); }
    else { cut(items.slice(0, n), x, y, w, h * f, ratio, out); cut(items.slice(n), x, y + h * f, w, h * (1 - f), ratio, out); }
    return out;
  }
  const list = a => a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`;
  const say = sh => D.KEYS.filter(k => sh[k]).map(k => `${D.FAMILIES[k].label} ${sh[k]}%`).join(', ');
  function mosaic() {
    const el = $('mosaic'), sh = D.shares(D.vector(D.jar(state.one)));
    const items = D.top(sh).filter(k => sh[k] >= 2).map(k => ({ k, v: sh[k] }));   // under 2% is too small to see; the words still say it
    const wide = el.clientWidth || 1, high = el.clientHeight || 1;
    el.setAttribute('aria-label', `Aroma mix: ${say(sh)}`);
    el.innerHTML = cut(items, 0, 0, 100, 100, wide / high).map(t => {
      const big = t.w * wide / 100 > 190 && t.h * high / 100 > 150;
      return `<div class="tile${big ? ' big' : ''}" style="left:${t.x}%;top:${t.y}%;width:${t.w}%;height:${t.h}%">${img(t.k)}<span>${D.FAMILIES[t.k].label} ${t.v}%</span></div>`; }).join('');
  }
  function draw() {
    const a = D.jar(state.one), b = D.jar(state.two), sa = D.shares(D.vector(a)), sb = D.shares(D.vector(b)), m = D.match(D.vector(a), b);
    $('title').textContent = `Expect ${list(D.top(sa).filter(k => sa[k] >= 10).slice(0, 3).map(k => D.FAMILIES[k].smell))}.`;
    const faint = D.KEYS.filter(k => sa[k] < 2);
    $('facts').textContent = `${D.total(a)} total terpenes. ${D.source(a)}.${faint.length ? ` Little or no ${list(faint.map(k => D.FAMILIES[k].label.toLowerCase()))}.` : ''}`;
    mosaic();
    $('besideTitle').textContent = a === b ? 'Pick a second jar' : `${a.name}, beside ${b.name}`;
    $('strips').innerHTML = [[a, sa], [b, sb]].map(([j, sh]) => `<div><h3>${D.esc(j.name)}</h3><div class="strip" aria-hidden="true">${D.KEYS.filter(k => sh[k]).map(k => img(k).replace('<img', `<img style="flex-grow:${sh[k]}"`)).join('')}</div><ul class="key">${D.KEYS.map(k => `<li>${D.FAMILIES[k].label} ${sh[k]}%</li>`).join('')}</ul></div>`).join('');
    const gap = D.KEYS.slice().sort((x, y) => Math.abs(sb[y] - sa[y]) - Math.abs(sb[x] - sa[x]))[0], d = sb[gap] - sa[gap];
    $('score').textContent = `${m.score}%, ${m.band.toLowerCase()}.`;
    $('why').textContent = d ? `The biggest difference is ${D.FAMILIES[gap].label.toLowerCase()}: ${sa[gap]}% in ${a.name}, ${sb[gap]}% in ${b.name}.` : 'This is the same report twice.';
  }
  D.options($('pick'), state.one); D.options($('pick2'), state.two);
  $('pick').addEventListener('change', e => { state.one = e.target.value; draw(); });
  $('pick2').addEventListener('change', e => { state.two = e.target.value; draw(); });
  let was = '';
  new ResizeObserver(() => { const el = $('mosaic'), now = `${el.clientWidth}x${el.clientHeight}`; if (now !== was) { was = now; mosaic(); } }).observe($('mosaic'));
  $('famList').innerHTML = D.KEYS.map(k => `<li>${img(k).replace('<img', '<img loading="lazy"')}<div><h3>${D.FAMILIES[k].label}</h3><p>${D.FAMILIES[k].more}</p></div></li>`).join('');
  D.scanButtons();
  draw();
}
