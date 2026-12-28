'use strict';
/* NOSE for dispensaries - the daily inventory file, read and matched.
 * PARSER-HANDOFF s14, "The daily inventory". The format is
 * docs/B2B-INVENTORY-FORMAT.md; the endpoint is b2b-inventory.js.
 *
 *   readInventory(bytes)          { rows, blank } or { refusal }
 *   planStock(rows, storeBatches) what the file does to ONE store's stock
 *
 * A row is matched to a batch the store's catalog already lists, by its batch
 * ID or its lab report link - NEVER by product name or strain, which say
 * nothing certain about which jar it is. A row that is not matched to exactly
 * one batch is given back with the reason, never guessed.
 *
 * After an import the batches in stock are exactly those a usable row says are
 * in stock. A quantity is read as "above zero or not" and then dropped: counts
 * kept from one day to the next would show sales. Nothing here reads a
 * database, a request or the network, and nothing here logs. */

const format = require('./b2b-catalog-format');
const { coaLink } = require('./b2b-store');

const FORMAT_DOC = 'docs/B2B-INVENTORY-FORMAT.md';
const COLUMNS = Object.freeze(['product_name', 'strain', 'batch', 'lab_report_link', 'in_stock', 'quantity']);
const YES = Object.freeze(['yes', 'true']);
const NO = Object.freeze(['no', 'false']);

const refuse = why => ({ refusal: `refused: ${why}. Nothing was changed. The format is ${FORMAT_DOC}.` });

/* "Product Name", "product-name" and "product_name" are one name. */
const columnOf = name => name.trim().toLowerCase().replace(/[\s_-]+/g, '_');

function readHeader(header) {
  const raw = header.map((h, i) => (i === 0 ? h.replace(/^\uFEFF/, '') : h).trim());
  const separator = format.wrongSeparator(raw);
  if (separator) return refuse(separator);
  const personal = raw.filter(format.looksPersonal);
  if (personal.length) {
    return refuse(`the header has a column that looks like it is about a person - ${format.listed(personal)} - so none of its rows ` +
      'was read. Export the inventory columns only');
  }
  const names = raw.map(columnOf);
  const unknown = raw.filter((n, i) => !COLUMNS.includes(names[i]));
  if (unknown.length) return refuse(`outside the format: ${format.listed(unknown)}. Keep only ${COLUMNS.join(', ')}`);
  const twice = COLUMNS.filter(c => names.filter(n => n === c).length > 1);
  if (twice.length) return refuse(`more than once in the header: ${format.listed(twice)}`);
  const has = c => names.includes(c);
  if (!has('product_name')) return refuse('the column "product_name" is missing');
  if (!has('batch') && !has('lab_report_link')) return refuse('the file needs a "batch" column, a "lab_report_link" column, or both');
  if (!has('in_stock') && !has('quantity')) return refuse('the file needs an "in_stock" column, a "quantity" column, or both');
  return { index: { width: raw.length, at: Object.fromEntries(COLUMNS.filter(has).map(c => [c, names.indexOf(c)])) } };
}

/* A count or a weight: 12, 3.5, 1,200, -2 (a register that oversold). */
const QUANTITY = /^-?(\d{1,3}(,\d{3})+|\d+)?(\.\d+)?$/;

/* { inStock } or { problem }. Both columns given: in stock only when both say so. */
function stockOfRow(r) {
  const flag = r.in_stock.toLowerCase();
  if (flag && !YES.includes(flag) && !NO.includes(flag)) return { problem: `in_stock "${format.shown(r.in_stock)}" is not yes or no` };
  if (r.quantity && !(QUANTITY.test(r.quantity) && /\d/.test(r.quantity))) return { problem: `quantity "${format.shown(r.quantity)}" is not a number` };
  if (!flag && !r.quantity) return { problem: 'it does not say whether the product is in stock' };
  const said = [];
  if (flag) said.push(YES.includes(flag));
  if (r.quantity) said.push(Number(r.quantity.replace(/,/g, '')) > 0);
  return { inStock: said.every(Boolean) };
}

/* Row numbers count the header as row 1, as a spreadsheet shows them. */
function rowsOf(records, { width, at }) {
  const rows = [];
  let blank = 0;
  records.slice(1).forEach((rec, i) => {
    if (rec.every(v => v.trim() === '')) { blank++; return; }
    const r = { row: i + 2 };
    if (rec.length !== width) {
      rows.push({ ...r, product: '', problem: `has ${rec.length} value${rec.length === 1 ? '' : 's'}; the header has ${width}` });
      return;
    }
    const v = Object.fromEntries(COLUMNS.map(c => [c, at[c] === undefined ? '' : rec[at[c]].trim()]));
    Object.assign(r, { product: format.shown(v.product_name, 80), batch: v.batch, link: v.lab_report_link });
    if (!v.batch && !v.lab_report_link) r.problem = 'it has no batch and no lab report link';
    else Object.assign(r, stockOfRow(v));
    rows.push(r);
  });
  return { rows, blank };
}

const readInventory = bytes => format.readFile(bytes, { refuse, checkHeader: readHeader, readRows: rowsOf });

/* ------------------------------------------------------------- the matching */

const fold = s => s.trim().toLowerCase();
const add = (map, key, id) => { if (map.has(key)) map.get(key).push(id); else map.set(key, [id]); };
const quoted = s => `"${format.shown(s, 60)}"`;
/* 6650039866516120 opened and saved by a spreadsheet: 6.65004E+15. */
const ROUNDED = /^\d(\.\d+)?e\+\d+$/i;

/* storeBatches: stockOf(), one store's. Returns
     changes  [{ batchId, inStock, listed }] for applyStock(): every batch a
              usable row names, and every batch in stock that none does
     counts   { inStock, readable, cameIn, wentOut } once they are applied
     unused   [{ row, product, reason }], in the file's order
     matched  how many of the store's batches the file names */
function planStock(rows, storeBatches) {
  const exact = new Set(storeBatches.map(b => b.batchId));
  const folded = new Map();
  const links = new Map();
  for (const b of storeBatches) {
    add(folded, fold(b.batchId), b.batchId);
    if (b.coaUrl) add(links, b.coaUrl, b.batchId);
  }

  function match(r) {
    let byLink = null;             // null: no link, or one NOSE could not hold
    let badLink = false;
    if (r.link) { try { byLink = links.get(coaLink(r.link)) || []; } catch { badLink = true; } }
    if (r.batch) {
      const named = exact.has(r.batch) ? [r.batch] : folded.get(fold(r.batch)) || [];
      if (!named.length) {
        return { reason: `batch ${quoted(r.batch)} ` + (ROUNDED.test(r.batch)
          ? 'looks rounded by a spreadsheet - format that column as text and export again' : 'is not in your catalog') };
      }
      const agreed = byLink && byLink.length ? named.filter(id => byLink.includes(id)) : named;
      if (!agreed.length) return { reason: `batch ${quoted(r.batch)} and the lab report link belong to different batches in your catalog` };
      if (agreed.length > 1) return { reason: `batch ${quoted(r.batch)} is in your catalog more than once, in different letter case` };
      return { batchId: agreed[0] };
    }
    if (badLink) return { reason: 'the lab report link is not an https link that lasts' };
    if (!byLink.length) return { reason: 'the lab report link is not in your catalog' };
    if (byLink.length > 1) return { reason: 'the lab report link is on more than one batch in your catalog - give the batch' };
    return { batchId: byLink[0] };
  }

  const said = new Map();          // batch -> in stock, on any of its rows
  const unused = [];
  for (const r of rows) {
    const got = r.problem ? { reason: r.problem } : match(r);
    if (got.reason) { unused.push({ row: r.row, product: r.product, reason: got.reason }); continue; }
    said.set(got.batchId, r.inStock || said.get(got.batchId) === true);
  }

  const changes = [];
  const counts = { inStock: 0, readable: 0, cameIn: 0, wentOut: 0 };
  for (const b of storeBatches) {
    const listed = said.has(b.batchId);
    const inStock = said.get(b.batchId) === true;
    if (listed || b.inStock) changes.push({ batchId: b.batchId, inStock, listed });
    if (inStock) { counts.inStock++; if (b.readable) counts.readable++; }
    if (inStock && !b.inStock) counts.cameIn++;
    if (!inStock && b.inStock) counts.wentOut++;
  }
  return { changes, counts, unused, matched: said.size };
}

module.exports = { COLUMNS, FORMAT_DOC, readInventory, planStock };
