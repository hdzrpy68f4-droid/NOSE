'use strict';
/* NOSE - test inputs for the limit on reading a PDF (lib/extract-guard.js).
 *
 * Small PDFs, built here in memory and never committed, that ask the reader
 * for far more time or memory than any lab report does. Used by
 * test/extract-guard-test.js and test/b2b-schedule-test.js. Each one is a
 * well-formed file of a few KB to a few hundred KB; what is large is what it
 * asks for.
 *
 *   report()               a small one-page report that reads normally
 *   bigStream(mb, twice)   one page whose content decodes to `mb` MB (a Promise)
 *   manyOps(mb)            one page of `mb` MB of drawing operators
 *   sharedPages(n, mb)     `n` pages that share one `mb` MB content stream
 *   nestedForms(depth)     a page whose forms each draw the next one twice
 *   bigCMap(millions)      a font map of `millions` million entries
 *   deepSaves(millions)    `millions` million nested graphics-state saves
 *   bigText(mb)            one page whose text layer is about `mb` MB of characters
 */
const zlib = require('zlib');
const { once } = require('events');

const MB = 1048576;
const esc = s => s.replace(/[\\()]/g, c => '\\' + c);

function buildPdf(objects) {
  const parts = [Buffer.from('%PDF-1.7\n%\xE2\xE3\xCF\xD3\n', 'latin1')];
  let at = parts[0].length;
  const offsets = [];
  objects.forEach((body, i) => {
    offsets.push(at);
    const chunk = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`), Buffer.isBuffer(body) ? body : Buffer.from(body, 'latin1'), Buffer.from('\nendobj\n')]);
    parts.push(chunk);
    at += chunk.length;
  });
  const xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n` + offsets.map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('');
  parts.push(Buffer.from(`${xref}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${at}\n%%EOF\n`, 'latin1'));
  return Buffer.concat(parts);
}
const stream = (data, dict = '') => Buffer.concat([Buffer.from(`<< /Length ${data.length} ${dict} >>\nstream\n`), data, Buffer.from('\nendstream')]);
const FONT = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>';
const FLATE = '/Filter /FlateDecode';
const PAGE = contents => `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents ${contents} 0 R >>`;
const ONE_PAGE = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', PAGE(4)];

const textOps = lines => 'BT /F1 7 Tf 10 780 Td ' + lines.map(l => `(${esc(l)}) Tj 0 -8 Td`).join(' ') + ' ET';
const REPORT_LINES = ['Certificate of Analysis', 'Kaycha Labs', 'Strain: Test Jar', 'Batch #: B1', 'Lab ID: ID-1', 'Flower', 'TERPENES',
  'Total Terpenes', '2.000%', 'Limonene', '0.800', 'Myrcene', '0.500', 'beta-Caryophyllene', '0.300', 'Linalool', '0.200',
  'alpha-Humulene', '0.100', 'Ocimene', '0.100', 'filler so the text layer passes two hundred characters, filler filler filler filler'];

/* Compress `times` copies of `chunk` without holding them all in memory. */
async function deflateRepeated(chunk, times) {
  const d = zlib.createDeflate({ level: 1 });
  const out = [];
  d.on('data', c => out.push(c));
  const end = once(d, 'end');
  for (let i = 0; i < times; i++) if (!d.write(chunk)) await once(d, 'drain');
  d.end();
  await end;
  return Buffer.concat(out);
}
const spaces = Buffer.alloc(MB, 0x20);

const report = () => buildPdf([...ONE_PAGE, stream(Buffer.from(textOps(REPORT_LINES), 'latin1')), FONT]);

async function bigStream(mb, twice = false) {
  let data = await deflateRepeated(spaces, mb);
  let filter = FLATE;
  if (twice) { data = zlib.deflateSync(data, { level: 9 }); filter = '/Filter [/FlateDecode /FlateDecode]'; }
  return buildPdf([...ONE_PAGE, stream(data, filter), FONT]);
}

const opsBody = mb => {
  const op = '(Myrcene) Tj 0 -8 Td\n';
  const body = Buffer.alloc(mb * MB, op);
  return Buffer.concat([Buffer.from('BT /F1 7 Tf 10 780 Td\n'), body.subarray(0, body.length - body.length % op.length), Buffer.from('ET')]);
};
const manyOps = mb => buildPdf([...ONE_PAGE, stream(zlib.deflateSync(opsBody(mb), { level: 1 }), FLATE), FONT]);

function sharedPages(n, mb) {
  const kids = Array.from({ length: n }, (_, i) => `${6 + i} 0 R`).join(' ');
  const objs = ['<< /Type /Catalog /Pages 2 0 R >>', `<< /Type /Pages /Kids [${kids}] /Count ${n} >>`, 'null', stream(zlib.deflateSync(opsBody(mb), { level: 1 }), FLATE), FONT];
  for (let i = 0; i < n; i++) objs.push(PAGE(4));
  return buildPdf(objs);
}

function nestedForms(depth) {
  const first = 6;
  const xobjs = Array.from({ length: depth }, (_, i) => `/X${i} ${first + i} 0 R`).join(' ');
  const res = `/Resources << /Font << /F1 5 0 R >> /XObject << ${xobjs} >> >>`;
  const objs = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] ${res} /Contents 4 0 R >>`, stream(Buffer.from('/X0 Do')), FONT];
  for (let i = 0; i < depth; i++) {
    const body = i === depth - 1 ? 'BT /F1 7 Tf 10 780 Td (Myrcene) Tj ET' : `/X${i + 1} Do /X${i + 1} Do`;
    objs.push(stream(Buffer.from(body), `/Type /XObject /Subtype /Form /BBox [0 0 612 792] ${res}`));
  }
  return buildPdf(objs);
}

function bigCMap(millions) {
  const line = '<0020> <007E> <0020>\n';
  const n = millions * 1000000;
  const head = '/CIDInit /ProcSet findresource begin 12 dict begin begincmap /CMapName /p def /CMapType 2 def 1 begincodespacerange <00> <FF> endcodespacerange\n';
  const body = Buffer.concat([Buffer.from(head + `${n} beginbfrange\n`), Buffer.alloc(n * line.length, line), Buffer.from('endbfrange endcmap CMapName currentdict /CMap defineresource pop end end')]);
  return buildPdf(['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', PAGE(4),
    stream(Buffer.from(textOps(REPORT_LINES), 'latin1')),
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /ToUnicode 6 0 R >>', stream(zlib.deflateSync(body, { level: 1 }), FLATE)]);
}

const deepSaves = millions => buildPdf([...ONE_PAGE,
  stream(zlib.deflateSync(Buffer.concat([Buffer.alloc(millions * 2000000, 'q '), Buffer.from(textOps(REPORT_LINES))]), { level: 1 }), FLATE), FONT]);

/* About mb MB of text on one page, every string at the same place (so none is off the page). */
function bigText(mb) {
  const line = '(' + 'Myrcene Limonene '.repeat(4) + ') Tj 0 0 Td\n';
  const body = Buffer.concat([Buffer.from('BT /F1 7 Tf 10 700 Td\n'), Buffer.alloc(Math.ceil(mb * MB / 68) * line.length, line), Buffer.from('ET')]);
  return buildPdf([...ONE_PAGE, stream(zlib.deflateSync(body, { level: 1 }), FLATE), FONT]);
}

module.exports = { report, bigStream, manyOps, sharedPages, nestedForms, bigCMap, deepSaves, bigText };
