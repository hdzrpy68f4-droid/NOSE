#!/usr/bin/env node
'use strict';
/* NOSE - the one-page pilot offer for a dispensary chain, as a PDF.
 *
 *   node scripts/pilot-offer.js                    docs/sales/NOSE-pilot-offer.pdf, the price left blank
 *   node scripts/pilot-offer.js --list-price 100   b2b-out/NOSE-pilot-offer.pdf, with that list price per
 *                                                  location per month and half of it for the pilot
 *
 * This repository is public: a copy with a price goes to b2b-out/, which git
 * ignores, and the committed one never has a price. The words are
 * docs/sales/pilot-offer.html. Needs Playwright's Chromium, as the browser gates do.
 * PARSER-HANDOFF s14, "The sales kit". */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const BLANK = '<span class="blank">$ __________</span>';

/* The page's HTML: price null for the blank, or the list price as typed. */
function page(price) {
  let list = BLANK, half = BLANK;
  if (price !== null) {
    if (!/^\d{1,6}(\.\d{2})?$/.test(price) || Number(price) === 0) throw new Error('--list-price takes a plain amount, such as 100 or 99.50');
    const cents = Math.round(Number(price) * 100), pilot = Math.floor(cents / 2);   // an odd cent goes to the store
    const digits = cents % 100 || pilot % 100 ? 2 : 0;
    [list, half] = [cents, pilot].map(c => `$${(c / 100).toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })}`);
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
    .replace('{{list}}', () => list).replace('{{pilot}}', () => half);
}

async function main(argv) {
  if (argv.length && !(argv.length === 2 && argv[0] === '--list-price')) throw new Error('usage: node scripts/pilot-offer.js [--list-price 100]');
  const price = argv.length ? argv[1] : null;
  const out = path.join(ROOT, price === null ? 'docs/sales' : 'b2b-out', 'NOSE-pilot-offer.pdf');
  const html = page(price);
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
