/* NOSE - the strip across the sample store's pages. PARSER-HANDOFF s14, "The sales kit".
 *
 * The daily inventory, budtender mode and the monthly report are each a store's
 * real page. Opened at #sample (or #sample-before, the menu before the day's
 * file) they show a made-up store, and this says so across the top and links
 * the three steps. At any other address it does nothing. It asks for nothing
 * and keeps nothing; each page reads its own sample file from this site. */
(function () {
  'use strict';
  const isSample = () => /^#sample(-before)?$/.test(location.hash);
  if (!isSample()) {
    /* the page is a real store's until it is loaded again as the sample */
    addEventListener('hashchange', () => { if (isSample()) location.reload(); });
    return;
  }
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text) n.textContent = text; return n; };
  const link = (href, text) => { const a = el('a', '', text); a.href = href; return a; };
  const STEPS = [['/b2b/inventory/', '1. Inventory import'], ['/b2b/counter/', '2. Budtender mode'], ['/b2b/demand/', '3. Monthly report']];

  const strip = el('aside', 'sample-strip');
  strip.setAttribute('aria-label', 'Sample store');
  const inner = el('div', 'wrap');
  const says = el('p', '', '');
  says.append(el('strong', '', 'Sample store, made up.'), ' Products, stock and shopper counts are invented. Terpene panels are from real lab reports. ',
    link('/b2b/sample/', 'About this sample'));
  const steps = el('nav', 'sample-steps');
  steps.setAttribute('aria-label', 'Sample store steps');
  STEPS.forEach(([path, words]) => {
    const a = link(`${path}#sample`, words);
    if (location.pathname === path) a.setAttribute('aria-current', 'page');
    steps.append(a);
  });
  inner.append(says, steps);
  strip.append(inner);

  if (location.pathname === '/b2b/counter/') {
    const stock = el('nav', 'sample-steps sample-stock');
    stock.setAttribute('aria-label', 'Which stock');
    const both = [['#sample-before', 'Before today’s file'], ['#sample', 'After today’s file']].map(([hash, words]) => link(hash, words));
    const mark = () => both.forEach(a => { if (a.hash === location.hash) a.setAttribute('aria-current', 'true'); else a.removeAttribute('aria-current'); });
    addEventListener('hashchange', mark);
    mark();
    stock.append(...both);
    inner.append(stock);
  }
  addEventListener('hashchange', () => { if (!isSample()) location.reload(); });
  document.body.insertBefore(strip, document.getElementById('main'));
})();
