/* NOSE - the dispensary widget's demo page, b2b/demo/. It plays the store's
 * page: it hands <nose-matches> what the presenter sets in the form - a
 * made-up purchase list typed in, never a real shopper's - records consent
 * when the widget asks, and lists the events the widget fires. The test
 * store's feed is b2b/demo/test-store.json (scripts/b2b-demo-feed.js).
 * Nothing typed here leaves the page. Not linked from the site; noindex.
 * PARSER-HANDOFF s14, "The widget".
 */
(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const widget = $('demoWidget');
  const form = $('demoForm');
  if (!widget || !form) return;

  /* An example purchase list, made up, dated back from today so it stays
     inside the test store's twelve-month window: the shopper's usual, bought
     three times and now sold out; two more flower products; a flower batch
     whose report was refused, and one with no reading; a pre-roll; a vape; a
     batch this store never listed; and a purchase from before the window. */
  const day = back => new Date(Date.now() - back * 86400000).toISOString().slice(0, 10);
  const EXAMPLE = [['DB-1106', 11], ['DB-1120', 20], ['DB-1106', 40], ['DB-1106', 75], ['DB-1115', 117], ['DB-1103', 152],
                   ['DB-1119', 173], ['DB-1130', 215], ['DB-1118', 236], ['DB-9999', 271], ['DB-1112', 432]];
  $('demoPurchases').value = EXAMPLE.map(([id, back]) => `${id} ${day(back)}`).join('\n');

  function purchases() {
    return $('demoPurchases').value.split('\n').map(l => l.trim()).filter(Boolean).map(l => {
      const [batchId, when] = l.split(/[\s,]+/);
      return { batchId, day: when || '' };
    });
  }
  function routes() {
    return ['demoRouteSmoking', 'demoRouteInhalation'].map($).filter(c => c.checked).map(c => c.value);
  }
  /* The look switches. Until a presenter touches one, its attribute is left
     off, so the page opens with the widget exactly as the store would write
     it. A switch for another setting's option (tailoring, launcher) is hidden
     and its attribute removed. */
  const SWITCHES = [
    ['look', 'demoLook', 'nose', null],
    ['tailor', 'demoTailor', 'inherit', () => $('demoLook').value === 'native'],
    ['size', 'demoSize', 'default', null],
    ['display', 'demoDisplay', 'inline', null],
    ['launcher', 'demoLauncher', 'chip', () => $('demoDisplay').value === 'discreet']
  ];
  const touched = new Set();
  function applySwitches() {
    for (const [attr, id, def, shownWhen] of SWITCHES) {
      const field = $(id).closest('.demo-field');
      const shown = !shownWhen || shownWhen();
      field.hidden = !shown;
      const v = $(id).value;
      if (!shown || v === 'default' || (v === def && !touched.has(id))) widget.removeAttribute(attr);
      else widget.setAttribute(attr, v);
    }
  }
  form.addEventListener('change', e => { if (e.target && e.target.id) touched.add(e.target.id); }, true);

  function apply() {
    widget.setAttribute('mode', $('demoMode').value);
    widget.setAttribute('consent', $('demoConsent').value);
    widget.setAttribute('group', $('demoGroup').value);
    widget.setAttribute('strings', $('demoStrings').value);
    widget.setAttribute('category', $('demoCategory').value);
    widget.setAttribute('routes', JSON.stringify(routes()));
    applySwitches();
    if ($('demoProduct').value) widget.setAttribute('product', $('demoProduct').value);
    /* As a store's page should: the purchase list only once the shopper has
       said yes. The widget ignores it otherwise anyway. */
    if ($('demoConsent').value === 'granted') widget.setAttribute('purchases', JSON.stringify(purchases()));
    else widget.removeAttribute('purchases');
    explainQuiet();
  }

  /* When the widget shows nothing, the demo says why - in its own words,
     not the widget's: the widget itself stays silent. */
  function explainQuiet() {
    setTimeout(() => {
      const empty = !widget.shadowRoot || widget.shadowRoot.textContent.trim() === '';
      const why = $('demoGroup').value === 'control' ? 'Control group: the widget shows nothing, and loads and sends nothing.'
        : $('demoConsent').value === 'denied' ? 'The shopper said no: the widget shows nothing and never reads the purchases.'
        : $('demoMode').value === 'sold-out' ? 'Nothing to show: the product bought most has a batch in stock, or no purchase counts.'
        : $('demoMode').value === 'vote' ? 'Nothing to show: that product was not bought, has no terpene panel available, or nothing else bought in its category has one.'
        : 'Nothing to show for these settings.';
      $('demoQuiet').textContent = why;
      $('demoQuiet').hidden = !empty;
    }, 400);
  }
  /* ?view=pitch (since 2026-11-15, PARSER-HANDOFF s14, "A front door for
     dispensaries"): the page opens on the widget, its consent prompt ready
     and the example purchases loaded, with one line saying it is made up;
     the developer controls and the batch list wait behind a button. Without
     the parameter the page is as before. */
  if (new URLSearchParams(location.search).get('view') === 'pitch') {
    const main = $('main');
    main.classList.add('demo-pitch');
    form.hidden = true;
    const menu = document.querySelector('.demo-menu');
    if (menu) menu.hidden = true;
    $('demoPitchNote').hidden = false;
    $('demoPitchControls').hidden = false;
    $('demoShowControls').addEventListener('click', () => {
      const open = form.hidden;
      form.hidden = !open;
      if (menu) menu.hidden = !open;
      main.classList.toggle('demo-pitch', !open);
      $('demoShowControls').setAttribute('aria-expanded', String(open));
      $('demoShowControls').textContent = open ? 'Hide the developer controls' : 'Show the developer controls';
    });
  }
  form.addEventListener('submit', e => { e.preventDefault(); apply(); });
  form.addEventListener('change', apply);

  $('demoReset').addEventListener('click', () => {
    try { localStorage.removeItem('nose-matches-removed'); localStorage.removeItem('nose-matches-voted'); } catch (e) {}
    location.reload();
  });

  /* What the page is told. */
  function told(text) {
    const li = document.createElement('li');
    li.textContent = text;
    $('demoEvents').prepend(li);
    $('demoNoEvents').hidden = true;
  }
  widget.addEventListener('nose:consent', () => {
    told('nose:consent - the shopper said yes; the page records it and sets consent="granted"');
    $('demoConsent').value = 'granted';
    apply();
  });
  widget.addEventListener('nose:palate-removed', e => told(`nose:palate-removed - ${e.detail.batchId} out of the palate`));
  widget.addEventListener('nose:palate-restored', e => told(`nose:palate-restored - ${e.detail.batchId} back in the palate`));

  /* ?concepts=1: for pitches only. The page reads /b2b/demo/concepts.json -
     a file that is not in the repository - and, if it is there, offers a
     "Store concept" menu that restyles the made-up shop block with one
     store's font, colours and four tokens. Without the parameter nothing here
     runs: no request, nothing added to the page. Any answer but 200 JSON
     adds nothing and says nothing. The values reach the page only through a
     constructable stylesheet, and only after passing an allow-list. */
  if (new URLSearchParams(location.search).get('concepts') === '1' && 'adoptedStyleSheets' in document) {
    const HEX = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;
    const FONT = /^[A-Za-z0-9 ,'"-]+$/;
    const px = (v, lo, hi) => {
      const m = typeof v === 'string' && /^(\d{1,2}(?:\.\d+)?)px$/.exec(v);
      return m && +m[1] >= lo && +m[1] <= hi ? v : null;
    };
    const hex = v => (typeof v === 'string' && HEX.test(v) ? v : null);
    const font = v => (typeof v === 'string' && v.length <= 200 && FONT.test(v) && !/url\(/i.test(v) ? v : null);
    const rule = (sel, pairs) => {
      const body = pairs.filter(p => p[1]).map(p => `${p[0]}:${p[1]}`).join(';');
      return body ? `${sel}{${body}}` : '';
    };
    const sheet = new CSSStyleSheet();
    const attach = text => {
      sheet.replaceSync(text);
      document.adoptedStyleSheets = text ? [sheet] : [];
    };
    fetch('/b2b/demo/concepts.json', { credentials: 'omit' })
      .then(r => (r.status === 200 ? r.json() : null))
      .then(list => {
        if (!Array.isArray(list)) return;
        const concepts = list.filter(c => c && typeof c.id === 'string' && typeof c.label === 'string' && c.label.length <= 80);
        if (!concepts.length) return;
        const label = document.createElement('label');
        label.className = 'demo-field';
        const span = document.createElement('span');
        span.textContent = 'Store concept';
        const select = document.createElement('select');
        select.id = 'demoConcept';
        select.name = 'concept';
        const none = document.createElement('option');
        none.value = '';
        none.textContent = 'None';
        select.append(none);
        concepts.forEach((c, i) => {
          const o = document.createElement('option');
          o.value = String(i);
          o.textContent = c.label;
          select.append(o);
        });
        label.append(span, select);
        $('demoLook').closest('.demo-field').before(label);
        const line = document.createElement('p');
        line.id = 'demoConceptLine';
        line.className = 'demo-concept';
        line.hidden = true;
        $('demoStageTitle').after(line);
        select.addEventListener('change', e => {
          e.stopPropagation();   /* the menu is not one of the widget's settings */
          const c = concepts[select.value];
          if (!c) { attach(''); line.hidden = true; apply(); return; }
          attach([
            rule('.demo-shop', [['font-family', font(c.fontFamily)], ['color', hex(c.text)], ['background', hex(c.background)]]),
            rule('#demoWidget', [['--nose-accent', hex(c.accent)], ['--nose-surface', hex(c.surface)],
                                 ['--nose-radius', px(c.radius, 0, 24)], ['--nose-gap', px(c.gap, 4, 24)]])
          ].join('\n'));
          line.textContent = `Concept for ${c.label} — not affiliated, not approved. Internal only.`;
          line.hidden = false;
          apply();   /* the widget reads the four tokens again */
        });
      })
      .catch(() => {});
  }

  /* The test store's batches, for the presenter to pick from. */
  fetch(widget.getAttribute('feed'), { credentials: 'omit' })
    .then(r => (r.ok ? r.json() : null))
    .then(feed => {
      if (!feed || !Array.isArray(feed.batches)) return;
      const body = $('demoMenu');
      const products = new Map();
      for (const b of feed.batches) {
        const tr = document.createElement('tr');
        const panel = b.usable === true ? `read (${b.lab})` : b.usable === false ? 'refused' : 'no reading';
        [b.batch_id, b.brand ? `${b.name} · ${b.brand}` : b.name, b.category, b.in_stock ? 'yes' : 'no', panel].forEach(text => {
          const td = document.createElement('td');
          td.textContent = text;
          tr.append(td);
        });
        body.append(tr);
        if (!products.has(b.product_id)) products.set(b.product_id, b.name);
      }
      const select = $('demoProduct');
      for (const [id, name] of products) {
        const o = document.createElement('option');
        o.value = id;
        o.textContent = `${name} (${id})`;
        select.append(o);
      }
      select.value = 'D-103';
      apply();
    })
    .catch(() => {});
})();
