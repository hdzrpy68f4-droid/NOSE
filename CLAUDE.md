# CLAUDE.md

## Who I am and what I do

I'm Chris Carreon. I run NOSE (nose-app.com), which matches cannabis jars by **aroma**. It reads the terpene panel on a jar's lab report (COA), builds a "palate" from jars a person likes, and scores other jars by how alike they smell. Dispensaries can add it to their menu as a widget.

## How I like my work

- Short and to the point, but keep any warning I'd need before acting.
- Terminal and Git steps: numbered, exact commands, written for a beginner.
- Priorities, in order: correct matching maths, then the brand rules, then polish.
- Commit messages: `<area>: <what changed - why>`.

## Brand rules

- Aroma and flavour only, no effects (relaxing, energising, focus, calm, sleep, "the high"), because a lab report can't support them. Tests fail on those words. Refusals are fine: "NOSE compares aroma, not your high" and "We won't predict your high".
- No made-up numbers, testimonials or credentials, because we have no real ones to show yet.
- Call the match score a hypothesis, because it hasn't been validated at scale.
- Trust the jar's lab report, not its strain name. Names are unreliable.
- AI images: no cannabis leaves and no text in the picture.
- Users see: Close match (0.90 and up), Related profile (0.75), Partial overlap (0.55), Different profile.

## Before you start

- Read `docs/handoff/open.md` and the section of `PARSER-HANDOFF.md` you're changing: §4-§8 parser, §12 fetcher, §13 archive and app, §14 dispensaries. If it disagrees with this page, the handoff wins.
- Before writing anything for a dispensary, check `open.md` for holds, switched-off features and price conflicts, so we don't promise what we can't deliver.
- Commands, architecture, environment variables and Windows (Git Bash, Node 24): `docs/REFERENCE.md`.

## Making a change

1. Edit the hashed file in `js/` or `css/`, then run `bash build.sh`. It renames the file and updates the pages, so commit those too.
2. Run `bash scripts/gates.sh`. It should end `ALL GATES GREEN`. Setup is in `README.md`.
3. Open a pull request, and try it on staging if that's set up (`docs/STAGING.md`). A green push to `main` goes live by itself.
4. If behaviour changed, update the handoff in the same commit. Add a dated record at the end of `docs/handoff/13-records.md` or `14-records.md`, and a line in that section's index.

## Parser: what to protect

- A correct reading or a clear refusal. A believable wrong one is the worst outcome, because nobody would notice it.
- A fix for one lab that breaks another isn't a fix, so revert it. `KAY-CAR-001` stays 4.124 and `KAY-PRR-001` stays 0.944.
- Below-limit results count as 0, J figures count as printed, and names match exactly.
- A new terpene goes in both `ANALYTE_MAP` and `TERPENES`, or it is silently dropped.
- Refusals and warnings are shown to users word for word, so write plain English.
- Check your change is really in the file before trusting a test. An unpatched file passes too.

## Keep out of Git

This repository is public. Keep out secrets, `.env`, `build-info.json`, shopper data, and dispensary catalogs or reports (`b2b-out/`). Lab reports used as test fixtures are fine.
