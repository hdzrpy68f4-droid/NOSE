/* What the three drafts share: NOSE's own maths (a copy of js/match-math) over real reports (jars.js). */
window.Draft = (() => {
  const M = window.NoseMatch, JARS = window.JARS;
  /* labels, colours and smell words are the live site's (js/aroma-bar) */
  const FAMILIES = {
    citrus: { label: 'Citrus', color: '#D19412', smell: 'lemon peel', more: 'Lemon peel, orange zest, grapefruit and bright pith.', from: 'Limonene' },
    earthy: { label: 'Earthy', color: '#9C6B3F', smell: 'damp earth', more: 'Damp earth, clove, musk and mossy wood.', from: 'Myrcene' },
    spice: { label: 'Spice', color: '#C25B2E', smell: 'black pepper', more: 'Black pepper, dry spice, wood and warm bite.', from: 'Caryophyllene, humulene' },
    pine: { label: 'Pine', color: '#3E7A54', smell: 'pine needle', more: 'Pine needle, rosemary, fir and resinous green notes.', from: 'Pinenes, fenchol, camphene' },
    floral: { label: 'Floral', color: '#8A6BBE', smell: 'lavender', more: 'Lavender, rose, chamomile and soft perfumed spice.', from: 'Linalool, bisabolol, terpineol, nerolidol' },
    herbal: { label: 'Herbal', color: '#4E8D99', smell: 'fresh herbs', more: 'Fresh herbs, apple skin, tea tree and airy green notes.', from: 'Terpinolene, farnesene, ocimene' },
  };
  const KEYS = Object.keys(FAMILIES);
  /* whole percents that add to 100: the largest remainders get the spare points */
  function shares(vector) {
    const raw = KEYS.map(k => 100 * Object.entries(vector).reduce((s, [t, v]) => s + (M.TERPENES[t] && M.TERPENES[t].family === k ? v : 0), 0));
    const out = raw.map(Math.floor);
    raw.map((v, i) => [v - out[i], i]).sort((a, b) => b[0] - a[0]).slice(0, 100 - out.reduce((a, b) => a + b, 0)).forEach(([, i]) => out[i]++);
    return Object.fromEntries(KEYS.map((k, i) => [k, out[i]]));
  }
  const jar = id => JARS.find(j => j.id === id);
  const vector = j => M.normalize(j.terps);
  const palate = list => M.averageProfiles(list);
  function match(from, j) { const s = M.cosine(from, vector(j)); return { raw: s, score: M.shownScore(s), band: M.matchBand(s)[0] }; }
  const total = j => `${Number(j.total.toFixed(2))}%`;
  const day = d => new Date(d + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  const source = j => `${j.lab}, tested ${day(j.tested)}`;
  const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
  const options = (el, id) => { el.innerHTML = JARS.map(j => `<option value="${j.id}"${j.id === id ? ' selected' : ''}>${esc(j.name)}</option>`).join(''); };
  const top = sh => KEYS.slice().sort((a, b) => sh[b] - sh[a]);
  /* the camera is not wired into a draft: every scan button says so beside itself */
  function scanButtons() {
    document.querySelectorAll('[data-scan]').forEach(b => b.addEventListener('click', () => {
      const n = document.getElementById(b.dataset.scan); n.hidden = false; n.textContent = 'This is a design draft, so the camera is off. Pick one of the lab reports on this page instead.';
    }));
  }
  return { FAMILIES, KEYS, JARS, shares, jar, vector, palate, match, total, day, source, esc, options, top, scanButtons };
})();
