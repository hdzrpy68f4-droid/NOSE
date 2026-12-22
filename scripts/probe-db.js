#!/usr/bin/env node
'use strict';
/* Probe the REAL Supabase project: the checks PGlite cannot make.
 *
 *   node scripts/probe-db.js
 *   NOSE_PUBLISHABLE_KEY=sb_publishable_... node scripts/probe-db.js
 *
 * Needs NOSE_DB_URL (the writer). NOSE_DB_ADMIN_URL adds the grant audit -
 * schema nose and, since 2026-10-07, schema b2b (PARSER-HANDOFF s14);
 * NOSE_B2B_DB_URL adds the checks made as nose_b2b, the dispensary role;
 * NOSE_PUBLISHABLE_KEY (public by design - Project Settings -> API Keys) adds
 * the Data API checks, for both schemas. Writes nothing that survives: the one
 * save it makes is inside a transaction that is rolled back, and nothing is
 * written to schema b2b at all - every statement it tries there is one the
 * role must be refused, inside a transaction that is rolled back as well.
 *
 * Exit 0 and "probe clean" only when every check that could run passed. A check
 * that cannot tell - a timeout, an answer from the wrong layer - fails; it is
 * never counted as a pass. test/probe-test.js checks that logic offline.
 */

const crypto = require('crypto');
const path = require('path');
const { clientConfig } = require(path.resolve(__dirname, '../netlify/functions/lib/store.js'));
const { scrub } = require(path.resolve(__dirname, '../netlify/functions/lib/db.js'));
const need = require('./lib/need-secret');

let failures = 0;
const ok = (label, pass, detail = '') => {
  if (!pass) failures++;
  console.log(`${pass ? 'ok  ' : 'FAIL'}  ${label}${!pass && detail ? `  (${detail})` : ''}`);
};
const info = msg => console.log(`info  ${msg}`);
const skip = msg => console.log(`skip  ${msg}`);

function writerTarget(raw) {
  const u = new URL(raw);
  const user = decodeURIComponent(u.username);
  const m = /^nose_writer\.([a-z0-9]+)$/.exec(user);
  return { u, user, ref: m && m[1] };
}

/* Supabase's shared pooler names a custom role "[ROLE].[PROJECT-REF]" (docs:
 * Connect to your database), so the dispensary role's address is read the
 * same way. */
function b2bTarget(raw) {
  const u = new URL(raw);
  const user = decodeURIComponent(u.username);
  const m = /^nose_b2b\.([a-z0-9]+)$/.exec(user);
  return { u, user, ref: m && m[1] };
}

async function connect(url, opts) {
  const { Client } = require('pg');
  const c = new Client(clientConfig(url, { timeoutMs: 5000, ...opts }));
  await c.connect();
  return c;
}

/* Each statement runs inside begin/rollback, as b2bRoleChecks' denied() does:
   if a grant ever drifted, a bare probe would otherwise really TRUNCATE parses
   or the withheld list (2026-11-30 audit). Never call it inside an open
   transaction - its rollback would end that one too. */
async function expectDenied(c, label, sql) {
  try {
    await c.query('begin');
    await c.query(sql);
    ok(label, false, 'the statement was allowed (rolled back)');
  } catch (e) {
    ok(label, e.code === '42501', `${e.code} ${scrub(e)}`);
  } finally {
    await c.query('rollback').catch(() => {});
  }
}

/* --- the Data API must not serve schema nose ------------------------------ */

/* The public reaches the Data API with the publishable key, so that is the key
 * these checks run with. A secret key (sb_secret_..., or a legacy JWT with role
 * service_role) would test the wrong role, so it is refused before anything is
 * sent. */
function isSecretKey(key) {
  if (/^sb_secret_/.test(key)) return true;
  const parts = key.split('.');
  if (parts.length !== 3) return false;
  try {
    return JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')).role === 'service_role';
  } catch {
    return false;
  }
}

/* A refusal proves something only if it is the Data API's own "this schema is
 * not exposed" answer: PostgREST's PGRST106, given before it looks at the role,
 * the path or the body. A refusal from anywhere else proves nothing - a wrong,
 * revoked or mistyped key gets 401 "Invalid API key" from the gateway, and a
 * publishable key sent as "Authorization: Bearer" fails JWT verification, so
 * either would pass a check that only asked "was it refused?". Hence:
 *
 *   PGRST106        pass - schema nose does not exist as far as the API knows
 *   2xx             FAIL - schema nose answered
 *   42501           FAIL - nose is exposed and only the grants stopped it; it
 *                          must not be exposed at all
 *   401/403, other  FAIL - refused before reaching the schema question
 *
 * The key travels in the apikey header only, as Supabase documents for
 * publishable keys. Returns [{ label, pass, detail }] and [{ info }] records;
 * main() prints them.
 *
 * One schema per call: nose, the archive, or b2b, the dispensary schema
 * (PARSER-HANDOFF s14) - Supabase exposes only public unless a schema is
 * added to "Exposed schemas" (docs: Using Custom Schemas), and neither may
 * ever be. Each request is harmless even if the schema were exposed: a read,
 * and a call the API roles cannot make. */
const SCHEMA_NOT_EXPOSED = 'PGRST106';

const DATA_API_REQUESTS = Object.freeze({
  nose: [
    ['GET documents with Accept-Profile: nose is refused as "schema not exposed"', '/documents',
      { headers: { 'Accept-Profile': 'nose' } }],
    ['POST rpc/save_scan with Content-Profile: nose is refused as "schema not exposed"', '/rpc/save_scan',
      { method: 'POST',
        headers: { 'Content-Profile': 'nose', 'Content-Type': 'application/json' },
        body: JSON.stringify({ payload: {} }) }]
  ],
  b2b: [
    ['GET store_keys with Accept-Profile: b2b is refused as "schema not exposed"', '/store_keys',
      { headers: { 'Accept-Profile': 'b2b' } }],
    ['POST rpc/holds_no_person with Content-Profile: b2b is refused as "schema not exposed"', '/rpc/holds_no_person',
      { method: 'POST',
        headers: { 'Content-Profile': 'b2b', 'Content-Type': 'application/json' },
        body: JSON.stringify({ doc: {} }) }]
  ]
});

async function dataApiChecks({ ref, key, schema = 'nose', fetchImpl = globalThis.fetch, timeoutMs = 10000 }) {
  if (!Object.prototype.hasOwnProperty.call(DATA_API_REQUESTS, schema)) {
    throw new TypeError(`dataApiChecks: no requests for schema ${schema}`);
  }
  const out = [];
  const check = (label, pass, detail = '') => out.push({ label, pass, detail });
  const note = text => out.push({ info: text });

  key = String(key || '').trim();
  if (!key) return out;
  if (isSecretKey(key)) {
    check('the Data API checks run with the publishable key', false,
      'this is a SECRET key - nothing was sent. Use the publishable key (sb_publishable_...) from Project Settings -> API Keys');
    return out;
  }

  const base = `https://${ref}.supabase.co/rest/v1`;
  const call = async (pathname, init) => {
    let res;
    try {
      res = await fetchImpl(base + pathname, { ...init, signal: AbortSignal.timeout(timeoutMs) });
    } catch (e) {
      return { failed: `request failed: ${scrub(e)}` };
    }
    const text = await res.text().catch(() => '');
    let code = null;
    try {
      const j = JSON.parse(text);
      if (j && typeof j.code === 'string' && j.code) code = j.code;
    } catch { /* not JSON, so not an answer from PostgREST */ }
    const said = text.split(key).join('[key]').replace(/\s+/g, ' ').slice(0, 160);
    return { status: res.status, ok: res.ok, code, said };
  };

  const requests = DATA_API_REQUESTS[schema].map(([label, pathname, init]) =>
    [label, pathname, { ...init, headers: { apikey: key, ...init.headers } }]);

  for (const [label, pathname, init] of requests) {
    const r = await call(pathname, init);
    if (r.failed) {
      check(label, false, `${r.failed} - inconclusive; run the probe again`);
    } else if (r.ok) {
      check(label, false, `HTTP ${r.status} - schema ${schema} ANSWERED through the Data API. Remove ${schema} from Exposed schemas (Project Settings -> Data API) now`);
    } else if (r.code === SCHEMA_NOT_EXPOSED) {
      check(label, true);
      note(`Data API: HTTP ${r.status} ${r.code} for ${pathname}`);
    } else if (r.code === '42501') {
      check(label, false, `HTTP ${r.status} 42501 - schema ${schema} is exposed to the Data API; the grants refused this, but ${schema} must not be exposed at all. Remove it from Exposed schemas (Project Settings -> Data API)`);
    } else if (r.status === 401 || r.status === 403) {
      check(label, false, `HTTP ${r.status} ${r.code || ''} ${r.said} - refused before the schema was even considered, so this proves nothing. Copy the publishable key again`.replace(/ +/g, ' '));
    } else {
      check(label, false, `HTTP ${r.status} ${r.code || 'no code'} ${r.said} - expected ${SCHEMA_NOT_EXPOSED}; inconclusive`);
    }
  }
  return out;
}

/* --- is Enforce SSL on? ---------------------------------------------------- */

/* What the pooler said to a plaintext connection that carried a WRONG
 * password. Supavisor checks SSL enforcement before authentication, and its
 * refusal reads "SSL connection is required for user: ...". Reaching "password
 * authentication failed" means plaintext got as far as the password check.
 * Anything else - a timeout, a reset, a temporary block - cannot tell, and is
 * not a pass. */
function classifyPlaintext(message) {
  const m = String(message || '');
  if (/SSL connection is required/i.test(m)) return 'enforced';
  if (/password authentication failed/i.test(m)) return 'off';
  return 'unknown';
}

/* --- schema b2b and nose_b2b (PARSER-HANDOFF s14) ----------------------------
 *
 * Exactly what nose_b2b holds, and nothing else: it reads the stores and their
 * keys, reads, adds and updates batches and readings, executes the two
 * checks on the tables it writes, and executes b2b.schedule_stores() - the
 * scheduled run's one read across stores, a definer function that runs as the
 * tables' owner (20261209121000). Row level security on batches and
 * batch_reads is all or nothing: off until the owner applies its last step,
 * then on for both with the one-store policy and never FORCEd. Never DELETE or TRUNCATE, never anything in
 * schema nose. A migration that changes what it holds changes these lists in
 * the same commit, so the probe fails loudly rather than drifting quietly.
 *
 * Both functions return [{ label, pass, detail }] records for main() to
 * print, and test/b2b-store-test.js runs them against a migrated database. */
const B2B_TABLES = Object.freeze(['stores', 'store_keys', 'batches', 'batch_reads']);
const B2B_GRANTS = Object.freeze({
  stores: ['SELECT'], store_keys: ['SELECT'],
  batches: ['INSERT', 'SELECT', 'UPDATE'], batch_reads: ['INSERT', 'SELECT', 'UPDATE']
});
const B2B_EXECUTE = Object.freeze(['b2b.holds_no_person(jsonb)', 'b2b.schedule_stores()', 'b2b.terps_ok(jsonb)']);
const B2B_NOT_EXECUTE = Object.freeze(['b2b.https_origins(text[])', 'b2b.refuse_personal_fields()']);
const TABLE_PRIVILEGES = Object.freeze(['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER']);
const B2B_PUSH = 'push the migration: npx supabase db push --db-url "$NOSE_DB_ADMIN_URL"';

/* Checks made AS nose_b2b. Every statement it tries is one it must be
 * refused, and each runs inside a transaction that is rolled back: even a
 * grant that should not be there changes nothing - a TRUNCATE included. A
 * refusal counts only when it names the object the privilege is on: refused
 * for some other reason - a CHECK's function, a sequence - it proves nothing
 * (PARSER-HANDOFF s13, "Assert the error text"). */
async function b2bRoleChecks(c) {
  const out = [];
  const check = (label, pass, detail = '') => out.push({ label, pass, detail });
  const denied = async (label, sql, object) => {
    try {
      await c.query('begin');
      await c.query(sql);
      check(label, false, 'the statement was allowed (rolled back)');
    } catch (e) {
      check(label, e.code === '42501' && String(e.message).endsWith(`permission denied for ${object}`), `${e.code} ${scrub(e)}`);
    } finally {
      await c.query('rollback').catch(() => {});
    }
  };

  const who = (await c.query('select current_user as u')).rows[0].u;
  check('connected as nose_b2b', who === 'nose_b2b', `connected as ${who}`);
  if (who !== 'nose_b2b') return out;

  const there = (await c.query(`select ${B2B_TABLES.map(t => `to_regclass('b2b.${t}') is not null`).join(' and ')} as present`)).rows[0];
  check('the b2b migration is pushed: b2b.stores, store_keys, batches, batch_reads', there.present === true, B2B_PUSH);
  if (there.present !== true) return out;

  for (const t of B2B_TABLES) {
    const has = (await c.query(`select ${TABLE_PRIVILEGES.map((p, i) => `has_table_privilege('b2b.${t}', '${p}') as p${i}`).join(', ')}`)).rows[0];
    const held = TABLE_PRIVILEGES.filter((p, i) => has[`p${i}`] === true);
    check(`nose_b2b holds exactly ${B2B_GRANTS[t].join(', ')} on b2b.${t}`,
      JSON.stringify([...held].sort()) === JSON.stringify(B2B_GRANTS[t]), `holds ${held.join(', ') || 'nothing'}`);
  }
  for (const t of B2B_TABLES) {
    await denied(`nose_b2b cannot DELETE from b2b.${t}`, `delete from b2b.${t} where false`, `table ${t}`);
    await denied(`nose_b2b cannot TRUNCATE b2b.${t}`, `truncate b2b.${t}`, `table ${t}`);
  }
  await denied('nose_b2b cannot add a store', `insert into b2b.stores (slug, display_name) select 'probe', 'probe' where false`, 'table stores');
  await denied('nose_b2b cannot change a store', 'update b2b.stores set display_name = display_name where false', 'table stores');
  await denied('nose_b2b cannot add a key', `insert into b2b.store_keys (store_id, kind, key_sha256) select 1, 'secret', '${'0'.repeat(64)}' where false`, 'table store_keys');
  await denied('nose_b2b cannot change a key (un-revoke one, say)', 'update b2b.store_keys set revoked_on = null where false', 'table store_keys');
  await denied('nose_b2b cannot read schema nose', 'select 1 from nose.parses limit 1', 'schema nose');
  await denied('nose_b2b cannot call nose.save_scan', `select nose.save_scan('{}'::jsonb)`, 'schema nose');

  const fnThere = (await c.query(`select to_regprocedure('b2b.schedule_stores()') is not null as present`)).rows[0];
  check('the schedule_stores migration is pushed: b2b.schedule_stores() exists', fnThere.present === true, B2B_PUSH);

  /* A missing function is that one failed check, not an early stop: naming it to
     has_function_privilege() would be an error, so it is left out of the rest. */
  const present = f => fnThere.present === true || f !== 'b2b.schedule_stores()';
  const fns = [...B2B_EXECUTE, ...B2B_NOT_EXECUTE].filter(present);
  const can = (await c.query(`select ${fns.map((f, i) => `has_function_privilege('${f}', 'EXECUTE') as f${i}`).join(', ')}`)).rows[0];
  const executes = fns.filter((f, i) => can[`f${i}`] === true);
  check(`nose_b2b executes ${B2B_EXECUTE.join(' and ')}, and not ${B2B_NOT_EXECUTE.join(' or ')}`,
    JSON.stringify(executes) === JSON.stringify(B2B_EXECUTE.filter(present)), `executes ${executes.join(', ') || 'none of them'}`);

  /* With the policies on, a connection that has named no store sees no batch
     and no reading: the setting is unset (or '' after a transaction that set
     it), which matches no store_id. Vacuous while they are off. */
  const rls = (await c.query(`select c.relname, c.relrowsecurity as on from pg_class c
                               where c.oid in ('b2b.batches'::regclass, 'b2b.batch_reads'::regclass)`)).rows;
  if (rls.every(t => t.on === true)) {
    const label = 'with no store named, nose_b2b sees no batch and no reading (row level security is on)';
    try {
      const seen = (await c.query('select (select count(*) from b2b.batches)::int as b, (select count(*) from b2b.batch_reads)::int as r')).rows[0];
      check(label, seen.b === 0 && seen.r === 0, `sees ${seen.b} batches, ${seen.r} readings`);
    } catch (e) {
      check(label, false, `the policy errors with no store named (${e.code}): it must read current_setting('b2b.store_id', true) through nullif`);
    }
  }
  return out;
}

/* Checks made AS THE ADMIN, from the catalog: who holds what in schema b2b,
 * and that neither application role reaches the other's schema. */
async function b2bAdminChecks(a) {
  const out = [];
  const check = (label, pass, detail = '') => out.push({ label, pass, detail });
  const one = async sql => (await a.query(sql)).rows[0];

  const there = await one(`select to_regnamespace('b2b') is not null as schema,
                                  exists (select 1 from pg_roles where rolname = 'nose_b2b') as role`);
  check('the b2b migration is pushed: schema b2b and role nose_b2b', there.schema === true && there.role === true, B2B_PUSH);
  if (there.schema !== true || there.role !== true) return out;
  /* 20261008150000_nose_b2b_read_source.sql (Prompt 3): five columns on
     batch_reads, which the reader and the upload write. */
  const source = await one(`select count(*)::int as n from information_schema.columns
                             where table_schema = 'b2b' and table_name = 'batch_reads'
                               and column_name in ('read_url', 'fetched', 'report_batch', 'report_lab_id', 'new_layout')`);
  check('the reading-source migration is pushed: b2b.batch_reads keeps the link a reading came from, whether it gave a report, ' +
        'the report\'s batch and lab ID, and whether its layout was new', source.n === 5, B2B_PUSH);
  /* 20261015010000_nose_b2b_tested_on.sql (2026-10-14): the day the lab
     finished, a date on batch_reads, and the check of its own that keeps it
     off a reading from a link that gave no report. */
  const tested = await one(`select exists (select 1 from information_schema.columns
                                            where table_schema = 'b2b' and table_name = 'batch_reads'
                                              and column_name = 'tested_on' and data_type = 'date') as col,
                                   exists (select 1 from pg_constraint
                                            where conrelid = to_regclass('b2b.batch_reads') and contype = 'c'
                                              and conname = 'tested_on_only_when_fetched') as chk`);
  check('the b2b tested_on migration is pushed: b2b.batch_reads keeps the day the lab finished',
    tested.col === true && tested.chk === true, B2B_PUSH);

  const role = await one(`select rolsuper, rolbypassrls, rolcreaterole, rolcreatedb, rolreplication, rolcanlogin
                            from pg_roles where rolname = 'nose_b2b'`);
  check('nose_b2b has no superuser, bypassrls, createrole, createdb or replication',
    !role.rolsuper && !role.rolbypassrls && !role.rolcreaterole && !role.rolcreatedb && !role.rolreplication, JSON.stringify(role));
  check('nose_b2b can log in', role.rolcanlogin === true, JSON.stringify(role));
  const member = await one(`select count(*)::int as n from pg_auth_members m where m.member = 'nose_b2b'::regrole`);
  check('nose_b2b is a member of no role, so it inherits nothing', member.n === 0, `member of ${member.n}`);

  const grantees = (await a.query(`
    select distinct coalesce(nullif(g.grantee::regrole::text, '-'), 'PUBLIC') as who
      from pg_class c join pg_namespace n on n.oid = c.relnamespace, aclexplode(c.relacl) g where n.nspname = 'b2b'
    union
    select distinct coalesce(nullif(g.grantee::regrole::text, '-'), 'PUBLIC')
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace, aclexplode(p.proacl) g where n.nspname = 'b2b'
    union
    select distinct coalesce(nullif(g.grantee::regrole::text, '-'), 'PUBLIC')
      from pg_namespace n, aclexplode(n.nspacl) g where n.nspname = 'b2b'`)).rows.map(r => r.who);
  const stray = grantees.filter(g => g !== 'postgres' && g !== 'nose_b2b');
  check('only postgres and nose_b2b hold any grant in schema b2b', stray.length === 0, `also: ${stray.join(', ')}`);

  const publicExec = await one(`
    select count(*)::int as n from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'b2b'
       and (p.proacl is null or exists (select 1 from aclexplode(p.proacl) g where g.grantee = 0))`);
  check('PUBLIC cannot execute any b2b function', publicExec.n === 0, `${publicExec.n} function(s)`);

  /* Granted directly, relation by relation - sequences included, which must
     hold nothing - and function by function. */
  const rels = (await a.query(`
    select c.relname,
           coalesce((select string_agg(distinct g.privilege_type, ',' order by g.privilege_type)
                       from aclexplode(c.relacl) g where g.grantee = 'nose_b2b'::regrole), '') as privs
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'b2b' and c.relkind in ('r', 'p', 'v', 'm', 'f', 'S')
     order by c.relname`)).rows;
  const wrong = rels.filter(r => r.privs !== (B2B_GRANTS[r.relname] || []).join(','))
                    .map(r => `${r.relname}: ${r.privs || 'nothing'}`);
  const missing = B2B_TABLES.filter(t => !rels.some(r => r.relname === t));
  check('nose_b2b holds exactly SELECT on stores and store_keys, SELECT, INSERT and UPDATE on batches and batch_reads, and nothing else in b2b',
    wrong.length === 0 && missing.length === 0, [...wrong, ...missing.map(t => `${t} missing`)].join('; '));
  const executes = (await a.query(`
    select p.oid::regprocedure::text as f
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace, aclexplode(p.proacl) g
     where n.nspname = 'b2b' and g.grantee = 'nose_b2b'::regrole and g.privilege_type = 'EXECUTE'
     order by 1`)).rows.map(r => r.f);
  check(`nose_b2b executes exactly ${B2B_EXECUTE.join(', ')}`,
    JSON.stringify(executes) === JSON.stringify([...B2B_EXECUTE].sort()), `executes ${executes.join(', ') || 'nothing'}`);
  /* Row level security (step 3 of the 2026-12-09 audit), all or nothing. */
  const rlsRows = (await a.query(`
    select c.relname, c.relrowsecurity as on, c.relforcerowsecurity as forced,
           (select json_agg(json_build_object('name', p.polname, 'cmd', p.polcmd,
                    'roles', (select json_agg(r.rolname order by r.rolname) from pg_roles r where r.oid = any (p.polroles)),
                    'public', 0 = any (p.polroles),
                    'using', pg_get_expr(p.polqual, p.polrelid), 'check', pg_get_expr(p.polwithcheck, p.polrelid)))
              from pg_policy p where p.polrelid = c.oid) as policies
      from pg_class c where c.oid in ('b2b.batches'::regclass, 'b2b.batch_reads'::regclass) order by c.relname`)).rows;
  check('FORCE ROW LEVEL SECURITY is off on batches and batch_reads: the owner (admin scripts, db push, pg_dump, schedule_stores) must see every row',
    rlsRows.length === 2 && rlsRows.every(t => t.forced === false), JSON.stringify(rlsRows.map(t => [t.relname, t.forced])));
  const policyOk = t => t.on === true && Array.isArray(t.policies) && t.policies.length === 1 && t.policies[0].cmd === '*' &&
    JSON.stringify(t.policies[0].roles) === '["nose_b2b"]' && t.policies[0].public === false &&
    /b2b\.store_id/.test(t.policies[0].using || '') && /b2b\.store_id/.test(t.policies[0].check || '');
  const allOn = rlsRows.length === 2 && rlsRows.every(t => t.on === true), noneOn = rlsRows.length === 2 && rlsRows.every(t => t.on === false);
  check('row level security on batches and batch_reads is all or nothing: off on both, or on both with one policy each - FOR ALL, TO nose_b2b alone, USING and WITH CHECK on b2b.store_id',
    (noneOn && rlsRows.every(t => !t.policies)) || (allOn && rlsRows.every(policyOk)),
    JSON.stringify(rlsRows.map(t => [t.relname, t.on, t.policies])));
  const fn = await one(`select p.prosecdef, p.proconfig, pg_get_userbyid(p.proowner) as owner,
                              p.proowner = (select relowner from pg_class where oid = 'b2b.batches'::regclass) as owns_batches,
                              p.proowner = (select relowner from pg_class where oid = 'b2b.batch_reads'::regclass) as owns_reads
                         from pg_proc p where p.oid = to_regprocedure('b2b.schedule_stores()')`);
  check('b2b.schedule_stores() exists, is SECURITY DEFINER with an empty search_path, and is owned by the owner of both tables - owned by anyone else the policies would hide every batch from it (NULL days, no error)',
    !!fn && fn.prosecdef === true && fn.owns_batches === true && fn.owns_reads === true && fn.owner !== 'nose_b2b' &&
    Array.isArray(fn.proconfig) && fn.proconfig.some(x => /^search_path=("")?$/.test(x)), JSON.stringify(fn));
  const defaults = await one(`select count(*)::int as n from pg_default_acl d join pg_namespace n on n.oid = d.defaclnamespace
                               where n.nspname = 'b2b'`);
  check('schema b2b has no default privileges: a new table there is granted nothing until its migration says so',
    defaults.n === 0, `${defaults.n} default ACL row(s)`);

  /* Apart: neither role holds anything in the other's schema - no grant, and
     no USAGE through anything it belongs to. */
  const apart = await one(`
    select has_schema_privilege('nose_b2b', 'nose', 'USAGE') as b2b_in_nose,
           exists (select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace, aclexplode(c.relacl) g
                    where n.nspname = 'nose' and g.grantee = 'nose_b2b'::regrole)
        or exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace, aclexplode(p.proacl) g
                    where n.nspname = 'nose' and g.grantee = 'nose_b2b'::regrole) as b2b_grant_in_nose,
           (select has_schema_privilege(r.oid, 'b2b', 'USAGE') from pg_roles r where r.rolname = 'nose_writer') as writer_in_b2b`);
  check('nose_b2b holds nothing in schema nose', apart.b2b_in_nose === false && apart.b2b_grant_in_nose === false, JSON.stringify(apart));
  check('nose_writer holds nothing in schema b2b', apart.writer_in_b2b !== true, JSON.stringify(apart));

  const api = (await a.query(`
    select r.rolname,
           has_schema_privilege(r.rolname, 'b2b', 'USAGE') as schema_usage,
           has_table_privilege(r.rolname, 'b2b.store_keys', 'SELECT') as can_select
      from pg_roles r where r.rolname in ('anon', 'authenticated', 'service_role')`)).rows;
  for (const r of api) {
    check(`${r.rolname} cannot reach schema b2b`, !r.schema_usage && !r.can_select, JSON.stringify(r));
  }
  return out;
}

async function main() {
  const writerUrl = process.env.NOSE_DB_URL;
  if (!writerUrl) {
    console.error(`FAIL: ${need.missingSentence(['NOSE_DB_URL'])}`);
    process.exit(1);
  }

  /* --- the writer's address ---------------------------------------------- */
  const t = writerTarget(writerUrl);
  ok('NOSE_DB_URL user is nose_writer.<project-ref>', !!t.ref, `got "${t.user}"`);
  ok('NOSE_DB_URL host is the shared pooler', t.u.hostname.endsWith('.pooler.supabase.com'), t.u.hostname);
  ok('NOSE_DB_URL port is 6543 (transaction mode)', t.u.port === '6543', `got ${t.u.port}`);

  /* --- TLS and identity -------------------------------------------------- */
  let w;
  try {
    w = await connect(writerUrl);
    ok('connected with TLS verified against the embedded Supabase root CA', true);
  } catch (e) {
    ok('connected with TLS verified against the embedded Supabase root CA', false, scrub(e));
    if (/certificate|self.signed|unable to verify|altnames/i.test(e.message)) {
      console.log('\n      TLS verification failed. Do NOT switch verification off. Stop here and report this message.');
    }
    if (/tenant or user not found/i.test(e.message)) {
      console.log('\n      "Tenant or user not found" means the host or username is wrong, not the password.');
    }
    process.exit(1);
  }
  try {
    const s = w.connection && w.connection.stream;
    if (s && typeof s.getPeerCertificate === 'function') {
      const cert = s.getPeerCertificate();
      info(`server certificate: ${cert.subject && cert.subject.CN}  issued by ${cert.issuer && cert.issuer.CN}  (authorized: ${s.authorized})`);
    }
  } catch { /* informational only */ }

  try {
    ok('connected as nose_writer', (await w.query('select current_user as u')).rows[0].u === 'nose_writer');

    /* --- append-only, on the real project --------------------------------- */
    const plain = { documents: 'byte_size', extractions: 'extractor_version', parses: 'context', reparse_runs: 'failed' };
    for (const tbl of ['documents', 'extractions', 'parses', 'reparse_runs']) {
      await expectDenied(w, `nose_writer cannot UPDATE ${tbl}`,   `update nose.${tbl} set ${plain[tbl]} = ${plain[tbl]} where false`);
      await expectDenied(w, `nose_writer cannot DELETE ${tbl}`,   `delete from nose.${tbl} where false`);
      await expectDenied(w, `nose_writer cannot TRUNCATE ${tbl}`, `truncate nose.${tbl}`);
    }

    /* --- the write path, rolled back -------------------------------------- */
    const sha = crypto.randomBytes(32).toString('hex');
    const copySha = crypto.randomBytes(32).toString('hex');
    const payload = {
      sha256: sha, byteSize: 1, sourceUrl: null, fetchedAt: null,
      extractorVersion: 'probe', text: 'probe', parserVersion: 'probe', context: 'seed',
      output: { lab: 'probe', terps: { limonene: 0 } }
    };
    await w.query('begin');
    try {
      const r = (await w.query('select nose.save_scan($1::jsonb) as result', [JSON.stringify(payload)])).rows[0].result;
      ok('nose_writer can save through save_scan (inside a transaction)', r && r.parseWritten === true, JSON.stringify(r));
      /* The same text under other bytes - a portal that builds its PDF on
         download - is the same document, and writes nothing (PARSER-HANDOFF
         s13, "One report, many documents"). In the same transaction, so it
         is rolled back with the save. */
      const copy = (await w.query('select nose.save_scan($1::jsonb) as result', [JSON.stringify({ ...payload, sha256: copySha })])).rows[0].result;
      ok('save_scan keeps one document per text (other bytes, same text: no new row, same document)',
        copy && copy.matchedBy === 'text' && copy.documentWritten === false && copy.parseWritten === false &&
        String(copy.documentId) === String(r.documentId),
        copy && copy.matchedBy === undefined
          ? 'the old save_scan answered - push the migration: npx supabase db push --db-url "$NOSE_DB_ADMIN_URL"'
          : JSON.stringify(copy));
      /* The record scripts/reparse.js keeps of every real run, in the same
         transaction, so it is rolled back with the save. */
      try {
        await w.query(`insert into nose.reparse_runs (mode, parser_version, documents, last_document_id,
                         unchanged, values_changed, accepted_to_rejected, rejected_to_accepted, failed)
                       values ('reparse', '0000000', 1, $1, 1, 0, 0, 0, 0)`, [r.documentId]);
        ok('nose_writer can record a reparse run (same transaction)', true);
      } catch (e) {
        ok('nose_writer can record a reparse run (same transaction)', false,
          /does not exist/.test(e.message)
            ? 'nose.reparse_runs is missing - push the migration: npx supabase db push --db-url "$NOSE_DB_ADMIN_URL"'
            : scrub(e));
      }
    } catch (e) {
      ok('nose_writer can save through save_scan (inside a transaction)', false, scrub(e));
    } finally {
      await w.query('rollback');
    }
    const left = (await w.query('select count(*)::int as n from nose.documents where sha256 = any($1::text[])', [[sha, copySha]])).rows[0].n;
    ok('...and the rollback left nothing behind', left === 0, `${left} row(s) remain`);

    /* --- the analysis views: readable, and nothing else ------------------- */
    /* Privileges are asked for rather than tried: an INSERT into a view that
       joins tables is refused by the rewriter ("cannot insert into view")
       before any privilege is checked, so trying one proves nothing. */
    for (const view of ['latest_parses', 'batch_series']) {
      const label = `nose_writer can read nose.${view} and cannot write to it`;
      try {
        await w.query(`select 1 from nose.${view} limit 1`);
        const can = (await w.query(
          `select has_table_privilege($1, 'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') as writes`,
          [`nose.${view}`])).rows[0];
        ok(label, can.writes === false, 'it holds a privilege beyond SELECT');
      } catch (e) {
        ok(label, false, /does not exist/.test(e.message)
          ? `nose.${view} is missing - push the migration: npx supabase db push --db-url "$NOSE_DB_ADMIN_URL"`
          : scrub(e));
      }
    }

    /* --- the day the lab finished (PARSER-HANDOFF s13, "When the lab
       finished"): parses.tested_on, carried by latest_parses, and
       batch_series' batch_date_from. Read through the catalogue, as
       nose_writer sees it. -------------------------------------------------- */
    const tested = (await w.query(`select table_name, column_name from information_schema.columns
                                     where table_schema = 'nose'
                                       and ((table_name in ('parses', 'latest_parses') and column_name = 'tested_on')
                                         or (table_name = 'batch_series' and column_name = 'batch_date_from'))`)).rows
      .map(r => `${r.table_name}.${r.column_name}`).sort();
    ok('the tested_on migration is pushed: parses.tested_on, latest_parses.tested_on, batch_series.batch_date_from',
      tested.join() === 'batch_series.batch_date_from,latest_parses.tested_on,parses.tested_on',
      'push the migration: npx supabase db push --db-url "$NOSE_DB_ADMIN_URL"');

    /* --- removals, withheld and the daily cap (PARSER-HANDOFF s13, "What
       gets kept, and taking it back out"): nose_writer reads withheld,
       because save_scan checks it as the caller, and nothing more; removals
       it cannot see at all. ------------------------------------------------- */
    const there = (await w.query(`select to_regclass('nose.withheld') is not null as withheld,
                                         to_regclass('nose.removals') is not null as removals,
                                         to_regprocedure('nose.daily_document_cap()') is not null as cap`)).rows[0];
    const pushed = there.withheld === true && there.removals === true && there.cap === true;
    ok('the removals migration is pushed: nose.removals, nose.withheld, the daily cap', pushed,
      'push the migration: npx supabase db push --db-url "$NOSE_DB_ADMIN_URL"');
    if (pushed) {
      try {
        await w.query('select 1 from nose.withheld limit 1');
        ok('nose_writer can read nose.withheld - save_scan reads it as the caller', true);
      } catch (e) {
        ok('nose_writer can read nose.withheld - save_scan reads it as the caller', false, scrub(e));
      }
      await expectDenied(w, 'nose_writer cannot INSERT into withheld', `insert into nose.withheld (kind, sha256, removal_id) values ('file', '${'0'.repeat(64)}', 1)`);
      await expectDenied(w, 'nose_writer cannot UPDATE withheld', 'update nose.withheld set kind = kind where false');
      await expectDenied(w, 'nose_writer cannot DELETE withheld', 'delete from nose.withheld where false');
      await expectDenied(w, 'nose_writer cannot TRUNCATE withheld', 'truncate nose.withheld');
      await expectDenied(w, 'nose_writer cannot read removals', 'select 1 from nose.removals limit 1');
      await expectDenied(w, 'nose_writer cannot INSERT into removals', `insert into nose.removals (reason) values ('request')`);
      const src = (await w.query(`select prosrc from pg_proc where oid = 'nose.save_scan(jsonb)'::regprocedure`)).rows[0].prosrc;
      ok('save_scan checks withheld fingerprints and the daily cap before it writes',
        /nose\.withheld/.test(src) && /nose\.daily_document_cap\(\)/.test(src),
        'the old save_scan answered - push the migration: npx supabase db push --db-url "$NOSE_DB_ADMIN_URL"');
      const day = (await w.query(`select nose.daily_document_cap() as cap,
                                         (select count(*)::int from nose.documents
                                           where first_fetched_on = (now() at time zone 'UTC')::date) as today`)).rows[0];
      ok('the daily cap is a positive number of new documents', Number.isInteger(day.cap) && day.cap > 0, String(day.cap));
      info(`daily cap: ${day.cap} new documents from live scans per UTC day; today so far: ${day.today}`);
    }
  } finally {
    await w.end().catch(() => {});
  }

  /* --- nose_b2b, the dispensary role (PARSER-HANDOFF s14) ------------------ */
  const b2bUrl = process.env.NOSE_B2B_DB_URL;
  if (!b2bUrl) {
    skip(`nose_b2b checks - ${need.missingSentence(['NOSE_B2B_DB_URL'])}`);
  } else {
    const bt = b2bTarget(b2bUrl);
    ok('NOSE_B2B_DB_URL user is nose_b2b.<project-ref>', !!bt.ref, `got "${bt.user}"`);
    ok('NOSE_B2B_DB_URL host is the shared pooler', bt.u.hostname.endsWith('.pooler.supabase.com'), bt.u.hostname);
    ok('NOSE_B2B_DB_URL port is 6543 (transaction mode)', bt.u.port === '6543', `got ${bt.u.port}`);
    ok('NOSE_B2B_DB_URL names the same project as NOSE_DB_URL', !!bt.ref && bt.ref === t.ref, `${bt.ref} and ${t.ref}`);
    let b = null;
    try {
      b = await connect(b2bUrl, { name: 'NOSE_B2B_DB_URL' });
      ok('connected as nose_b2b with TLS verified against the embedded Supabase root CA', true);
    } catch (e) {
      ok('connected as nose_b2b with TLS verified against the embedded Supabase root CA', false, scrub(e));
      if (/certificate|self.signed|unable to verify|altnames/i.test(e.message)) {
        console.log('\n      TLS verification failed. Do NOT switch verification off. Stop here and report this message.');
      }
      if (/tenant or user not found/i.test(e.message)) {
        console.log('\n      "Tenant or user not found" means the host or username is wrong, not the password.');
      }
    }
    if (b) {
      try {
        for (const r of await b2bRoleChecks(b)) ok(r.label, r.pass, r.detail);
      } finally {
        await b.end().catch(() => {});
      }
    }
  }

  /* --- grant audit, as admin ---------------------------------------------- */
  const adminUrl = process.env.NOSE_DB_ADMIN_URL;
  if (!adminUrl) {
    skip(`grant audit - ${need.missingSentence(['NOSE_DB_ADMIN_URL'])}`);
  } else {
    let a = null;
    try { a = await connect(adminUrl, { name: 'NOSE_DB_ADMIN_URL' }); }
    catch (e) {
      ok('connected as the admin for the grant audit', false,
        `${scrub(e)} - if this address was just rotated, the one in this session is the old one: type the new one, or unset NOSE_DB_ADMIN_URL to skip the audit`);
    }
    if (a) try {
      const role = (await a.query(
        `select rolsuper, rolbypassrls, rolcreaterole, rolcreatedb, rolreplication, rolcanlogin
           from pg_roles where rolname = 'nose_writer'`)).rows[0];
      ok('nose_writer exists', !!role);
      if (role) {
        ok('nose_writer has no superuser, bypassrls, createrole, createdb or replication',
          !role.rolsuper && !role.rolbypassrls && !role.rolcreaterole && !role.rolcreatedb && !role.rolreplication,
          JSON.stringify(role));
      }

      const grantees = (await a.query(`
        select distinct coalesce(nullif(g.grantee::regrole::text, '-'), 'PUBLIC') as who
          from pg_class c join pg_namespace n on n.oid = c.relnamespace, aclexplode(c.relacl) g where n.nspname = 'nose'
        union
        select distinct coalesce(nullif(g.grantee::regrole::text, '-'), 'PUBLIC')
          from pg_proc p join pg_namespace n on n.oid = p.pronamespace, aclexplode(p.proacl) g where n.nspname = 'nose'
        union
        select distinct coalesce(nullif(g.grantee::regrole::text, '-'), 'PUBLIC')
          from pg_namespace n, aclexplode(n.nspacl) g where n.nspname = 'nose'`)).rows.map(r => r.who);
      const stray = grantees.filter(g => g !== 'postgres' && g !== 'nose_writer');
      ok('only postgres and nose_writer hold any grant in schema nose', stray.length === 0, `also: ${stray.join(', ')}`);

      const publicExec = (await a.query(`
        select count(*)::int as n from pg_proc p join pg_namespace n on n.oid = p.pronamespace
         where n.nspname = 'nose'
           and (p.proacl is null or exists (select 1 from aclexplode(p.proacl) g where g.grantee = 0))`)).rows[0].n;
      ok('PUBLIC cannot execute any nose function', publicExec === 0, `${publicExec} function(s)`);

      const api = (await a.query(`
        select r.rolname,
               has_schema_privilege(r.rolname, 'nose', 'USAGE') as schema_usage,
               has_table_privilege(r.rolname, 'nose.parses', 'SELECT') as can_select
          from pg_roles r where r.rolname in ('anon', 'authenticated', 'service_role')`)).rows;
      for (const r of api) {
        ok(`${r.rolname} cannot reach schema nose`, !r.schema_usage && !r.can_select, JSON.stringify(r));
      }

      const old = (await a.query(`
        select count(*)::int as n from information_schema.tables
         where table_schema = 'public' and table_name in ('documents', 'parses', 'terpene_values')`)).rows[0].n;
      ok('the old public-schema tables are gone', old === 0, `${old} still present`);

      /* Schema b2b and nose_b2b (PARSER-HANDOFF s14). */
      for (const r of await b2bAdminChecks(a)) ok(r.label, r.pass, r.detail);
    } finally {
      await a.end().catch(() => {});
    }
  }

  /* --- the Data API must not serve schema nose ----------------------------- */
  const key = (process.env.NOSE_PUBLISHABLE_KEY || '').trim();
  if (!key) {
    skip('Data API checks - set NOSE_PUBLISHABLE_KEY (Project Settings -> API Keys, the publishable key)');
  } else if (!t.ref) {
    skip('Data API checks - no project ref in NOSE_DB_URL');
  } else {
    for (const schema of ['nose', 'b2b']) {
      for (const r of await dataApiChecks({ ref: t.ref, key, schema })) {
        if ('info' in r) info(r.info);
        else ok(r.label, r.pass, r.detail);
      }
    }
  }

  /* --- is Enforce SSL on? -------------------------------------------------- */
  /* A plaintext attempt with a deliberately WRONG password, so no working
   * credential ever travels unencrypted. While Enforce SSL is off this is one
   * failed login from this address; Supavisor blocks an address for two
   * minutes only after ten in a row, so do not run the probe in a loop. */
  {
    const label = 'Enforce SSL is on (the pooler refuses a plaintext connection)';
    const { Client } = require('pg');
    const u = new URL(writerUrl);
    u.password = 'wrong-' + crypto.randomBytes(8).toString('hex');
    const c = new Client({ connectionString: u.toString(), ssl: false, connectionTimeoutMillis: 5000 });
    try {
      await c.connect();
      ok(label, false, 'a plaintext connection with a wrong password was accepted');
    } catch (e) {
      const said = (e && e.message) || String(e);
      const verdict = classifyPlaintext(said);
      ok(label, verdict === 'enforced',
        verdict === 'off'
          ? 'plaintext got as far as the password check - turn on Enforce SSL (Project Settings -> Database -> SSL Configuration)'
          : 'inconclusive - wait a minute and run the probe again; report the message below if it repeats');
      info(`plaintext attempt said: ${scrub(said)}`);
    } finally {
      await c.end().catch(() => {});
    }
  }

  console.log(failures ? `\nprobe: ${failures} failure${failures === 1 ? '' : 's'}` : '\nprobe clean');
  process.exit(failures ? 1 : 0);
}

module.exports = {
  writerTarget, isSecretKey, dataApiChecks, classifyPlaintext, SCHEMA_NOT_EXPOSED,
  b2bTarget, b2bRoleChecks, b2bAdminChecks, B2B_TABLES, B2B_GRANTS, B2B_EXECUTE, DATA_API_REQUESTS
};
if (require.main === module) {
  main().catch(e => { console.error('probe threw:', scrub(e)); process.exit(1); });
}
