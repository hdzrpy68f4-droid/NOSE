#!/usr/bin/env node
/* NOSE - the home page as it deploys, in a real browser. PARSER-HANDOFF s13,
 * "The near-black look".
 *
 *   node test/home-page-test.mjs        expect: home-page clean
 *
 * Headless Chromium, Firefox and, on Linux, WebKit (NOSE_ENGINES=webkit runs
 * one), the built files served from loopback under the site's own
 * CSP; needs Playwright, as test/input-paths-test.mjs does. It checks:
 *   - every channel of the opening desk is lit in the colour of the family
 *     named under it (the first draft drew the old order over the new labels),
 *     and stays over it when a phone is turned; opened on its side and then
 *     turned upright, a phone draws the desk it would have opened with
 *   - the printed figures are the sample jar's, and the arrows, the loudness
 *     card's jars and the meter move together
 *   - the photograph beside the jar on show loads, and is called an illustration
 *   - the comparison, and the phone that shows it, read js/match-math's score,
 *     and its two desks stand over its labels
 *   - picks: up to three, nothing stored until "See my match", then /app opens
 *     on them; its desks stand over their keys and labels too, and the score
 *     is on an iPhone's screen after "See my match"
 *   - a guide's worked examples stand over their labels, and 40% stands taller
 *     than 30%
 *   - the reflection starts at the columns' feet, with pictures drawn as an
 *     iPhone draws them
 *   - every picker, here and on /app, has a height of its own
 *   - a tap on a desk holds it, and the ones beside it, at the true levels: as
 *     drawn with motion reduced, with each family's figure over its columns
 *   - no error, no sideways scroll at 320, 390, 768 and 1280, and with motion
 *     reduced a still desk
 */
import http from 'http';
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
import { fileURLToPath } from 'url';
import playwright from 'playwright';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const js = stem => fs.readdirSync(path.join(ROOT, 'js')).find(f => new RegExp(`^${stem}\\.[0-9a-f]{8}\\.js$`).test(f));
const BAR = require(path.join(ROOT, 'js', js('aroma-bar')));
const M = require(path.join(ROOT, 'scripts/lib/match.js')).load();

let failures = 0, engine = '';
const check = (name, ok, got = '') => { if (!ok) failures++; console.log(`${ok ? 'ok   ' : 'FAIL '} ${engine}: ${name}${ok ? '' : `\n        ${got}`}`); };

const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.avif': 'image/avif' };
const csp = /Content-Security-Policy:\s*(.+)/.exec(fs.readFileSync(path.join(ROOT, '_headers'), 'utf8'))[1];
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (p === '/app') p = '/app.html';
  if (p.endsWith('/')) p += 'index.html';
  const file = path.join(ROOT, p);
  if (!file.startsWith(ROOT) || !TYPES[path.extname(file)] || !fs.existsSync(file)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': TYPES[path.extname(file)], 'content-security-policy': csp });
  res.end(fs.readFileSync(file));
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;
/* An iPhone draws a picture with no smoothing at its edges, its corners on whole
   pixels (WebKit's GraphicsContextCG.cpp, drawNativeImage, read 2027-01-01), so a
   slanted one is cut in steps. No browser here does, so this page does it itself. */
const asIPhone = () => {
  const draw = CanvasRenderingContext2D.prototype.drawImage;
  CanvasRenderingContext2D.prototype.drawImage = function (img, x, y, w, h) {
    const m = this.getTransform();
    if (!m.b) return draw.apply(this, arguments);
    const left = Math.round(m.a * x), top = Math.round(m.d * y), wide = Math.round(m.a * (x + w)) - left, tall = Math.round(m.d * (y + h)) - top, one = img.width / wide;
    this.save(); this.setTransform(1, 0, 0, 1, 0, 0);
    for (let i = 0; i < wide; i++) draw.call(this, img, i * one, 0, one, img.height, Math.round(m.e) + left + i, Math.round(m.f + top + m.b * (left + i + .5) / m.a), 1, tall);
    this.restore();
  };
};
let browser, errors = [];
async function open(width, reducedMotion = 'reduce', first = () => {}) {
  const ctx = await browser.newContext({ viewport: { width, height: 844 }, reducedMotion });
  /* WebKit styles its own <select> inline and reports itself, on any page with
     one (test/b2b-widget-test.mjs): those are left out, in WebKit alone, and
     every other violation is counted from its event. */
  await ctx.exposeFunction('noseViolation', (directive, tag) => { if (!(engine === 'webkit' && directive === 'style-src-attr' && tag === 'SELECT')) errors.push(`${width}: ${directive} ${tag}`); });
  await ctx.addInitScript(() => {
    localStorage.setItem('nose-age-ok', '1');
    document.addEventListener('securitypolicyviolation', e => window.noseViolation(e.effectiveDirective, e.target.tagName || ''));
  });
  await ctx.addInitScript(first);
  const page = await ctx.newPage();
  page.setDefaultTimeout(engine === 'chromium' ? 15000 : 45000);
  page.on('pageerror', e => errors.push(`${width}: ${e.message}`));
  page.on('console', m => { if (m.type() === 'error' && !(engine === 'webkit' && /^Refused to apply a stylesheet/.test(m.text()))) errors.push(`${width}: ${m.text()}`); });
  await page.goto(`${base}/`, { waitUntil: 'load' });
  return page;
}
const text = (p, sel) => p.$eval(sel, n => n.textContent.trim());

const ENGINES = (process.env.NOSE_ENGINES || (process.platform === 'win32' ? 'chromium,firefox' : 'chromium,webkit,firefox')).split(',');
for (engine of ENGINES) {
browser = await playwright[engine].launch(); errors = [];
try {
  const p = await open(1280);
  const labels = await p.$$eval('.channels li', ls => ls.map(l => l.firstChild.textContent.trim().toLowerCase()));
  check('the desk names the six families in SPECTRUM order', JSON.stringify(labels) === JSON.stringify(BAR.SPECTRUM), labels.join(' '));

  /* straight above the middle of each label, where a family's colour is its own:
     the strongest solid pixel (the glow and the mirror are never solid) */
  const lights = page => page.$eval('#hero-eq', c => {
    const x = c.getContext('2d'), out = [], box = c.getBoundingClientRect();
    for (const li of document.querySelectorAll('.channels li')) {
      const at = li.getBoundingClientRect(), px = Math.round((at.left + at.width / 2 - box.left) * c.width / box.width);
      let best = [0, 0, 0], most = -1;
      for (let y = 0; y < c.height; y++) {
        const d = x.getImageData(px, y, 1, 1).data;
        const v = d[3] < 250 ? -1 : Math.max(d[0], d[1], d[2]) - Math.min(d[0], d[1], d[2]);
        if (v > most) { most = v; best = [d[0], d[1], d[2]]; }
      }
      out.push(best);
    }
    return out;
  });
  const seen = await lights(p);
  const nearest = rgb => BAR.SPECTRUM.map(k => { const h = [1, 3, 5].map(i => parseInt(BAR.LIT[k].slice(i, i + 2), 16)); const n = v => { const m = Math.max(...v); return v.map(a => a / m); }; const a = n(rgb), b = n(h); return [k, a.reduce((s, v, i) => s + (v - b[i]) ** 2, 0)]; }).sort((a, b) => a[1] - b[1])[0][0];
  check('each channel is lit in the colour of the family named under it', JSON.stringify(seen.map(nearest)) === JSON.stringify(labels), JSON.stringify(seen));

  /* the solid pixels of a desk, against the row under it: how far, in px, its
     first and last columns stand from the first and last label or key */
  const astray = (page, desk, row) => page.$eval(desk, (c, row) => {
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data, box = c.getBoundingClientRect(), under = [...document.querySelectorAll(row)].map(n => n.getBoundingClientRect());
    let l = c.width, r = 0;
    for (let y = 0; y < c.height; y += 2) for (let x = 0; x < c.width; x++) if (d[4 * (y * c.width + x) + 3] >= 250) { l = Math.min(l, x); r = Math.max(r, x + 1); }
    const k = box.width / c.width;
    return Math.max(Math.abs(box.left + l * k - under[0].left), Math.abs(box.left + r * k - under[under.length - 1].right));
  }, row);
  /* iOS Safari puts a smaller min-height of its own on a picker, in place of
     the page's, and only a height holds: the comparison's were 27px tall on the
     owner's iPhone until 2027-01-01, and 44 here. Out of the layout, a
     computed height is what the styles say. */
  const short = page => page.$$eval('select', l => l.map(s => { s.style.display = 'none'; const h = parseFloat(getComputedStyle(s).height); s.style.display = ''; return h >= 42 ? '' : s.id || s.className; }).filter(Boolean));
  /* a phone turned on its side once left the columns 28px off, as the glow's
     margin was read once */
  const turned = await open(390), off = [];
  const turn = async (page, width) => { await page.setViewportSize({ width, height: 1234 - width }); await page.waitForTimeout(400); };
  for (const width of [390, 844, 390]) { await turn(turned, width); off.push(await astray(turned, '#hero-eq', '.channels li')); }
  check('a phone turned on its side, and back, keeps the columns over their labels', off.every(v => v < 2), off.join(' '));
  await turned.context().close();
  /* the size of a segment was read once too, until 2026-12-31: a phone opened
     on its side kept the large ones, 11 to a column for 14. The pixels are
     read, as Firefox puts a random mark in every toDataURL(). */
  const drawn = [];
  for (const widths of [[844, 390], [390]]) {
    const q = await open(widths[0]);
    for (const width of widths) await turn(q, width);
    drawn.push(await q.$eval('#hero-eq', c => String(c.getContext('2d').getImageData(0, 0, c.width, c.height).data)));
    await q.context().close();
  }
  check('a phone opened on its side, then turned upright, draws the desk it would have opened with', drawn[0] === drawn[1] && /[1-9]/.test(drawn[0]), drawn.map(v => v.length).join(' '));

  const jars = await p.evaluate(() => window.NoseSamples.map(j => ({ id: j.id, name: j.name, terps: j.terps })));
  const total = j => Object.values(j.terps).reduce((a, b) => a + b, 0).toFixed(2);
  const lit = () => p.$$eval('#loudMeter i.on', l => l.length);
  const agrees = async j => (await text(p, '#jarName')) === j.name && (await text(p, '#vol')) === total(j) && (await text(p, '#loudVol')) === total(j)
    && (await text(p, '#loudJars [aria-pressed="true"]')) === j.name && (await lit()) === Math.round(total(j) * 10 - .01);
  const cold = jars.find(j => j.id === 'cold-creek'), pepper = jars.find(j => j.id === 'pepper-grove');
  check('it opens on Cold Creek Kush: the desk, the loudness card and the meter agree', await agrees(cold), `${await text(p, '#jarName')} ${await text(p, '#vol')} ${await lit()}`);
  await p.click('#jarNext'); const second = jars.find(j => j.id !== 'cold-creek');
  check('the next arrow moves all three', await agrees(second), await text(p, '#jarName'));
  await p.click('#jarPrev');
  await p.locator('#loudJars .pill', { hasText: 'Pepper Grove' }).click();
  check('a jar pressed on the loudness card moves all three, and is read out', await agrees(pepper) && (await text(p, '#loudSaid')) === 'Pepper Grove: 1.50% total terpenes, by weight.', await text(p, '#loudSaid'));
  check('the jar on show keeps its own figures', (await text(p, '#jarTotal')) === '2.25%' && (await p.$$('#jarTerps li')).length === 5 && (await text(p, '#jarCount')) === String(Object.keys(cold.terps).length));

  await p.locator('.bud img').scrollIntoViewIfNeeded(); await p.waitForFunction(() => { const i = document.querySelector('.bud img'); return i.complete && i.naturalWidth > 0; });
  check('the photograph beside it loads, and is said to be an illustration, not the jar', /^Photo for illustration: \S/.test(await text(p, '.bud figcaption')) && (await p.getAttribute('.bud img', 'alt')).length > 20, await text(p, '.bud figcaption'));

  const score = (a, b) => { const c = M.cosine(M.normalize(a.terps), M.normalize(b.terps)); return [String(M.shownScore(c)), M.matchBand(c)[0]]; };
  const shown = async () => [[await text(p, '#heroScore'), await text(p, '#heroScoreLabel')], [await text(p, '#phoneScore'), await text(p, '#phoneBand')]];
  const lemon = jars.find(j => j.id === 'lemon-tart');
  let want = score(lemon, cold);
  check(`the comparison and the phone read js/match-math: ${want.join(' ')}, with no tick`, JSON.stringify(await shown()) === JSON.stringify([want, want]) && !(await p.isVisible('.score-label .match-tick')), JSON.stringify(await shown()));
  await p.selectOption('#heroCandidate', 'pepper-grove'); want = score(lemon, pepper);
  check(`...and follow a new jar: ${want.join(' ')}, with the tick`, JSON.stringify(await shown()) === JSON.stringify([want, want]) && await p.isVisible('.score-label .match-tick'), JSON.stringify(await shown()));

  const key = n => p.locator('#homeKeys .note-btn', { hasText: n });
  for (const n of ['Citrus', 'Spice', 'Pine', 'Floral']) await key(n).click();
  check('picks: a fourth is refused in words, and nothing is stored yet',
    (await p.$$eval('#homeKeys [aria-pressed="true"]', b => b.map(x => x.dataset.family).join(' '))) === 'citrus spice pine' && /Up to three/.test(await text(p, '#homeKeysLimit')) && (await p.evaluate(() => localStorage.getItem('nose-starter-v1'))) === null);
  check('picks: the closest sample jar is named, with the picks\' share of it', /^Closest sample jar: .+\. Citrus, spice and pine make up \d+% of its measured aroma\.$/.test(await text(p, '#homePicksSaid')), await text(p, '#homePicksSaid'));
  await Promise.all([p.waitForURL('**/app'), p.click('#homePicksGo')]);
  await p.waitForFunction(() => /Your picks:/.test(document.getElementById('starterSaid').textContent));
  const pickers = await short(p);
  check('every picker on /app has a height of its own', !pickers.length && (await p.$$('select')).length > 2, pickers.join(', '));
  check('picks: /app opens on them', (await text(p, '#starterSaid')) === 'Your picks: Citrus, Spice, Pine.', await text(p, '#starterSaid'));
  /* the matcher's desks lean over a mirror as the opening one does, and are
     taller for it. 664px is what Safari leaves of an iPhone's 844. */
  for (const [width, height] of [[1280, 800], [390, 664]]) {
    await p.setViewportSize({ width, height });
    await p.click('#starterChangeButton'); await p.waitForTimeout(400);
    const at = [await astray(p, '#starterBar canvas', '#starterKeys .note-btn')];
    await p.click('#starterUseButton'); await p.waitForTimeout(400);
    at.push(await astray(p, '#resultPalateBar canvas', '#resultCandidateBar + .desk-channels li'));
    check(`the matcher at ${width}: the columns stand over their keys, and on the result over their labels`, at.every(v => v < 2), at.join(' '));
    const score = await p.$eval('#resultScore', n => { const r = n.getBoundingClientRect(); return [r.top, r.bottom]; });
    check(`...and the score is on the screen after "See my match", ${height}px of it`, score[0] > 0 && score[1] <= height, score.join(' '));
    /* a full column stands 16px under the top of its desk, which a held one's figure fills */
    const room = await p.$$eval('#fullResult .profile-label', l => l.map(n => n.nextElementSibling.getBoundingClientRect().top - n.getBoundingClientRect().bottom));
    check('...and each label leaves a full column\'s figure its room', room.length === 2 && Math.min(...room) >= 0, room.join(' '));
  }
  await p.context().close();

  for (const width of [320, 390, 768, 1280]) {
    const q = await open(width);
    check(`no sideways scroll at ${width}, nor anything the page has to hide`, await q.evaluate(() => Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) <= innerWidth), await q.evaluate(() => document.body.scrollWidth));
    await q.selectOption('#heroPalate', 'cold-creek'); await q.waitForTimeout(200);   // in both seats: its first and last families are lit
    const over = []; for (const jar of ['Palate', 'Candidate']) over.push(await astray(q, `#hero${jar}Bar canvas`, '.compare-jar .desk-channels li'));
    check(`the comparison at ${width}: both desks stand over the labels, and its pickers have a height of their own`, over.every(v => v < 2) && !(await short(q)).length, over.join(' '));
    const small = await q.$$eval('main .button, main button, main select', els => els.filter(e => { const r = e.getBoundingClientRect(); return r.width && (r.height < 43.5 || r.width < 43.5); }).map(e => e.id || e.textContent.trim()));
    check(`every control is 44px or more at ${width}`, !small.length, small.join(', '));
    await q.context().close();
  }
  /* straight down from the foot of every column 30px tall or more: how solid, of
     255, the weakest of the next 6px is: 136 or more where the reflection starts at
     the feet, 65 or less over a gap, and less again with no reflection. It was drawn
     at a quarter of the size, where an iPhone's step is 4px (the owner, 2027-01-01). */
  for (const width of [390, 1280]) {
    const q = await open(width, 'reduce', asIPhone), feet = []; await q.waitForTimeout(300);
    for (const desk of ['#hero-eq', '#heroCandidateBar canvas']) feet.push(...await q.$eval(desk, c => {
      const box = c.getBoundingClientRect(), k = c.width / box.width, wide = c.parentNode.clientWidth, d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data, out = [];
      for (let f = 0; f < 6; f++) {
        const x = Math.round(((box.width - wide) / 2 + (f + .5) * wide / 6) * k), solid = y => d[4 * (y * c.width + x) + 3];
        let foot = c.height - 1, top = 0; while (foot > 0 && solid(foot) < 250) foot--; while (top < foot && solid(top) < 250) top++;
        if (foot - top >= 30 * k) out.push(Math.min(...Array.from({ length: 6 * k }, (_, j) => foot + 1 + j < c.height ? solid(foot + 1 + j) : 0)));
      }
      return out;
    }));
    check(`no gap between the columns and their reflection at ${width}, as an iPhone draws it`, feet.length > 5 && Math.min(...feet) >= 120, feet.join(' '));
    await q.context().close();
  }
  /* a guide's examples: on a desk much under 168px high, 30% and 40% light the same rows */
  const guide = await open(390); await guide.goto(`${base}/learn/intensity-versus-character/`, { waitUntil: 'load' });
  for (const width of [390, 1280]) {
    await guide.setViewportSize({ width, height: 844 }); await guide.waitForTimeout(400);
    const over = await astray(guide, '.r-jar:last-child canvas', '.r-jar:last-child .desk-channels li');
    const top = await guide.$eval('.r-jar canvas', c => {   // of jar A's citrus, 30%, and its earthy, 40%
      const wide = c.parentNode.clientWidth, box = c.getBoundingClientRect(), k = c.width / box.width;
      return [.5, 1.5].map(f => { const d = c.getContext('2d').getImageData(Math.round(((box.width - wide) / 2 + f * wide / 6) * k), 0, 1, c.height).data; let y = 0; while (y < c.height && d[4 * y + 3] < 250) y++; return y / k; });
    });
    check(`the guide's examples at ${width}: over their labels, and 40% a row or more above 30%`, over < 2 && top[0] - top[1] > 8, `${over} ${top.join(' ')}`);
  }
  await guide.context().close();
  /* a tap holds a desk at its true levels, which are what it draws with motion
     reduced: every pixel of it, as no frame is the same while it moves. One
     page drives a phone's width by tapping and one a computer's with the keyboard. */
  const pixels = (page, desk) => page.$eval(desk, c => String(c.getContext('2d').getImageData(0, 0, c.width, c.height).data));
  for (const width of [390, 1280]) {
    const q = await open(width, 'no-preference'), calm = await open(width, 'reduce');
    const pair = ['#heroPalateBar', '#heroCandidateBar'], keys = () => q.$$eval('.compare-panel .desk-hold', l => l.map(k => k.getAttribute('aria-pressed')).join(' '));
    const same = async desks => { const out = []; for (const d of desks) out.push(await pixels(q, d) === await pixels(calm, d)); return out.every(Boolean); };
    const press = async key => { if (width === 390) await q.click(key); else { await q.focus(key); await q.keyboard.press('Space'); } await q.waitForTimeout(700); };
    const into = sel => Promise.all([q, calm].map(page => page.$eval(sel, n => n.scrollIntoView({ block: 'center', behavior: 'instant' }))));
    check(`no desk has a key with motion reduced, at ${width}`, !(await calm.$$('.desk-hold')).length);
    await into('.eq-box'); await press('.eq-box .desk-hold');
    check(`a tap holds the opening desk at its true levels at ${width}`, await same(['#hero-eq']));
    await into('.compare-panel'); await q.waitForTimeout(300);
    check('...and it moves again once it has been scrolled away', (await q.getAttribute('.eq-box .desk-hold', 'aria-pressed')) === 'false' && (await keys()) === 'false false', await keys());
    await press('#heroCandidateBar .desk-hold');
    check(`one tap holds both desks of the comparison at ${width}`, (await keys()) === 'true true' && await same(pair.map(d => `${d} canvas`)), await keys());
    for (const page of [q, calm]) await page.selectOption('#heroCandidate', 'forest-window'); await q.waitForTimeout(1500);
    const told = await q.$$eval(pair.map(d => `${d} .desk-hold`).join(), l => l.map(k => [...k.children].map(b => getComputedStyle(b).opacity === '1' ? b.textContent : '').join(' ')));
    const shares = ['lemon-tart', 'forest-window'].map(id => { const s = BAR.familyShares(jars.find(j => j.id === id).terps); return BAR.SPECTRUM.map(k => `${Math.round(s[k] * 100)}%`).join(' '); });
    check('...and a new jar is held at its own, each family\'s share over its columns', await same(pair.map(d => `${d} canvas`)) && JSON.stringify(told) === JSON.stringify(shares), JSON.stringify([told, shares]));
    /* a figure stands just over its columns, and clear of the picker above */
    const stray = await q.$$eval('.compare-panel .desk-hold', l => l.flatMap(key => {
      const c = key.previousElementSibling, box = c.getBoundingClientRect(), k = c.width / box.width, d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data, picker = key.closest('.compare-jar').querySelector('select').getBoundingClientRect().bottom;
      return [...key.children].map(b => { const r = b.getBoundingClientRect(), x = Math.round((r.left + r.width / 2 - box.left) * k); let y = 0; while (y < c.height && d[4 * (y * c.width + x) + 3] < 250) y++; const gap = box.top + y / k - r.bottom; return y < c.height && (gap < 1 || gap > 12) || r.top < picker ? `${b.textContent} ${gap.toFixed(1)}` : ''; }).filter(Boolean);
    }));
    check('...which stands just over them', !stray.length, stray.join(', '));
    await press('#heroPalateBar .desk-hold'); const a = await pixels(q, '#heroPalateBar canvas'); await q.waitForTimeout(600);
    check('another tap lets both move', (await keys()) === 'false false' && a !== await pixels(q, '#heroPalateBar canvas'), await keys());
    await q.context().close(); await calm.context().close();
  }
  for (const [motion, still] of [['reduce', true], ['no-preference', false]]) {
    const q = await open(1280, motion);
    const shot = () => q.$eval('#hero-eq', c => c.toDataURL());
    await q.waitForTimeout(400); const a = await shot(); await q.waitForTimeout(700); const b = await shot();
    check(still ? 'with motion reduced the desk is still' : 'otherwise it moves', (a === b) === still);
    await q.context().close();
  }
  check('no script or policy error on any page', !errors.length, errors.join('\n        '));
} catch (e) { failures++; console.log(`FAIL  ${e.stack}`); }
await browser.close();
}
server.close();
if (failures) process.exit(1);
console.log('home-page clean');
