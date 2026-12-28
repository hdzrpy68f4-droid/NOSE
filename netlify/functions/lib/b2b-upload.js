'use strict';
/* NOSE for dispensaries - what the two uploads, b2b-catalog.js and
 * b2b-inventory.js, do alike before they read a file. Moved here from
 * b2b-catalog.js, unchanged, on 2026-12-28. Nothing here logs. */

/* "Bearer <key>", the scheme in any case (RFC 7235), one key and nothing else. */
function bearer(value) {
  const m = /^bearer[ \t]+(\S+)[ \t]*$/i.exec(value || '');
  return m ? m[1] : null;
}

/* The body, counted as it arrives: { bytes }, { tooLarge } or { unreadable }. */
async function readCapped(request, max) {
  if (!request.body) return { bytes: Buffer.alloc(0) };
  const reader = request.body.getReader();
  const chunks = [];
  let size = 0;
  for (;;) {
    let got;
    try { got = await reader.read(); } catch { return { unreadable: true }; }
    if (got.done) break;
    size += got.value.byteLength;
    if (size > max) {
      try { await reader.cancel(); } catch { /* the reply is the same */ }
      return { tooLarge: true };
    }
    chunks.push(Buffer.from(got.value.buffer, got.value.byteOffset, got.value.byteLength));
  }
  return { bytes: Buffer.concat(chunks) };
}

module.exports = { bearer, readCapped };
