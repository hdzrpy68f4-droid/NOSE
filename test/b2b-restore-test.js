#!/usr/bin/env node
'use strict';
/* NOSE for dispensaries - a rehearsal of a LOGICAL restore of schema b2b,
 * offline, on PGlite, with made-up data only.
 *
 *   node test/b2b-restore-test.js     -> "b2b-restore clean", or FAIL lines and exit 1
 *
 * A fresh database from supabase/migrations is loaded with stores, keys,
 * batches and readings; the b2b data is exported; a second fresh database is
 * built from the migrations and the export alone; and the two are compared:
 * row counts, content, the identity sequence, the grants of role nose_b2b,
 * the keys, and netlify/functions/b2b-feed.js's reply, byte for byte.
 *
 * WHAT THIS DOES NOT TEST: Supabase's backups, point-in-time recovery,
 * pg_dump or pg_restore, a real network or a real database's roles. Role
 * nose_b2b is made by the migrations with no password; a real restore into a
 * new project would need scripts/set-b2b-password.js and a new address in
 * Netlify. Votes and pinned releases are in Netlify Blobs, not in this
 * database, and nothing here covers them.
 *
 * The export and restore below take a query function and nothing else: no
 * address, no environment. Nothing here can reach a real database.
 * Aroma and flavour only.
 */

for (const k of ['NOSE_DB_URL', 'NOSE_DB_ADMIN_URL', 'NOSE_B2B_DB_URL', 'B2B_ENABLED', 'NETLIFY_SITE_ID', 'NETLIFY_AUTH_TOKEN']) delete process.env[k];

const fs = require('fs');
const Module = require('module');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const LIB = path.join(ROOT, 'netlify/functions/lib');
const MIGRATIONS = path.join(ROOT, 'supabase/migrations');

let finished = false;
process.on('exit', code => {
  if (!finished && code === 0) {
    process.stderr.write('b2b-restore: stopped before the last check - NOT clean\n');
    process.exitCode = 1;
  }
});

let failures = 0;
function check(label, actual, expected) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (!ok) failures++;
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${label}${ok ? '' : `\n        got  ${JSON.stringify(actual).slice(0, 600)}\n        want ${JSON.stringify(expected).slice(0, 600)}`}`);
}

/* pg, stood in for: the functions' statements run as nose_b2b on whichever
   database `current` names. */
let current = null;
class FakeClient {
  on() {}
  async connect() {}
  async query(sql, params) {
    await current.exec('set role nose_b2b');
    try { return await current.query(sql, params); } finally { await current.exec('reset role'); }
  }
  async end() {}
}
const FAKE_PG = path.join(ROOT, 'test', '.b2b-restore-test-pg.js');
{
  const m = new Module(FAKE_PG, module);
  m.filename = FAKE_PG; m.loaded = true; m.exports = { Client: FakeClient };
  require.cache[FAKE_PG] = m;
  const resolve = Module._resolveFilename;
  Module._resolveFilename = function (request, ...rest) { return request === 'pg' ? FAKE_PG : resolve.call(this, request, ...rest); };
}

const { loadFunctions, makeBlobs } = require(path.join(ROOT, 'test/lib/functions-harness.js'));
const version = require(path.join(LIB, 'version.js'));
const b2b = require(path.join(LIB, 'b2b-store.js'));
const admin = require(path.join(ROOT, 'scripts/b2b-store.js'));

/* -------------------------------------------------- the export and restore */

/* In the order their foreign keys need. A table a later migration adds makes
   the check below fail until it is placed here. */
const TABLES = ['stores', 'store_keys', 'batches', 'batch_reads', 'demand_weeks', 'demand_products'];
const IDENTITY = 'b2b.stores_id_seq';

/* Every row as JSON text, kept as text so no number passes through
   JavaScript; and the identity sequence's last value. */
async function exportB2b(query) {
  const rows = {};
  for (const t of TABLES) rows[t] = (await query(`select coalesce(jsonb_agg(to_jsonb(x) order by to_jsonb(x)::text), '[]')::text as j from b2b.${t} x`)).rows[0].j;
  const seq = (await query(`select last_value::text as v, is_called from ${IDENTITY}`)).rows[0];
  return { rows, seq: { value: seq.v, called: seq.is_called } };
}

/* Into a database holding the migrations and no b2b row, in one transaction. */
async function restoreB2b(query, data, { sequence = true } = {}) {
  await query('begin');
  try {
    for (const t of TABLES) {
      await query(`insert into b2b.${t} overriding system value select * from jsonb_populate_recordset(null::b2b.${t}, $1::jsonb)`, [data.rows[t]]);
    }
    if (sequence) await query(`select setval('${IDENTITY}', $1::bigint, $2::boolean)`, [data.seq.value, data.seq.called]);
    await query('commit');
  } catch (e) {
    await query('rollback');
    throw e;
  }
}

/* What nose_b2b may do: every privilege on every schema, table, sequence and
   function of both schemas. */
const GRANTS_SQL = `
  select 'schema' as kind, n.nspname as name, p.priv, has_schema_privilege('nose_b2b', n.oid, p.priv) as held
    from pg_namespace n, unnest(array['USAGE','CREATE']) as p(priv) where n.nspname in ('b2b','nose')
  union all
  select 'table', n.nspname || '.' || c.relname, p.priv, has_table_privilege('nose_b2b', c.oid, p.priv)
    from pg_class c join pg_namespace n on n.oid = c.relnamespace, unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) as p(priv)
   where n.nspname in ('b2b','nose') and c.relkind in ('r','v')
  union all
  select 'sequence', n.nspname || '.' || c.relname, p.priv, has_sequence_privilege('nose_b2b', c.oid, p.priv)
    from pg_class c join pg_namespace n on n.oid = c.relnamespace, unnest(array['USAGE','SELECT','UPDATE']) as p(priv)
   where n.nspname in ('b2b','nose') and c.relkind = 'S'
  union all
  select 'function', n.nspname || '.' || f.proname || '(' || pg_get_function_identity_arguments(f.oid) || ')', 'EXECUTE', has_function_privilege('nose_b2b', f.oid, 'EXECUTE')
    from pg_proc f join pg_namespace n on n.oid = f.pronamespace where n.nspname in ('b2b','nose')
  order by 1, 2, 3`;

async function main() {
  const [feedFn] = await loadFunctions(makeBlobs(), ['netlify/functions/b2b-feed.js']);
  const { PGlite } = await import('@electric-sql/pglite');
  const migrations = fs.readdirSync(MIGRATIONS).filter(f => f.endsWith('.sql')).sort();
  const fresh = async () => {
    const db = new PGlite();
    for (const f of migrations) await db.exec(fs.readFileSync(path.join(MIGRATIONS, f), 'utf8'));
    return db;
  };
  const q = db => (sql, params) => db.query(sql, params);
  const asB2b = db => ({ query: async (sql, params) => {
    await db.exec('set role nose_b2b');
    try { return await db.query(sql, params); } finally { await db.exec('reset role'); }
  } });

  const fakeUrl = new URL('postgresql://aws-0-us-east-1.pooler.supabase.com:6543/postgres');
  fakeUrl.username = 'nose_b2b.abcdefghijklmnopqrst';
  fakeUrl.password = 'not-a-real-password';
  process.env.NOSE_B2B_DB_URL = fakeUrl.toString();
  process.env.B2B_ENABLED = '1';
  version.pin({ parserVersion: 'abc1234', extractorVersion: 'abc123456789', deployContext: 'production' });

  /* ------------------------------------------------------------ the source */

  const source = await fresh();
  const sdb = { query: q(source) };
  const command = async (db, argv) => {
    const lines = [];
    await admin.runCommand(admin.parseArgs(argv), { db: { query: q(db) }, log: l => lines.push(String(l)) });
    return [...lines.join('\n').matchAll(/n[sp]k_[0-9a-f]{64}/g)].map(m => m[0]);
  };
  const pair = keys => ({ secret: keys.find(k => k.startsWith('nsk_')), key: keys.find(k => k.startsWith('npk_')) });
  const create = async (db, slug) => pair(await command(db, ['create', slug, '--name', `Made-up ${slug}`, '--origin', `https://${slug}.example`]));
  const rotated = await create(source, 'rose');
  const rose = pair(await command(source, ['rotate-keys', 'rose']));
  await command(source, ['add-origin', 'rose', 'https://www.rose.example']);
  const cedar = await create(source, 'cedar');
  await command(source, ['revoke', 'cedar', '--secret']);
  /* a store made and removed: the sequence is then past the largest id left */
  await create(source, 'gone');
  await source.exec(`delete from b2b.store_keys where store_id = (select id from b2b.stores where slug = 'gone'); delete from b2b.stores where slug = 'gone'`);
  const idOf = async slug => (await source.query('select id::text as id from b2b.stores where slug = $1', [slug])).rows[0].id;
  const roseId = await idOf('rose');
  const cedarId = await idOf('cedar');
  await source.query('update b2b.stores set window_months = 18, guardrail_thc_points = 2.5, guardrail_cbd_points = 0.125, created_on = created_on - 90 where id = $1::bigint', [roseId]);
  await source.exec('update b2b.store_keys set created_on = created_on - 40');

  const batch = (id, position, over = {}) => ({
    batch_id: id, product_id: `P-${id}`, list_position: position, category: 'flower', route: 'smoking', name: `Made-up Jar ${id}`,
    brand: 'Made-up Brand', coa_url: `https://lab.example/${id}.pdf?sample=${id}`, product_url: `https://rose.example/p/${id}`,
    in_stock: true, thc_percent: 21.375, cbd_percent: 0.0625, ...over
  });
  const roseBatches = [batch('A', 2), batch('B', 3, { name: 'Quote " comma , é 🌿 \\ back' }), batch('C', 4),
    batch('D', 5, { brand: null, coa_url: null, product_url: null, thc_percent: null, cbd_percent: null }), batch('E', 6), batch('F', 7)];
  await b2b.applyCatalog(roseId, roseBatches, roseBatches.map(b => b.batch_id), { client: asB2b(source) });
  await b2b.applyCatalog(cedarId, [batch('A', 2)], ['A'], { client: asB2b(source) });
  const accepted = { usable: true, lab: 'Made-up Lab', productClass: 'flower', terps: { limonene: 0.512, myrcene: 0.1230000001, linalool: 0 },
    totalTerpenes: 1.635, moisture: 11.4, waterActivity: 0.55, harvestOn: '2026-08-01', testedOn: '2026-08-12', reportOn: '2026-08-14',
    readBy: 'forward', warnings: ['made-up, with "quotes"'], batch: 'A-REPORT', labId: 'LAB-1', novelty: ['x'] };
  const read = (store, id, output, url = `https://lab.example/${id}.pdf?sample=${id}`) => b2b.upsertRead(store, id, output, { client: asB2b(source), readUrl: url });
  await read(roseId, 'A', accepted);
  await read(roseId, 'B', { usable: false, rejectReasons: ['made-up reason, one', 'made-up reason {two}'], lab: 'Made-up Lab' });
  await b2b.upsertUnfetched(roseId, 'C', 'https://lab.example/C.pdf?sample=C', 'made-up: the link gave no report', { client: asB2b(source) });
  /* E: read while it had an older link, which the store then corrects: a write
     lands only for the batch's current link (since 2026-12-04). */
  const linkOfE = url => source.query(`update b2b.batches set coa_url = $1 where batch_id = 'E'`, [url]);
  await linkOfE('https://lab.example/an-older-link.pdf');
  await read(roseId, 'E', accepted, 'https://lab.example/an-older-link.pdf');
  await linkOfE('https://lab.example/E.pdf?sample=E');
  await read(cedarId, 'A', { ...accepted, totalTerpenes: 2.001 });
  /* the next upload drops F: kept, out of stock */
  await b2b.applyCatalog(roseId, roseBatches.slice(0, 5), roseBatches.slice(0, 5).map(b => b.batch_id), { client: asB2b(source) });
  await source.exec(`update b2b.batches set first_listed_on = first_listed_on - 60;
                     update b2b.batches set last_listed_on = last_listed_on - 20 where batch_id = 'F';
                     update b2b.batch_reads set read_on = read_on - 15`);
  await source.query(`insert into b2b.demand_weeks values ($1::bigint, '2026-10-05', 2, 500, 300, 700, 100, 250, 150)`, [roseId]);
  await source.query(`insert into b2b.demand_products values ($1::bigint, '2026-10-05', 'P-A', 1, 1)`, [roseId]);

  /* ----------------------------------------------------- export and restore */

  const inCatalog = (await source.query(`select table_name as t from information_schema.tables where table_schema = 'b2b' and table_type = 'BASE TABLE'`)).rows.map(r => r.t).sort();
  check('the export covers every table of schema b2b', [...TABLES].sort(), inCatalog);
  const sequences = (await source.query(`select n.nspname || '.' || c.relname as s from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'b2b' and c.relkind = 'S'`)).rows.map(r => r.s);
  check('...and its one sequence', sequences, [IDENTITY]);

  const data = await exportB2b(q(source));
  const counts = async db => Object.fromEntries(await Promise.all(TABLES.map(async t => [t, (await db.query(`select count(*)::int as n from b2b.${t}`)).rows[0].n])));
  const sourceCounts = await counts(source);
  check('the made-up source holds two stores, their keys (working and revoked), batches and readings', sourceCounts,
    { stores: 2, store_keys: 6, batches: 7, batch_reads: 5, demand_weeks: 1, demand_products: 1 });

  const target = await fresh();
  check('a second database from the migrations alone holds no b2b row', await counts(target), { stores: 0, store_keys: 0, batches: 0, batch_reads: 0, demand_weeks: 0, demand_products: 0 });
  await restoreB2b(q(target), data);
  check('restored: the same row counts', await counts(target), sourceCounts);
  const again = await exportB2b(q(target));
  for (const t of TABLES) check(`restored: ${t}, every column of every row, as exported`, again.rows[t], data.rows[t]);
  /* and apart from the export's own reading of them: each row as the database writes it */
  const asText = async (db, t) => (await db.query(`select x::text as r from b2b.${t} x order by 1`)).rows.map(r => r.r);
  for (const t of TABLES) check(`restored: ${t}, each row as text, as in the source database`, await asText(target, t), await asText(source, t));
  check('restored: the identity sequence where it was, past a removed store', again.seq, data.seq);
  let second = null;
  try { await restoreB2b(q(target), data); } catch (e) { second = e.code; }
  check('restoring a second time into the same database is refused whole (unique violation), changing nothing',
    [second, await counts(target)], ['23505', sourceCounts]);

  /* --------------------------------------------------------------- grants */

  const grants = async db => (await db.query(GRANTS_SQL)).rows.map(r => `${r.kind} ${r.name} ${r.priv} ${r.held}`);
  const held = list => list.filter(l => l.endsWith(' true'));
  const sourceGrants = await grants(source);
  check('grants: nose_b2b may do the same in the restored database as in the source', await grants(target), sourceGrants);
  check('...reads stores and keys; reads, adds and updates batches and readings; deletes nothing; nothing in schema nose',
    held(sourceGrants).filter(l => l.startsWith('table ')),
    ['batch_reads', 'batches', 'demand_products', 'demand_weeks'].flatMap(t => ['INSERT', 'SELECT', 'UPDATE'].map(p => `table b2b.${t} ${p} true`))
      .concat(['store_keys', 'stores'].map(t => `table b2b.${t} SELECT true`)));
  const refused = async sql => { try { await asB2b(target).query(sql); return null; } catch (e) { return e.code; } };
  check('...and in practice: delete, and a change to a store, are refused to it',
    [await refused('delete from b2b.batches'), await refused('delete from b2b.batch_reads'), await refused('update b2b.stores set window_months = 1')],
    ['42501', '42501', '42501']);

  /* ------------------------------------------------------ keys and the feed */

  const who = async (db, keys) => Promise.all(keys.map(async k => {
    const found = await (k.startsWith('nsk_') ? b2b.storeForSecretKey : b2b.storeForKey)(k, { client: asB2b(db) });
    return found ? found.slug : null;
  }));
  const keys = [rose.secret, rose.key, cedar.key, cedar.secret, rotated.secret, rotated.key];
  const want = ['rose', 'rose', 'cedar', null, null, null];
  check('keys: in the source, the working ones name their store; revoked and rotated-away ones name none', await who(source, keys), want);
  check('keys: the same, with the same key strings, after the restore', await who(target, keys), want);

  const feed = async (db, key, origin) => {
    current = db;
    const res = await feedFn(new Request(`https://nose-app.com/.netlify/functions/b2b-feed?key=${key}`, { headers: { origin } }));
    return [res.status, [...res.headers], Buffer.from(await res.arrayBuffer()).toString('base64')];
  };
  for (const [label, key, origin] of [['rose', rose.key, 'https://rose.example'], ['rose, its added origin', rose.key, 'https://www.rose.example'],
    ['cedar', cedar.key, 'https://cedar.example']]) {
    const before = await feed(source, key, origin);
    const after = await feed(target, key, origin);
    check(`feed (${label}): 200, and the restored database's reply is byte for byte the source's`,
      [before[0], after], [200, before]);
  }
  const body = JSON.parse(Buffer.from((await feed(target, rose.key, 'https://rose.example'))[2], 'base64'));
  check('...the compared feed is not a trivial one: six batches, one out of stock, one accepted reading with figures',
    [body.batches.length, body.batches.filter(b => !b.in_stock).map(b => b.batch_id), body.batches.filter(b => b.terps).map(b => b.batch_id)], [6, ['F'], ['A']]);

  /* ------------------------------------------------- after the restore */

  const made = await create(target, 'after');
  const newId = (await target.query(`select id::text as id from b2b.stores where slug = 'after'`)).rows[0].id;
  check('after the restore a new store can be made, with an id never used before', [Number(newId) > 3, (await who(target, [made.key]))[0]], [true, 'after']);
  const skipped = await fresh();
  await restoreB2b(q(skipped), data, { sequence: false });
  let collided = null;
  try { await create(skipped, 'after'); } catch (e) { collided = e.code || 'refused'; }
  check('...which needs the sequence step: restored without it, the next store cannot be made', collided !== null, true);

  finished = true;
  if (failures) { console.log(`b2b-restore: ${failures} FAIL`); process.exit(1); }
  console.log('b2b-restore clean');
}

main().catch(e => { console.error(`FAIL  ${e && e.stack ? e.stack : e}`); process.exit(1); });
