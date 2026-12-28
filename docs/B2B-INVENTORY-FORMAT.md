# NOSE daily inventory — the CSV a store exports from its register

Upload it once a day and NOSE matches show only products in stock at that
store. It changes stock and nothing else. Your
[catalog](B2B-CATALOG-FORMAT.md) still says which batches you sell and where
each lab report is; this file only says which of them are on the shelf today.

Read by `netlify/functions/lib/b2b-inventory.js`. When its rules change, this
file changes in the same commit; `test/b2b-inventory-test.js` checks them.

A made-up example: [`b2b/inventory/sample-inventory.csv`](../b2b/inventory/sample-inventory.csv).

## The columns

| column | required | what it holds |
|---|---|---|
| `product_name` | yes | Only shown back to you beside a row NOSE could not use. |
| `strain` | no | Read past. NOSE never matches on a strain or product name: neither says which jar it is. |
| `batch` | this or `lab_report_link` | The batch ID, as in your catalog's `batch_id`. Letter case is ignored. |
| `lab_report_link` | this or `batch` | The link to that batch's lab report, as in your catalog's `coa_url`. |
| `in_stock` | this or `quantity` | `yes` or `no` (`true` and `false` work too). |
| `quantity` | this or `in_stock` | A number. Above zero is in stock; zero or below is not. |

- `Product Name`, `product-name` and `product_name` are the same column. Order does not matter.
- CSV with commas, UTF-8, at most 4 MB. In Excel: "CSV UTF-8 (Comma delimited)".
- Format the batch column as **text**: a spreadsheet turns `6650039866516120` into `6.65004E+15`, which matches nothing.
- **Any other column refuses the whole file**, before a row is read. Sales, prices and anything about a customer do not belong in it.

## How a row is matched

- By `batch` when it is given, else by `lab_report_link`, and only to a batch already in **this store's** catalog.
- If both are given and they belong to different batches, the row is not used.
- A link on more than one batch needs the `batch` too.
- One batch on several rows (sizes, rooms) is in stock if any of them is.
- With both `in_stock` and `quantity`, the row is in stock only if both say so.

## What an import does

- **Each file is the whole shelf.** Afterwards the batches in stock are exactly the ones a usable row says are in stock. Every other batch is marked out of stock and kept, so a shopper's past purchases are still found.
- **A row NOSE could not use puts nothing in stock.** Each is listed with its row number and reason. Products that are not in your NOSE catalog are listed too; that is normal.
- **A new batch goes in the catalog first.** This file adds no batch.
- **A file where no row matches changes nothing.**
- A catalog upload also sets stock, from its own `in_stock` column. The latest file wins, so on a day with both, send the catalog first.
- Pages show the change within about a minute.
- NOSE keeps whether each batch is in stock and the day it was last listed. It does not keep the file, the quantities, the product names or the strains.

## Sending it

**By hand:** open https://nose-app.com/b2b/inventory/, paste your secret key,
choose the file, press "Check the file", read what it will do, then "Update
stock". Nothing changes until that last button.

**From your server:**

```bash
curl -sS -X POST https://nose-app.com/.netlify/functions/b2b-inventory \
  -H "Authorization: Bearer $NOSE_SECRET_KEY" \
  -H "Content-Type: text/csv; charset=utf-8" \
  --data-binary @inventory.csv
```

Add `?preview=1` to the address to see the same reply without changing anything.

The reply: `saved`, `store`, `received` (rows read), `inStock`, `readable` (of
those, with a terpene panel NOSE can match), `cameIn`, `wentOut`,
`unusedCount`, and `unused` (row, product and reason; the first 500). 401 is a
key that does not work, 413 too large, 422 a refused file or no row matched,
503 try again later.

## Limits

- **Stores are kept apart by NOSE's code, not yet by the database itself.** The key decides the store and every read and write names it, but the database would not stop a coding mistake. See `docs/handoff/open.md`, "Daily inventory".
- Use one store's key with that store's export. NOSE cannot tell that a file came from another of your locations if the batches are the same.
- No direct connection to any POS company, and no sales data.
