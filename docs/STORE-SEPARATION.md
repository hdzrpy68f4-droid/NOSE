# Store separation

Each dispensary reaches its own rows and no other's. Two layers do it:

1. **The functions.** The store comes from the key a request carries, never from its body, query or headers, and every statement names that store.
2. **The database.** Row level security on the two store-owned tables, so a statement that forgets the store still reaches one store only.

Layer 1 is in the code. Layer 2 is written and tested offline; **it is not on** until the steps below have been done by hand.

## What is covered, table by table

| Data | Where | Who may reach it |
|---|---|---|
| `b2b.batches`, `b2b.batch_reads` | nose database | a policy each: `nose_b2b` reads, adds and changes the rows of the store its transaction names; no store named, no row |
| `b2b.stores`, `b2b.store_keys` | nose database | no policy: they are read to find out which store a key belongs to, before any store is known. `nose_b2b` can only read them, and the keys are hashes |
| schema `nose` (archive of lab reports) | nose database | no policy: no row belongs to a store or a shopper. `nose_b2b` cannot reach it |
| votes | Netlify Blobs, under the store's slug | code only: the slug comes from the key's store |
| saved palates, sessions | Netlify Blobs, under the account's id | code only: the id comes from the signed-in session |
| shopper accounts | Supabase Auth, accounts project | code only: that project's service key is used for `/admin/users/<id>`, with the id from the session (`auth-me`, `account-delete`) |

Row level security works in the database, so it cannot cover what is kept in Blobs. The site uses no service key on the nose database; it signs in as `nose_b2b` or `nose_writer`, and neither can bypass a policy. The operator's admin login sees everything, on purpose.

**What the policies do not stop:** code that names the wrong store, SQL injection, or someone holding a database address. Key checks and bound parameters are the defence there.

## For anything new that reads store data (a dashboard, a report)

- Take the store from a checked key (`storeForKey` and its like), never from the request.
- Read `b2b.batches` and `b2b.batch_reads` through `inStore()` in `netlify/functions/lib/b2b-store.js`. Outside it, with the policies on, they look **empty, with no error**.
- Votes have no database behind them: read only under the store's own prefix (`storePrefix` in `lib/b2b-votes.js`).
- A new table with a `store_id` fails `test/b2b-tenant-context-test.js` until it has a policy, or a reason here for having none.

## The files

| File | What it does |
|---|---|
| `supabase/migrations/20261209120000_*`, `20261209121000_*` | stops new objects being opened to Supabase's web roles; adds `b2b.schedule_stores()` for the hourly reader. Nothing visible changes |
| `supabase/rollout/store-policies.sql` | turns the policies on, or refuses and changes nothing |
| `supabase/rollout/store-policies-canary.sql` | tries to cross from one store to another, then undoes itself. Says `CANARY PASSED`, or what is wrong |
| `supabase/rollout/store-policies-rollback.sql` | turns the policies off. Safe at any time, twice included |

The policies are not a migration on purpose: `supabase db push` would apply them with the rest, and with older code live the feed would be empty with no error.

## Part 1: rehearse on a throwaway project (about an hour)

This is the step no offline test replaces: Supabase's real connection pooler. Never use the real project here; the script refuses it.

1. Supabase dashboard: **New project**, named `nose-rehearsal`, same region as `nose`. Save its database password in your password manager. Write down its reference, the 20 letters in its address.
2. In that project, **Connect**, **Session pooler**: copy the address (port 5432) and put the password where it says `[YOUR-PASSWORD]`.
3. Codespace terminal, on the branch or on `main` once merged: `git pull`, then `npm ci`.
4. Type these one at a time. Each waits for a paste and shows nothing:
   ```
   read -rs RLS_REHEARSAL_CONFIRM && export RLS_REHEARSAL_CONFIRM        # the reference
   read -rs RLS_REHEARSAL_ADMIN_URL && export RLS_REHEARSAL_ADMIN_URL    # the address from step 2
   npx supabase db push --db-url "$RLS_REHEARSAL_ADMIN_URL"
   NOSE_DB_ADMIN_URL="$RLS_REHEARSAL_ADMIN_URL" node scripts/set-b2b-password.js
   ```
   The last one prints an address once. Copy it, then:
   ```
   read -rs RLS_REHEARSAL_POOLER_URL && export RLS_REHEARSAL_POOLER_URL
   clear
   node scripts/rls-rehearsal.js --dry-run
   ```
5. The rehearsal, a few minutes:
   ```
   D=supabase/rollout
   node scripts/rls-rehearsal.js --policies $D/store-policies.sql --rollback $D/store-policies-rollback.sql --canary $D/store-policies-canary.sql
   ```
   **Go on only if nothing says FAIL and (a) to (g) say PASS.** (b) PARTIAL: run it again with `--clients 40 --iterations 60`. (e) PARTIAL: again with `--abandon-wait 90`. (h) is PARTIAL at best, or NOT TESTED without `pg_dump`.
6. In the throwaway project's **SQL Editor**, paste and run the three rollout files in turn: policies, canary, rollback. This proves the way you will do it, and undo it, on the real one.
7. Delete the throwaway project, and close the terminal.

## Part 2: the real project, in this order

| # | Step | Go on when | If not |
|---|---|---|---|
| 1 | Merge the pull request (this deploys the code; it applies no SQL) | CI is green, the site is live on that commit, and `/.netlify/functions/b2b-status` says `"stale":false` after the next full hour | revert the merge |
| 2 | Codespace: `git pull`, `npm ci`, `read -rs NOSE_DB_ADMIN_URL && export NOSE_DB_ADMIN_URL`, then `npx supabase db push --db-url "$NOSE_DB_ADMIN_URL"` | it lists exactly the two `20261209...` migrations and ends without an error | stop; nothing visible has changed |
| 3 | Open the nose project's **SQL Editor** in two tabs. Paste `store-policies-rollback.sql` in the second and run it once: it changes nothing now, and proves the way back works | it says success | stop |
| 4 | First tab: paste and run `store-policies.sql` | it says success | it changed nothing; read what it says |
| 5 | Straight after: paste and run `store-policies-canary.sql` | it says `CANARY PASSED` | run the second tab |
| 6 | Look at one real store's feed on its page | it shows its products | **empty: run the second tab at once** |
| 7 | After the next full hour, `b2b-status` again | `"stale":false` | run the second tab |

Step 6 is the only one that proves the live code names the store, so it needs a store with products in it. With no store live yet, make a test store first (`docs/B2B-ONBOARDING.md`), or repeat step 6 the day the first store goes on, before its shoppers see it.

Any other checkout that runs `scripts/b2b-read-catalog.js` or `scripts/b2b-coverage.js` must be pulled before step 4: older copies would read nothing and not say so.

## Undoing it

Run `store-policies-rollback.sql` in the SQL Editor. The live code works with the policies on or off, so nothing else is needed. Turn the policies off **before** ever reverting the code. The two migrations can stay; the hourly reader uses `b2b.schedule_stores()`.

## Tests

| Command | What it shows |
|---|---|
| `node test/b2b-tenant-context-test.js` | with the store filter left out, A cannot read, change, add or move into B's rows; the rollout files apply, refuse, check and undo; every call names its store |
| `node test/isolation-test.js --policies` | the real functions, two stores and two shoppers, policies on (without the flag: off) |
| `node test/rls-rehearsal-test.js` | the rehearsal script itself, and that its checks can fail |

All run on a stand-in database on one computer. They do not show how Supabase's pooler behaves; Part 1 does.

Later, once the policies have been on for a while: fold them into a migration, so that a rebuilt database has them, and drop the fallback in `storesForSchedule`.
