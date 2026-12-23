# The staging site

A second copy of NOSE where a change can be tried before it goes live. It has its own address, its own stored data and its own variables, and nothing done on it reaches nose-app.com. How it is built and why: PARSER-HANDOFF.md §13, "The staging site".

**Not set up yet (2026-12-22).** The code is in the repository; the Netlify project below has to be made by the owner.

## Trying a change

1. Open a pull request. Its checks run by themselves, as before.
2. On GitHub: **Actions** → **staging** (left) → **Run workflow** → type the pull request's number → **Run workflow**.
3. Wait for the green tick. Then open the staging address and try the change.
4. Happy with it? Merge the pull request into `main`. The gates run again and the change goes live.

One pull request at a time: the next run replaces what is on staging. If the run says the pull request needs `main` first, merge `main` into it and run again.

This order is a habit, not a lock: GitHub does not stop a merge that skipped staging.

## Setting it up, part A: the site

Start only when the pull request that added this page is merged and live: before that the workflow has no button and `main` has no build guard.

Enough for pages, scanning, matching and app votes. Sign-in, saved palates, the report archive and the dispensary module stay off. Each staging deploy uses 15 Netlify credits, as a live one does.

1. **Make the branch.** On GitHub, open the repository's **Code** tab, click the branch menu (it says `main`), type `staging`, and click **Create branch staging from main**.
2. **Make the Netlify project.** In Netlify: **Projects** → **Add new project** → **Import an existing project** → GitHub → the NOSE repository.
   - If it asks for the branch to deploy, choose `staging`.
   - Give the project a name with `staging` in it: the sign-in browser test refuses an address without that word.
   - Leave the build command and publish folder as suggested (`bash build.sh`, `dist`).
   - Add no variables, and do not copy any from the live project.
   - Deploy. If it did not ask for a branch, this first deploy **fails on purpose** (the build refuses any branch but `staging`); step 3 fixes it.
3. **Set the branch.** In the NEW project (check the name at the top - not the live one): **Project configuration** → **Developer settings** → **Continuous deployment** → **Branches and deploy contexts** → **Configure**. Production branch `staging`, branch deploys None, Deploy Previews None. Save. Then **Deploys** → **Trigger deploy** → **Deploy project**.
4. **Copy the address** of the new project, such as `https://something.netlify.app`.
5. **Tell GitHub the address.** On GitHub: **Settings** → **Secrets and variables** → **Actions** → the **Variables** tab → **New repository variable**. Name `STAGING_URL`, value the address. **Add variable**.
6. **Try it** with any open pull request, as in "Trying a change". The run must end `live-check clean`.

## Before parts B and C: does the guard know the live projects?

The build refuses a live address by comparing it with two stored fingerprints, which have not been checked against the real projects. In the Codespace, in a new terminal, after `git pull --ff-only`:

1. The archive's project. It must say `NOSE_DB_URL is a LIVE project's address`.
   ```bash
   NETLIFY=true BRANCH=staging CONTEXT=production node scripts/staging-site.js check
   ```
2. The accounts project. Type this, paste the live project's address (Supabase → the accounts project → **Connect**, or its API settings), and press Enter. Then run the command of step 1 again. It must say `SUPABASE_URL is a LIVE project's address`.
   ```bash
   read -rs SUPABASE_URL && export SUPABASE_URL
   ```
3. Close the terminal. **If either was not recognised, stop**: do not start part B or C until that is fixed.

## Part B, later: sign-in and saved palates

Needs a third Supabase project. On the paid plan that is about $10 more a month; a free one, in a free organization, is paused after a week without use. **Decide that first.**

1. In Supabase, make a new project named `nose-staging`.
2. **Authentication** → **URL Configuration**: Site URL = the staging address.
3. **Authentication** → **Emails** → **Templates**: copy the wording of the live accounts project's "Confirm sign up" and "Reset password". Their links must start with `{{ .SiteURL }}`, so that they open staging and not the live site.
4. **Sign In / Providers** → **Email**: code length 6 and expiry 900 seconds, as on the live project.
5. In the **staging** Netlify project: **Project configuration** → **Environment variables**. Add `SUPABASE_URL` and `SUPABASE_SERVICE_KEY` from the NEW Supabase project, with all scopes. The build can only check an address it can see.
6. **Deploys** → **Trigger deploy**. The deploy log must say `SUPABASE_URL: not a live project`. A live address stops the build.
7. Sign up on staging with the email address of your own Supabase account: without its own mail service, a project may refuse to write to anyone else.

## Part C, later: the archive and the dispensary module

Uses the same `nose-staging` project. Run in one new Codespace terminal, after `git pull --ff-only`, and close it afterwards.

1. Type this, paste the NEW project's **Session pooler** address (Supabase → **Connect**), and press Enter. Nothing shows.
   ```bash
   read -rs NOSE_DB_ADMIN_URL && export NOSE_DB_ADMIN_URL
   ```
2. Check that it is not a live project. **Stop if this does not say `NOSE_DB_ADMIN_URL: not a live project`.**
   ```bash
   NETLIFY=true BRANCH=staging CONTEXT=production SUPABASE_URL= NOSE_DB_URL= NOSE_B2B_DB_URL= node scripts/staging-site.js check
   ```
3. Make the tables.
   ```bash
   npx supabase db push --db-url "$NOSE_DB_ADMIN_URL"
   ```
4. Make the two addresses. Each is shown once.
   ```bash
   node scripts/set-writer-password.js --apply
   node scripts/set-b2b-password.js --apply
   ```
   These scripts end by telling you to save the address in the live site's Netlify and in Codespaces. **For staging, ignore that**: put them only in the **staging** Netlify project, as `NOSE_DB_URL` and `NOSE_B2B_DB_URL`, all scopes.
5. For the dispensary module, also add `B2B_ENABLED` with the value `1`. Leave it out otherwise: it starts the hourly reading of reports.
6. **Trigger deploy**, and read the log as in part B.

Never copy live reports, votes, accounts or store data to staging. Use the committed sample reports and made-up accounts.
