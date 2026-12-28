/* NOSE - the break-even calculator, /dispensaries/roi/. build.sh fingerprints
 * it: js/roi.<hash>.js. PARSER-HANDOFF s14, "Pilot proof kit".
 *
 * How much sales would have to rise for NOSE to pay for itself, from the
 * store's own figures. It holds no price, no example and no expected lift.
 * What is typed stays in the page: no request, no storage, no address.
 *
 *   cost = price x locations;  extra sales = cost / margin;  lift = extra / sales
 */
(function () {
  'use strict';

  /* A number as people type one - 1250000, 1,250,000, $1,250,000.50, 45% - or
     null. "1.250,00" and "1,25" are refused, not guessed at. */
  function readNumber(text) {
    const t = String(text).trim().replace(/^\$\s*/, '').replace(/\s*%$/, '');
    if (!/^(\d+|\d{1,3}(,\d{3})+)(\.\d+)?$|^\.\d+$/.test(t)) return null;
    const v = Number(t.replace(/,/g, ''));
    return Number.isFinite(v) ? v : null;
  }

  /* margin and reach are shares, 0 to 1. reach may be null: not given. */
  function breakEven({ locations, sales, margin, price, reach = null }) {
    const cost = price * locations;
    const extra = cost / margin;
    return { cost, extra, each: extra / locations, lift: extra / sales, reachLift: reach === null ? null : extra / (sales * reach) };
  }

  /* Rounded up, so a lift never reads smaller than it is; the 1e-9 keeps a
     sum such as 0.07 x 100 from rounding up on its last binary digit. */
  const up = (v, d) => Math.ceil(v * 10 ** d - 1e-9) / 10 ** d;
  const percent = share => {
    const p = up(share * 100, 2);
    return share < 0.0001 ? 'under 0.01%' : `${p.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%`;
  };
  const dollars = v => `$${up(v, 0).toLocaleString('en-US')}`;

  const share = v => v > 0 && v <= 100;
  const FIELDS = {
    locations: { id: 'roiLocations', ok: v => Number.isInteger(v) && v >= 1, say: 'Enter a whole number, 1 or more.' },
    sales: { id: 'roiSales', ok: v => v > 0, say: 'Enter an amount above 0, such as 1,250,000.' },
    margin: { id: 'roiMargin', ok: share, say: 'Enter a percentage above 0, up to 100.', share: true },
    price: { id: 'roiPrice', ok: v => v > 0, say: 'Enter an amount above 0.' },
    reach: { id: 'roiReach', ok: share, say: 'Enter a percentage above 0, up to 100, or leave it empty.', share: true, optional: true }
  };

  const api = { readNumber, breakEven, percent, dollars };
  if (typeof module !== 'undefined' && module.exports) { module.exports = api; return; }

  const $ = id => document.getElementById(id);
  const form = $('roiForm');
  if (!form) return;

  /* An error shows once a box is left, and goes as soon as it is right. */
  function read(name, left) {
    const f = FIELDS[name], input = $(f.id), error = $(`${f.id}Error`);
    const empty = input.value.trim() === '';
    const v = empty ? null : readNumber(input.value);
    const good = v !== null && f.ok(v);
    if (good || empty) { input.removeAttribute('aria-invalid'); error.hidden = true; error.textContent = ''; }
    else if (left) { input.setAttribute('aria-invalid', 'true'); error.textContent = f.say; error.hidden = false; }
    return { value: good ? (f.share ? v / 100 : v) : null, wrong: !good && !(empty && f.optional), empty };
  }

  function draw(left) {
    const got = {};
    let wrong = 0, bad = 0;
    for (const name of Object.keys(FIELDS)) {
      const r = read(name, left === FIELDS[name].id);
      got[name] = r.value;
      if (r.wrong) wrong++;
      if (r.wrong && !r.empty) bad++;
    }
    $('roiRows').hidden = wrong > 0;
    if (wrong) {
      $('roiLift').textContent = '–';
      $('roiSummary').textContent = bad ? 'Check the numbers to see it.' : 'Fill in the first four boxes to see it.';
      return;
    }
    const r = breakEven(got);
    $('roiLift').textContent = percent(r.lift);
    $('roiSummary').textContent = `Sales would have to rise ${percent(r.lift)}, about ${dollars(r.extra)} a month, for NOSE to pay for itself.`;
    $('roiCost').textContent = dollars(r.cost);
    $('roiExtra').textContent = dollars(r.extra);
    $('roiEach').textContent = dollars(r.each);
    $('roiReachRow').hidden = r.reachLift === null;
    $('roiReachLift').textContent = r.reachLift === null ? '' : percent(r.reachLift);
  }

  form.addEventListener('submit', e => e.preventDefault());
  form.addEventListener('input', () => draw());
  form.addEventListener('focusout', e => draw(e.target.id));
  draw();   /* a browser may put back what was typed before a reload */
}());
