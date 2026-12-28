# NOSE for dispensaries — putting the widget on your pages

For a dispensary's web developer. `<nose-matches>` shows a shopper the
in-stock products whose terpene profile — what the lab measured, which is
about aroma and flavor — is closest to what they have bought from you before,
and why: which of their purchases it used. It also offers a sold-out panel and
a one-tap vote after a purchase.

**The core promise: a shopper's purchase history never reaches NOSE.** Your
page hands the shopper's batch IDs to the shopper's own browser, and the
widget builds their palate and ranks your menu there. NOSE serves the code,
one feed of your catalog that is the same for every visitor, and takes a vote
that carries nothing about who voted.

Switched on October 9, 2026. Everything NOSE receives and keeps from the
program is set out on its privacy page: https://nose-app.com/privacy/#dispensaries.

## What NOSE receives, and what it never does

| Request | What it carries | What it never carries |
|---|---|---|
| The release, two files | the version asked for; your page's origin | a cookie, your page's address |
| The feed, once per page | your store's public key; your page's origin | anything about the shopper, a purchase, a cookie, your page's address |
| A vote, when a shopper taps | your public key, the product voted on, the score and band shown, how many batches made the palate, up or down; your page's origin | the shopper, the purchase list, the palate, a time, a cookie, your page's address |
| Your catalog upload, from your server | the CSV below, with your secret key | anything about a shopper: a column that looks personal refuses the whole file |
| Your daily inventory, if you send one, from your server or NOSE's page | the CSV in [`B2B-INVENTORY-FORMAT.md`](B2B-INVENTORY-FORMAT.md), with your secret key | sales, quantities kept by NOSE, anything about a shopper |
| Only with `demand="on"`, and only after the shopper agrees to its own question: an aroma mix, at most once a week per browser | your public key, six aroma percentages, the product IDs in stock that match; your page's origin | the shopper, the purchase list, which batches or how many, a cookie, your page's address |

The widget also keeps two lists in the shopper's browser, in storage on your
own origin, and sends them nowhere: `nose-matches-removed` (batches the
shopper took out of their palate) and `nose-matches-voted` (products they
voted on, so each gets one vote per browser). Clearing your site's data in the
browser clears them.

Netlify, which runs NOSE, keeps request logs with the address and time of
every request it serves, these included. NOSE copies nothing from them.

**A vote is not verified.** NOSE cannot tell a genuine vote from one sent by
someone else, and a vote is never proof of who sent it.
NOSE keeps at most 100 votes a day for a store, and a day that reaches that is
recorded and raised with NOSE. In the pilot report, votes on such a day, and on
a day with an unusual number of votes, are counted apart and left out of the
band check; the report prints every such day with its reason.

## Before you start

- The onboarding order and acceptance checklist: [`B2B-ONBOARDING.md`](B2B-ONBOARDING.md). Troubleshooting and removal: [`B2B-SUPPORT.md`](B2B-SUPPORT.md).
- **Load the script from nose-app.com as written.** Do not combine, minify, inline, delay or copy it to your own server with an optimiser plugin: it finds NOSE from its own address and shows nothing otherwise.
- **Never serve a page that holds `purchases` from a shared cache** or CDN. It is one shopper's list.
- **Batch IDs are matched exactly**, letter case included.
- List every origin with NOSE: `www` and the bare name are different origins. A sandboxed iframe without `allow-same-origin` is refused.
- Do not add headers to requests for nose-app.com from a page-wide `fetch` wrapper.
- With a nonce-based `script-src` using `'strict-dynamic'`, put your nonce on the tag.

## 1. Load one pinned release

```html
<script src="https://nose-app.com/b2b/releases/1/nose-matches.js"
        integrity="sha384-THE-VALUE-FOR-RELEASE-1"
        crossorigin="anonymous" referrerpolicy="no-referrer" defer></script>
```

- **Take the version and the `integrity` value from
  [`docs/B2B-RELEASES.md`](B2B-RELEASES.md)** — the `nose-matches.js` column of
  that version's row. Never copy a hash from anywhere else.
- **A release never changes.** NOSE builds each one once, from one commit, and
  never writes it again; no NOSE deploy touches it. Your browser checks every
  byte against the `integrity` value and refuses anything else, so your page
  shows what you tested until you change the tag.
- **The stylesheet is pinned too.** The release links its own stylesheet,
  `.../b2b/releases/1/nose-matches.css`, inside the widget, and names that
  file's hash itself: you add no `<link>`.
- **`crossorigin="anonymous"` is required.** A browser checks the hash of a
  file from another origin only over CORS; without the attribute it blocks the
  script. The release is served with `Access-Control-Allow-Origin: *` and
  `Cross-Origin-Resource-Policy: cross-origin`, and without cookies.
- **`referrerpolicy="no-referrer"`** keeps your page's address — an order
  page's, say — out of the request. The widget sends its own requests with no
  referrer and no cookies, whatever your page's policy.
- One tag per page, however many `<nose-matches>` elements it holds. It may
  be `defer` or `async`; it must not be `type="module"`.
- **Moving to a new release** is your choice and your change: a new version
  has a new URL and a new hash in `docs/B2B-RELEASES.md`. The old one keeps
  being served.
- If the hash does not match, or the file cannot load, the browser runs
  nothing and the widget shows nothing; your page is otherwise unaffected.

## 2. Add NOSE to your Content-Security-Policy

The widget runs no inline script or style and no `eval`. If your pages send a
`Content-Security-Policy`, add these sources to the directives you already
have:

```
script-src   https://nose-app.com/b2b/releases/
style-src    https://nose-app.com/b2b/releases/
connect-src  https://nose-app.com/.netlify/functions/b2b-feed https://nose-app.com/.netlify/functions/b2b-vote https://nose-app.com/css/fonts/
```

A source ending in `/` allows only the paths under it, and one without allows
that one path: the widget can load its code and stylesheet, reach the feed
and the vote, and fetch NOSE's two fonts, and nothing else of NOSE's. A directive your policy does not
have falls back to `default-src`: add it with your `default-src` sources as
well as NOSE's - `style-src 'self' https://nose-app.com/b2b/releases/`, say -
or your own stylesheets stop loading. The widget loads no image or frame. With `look="nose"` its
two fonts (Fraunces and Hanken Grotesk) it fetches itself, each checked by its
hash and sent with no cookie and no referrer, so they come under `connect-src`,
not `font-src`; leave that path out and the widget shows Georgia and your
visitor's system sans-serif instead. Their names are the widget's own, so your
page's text never takes them. The profile in each card is drawn on a canvas.

- **The fonts path in `connect-src` is needed only for `look="nose"`.** With
  `look="native"` the widget fetches no font, so you may leave it out.
- **`display="discreet"` sends nothing before it is opened**: no feed, no
  stylesheet link and no font. Until then it is a button, styled by a
  constructable stylesheet (`new CSSStyleSheet()`) held inside the widget's
  script, so it needs no `<link>`, no inline `<style>` and no `style-src` source
  of its own. The widget sets its few colours and sizes through the CSSOM
  (`element.style.setProperty`), which a `style-src` without `'unsafe-inline'`
  allows. Once opened it asks for the same stylesheet and feed as an inline widget.

## 3. Place the element

```html
<nose-matches key="npk_YOUR_PUBLIC_KEY" mode="rail" category="flower"
              routes='["smoking","inhalation"]'
              consent="unknown" group="test"></nose-matches>
```

| Attribute | Value |
|---|---|
| `key` | Your store's **public** key: `npk_` and 64 characters. Not a secret — it names your store. A secret `nsk_` key here, or anything else, and the widget sends nothing and shows nothing. |
| `mode` | `rail` (the default): your in-stock batches of one category, closest to the shopper's palate first. `sold-out`: when the product the shopper buys most has no batch in stock, the batches closest to its last one. `vote`: on order history, "Was the flavor close?" for one product they bought. |
| `category` | `rail`: one of `flower`, `pre-roll`, `vape`, `concentrate`. The rail ranks that category and builds its palate from the shopper's purchases in it alone. |
| `routes` | `rail` and `sold-out`: JSON, the routes the shopper may buy, from `["smoking","inhalation"]`. Only batches whose `route` is in the list are shown. Required; the widget shows nothing without it. |
| `purchases` | JSON, the shopper's purchases from you: `[{"batchId":"…","day":"YYYY-MM-DD"}]`. **Only after consent** — step 4. |
| `consent` | `granted`, `denied` or `unknown` — your record of the shopper's answer. |
| `group` | `test` or `control`, for an A/B test — step 6. |
| `product` | `vote`: the `product_id` the vote is about. |
| `strings` | `default`, or `florida` for the Florida wording (aroma, orders, dispensary). Have your compliance counsel read it before you use it. |
| `theme` | `light` (the default): a cream panel with dark text. `dark`: NOSE's forest green with cream text, for a page that is dark itself. Applies to `look="nose"` only: in `look="native"` your page's own colours rule. |
| `look` | `nose` (the default): NOSE's own panel and two typefaces, exactly as before. `native`: your page's own font, text colour and size on a transparent ground, flat cards with a hairline, and no typeface fetched. Only the six aroma-family colours and the four match-band colours are NOSE's (on a dark page, the lighter band set is used). Applies to every mode. |
| `tailor` | `look="native"` only. `inherit` (the default): your page's custom properties are ignored. `tokens`: the widget reads four properties from your page, `--nose-accent`, `--nose-surface`, `--nose-radius` and `--nose-gap`, and nothing else. Allowed values: `--nose-accent` and `--nose-surface` a hex colour (`#rgb`, `#rrggbb`) or `rgb(r, g, b)`; `--nose-radius` `0px` to `24px`; `--nose-gap` `4px` to `24px`. A value outside the list is ignored. |
| `size` | `compact`: three rows (name, brand, THC, the match line and the profile on a small equalizer) with a button to show up to three more, six in all, and the method note behind a button. `full`: the full cards, with THC, and CBD where the catalog gives it (a missing THC figure is said, a missing CBD figure shows nothing). A compact row shows THC, and CBD only at 1% or above or when it is above THC. Default: `full` with `look="nose"`, `compact` with `look="native"`. Does not apply to `mode="vote"`. |
| `display` | `inline` (the default): the widget sits in the page as before. `discreet`: only a launcher shows, and the widget sends **no request of any kind** until the shopper opens it. Does not apply to `mode="vote"`. |
| `launcher` | `display="discreet"` only: `chip` (the default, a pill under your title), `strip` (a slim full-width button, the panel directly below), `link` (a text link, the panel below) or `corner` (a fixed button at the corner of the window, opening a side panel at 768px and wider and a bottom panel on a phone). |
| `feed` | For NOSE's demo only: a file on NOSE's own origin read in place of the feed. A file on any other origin and the widget shows nothing. Leave it out. |
| `demand` | `on`: under the rail, the widget asks the shopper whether to share their aroma mix with you, for your aroma demand page (below). Left out, or anything else: off, and nothing about the widget changes. Needs a release that has it. |

- **Looks and sizes.** With none of `look`, `tailor`, `size`, `display` and `launcher` the widget is exactly the one the earlier releases drew. `group="control"` and `consent="denied"` show no launcher either, and send nothing. With `display="discreet"` and `consent="unknown"`, the launcher shows first and the consent button appears in the opened panel; once open, the widget behaves as an inline one (purchases are ignored unless `consent="granted"`).
- **Colours in `look="native"`.** If your page's text, or a colour you offered with `tailor="tokens"`, would fall below WCAG AA contrast (4.5 for text, 3 for a button's fill or border), the widget moves it to the nearest colour that reaches it, keeping the hue, and writes one console line, once per page: `nose-matches: a colour was adjusted for contrast`.
- **Purchases**: one entry per purchase. `batchId` is the batch's ID exactly
  as your catalog lists it; `day` is the day of the purchase **in UTC**, as
  `YYYY-MM-DD`. Convert a local time first: a purchase at 9 pm in Florida is
  the next day in UTC. Purchases older than your store's window (12 months
  unless agreed otherwise) are not used, and a batch bought several times
  counts once.
- A batch whose lab report NOSE has not read, or could not read, is never
  scored or guessed: its card says "No terpene panel available for this
  batch", and it comes after the scored ones.
- Each card links to the batch's `product_url` from your catalog. The widget
  never adds to a cart.
- When it shows nothing because of a wrong attribute, a key it does not
  accept or a feed that did not come, it writes one line to the browser's
  console, once, without detail.

## 4. Purchases only after consent

Unless `consent` is `granted`, the widget ignores `purchases` entirely and
never reads it. But your page should not write the attribute at all until
then: render `purchases` into the page **only for a shopper who has said
yes**.

- `consent="unknown"`: the widget shows one button, "Sort by flavor using
  what I've bought here", and one sentence, "My purchases stay with this
  store." (`strings="florida"` has its own words). Pressing the button fires
  `nose:consent`. Your page records the answer — on your side; NOSE records
  nothing — and then sets `purchases` and `consent="granted"`, or re-renders
  the page with them.
- `consent="denied"`: the widget shows nothing, loads nothing — not even its
  stylesheet — and sends nothing.

```js
const widget = document.querySelector('nose-matches');
widget.addEventListener('nose:consent', async (e) => {
  await recordConsent(e.detail.consent);              // yours: e.detail is { consent: "granted" }
  widget.setAttribute('purchases', JSON.stringify(await loadPurchases()));   // yours
  widget.setAttribute('consent', 'granted');
});
```

### Aroma demand: a second question, off unless you turn it on

**Not switched on yet.** NOSE turns this on store by store; until then the
attribute gets a refusal and your page shows nothing.

With `demand="on"` (and `consent="granted"`, `mode="rail"`), the widget asks
"Share my aroma mix with this store?" under the matches. This is a separate
answer: a yes to `consent` is not a yes to this. After a yes, and only when
three or more batches make the palate, the shopper's browser sends NOSE six
aroma percentages and the IDs of the in-stock products that match, at most once
a week. NOSE adds them to your store's weekly totals and keeps no copy of any
one shopper's. "Stop sharing" is always there. The answer and the week last
sent stay in the shopper's browser as `nose-matches-demand`, on your origin.

- Add `https://nose-app.com/.netlify/functions/b2b-demand` to your
  `connect-src`.
- Read the totals at `https://nose-app.com/b2b/demand/` with your **view key**
  (`nvk_...`), which NOSE gives you. It opens that page and nothing else. Keep
  it private; never put it in a page.
- The same page has a **monthly report**: the last finished month's family mix,
  families to consider restocking, and the products that matched the most
  shoppers and few. It adds up weekly counts, so a shopper who shared in three
  weeks is counted three times.
- A week shows once it is over, and only with 10 or more shoppers. A shopper is
  one browser, counted once a week. These counts are **not verified**, as votes
  are not.
- Have your compliance counsel read the question's wording, the Florida one
  included, before you turn this on, and describe it in your own privacy notice.

## 5. The events

Each bubbles out of the element (`composed`, so a listener on `document` hears it too).

| Event | `detail` | When |
|---|---|---|
| `nose:consent` | `{ consent: "granted" }` | The shopper pressed the consent button. |
| `nose:palate-removed` | `{ batchId, removed }` | The shopper took a batch out of their palate. |
| `nose:palate-restored` | `{ batchId, removed }` | They put it back. |

`removed` is the whole list of batch IDs now out of the palate. The widget
keeps it in the browser (`nose-matches-removed`); keep it on your side too if
you want it to follow the shopper to another device.

### Counting the widget in your own analytics

Three more events exist so you can count widget activity in **your** analytics.
They are events on your page only: NOSE receives nothing new, and the widget
sends and stores nothing for them. **They exist only from the next release**:
releases 1 to 9 do not fire them (see [`B2B-RELEASES.md`](B2B-RELEASES.md)).

| Event | `detail` | When |
|---|---|---|
| `nose:shown` | `{ mode, count, scored }`, and `empty` when `count` is 0 | A rail or sold-out panel with at least one card, or the vote question, was rendered (rendered, not necessarily scrolled into view). `count` is the number of cards shown, **scored or not** (a card whose batch has no terpene panel counts); `scored` is how many of them have a score. A vote question is `count: 1, scored: 1`. A rail that shows only its empty message fires with `count: 0` and `empty: "history"` (nothing in the shopper's purchases to rank from) or `empty: "stock"` (nothing in stock to rank). A sold-out panel with only a message fires nothing. |
| `nose:opened` | `{ mode }` | The shopper opened a `display="discreet"` launcher, with `consent="granted"`. Each opening. |
| `nose:product-click` | `{ mode, productId, batchId, position }` | A card's product link was clicked: pointer, keyboard or middle button (not "open in new tab" from the right-click menu). `position` counts from 1. The link is never held back or delayed. |

- `productId` and `batchId` are your catalog's own. No score, band, palate or
  purchase is in any event, and there is no vote event: which way a shopper
  voted is not exposed to your page.
- Nothing fires with `group="control"`, with consent denied or not yet granted,
  or from a discreet widget that was never opened.
- **They describe only the test group.** Control shoppers see no widget, so
  these counts are not an outcome measure and cannot be compared across groups.
- If you record them, you are collecting new data about your shoppers: say so
  in your own privacy notice.
- Set `purchases` before, or together with, `consent="granted"` (as step 4's
  example does): a rail that is first drawn without them fires `count: 0`, and
  its later cards fire no second `nose:shown`.
- A vote question already answered in this browser still fires `nose:shown`.
  In a compact list `count` includes the rows not yet unfolded. A launcher
  opened before consent is not reported, even if consent is then given in it.
- `nose:shown` fires once per element per `mode`: an element whose `category`
  you change does not fire again, so use one element per category.
- An opening (`nose:opened`) is counted even if the panel then shows nothing.
- Keep your click listeners quick and do not hold the link: to send a count as
  the page is left, use `navigator.sendBeacon`.
- Add your listeners before the widget's script runs (on `document`, say), or a
  `nose:shown` can pass before you are listening.

## 6. The A/B test

Give each shopper a group and keep it: `group="test"` shows the widget,
`group="control"` shows nothing: the element loads nothing and sends nothing.
Your page's script tag is still there, so the browser still requests the
release from NOSE for a control shopper, as for anyone. Only the exact value
`control` does this: any other value (`Control`, a stray space, a typo), or no
`group` at all, behaves as `test`. Your page assigns the groups and keeps the
list; NOSE never learns who is in which.

## 7. Your catalog

The feed is built from your catalog: one CSV row per batch you list, in
[`docs/B2B-CATALOG-FORMAT.md`](B2B-CATALOG-FORMAT.md) — `product_id`,
`batch_id`, `category`, `route`, `name`, `brand`, `coa_url` (the link to that
batch's lab report), `in_stock`, `product_url`, `thc_percent`, `cbd_percent`.
Send the whole catalog from your **server**, with your secret key, whenever it
changes:

```bash
curl -sS -X POST https://nose-app.com/.netlify/functions/b2b-catalog \
  -H "Authorization: Bearer $NOSE_SECRET_KEY" \
  -H "Content-Type: text/csv; charset=utf-8" \
  --data-binary @catalog.csv
```

- The secret key (`nsk_`…) belongs on your server only — never in a page, a
  repository or a URL.
- The reply holds counts only: `received`, `upserted`, `markedOutOfStock`,
  and each `refused` row by number with every reason. The format document
  lists every answer (401, 413, 422, 503).
- To change stock alone, daily, from a register's export, send the shorter file in
  [`docs/B2B-INVENTORY-FORMAT.md`](B2B-INVENTORY-FORMAT.md).
- Batches you stop listing are kept, marked out of stock: a shopper's past
  purchases are usually sold out, and the widget still needs their profiles.
- NOSE then reads each listed batch's lab report once. A batch's card shows
  only what its own report says, never a guess from a strain name. A card with
  a match also shows the day the report says the batch was tested, "Test date
  unknown" when NOSE cannot read one, and "fresh" beside a recent test date.
  An older one has its date and no label (in releases published after 2026-12-22). Age never changes a match.

## If nothing shows

1. The browser's console: an integrity or CORS message means the tag is not
   the one in step 1 — copy the version and hash again. One line starting
   `nose-matches:` means an attribute, the key or the feed.
2. The CSP lines in step 2, in the policy your page actually sends.
3. Your page's origin must be one NOSE has on file for your store, exactly:
   `https`, the host, and a port if you use one.
4. `consent` and `group`: `denied` and `control` show nothing, by design.

Aroma and flavor only: nothing the widget shows is about effects, and the
match score is a hypothesis about flavor similarity that the votes exist to
test.
