/* NOSE - a store's own aroma demand page, /b2b/demand/. PARSER-HANDOFF s14,
 * "Aroma demand".
 *
 * The store types its view key; the page asks b2b-demand-view for that store's
 * figures and draws them. The key stays in this script's memory for one
 * request: never in an address, a cookie or storage. What must be held back
 * (weeks and products under 10 shoppers, the running week) never arrives.
 *
 * At #sample it draws the sample store's figures, a file on this site marked
 * `example` (scripts/b2b-sample-store.js): no key, no request to the server.
 *
 * Two views of one reply: week by week, and the last finished month
 * (drawMonth). Both are filled when the page opens; the buttons show one.
 *
 * No maths of its own beyond subtraction: the menu's mix is averageProfiles()
 * over its in-stock panels (js/match-math) as familyShares() (js/aroma-bar),
 * and every bar is js/aroma-bar's.
 *
 *   menuMix(panels)            { mix, readable }: percent to one decimal
 *   gaps(mix, menu, shoppers)  a row per family, flagged when demand is clearly
 *                              above the menu
 *   change(weeks)              the last week less the one before, or null
 *
 * In a page after js/aroma-bar; by require() in Node, for the tests. */
(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module && module.exports) {
    const fs = require('fs'), path = require('path');
    const bar = fs.readdirSync(__dirname).find(f => /^aroma-bar(\.[0-9a-f]{8})?\.js$/.test(f));
    module.exports = factory(require('../scripts/lib/match.js').load(), require(path.join(__dirname, bar)));
  } else root.NoseDemand = factory(root.NoseMatch, root.NoseBar);
})(typeof self !== 'undefined' ? self : this, function (M, BAR) {
  'use strict';
  if (!M || !BAR) throw new Error('NoseDemand needs js/match-math and js/aroma-bar loaded before it');
  const { FAMILIES, FAMILY_ORDER } = BAR;

  /* The rule for "clearly above", chosen on 2026-12-22 and not yet tested
     against sales: both must hold, and enough shoppers. In tenths of a percent. */
  const GAP_TENTHS = 50, GAP_TIMES = 1.25, GAP_SHOPPERS = 30;

  const t10 = x => Math.round(x * 10);
  function menuMix(panels) {
    const usable = (Array.isArray(panels) ? panels : []).filter(t => Object.keys(M.normalize(t)).length);
    if (!usable.length) return { mix: null, readable: 0 };
    const tenths = BAR.tenths(BAR.familyShares(M.averageProfiles(usable.map(terps => ({ terps })))));
    return { mix: Object.fromEntries(FAMILY_ORDER.map(f => [f, tenths[f] / 10])), readable: usable.length };
  }
  function gaps(mix, menu, shoppers) {
    return FAMILY_ORDER.map(family => {
      const d = t10(mix[family]), m = t10(menu[family]);
      return { family, demand: d / 10, menu: m / 10, difference: (d - m) / 10,
               flagged: shoppers >= GAP_SHOPPERS && d - m >= GAP_TENTHS && d >= m * GAP_TIMES };
    });
  }
  function change(weeks) {
    const [before, last] = weeks.slice(-2);
    if (!before || !last || !before.enough || !last.enough) return null;
    return Object.fromEntries(FAMILY_ORDER.map(f => [f, (t10(last.mix[f]) - t10(before.mix[f])) / 10]));
  }
  /* A family mix as a profile renderBar() can draw: each family's whole share
     on its first terpene, which familyShares() adds straight back up. */
  const asTerps = mix => Object.fromEntries(FAMILY_ORDER.map(f => [Object.keys(M.TERPENES).find(t => M.TERPENES[t].family === f), mix[f]]));

  const api = Object.freeze({ menuMix, gaps, change, asTerps, GAP_TENTHS, GAP_TIMES, GAP_SHOPPERS });
  if (typeof document === 'undefined') return api;

  /* --------------------------------------------------------------- the page */

  const $ = id => document.getElementById(id);
  if (!$('demandForm')) return api;
  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  }
  const day = s => new Date(`${s}T00:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric' });
  const pct = x => `${x.toFixed(1)}%`;
  const signed = x => (x > 0 ? `+${x.toFixed(1)}` : x < 0 ? `−${Math.abs(x).toFixed(1)}` : '0.0');
  const label = f => FAMILIES[f].label;
  function bar(mix) {
    const box = el('div', 'demand-bar');
    BAR.renderBar(box, asTerps(mix));
    return box;
  }
  const key = f => { const s = el('span', 'demand-family'); const i = el('i', `bg-${f}`); i.setAttribute('aria-hidden', 'true'); s.append(i, label(f)); return s; };
  function table(caption, heads, rows) {
    const wrap = el('div', 'data-table-wrap');
    wrap.tabIndex = 0;
    wrap.setAttribute('role', 'region');
    wrap.setAttribute('aria-label', caption);
    const t = el('table', 'data-table');
    const tr = el('tr');
    heads.forEach(h => { const th = el('th', '', h); th.scope = 'col'; tr.append(th); });
    const head = el('thead'); head.append(tr);
    const body = el('tbody');
    rows.forEach(cells => {
      const r = el('tr');
      cells.forEach((c, i) => { const cell = el(i ? 'td' : 'th'); if (!i) cell.scope = 'row'; cell.append(c); r.append(cell); });
      body.append(r);
    });
    t.append(head, body); wrap.append(t);
    return wrap;
  }
  const note = text => el('p', 'demand-note', text);
  const named = p => (p.brand ? `${p.name}, ${p.brand}` : p.name);
  const ranked = mix => {
    const list = el('ol', 'demand-ranked');
    FAMILY_ORDER.map((f, i) => ({ f, i })).sort((a, b) => (mix[b.f] - mix[a.f]) || (a.i - b.i))
      .forEach(({ f }) => { const li = el('li'); li.append(key(f), el('b', '', pct(mix[f]))); list.append(li); });
    return list;
  };
  /* Shoppers' mix beside the menu's: both bars, the table, and the rule. */
  const compared = (mix, menu, rows, who, where) => [
    el('h3', 'demand-h3', 'Shopper demand'), bar(mix), el('h3', 'demand-h3', 'Your menu today'), bar(menu),
    table('Demand and menu by family', ['Family', 'Demand', 'Menu', 'Difference'],
      rows.map(r => [key(r.family), pct(r.demand), pct(r.menu), `${signed(r.difference)} points${r.flagged ? ', clearly above your menu' : ''}`])),
    note(`"Clearly above" means at least ${GAP_TENTHS / 10} points and ${GAP_TIMES} times your menu's share, with ${GAP_SHOPPERS} or more ${who}. NOSE chose that rule; it has not been tested against sales. What shoppers bought also depends on what you had in stock${where}.`)];
  const trust = d => (d.example ? 'Example figures, made up.' : 'Unverified.');
  const thin = min => el('p', 'demand-thin', `Not enough data yet. This needs at least ${min} shoppers in one full week.`);
  const votesText = (votes, week, min) => {
    if (!votes) return 'votes could not be counted';
    const v = votes.find(x => x.week === week);
    return v && v.votes !== null ? `${v.votes} votes` : `fewer than ${min} votes`;
  };

  function draw(d) {
    const weeks = d.weeks, last = weeks[weeks.length - 1];
    const menu = menuMix(d.menu.panels);
    const readable = `${menu.readable} of ${d.menu.inStock} in-stock batches have a terpene panel NOSE can read.`;
    const sample = last.enough ? `Week of ${day(last.week)}: ${last.shoppers} shoppers, ${votesText(d.votes, last.week, d.minimum)}. ${trust(d)}` : null;

    $('demandStore').textContent = d.store;
    $('demandWhen').textContent = `Weeks run Monday to Sunday, UTC. The next full week is ready on ${day(d.nextWeekOn)}.`;

    const mix = $('demandMix');
    if (!last.enough) mix.replaceChildren(thin(d.minimum));
    else mix.replaceChildren(note(sample), bar(last.mix), ranked(last.mix));

    const trend = $('demandTrend');
    if (!weeks.some(w => w.enough)) trend.replaceChildren(thin(d.minimum));
    else {
      const rows = el('ul', 'demand-weeks');
      weeks.forEach(w => {
        const li = el('li');
        li.append(el('span', 'demand-week', day(w.week)));
        li.append(w.enough ? bar(w.mix) : el('span', 'demand-soft', 'Not enough data yet'));
        li.append(el('span', 'demand-count', w.enough ? `${w.shoppers} shoppers, ${votesText(d.votes, w.week, d.minimum)}` : ''));
        rows.append(li);
      });
      const c = change(weeks);
      const words = c ? `Change from the week before, in percentage points: ${FAMILY_ORDER.map(f => `${label(f)} ${signed(c[f])}`).join(', ')}.`
        : 'Change from the week before: not enough data yet.';
      trend.replaceChildren(note(d.example ? 'Example figures, made up.' : 'Shopper and vote counts are unverified.'), rows, el('p', '', words),
        table('Family mix by week', ['Week of', ...FAMILY_ORDER.map(label)],
          weeks.map(w => [day(w.week), ...FAMILY_ORDER.map(f => (w.enough ? pct(w.mix[f]) : '–'))])));
    }

    const gap = $('demandGap');
    if (!menu.mix) gap.replaceChildren(note(readable), el('p', 'demand-thin', 'Not enough data yet. No in-stock batch has a panel to compare with.'));
    else if (!last.enough) gap.replaceChildren(thin(d.minimum), el('h3', 'demand-h3', 'Your menu today'), note(readable), bar(menu.mix));
    else {
      const rows = gaps(last.mix, menu.mix, last.shoppers);
      const flagged = rows.filter(r => r.flagged);
      const words = last.shoppers < GAP_SHOPPERS ? `Too few shoppers to flag a gap: that takes ${GAP_SHOPPERS}.`
        : flagged.length ? `Demand is clearly above your menu for ${flagged.map(r => label(r.family)).join(', ')}.`
        : 'No family has demand clearly above your menu.';
      gap.replaceChildren(note(`${sample} ${readable}`), el('p', 'demand-answer', words),
        ...compared(last.mix, menu.mix, rows, 'shoppers', ''));
    }

    const top = $('demandProducts');
    if (!last.enough) top.replaceChildren(thin(d.minimum));
    else if (!d.products.length) top.replaceChildren(note(sample), el('p', 'demand-thin', `Not enough data yet. No product in stock matched ${d.minimum} shoppers that week.`));
    else {
      top.replaceChildren(note(sample), table('Products that match the most shoppers', ['Product', 'Shoppers matched', 'Close match', 'Related profile'],
        d.products.map(p => [named(p), `${p.matched} of ${last.shoppers}`,
          p.close === undefined ? '–' : String(p.close), p.related === undefined ? '–' : String(p.related)])),
        note(`"Matched" counts shoppers at Close match or Related profile. The two are shown apart only when each has ${d.minimum} or more. Whether a close match smells alike is still being tested.`));
    }
  }

  /* ---------------------------------------------------- the monthly report */

  const monthName = m => new Date(`${m}-01T00:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'long', year: 'numeric' });
  function drawMonth(d) {
    const m = d.month, menu = menuMix(d.menu.panels), used = m.weeks.filter(w => w.enough);
    const readable = `${menu.readable} of ${d.menu.inStock} in-stock batches have a terpene panel NOSE can read.`;
    const none = () => el('p', 'demand-thin', `Not enough data for this month. It needs at least ${d.minimum} shoppers in one of its weeks.`);

    $('monthTitle').textContent = monthName(m.month);
    $('monthWeeks').replaceChildren(
      note(`The ${m.weeks.length} weeks that began in ${monthName(m.month)}, Monday to Sunday, UTC. The next monthly report is ready on ${day(m.nextOn)}.${d.example ? ' Example figures, made up.' : ''}`),
      table('Shoppers by week', ['Week of', 'Shoppers'], m.weeks.map(w => [day(w.week), w.enough ? String(w.shoppers) : `Fewer than ${d.minimum}, left out`])),
      note('A shopper is one browser, counted once a week. NOSE cannot tell whether two weeks had the same shoppers, so the month adds up weekly counts: someone who shared in three weeks is counted three times.'));
    const places = ['monthMix', 'monthRestock', 'monthTop', 'monthFew'].map($);
    if (!m.enough) { places.forEach(p => p.replaceChildren(none())); return; }
    const [mix, restock, top, few] = places;
    const sample = `${m.counts} weekly counts from ${used.length} of ${m.weeks.length} weeks; ${m.busiest} shoppers in the busiest week. ${trust(d)}`;

    mix.replaceChildren(note(sample), bar(m.mix), ranked(m.mix));

    if (!menu.mix) restock.replaceChildren(note(`${sample} ${readable}`), el('p', 'demand-thin', 'Not enough data yet. No in-stock batch has a panel to compare with.'));
    else {
      const rows = gaps(m.mix, menu.mix, m.busiest);   // the busiest week: the only number of different shoppers that is known
      const flagged = rows.filter(r => r.flagged).sort((a, b) => b.difference - a.difference);
      const words = m.busiest < GAP_SHOPPERS ? `Too few shoppers to suggest a family: that takes ${GAP_SHOPPERS} in one week.`
        : flagged.length ? `Consider restocking: ${flagged.map(r => label(r.family)).join(', ')}. Shopper demand for ${flagged.length > 1 ? 'these' : 'this'} was clearly above your menu today.`
        : 'No family to suggest: none has demand clearly above your menu today.';
      restock.replaceChildren(note(`${sample} ${readable}`), el('p', 'demand-answer', words),
        ...compared(m.mix, menu.mix, rows, 'shoppers in one week', ' that month, and the menu here is today\'s'));
    }

    const partly = `"At least" and "at most" are there because a week in which a product matched fewer than ${d.minimum} shoppers is not given as a number.`;
    if (!m.top.length) top.replaceChildren(note(sample), el('p', 'demand-thin', `Not enough data yet. No product matched ${d.minimum} shoppers in one week.`));
    else top.replaceChildren(note(sample), table('Products that matched the most shoppers', ['Product', 'Weekly counts matched', 'In stock today'],
      m.top.map(p => [named(p), `${p.exact ? '' : 'at least '}${p.matched} of ${m.counts}`, p.inStock ? 'Yes' : 'No'])),
      note(`"Matched" counts shoppers at Close match or Related profile. ${partly} Whether a close match smells alike is still being tested.`));

    if (!m.few) few.replaceChildren(note(sample), el('p', 'demand-thin', 'Too few shoppers to say which products matched few.'));
    else if (!m.few.judged) few.replaceChildren(note(sample), el('p', 'demand-thin', 'No product in stock today has a panel NOSE can read and was listed since the first week counted.'));
    else {
      const f = m.few, looked = `the ${f.judged} in-stock ${f.judged === 1 ? 'product' : 'products'} looked at`;
      few.replaceChildren(note(sample), el('p', 'demand-answer', f.found ? `${f.found} of ${looked} matched few${f.found > f.products.length ? `; the ${f.products.length} lowest are listed` : ''}.` : `None of ${looked} matched few.`),
        ...(f.found ? [table('Products that matched few', ['Product', 'Weekly counts matched'], f.products.map(p => [named(p), `${p.exact ? '' : 'at most '}${p.atMost} of ${m.counts}`]))] : []),
        note(`"Few" means fewer than one in four of the month's weekly counts. NOSE chose that rule; it has not been tested against sales. Only products in stock today, with a panel NOSE can read, and listed since the first week counted are looked at. One that was out of stock for part of the month can be here for that reason alone.${f.found ? ` ${partly}` : ''}`));
    }
  }

  /* 'Weekly' or 'Monthly' */
  function show(view) {
    ['Weekly', 'Monthly'].forEach(v => {
      $(`demand${v}`).hidden = v !== view;
      $(`demandShow${v}`).setAttribute('aria-pressed', String(v === view));
    });
  }
  ['Weekly', 'Monthly'].forEach(v => $(`demandShow${v}`).addEventListener('click', () => show(v)));

  const SAYS = {
    401: 'That key did not open a page. Check that it is your view key, starting nvk_, and that all of it was pasted.',
    404: 'This page is not switched on yet.',
    other: 'The figures could not be read just now. Try again in a minute.'
  };
  const say = text => { $('demandMessage').textContent = text; $('demandMessage').hidden = !text; };
  function open(d, view) {
    draw(d); drawMonth(d); show(view);
    $('demandSignIn').hidden = true;
    $('demandFigures').hidden = false;
    $('demandStore').focus();
  }
  if (location.hash === '#sample') {
    $('demandForm').hidden = true;
    $('demandClose').hidden = true;
    $('demandUnverified').textContent = 'Every shopper and vote count here is an example, made up to show the report. None is a result from any store.';
    fetch('/b2b/sample/report.json', { credentials: 'omit' })
      .then(r => (r.ok ? r.json() : Promise.reject(new Error('sample'))))
      .then(d => open(d, 'Monthly')).catch(() => say(SAYS.other));
  }
  $('demandForm').addEventListener('submit', async event => {
    event.preventDefault();
    const button = $('demandOpen'), field = $('demandKey');
    say('');
    button.disabled = true;
    try {
      const r = await fetch('/.netlify/functions/b2b-demand-view', {
        headers: { authorization: `Bearer ${field.value.trim()}` }, cache: 'no-store', credentials: 'omit' });
      if (!r.ok) { say(SAYS[r.status] || SAYS.other); return; }
      const d = await r.json();
      open(d, 'Weekly');
      field.value = '';
    } catch (e) { say(SAYS.other); } finally { button.disabled = false; }
  });
  $('demandClose').addEventListener('click', () => {
    ['demandMix', 'demandTrend', 'demandGap', 'demandProducts', 'demandStore',
     'monthTitle', 'monthWeeks', 'monthMix', 'monthRestock', 'monthTop', 'monthFew'].forEach(id => $(id).replaceChildren());
    $('demandFigures').hidden = true;
    $('demandSignIn').hidden = false;
    $('demandKey').focus();
  });
  return api;
});
