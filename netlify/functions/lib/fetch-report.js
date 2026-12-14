'use strict';
/* NOSE - a lab report's PDF, fetched from a link through the scanner's guards.
 *
 *   const { validateUrl, fetchPdf } = require('./fetch-report');
 *   const checked = validateUrl(link);             // { url } or { error }
 *   const fetched = await fetchPdf(checked.url);   // { buffer, finalUrl, viaPage? } or { error }
 *
 * Moved here unchanged from netlify/functions/coa.js on 2026-10-05, so that
 * something other than the scanner can fetch a report through the same
 * guards without loading coa.js, and the archive wiring with it. Its callers
 * (PARSER-HANDOFF s12 says why the guards are what they are, s14 why the
 * dispensary scripts use them):
 *
 *   lib/read-report.js          validateUrl and fetchPdf - the one route to a
 *                               report's bytes, for coa.js (the scanner's
 *                               endpoint) since 2026-10-16
 *   scripts/b2b-coverage.js,    validateUrl alone: a catalog's report links,
 *   scripts/b2b-read-catalog.js checked before they are read, from a Codespace
 *   scripts/download-twice.js   resolvePdfFromPage, by hand
 *
 * test/fetch-guard-test.js tests the guards; test/resolver-test.js and
 * test/duplicates-test.js call resolvePdfFromPage.
 *
 * The guard does not depend on recognising anyone (coa.js's header says why):
 * https only, on the standard port (443) only; no private, loopback or
 * link-local destination, re-checked after every redirect; bounded time and
 * bytes; PDF magic bytes rather than a Content-Type header. What comes back is only bytes. Whether they are a lab
 * report is the parser's question.
 *
 * Every error is one plain sentence for the person who gave the link: coa.js
 * sends it to the app as it is, and the coverage report prints it as it is.
 * This file only fetches: it writes no file and no log line.
 */

const MAX_BYTES   = 12 * 1024 * 1024;   // COAs run to a few hundred KB; 12MB is generous
/* One BUDGET for the whole chain, not per request. Each fetch used to start a
   fresh 7500ms timer, so three hops could reach 22.5s against the 10s NOSE
   keeps a reply within - its own budget, not a Netlify limit: the chain has
   8s of it, and the archive what is left before 9s (lib/archive.js). Netlify's
   "Configuration for functions" gives a synchronous function - coa.js, a
   default export taking a Request since 2026-10-16 - 60s (read 2026-10-16).
   A chain that runs on leaves the person waiting, and past the
   platform's own limit shows them its error page instead of ours, which is
   the failure this timeout exists to prevent. TIMEOUT_MS still caps any
   single request; whichever is smaller wins. */
const TOTAL_BUDGET_MS = 8000;
const TIMEOUT_MS  = 7500;   // under NOSE's own 10s budget for a reply, so our message wins
/* ACS Laboratory's portal answers in under a second, then sends its 2.6 MB
   reports at about 290 KB/s: 8.9 to 9.1 s for each of three downloads
   (2026-12-02), so 8 s failed every ACS link. Its host alone gets longer;
   every other lab keeps 8 s. */
const SLOW_HOSTS = [{ host: /(^|\.)acslabcannabis\.com$/i, totalMs: 15000, eachMs: 14500 }];
const budgetFor = hostname => SLOW_HOSTS.find(h => h.host.test(hostname)) || { totalMs: TOTAL_BUDGET_MS, eachMs: TIMEOUT_MS };
const MAX_REDIRECTS = 3;
const MAX_PAGE_HOPS = 2;   // a portal may put a listings page before the report page

/* Block anything that points back at infrastructure rather than the public
 * internet. Checked on the initial URL and again on every redirect, because a
 * public host is free to redirect to 169.254.169.254. */
/* Every address range that is not the public internet, for an address written
   as the link's host. Until 2026-11-14 the checks below were prefix matches,
   and [::ffff:127.0.0.1], [::ffff:169.254.169.254], [::], 100.64.0.0/10,
   0.0.0.0/8, 64:ff9b::/96 and fec0::/10 each passed (security audit item 6).
   An IPv4 address written inside IPv6 (::ffff:a.b.c.d, or 64:ff9b::a.b.c.d,
   which NAT64 turns into a.b.c.d) is checked as the IPv4 address it names.
   Ranges from IANA's special-purpose registries (RFC 6890 and updates).
   A public NAME that resolves to a private address is caught before each
   request since 2026-11-16 (resolvesPrivate, below). */
const net = require('node:net');
const BLOCKED = new net.BlockList();
for (const [a, p] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15],
  ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4]]) BLOCKED.addSubnet(a, p, 'ipv4');
/* ::/96 (IPv4-compatible; the URL parser writes [::127.0.0.1] as ::7f00:1),
   6to4 2002::/16 and local-use NAT64 64:ff9b:1::/48 each carried a private
   IPv4 address past the list until 2026-11-30 (audit). */
for (const [a, p] of [['::', 96], ['2002::', 16], ['64:ff9b:1::', 48], ['::1', 128], ['fc00::', 7], ['fe80::', 10], ['fec0::', 10], ['ff00::', 8],
  ['2001:db8::', 32], ['100::', 64]]) BLOCKED.addSubnet(a, p, 'ipv6');
function isBlockedAddress(h){
  const kind = net.isIP(h);
  if (kind === 4) return BLOCKED.check(h, 'ipv4');
  if (kind !== 6) return false;
  /* An IPv4 address carried in IPv6: the last 32 bits, in either notation. */
  const embedded = /^(?:::ffff:|::ffff:0:|64:ff9b::|::)(\d+\.\d+\.\d+\.\d+)$/i.exec(h);
  if (embedded) return net.isIP(embedded[1]) === 4 ? BLOCKED.check(embedded[1], 'ipv4') || /^::$/.test(h) : true;
  const hex = /^(?:::ffff:|64:ff9b::)([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i.exec(h);
  if (hex) {
    const n = (parseInt(hex[1], 16) << 16 >>> 0) + parseInt(hex[2], 16);
    return BLOCKED.check([n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.'), 'ipv4');
  }
  if (/^64:ff9b::/i.test(h) || /^::ffff:/i.test(h)) return true;   // an embedded form not parsed above: refuse
  return BLOCKED.check(h, 'ipv6');
}

function isBlockedHost(hostname){
  const h = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '');
  if (!h) return true;
  if (isBlockedAddress(h)) return true;
  if (h === 'localhost' || h.endsWith('.localhost')) return true;
  if (h.endsWith('.local') || h.endsWith('.internal')) return true;
  if (h === '::1' || h === '0.0.0.0') return true;
  if (/^127\./.test(h)) return true;                    // loopback
  if (/^10\./.test(h)) return true;                     // private
  if (/^192\.168\./.test(h)) return true;               // private
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(h)) return true;// private
  if (/^169\.254\./.test(h)) return true;               // link-local / cloud metadata
  if (/^f[cd][0-9a-f]{2}:/i.test(h)) return true;       // IPv6 unique-local
  if (/^fe80:/i.test(h)) return true;                   // IPv6 link-local
  return false;
}

/* A public name that resolves to a private address (security audit item 6,
   the part left until 2026-11-16). Before each request - the first and every
   redirect or page hop - the host's name is looked up and every address it
   gives is held to isBlockedAddress; one private address refuses the link.

   Since 2026-11-17 the connection is pinned too: every request goes through
   PINNED, an undici Agent whose connect step looks the name up with
   guardedLookup, which refuses a private address there and hands the socket
   only addresses it has checked. A name server that answers the early lookup
   with a public address and the connect-time one with a private address is
   refused at the second, on the very address the socket would have used.
   The early lookup stays, for the plain sentence it gives before any
   request; https and its certificate check stay as well.

   A lookup that fails or runs past LOOKUP_MS decides nothing: the request
   goes on and fails, or not, as it would have. Bounded by the chain's own
   budget too. */
const dns = require('node:dns');
const LOOKUP_MS = 1500;
let resolveAll = host => dns.promises.lookup(host, { all: true, verbatim: true });
async function resolvesPrivate(hostname, deadline){
  const h = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '');
  if (!h || net.isIP(h)) return false;   // an address written as the host: isBlockedHost has judged it
  const left = Math.min(LOOKUP_MS, (deadline || Infinity) - Date.now());
  if (left <= 0) return false;
  let timer;
  try {
    const found = await Promise.race([
      Promise.resolve().then(() => resolveAll(h)).catch(() => null),
      new Promise(resolve => { timer = setTimeout(() => resolve(null), left); })
    ]);
    return Array.isArray(found) && found.some(a => a && typeof a.address === 'string' && isBlockedAddress(a.address.toLowerCase()));
  } catch { return false; }
  finally { clearTimeout(timer); }
}

/* The connect-time lookup (net.connect's `lookup` option, which undici's
   connector passes through): the same resolver, every address held to
   isBlockedAddress, a refusal carrying PRIVATE_CODE so fetchOnce can say
   which sentence applies. */
const PRIVATE_CODE = 'NOSE_PRIVATE_ADDRESS';
function guardedLookup(hostname, options, callback){
  if (typeof options === 'function'){ callback = options; options = {}; }
  const h = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '');
  Promise.resolve().then(() => resolveAll(h)).then(found => {
    const list = (Array.isArray(found) ? found : []).filter(a => a && typeof a.address === 'string');
    if (!list.length){ const e = new Error(`no address for ${h}`); e.code = 'ENOTFOUND'; return callback(e); }
    if (list.some(a => isBlockedAddress(a.address.toLowerCase()))){
      const e = new Error('that name resolves to a private address'); e.code = PRIVATE_CODE; return callback(e);
    }
    const family = a => a.family === 6 || a.family === 'IPv6' ? 6 : 4;
    if (options && options.all) return callback(null, list.map(a => ({ address: a.address, family: family(a) })));
    return callback(null, list[0].address, family(list[0]));
  }, err => callback(err));
}
const { Agent } = require('undici');
const PINNED = new Agent({ connect: { lookup: guardedLookup } });
const refusedPrivate = err => {
  for (let e = err, i = 0; e && i < 5; e = e.cause, i++) if (e.code === PRIVATE_CODE) return true;
  return false;
};

/* The standard port only. The URL parser reads "https://host:443/" as no port
   at all, so a port that is written is a port that is not 443: refused before
   any request, with the one sentence below whatever the port, the host or
   whether anything listens there - nothing is requested, so nothing can be
   learned from the answer. A lab's reports are served on 443; none in the test
   corpus, in a viewer-page resolver or in a QR link names another port. */
const PORT_REFUSED = 'Only ordinary https links, on the standard web port, can be fetched.';
const portAllowed = u => u.port === '';

function validateUrl(raw){
  let u;
  try { u = new URL(String(raw)); }
  catch { return { error: 'That is not a valid web address.' }; }
  if (u.protocol !== 'https:')
    return { error: 'Only secure https links can be fetched.' };
  if (!portAllowed(u))
    return { error: PORT_REFUSED };
  if (isBlockedHost(u.hostname))
    return { error: 'That address points to a private network, not a public lab report.' };
  return { url: u };
}

/* A reply's body, or null once it passes `max` bytes, when reading stops and
   the rest is cancelled. A reply with no stream (a stand-in in a test) is read
   whole, as before. */
async function readCapped(res, max, signal){
  if (!res.body || typeof res.body.getReader !== 'function'){
    const whole = Buffer.from(await res.arrayBuffer());
    return whole.length > max ? null : whole;
  }
  const reader = res.body.getReader();
  /* The deadline holds while the body arrives, not only until its headers: a
     server trickling bytes kept the function running to Netlify's limit
     (2026-11-30 audit). A cancel ends a pending read as "done", so the abort
     is checked after every read - a cut-short body is never taken as whole. */
  const stop = () => reader.cancel().catch(() => {});
  if (signal) signal.addEventListener('abort', stop, { once: true });
  try {
    const parts = [];
    let total = 0;
    for (;;){
      const { done, value } = await reader.read();
      if (signal && signal.aborted) throw Object.assign(new Error('body read timed out'), { name: 'AbortError' });
      if (done) break;
      total += value.byteLength;
      if (total > max){ reader.cancel().catch(() => {}); return null; }
      parts.push(Buffer.from(value));
    }
    return Buffer.concat(parts, total);
  } finally {
    if (signal) signal.removeEventListener('abort', stop);
  }
}

/* Follow redirects by hand so each hop can be re-validated. */
async function fetchOnce(startUrl, deadline, eachMs = TIMEOUT_MS){
  let current = startUrl;

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++){
    const controller = new AbortController();
    const left = (deadline || Infinity) - Date.now();
    if (left <= 0) return { error: 'The lab server took too long to respond.' };
    /* Every hop, whoever the caller was: nothing is requested on another port. */
    if (!portAllowed(current))
      return { error: hop === 0 && current === startUrl ? PORT_REFUSED : 'That link redirects somewhere it should not.' };
    if (await resolvesPrivate(current.hostname, deadline))
      return { error: hop === 0 && current === startUrl ? 'That address points to a private network, not a public lab report.' : 'That link redirects somewhere it should not.' };
    const timer = setTimeout(() => controller.abort(), Math.min(eachMs, Math.max(1, (deadline || Infinity) - Date.now())));
    let res;
    try {
      res = await fetch(current.toString(), {
        redirect: 'manual',
        signal: controller.signal,
        dispatcher: PINNED,
        headers: { 'Accept': 'application/pdf,text/html;q=0.8,*/*;q=0.5' }
      });
    } catch (err) {
      clearTimeout(timer);
      if (err && err.name === 'AbortError')
        return { error: 'The lab server took too long to respond.' };
      if (refusedPrivate(err))
        return { error: hop === 0 && current === startUrl ? 'That address points to a private network, not a public lab report.' : 'That link redirects somewhere it should not.' };
      return { error: 'Could not reach that address.' };
    }
    try {
      if (res.status >= 300 && res.status < 400){
        const location = res.headers.get('location');
        if (!location) return { error: 'The lab server sent an incomplete redirect.' };
        let next;
        try { next = new URL(location, current); }
        catch { return { error: 'The lab server sent an invalid redirect.' }; }
        if (next.protocol !== 'https:' || !portAllowed(next) || isBlockedHost(next.hostname))
          return { error: 'That link redirects somewhere it should not.' };
        current = next;
        continue;
      }

      if (!res.ok)
        return { error: `The lab server returned ${res.status} for that link.` };

      const declared = Number(res.headers.get('content-length'));
      if (Number.isFinite(declared) && declared > MAX_BYTES)
        return { error: 'That file is larger than this tool will fetch.' };

      /* Read with a running count and stop past MAX_BYTES, as b2b-catalog.js
         does: a reply with no Content-Length was read whole before this check
         until 2026-11-14, so a fast stream could fill the function's memory
         (security audit item 7). */
      let buf;
      try {
        buf = await readCapped(res, MAX_BYTES, controller.signal);
      } catch (err) {
        if (err && err.name === 'AbortError') return { error: 'The lab server took too long to respond.' };
        return { error: 'Could not reach that address.' };
      }
      if (buf === null)
        return { error: 'That file is larger than this tool will fetch.' };
      if (buf.length < 512)
        return { error: 'That link did not return a document.' };

      return { buffer: buf, finalUrl: current };
    } finally {
      clearTimeout(timer);   // kept running through the body read, cleared on every way out
    }
  }

  return { error: 'That link redirected too many times.' };
}

const isPdf = buf => buf.subarray(0, 5).toString('latin1') === '%PDF-';

function looksLikeHtml(buf){
  const head = buf.subarray(0, 400).toString('latin1').toLowerCase();
  return head.includes('<!doctype html') || head.includes('<html');
}

/* Several labs put a VIEWER PAGE behind their QR code rather than the file —
 * Kaycha's codes resolve to yourcoa.com/coa/coa-view?sample=<lab id>, which is
 * HTML wrapping a PDF.js viewer. So when a fetch lands on a page instead of a
 * document, look once for the document it is displaying.
 *
 * Order matters. The query-parameter transform is tried first because it is
 * cheap and survives a redesign of the page; markup scraping is the fallback.
 * Either way the result is re-validated by the same guards and must still
 * present PDF magic bytes, so a wrong guess fails safely rather than quietly.
 */
function resolvePdfFromPage(buf, pageUrl){
  /* 400,000 was not enough. The coaportal listings page is 547KB - a WordPress
     theme with the payload near the end - and the one link worth having sat
     past the cut, so the scan found nothing on a page that plainly had it.
     The slice only bounds regex work on a buffer already held in memory and
     already capped by MAX_BYTES, so a larger window costs little. */
  const html = buf.toString('utf8').slice(0, 4000000);
  /* WordPress emits the zero-padded &#038; for an ampersand, which the two
     literal patterns here missed - the resolved URL kept it, and since # opens
     a fragment the link fetched the page again instead of the file. Match the
     numeric form with optional leading zeros. */
  const unescape = t => t.replace(/&(?:amp|#0*38);/gi, '&');
  const candidates = [];

  // 1. yourcoa.com viewer: the sample id in the query is the download path
  if (/(^|\.)yourcoa\.com$/i.test(pageUrl.hostname)){
    const sample = pageUrl.searchParams.get('sample');
    if (sample && /^[A-Za-z0-9._-]{4,64}$/.test(sample))
      candidates.push(`/coa/coa-download/${encodeURIComponent(sample)}?wl_id=0&mrk=0&is_view=1`);
  }

  /* Google Drive: a shared file's /file/d/<id>/view page is HTML, with no
     link to the file in the markup. The same id as a download link returns
     the PDF (Insa's TerpLife reports are shared this way). The id is read
     from the page's own address and must be plain id characters. */
  if (/^drive\.google\.com$/i.test(pageUrl.hostname)){
    const id = /^\/file\/d\/([A-Za-z0-9_-]{10,80})(?:\/|$)/.exec(pageUrl.pathname);
    if (id) candidates.push(`/uc?export=download&id=${id[1]}`);
  }

  /* coaportal.com is Method Testing Labs' portal - one path segment per brand,
     e.g. /sunburn/. It puts TWO pages between the QR code and the file: a
     listings page linking to a report page, which carries the file behind
     ?...&pdf=<n>. Neither URL ends in .pdf and neither says download, so the
     generic patterns below match nothing on either hop. The number after pdf=
     is read from the markup, never constructed, so a change to it is harmless. */
  if (/(^|\.)coaportal\.com$/i.test(pageUrl.hostname)){
    for (const re of [/href\s*=\s*"([^"]*[?&]pdf=\d+[^"]*)"/gi,
                      /href\s*=\s*"([^"]*\/report\/\?search=[^"]*)"/gi]){
      let c;
      while ((c = re.exec(html)) !== null) candidates.push(unescape(c[1]));
    }
  }

  // 2. an explicit download or .pdf link in the markup
  const linkRe = /(?:href|src)\s*=\s*"([^"]+)"/gi;
  let m;
  while ((m = linkRe.exec(html)) !== null){
    const raw = unescape(m[1]);
    if (/coa-download|\.pdf(\?|$)/i.test(raw)) candidates.push(raw);
  }

  // 3. a PDF.js viewer embed carries the real file in ?file=
  const viewerRe = /viewer\.html\?file=([^"'&]+)/i;
  const viewer = viewerRe.exec(html);
  if (viewer){
    try { candidates.push(decodeURIComponent(unescape(viewer[1]))); } catch {}
  }

  for (const candidate of candidates){
    let next;
    try { next = new URL(candidate, pageUrl); } catch { continue; }
    if (next.protocol !== 'https:' || !portAllowed(next) || isBlockedHost(next.hostname)) continue;
    return next;
  }
  return null;
}

async function fetchPdf(startUrl){
  const budget = budgetFor(startUrl.hostname);
  const deadline = Date.now() + budget.totalMs;
  const first = await fetchOnce(startUrl, deadline, budget.eachMs);
  if (first.error) return first;
  if (isPdf(first.buffer))
    return { buffer: first.buffer, finalUrl: first.finalUrl.toString() };

  if (looksLikeHtml(first.buffer)){
    /* Some portals put TWO pages between the QR code and the file: coaportal
       lands on a listings page linking to a report page linking to the PDF.
       Bounded at two hops, each re-validated by the same guards and still
       required to present PDF magic bytes, with a visited set so a
       self-referencing page cannot loop. */
    let page = first;
    const visited = new Set([first.finalUrl.toString()]);
    for (let hop = 0; hop < MAX_PAGE_HOPS; hop++){
      const resolved = resolvePdfFromPage(page.buffer, page.finalUrl);
      if (!resolved) break;
      const key = resolved.toString();
      if (visited.has(key)) break;
      visited.add(key);
      const next = await fetchOnce(resolved, deadline, budget.eachMs);
      if (next.error) return next;
      if (isPdf(next.buffer))
        return { buffer: next.buffer, finalUrl: next.finalUrl.toString(), viaPage: page.finalUrl.toString() };
      if (!looksLikeHtml(next.buffer))
        return { error: 'That page pointed at something that is not a PDF.' };
      page = next;
    }
    return { error: 'That link opens a page rather than a report, and no report could be found on it. Open the page yourself and paste the PDF link.' };
  }

  return { error: 'That link is not a PDF. Lab reports must be the report itself, not a page about one.' };
}

module.exports = {
  validateUrl,
  PORT_REFUSED,
  fetchPdf,
  resolvePdfFromPage,
  /* For test/fetch-guard-test.js: stand in for the name lookup, and put it back. */
  _setResolver(fn){ const was = resolveAll; resolveAll = fn; return was; },
  _guardedLookup: guardedLookup,
  LIMITS: Object.freeze({ MAX_BYTES, TOTAL_BUDGET_MS, TIMEOUT_MS, MAX_REDIRECTS, MAX_PAGE_HOPS }),
  _budgetFor: budgetFor
};
