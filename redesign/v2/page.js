{
  const D = Draft, $ = id => document.getElementById(id);
  let liked = ['cold-creek', 'e85'];
  function draw() {
    $('liked').innerHTML = liked.map(id => `<li><button type="button" data-drop="${id}" aria-label="Take ${D.esc(D.jar(id).name)} off your list">${D.esc(D.jar(id).name)}<svg viewBox="0 0 14 14" aria-hidden="true"><path d="M2 2l10 10M12 2L2 12"/></svg></button></li>`).join('')
      || '<li class="empty">Nothing yet. Press "I liked this one" on any tag to start.</li>';
    const from = D.palate(liked.map(D.jar));
    const rest = D.JARS.filter(j => !liked.includes(j.id)).map(j => ({ j, m: liked.length ? D.match(from, j) : null }));
    if (liked.length) rest.sort((a, b) => b.m.raw - a.m.raw);
    $('shelfTitle').textContent = liked.length ? 'Closest first' : 'The whole shelf';
    $('said').textContent = !liked.length ? 'Add a jar you liked and these are sorted by smell.' : !rest.length ? 'You liked everything on this shelf.'
      : `${rest[0].j.name} is the closest to ${liked.length === 1 ? 'the jar' : `the ${liked.length} jars`} you liked.`;
    $('shelf').innerHTML = rest.map(({ j, m }) => {
      const sh = D.shares(D.vector(j)), most = Math.max(...Object.values(sh));
      return `<li class="tag"><div class="card"><h3>${D.esc(j.name)}</h3>${m ? `<p class="pct">${m.score}<small>%</small></p><p class="band">${m.band}</p>` : '<span></span><p class="band">Not scored yet</p>'}<p class="total">${D.total(j)} terpenes</p>
        <ul class="bars" aria-label="Aroma mix">${D.KEYS.map(k => `<li><div class="well" aria-hidden="true"><i style="height:${100 * sh[k] / most}%;background:var(--${k})"></i></div><b>${sh[k]}%</b><span>${D.FAMILIES[k].label}</span></li>`).join('')}</ul>
        <p class="src">${D.esc(D.source(j))}</p><button class="like" type="button" data-like="${j.id}" aria-label="I liked ${D.esc(j.name)}">I liked this one</button></div></li>`;
    }).join('');
  }
  document.addEventListener('click', e => {
    const b = e.target.closest('[data-like],[data-drop]');
    if (!b) return;
    const id = b.dataset.like || b.dataset.drop;
    liked = b.dataset.like ? [...liked, id] : liked.filter(x => x !== id);
    draw();
    const next = document.querySelector(b.dataset.like ? `[data-drop="${id}"]` : `[data-like="${id}"]`);   // focus follows the jar to its new place
    if (next) next.focus({ preventScroll: true });
  });
  $('famList').innerHTML = D.KEYS.map(k => `<li><i style="background:var(--${k})" aria-hidden="true"></i><b>${D.FAMILIES[k].label}</b><span>${D.FAMILIES[k].more}</span></li>`).join('');
  D.scanButtons();
  draw();
}
