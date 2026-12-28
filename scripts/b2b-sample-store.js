#!/usr/bin/env node
'use strict';
/* NOSE - the sample store a dispensary is walked through: b2b/sample/.
 *
 *   node scripts/b2b-sample-store.js            writes the five files below
 *   node scripts/b2b-sample-store.js --check    exits 1 if a committed one is not what this writes
 *
 *   inventory.csv     the day's inventory file, in docs/B2B-INVENTORY-FORMAT.md's form
 *   menu-before.json  the menu before that file, shaped as b2b-menu's batches
 *   menu.json         the menu after it
 *   import.json       what the import answers: { check, saved }
 *   report.json       what b2b-demand-view answers, the monthly report in it
 *
 * The work is the real code's: readInventory() and planStock() read the CSV,
 * weeksOf(), productOf() and monthOf() add up the report. Its INPUT is made up:
 * the store, the product names (all "Sample ..."), stock and every shopper
 * count. The counts are round on purpose, so nobody takes them for a result,
 * and report.json carries example: true, which the page says in every section.
 * Every terpene panel is a real lab report's, a committed fixture as today's
 * parser reads it (scripts/b2b-demo-feed.js); none is estimated.
 *
 * test/b2b-sample-test.mjs runs --check. PARSER-HANDOFF s14, "The sales kit". */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const DIR = path.join(ROOT, 'b2b/sample');
const { reading } = require('./b2b-demo-feed.js');
const { FEED_FIELDS, coaLink } = require('../netlify/functions/lib/b2b-store.js');
const { readInventory, planStock } = require('../netlify/functions/lib/b2b-inventory.js');
const demand = require('../netlify/functions/lib/b2b-demand.js');

const STORE = 'Sample Store (made up)';
const link = id => `https://reports.example/${id}.pdf`;

/* number, category, in stock before today's file, the fixture its panel is read
   from (null: no lab report), and today's CSV row: [in_stock, quantity], or
   'link' to name the batch by its report link, or null for no row. */
const ROWS = [
  ['F01', 'flower', true, 'ACS-FLW-002', ['yes', '24']],
  ['F02', 'flower', true, 'ACS-FLW-001', ['yes', '8']],
  ['F03', 'flower', true, 'COA_GassiusClay_3_5gWF_4793_1807_7220_8969', ['no', '0']],
  ['F04', 'flower', true, 'KAY-FLW-001', 'link'],
  ['F05', 'flower', true, 'KF2025-046-PB-AU-COA', ['no', '0']],
  ['F06', 'flower', false, 'Kush_Creek', ['yes', '30']],
  ['F07', 'flower', true, 'MCL-FLW-003', ['yes', '12']],
  ['F08', 'flower', true, 'MTL-FLW-003', ['no', '0']],
  ['F09', 'flower', true, 'MC_TwinSnakez_flower', ['yes', '16']],
  ['F10', 'flower', true, null, ['yes', '5']],
  ['P01', 'pre-roll', true, 'KAY-PRR-001', ['yes', '40']],
  ['P02', 'pre-roll', true, 'ACS-PRR-001', ['yes', '18']],
  ['V01', 'vape', true, 'Grease_Monkey_cart', ['yes', '6']],
  ['V02', 'vape', true, 'KAY-CAR-002', ['yes', '9']],
  ['C01', 'concentrate', true, 'KAY-LRS-003', ['yes', '7']]
];
const NAMES = { flower: 'Flower', 'pre-roll': 'Pre-roll', vape: 'Vape', concentrate: 'Concentrate' };
const nameOf = ([n, category]) => `Sample ${NAMES[category]} ${Number(n.slice(1))}`;
const idOf = ([n]) => `SAMPLE-${n}`;

function csv() {
  const lines = ['product_name,batch,lab_report_link,in_stock,quantity'];
  for (const r of ROWS) {
    if (r[4] === 'link') lines.push(`${nameOf(r)},,${link(idOf(r))},,15`);
    else if (r[4]) lines.push(`${nameOf(r)},${idOf(r)},,${r[4].join(',')}`);
  }
  lines.push('Sample rolling papers,PAPERS-01,,yes,200');   // sold, but not in the store's NOSE catalog
  return `${lines.join('\n')}\n`;
}

const batches = stock => ROWS.map((r, i) => {
  const b = { batch_id: idOf(r), product_id: `S-${r[0]}`, list_position: i + 2, category: r[1],
              route: ['flower', 'pre-roll'].includes(r[1]) ? 'smoking' : 'inhalation', name: nameOf(r), brand: 'Sample Brand',
              product_url: `https://shop.example/p/S-${r[0]}`, in_stock: stock(r), ...reading(r[3]) };
  return Object.fromEntries(FEED_FIELDS.map(f => [f, b[f] === undefined ? null : b[f]]));
});

/* As if read in the week of Monday 2026-12-28: the last finished month is
   November, five weeks. Made up: 100 shoppers a week, and this mix. */
const THIS_WEEK = '2026-12-28';
const SHOPPERS = 100;
const MIX = { citrus: 40, earthy: 20, spice: 20, pine: 10, floral: 5, herbal: 5 };
/* Shoppers a week each product matched; one not named matched fewer than ten. */
const MATCHED = { F08: 70, F01: 60, V02: 60, F04: 50, F09: 50, C01: 50, F02: 40, P02: 40, F07: 30, P01: 20, V01: 20 };

function report(menu) {
  const add = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
  const row = week => ({ week, contributions: SHOPPERS, ...Object.fromEntries(demand.MIX_KEYS.map(f => [f, MIX[f] * 10 * SHOPPERS])) });
  const days = Array.from({ length: demand.WEEKS }, (_, i) => add(THIS_WEEK, 7 * (i - demand.WEEKS)));
  const weeks = demand.weeksOf(days.map(row), THIS_WEEK);
  const period = demand.monthBefore(THIS_WEEK);
  const monthDays = days.filter(d => d >= period.from && d < period.end);
  const matched = menu.map(b => ({ b, n: MATCHED[b.product_id.slice(2)] || 0 })).filter(x => x.n >= demand.MIN_SHOPPERS);
  const listed = [...menu.filter(b => b.in_stock), ...menu.filter(b => !b.in_stock)]
    .map(b => ({ product_id: b.product_id, name: b.name, brand: b.brand, in_stock: b.in_stock, readable: b.usable === true, first_listed_on: '2026-10-01' }));
  const stocked = menu.filter(b => b.in_stock);
  return {
    example: true, store: STORE, minimum: demand.MIN_SHOPPERS, nextWeekOn: add(THIS_WEEK, 7), weeks,
    products: matched.filter(x => x.b.in_stock).sort((x, y) => y.n - x.n).slice(0, demand.TOP_PRODUCTS)
      .map(({ b, n }) => demand.productOf({ product_id: b.product_id, name: b.name, brand: b.brand, close: n / 2, related: n / 2 })),
    menu: { inStock: stocked.length, panels: stocked.map(b => b.terps).filter(Boolean) },
    month: demand.monthOf(period, monthDays.map(row),
      monthDays.flatMap(week => matched.map(({ b, n }) => ({ product_id: b.product_id, week, matched: n }))), listed),
    votes: weeks.map(w => ({ week: w.week, votes: 20 }))
  };
}

function build() {
  const text = csv();
  const before = batches(r => r[2]);
  const read = readInventory(Buffer.from(text));
  if (read.refusal) throw new Error(read.refusal);
  const plan = planStock(read.rows, before.map(b => ({ batchId: b.batch_id, inStock: b.in_stock, readable: b.usable === true, coaUrl: coaLink(link(b.batch_id)) })));
  const now = new Map(plan.changes.map(c => [c.batchId, c.inStock]));
  const after = before.map(b => ({ ...b, in_stock: now.has(b.batch_id) ? now.get(b.batch_id) : b.in_stock }));
  const reply = saved => ({ saved, store: STORE, received: read.rows.length, ...plan.counts, unusedCount: plan.unused.length, unused: plan.unused });
  const json = o => `${JSON.stringify(o, null, 1)}\n`;
  return {
    'inventory.csv': text,
    'menu-before.json': json({ name: STORE, batches: before.filter(b => b.in_stock) }),
    'menu.json': json({ name: STORE, batches: after.filter(b => b.in_stock) }),
    'import.json': json({ check: reply(false), saved: reply(true) }),
    'report.json': json(report(after))
  };
}

function main() {
  const files = build(), check = process.argv.includes('--check');
  fs.mkdirSync(DIR, { recursive: true });
  for (const [name, text] of Object.entries(files)) {
    const file = path.join(DIR, name);
    if (!check) { fs.writeFileSync(file, text); console.log(`wrote b2b/sample/${name}`); continue; }
    if (!fs.existsSync(file) || fs.readFileSync(file, 'utf8') !== text) {
      console.error(`b2b/sample/${name} is not what scripts/b2b-sample-store.js writes - run it and commit the file`); process.exit(1);
    }
  }
  if (check) console.log(`b2b/sample matches: ${Object.keys(files).length} files`);
}

module.exports = { build };
if (require.main === module) main();
