# NOSE for dispensaries — support, troubleshooting and removal

## Troubleshooting

The widget is built to show nothing rather than something wrong. Start with
the browser console and the Network tab.

| What is seen | Likely cause | Fix |
|---|---|---|
| Nothing, and an integrity or CORS message | Wrong version or hash, or `crossorigin` missing | Copy the tag again from the integration guide and `B2B-RELEASES.md` |
| Nothing, no request for the feed, no message (releases after 7 write one line when inlined) | The script was inlined, combined or copied to the store's server by an optimiser; or `consent="denied"`, `group="control"`, or a closed discreet launcher | Exclude `nose-app.com` from the optimiser; check the attributes |
| Nothing, one `nose-matches:` line | Missing or wrong attribute, or the feed did not come | Check `key`, `mode`, `category`, `routes`, `product`; open the feed request |
| Feed answers 403 | The origin is not on file exactly (`www`, port, staging), the key was revoked or rotated, or the page runs in a sandboxed iframe | NOSE: `b2b-store.js add-origin`; page: use the current key |
| Feed answers 405 | A page script adds headers to every request | Exempt requests to nose-app.com |
| Feed answers 503 | NOSE could not read its database | Reload later; tell NOSE if it lasts |
| Every NOSE request fails | NOSE or its hosting is down | The store's page is otherwise unaffected; tell NOSE |
| Nothing, and the page has a global called `module` | A script on the page defines `module.exports` | Tell NOSE (releases up to 7) |
| Stays blank after one failed load | Releases up to 7 remember a failed feed | Reload the page |
| Empty rail: no purchases match | Batch IDs differ from the catalog (letter case counts), purchases are older than the window, or of another category | Compare one purchase's ID with the catalog row |
| "No terpene panel available for this batch" | No report link, the link failed, the report was refused, or the batch has not been read yet (a first catalog is read by hand; the hourly scheduled run covers additions) | NOSE: `b2b-coverage.js --store <slug>`, then `b2b-read-catalog.js --store <slug>` |
| Sold-out products still offered | No upload since, or the page is older than the change | Check the last upload's reply; reload |
| Text very small | The page sets a small root font size and the body does not reset it | Set a font size on the element's container |
| Corner button hidden | A page overlay with a very high z-index | Use another `launcher`, or move the overlay |
| Layout odd or overflowing | Page-wide `all: unset`, `nowrap`, letter-spacing or uppercase reaching the element | Reset these on the element's container |

What to send NOSE: the page's origin, the release number, the console lines,
the status of the feed request, the time, and the device. Never send a secret
key, or anything about a shopper.

## Logging and monitoring: what exists

- NOSE's functions log one fixed line on failure and nothing about the visitor.
- The widget writes one console line when it cannot show. It does not report back to NOSE, so **NOSE does not learn that a store's widget is blank** unless someone looks.
- The weekly live check asks whether NOSE's site and feed function answer.
- During a pilot, the store should check the widget on its page each day it uploads.

## Rollback and removal

From fastest to most complete.

1. **Hide it (store):** set `group="control"`, or stop rendering the element.
2. **Go back a version (store):** put the earlier release's URL and `integrity` value in the tag. Old releases are not rewritten.
3. **Stop the feed (NOSE):** `node scripts/b2b-store.js revoke <slug> --public`. Within about a minute pages that load afterwards show nothing. `rotate-keys <slug> --public` restores service, with a new key the page must carry.
4. **Uninstall (store):** remove the script tag, the elements, the CSP additions, the consent code and the catalog job. The widget leaves two lists in the browser's storage on the store's origin (`nose-matches-removed`, `nose-matches-voted`); they are harmless and clearing site data removes them.
5. **End of agreement (NOSE):** `node scripts/b2b-store.js delete-store <slug>` (a dry run), then with `--yes`. Deletes the store, keys, batches, readings and votes. It cannot be undone except from a database backup, and votes not at all. Export the pilot report first.

For NOSE's own site: in Netlify, publish an earlier deploy, then lock it so
the next push does not replace it. A pinned release is not changed by a deploy
or a rollback; the feed and vote functions are.

## Support responsibilities

| Problem | First look | Fixes |
|---|---|---|
| Widget blank on one store's page | Store | Store; NOSE if the console shows a widget fault |
| Widget blank everywhere | NOSE | NOSE |
| Wrong or missing stock | Store's latest catalog or inventory upload; `unused` in the inventory's reply says which rows did not count | Store |
| Missing or refused profile | NOSE's coverage report | Store for links and data; NOSE for reading faults |
| Wrong shopper's purchases shown | Store, immediately: remove the element | Store; then tell NOSE |
| Leaked secret key | Whoever notices | NOSE rotates it the same day |

Response times and support hours are not yet defined; they belong in the agreement.
