# Does the match score predict liking?

**Not enough data yet, and the votes do not ask it.** As of 2026-12-22 no
usable vote exists, so nothing here supports or counts against the score.
It stays what the site calls it: a hypothesis.

## What is stored

Read by eye on 2026-12-22 in Netlify's Blobs page, folder and file names
only. Nothing was changed, and no vote's contents were opened.

| Label | Up | Down | Dates | What they are, by the project's records |
|---|---|---|---|---|
| Close match | 1 | 0 | 2026-08-01 | a technical test |
| Related profile | 1 (see below) | 0 | 2026-08-01 | the one real vote, on a built-in sample, under an older question |
| Partial overlap | 1 | 1 | 2026-10-14 | the owner's two deploy checks |
| Different profile | 0 | 0 | - | none |

- A fifth record, a technical test, sits under `weak`, a name the app never sends.
- The Related profile day folder is there, but its file list had not loaded
  when it was read. The count of 1 is from `docs/handoff/13-records.md`.
- No store vote exists: the project has no `b2b-votes` store.
- **Votes that can be counted: 0.** A like rate, a correlation or an AUC from
  these would be made up, so none is given.

## The votes ask a different question

| Where | Question | What a thumbs up means |
|---|---|---|
| The app | "Did the smell and taste match the score?" | the score was right |
| The store widget | "Was the aroma close?" ("flavor" on some products) | it smelled close |

Neither asks "did you like it?".

In the app, someone who tries a jar scored 20 and finds it smells nothing like
their palate should press thumbs up. A score that works gives a high up share
in every band, not one that climbs. So **a rising share of thumbs up in the app
is not evidence that the score predicts liking**, however many votes come in.
The widget's share should climb with the score, but that tests closeness of
smell, not liking.

The method page says the thumbs "are there to test" whether similarity
predicts enjoyment. The question asked today does not test that directly.

## How many votes are needed

Votes needed in Close match, and the same again in Different profile, at 95%
confidence and 80% power (`scripts/b2b-sample-size.js`):

| If the true shares were | Votes in each | Both together |
|---|---|---|
| 50% and 70% | 93 | 186 |
| 50% and 60% | 388 | 776 |

The shares are planning assumptions, not findings. The totals leave out votes
in the two middle bands. Different profile may fill slowest, since people have
less reason to try a jar scored low. Repeat votes by one person push the number
needed up.

## The score at the time of the vote

Already saved, in both places, so no logging was added. `match-feedback.js`
stores the score and band the page showed; `b2b-votes.js` stores the score, with
the band in the key. `match-feedback-test` and `b2b-endpoints-test` check it.

## The script

`node scripts/match-validation.js [file]` reads a vote export and prints the
share up per label with 95% Wilson intervals, an AUC for the widget, the counts
set aside and the votes needed. It contacts nothing, writes nothing and prints
totals only. It has been run on made-up votes and an empty file, **not on the
live votes**: this computer has no access key for them.

It sets aside app votes up to 2026-10-14 (the question changed that day) and
votes naming a built-in sample, because nobody has that jar in hand.

## Proposed, not built: ask the question

After the vote, one optional question about the jar: **"Did you like how it
smelled and tasted?" Yes / No**, stored beside the score as `liked`.

- It needs the owner's decision: a new stored field means changing the privacy
  page first (the rule at the top of `match-feedback.js`).
- It stays about aroma and flavor, never effects.
- Until it exists, no number of votes answers the question in this title.

## Limits that stay

- Votes are not verified, and nobody can tell two votes by one person from two
  people's. The intervals assume they are different people.
- People choose which jars to try and whether to vote, so voters are not a
  random sample.
- The app cannot check that a voter has smelled the jar.
