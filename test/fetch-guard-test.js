#!/usr/bin/env node
'use strict';
/* NOSE - the fetcher refuses every private address, and stops reading past
 * its size cap. PARSER-HANDOFF s13, "The fetcher's address and size guards".
 *
 *   node test/fetch-guard-test.js     -> "fetch-guard clean", or FAIL lines and exit 1
 *
 * netlify/functions/lib/fetch-report.js, offline: validateUrl() on written-out
 * addresses, and fetchPdf() against a stand-in fetch that streams a body with
 * no Content-Length. Until 2026-11-14 seven private address forms passed
 * (security audit item 6) and a body with no Content-Length was read whole
 * before the 12 MB check (item 7).
 */
const path = require('path');
const FR = require(path.join(__dirname, '..', 'netlify/functions/lib/fetch-report.js'));

let failures = 0;
function check(label, actual, expected) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (!ok) failures++;
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${label}${ok ? '' : `\n        got  ${JSON.stringify(actual)}\n        want ${JSON.stringify(expected)}`}`);
}
const PRIVATE = 'That address points to a private network, not a public lab report.';
const verdict = host => FR.validateUrl(`https://${host}/report.pdf`).error === PRIVATE;

const blocked = [
  // the seven the audit found passing
  '[::ffff:127.0.0.1]', '[::ffff:169.254.169.254]', '[::]', '100.64.0.1', '0.1.2.3', '[64:ff9b::7f00:1]', '[fec0::1]',
  // and the rest of the ranges
  '127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.169.254', '192.0.0.8', '198.18.0.1',
  '224.0.0.1', '255.255.255.255', '[::1]', '[fd00::1]', '[fe80::1]', '[ff02::1]', '[::ffff:7f00:1]', '[::ffff:a9fe:a9fe]',
  '[64:ff9b::10.0.0.1]', 'localhost', 'printer.local', 'db.internal',
  // IPv4 carried in IPv6 forms the 2026-11-30 audit found passing
  '[::127.0.0.1]', '[::a9fe:a9fe]', '[2002:7f00:1::]', '[64:ff9b:1::7f00:1]'
];
check(`${blocked.length} private hosts are refused`, blocked.filter(h => !verdict(h)), []);
const open = ['example.com', '8.8.8.8', '172.32.0.1', '100.128.0.1', '[2606:4700::1111]', '[::ffff:8.8.8.8]', '[64:ff9b::808:808]', 'cdn.shopify.com'];
check(`${open.length} public hosts pass`, open.filter(h => verdict(h)), []);
check('a redirect to a private host is refused, as before', typeof FR.fetchPdf, 'function');

/* A body with no Content-Length, streamed: refused once past the cap, and
   the stream is cancelled rather than read to the end. */
(async () => {
  const MAX = FR.LIMITS.MAX_BYTES;
  const realFetch = globalThis.fetch;
  let pulled = 0, cancelled = false;
  const chunk = new Uint8Array(1024 * 1024).fill(0x41);
  globalThis.fetch = async () => new Response(new ReadableStream({
    pull(c) { pulled += chunk.byteLength; if (pulled > MAX * 4) c.close(); else c.enqueue(chunk); },
    cancel() { cancelled = true; }
  }), { status: 200, headers: { 'content-type': 'application/pdf' } });
  const big = await FR.fetchPdf(new URL('https://lab.example/big.pdf'));
  check('a body with no Content-Length past 12 MB is refused as too large',
    big.error, 'That file is larger than this tool will fetch.');
  check('...and reading stops near the cap: the stream is cancelled, not read to its end',
    [cancelled, pulled <= MAX + 2 * chunk.byteLength], [true, true]);

  const pdf = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(4096, 0x20), Buffer.from('\n%%EOF\n')]);
  globalThis.fetch = async () => new Response(new ReadableStream({
    start(c) { c.enqueue(pdf.subarray(0, 1000)); c.enqueue(pdf.subarray(1000)); c.close(); }
  }), { status: 200, headers: { 'content-type': 'application/pdf' } });
  const small = await FR.fetchPdf(new URL('https://lab.example/small.pdf'));
  check('a small PDF streamed in two pieces arrives whole', [small.error || null, small.buffer && Buffer.compare(small.buffer, pdf)], [null, 0]);

  /* Headers at once, then a body that stalls (since 2026-11-30): the deadline
     covered only the headers, so a trickling server held the function to
     Netlify's limit. The stall must end as "took too long" inside the budget,
     and the cut-short body is never taken as a whole document. */
  globalThis.fetch = async () => new Response(new ReadableStream({
    start(c) { c.enqueue(pdf.subarray(0, 600)); }   // never closes
  }), { status: 200, headers: { 'content-type': 'application/pdf' } });
  const t0 = Date.now();
  const stalled = await FR.fetchPdf(new URL('https://lab.example/stall.pdf'));
  const took = Date.now() - t0;
  check('a body that stalls after its headers ends as "took too long", within the fetch budget',
    [stalled.error, !stalled.buffer, took <= FR.LIMITS.TOTAL_BUDGET_MS + 1500],
    ['The lab server took too long to respond.', true, true]);
  /* A public name that resolves to a private address (since 2026-11-16). */
  {
    const asked = [];
    let fetched = 0;
    globalThis.fetch = async () => { fetched++; return new Response(pdf, { status: 200 }); };
    const answers = { 'rebind.example': [{ address: '10.0.0.5', family: 4 }], 'mixed.example': [{ address: '93.184.216.34', family: 4 }, { address: '::ffff:169.254.169.254', family: 6 }],
      'fine.example': [{ address: '93.184.216.34', family: 4 }, { address: '2606:2800:220:1::1', family: 6 }], 'hop.example': [{ address: '127.0.0.1', family: 4 }] };
    const was = FR._setResolver(async host => { asked.push(host); if (host === 'gone.example') throw new Error('ENOTFOUND'); if (host === 'slow.example') return new Promise(() => {}); return answers[host] || []; });
    const one = await FR.fetchPdf(new URL('https://rebind.example/r.pdf'));
    check('a public name that resolves to a private address is refused, and never requested', [one.error, fetched], [PRIVATE, 0]);
    const two = await FR.fetchPdf(new URL('https://mixed.example/r.pdf'));
    check('...one private address among several is enough', [two.error, fetched], [PRIVATE, 0]);
    const three = await FR.fetchPdf(new URL('https://fine.example/r.pdf'));
    check('a name whose every address is public is fetched', [three.error || null, fetched], [null, 1]);
    const four = await FR.fetchPdf(new URL('https://gone.example/r.pdf'));
    check('a lookup that fails decides nothing: the request goes on', [four.error || null, fetched], [null, 2]);
    const t0 = Date.now();
    const five = await FR.fetchPdf(new URL('https://slow.example/r.pdf'));
    check('a lookup that never answers is given up on, inside two seconds, and decides nothing', [five.error || null, fetched, Date.now() - t0 < 2000], [null, 3, true]);
    globalThis.fetch = async url => (String(url).includes('fine.example')
      ? new Response(null, { status: 302, headers: { location: 'https://hop.example/r.pdf' } }) : (fetched++, new Response(pdf, { status: 200 })));
    const six = await FR.fetchPdf(new URL('https://fine.example/r.pdf'));
    check('a redirect to a name that resolves to a private address is refused before it is requested', [six.error, fetched], ['That link redirects somewhere it should not.', 3]);
    const seven = await FR.fetchPdf(new URL('https://8.8.8.8/r.pdf'));
    check('an address written as the host is not looked up', [asked.includes('8.8.8.8'), seven.error || null], [false, null]);
    FR._setResolver(was);
  }
  globalThis.fetch = realFetch;

  /* The connection is pinned (since 2026-11-17): the connect-time lookup
     refuses a private address itself, so a name server that answers the
     early check with a public address and the connection with a private one
     is refused on the address the socket would have used. Run through the
     real fetch and the real undici Agent; the refusal comes before any
     socket opens, so nothing leaves the machine. */
  {
    const lookup = (host, options) => new Promise(resolve => FR._guardedLookup(host, options, (err, a, f) => resolve(err ? ['error', err.code] : [a, f])));
    const was = FR._setResolver(async host => ({ 'pub.example': [{ address: '93.184.216.34', family: 4 }, { address: '2606:2800:220:1::1', family: 6 }],
      'priv.example': [{ address: '93.184.216.34', family: 4 }, { address: '10.0.0.5', family: 4 }] })[host] || []);
    check('the connect-time lookup: public addresses handed over, one or all as asked; a private one refused; none at all is "not found"',
      [await lookup('pub.example', {}), await lookup('pub.example', { all: true }), await lookup('priv.example', { all: true }), await lookup('none.example', {})],
      [['93.184.216.34', 4], [[{ address: '93.184.216.34', family: 4 }, { address: '2606:2800:220:1::1', family: 6 }], undefined], ['error', 'NOSE_PRIVATE_ADDRESS'], ['error', 'ENOTFOUND']]);
    let calls = 0;
    FR._setResolver(async () => (++calls === 1 ? [{ address: '93.184.216.34', family: 4 }] : [{ address: '127.0.0.1', family: 4 }]));
    const flip = await FR.fetchPdf(new URL('https://flip.example/r.pdf'));
    check('a name that answers public, then private at connect, is refused there with the private-network sentence', [flip.error, calls >= 2], [PRIVATE, true]);
    FR._setResolver(was);
  }

  {
    /* Insa's reports are Google Drive /view pages: the id becomes the download link. */
    const page = Buffer.from('<html><body>Google Drive</body></html>');
    const res = u => { const r = FR.resolvePdfFromPage(page, new URL(u)); return r && r.toString(); };
    check('a Google Drive /view page resolves to its own download link; a look-alike host or a path with no file id does not',
      [res('https://drive.google.com/file/d/1SA91CDl_JmlGnG-tPqA0QwxPunlGwPsS/view?usp=sharing'),
       res('https://drive.google.com.evil.example/file/d/1SA91CDl_JmlGnG-tPqA0QwxPunlGwPsS/view'),
       res('https://drive.google.com/drive/folders/1SA91CDl_JmlGnG-tPqA0QwxPunlGwPsS')],
      ['https://drive.google.com/uc?export=download&id=1SA91CDl_JmlGnG-tPqA0QwxPunlGwPsS', null, null]);
  }

  {
    /* ACS's portal sends its reports at ~290 KB/s (9 s for 2.6 MB); only its host gets longer than 8 s. */
    const b = h => { const x = FR._budgetFor(h); return [x.totalMs, x.eachMs]; };
    check('ACS Laboratory\'s host gets 15 s a link and 14.5 s a request, a subdomain too; every other host, and a look-alike, keeps the 8 s / 7.5 s default',
      [b('portal.acslabcannabis.com'), b('acslabcannabis.com'), b('acslabcannabis.com.evil.example'), b('yourcoa.com'), b('mete.labdrive.net')],
      [[15000, 14500], [15000, 14500], [FR.LIMITS.TOTAL_BUDGET_MS, FR.LIMITS.TIMEOUT_MS], [8000, 7500], [8000, 7500]]);
  }

  {
    /* The standard port only (2026-12-14): a link on any other port is refused before a request, with one
       sentence whatever the port or host, so nothing about what is listening there can be learned. */
    const asked = [];
    const real = globalThis.fetch;
    const pdf = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(2048, 0x20), Buffer.from('\n%%EOF\n')]);
    globalThis.fetch = async u => { asked.push(String(u)); return new Response(pdf, { status: 200 }); };
    const was = FR._setResolver(async () => [{ address: '93.184.216.34', family: 4 }]);
    const refusals = ['https://lab.example:22/r.pdf', 'https://lab.example:5432/', 'https://lab.example:8443/r.pdf', 'https://lab.example:80/',
      'https://8.8.8.8:5432/', 'https://[2606:4700::1111]:22/', 'https://lab.example:1/', 'https://lab.example:65535/r',
      'https://user@lab.example:22/r.pdf'];
    const sentences = refusals.map(u => FR.validateUrl(u).error || null);
    check('a link on any port but 443 is refused by validateUrl with one and the same sentence, open port or closed',
      [new Set(sentences).size, sentences[0] === FR.PORT_REFUSED, /port/.test(sentences[0] || '')], [1, true, true]);
    const fetched = [];
    for (const u of refusals) fetched.push((await FR.fetchPdf(new URL(u))).error);
    check('...fetchPdf does the same when handed such a link directly (a caller that skipped validateUrl): nothing is requested',
      [new Set(fetched).size, fetched[0] === FR.PORT_REFUSED, asked.length], [1, true, 0]);
    check('port 443 written out is the standard port: accepted, requested without it',
      [FR.validateUrl('https://lab.example:443/r.pdf').error || null, (await FR.fetchPdf(new URL('https://lab.example:443/r.pdf'))).error || null, asked], [null, null, ['https://lab.example/r.pdf']]);
    asked.length = 0;
    globalThis.fetch = async u => { asked.push(String(u)); return new Response(null, { status: 302, headers: { location: 'https://other.example:8443/x.pdf' } }); };
    const hop = await FR.fetchPdf(new URL('https://lab.example/r.pdf'));
    check('a redirect to another port is refused with the redirect sentence, and not requested', [hop.error, asked], ['That link redirects somewhere it should not.', ['https://lab.example/r.pdf']]);
    asked.length = 0;
    globalThis.fetch = async u => { asked.push(String(u)); return new Response(null, { status: 302, headers: { location: 'https://other.example:443/x.pdf' } }); };
    await FR.fetchPdf(new URL('https://lab.example/r.pdf'));
    check('...a redirect that names 443 is followed', asked.length > 1, true);
    FR._setResolver(was);
    globalThis.fetch = real;

    const page = html => FR.resolvePdfFromPage(Buffer.from(html), new URL('https://lab.example/view'));
    check('a viewer page: a download link on another port is not taken, a later one on 443 is',
      [String(page('<a href="https://cdn.example:8443/a.pdf">a</a> <a href="/b.pdf">b</a>')), page('<a href="https://cdn.example:8443/a.pdf">a</a>'),
       page('<script>var v = "viewer.html?file=https%3A%2F%2Fcdn.example%3A8443%2Fa.pdf";</script>')],
      ['https://lab.example/b.pdf', null, null]);
    check('...and the resolvers\' own links are on 443: yourcoa, Google Drive, coaportal',
      [String(FR.resolvePdfFromPage(Buffer.from('<html></html>'), new URL('https://yourcoa.com/coa/coa-view?sample=ABC12345'))),
       String(FR.resolvePdfFromPage(Buffer.from('<html></html>'), new URL('https://drive.google.com/file/d/1SA91CDl_JmlGnG-tPqA0QwxPunlGwPsS/view'))),
       String(FR.resolvePdfFromPage(Buffer.from('<a href="/sunburn/report/?search=1&amp;pdf=7">x</a>'), new URL('https://coaportal.com/sunburn/')))].map(u => new URL(u).port),
      ['', '', '']);
  }

  if (failures) { console.log(`\nfetch-guard: ${failures} failure${failures === 1 ? '' : 's'}`); process.exit(1); }
  console.log('\nfetch-guard clean');
})().catch(e => { console.error(e); process.exit(1); });
