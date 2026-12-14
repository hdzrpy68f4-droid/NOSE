#!/usr/bin/env node
'use strict';
/* NOSE - the restore drill (scripts/restore-drill.sh), offline: every
 * PostgreSQL program is a stand-in script that records its arguments and PG*
 * environment. It tests the script's guards and plumbing, NOT PostgreSQL.
 *
 *   node test/restore-drill-test.js  -> "restore-drill clean", or FAIL lines and exit 1 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const posix = p => p.split(path.sep).join('/');

let failures = 0;
function check(label, actual, expected) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (!ok) failures++;
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${label}${ok ? '' : `\n        got  ${JSON.stringify(actual)}\n        want ${JSON.stringify(expected)}`}`);
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nose-drill-test-'));
const bin = path.join(tmp, 'bin');
const work = path.join(tmp, 'work');
fs.mkdirSync(bin);
fs.mkdirSync(work);
const LOG = posix(path.join(tmp, 'calls.log'));

const head = name => `#!/usr/bin/env bash
if [ "$1" = --version ]; then echo "${name} (PostgreSQL) \${FAKE_TOOLS:-17}.2"; exit 0; fi
echo "${name} ARGS $* ENV host=\${PGHOST:-} pass=\${PGPASSWORD:-} ssl=\${PGSSLMODE:-} url=\${NOSE_DB_ADMIN_URL:-}" >> "${LOG}"
`;
const tools = {
  psql: `${head('psql')}
where=source; case "$PGHOST" in */sock) where=local ;; esac
while IFS= read -r line; do
  case "$line" in
    '\\q') exit 0 ;;
    *pg_database_size*) echo "170004 1048576" ;;
    *pg_export_snapshot*) [ -n "\${FAKE_NO_SNAPSHOT:-}" ] && exit 1; echo "SNAP 00000003-0000001B-1" ;;
    *cluster_name*) mark=$(cat "${posix(tmp)}/mark"); echo "\${FAKE_GUARD:-$mark||socket}" ;;
    *"from pg_tables"*)
      if [ $where = local ]; then printf 'COUNT b2b.stores %s\\nCOUNT nose.documents 7\\n' "\${FAKE_RESTORED:-2}"
      else printf 'COUNT b2b.stores 2\\nCOUNT nose.documents 7\\n'; fi ;;
    "select 'END';") echo END ;;
  esac
done
exit 0
`,
  pg_dump: `${head('pg_dump')}
while [ $# -gt 0 ]; do [ "$1" = -f ] && echo dumped > "$2"; shift; done
`,
  pg_restore: `${head('pg_restore')}
if [ -n "\${FAKE_RESTORE_ERROR:-}" ]; then printf 'pg_restore: error: could not execute query: ERROR: boom\\nDETAIL: a-row-of-data\\n' >&2; exit 1; fi
`,
  initdb: head('initdb'),
  createdb: head('createdb'),
  pg_ctl: `${head('pg_ctl')}
a="$*"; case "$a" in *cluster_name=*) m=\${a##*cluster_name=}; echo "\${m%% *}" > "${posix(tmp)}/mark" ;; esac
`
};
for (const [name, body] of Object.entries(tools)) fs.writeFileSync(path.join(bin, name), body, { mode: 0o755 });

const URL_ = 'postgresql:' + '//postgres.hiddenref:s3cret%21pw@pooler.hidden-host.example:5432/postgres';
function drill(args = [], env = {}) {
  fs.rmSync(path.join(tmp, 'calls.log'), { force: true });
  const base = { ...process.env, NOSE_PG_BINDIR: posix(bin), TMPDIR: posix(work), NOSE_DB_ADMIN_URL: URL_, PGHOST: 'stray.example', ...env };
  const r = spawnSync('bash', [posix(path.join(ROOT, 'scripts/restore-drill.sh')), ...args], { env: base, encoding: 'utf8', timeout: 60000 });
  let calls = [];
  try { calls = fs.readFileSync(path.join(tmp, 'calls.log'), 'utf8').trim().split('\n'); } catch { /* none */ }
  return { code: r.status, out: `${r.stdout}${r.stderr}`, calls, left: fs.readdirSync(work) };
}
const secret = s => /s3cret|hidden-host|hiddenref/.test(s);
const tool = (r, name) => r.calls.filter(c => c.startsWith(`${name} `));

const good = drill();
check('a clean run: exit 0, every count the same', [good.code, /every count the same/.test(good.out), /one snapshot/.test(good.out)], [0, true, true]);
check('...the password is never an argument, and the address never printed', [good.calls.some(c => secret(c.split(' ENV ')[0])), secret(good.out)], [false, false]);
check('...no program is handed NOSE_DB_ADMIN_URL', good.calls.filter(c => !c.endsWith(' url=')), []);
const dumpCall = tool(good, 'pg_dump')[0] || '';
check('...the dump: both schemas, the shared snapshot, verify-full, the password in the environment, decoded',
  [/-n nose -n b2b/.test(dumpCall), /--snapshot=00000003/.test(dumpCall), /pass=s3cret!pw ssl=verify-full/.test(dumpCall), /host=pooler/.test(dumpCall)],
  [true, true, true, true]);
const localCalls = good.calls.filter(c => /^(initdb|pg_ctl|createdb|pg_restore) /.test(c));
check('...nothing local sees the source: socket under the work folder, no password, no sslmode',
  [localCalls.length >= 4, localCalls.filter(c => !/ENV host=\S*nose-drill\.\S*\/sock pass= ssl= /.test(c))], [true, []]);
check('...restore with --no-owner --no-acl, and no TCP', [/--no-owner --no-acl/.test(tool(good, 'pg_restore')[0]), /listen_addresses=''/.test(tool(good, 'pg_ctl')[0])], [true, true]);
check('...the dump and the cluster are gone, and the cluster stopped', [good.left, tool(good, 'pg_ctl').some(c => / stop /.test(c))], [[], true]);

const remote = drill([], { FAKE_GUARD: 'other|*|10.0.0.1' });
check('a target that is not the throwaway cluster: nothing restored, cleaned up',
  [remote.code, tool(remote, 'pg_restore').length, remote.left], [1, 0, []]);
const err = drill([], { FAKE_RESTORE_ERROR: '1' });
check('a restore error is a finding, without the DETAIL line', [err.code, /FINDING[\s\S]*boom/.test(err.out), /a-row-of-data/.test(err.out), err.left], [1, true, false, []]);
const diff = drill([], { FAKE_RESTORED: '1' });
check('a count that differs is shown and fails', [diff.code, /b2b\.stores\s+source\s+2\s+restored\s+1\s+DIFFERENT/.test(diff.out)], [1, true]);
const drift = drill([], { FAKE_NO_SNAPSHOT: '1' });
check('no snapshot: says counts may have drifted', [drift.code, /may have drifted/.test(drift.out), /--snapshot/.test(tool(drift, 'pg_dump')[0])], [0, true, false]);
const dry = drill(['--dry-run']);
check('--dry-run: versions and size only', [dry.code, tool(dry, 'pg_dump').length + tool(dry, 'initdb').length, dry.left], [0, 0, []]);
const old = drill([], { FAKE_TOOLS: '15' });
check('older tools than the server: says what to install, dumps nothing', [old.code, /install postgresql-17/.test(old.out), tool(old, 'pg_dump').length], [1, true, 0]);
const none = drill([], { NOSE_PG_BINDIR: posix(work) });
check('tools missing: named, nothing run', [none.code, /missing: psql pg_dump/.test(none.out), none.calls], [1, true, []]);
check('an unknown argument: usage, exit 2', [drill(['--now']).code, drill(['--dry-run', 'x']).code], [2, 2]);
for (const [label, url] of [['sslmode in the address', `${URL_}?sslmode=disable`], ['the transaction pooler', URL_.replace(':5432', ':6543')],
  ['not a database address', 'https://pooler.hidden-host.example/'], ['no address', '']]) {
  const r = drill([], { NOSE_DB_ADMIN_URL: url });
  check(`refused: ${label} - nothing run, nothing echoed`, [r.code, r.calls, secret(r.out), r.left], [1, [], false, []]);
}

/* One plain sentence, naming how to type the address for this session only (scripts/lib/need-secret.js). */
const noAddress = drill([], { NOSE_DB_ADMIN_URL: '' });
check('no address: the sentence says how to type it for this one session, and the server was never asked',
  [noAddress.code, noAddress.out.includes('NOSE_DB_ADMIN_URL is not set: to give it to this one session without saving it, type read -rs NOSE_DB_ADMIN_URL && export NOSE_DB_ADMIN_URL,'), noAddress.calls],
  [1, true, []]);
fs.rmSync(tmp, { recursive: true, force: true });
if (failures) { console.log(`restore-drill: ${failures} FAILED`); process.exitCode = 1; }
else console.log('restore-drill clean');
