# NOSE for dispensaries — onboarding a store

The order of a first installation, who does what, and what "done" means.
It does not repeat the other documents:

- [`B2B-INTEGRATION.md`](B2B-INTEGRATION.md): the technical installation guide (tag, CSP, element, consent, events).
- [`B2B-CATALOG-FORMAT.md`](B2B-CATALOG-FORMAT.md): the catalog CSV and its upload.
- [`B2B-INVENTORY-FORMAT.md`](B2B-INVENTORY-FORMAT.md): the daily stock file from the store's register.
- [`B2B-SUPPORT.md`](B2B-SUPPORT.md): troubleshooting, rollback, uninstall, support duties.
- [`B2B-PILOT-PLAN.md`](B2B-PILOT-PLAN.md): the pilot's measurement plan.

No installation on a real dispensary storefront has happened yet.

## 1. Questions to answer before agreeing to install

Any "no" on 1–4 stops the installation until it is solved.

1. Can the store add a `<script>` tag and a custom HTML element to its own pages? (A menu inside another company's iframe does not count.)
2. For a signed-in shopper, can the store's page get that shopper's purchases **with the batch ID of each**?
3. Is that batch ID the same text, letter for letter and in the same letter case, as the one in the store's catalog export?
4. Does each in-stock batch have a lasting `https` link to its own lab report?
5. Can the store's server (or a person) send the catalog CSV whenever it changes?
6. Does any caching or script-optimising layer sit between the store and the shopper?
7. Do the store's platform and its contracts allow a third-party script on these pages?

Ask for ten real rows early: five sales records with batch IDs and the matching five catalog rows with report links. Questions 2–4 are settled by data, not by description.

## 2. What is needed from the store

| Item | Used for |
|---|---|
| Every origin the widget will run on (`https://` and host; list `www` and bare names, and staging, separately) | The feed answers only listed origins |
| A sample catalog CSV in the NOSE format | Coverage report before anything is switched on |
| A named web developer | Tag, element, CSP, consent, purchases |
| A named person for the catalog job | Upload and refused rows |
| A secure way to hand over the secret key | The key is shown once |
| A test shopper account with past purchases, on a staging page if there is one | Acceptance |
| The storefront platform, its caching and optimiser plugins, and its CSP | Compatibility |
| Their compliance reviewer's answer on the wording | `strings` attribute and the pages around the widget |

Never ask for: shopper names, contact details, patient numbers, or an export of purchases for NOSE. Purchases stay on the store's side.

## 3. Steps

| # | Step | Who | Done when |
|---|---|---|---|
| 1 | Coverage report on the sample CSV: `node scripts/b2b-coverage.js catalog.csv --out b2b-out/<slug>` | NOSE | The store has seen how many batches get a profile and why the others do not |
| 2 | Agreement signed; pilot plan filled in | Both | Signed copies held outside this repository |
| 3 | `node scripts/b2b-store.js create <slug> --name "…" --origin https://…` | NOSE | Both keys printed once and handed over |
| 4 | Upload the full catalog | Store | The reply's `refused` list is empty or understood |
| 5 | `node scripts/b2b-read-catalog.js --store <slug>` | NOSE | Counts reviewed with the store |
| 6 | Compliance screenshots: `node scripts/b2b-compliance-kit.js` (see PARSER-HANDOFF §14) | NOSE, store reviews | Store's reviewer approves in writing |
| 7 | Page changes on staging: tag, element, CSP, consent, purchases | Store | Section 4 passes |
| 8 | Same on production, for the pilot's test group only | Store | Section 4 passes again |
| 9 | Daily catalog upload scheduled, or a daily inventory file with a catalog upload for each new batch; NOSE reads new batches after each | Both | One full day-to-day cycle observed |

**Step 5, a first catalog, is read by hand.** A scheduled run, once an hour, reads what is added after that, a few reports a run; it was seen to read an added batch on 2026-12-05. A new batch shows "No terpene panel available for this batch" until it is read. An upload, of the catalog or the daily inventory, is also the only thing that changes stock: if uploads stop, the widget keeps showing the last stock it was told about.

### Budtender mode: for staff at the counter

Works from step 5 on, with no change to the store's website. Staff open `https://nose-app.com/b2b/counter/`, enter the store's **public** key (`npk_…`, never the secret one) and bookmark the page. It asks a shopper up to three aroma questions and lists the closest in-stock products. It keeps and sends nothing about the shopper. After `rotate-keys --public` staff open it again with the new key.

## 4. Integration acceptance checklist

Run on the store's real page, on a real iPhone (Safari), a real Android phone (Chrome) and a desktop browser. Record date, device and release number.

- [ ] The tag names a version and `integrity` value copied from `B2B-RELEASES.md`, with `crossorigin="anonymous"`
- [ ] The served HTML still holds that exact tag (not combined, delayed, inlined or re-hosted)
- [ ] Browser console shows no CSP, integrity or CORS message and no `nose-matches:` line
- [ ] `consent="unknown"`: one button; no `purchases` in the page source
- [ ] `consent="denied"` and `group="control"`: nothing shown, no request to nose-app.com beyond the script itself
- [ ] After consent, the rail's "based on" list names purchases the test account really made
- [ ] No request to nose-app.com carries a batch ID, a date or anything about the account
- [ ] A second test account never sees the first account's purchases (check signed in, signed out, and after a cache warm-up)
- [ ] Sign-out removes the purchases from the page
- [ ] A product marked `in_stock=no` and re-uploaded is no longer offered after a reload (allow 60 seconds)
- [ ] The sold-out panel appears for a sold-out favourite
- [ ] A batch without a report says there is no panel, and shows no number
- [ ] Every product link opens the right product
- [ ] No sideways scroll at 360 px; text readable at 200% zoom; controls work by keyboard
- [ ] With `nose-app.com` blocked in the browser, the store's page still works normally
- [ ] The removal steps in `B2B-SUPPORT.md` have been tried once on staging
- [ ] One vote sent and seen by NOSE

## 5. Who handles what

| NOSE | Dispensary |
|---|---|
| Releases, feed, upload endpoint, vote store | Its pages, tag, element and CSP |
| Store record and keys | Keeping the secret key on its server; telling NOSE if it leaks |
| Reading lab reports into profiles | Correct report links and batch IDs |
| Refusal reasons for catalog rows and reports | Fixing catalog data and sending it on time |
| Widget defects | Consent, and rendering only the signed-in shopper's purchases |
| NOSE's availability and its hosting account | Caching rules and script optimisers |
| NOSE's privacy page | Its own privacy notice, and compliance review of what its pages show |
| Pilot report | A/B group assignment and the end-of-pilot export |
