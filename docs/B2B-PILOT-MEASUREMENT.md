# NOSE for dispensaries — measuring a pilot at a chain

Which numbers show that NOSE works at a chain with several stores, how big
the pilot has to be, and how it is read. This is the guide for choosing;
`docs/B2B-PILOT-PLAN.md` is the plan that gets filled in and committed before
the first day, and its rules win if the two disagree.

There are no results in this file. No pilot has run. Every sample size below
is a sum on assumed inputs, and says which.

## The two numbers

| | Number 1: does it pay? | Number 2: does the match mean anything? |
|---|---|---|
| **What** | Inhalable orders per assigned shopper, test against control | Share of "was the aroma close?" votes that say yes, Strong matches against Low ones |
| **Who counts it** | The chain, from its own orders | NOSE, from the votes |
| **It shows NOSE works if** | The whole 95% interval of the difference is above zero | The whole 95% interval of the difference is above zero |
| **It fails if** | The interval includes zero ("no difference shown") or sits below it | The same |

One without the other is half an answer. More orders with bands that mean
nothing says the module sells, but not because of the match. Bands that hold
with no more orders says the match is real, but not yet worth paying for.

One guardrail sits beside them: average order value must not drop in the test
group. More, smaller orders are not a gain.

**On "liked".** The store widget asks whether the aroma was *close*, not
whether the shopper *liked* it. So number 2 tests the match, not enjoyment.
The app asks both (`docs/match-score-validation.md`); the widget does not yet
(`docs/handoff/open.md`).

## Why not sell-through or dead stock

Both matter to a chain. Neither can carry the proof:

- **Sell-through** is one figure for a whole shelf. It moves with price,
  promotions, deliveries and what the buyer ordered, and test and control
  shoppers buy from the same shelf, so it cannot be split between them.
  Comparing a NOSE store with another store, or with last quarter, measures
  those other things too.
- **Dead stock** is a handful of batches at a time: too few to tell a change
  from luck.

A chain that cares about slow stock can still count it fairly, by shopper.
Before the first day, agree what "slow" means (say, in stock ____ days or
more). Then, in each group, count the inhalable orders holding a slow batch,
divided by all assigned shoppers. It decides nothing, and stays in the chain's
own records: the export (`docs/B2B-PILOT-EXPORT.md`) refuses extra columns.

## Baseline

**The control group is the baseline**: same weeks, same shelves, same
promotions, normal menu. A before-and-after comparison is not used.

Past figures are needed only to size the pilot. From the chain's records, for
one past period as long as the pilot, ending at least 60 days ago:

1. One count per shopper who signed in on the pages that will carry the
   widget: their inhalable orders in that period, 0 if none.
2. The average of those counts: ____
3. Their spread (a spreadsheet's `STDEV.S`): ____
4. New signed-in shoppers a week on those pages: ____

Only the average, the spread and the weekly count come to NOSE.

## Where to run it

- **Start with one store menu**, the one with the most signed-in orders.
  Today's report reads one NOSE store at a time: its export could cover
  several locations, but it reads one menu's votes.
- **If one is too small**, more locations are the fix. That needs a change to
  the report first, so settle it before the first day, never during.
- **Split shoppers, never stores.** Half the signed-in shoppers see the
  widget and half see the normal menu, by a random draw kept on the chain's
  side. A shopper keeps the same group at every location. Giving some stores
  NOSE and others not would leave a handful of stores to compare, too few to
  read.
- **Budtender mode (`/b2b/counter/`) stays off at the pilot store.** Staff
  cannot see a shopper's group, so it would reach control shoppers too.

## How many shoppers

Until a chain gives its own figures, this shows the scale. It assumes 1.8
inhalable orders a shopper over the pilot with a spread of 2.1. **Those two
are made-up planning inputs, not any store's.** 95% confidence, 80% power.

| Smallest lift worth finding | Shoppers in each group | Total to plan for |
|---|---|---|
| 5% | 8,547 | 17,351 |
| 10% | 2,137 | 4,403 |
| 15% | 950 | 1,986 |
| 20% | 535 | 1,135 |
| 30% | 238 | 519 |

The total is above twice the group size because a random split is rarely
exactly even (plan, section 7). With the chain's own figures:

```bash
node scripts/b2b-sample-size.js --mean ____ --sd ____ --lift ____
```

## How many votes

Trusted votes needed in Strong, and the same again in Low:

| If the true yes shares were | Votes in each |
|---|---|
| 50% in Low, 70% in Strong | 93 |
| 50% in Low, 60% in Strong | 388 |

These shares are assumptions too. Low fills slowest, because people rarely buy
a poor match. Expect number 2 to take longer than number 1, or to end with
"no result", and tell the chain so at the start.

## How long

| When | What happens |
|---|---|
| Before day 1 | Coverage report on the menu; past figures; sample size; plan filled in and committed |
| Days 1 to 90 | The pilot. Nothing is read, and it is not stopped early |
| By day 104 | The chain decides whether to carry on, from the plan's checklist (widget works, menu readable, shoppers turn it on, they vote) |
| Day 150 on | The export: 60 days after the last day, so repeat purchases have time to happen |
| After that | The report, read once, then the case study |

Weeks needed = total to plan for ÷ new signed-in shoppers a week. If that is
more than about 13, 90 days will not be enough. Say so before the first day
and choose: run longer, add locations, or look for a larger lift.

## Does it pay for itself?

The calculator at `/dispensaries/roi/` gives the break-even sales lift from
the chain's sales, margin and a price. Three cautions when setting it beside
the pilot:

- **Use the lift on the sales NOSE could reach**, not on all sales. The pilot
  measures signed-in shoppers' inhalable orders only.
- **Above zero is not the same as above break-even.** To say NOSE paid for
  itself, the lower end of the interval must clear break-even: the break-even
  lift × the control group's orders per shopper. This also takes average order
  value as unchanged, so check the guardrail.
- **A small break-even lift is hard to prove.** If it comes out at a few
  percent, a pilot can show that NOSE raised orders and still not show that it
  covered its price. Don't claim the second.

## What each result means

| Number 1 | Number 2 | What we say | What we do |
|---|---|---|---|
| Up | Holds | More orders, and closer matches smell closer | Case study; talk about more stores |
| Up | No difference, or no result | More orders; we can't say the match is why | Case study with that sentence in it; keep collecting votes |
| No difference | Holds | The match holds; no change in orders shown | Published; rethink where the widget sits |
| No difference | No difference, or no result | Neither shown | Published; the method is revised if Strong failed to beat Low |
| Down | Any | Fewer orders | Published; the widget comes off |

"No difference shown" means the pilot could not tell, not that there was none.

## The case study

After the export, from the Codespace:

```bash
node scripts/b2b-case-study.js b2b-out/<slug>/<file>.csv --store <slug>
```

It fills `docs/B2B-CASE-STUDY.md` from the same figures as the pilot report
and writes `b2b-out/<slug>/case-study.md`. While the pilot is running it
refuses. If it ended short, it says so and gives no rate. What only a person
knows is left as **TO FILL**, and the script lists every one.
`--sample` shows it with made-up data under a banner.
