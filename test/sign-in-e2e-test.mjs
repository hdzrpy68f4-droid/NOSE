#!/usr/bin/env node
/* NOSE - signing in, as a person does it, in a real browser.
 *
 *   node test/sign-in-e2e-test.mjs        expect: sign-in-e2e clean
 *
 * The checks the owner used to do by hand on two devices, on /account/ and
 * /app. A "device" is a browser context: its own cookies and storage. Offline
 * by default: the built pages and the REAL account functions, with Supabase and
 * Netlify Blobs stood in for (test/lib/sign-in-targets.js). So this proves
 * NOSE's own code, NOT Supabase, its dashboard settings, the emails, or
 * Netlify's limit per IP address.
 *
 *   two devices   "Log out" ends one device; "Log out on every device" ends the
 *                 other too, though it still holds its cookie; another person
 *                 stays signed in; signing back in loads the palate, jar for jar
 *   sign-up       by the emailed code: a wrong code refused, the right one signs
 *                 in at once; the cookie's flags; an address already registered
 *                 gets the same answer and no email
 *   reset         by the emailed code: a wrong and a used code refused, every
 *                 device signed out, the old password dead, the new one works
 *   expired codes refused, sign-up and reset; a new code then works
 *   limits        9th sign-in in 15 minutes, 6th sign-up in an hour, 4th reset
 *                 email in an hour (silent: the same answer, no email), 6th code
 *                 try in an hour, the right code included
 *
 * NOSE_ENGINES=firefox (say) runs fewer engines, by hand. To run it against a
 * staging site, see sign-in-targets.js; what a target cannot do is skipped, by
 * name. Never the live site: refused before any request.
 *
 * Needs dist/ (bash build.sh), openssl, and Playwright as input-paths-test does.
 */
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { localTarget, stagingTarget } = require('./lib/sign-in-targets.js');

let finished = false;
process.on('exit', code => {
  if (!finished && code === 0) { process.stderr.write('sign-in-e2e: stopped before the last check - NOT clean\n'); process.exitCode = 1; }
});

let failures = 0, skipped = 0, where = '';
function check(name, got, want = true) {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) { console.log(`ok    ${where}${name}`); return; }
  failures++;
  console.log(`FAIL  ${where}${name}\n      got  ${g}\n      want ${w}`);
}

let playwright;
try { playwright = require('playwright'); } catch {
  console.error('FAIL: Playwright is not installed - run: npm install --no-save playwright@1.64.1 && npx playwright install chromium firefox');
  process.exit(1);
}

const STAGING = Boolean(process.env.NOSE_E2E_URL);
/* As input-paths-test: Playwright's Windows WebKit is not Safari, so it is left out there. */
const ENGINES = (process.env.NOSE_ENGINES || (STAGING ? 'chromium' : process.platform === 'win32' ? 'chromium,firefox' : 'chromium,webkit,firefox')).split(',').filter(Boolean);
if (process.platform === 'win32' && !process.env.NOSE_ENGINES && !STAGING) console.log('note  WebKit is not run on Windows. GitHub runs it.');

const REFUSED = 'That code is wrong or has expired. Check the newest email. After five tries, wait an hour.';
const TOO_MANY = 'Too many attempts. Wait a few minutes and try again.';
const BAD_LOGIN = 'Email or password is incorrect, or the address is not confirmed yet. Just signed up? Press “Create account” again with the same email to be sent a code.';
const SENT_SIGNUP = 'Check your email for a code, or use the link in it.';
const SENT_RESET = 'If that address has an account, an email with a code is on its way.';
const JARS = [
  { id: 'saved-e2e-one', name: 'E2E jar one', subtitle: '3 measured compounds', terps: { limonene: 0.61, myrcene: 0.32, linalool: 0.1 } },
  { id: 'saved-e2e-two', name: 'E2E jar two', subtitle: '2 measured compounds', terps: { caryophyllene: 0.44, humulene: 0.15 } },
];
/* A code that is not the right one, whatever that is: its last digit moved on. */
const wrong = (code, by = 1) => code.slice(0, -1) + (Number(code.slice(-1)) + by) % 10;

/* One person's device. */
async function device(browser, t, errors) {
  const context = await browser.newContext({ ignoreHTTPSErrors: new URL(t.base).hostname === '127.0.0.1', viewport: { width: 1100, height: 900 } });
  await context.addInitScript(() => { try { localStorage.setItem('nose-age-ok', '1'); } catch (e) {} });
  await context.route(u => u.origin !== t.base, (r) => { errors.push(`the page asked ${new URL(r.request().url()).host}`); return r.abort(); });
  const page = await context.newPage();
  page.setDefaultTimeout(60000);   // a busy machine is slow over its first page; nothing here waits this long to pass
  page.on('pageerror', e => errors.push(e.message));
  const asked = [];
  page.on('dialog', d => { asked.push(d.message()); return d.accept(); });

  const reply = part => page.waitForResponse(r => new URL(r.url()).pathname.endsWith(`/${part}`));
  /* Press a button and wait for the function it calls, then for the page to
     take the answer in (its button comes back). */
  const press = async (button, fn) => {
    const [r] = await Promise.all([reply(fn), page.click(button)]);
    d.setCookie = (await r.headerValue('set-cookie')) || '';
    await page.waitForFunction(id => !document.querySelector(id).hasAttribute('aria-busy'), button);
    return r.status();
  };
  const settled = () => page.waitForSelector('#state-signedin:not([hidden]), #state-signedout:not([hidden])');
  const d = {
    page, context, asked, press, setCookie: '',
    async open() { await page.goto(`${t.base}/account/`); await settled(); },
    async signedIn() { await settled(); return page.isVisible('#state-signedin'); },
    text: sel => page.textContent(sel),
    async cookie() { return (await context.cookies(t.base)).find(c => c.name === 'nose_session') || null; },
    /* A cookie's value, a code or an address is never printed: CI's log is public. */
    /* As the server sent it: Playwright's Windows WebKit reports SameSite wrongly. */
    get flags() { return ['HttpOnly', 'Secure', 'SameSite=Lax'].filter(f => d.setCookie.split(/;\s*/).includes(f)); },
    async signedOut() { return (await d.cookie()) === null; },
    async login(email, password) {
      await page.click('#tab-login');
      await page.fill('#login-email', email);
      await page.fill('#login-password', password);
      const status = await press('#login-submit', 'auth-login');
      if (status === 200) await page.waitForSelector('#state-signedin:not([hidden])');
      return status;
    },
    async logout(button) {
      const status = await press(button, 'auth-logout');
      await page.waitForSelector('#state-signedout:not([hidden])');
      return status;
    },
    /* The page asks auth-me again 600 ms after a sign-up; waited for, or its
       late answer could be drawn over the next step. */
    async signUp(email, password) {
      await page.click('#tab-signup');
      if (await page.isVisible('#signup-code')) await page.click('#signup-code-restart');
      await page.fill('#signup-email', email);
      await page.fill('#signup-password', password);
      await page.check('#signup-age');
      const again = reply('auth-me').catch(() => null);
      const status = await press('#signup-submit', 'auth-signup');
      if (status === 200) await again;
      return status;
    },
    async confirm(code) { await page.fill('#signup-code-input', code); return press('#signup-code-submit', 'auth-confirm'); },
    async askReset(email) {
      await page.click('#tab-login');
      await page.click('#show-reset');
      await page.fill('#reset-email', email);
      return press('#reset-submit', 'auth-reset');
    },
    async finishReset(code, password) {
      await page.fill('#reset-code-input', code);
      await page.fill('#reset-password', password);
      return press('#reset-code-submit', 'auth-reset-finish');
    },
    matcher: () => page.goto(`${t.base}/app`),
    /* "Save to account" or "Load from account", and the sentence it ends with. */
    async palate(button) {
      await Promise.all([reply('palate-sync'), page.click(button)]);
      await page.waitForFunction(() => !/^(Saving|Loading)…$|^$/.test(document.getElementById('palateSyncMessage').textContent));
      return d.text('#palateSyncMessage');
    },
    jars: () => page.evaluate(() => JSON.parse(localStorage.getItem('nose-palate-v1') || '[]')),
    setJars: jars => page.evaluate(j => localStorage.setItem('nose-palate-v1', JSON.stringify(j)), jars),
  };
  await d.open();
  return d;
}

const SCENARIOS = [
  ['two devices', [], async (t, open) => {
    const email = t.address('two'), other = t.address('other'), pw = t.newPassword(), pw2 = t.newPassword();
    await t.addUser(email, pw); await t.addUser(other, pw2);
    const a = await open(), b = await open(), c = await open();
    check('a new device starts signed out', await a.signedIn(), false);
    await a.login(email, pw); await b.login(email, pw); await c.login(other, pw2);
    check('two devices and another person are signed in', [await a.text('#acct-email') === email, await b.text('#acct-email') === email, await c.text('#acct-email') === other], [true, true, true]);
    check('the account page read the account: the plan and a date', [await a.text('#acct-plan'), await a.text('#acct-created') !== '—'], ['Free', true]);

    await a.matcher(); await a.setJars(JARS); await a.matcher();
    check('the palate is saved to the account', await a.palate('#palateBackupButton'), '2 jars saved to your account.');

    await a.open(); await a.logout('#logout'); await b.open();
    check('"Log out" on one device leaves the other signed in', await b.signedIn());

    await a.login(email, pw);
    const held = await b.cookie();
    check('"Log out on every device" answers 200', await a.logout('#logout-all'), 200);
    check('...and drops this device\'s cookie', await a.signedOut());
    const still = await b.cookie();
    check('...the other device still holds its cookie', Boolean(held && still && held.value === still.value));
    await b.open();
    check('...but is signed out when refreshed', await b.signedIn(), false);
    await b.matcher();
    check('...and cannot read the palate', await b.palate('#palateRestoreButton'), 'Sign in first — see the Account page.');
    await c.open();
    check('...and another person stays signed in', await c.signedIn());

    /* A device with no jars of its own, so the jars can only come from the account. */
    const fresh = await open();
    check('signing back in works', await fresh.login(email, pw), 200);
    await fresh.matcher();
    check('...in a browser with no jars', await fresh.jars(), []);
    check('...the palate loads', await fresh.palate('#palateRestoreButton'), 'Loaded 2 jars from your account.');
    check('...with every jar as it was saved', await fresh.jars(), JARS);
    check('...and lists them', await fresh.page.$$eval('#savedPalateList .saved-item-name', ns => ns.map(n => n.textContent.includes('E2E jar'))), [true, true]);
    check('...after asking before it replaces what is here', fresh.asked.length, 1);
    await c.matcher();
    check('another person\'s account does not hold those jars', await c.palate('#palateRestoreButton'), 'Nothing is saved to your account yet.');
  }],

  ['sign-up', ['mail'], async (t, open) => {
    const email = t.address('new'), pw = t.newPassword(), a = await open();
    if (t.notePassword) t.notePassword(email, pw);
    check('sign-up is accepted, and asks for the code', [await a.signUp(email, pw), await a.text('#signup-code-message')], [200, SENT_SIGNUP]);
    const code = await t.getCode('signup', email);
    check('...a code was made, 6 to 10 digits', /^\d{6,10}$/.test(code));
    check('...a wrong code is refused', [await a.confirm(wrong(code)), await a.text('#signup-code-message'), await a.signedOut()], [400, REFUSED, true]);
    check('...the right code signs in at once', [await a.confirm(code), await a.page.waitForSelector('#state-signedin:not([hidden])').then(() => a.text('#acct-email')) === email], [200, true]);
    const flags = a.flags;
    check('...the cookie is HttpOnly, Secure, SameSite=Lax', flags, ['HttpOnly', 'Secure', 'SameSite=Lax']);
    await a.open();
    check('...and a refresh keeps it', await a.signedIn());
    await a.logout('#logout');
    check('...the password chosen signs in', await a.login(email, pw), 200);

    const b = await open(), before = t.has.calls && t.mailCount(email);
    check('an address already registered gets the same answer', [await b.signUp(email, t.newPassword()), await b.text('#signup-code-message')], [200, SENT_SIGNUP]);
    if (t.has.calls) check('...and no email', t.mailCount(email), before);
  }],

  ['reset', ['mail'], async (t, open) => {
    const email = t.address('forgot'), old = t.newPassword(), fresh = t.newPassword();
    await t.addUser(email, old);
    const a = await open(), b = await open();
    await b.login(email, old);
    check('a reset is accepted, and asks for the code', [await a.askReset(email), await a.text('#reset-code-message')], [200, SENT_RESET]);
    const code = await t.getCode('recovery', email);
    check('...a wrong code is refused', [await a.finishReset(wrong(code), fresh), await a.text('#reset-code-message')], [400, REFUSED]);
    check('...the right code sets the new password', [await a.finishReset(code, fresh), await a.text('#login-message')],
      [200, 'Your password is changed, and every device was signed out. Sign in with the new one.']);
    await b.open();
    check('...a device signed in before is signed out', await b.signedIn(), false);
    check('...the old password is refused', [await a.login(email, old), await a.text('#login-message')], [400, BAD_LOGIN]);
    check('...the new one signs in', await a.login(email, fresh), 200);
    if (t.has.clock) t.advance(61000);   // the stand-in, like Supabase, sends one email a minute to an address
    await b.askReset(email);
    check('...a used code is refused', [await b.finishReset(code, t.newPassword()), await b.text('#reset-code-message')], [400, REFUSED]);
  }],

  ['expired codes', ['mail', 'clock'], async (t, open) => {
    const email = t.address('late'), pw = t.newPassword(), a = await open();
    await a.signUp(email, pw);
    const first = await t.getCode('signup', email);
    t.advance(901000);
    check('a sign-up code is refused after 15 minutes', [await a.confirm(first), await a.text('#signup-code-message'), await a.signedOut()], [400, REFUSED, true]);
    await a.signUp(email, pw);
    const second = await t.getCode('signup', email);
    check('...a new code is sent, and works', [second !== first, await a.confirm(second)], [true, 200]);

    const b = await open(), next = t.newPassword();
    await b.askReset(email);
    const reset = await t.getCode('recovery', email);
    t.advance(901000);
    check('a reset code is refused after 15 minutes', [await b.finishReset(reset, next), await b.text('#reset-code-message')], [400, REFUSED]);
    const c = await open();
    check('...and the password is unchanged', await c.login(email, pw), 200);
  }],

  /* Each count is NOSE's own (netlify/lib/auth.js), so the last try is refused
     without Supabase being asked. */
  ['limits', ['mail', 'clock', 'calls'], async (t, open) => {
    const pw = t.newPassword(), a = await open();
    const login = t.address('limit-login'), bystander = t.address('limit-other');
    await t.addUser(login, pw); await t.addUser(bystander, pw);
    const wrongs = [];
    for (let i = 0; i < 8; i++) wrongs.push(await a.login(login, 'not the password'));
    check('eight wrong sign-ins are each refused', wrongs, Array(8).fill(400));
    let asked = t.calls('token');
    check('...the ninth is stopped, with the right password too', [await a.login(login, pw), await a.text('#login-message'), t.calls('token') - asked], [429, TOO_MANY, 0]);
    check('...another address still signs in', await a.login(bystander, pw), 200);

    const b = await open(), many = t.address('limit-signup');
    const ups = [];
    for (let i = 0; i < 5; i++) { ups.push(await b.signUp(many, pw)); t.advance(61000); }
    check('five sign-ups for one address are accepted, and each sends a code', [ups, t.mailCount(many)], [Array(5).fill(200), 5]);
    check('...the sixth is stopped, and sends none', [await b.signUp(many, pw), await b.text('#signup-message'), t.mailCount(many)], [429, TOO_MANY, 5]);

    const c = await open(), forgot = t.address('limit-reset');
    await t.addUser(forgot, pw);
    for (let i = 0; i < 3; i++) { await c.open(); await c.askReset(forgot); t.advance(61000); }
    check('three reset codes are sent to one address', t.mailCount(forgot), 3);
    await c.open(); asked = t.calls('recover');
    check('...a fourth request gets the same answer, and sends none', [await c.askReset(forgot), await c.text('#reset-code-message'), t.mailCount(forgot), t.calls('recover') - asked], [200, SENT_RESET, 3, 0]);

    const e = await open(), guess = t.address('limit-code');
    await e.signUp(guess, pw);
    const code = await t.getCode('signup', guess), tries = [];
    asked = t.calls('verify');
    for (let i = 1; i <= 5; i++) tries.push(await e.confirm(wrong(code, i)));
    check('five wrong codes are each checked and refused', [tries, t.calls('verify') - asked], [Array(5).fill(400), 5]);
    check('...the sixth is refused unchecked, the right code included',
      [await e.confirm(code), await e.text('#signup-code-message'), t.calls('verify') - asked, await e.signedOut()], [400, REFUSED, 5, true]);
  }],
];

for (const engine of ENGINES) {
  let t;
  try { t = STAGING ? stagingTarget() : await localTarget(); } catch (e) { console.error(`FAIL: ${e.message}`); process.exit(1); }
  if (STAGING) console.log(`note  against the staging site ${t.base}`);
  const browser = await playwright[engine].launch();
  const errors = [];
  try {
    /* A freshly started Firefox now and then loses the first page's load event
       (Windows, 2026-12-22: about half of the starts), so one page is opened
       and thrown away first. No check rests on it, and none is retried. */
    for (let i = 1; i <= 3; i++) {
      const c = await browser.newContext({ ignoreHTTPSErrors: new URL(t.base).hostname === '127.0.0.1' });
      /* A stuck page is left to browser.close(): closing it here could hang. */
      try { await (await c.newPage()).goto(`${t.base}/account/`, { timeout: 15000 }); await c.close(); break; }
      catch { console.log(`note  ${engine}: warm-up page ${i} did not finish loading`); }
    }
    for (const [name, needs, run] of SCENARIOS) {
      where = `${engine}: ${name}: `;
      const lacks = needs.filter(n => !t.has[n]);
      if (lacks.length) { skipped++; console.log(`SKIP  ${where}this target has no ${lacks.join(', no ')}`); continue; }
      const devices = [];
      try {
        await run(t, async () => { const d = await device(browser, t, errors); devices.push(d); return d; });
      } catch (e) {
        failures++;
        console.log(`FAIL  ${where}stopped: ${e.message}`);
      } finally { for (const d of devices) await d.context.close(); }
      /* 'two devices' uses only accounts made in the project named, so it fails
         when the site uses another one. The next scenarios write through the
         site, so on staging nothing runs after a failure. */
      if (STAGING && failures) { console.log(`note  stopped here: check that the site uses the project in SBCHECK_URL. Nothing was signed up or emailed after this.`); break; }
    }
    where = `${engine}: `;
    check('no uncaught error, and no request to another site', errors, []);
    if (!STAGING) check('no function called anything but the stand-in', t.problems, []);
    if (failures && t.log.length) console.log(`the functions logged:\n  ${t.log.slice(-12).join('\n  ')}`);
  } finally {
    await browser.close();
    try { await t.close(); } catch (e) { failures++; console.log(`FAIL  ${engine}: ${e.message}`); }
  }
}
where = '';

finished = true;
if (failures) { console.log(`\nsign-in-e2e: ${failures} failure${failures === 1 ? '' : 's'}`); process.exit(1); }
if (skipped) console.log(`\nnote  ${skipped} scenario${skipped === 1 ? '' : 's'} skipped, named above: this run does not cover ${skipped === 1 ? 'it' : 'them'}`);
console.log('\nsign-in-e2e clean');
