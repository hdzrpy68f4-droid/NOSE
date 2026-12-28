/* NOSE - budtender mode, /b2b/counter/. PARSER-HANDOFF s14, "Budtender mode".
 *
 * Staff open their store's menu with its public key, ask a shopper which
 * aromas they like - three either-or questions, or the app's own aroma picker -
 * and see the in-stock batches closest to the answer.
 *
 * NOTHING ABOUT A SHOPPER IS KEPT OR SENT. The answers live in this script's
 * memory until "Next shopper" or a reload. The one request is for the menu, and
 * it carries the store's public key alone. This file writes to no storage and no
 * cookie; the public key sits after the # of the page's own address, so a
 * bookmark reopens the menu.
 *
 * No maths of its own: the picks and their score are js/aroma-picks, as in the
 * app; what may be ranked, and in what order, is js/b2b-rank's rank(); every
 * bar is js/aroma-bar's. Aroma only.
 */
(function () {
  'use strict';
  const { matchBand } = window.NoseMatch;
  const { FAMILIES, renderBar } = window.NoseBar;
  const { MAX_PICKS, LIMIT_WORDS, picksProfile, picksScore, picksPart, mountKeys } = window.NosePicks;
  const { rank } = window.NoseRank;

  /* Each family once, in three pairs, so three answers are three picks. The
     words under an answer are the family's own (FAMILIES). */
  const QUESTIONS = [
    ['Bright peel or damp earth?', 'citrus', 'earthy'],
    ['Dry spice or resinous pine?', 'spice', 'pine'],
    ['Flowers or fresh herbs?', 'floral', 'herbal']
  ];
  const FORMS = [['flower', 'Flower'], ['pre-roll', 'Pre-roll'], ['vape', 'Vape'], ['concentrate', 'Concentrate']];
  const ROUTES = ['smoking', 'inhalation'];
  const PAGE = 5;                      // products shown at a time
  const REREAD_MS = 10 * 60 * 1000;    // a menu older than this is read again for the next shopper
  const PUBLIC_KEY = /^npk_[0-9a-f]{64}$/;
  const SAYS = {
    shape: 'That is not a public key. It starts with npk_ and is 68 characters long. Never type your secret key here.',
    403: 'That key did not open a menu. Check that it is your current public key.',
    404: 'Budtender mode is not switched on yet.',
    empty: 'This menu has nothing in stock that NOSE can list. Check your last catalog upload.',
    other: 'The menu could not be read just now. Try again in a minute.'
  };

  const $ = id => document.getElementById(id);
  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  }
  const label = key => FAMILIES[key].label;

  let menu = null;      // { address, name, batches, readAt }
  let form = null;      // the product type asked for
  let picks = [];       // the shopper's answer, and all there is of it
  let entries = [];     // the last ranking
  let shown = 0;

  /* ------------------------------------------------------------- the menu */

  const say = text => { $('counterMessage').textContent = text; $('counterMessage').hidden = !text; };
  function screen(id) {
    ['counterOpen', 'counterAsk', 'counterResults'].forEach(s => { $(s).hidden = s !== id; });
    window.scrollTo(0, 0);
  }
  const listed = f => rankBy(f, ['citrus']).length > 0;   // any batch rank() would list, whatever the pick

  /* The made-up menus, files on this site: the widget demo's, and the sample
     store's before and after its inventory file (scripts/b2b-sample-store.js). */
  const MADE_UP = { demo: '/b2b/demo/test-store.json', sample: '/b2b/sample/menu.json', 'sample-before': '/b2b/sample/menu-before.json' };
  const madeUp = address => Object.hasOwn(MADE_UP, address);
  async function read(address) {
    const r = await fetch(madeUp(address) ? MADE_UP[address] : `/.netlify/functions/b2b-menu?key=${address}`, { credentials: 'omit' });
    if (!r.ok) throw Object.assign(new Error('menu'), { status: r.status });
    const d = await r.json();
    return { address, name: address === 'demo' ? 'Made-up menu' : d.name, batches: d.batches, readAt: Date.now() };
  }
  let asked = 0;
  async function open(address) {
    const mine = ++asked;
    say('');
    $('counterStart').disabled = true;
    try {
      const got = await read(address);
      if (mine !== asked) return;
      menu = got;
      if (!FORMS.some(([f]) => listed(f))) { menu = null; say(SAYS.empty); return; }
      nextShopper();
    } catch (e) {
      if (mine === asked) say(SAYS[e.status] || SAYS.other);
    } finally { if (mine === asked) $('counterStart').disabled = false; }
  }
  /* Between shoppers, and only then, a menu that has been open a while is read
     again. If it cannot be, the old one stays, with the time it was read. */
  async function reread() {
    const mine = asked;
    try {
      const got = await read(menu.address);
      if (mine !== asked) return;
      const old = menu;
      menu = got;
      if (!FORMS.some(([f]) => listed(f))) { menu = old; return; }
      drawAsk();
    } catch (e) { /* the old menu, and its time, stay */ }
  }
  function fromAddress() {
    const address = location.hash.slice(1);
    if (madeUp(address) || PUBLIC_KEY.test(address)) { open(address); return; }
    asked++; menu = null; picks = []; entries = [];
    $('counterStart').disabled = false;
    say(address.startsWith('n') ? SAYS.shape : '');
    screen('counterOpen');
  }

  /* ------------------------------------------------------------- the asking */

  /* No purchases stand behind picks, so the store's THC and CBD guardrail,
     which is a distance from what a shopper bought, has nothing to measure. */
  function rankBy(category, chosen) {
    return rank(menu, { vector: picksProfile(chosen), basis: { used: [] } },
      { category, routes: ROUTES, guardrail: {}, score: terps => picksScore(chosen, terps) });
  }

  const keys = mountKeys($('counterKeys'), $('counterLimit'), chosen => { picks = chosen; drawPicks(); });
  function drawPicks() {
    document.querySelectorAll('#counterQuestions button').forEach(b => b.setAttribute('aria-pressed', String(picks.includes(b.dataset.family))));
    renderBar('counterPickBar', picksProfile(picks));
    $('counterShow').disabled = !picks.length;
  }
  function setPicks(chosen) { picks = chosen; keys.set(chosen); picks = keys.get(); drawPicks(); }

  QUESTIONS.forEach(([question, ...pair]) => {
    const set = el('fieldset', 'counter-question');
    set.append(el('legend', '', question));
    pair.forEach(key => {
      const b = el('button'); b.type = 'button'; b.dataset.family = key; b.setAttribute('aria-pressed', 'false');
      const swatch = el('i', `bg-${key}`); swatch.setAttribute('aria-hidden', 'true');
      b.append(swatch, el('strong', '', label(key)), el('span', '', FAMILIES[key].description));
      b.addEventListener('click', () => {
        const others = picks.filter(k => !pair.includes(k));
        if (!picks.includes(key) && others.length >= MAX_PICKS) { $('counterLimit').textContent = LIMIT_WORDS; return; }
        setPicks(picks.includes(key) ? picks.filter(k => k !== key) : [...others, key]);
      });
      set.append(b);
    });
    $('counterQuestions').append(set);
  });
  $('counterQuestions').append(el('p', 'counter-note', 'Leave a question blank if neither appeals.'));

  function way(byPicker) {
    $('counterByQuestion').setAttribute('aria-pressed', String(!byPicker));
    $('counterByPicker').setAttribute('aria-pressed', String(byPicker));
    $('counterQuestions').hidden = byPicker;
    $('counterPicker').hidden = !byPicker;
    $('counterLimit').textContent = '';
  }
  $('counterByQuestion').addEventListener('click', () => way(false));
  $('counterByPicker').addEventListener('click', () => way(true));

  function drawAsk() {
    const time = new Date(menu.readAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    $('counterMenu').textContent = `${menu.name}. Menu read at ${time}.`;
    const forms = FORMS.filter(([f]) => listed(f));
    if (!forms.some(([f]) => f === form)) form = forms[0][0];
    $('counterForms').replaceChildren(...forms.map(([f, words]) => {
      const b = el('button', '', words); b.type = 'button'; b.setAttribute('aria-pressed', String(f === form));
      b.addEventListener('click', () => {
        form = f;
        $('counterForms').querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
      });
      return b;
    }));
  }
  function nextShopper() {
    entries = []; shown = 0; form = null;
    $('counterList').replaceChildren(); $('counterPicked').textContent = '';
    setPicks([]);
    ask();
    if (Date.now() - menu.readAt > REREAD_MS) reread();
  }
  function ask() { drawAsk(); $('counterLimit').textContent = ''; screen('counterAsk'); $('counterAskTitle').focus({ preventScroll: true }); }

  /* ------------------------------------------------------------ the matches */

  const named = b => (b.brand ? `${b.name}, ${b.brand}` : b.name);
  function card(entry) {
    const b = entry.batch, li = el('li', 'counter-card');
    const head = el('div', 'counter-card-head');
    const score = el('p', 'counter-score', entry.label);
    score.append(' ', el('b', '', String(entry.shown)));
    head.append(el('h2', '', b.name), score);
    const bar = el('div'); renderBar(bar, b.terps);
    const part = Math.round(picksPart(picks, b.terps) * 100);
    li.append(head, el('p', 'counter-note', `${b.brand ? `${b.brand}. ` : ''}Batch ${b.batch_id}`), bar,
      el('p', 'counter-why', `${picks.map(label).join(' and ')} ${picks.length === 1 ? 'makes' : 'make'} up ${part}% of its measured aroma.`));
    return li;
  }
  function showMore() {
    const scored = entries.filter(e => !e.unscored), first = shown;
    shown = Math.min(scored.length, shown + PAGE);
    $('counterList').append(...scored.slice(first, shown).map(card));
    $('counterMore').hidden = shown >= scored.length;
    if (first) { const h = $('counterList').children[first].querySelector('h2'); h.tabIndex = -1; h.focus(); }
  }
  /* The two closest bands' names, as matchBand() gives them. */
  const CLOSE = [matchBand(1)[1], matchBand(0.75)[1]];
  function showMatches() {
    entries = rankBy(form, picks); shown = 0;
    const words = FORMS.find(([f]) => f === form)[1];
    const scored = entries.filter(e => !e.unscored), out = entries.filter(e => e.unscored);
    $('counterPicked').textContent = `${words}. Picks: ${picks.map(label).join(', ')}.`;
    $('counterNone').textContent = !scored.length ? 'Nothing of this type has a terpene panel NOSE can compare.'
      : 'Nothing of this type is close to these picks today. These come nearest.';
    $('counterNone').hidden = scored.length > 0 && CLOSE.includes(scored[0].band);
    $('counterList').replaceChildren();
    showMore();
    $('counterOut').hidden = !out.length;
    $('counterOut').open = false;
    $('counterOut').querySelector('summary').textContent = `${out.length} not compared: no terpene panel NOSE can read`;
    $('counterOut').querySelector('ul').replaceChildren(...out.map(e => el('li', '', named(e.batch))));
    screen('counterResults');
    $('counterResultsTitle').focus({ preventScroll: true });
  }

  /* -------------------------------------------------------------- the page */

  $('counterForm').addEventListener('submit', event => {
    event.preventDefault();
    const key = $('counterKey').value.trim();
    $('counterKey').value = '';
    if (!PUBLIC_KEY.test(key)) { say(SAYS.shape); return; }   // never sent, nor put in the address
    if (location.hash === `#${key}`) open(key); else location.hash = key;
  });
  $('counterShow').addEventListener('click', showMatches);
  $('counterMore').addEventListener('click', showMore);
  $('counterChange').addEventListener('click', ask);
  $('counterNext').addEventListener('click', () => { way(false); nextShopper(); });
  window.addEventListener('hashchange', fromAddress);
  fromAddress();
})();
