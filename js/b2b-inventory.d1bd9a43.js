/* NOSE - a store's daily inventory page, /b2b/inventory/. PARSER-HANDOFF s14,
 * "The daily inventory".
 *
 * The store picks its CSV and types its secret key. "Check the file" asks
 * b2b-inventory what the file would do; "Update stock" sends the very bytes
 * that were checked. The key and the file stay in this page's memory: never in
 * an address, a cookie or storage. Nothing is worked out here.
 *
 * At #sample it is the sample store's (scripts/b2b-sample-store.js): no key, no
 * file to choose, and the answers are read from this site. Nothing is sent. */
(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const URL_ = '/.netlify/functions/b2b-inventory';
  let checked = null;              // the bytes and key last checked
  let asked = 0;                   // a reply to an earlier file is dropped
  const SAMPLE = location.hash === '#sample';

  function el(tag, text) { const n = document.createElement(tag); n.textContent = text; return n; }
  const say = text => { $('stockMessage').textContent = text; $('stockMessage').hidden = !text; };
  const SAYS = {
    401: 'That key did not work. Check that it is your secret key, starting nsk_, and that all of it was pasted. Nothing was changed.',
    404: 'This page is not switched on yet.',
    other: 'The server did not answer. Try again in a minute.'
  };

  function clear() { asked++; checked = null; $('stockResult').hidden = true; say(''); }

  function unusedTable(d) {
    const box = $('stockUnused');
    box.replaceChildren();
    if (!d.unusedCount) return;
    const title = el('h3', `Rows not used: ${d.unusedCount}`);
    title.className = 'demand-h3';
    const note = el('p', 'Products that are not in your NOSE catalog are listed here too. ' +
      (d.unusedCount > d.unused.length ? `The first ${d.unused.length} are shown.` : ''));
    note.className = 'demand-note';
    const wrap = document.createElement('div');
    wrap.className = 'data-table-wrap';
    wrap.tabIndex = 0;
    wrap.setAttribute('role', 'region');
    wrap.setAttribute('aria-label', 'Rows not used');
    const table = document.createElement('table');
    table.className = 'data-table';
    const head = table.createTHead().insertRow();
    ['Row', 'Product', 'Why'].forEach(h => { const th = el('th', h); th.scope = 'col'; head.append(th); });
    const body = table.createTBody();
    d.unused.forEach(u => {
      const tr = body.insertRow();
      const th = el('th', String(u.row)); th.scope = 'row';
      tr.append(th, el('td', u.product || '–'), el('td', u.reason));
    });
    wrap.append(table);
    box.append(title, note, wrap);
  }

  function draw(d) {
    $('stockTitle').textContent = d.saved ? 'Stock updated' : 'What this file will do';
    $('stockWhat').textContent = `Store: ${d.store}. ` + (SAMPLE && d.saved ? 'This is a sample: nothing was sent or kept. Step 2 shows the menu with this stock.'
      : d.saved ? 'Your pages show it within about a minute.' : 'Nothing has been changed yet.');
    $('stockCounts').replaceChildren(...[
      ['Batches in stock', d.inStock], ['of those, with a terpene panel NOSE can match', d.readable],
      ['Coming into stock', d.cameIn], ['Going out of stock', d.wentOut]
    ].map(([label, n]) => { const row = document.createElement('div'); row.append(el('dt', label), el('dd', String(n))); return row; }));
    unusedTable(d);
    $('stockActions').hidden = d.saved;
    $('stockResult').hidden = false;
    $('stockTitle').focus();
  }

  async function send(what, preview) {
    const mine = ++asked;
    const buttons = [$('stockCheck'), $('stockSave')];
    buttons.forEach(b => { b.disabled = true; });
    say('');
    try {
      const r = await fetch(preview ? `${URL_}?preview=1` : URL_, {
        method: 'POST', body: what.bytes, cache: 'no-store', credentials: 'omit',
        headers: { authorization: `Bearer ${what.key}`, 'content-type': 'text/csv; charset=utf-8' } });
      const d = await r.json().catch(() => null);
      if (mine !== asked) return;
      if (r.ok && d) {
        checked = d.saved ? null : what;
        if (d.saved) $('stockForm').reset();
        draw(d);
        return;
      }
      $('stockResult').hidden = true;
      say(SAYS[r.status] || (d && d.reason) || SAYS.other);
      if (d && d.unused) { $('stockTitle').textContent = 'No row matched'; $('stockWhat').textContent = `Store: ${d.store}. Nothing was changed.`; $('stockCounts').replaceChildren(); $('stockActions').hidden = true; unusedTable(d); $('stockResult').hidden = false; }
    } catch (e) { if (mine === asked) say(SAYS.other); } finally { buttons.forEach(b => { b.disabled = false; }); }
  }

  async function sample(step) {
    const mine = ++asked;
    say('');
    try {
      const r = await fetch('/b2b/sample/import.json', { credentials: 'omit' });
      if (!r.ok) throw new Error('sample');
      const d = await r.json();
      if (mine === asked) draw(d[step]);
    } catch (e) { if (mine === asked) say(SAYS.other); }
  }
  if (SAMPLE) {
    $('stockForm').querySelectorAll('label, .demand-note').forEach(n => { n.hidden = true; });
    $('stockForm').noValidate = true;   // the fields it hides are required
    $('stockSample').hidden = false;
  }

  $('stockForm').addEventListener('submit', async event => {
    event.preventDefault();
    clear();
    if (SAMPLE) { sample('check'); return; }
    const mine = asked, key = $('stockKey').value.trim();
    let bytes;
    try { bytes = await $('stockFile').files[0].arrayBuffer(); }
    catch (e) { say('That file could not be opened. Choose it again.'); return; }
    if (mine === asked) await send({ bytes, key }, true);
  });
  $('stockSave').addEventListener('click', () => { if (SAMPLE) sample('saved'); else if (checked) send(checked, false); });
  /* Another key or file: what is on the screen is no longer about it. */
  $('stockForm').addEventListener('input', clear);
})();
