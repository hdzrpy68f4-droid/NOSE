'use strict';
/* NOSE for dispensaries - aroma demand: a store's weekly totals, written one
 * contribution at a time and read back for its own page. PARSER-HANDOFF s14,
 * "Aroma demand".
 *
 *   demandEnabled()                    the switch: B2B_DEMAND_ENABLED=1 as well
 *                                      as everything b2bEnabled() asks
 *   contribute(key, origin, {mix, close, related})
 *                                      a PUBLIC key's store, its origin rule,
 *                                      then the totals: 'kept' or 'capped', or
 *                                      { refused: 'key' | 'origin' }
 *   demandFor(key)                     a VIEW key's store and nothing of any
 *                                      other: the page's figures, or null
 *
 * WHAT IS HELD BACK, HERE, BEFORE A REPLY IS BUILT:
 *   - a week with fewer than MIN_SHOPPERS contributions: { week, enough: false },
 *     with neither its shares nor its count
 *   - the week still running, always: a total seen at 10 and again at 11 would
 *     give the eleventh away by subtraction
 *   - a product fewer than MIN_SHOPPERS matched; and its Close match and Related
 *     profile counts when either is under it, leaving their total
 *   - in the monthly report, all of the above again: it is added up only from
 *     weeks and product-weeks of MIN_SHOPPERS or more, so taking the weekly
 *     figures away from it leaves nothing. What it leaves out makes a count
 *     "at least" or "at most", never a guess
 *
 * ONE STORE AT A TIME. The store comes from the key's own row, never from the
 * request. Every statement names it, and runs inside inStore(), which sets
 * b2b.store_id for one transaction: the policies on the two demand tables
 * compare every row with it.
 *
 * Nothing here logs. */

const b2b = require('./b2b-store');
const flag = require('./b2b-flag');

const MIX_KEYS = Object.freeze(['citrus', 'earthy', 'spice', 'pine', 'floral', 'herbal']);   // js/aroma-bar's order; the test compares
const MIN_SHOPPERS = 10;
const WEEKS = 8;
const TOP_PRODUCTS = 10;
const WEEKLY_CAP = 5000;
const TENTHS = 1000;
const FEW_ONE_IN = 4;   // "matched few": fewer than one in four of the month's counts. Chosen 2026-12-28, not tested against sales

const demandEnabled = (env = process.env) => env.B2B_DEMAND_ENABLED === '1' && flag.b2bEnabled(env);

const THIS_WEEK = `date_trunc('week', now() at time zone 'UTC')::date`;

const PUBLIC_STORE_SQL = `
  select s.id::text as store_id, to_json(s.allowed_origins) as allowed_origins
    from b2b.store_keys k join b2b.stores s on s.id = k.store_id
   where k.key_sha256 = $1 and k.kind = 'public' and k.revoked_on is null`;
const VIEW_STORE_SQL = `
  select s.id::text as store_id, s.slug, s.display_name, ${THIS_WEEK}::text as this_week
    from b2b.store_keys k join b2b.stores s on s.id = k.store_id
   where k.key_sha256 = $1 and k.kind = 'view' and k.revoked_on is null`;

const ADD_WEEK_SQL = `
  insert into b2b.demand_weeks as d (store_id, week, contributions, ${MIX_KEYS.join(', ')})
  values ($1::bigint, ${THIS_WEEK}, 1, $2::int, $3::int, $4::int, $5::int, $6::int, $7::int)
  on conflict (store_id, week) do update
     set contributions = d.contributions + 1, ${MIX_KEYS.map(f => `${f} = d.${f} + excluded.${f}`).join(', ')}
   where d.contributions < ${WEEKLY_CAP}
  returning week::text as week`;
/* Only products this store has in stock: an id it does not list adds nothing. */
const ADD_PRODUCTS_SQL = `
  insert into b2b.demand_products as d (store_id, week, product_id, close, related)
  select $1::bigint, $2::date, p.product_id, p.close, p.related
    from jsonb_to_recordset($3::jsonb) as p (product_id text, close int, related int)
   where exists (select 1 from b2b.batches b
                  where b.store_id = $1::bigint and b.product_id = p.product_id and b.in_stock)
  on conflict (store_id, week, product_id) do update
     set close = d.close + excluded.close, related = d.related + excluded.related`;

const WEEKS_SQL = `
  select week::text as week, contributions, ${MIX_KEYS.map(f => `${f}::text as ${f}`).join(', ')}
    from b2b.demand_weeks
   where store_id = $1::bigint and week >= $2::date and week < $3::date
   order by week`;
/* The last complete week's products still in stock, most matched first; a tie
   goes to the store's own order. A product is named by its first listed batch. */
const PRODUCTS_SQL = `
  select p.product_id, b.name, b.brand, p.close, p.related
    from b2b.demand_products p
    join lateral (select b.name, b.brand, b.list_position from b2b.batches b
                   where b.store_id = $1::bigint and b.product_id = p.product_id and b.in_stock
                   order by b.list_position, b.batch_id collate "C" limit 1) b on true
   where p.store_id = $1::bigint and p.week = $2::date - 7 and p.close + p.related >= ${MIN_SHOPPERS}
   order by p.close + p.related desc, b.list_position, p.product_id collate "C"
   limit ${TOP_PRODUCTS}`;
const MONTH_PRODUCTS_SQL = `
  select product_id, week::text as week, close + related as matched
    from b2b.demand_products
   where store_id = $1::bigint and week >= $2::date and week < $3::date and close + related >= ${MIN_SHOPPERS}`;
/* The products in stock today, in the store's order, then those of $2 that are
   not. Each by its first listed batch, one in stock before one that is not. */
const LISTED_SQL = `
  select b.product_id, bool_or(b.in_stock) as in_stock, min(b.first_listed_on)::text as first_listed_on,
         (array_agg(b.name  order by b.in_stock desc, b.list_position, b.batch_id collate "C"))[1] as name,
         (array_agg(b.brand order by b.in_stock desc, b.list_position, b.batch_id collate "C"))[1] as brand,
         bool_or(b.in_stock and ${b2b.CURRENT_READ_SQL} and coalesce(r.usable, false)) as readable
    from b2b.batches b
    left join b2b.batch_reads r on r.store_id = b.store_id and r.batch_id = b.batch_id
   where b.store_id = $1::bigint
   group by b.product_id
  having bool_or(b.in_stock) or b.product_id = any($2::text[])
   order by bool_or(b.in_stock) desc, min(b.list_position) filter (where b.in_stock), b.product_id collate "C"`;
const MENU_SQL = `
  select case when ${b2b.CURRENT_READ_SQL} and r.usable then r.terps end as terps
    from b2b.batches b
    left join b2b.batch_reads r on r.store_id = b.store_id and r.batch_id = b.batch_id
   where b.store_id = $1::bigint and b.in_stock
   order by b.list_position, b.batch_id collate "C"`;

/* One store's turn: b2b.store_id set for this transaction alone (true), which
   is all the transaction pooler can hold. Never set any other way. */
async function inStore(c, storeId, fn) {
  await c.query('begin');
  try {
    await c.query(`select set_config('b2b.store_id', $1, true)`, [storeId]);
    const out = await fn();
    await c.query('commit');
    return out;
  } catch (e) {
    await c.query('rollback').catch(() => {});
    throw e;
  }
}

async function contribute(key, origin, { mix, close, related }, opts = {}) {
  if (b2b.keyKind(key) !== 'public') return { refused: 'key' };
  return b2b._runEach(async c => {
    const s = (await c.query(PUBLIC_STORE_SQL, [b2b.keyHash(key)])).rows[0];
    if (!s) return { refused: 'key' };
    if (!b2b._originAllowed(s.allowed_origins, origin)) return { refused: 'origin' };
    return inStore(c, s.store_id, async () => {
      const week = (await c.query(ADD_WEEK_SQL, [s.store_id, ...MIX_KEYS.map(f => mix[f])])).rows[0];
      if (!week) return 'capped';
      const products = [...close.map(id => ({ product_id: id, close: 1, related: 0 })),
                        ...related.map(id => ({ product_id: id, close: 0, related: 1 }))];
      if (products.length) await c.query(ADD_PRODUCTS_SQL, [s.store_id, week.week, JSON.stringify(products)]);
      return 'kept';
    });
  }, opts);
}

const addDays = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

/* The complete weeks before `end`, a Monday: eight, or `count`; oldest first. A
   share is the mean of the week's shares, in percent to one decimal. */
function weeksOf(rows, end, count = WEEKS) {
  const byWeek = new Map(rows.map(r => [r.week, r]));
  return Array.from({ length: count }, (_, i) => {
    const week = addDays(end, 7 * (i - count));
    const r = byWeek.get(week);
    const n = r ? Number(r.contributions) : 0;
    if (n < MIN_SHOPPERS) return { week, enough: false };
    return { week, enough: true, shoppers: n, mix: Object.fromEntries(MIX_KEYS.map(f => [f, Math.round(Number(r[f]) / n) / 10])) };
  });
}
function productOf(r) {
  const close = Number(r.close), related = Number(r.related);
  const split = close >= MIN_SHOPPERS && related >= MIN_SHOPPERS;
  return { product_id: r.product_id, name: r.name, brand: r.brand ?? null, matched: close + related, ...(split ? { close, related } : {}) };
}

/* The month before the one this week began in. A week belongs to the month its
   Monday is in, so every week of it is over. */
function monthBefore(thisWeek) {
  const start = back => { const d = new Date(`${thisWeek.slice(0, 7)}-01T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() - back); return d.toISOString().slice(0, 10); };
  const firstMonday = day => addDays(day, (8 - new Date(`${day}T00:00:00Z`).getUTCDay()) % 7);
  const from = firstMonday(start(1)), end = firstMonday(start(0));
  return { month: start(1).slice(0, 7), from, end, count: (Date.parse(end) - Date.parse(from)) / (7 * 86400000), nextOn: firstMonday(start(-1)) };
}

/* The monthly report. `counts` adds up weekly counts: a shopper who shared in
   three weeks is three of them, and nothing here can tell. `busiest` is the
   most shoppers in one week, so the month had at least that many. A product's
   count adds the weeks it reached MIN_SHOPPERS; for a week it did not, the most
   it can have been is MIN_SHOPPERS - 1, and `exact` is false. */
function monthOf(period, weekRows, productRows, listed) {
  const weeks = weeksOf(weekRows, period.end, period.count).map(({ mix, ...w }) => w);
  const head = { month: period.month, nextOn: period.nextOn, weeks };
  const used = weekRows.filter(r => weeks.some(w => w.week === r.week && w.enough));
  if (!used.length) return { ...head, enough: false };
  const counts = used.reduce((n, r) => n + Number(r.contributions), 0);
  const mix = Object.fromEntries(MIX_KEYS.map(f => [f, Math.round(used.reduce((n, r) => n + Number(r[f]), 0) / counts) / 10]));

  const seen = new Map();
  for (const r of productRows) {
    const s = seen.get(r.product_id) || { matched: 0, weeks: 0 };
    seen.set(r.product_id, { matched: s.matched + Number(r.matched), weeks: s.weeks + 1 });
  }
  const all = listed.map(p => {
    const { matched, weeks: n } = seen.get(p.product_id) || { matched: 0, weeks: 0 };
    return { p, matched, most: matched + (used.length - n) * (MIN_SHOPPERS - 1), exact: n === used.length };
  });
  const named = p => ({ product_id: p.product_id, name: p.name, brand: p.brand ?? null });
  const top = all.filter(x => x.matched).sort((a, b) => b.matched - a.matched).slice(0, TOP_PRODUCTS);   // a tie keeps the listed order

  /* Few: in stock with a panel, listed since the first week counted, and under
     one in four even at the most it can have been. null: too few shoppers for
     any product to be told apart that way. */
  let few = null;
  if (used.length * (MIN_SHOPPERS - 1) * FEW_ONE_IN < counts) {
    const judged = all.filter(({ p }) => p.in_stock && p.readable && p.first_listed_on <= used[0].week);
    const under = judged.filter(x => x.most * FEW_ONE_IN < counts && !top.includes(x)).sort((a, b) => a.most - b.most);
    few = { judged: judged.length, found: under.length, products: under.slice(0, TOP_PRODUCTS).map(x => ({ ...named(x.p), atMost: x.most, exact: x.exact })) };
  }
  return { ...head, enough: true, counts, busiest: Math.max(...used.map(r => Number(r.contributions))), mix,
           top: top.map(x => ({ ...named(x.p), inStock: x.p.in_stock, matched: x.matched, exact: x.exact })), few };
}

async function demandFor(key, opts = {}) {
  if (b2b.keyKind(key) !== 'view') return null;
  return b2b._runEach(async c => {
    const s = (await c.query(VIEW_STORE_SQL, [b2b.keyHash(key)])).rows[0];
    if (!s) return null;
    return inStore(c, s.store_id, async () => {
      const weeks = weeksOf((await c.query(WEEKS_SQL, [s.store_id, addDays(s.this_week, -7 * WEEKS), s.this_week])).rows, s.this_week);
      const latest = weeks[WEEKS - 1];
      const products = latest.enough ? (await c.query(PRODUCTS_SQL, [s.store_id, s.this_week])).rows.map(productOf) : [];
      const menu = (await c.query(MENU_SQL, [s.store_id])).rows;
      const period = monthBefore(s.this_week), range = [s.store_id, period.from, period.end];
      const monthWeeks = (await c.query(WEEKS_SQL, range)).rows;
      const monthProducts = (await c.query(MONTH_PRODUCTS_SQL, range)).rows;
      const listed = (await c.query(LISTED_SQL, [s.store_id, [...new Set(monthProducts.map(r => r.product_id))]])).rows;
      return {
        slug: s.slug,
        page: { store: s.display_name, minimum: MIN_SHOPPERS, nextWeekOn: addDays(s.this_week, 7), weeks, products,
                menu: { inStock: menu.length, panels: menu.map(r => r.terps).filter(Boolean) },
                month: monthOf(period, monthWeeks, monthProducts, listed) }
      };
    });
  }, opts);
}

/* Votes per week, from their keys alone: votes/<slug>/<band>/<vote>/<day>/<random>.
   Under MIN_SHOPPERS the count is null, "fewer than 10". A vote does not say
   who sent it, so this counts votes, never shoppers. */
function votesByWeek(keys, weeks, bands) {
  const days = keys.map(k => k.split('/')).filter(p => p.length === 6 && bands.includes(p[2])).map(p => p[4]);
  return weeks.map(({ week }) => {
    const end = addDays(week, 7);
    const n = days.filter(d => d >= week && d < end).length;
    return { week, votes: n >= MIN_SHOPPERS ? n : null };
  });
}

module.exports = { demandEnabled, contribute, demandFor, votesByWeek, weeksOf, monthBefore, monthOf, productOf, inStore,
                   MIX_KEYS, MIN_SHOPPERS, WEEKS, TOP_PRODUCTS, WEEKLY_CAP, TENTHS, FEW_ONE_IN };
