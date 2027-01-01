# Open items

What is known and not yet done, moved here from PARSER-HANDOFF.md on 2026-11-14 (M7), unchanged: §13's and §14's Still open lists, then §14's Later. A closed item comes off this file in the same commit that closes it.

## Reports from the St. Petersburg stores: what is left (2026-11-24)

A local read of 26 reports from five stores refused 12; the fixes and the
first three fixtures are in PARSER-HANDOFF.md §11, "Twelve refused reports, three
faults". The PDFs are in `coa-crawl-out\` (git-ignored); only `01`, `08` and
`19` became fixtures then (`MTL-FLW-008`, `MTL-AIO-001`, `TLL-FLW-001`), and
`06` on 2026-11-25 (`MTL-FLW-011`); `02`, `07`, `09`, `10`, `16`-`18` and `20` print the same layouts and now read.

- **Up to date, 2026-11-25.** `main` and `live` took Method's full panel as
  `86c6e9a`; reparse run #28 wrote the one correction still waiting (78
  documents, 77 unchanged), so no real reparse is owed.
- **Live, reparsed.** On `main` as `9518bc8` (CI, promote and live-check
  green), and `8afafcd` since (the flower class rule and `MTL-FLW-009`, `-010`;
  CI green, its dry run 75 unchanged, no real reparse run); reparse run #27 at
  the first, 2026-11-24: 75 documents, 75
  unchanged, 0 failed - the archive then held no Method six-page or TerpLife
  report of these kinds (the three live scans of 2026-11-24 added one of each
  since: Georgia Runtz, Happily Ever After, Bloobry), so it proved only that no
  other reading moved. The live
  check, 2026-11-24 (owner's override of the labs' robots.txt, one page at a
  time): seven reports never read before, through `read-report.js` - four
  Method from Surterra (Happily Ever After, a six-page flower with the two-up
  panel; Georgia Runtz, flower; Jupiter Leo, an all-in-one; Hot Mess, a
  cartridge) and three TerpLife from Sanctuary (Bloobry, Gelonade, Witch
  Doctor). All accepted, route `forward`, no warning, no novelty: Method at
  94.6-96.9% of its printed total, TerpLife at 100.01-100.02%. Every row
  matched the PDF read from its own geometry, not through the parser. Two
  became fixtures the same day: `MTL-FLW-009` (Happily Ever After: the
  six-page flower, the only fixture pinning moisture through the panel cut)
  and `MTL-FLW-010` (Georgia Runtz, with the class rule below). The other five
  are not - their layouts are pinned. All seven PDFs and their links are in
  `coa-crawl-out` (git-ignored) as `new-01` to `new-07` and `new-links.txt`.
- **Method's autumn 2026 reports: strain, batch and lab ID are null** (their
  labels are printed apart from their values, as on `Method_DulceDeUva_flower`).
  The finish day is read since 2026-11-24 from the director's sign-off (the date
  drawn before a bare "Lab Director"); the assistant director's block, a title
  over three lines, is not read, so a report signed by one is still undated;
  `MTL-FLW-011` prints it (2026-11-25), so a rule now has a fixture to pin it.
- **Method's older six-page layout is still read from the top ten.** The full
  panel of the autumn 2026 reports is read since 2026-11-25 (§6). A June 2026
  six-page report (read `10`, a concentrate) prints its panel without an LOQ
  column, with "ND" and "< LOQ" as markers: its top ten stands. No fixture has
  that panel.
- **Trulieve's kief reads as flower** (a Modern Canna report whose
  "Sample Matrix: Kief" sits over "Testing Matrix: Usable Whole Flower
  Marijuana"; the flower rule matches the second). Recorded, not changed: no
  fixture and none of 1,773 saved reports mentions kief, and the report's own
  testing matrix says flower. `Matrix:\s*Kief\b` as a concentrate word would
  fix it if a second report shows up.
- **A refusal sentence that says more than it knows.** A stray figure above a
  colon "Total Terpenes:" with no total printed anywhere (made up, not seen)
  is joined as the total and then refused for adding up to "more than the
  total this report prints". It fails closed; only the wording is off.
- **TerpLife's moisture** is still unread (§9): `TLL-FLW-001` prints 13.1 and
  reads null.
- **A water activity at its action level now prints (live since 2026-11-24,
  `f7ccd05`); one shape is a risk.** A
  table that printed its limit twice and no result would read as the limit: the
  reader wants the same level (0.65 or 0.85) exactly twice, only known limit
  cells beside it and a Pass, and no report on disk prints that shape. Moisture
  at its own limit (15) still reads null.
- **Decided 2026-11-24, the owner having handed the open items over, and left
  as they are:** kief (one report), the refusal sentence on a made-up shape, TerpLife's
  moisture (no unit marker declares its table).

## Reports from The Flowery's site: what is left (2026-11-23)

The loop is done: 27 reports joined from theflowery.co between 2026-11-20 and
2026-11-23, the corpus is 100 (97 accepted), and the record is 13-records,
"Reports from The Flowery's site become fixtures, from 73 to 100, and a new
lab". What remains:

- **Deployed and reparsed.** All four batches are live (`b642c8e`,
  `7c05f71`, `3be629e`, `b11353c`; CI, promote and live-check green), each
  pushed after a dry run. The real `reparse.js` ran once at the end, at the
  owner's word: run #26, parser `b11353c`, 2026-11-24 (UTC), 75 documents,
  73 unchanged, 2 values changed (ACT's Purple Brulee gained its farnesene,
  0.2284, total unchanged - the scan behind `KF2025`; ACT's Apple Burst now
  reads `multicolumn`, values unchanged), 0 accepted to rejected, 0 rejected
  to accepted, 0 failed. Nothing is left to deploy from this loop.
- **Where things are**, outside the repo: `C:\Users\chris\Documents\flowery-coas\`
  - `pdf/<S3 id>.pdf` as downloaded (never edited), `text/`, `inventory.tsv`
  (1,807 rows: URL, SHA-256, lab, class, strain, batch, dates, the parser's
  reading, duplicates), `tools/` (the scripts, and the hand readings in
  `tools/hand/`). Never commit the inventory or a PDF not chosen. 34 of the
  files are ZIP archives under a `.pdf` name: left unopened, never run.
- **The site route**, if more are wanted: the age gate passed in Chrome with
  the owner's permission (robots.txt keeps crawlers off `/age-gate` itself);
  the terms are for Florida patients, which the owner read. The catalog is the
  site's own `/api/platform/products?page_size=150`; older products only from
  their pages, crawled in the browser (`tools/crawl-slugs.txt`, results in
  that tab's `localStorage` key `__crawl_results`). PDFs sit on Salve's public
  S3 bucket: fetch by name, never enumerate ids - it holds other
  dispensaries' files. One request at a time, a generic user agent.
- **About 1,730 reports remain**, all Kaycha or Modern Canna except one
  CTND (a second Persy Sauce, left as adding nothing), mostly templates the
  corpus has. No Method, ACS or TerpLife report is on the site.
- **A late-July 2026 Kaycha report says its arithmetic does not close**
  (`KAY-PRR-002` 110.1%, `KAY-AIO-007` 102.8%). Under the lab's rule for those
  weeks - the total counts only the quantified rows - it does close. The
  warning is literally true; a sentence for this case is its own change. Since
  2026-11-25 Method's panel sets its J rows aside from that comparison (§6);
  doing the same for Kaycha would end this warning, and was left for its own
  change (the owner's word, that day).
- **Known and left in the parser**: a Kaycha row with a blank LOD cell is lost
  by the multicolumn reader (12837, a 2023 pre-roll, farnesene 0.011); lining
  short rows up from the right fixed it and cost five mutation verdicts, so it
  was reverted. 11315 (Kaycha 2023 flower) is refused correctly - its own rows
  add up to 76.5% of its printed total - but the sentence says the table "was
  not read completely". CTND's moisture ("Moisture / 15 % / 11.8 %", limit
  then result, both in range) reads null on purpose, and its "Cultivar(s):",
  "Batch No.:" and "Sample ID:" labels are not read.
- **`archive-wiring-test`'s "both writes hang" check** failed on this PC on
  2026-11-20 whenever `parse-coa.js` differed from the last commit (about
  2,900 ms against 2,400), and on 2026-11-23 the same tree passed it and all
  the gates: it tracks the state of this PC, not the code. Cause not found.
  Watch it in the gates; CI runs Linux.

## §13, the archive and the app: still open

- **A bare `node test/match-golden-make.js` no longer reproduces
  `match-golden.json`** (found 2026-12-01, records "Tests run the app's code
  instead of copies cut from its text"). The file holds the profiles of the
  56 accepted fixtures of its day; today's corpus reads 103, so a bare run
  writes 47 more and every pair, palate and band that follows. `match-test`
  reads the profiles from the file and passes. The cost: the next
  `--why` regeneration, for a change meant to move scores, also adds those
  47 profiles, and its diff mixes the two. Before that change, regenerate
  once with `--why "the fixtures added since <date>"` in a commit of its
  own, so the maths change's diff shows only the maths.

- **A scan made while the database is down is neither kept nor refused** (since
  2026-12-14): the database answers nothing, so no PDF is written either - the
  report is kept when someone scans it again (before, its PDF was written for
  backfill, past the cap and past a removal). A PDF in Blobs with no document
  row is now only one left from before, or one a removal could not delete (it
  is withheld, so `remove-document.js` finishes it), or the narrow case of a
  scan whose database answer came just before a removal and whose PDF write
  landed just after (`archive-health.js` lists it, `remove-document.js
  <fingerprint>` deletes it).
- **The cap bounds a day, not the total.** At 100 new documents a day, the
  worst a day can add is about 25.6 MB of text to the database (256KB each;
  the free plan's 500 MB would have lasted about 19 such days; Pro, since
  2026-11-15, includes more - read the project's Usage page for the figure) and 1.2 GB of PDFs to
  Blobs (12 MB each). It is one number in a migration; change it with a new
  one.
- **The privacy page dates the fourth change "October 2026"**, the month,
  because the deploy day was not known when it was committed; it went live on
  2026-10-03 (US Eastern). Its sitemap `lastmod` (2026-07-20) predates every
  change on the page, the three sentences of 2026-10-03 included.
- **`remove-document.js` has not run on the real archive** - nothing needed
  taking out on 2026-10-03. Its PDF delete is the `pdf-store.remove()` that
  `remove-copies.js` used for real on 2026-10-02; its transaction, the
  withheld rows and a rescan refused afterwards have run only on PGlite and a
  local PostgreSQL 16, so its first real removal is worth a `keep-rule.js`
  and an `archive-health.js` after it.

- **The one copy stored, #449, was removed on 2026-10-02** (above, "the
  cleanup"); the archive holds no copies. Probe 3 found
  no lab whose text changes between downloads (Kaycha, ACS and Modern Canna
  serve the same file each time), so after the fix the privacy page's "We do
  not count how many times a report is fetched" holds for every lab seen,
  apart from #449 and a PDF kept while the database was down. A lab found
  later whose text changes per download would be kept once per download -
  `duplicates.js` lists it under "same lab and lab ID, different texts".
- **The static preview is not in this repo**, and cannot be: `build.sh` fails
any `.html` with inline script. The guards check only what the build sees; a
preview kept elsewhere needs `node scripts/check-published.js <file>` and
`node scripts/check-trust.mjs <file>` run on it - it may still carry the old
promise that NOSE keeps nothing.
- **The static preview keeps its own copy of the maths** (it is not in this
  repo, §13 above). `match-test.js` cannot see it; a preview built after
  today should load `js/match-math.<hash>.js` rather than carry a copy. Its
  copy predates `shownScore()`, so until it is rebuilt that way it rounds.
- **The card's word joiner after the en dash** (above, "Water activity against
  ASTM D8197") was watched in Chromium only, not Safari or Firefox. UAX #14
  says how WJ and an en dash behave, but the page read gave its class
  descriptions, not the rule lines themselves (LB11, LB21): the fetch stopped
  before its section 6.
- **Method's sign-off is a UTC day** (above, "When the lab finished"): a
  report signed after 8 PM Eastern carries the next day as its `testedOn`.
  Nothing on the 8 fixtures does. Converting it would mean guessing the
  lab's zone from its own document, so it is read as printed.
- **`testedOn` has a row for five labs, each from fixtures.** A new lab, or
  a new layout of a known one, gets one only with a fixture and
  `test/date-probe.js` - until then its batches are dated by harvest or
  report day, if it prints one the parser reads, or listed as undated.
  TerpLife's finish day is in `report_on`, not `tested_on`, by choice: a
  question about when labs finished reads `coalesce(tested_on, report_on)`.
- **The widget's test-date line reaches no store until a new release is
  published**, and the pictures on /dispensaries/ predate it (2026-12-22).
- **The date row's note was watched in Chromium only**, at 1280 and 390 px.
  Its normal weight comes from the element's `style` property, which MDN
  says `style-src` does not block; Safari and Firefox have not been looked
  at.
- **Rotating the phone after the camera starts leaves the scanner reading
  part of the frame** (13-records, "The camera works on the owner's iPhone",
  2026-11-17): the library measures the video once, when it starts playing;
  the box, and the video with it, changes size when the phone turns. Pressing
  "Restart camera" measures again. Not seen; follows from the library's code.
- **The camera picture the page now draws has not been seen on the owner's
  iPhone** (13-records, "The camera picture drawn by the page, and a new
  sharing card", 2027-01-01). No browser in the gates paints a camera as that
  phone does. Look for three things: it fills the square, it is upright, and a
  code still reads. If it is wrong, start from a screenshot: what the canvas
  shows is what the camera's frames hold.
- **How `novelty` was verified, 2026-09-23.** No npm here: the gates ran on
pdfjs-dist 5.7.284 standing in for unpdf (56/3, 56/0, clean, 4.124/0.944 on the
untouched branch first), PGlite's API over a throwaway Postgres 16 cluster, and
`build.sh` with the committed html5-qrcode served in place of the jsdelivr
download. Then in the Codespace on the real packages: ALL GATES GREEN, and the
real archive as recorded above.
- `pdf-store.read()` asks Blobs for `getWithMetadata`, which only a stand-in
has answered so far; the first `reparse.js --reextract --dry-run`, backfill or
export in the Codespace is its first real proof.
- The seed and the re-run tools run from the Codespace: this cloud workspace
cannot reach npm, Supabase or Netlify. Offline, `@netlify/blobs` is a stand-in
built from its published types (v10: `set` returns `{ modified }`, and
`onlyIfNew` answers a 412 with `modified: false` rather than throwing).
- The terms page's "Before launch" box still lists the operating entity's
address (its name is on the page since 2026-12-29), a governing-law clause, an effective date, and a lawyer's
review.
- **The stored address keeps a link's path.** Only what follows "?" (and "#")
is dropped, so a one-off link that carries a code in its path keeps it. "The
store holds nothing about the person who scanned" relies on that being rare:
a jar's QR code is printed for the batch, not the buyer.
- **The schema still describes itself as holding nothing that identifies a
person** - the header of `20260922180000_nose_archive.sql` and its `COMMENT ON
SCHEMA nose`. An applied migration is not edited; a later one can restate the
schema comment if wanted.
- **The word buttons were watched in Chromium only**, at 1280 and 390 px:
  their wrapping, the tick and the status line. Safari and Firefox have not
  been looked at, nor a screen reader's reading of the note.
- **The rebuilt reading pages have not been seen in real desktop Safari, nor
  read by a screen reader.** Chromium, Firefox, Playwright's WebKit, the
  owner's iPhone and a keyboard pass have been (13-records, "The reading pages
  after the rebuild"). Playwright's WebKit on Windows draws Fraunces wrongly,
  so it cannot stand in for Safari's look.
- **The Codespace's Netlify token expires about 2027-02-12** (made
  2026-11-14, 90 days). `archive-health` and `reparse --reextract` then fail
  with a 401: make a new personal access token in Netlify (User settings,
  Applications) and update the repository's Codespaces secret
  `NETLIFY_AUTH_TOKEN`, then restart the Codespace.
- **The weekly live check stops after 60 days without repository activity.**
  GitHub switches off a scheduled workflow in a public repository then, and
  emails the owner first; "Enable workflow" under Actions turns it back on.
  Not read from GitHub's page in this session: confirm the wording there.
- **A push that changes `.github/workflows/` may stop promote** (above,
  "Every gate on every push"). GitHub's token takes no `workflows`
  permission - the workflow syntax page lists none - and two reports show
  GitHub refusing a push by an app's token that brings in a change to a
  workflow file: "refusing to allow a GitHub App to create or update workflow
  `.github/workflows/release.yml` without `workflows` permission" (Panther's
  help centre, "When trying to sync panther-analysis, I see the Github error
  'Failed to push some refs'"), and a MongoDB ticket of 2026-09-03, PYTHON-6076,
  fixed by giving its token that permission (both read 2026-10-15). GitHub's
  own pages do not say which pushes it checks. Making `live` at `4a6e081`,
  the commit that adds the workflow, was accepted on 2026-10-16 (above,
  "Live"); moving `live` forward across a later change to it has not been
  tried. If promote fails that way, the
  site stays where it was; after a green run, move `live` by hand from the
  Codespace - `git fetch origin`, then `git push origin origin/main:live` -
  a fast-forward the ruleset allows. A token that can do it is a secret,
  which this workflow has none of: its own prompt.
- **That Netlify hears a push made by GitHub's token is seen, not
  documented.** GitHub's pages say such a push starts no workflow run, and
  nothing about other apps; on 2026-10-16 Netlify deployed `live` by itself
  after promote moved it (above, "Live ... step 5"). If a later green run
  moves `live` and no deploy follows, that has changed: Deploys → Trigger
  deploy → Deploy project builds `live` by hand meanwhile.
- **The actions are pinned to commits, and Dependabot proposes newer ones**
  since 2026-11-14 (`.github/dependabot.yml`: weekly, npm and
  github-actions). A pull request of its that moves a pin changes the
  workflow file, so the promote item above applies to it. Whether Dependabot
  alerts are switched on is a repository setting nobody has confirmed:
  Settings, then Code security.
- **The fixed 500 has not been seen live.** Offline, two forced throws give
  it (above, "coa.js in the current format"); live, nothing is known to
  throw, and making one would mean shipping a fault. The `null` curl shows
  the 400 live.
- **Two time limits are left, one per library folder.** `lib/archive.js`'s
  `bounded(work, ms, label)` is CommonJS and puts its label in the message
  the archive logs ("pdf write timed out after ...ms"); `netlify/lib/http.js`'s
  `within(promise, ms)` is an ES module, and its message reaches no reply or
  log. M3 named only the two `within()` copies; one helper for both needs the
  folders merged, which is its own prompt (above, "One set of server
  helpers").
- **Three body readers are not `readJsonBody`, on purpose.** `coa.js` reads
  an empty body as `{}` and answers with its own sentence; `palate-sync.js`
  allows 262144 characters and answers 413 with a message; `b2b-catalog.js`
  counts bytes while reading and never holds more than 4 MB. Each has its own
  replies, so none was moved; the one-copy check in
  `test/archive-wiring-test.js` looks for a second `function readJsonBody`.
- **The 60s Netlify gives a synchronous function is not used.** NOSE's own
  10s budget, the chain's 8s and the archive's 2s stay as they were; using
  more is its own decision, and the documented limit is now the one that
  applies to `coa.js` (above, "Comments that match the code").
- **The first confirmation email went to junk** (2026-11-16, the owner's
  second address; 13-records, "A sign-up tested on the live site"). SPF, DKIM
  and DMARC (`p=none`) are in place, and since the same day the email's
  link points at nose-app.com, not Supabase ("Email links that come to
  NOSE"). Whether that is enough is not known: the sending domain is days
  old, and a mail provider's trust in one grows with mail that is opened.
  The reset email with the new link arrived in the **inbox** on 2026-11-16
  and its link set a new password (the owner's test). A sign-up
  email with the new link followed the same day: its link opened the
  confirmation page and the button confirmed the address (the owner's test).
  It landed in the inbox too. Both links are proven; what
  stays open is only whether mail keeps reaching the inbox as more is sent.
- **Since 2026-11-16 the login emails no longer show Supabase the clicker's
  IP address** (13-records, "Email links that come to NOSE"): the two
  templates link to this site. It holds only while the templates do: "Reset
  template" in the dashboard, or a new template (invite, magic link, email
  change - none is used), puts Supabase's own link back, and the privacy
  page would then be wrong.
- **A reset by six-digit code is not yet seen live.** A sign-up by code was
  (the owner, 2026-12-08), so `/verify` with type `signup` is right. Not seen
  either: an email with the new subject (13-records, "The emails lead with the
  code").
- **`sign-in-e2e-test.mjs` has not run against a real staging site** (13-records,
  "Signing in, tested in a browser"): only against the local stand-in, which is
  not Supabase. The staging site must be a Netlify site of its own.
- **Two real scans have no PDF** (documents #3 and #184, found 2026-11-19 by
  `export-candidate.js --real`): kept before PDFs were, or their PDF write
  failed. Neither can be checked by hand or become a fixture unless its jar
  is scanned again.
- **`export-candidate.js --real` would export the first 14 again.** It skips
  a scan only when its `candidate-<first 8>` files exist, and those 14 now
  live in `test/fixtures/pdf/` under their fixture names. Each fixture PDF is
  byte for byte its archived document (same SHA-256), so skipping a document
  whose fingerprint matches a fixture PDF would end it. Until then, ignore a
  candidate whose first 8 match a fixture's SHA-256.
- **Modern Canna's water activity is never read** (13-records, "The first 14
  real scans become fixtures"). `parse-coa.js` leaves the "Activity of Water
  (Aw)" row alone on purpose: an older template printed the figure three
  lines after the label, behind an SOP row, and matching the label read the
  dilution, 1. The November 2026 template prints the figure first (0.54 on
  `MCL-FLW-006`, 0.51 on `MCL-FLW-007`), but its detection limits (0.040)
  pass the same range check, so reading it takes a change of its own; until
  then null, honestly "not read".
- **The mutation harness's `cosmetic/pageNumbers` silently changes ten
  fixtures** (found 2026-11-19, seven then; `KAY-LRS-010`, `KAY-LRS-011` and
  `MCL-FLW-008` joined 2026-11-20; §9 had them down as `shuffleValues`): a
  page-number line moves one value - `KAY-LRS-006` limonene 1.22 to 0.02,
  `KAY-CAR-001` terpineol and alpha-pinene to 0, nerolidol on `KAY-FLW-001`
  and `Kush_Creek`, and three more. The same on the parser before that day.
  The mutation copies a real fault: "1 of 6" was once read as a terpene
  value.

---

- **`b2b-vote` has no edge rate limit** (since 2026-11-15, "Five rate limits on
  Netlify Pro"): a pinned release calls it at `/.netlify/functions/b2b-vote`
  and never changes, and a rule needs a path of its own; its per-store daily
  cap stays its guard (security audit item 8). A flood from many addresses
  passes any per-address rule, and a shared address can reach a limit.

- **`auth-reset`, `auth-reset-finish` and `auth-confirm` have no edge rate
  limit** (security audit item 9, the part left): Pro's five rules are in
  use.
- **`js/account` after 2026-12-14:** the sign-in branch that waits for
  "email-not-confirmed" and the reset page's Supabase-session path are
  never fed by the server now; the confirm page shows its own sentence, not
  the server's, when a link is answered rate-limited.
- **An ACS scan is not saved to the archive** (2026-12-02, record "ACS's portal gets a longer fetch budget"):
  ACS's host now has 15 s to send its report, but the archive's deadline is 9 s
  from the handler's start (`ARCHIVE_DEADLINE_MS`), so a scan that took longer
  than that is read and answered but not archived. Decide whether the archive's
  limit should move for ACS.

## §14, dispensary integration: still open

- **The pilot agreement (B2.1) waits for the rest of the Terms page (B1).** The
  pilot is 3 months at 50% off, then the chain decides (owner, 2026-12-28,
  "The sales kit" below); this replaces the "no fee" given 2026-11-15. Chris
  Carreon signs for NOSE. Florida approved NOSE LLC (2026-12-29) and the
  Terms page names it; B1 still needs a governing law and an effective
  date. No address is published for now: contact is by email (owner,
  2026-12-29). The draft goes to counsel and never into this public
  repository.
- **For counsel, with the Terms review** (owner, 2026-12-29): confirm
  Florida as the governing law before the page names one, and whether the
  copyright in `LICENSE` should move from Chris Carreon to NOSE LLC. The
  paid-plans wording stays as it is until that review.

- `scripts/download-twice.js` keeps its own looser fetch loop. Moving it onto
  `lib/fetch-report.js` would change what it reports (redirects re-checked,
  8 s for a link it waits 30 s for today), so it waits for its own prompt.
- A lab NOSE does not know reads as refused or "(lab not recognised)". The
  by-lab table is the list of labs a fixture would help most (§10). A
  coverage figure is today's parser's, and moves when the parser does.
- A batch sold as several products is listed once (above). Prompt 2 kept the
  key (store_id, batch_id) as asked. If a pilot shows dispensaries need one
  batch under several product IDs, the key changes in a new migration -
  cheapest while no real store's data is in the tables (B2B has been switched
  on since 2026-10-09).
- No command changes a store's window or guardrail after `create`, or removes
  an origin. A later prompt adds one if the pilot needs it.
- `rotate-keys --public` breaks the store's page until the page carries the
  new key: there is no overlap, because the partial index allows one working
  key of each kind. A change of public key without a gap needs its own
  prompt.
- `batch_reads` keeps no parser version, so a stored reading does not say
  which parser read it; `--reread` reads everything again. The reading-source
  migration (2026-10-08) added the link a reading came from, not the parser;
  instead the reader refuses to write while the parser's files have
  uncommitted changes. A column for the version is a new migration.
- **A row refused on upload is kept nowhere**: the reply is its only record,
  and `--store` says so rather than listing it.
- **Batch IDs are matched exactly from one upload to the next**, while a
  repeat within one file is found ignoring letter case. A `batch_id` whose
  case changes between two exports becomes a new batch, and the old one is
  marked out of stock (kept, with its reading).
- **`list_position` is the row in the latest file**: removing a line moves
  every row after it up one. Only the order is used (Prompt 5's ties).
- **A link that never answers is fetched on every run**, one second after the
  last request, until the store changes it; `--limit` bounds a run.
- The upload takes 4 MB, under Netlify's buffered limit; the coverage script
  reads files of up to 20 MB from disk. A catalog between the two can be
  reported on but not uploaded.
- The secret key reaches the dispensary however the owner hands it over:
  NOSE prints it once and has no channel of its own for it.
- `NOSE_B2B_DB_URL` and `B2B_ENABLED=1` are in Netlify's Production context
  since 2026-10-09 (above, "Privacy page, then switch on", step 4);
  `NOSE_B2B_DB_URL` is a Codespaces secret as well.
- **Settled 2026-10-09: the vote goes by `fetch`, not `sendBeacon`**
  (above, "Pinned releases"). A beacon from a page served with
  `Referrer-Policy: no-referrer` or `same-origin` carries `Origin: null`
  where a browser follows the standard, which the origin rule refuses; it
  carries the site's cookies (credentials `include`); and from an order page
  served with `unsafe-url` or `no-referrer-when-downgrade` it carried the
  page's whole address to NOSE. The vote is now `fetch(..., { method: 'POST',
  mode: 'cors', credentials: 'omit', referrerPolicy: 'no-referrer',
  keepalive: true, body })`: a string body, so still a simple request with no
  preflight, the store's origin always sent, no cookie, no referrer.
- **The feed is cached up to 60 seconds**, by browsers and by Netlify, apart
  for each origin: a catalog upload, a revoked key or a deleted store shows
  within the minute, a deploy at once. Nothing purges it by hand.
- **The cap is counted, not locked**: the day is counted before a vote is
  kept and again after, 16 listings a vote, and a vote that finds the day
  over its cap takes itself back out (14-records, "The dispensary code read
  against the privacy page", 2026-11-16). Two that land together may both
  go, leaving the day one short; never over. Which store reached it is not
  logged ("Logs", above). `B2B_VOTE_DAILY_CAP`, like every variable, changes
  only with a new deploy (the pilot report has read the cap in force since
  2026-12-14).
- **Netlify's request logs record the address and time of every feed and vote
  request**, and the feed's address names the store's public key. NOSE copies
  nothing from them. A vote's key ends in random bytes, so the store's listing
  gives no order to set against those logs; Blobs may keep its own write
  times, which nothing of ours reads (§13, "The PDF half"). The privacy page
  says all of it since 2026-10-09 (`#dispensaries`), and two things more: on
  a day with very few votes a vote can still be matched with its request, and
  a feed request - made only after a yes - shows that someone at that address
  said yes on that store's site (above, "Privacy page, then switch on").
- **A batch in the feed carries its catalog `name` and `brand`**, and the
  widget shows them as the store wrote them; Prompt 5's ranking reads
  neither. A product voted on is named by its `product_id` alone. A store's
  own product names can hold words NOSE's strings never would - a "Cured
  Resin" - and `b2b-strings-test` reads NOSE's words,
  not a catalog's: the store's names are the store's to clear. The compliance
  kit lists them apart, as they render, since 2026-10-13.
- **Suggestions across forms stay off** (Prompt 6, "The widget"): the rail's
  palate is made of the purchases in its own category, looked up in the feed,
  and its basis line names the category. Prompt 5's `palateFrom()` takes no
  category, so a rail across forms ("vapes for a flower palate", labelled, as
  the plan keeps it for after the pilot) is the widget's choice of purchases
  and one more string, and needs its own prompt.
- **Purchase days are UTC days**, as `docs/B2B-INTEGRATION.md` tells a
  store's developer since 2026-10-09. A page that hands local days anyway
  moves a purchase near midnight by one day - one day at the window's edge.
  `today` comes from the device's clock when a call is handed none, and a
  clock that is wrong moves the window by its error: the feed carries no date.
- **A guardrail half with figures missing keeps batches out.** A store that
  sets CBD's half while leaving `cbd_percent` empty on some batches sees those
  batches left out of every list, and a shopper whose basis has no CBD figure
  gets an empty list. That is the fail-closed reading of "within
  this many points of the median"; the coverage report does not yet count
  missing THC or CBD figures, which would show a store the cost before it sets
  one.
- **In Node the engine needs this repo's layout**: `js/b2b-rank.<hash>.js` takes
  its maths through `../scripts/lib/match.js`. Decided with Prompt 7
  (2026-10-09): a release is a browser file - in Node its maths file takes
  `module.exports` and the engine then asks for `../scripts/lib/match.js` - so
  campaign palates on a dispensary's server ("Later") carry this repo's files,
  at a pinned commit, until their own prompt says otherwise.
- **The load-order rules compare line numbers.** For js/nose, js/b2b-rank,
  and since Prompt 6 js/aroma-bar and js/b2b-widget, two scripts on one line
  fail the build, and an `async` script would pass it and still run out of
  order. No page does either today.
- **Settled 2026-11-17: the no-panel sentence stays** "No terpene panel
  available for this batch" (s14, "The widget"), not the prompt's "No terpene
  panel on this batch's report": the owner agreed it is true whether the
  batch has no report, a report NOSE could not fetch or read, or one with no
  panel, blames neither store nor lab, matches its two sibling strings, and
  changing it would need a new release and compliance kit.
- **The Florida variant is NOSE's reading of 64ER25-6**, not counsel's.
  Whether the rule reaches a vendor's widget, and whether words like
  "palate" or a store's flavor-named products count, is for the
  Florida cannabis-regulatory attorney the plan books. The compliance kit
  renders the variant for the Department since 2026-10-13; counsel's review
  is still to come.
- **Two attributes and one event more than the prompt named**: `strings`
  and `feed`, and `nose:palate-restored`, documented with the rest in
  `docs/B2B-INTEGRATION.md` since 2026-10-09.
- **The widget keeps two lists in the shopper's browser**, in storage on the
  store's own origin: the batches taken out of the palate
  (`nose-matches-removed`) and the products voted on (`nose-matches-voted`).
  Neither reaches NOSE; the privacy page says they exist, and that clearing the
  site's data in the browser clears them (since 2026-10-09). The vote is once per product per
  browser, so one shopper on two devices can vote twice.
- **The widget names its stylesheet's built file**, written in by `build.sh`,
  and reads NOSE's origin from `document.currentScript`. A pinned release
  carries its own stylesheet and names it, with its hash, and stays a
  classic script (above, "Pinned releases"); the integration guide says not
  to load it as a module.
- **The demo page is live at `/b2b/demo/`**: static, noindex, linked only
  from /dispensaries/ (its pitch view, since 2026-11-15), its feed a file.
  Its votes reach the production b2b-vote, which refuses the made-up key as
  no store's. Its test store is rewritten by `node scripts/b2b-demo-feed.js`
  after a parser change moves a fixture's reading - the widget test fails
  until it is.
- **At most 12 cards** on the rail and the sold-out panel, a constant in the
  widget; the rest of the menu is the store's page. The basis counts every
  purchase it does not use and names only those of the category with no
  panel.
- **The feed and the vote are not versioned.** A release pins the widget's
  code, not what it reads: a change to `b2b-feed`'s fields or to what
  `b2b-vote` accepts changes every pinned page. `b2b-endpoints-test` pins
  both shapes; a change a released widget would not understand needs its own
  prompt - fields added, never renamed or removed, or a new endpoint.
- **Nothing withdraws a release.** Deleting its two blobs by hand would make
  every page pinning it show nothing - the fail-closed outcome - and needs
  its own prompt and a note in the record. `delete-store` deletes a store's
  data, not code it loaded.
- **Each deploy clears the CDN's copy of every release**, after which the
  function reads Blobs once per edge; browsers keep theirs a year.
- **WebKit and Firefox run in the gates; a real iPhone is still the pilot
  store's check** (since 2026-11-14, "WebKit and Firefox in the tests"). The
  gates drive Playwright's Linux WebKit, Safari's engine but not iOS Safari,
  and leave it out on Windows, whose build behaves unlike Safari. The
  compliance kit still draws in Chromium alone, as a record of the screens.
  On 2026-11-16 the owner opened nose-app.com in Safari on an iPhone and
  everything looked right. That was the site itself; the widget on a
  store's own page in iOS Safari is still the pilot store's check.
- **A release request is in Netlify's request logs**, with its address and
  time, like the feed's. Netlify's documented log fields hold no `Origin`
  ([Log Drains](https://docs.netlify.com/monitor-sites/log-drains)), and a
  release's address names no store; its referrer is the store's page only
  where a store's tag leaves out `referrerpolicy="no-referrer"`, which the
  guide asks for. The privacy page says what the logs hold.
- **The privacy page and the B2B code move together.** No test reads the
  page's dispensary section (Prompt 8 adds no gate); the table in "Privacy
  page, then switch on" says where each of its claims lives. A change to what
  B2B keeps or sends - a field, a store, the default window, the vote cap
  (`B2B_VOTE_DAILY_CAP` is unset, and the page says 100) - changes that
  section in the same commit.
- **The scheduled reader's credit use is unmeasured.** It read a new batch by
  itself on 2026-12-05; check the credits used after a week.
- **A reading write checks the batch's link as its statement starts**
  (2026-12-04): an upload that changes the link while that one statement runs is
  not seen by it. The batch is then due again. Closing it would take a row lock
  on the batch.
- **Stale after 2 days alarms for a store that skips weekends**, and a store
  between its first upload and its daily job always reads stale.
- **The catalog alert's email has not been seen** from `catalog-status.yml`:
  run it by hand with the box ticked. GitHub switches its schedule off after
  60 days without repository activity.
- **No store field marks a test store.** `lib/b2b-status.js` names it in code; a
  column on `b2b.stores` (a new migration, set by `b2b-store.js`) would replace
  the list.
- **`delete-store` does not reach the vote copy** in the Codespace: after it,
  run `export-votes.js` again (the privacy page says the copy goes too).
- **Backups: said on the privacy page since 2026-11-15, and both projects
  are on Pro** (13-records, "Backups on the privacy page" and "Backups were
  already there"). Each project is backed up daily and a backup is kept seven
  days, so a deleted row can remain that long. What is still open: nobody has
  restored one (`scripts/restore-drill.sh`, passed 2026-12-05, rehearses a
  logical dump of the two schemas, not Supabase's backups). A restore replaces the whole project, so a first trial
  belongs before a licensee depends on NOSE, not after.
- **Settled 2026-10-13: the count decides** (above, "Pilot plan and
  report"), inhalable orders per assigned shopper, as the plan wrote it.
- **The plan's spread is a past period's.** If the pilot's counts spread
  wider - a rise in orders usually widens them - the test is less likely
  than planned to find the lift. The report says when that happened; it
  never changes the result. A store with few heavy buyers can set a larger
  `--sd` than its past figure, for a margin.
- **Heavy buyers are not capped.** One shopper with very many orders widens
  the interval; capping each count at a ceiling written into the plan would
  narrow it, and needs its own prompt - the export, the report and the
  template's past figures would all change together.
- **A matched purchase is the store's to count.** NOSE never sees which
  card a shopper opened. The template's marker on `product_url` is one way;
  whatever the store uses is written into the plan before the first day.
- **Pre-registration rests on git's committer date**, which a committer can
  set: a dry run on 2026-11-16 passed with a date six months back. The
  report still reads git. The record others can check is the push's gates
  run on GitHub, dated by GitHub's clock; the plan template's checklist asks
  for its address since 2026-11-16.
- **Votes cast after the last day** - on purchases made in the pilot - are
  not counted: the band check reads the pilot's days, first to last.
- **The split check's threshold, p below 0.001, is fixed in the report** and
  stated in the template; changing it is a code change in its own commit,
  never a setting in a plan.
- **Newcombe's four values were read from a reproduction** of his Table II,
  the paper being paywalled; worth setting beside the paper itself when
  someone has it.
- **The privacy page says flavor where the Florida variant says aroma**
  ("NOSE's flavor match", "was its flavor close?"), found by the kit. It is
  NOSE's page, not a dispensary's, and data.md gives it as published.
  Whether a Florida submission wants other words there is for counsel; a
  change is its own prompt, and changes data.md with it.
- **A kit is for one release and one day.** It names the release, its
  commit and both hashes, and the day the store's feed was read; a new
  release needs a new kit - in Florida perhaps a new approval - and so may a
  catalog that changes what the screens show. Nothing ties a kit to an
  approval but the store's own record.
- **A kit's PNGs draw with the machine's fonts.** The widget takes its font
  from the store's page; the stand-in names the system sans-serif, which is
  whatever the machine has. Two machines draw the same words and layout in
  different type; strings.md is the record of the words.
- **Four Florida strings are not drawn with the test store** -
  `soldOutNoPanel`, `soldOutNone`, `thcMissing`, `notUsedOthersOne` - and
  strings.md gives each exactly as written, with when it shows. A store's
  feed that reaches one draws it.
- **The kit makes up a store's shopper by a rule** (above). A store whose
  feed has no batch out of stock with a panel gets no sold-out panel, and one
  with no in-stock batch lacking a panel among a rail's first twelve gets no
  no-panel screen; each is listed with why. A store wanting particular
  screens would need a purchase list of its own design, which no prompt has
  asked for.
- **A store's three days are carried, not shown** (above, "The day the lab
  finished, in a store's readings"). The feed has `harvest_on`, `tested_on`
  and `report_on` on every batch with a current reading; the widget, the
  ranking engine and the demo page read none of them, and nothing scores
  them (§4). Showing one is a screen change - new words in `js/b2b-strings`,
  a new release, and in Florida a new compliance kit - and needs its own
  prompt.
- **The widget learns that the basis is open from its `toggle` event**
  (`_basisOpen`), which the browser fires a little after the click - about
  11 ms, around the next frame, in Chromium on 2026-10-16 (§13, "Every gate
  on every push"). A remove or put-back pressed before then draws the basis
  closed, so its button cannot have the keyboard focus. That is faster than
  any shopper; `b2b-widget-test` now waits for the event before tabbing on.
  Reading the open state from the page when drawing again would end it, but
  that changes `js/b2b-widget` - a new file, and a new release for a pinned
  page - so it needs its own prompt.
- **A first pilot may be too small to decide** (13-records, "A pilot walked
  through on a made-up store", 2026-11-16): a 10% lift at a mean of 1.8 and
  a spread of 2.1 needs 2,137 shoppers a group, and the band check needs as
  many Low votes as Strong ones. Ask a store for its mean and spread before
  agreeing dates.
- **WebKit's first run of the new gate is CI's.** `b2b-widget-modes-test` was
  run on Windows in Chromium and Firefox only; the first WebKit run happens on
  the pull request. Real phones have not been tried.
- **A browser without constructable stylesheets** gets a discreet launcher
  that works but is unstyled, and no native text-colour adjustment. Not
  tested in such a browser.
- **A compact row shows nothing where a figure is missing** (no "THC not
  listed" line there, unlike the full card). Whether a store wants the words
  is for the owner.
- **The compact CBD limit is the owner's to change.** CBD shows in a compact
  row only at 1% or more, or above THC (`CBD_SHOWN_AT` in
  `js/b2b-widget.<hash>.js`, set to 1). A census of five brands' public
  flower menus on 2026-12-03 (one store each, flower only, 224 listings)
  found no CBD above THC and no printed CBD figure at or above 0.13%, so
  today it never shows. A store with a CBD product line would see it.
- **The Florida wording is NOSE's reading, and counsel has not read the new
  strings** (the seven keys, "Similar aromas" among them). The integration
  guide still tells a store to have its own counsel read the Florida variant.

## §14: later

Wanted work, not yet built.

- Campaign palates: an email or text to opted-in shoppers when a new batch
  matches their palate. Wanted as an option after the pilot. Preferred build:
  the dispensary's server runs the ranking engine on purchase history it
  already holds, so NOSE never receives it.

## Pilot-readiness security work, 2026-12-14 (integrated on a branch; offline evidence only)

Nothing below is proven against production; each item says what would prove it.

- **Sign-in by code** (§13, "Sign-in by code"). Before the first pilot: the dashboard's Email OTP Length 8 to 10 and expiry 900 s; the new email templates; then set the Netlify variable `NOSE_CODE_LENGTH_VERIFIED` to the length checked live (until then the whole-site stop is 300 an hour). Direct calls to Supabase's verify route are not counted by NOSE. The auth-login handling of an upstream 5xx is reported as wrong credentials.
- **Limit on reading a PDF**: confirm on a deploy preview that the bundled function starts its worker; the log line `extract: the isolated reader could not start` must be absent (when it appears every PDF is refused). The limits were chosen on a development machine, not a Lambda: if a legitimate report takes more than about 2.2 s there, raise `WALL_MS`. A distinct sentence for a refused PDF is an owner decision (today: "That PDF could not be read. It may be a scan rather than a text document.").
- **Alerts** (`ops-status`, `ops-alerts`): prove delivery live with an on-purpose failure of the status workflow. `catalog-alert.sh` asks `ops-status` after `b2b-status`: deploy the function before the script change reaches `main`, or the daily run is red.
- **Votes**: per-hour counts are not built (they would put a time of day in the key; recommend no). A product-share check needs vote values, not keys (owner decision). `delete-store`'s vote count includes cap records. Votes stay unauthenticated by design for the pilot.
- **Verified votes** (13-records, 2026-12-22): anonymous, no sign-in (owner, 2026-12-22). A verified vote does not show a purchase, or that a different person cast it. Dispensary votes are never verified. Totals per batch for a store are not built, and the privacy page does not mention them: it must before they are. Not yet seen against real Netlify Blobs: after the deploy, scan, compare, vote, and see `verified.total` go up in `feedback-read`. The privacy page says December 2026: set it to the month it ships.
- **Standing credentials (V-01)**: still open until the owner has rotated per the rotation runbook and recorded PASS from `verify-rotation.sh after`. The Codespaces secrets are `NOSE_DB_ADMIN_URL`, `NETLIFY_AUTH_TOKEN`, `NETLIFY_SITE_ID`, `NOSE_DB_URL`, `NOSE_B2B_DB_URL`. After rotation these lines become wrong and are to be updated then: §5's script rows and "Secrets live in exactly two places" (§13), the Netlify-token expiry item above, `docs/B2B-PILOT-EXPORT.md`, `docs/REFERENCE.md`'s Environment variables. The Supabase CLI (`npx supabase db push`) is not pinned in `package.json`. The grant audit in `probe-db.js` needs the admin address (about six queries would have to move). No read path exists for `b2b-votes`; the vote scripts need the Netlify token.
- **Supabase check tools**: run the owner pack on a staging project; confirm what switching the Data API off does to `/auth/v1`. Any public claim that sign-in codes are limited, that the Data API is off, or that account answers are neutral waits for those results.

## Does the score predict liking, 2026-12-22

- **No answers yet.** The app asks "Did you like how it smelled and tasted?" beside its vote (13-records, "Liked, beside the vote"). Run `export-votes.js`, then `match-validation.js`, when answers exist; about 93 are needed in Close match and again in Different profile. The store widget does not ask it.

## Aroma demand, 2026-12-22 (built, switched off)

- **To switch on, in this order, each at the owner's word**: apply migration `20261222120000`, run `probe-db.js`; publish the privacy wording as in force and set `B2B_DEMAND_ENABLED=1`; publish a widget release that has `demand`; make the store's view key.
- **Contributions are not verified**: a public key and its origin pass, as for votes. Someone determined could add false ones, up to the weekly cap.
- **DECIDE BEFORE SWITCHING ON: the rule of ten does not hold against made-up contributions.** Anyone who reads the page, the store included, could send nine contributions whose contents they know (a public key and a forged `Origin` are enough) and take them away from a week of ten: what is left is one real shopper's six shares and matched products, though not who they are. The rule holds against an honest store and page, not against that. What would help: verified contributions, or a store's own promise in its contract, or noise added to the totals.
- **Until the migration is applied**, `delete-store` fails (it clears the new tables, and refuses whole) and `probe-db.js` reports the missing tables. Apply it soon after the merge.
- **Migration order**: the store separation branches (PR #32 and #40) hold migrations dated 2026-12-09, before this one. Whichever is applied second: do `npx supabase db push --dry-run` first; an older-dated one may need `--include-all`.
- **The gap rule** (5 points, 1.25 times, 30 shoppers) is a choice. Judge it once a store has real weeks.
- **The monthly report's "few" rule** (under one in four) is a choice too. A product sold out for part of the month can be listed as few: NOSE keeps no day-by-day stock. Judge both with a store's real months.
- **Row level security**: the two demand tables only. The older b2b tables wait for their own rollout.
- **Compliance counsel** should read the question's wording, Florida's above all, before a store shows it.

## Budtender mode, 2026-12-28

- **Not seen live.** After the deploy: open `/b2b/counter/#demo`, then a real store's menu by its public key, on a phone.
- **`b2b-menu` has no edge rate limit** (Pro's five are in use) and no origin rule: whoever has a store's public key can read its in-stock menu and name. Its reply is cached for 60 seconds, as the feed's is.
- **Store separation (PR #32 and #40)**: `menuFor()` reads `store_keys`, `stores`, `batches` and `batch_reads` by the key's own store. When policies are switched on for those tables it needs the same per-transaction store setting as `feedFor()`.
- **Florida counsel has not read its words.** They follow the Florida variant, but a shopper can see the screen.

## The staging site (2026-12-22)

- **The owner's setup** in `docs/STAGING.md`: part A (the Netlify project and `STAGING_URL`), then the owner's decision on a third Supabase project for parts B and C. Until part A is done there is no staging site.
- **First real run**, each untried: two Netlify projects on one repository and folder; `BRANCH` reading `staging` there and `live` on the live project; the workflow's forced push, above all for a pull request that changes a file under `.github/workflows/`, which GitHub may refuse its own token.
- **The first live deploy with the guard.** Look at the live project's Deploys page: the merge commit must say Published. If `BRANCH` did not read `live` there, the build would be refused, the site would stay on the old version, and `live-check` would still pass, because that change renamed no js or css file.
- **The two live-project hashes** in `supabase-check.js` were not checked against the real project references in this work. The refusal of a live address rests on them.

## Daily inventory, 2026-12-28

- **Stores are not separated by the database.** `b2b.batches` has no row level security; the import keeps to one store because every statement names the store of the key. If PR #40 merges after this, `stockOf` and `applyStock` in `lib/b2b-store.js` must run inside its `inStore`, or with the policies on they read and change nothing. If it merges first, the same change is made here.
- **The page takes the store's secret key**, which can also upload a catalog. A key that can only change stock needs a migration (a new kind in `b2b.store_keys`); decide before store staff use the page rather than a manager.
- **No real POS export has been seen.** Get one from a first store: its batch column must hold the same text as the catalog's `batch_id`, or its report link the same address.
- **A daily inventory keeps the stale-catalog alert quiet** even if no catalog has come for weeks; new batches then show up only in `unused`.
- **No POS company connector and no sales data**, by the owner's word.

## The sales kit, 2026-12-28

- **The list price per location** is the owner's to set: `node scripts/pilot-offer.js --list-price <amount>`. It is per location per month, and the chain decides whether to carry on before the three months end, with no automatic move to list price (owner, 2026-12-28).
- **Do not send the offer until what it lists can be delivered**: the daily inventory and the monthly report are on `main` (PR 46 and PR 47, merged 2026-12-28); still to do: aroma demand switched on, with its decision on made-up contributions taken ("Aroma demand", above); a widget release that asks the shopper to share. Budtender mode is on `main`.
- **Paid terms**: `/terms/` says paid plans are not offered yet, and needs price, billing, renewal, cancellation and refunds before anyone is charged.
- **The pilot plan is written for one store and 90 days.** A chain's pilot over several locations needs one plan a store, or a plan of its own.
- **Florida counsel has not read** the offer or the sample store's words.
