#!/usr/bin/env node
'use strict';
/* NOSE - the one-page pilot offer for a dispensary chain, as a PDF.
 *
 *   node scripts/pilot-offer.js                    docs/sales/NOSE-pilot-offer.pdf, the price left blank
 *   node scripts/pilot-offer.js --list-price 100   b2b-out/NOSE-pilot-offer.pdf, with that list price per
 *                                                  location per month and half of it for the pilot;
 *                                                  --minimum 500 after it adds a chain's monthly minimum,
 *                                                  then --from 11:80 (as often as needed) a lower price for
 *                                                  every location of a chain with 11 or more; that one is
 *                                                  b2b-out/NOSE-pilot-offer-volume.pdf
 *
 * This repository is public: a copy with a price goes to b2b-out/, which git
 * ignores, and the committed one never has a price. The words are
 * docs/sales/pilot-offer.html. Needs Playwright's Chromium, as the browser gates do.
 * PARSER-HANDOFF s14, "The sales kit". */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const BLANK = '<span class="blank">$ __________</span>';

/* An amount as typed, and half of it: [100, 50] as '$100', '$50'. */
function amounts(typed, option) {
  if (!/^\d{1,6}(\.\d{2})?$/.test(typed) || Number(typed) === 0) throw new Error(`${option} takes a plain amount, such as 100 or 99.50`);
  const cents = Math.round(Number(typed) * 100), half = Math.floor(cents / 2);   // an odd cent goes to the store
  const digits = cents % 100 || half % 100 ? 2 : 0;
  return [cents, half].map(c => `$${(c / 100).toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })}`);
}

/* The page's HTML: price null for the blank, or the list price as typed; the
   chain's monthly minimum only when one is given, halved for the pilot too;
   steps, '11:80' each, the lower prices by size, which cover every location. */
function page(price, minimum = null, steps = []) {
  if (price === null && (minimum !== null || steps.length)) throw new Error('--minimum and --from go with --list-price');
  const [list, half] = price === null ? [BLANK, BLANK] : amounts(price, '--list-price');
  let sentence = '';
  if (minimum !== null) {
    const [full, pilot] = amounts(minimum, '--minimum');
    sentence = ` The minimum is ${full} a month per chain, ${pilot} during the pilot.`;
  }
  let prices = `    <div><span>List price, per location a month</span><b>${list}</b></div>
    <div><span>Pilot, months 1 to 3 (half)</span><b>${half}</b></div>`;
  if (steps.length) {
    const sizes = [[1, price], ...steps.map(s => { const [n, p] = s.split(':'); return [/^\d{1,4}$/.test(n) ? Number(n) : 0, p ?? '']; })];
    const rows = sizes.map(([from, p], i) => {
      const next = sizes[i + 1], money = amounts(p, '--from');
      if (next && !(next[0] > from && Number(next[1]) < Number(p))) throw new Error('--from takes a size and a price, such as 11:80, each step larger and cheaper than the last');
      return `    <div class="size"><span>${next ? `${from} to ${next[0] - 1}` : `${from} or more`}</span><b>${money[0]}</b><b>${money[1]}</b></div>`;
    });
    prices = ['    <div class="size"><span>Locations</span><span>List price</span><span>Pilot (half)</span></div>', ...rows].join('\n');
    sentence = ` Every location pays the monthly price for your chain&rsquo;s size.${sentence}`;
  }
  const { builtFiles } = require('./lib/built.js');
  const font = stem => {
    const [f] = builtFiles(path.join(ROOT, 'css/fonts'), stem, 'woff2');
    return `data:font/woff2;base64,${fs.readFileSync(path.join(ROOT, 'css/fonts', f)).toString('base64')}`;
  };
  const read = f => fs.readFileSync(path.join(ROOT, 'docs/sales', f), 'utf8');
  const css = read('pilot-offer.css').replace('{{fraunces}}', () => font('fraunces')).replace('{{hanken}}', () => font('hanken-grotesk'));
  const linked = /<link rel="stylesheet" href="(\/css\/tokens[^"]*)">/;   // a page printed from no address can fetch nothing
  return read('pilot-offer.html')
    .replace(linked, (_, href) => `<style>${fs.readFileSync(path.join(ROOT, href), 'utf8')}${css}</style>`)
    .replace('{{prices}}', () => prices).replace('{{minimum}}', () => sentence);
}

async function main(argv) {
  const shape = argv.filter((_, i) => i % 2 === 0).join(' ');
  if (argv.length % 2 || !/^(--list-price( --minimum( --from)*)?)?$/.test(shape)) throw new Error('usage: node scripts/pilot-offer.js [--list-price 100 [--minimum 500 [--from 11:80 ...]]]');
  const [price, minimum] = [argv[1] ?? null, argv[3] ?? null], steps = argv.slice(4).filter((_, i) => i % 2);
  const out = path.join(ROOT, price === null ? 'docs/sales' : 'b2b-out', `NOSE-pilot-offer${steps.length ? '-volume' : ''}.pdf`);
  const html = page(price, minimum, steps);
  const browser = await require('playwright').chromium.launch();
  try {
    const p = await browser.newPage();
    await p.setContent(html, { waitUntil: 'load' });
    await p.evaluate(() => document.fonts.ready);
    const pdf = await p.pdf({ format: 'Letter', printBackground: true, preferCSSPageSize: true });
    const pages = (pdf.toString('latin1').match(/\/Type\s*\/Page\b/g) || []).length;
    if (pages !== 1) throw new Error(`the offer came out at ${pages} pages, not one - shorten docs/sales/pilot-offer.html`);
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, pdf);
  } finally { await browser.close(); }
  console.log(`wrote ${path.relative(ROOT, out).split(path.sep).join('/')}: one page, ${price === null ? 'the price left blank' : 'with the price'}`);
}

module.exports = { page };
if (require.main === module) main(process.argv.slice(2)).catch(e => { console.error(`pilot-offer: ${require('../netlify/functions/lib/db.js').scrub(e)}`); process.exit(1); });
