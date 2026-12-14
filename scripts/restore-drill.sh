#!/usr/bin/env bash
# NOSE - a restore drill: dump the main database's two schemas (nose, b2b),
# restore them into a throwaway local cluster, and compare row counts.
# Codespace, by hand. PARSER-HANDOFF s14, "Restore drill". It is a test of a
# logical dump of those schemas, not of Supabase's own backups.
#
#   bash scripts/restore-drill.sh --dry-run    tools and versions only
#   bash scripts/restore-drill.sh
#
# NOSE_DB_ADMIN_URL (the Session pooler string, typed for the session) is split
# into PG* environment variables for the source commands alone: never an
# argument, never printed. TLS is verify-full against the embedded Supabase CA.
# Reads the source only. The dump (mode 600) and the cluster live in a folder
# outside the repository and are removed on every exit. Installs nothing.
#
# NOSE_PG_BINDIR names the folder of the PostgreSQL programs, if not the
# newest under /usr/lib/postgresql.

set +x
set -uo pipefail
umask 077

ROOT=$(cd "$(dirname "$0")/.." && pwd -P)
PORT=54329
WORK=''
STARTED=0

die() { printf 'restore-drill: %s\n' "$1" >&2; exit "${2:-1}"; }

DRY=0
case "$#:${1:-}" in
  0:) ;;
  1:--dry-run) DRY=1 ;;
  *) echo 'usage: bash scripts/restore-drill.sh [--dry-run]' >&2; exit 2 ;;
esac

# Nothing from the caller's environment steers a connection.
for v in $(compgen -e); do case "$v" in PG*) unset "$v" ;; esac; done

cleanup() {
  local rc=$?
  trap - EXIT INT TERM HUP
  if [ -n "${SRC_PID:-}" ]; then kill "$SRC_PID" 2>/dev/null; fi
  if [ "$STARTED" = 1 ]; then local_run pg_ctl -D "$WORK/data" -m immediate -w stop >/dev/null 2>&1; fi
  if [ -n "$WORK" ]; then
    rm -rf -- "$WORK"
    if [ -e "$WORK" ]; then printf 'restore-drill: COULD NOT DELETE %s - delete it by hand, it holds a copy of the database\n' "$WORK" >&2; rc=1; fi
  fi
  exit "$rc"
}
trap cleanup EXIT
trap 'exit 130' INT TERM HUP

# ------------------------------------------------------------------- tools
BIN=${NOSE_PG_BINDIR:-}
if [ -z "$BIN" ]; then
  BIN=$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1)
  [ -n "$BIN" ] || BIN=$(dirname "$(command -v initdb 2>/dev/null || echo /nowhere/initdb)")
fi
HOW='install them with: sudo apt-get update && sudo apt-get install -y postgresql postgresql-client
(if the server is newer than that package, add the PostgreSQL apt repository first: wiki.postgresql.org/wiki/Apt)'
command -v node >/dev/null || die 'node is not installed'
missing=''
for t in psql pg_dump pg_restore initdb pg_ctl createdb; do [ -x "$BIN/$t" ] || missing="$missing $t"; done
[ -z "$missing" ] || die "missing:$missing - nothing was installed or read; $HOW"

major() { "$BIN/$1" --version | grep -oE '[0-9]+(\.[0-9]+)?' | head -1 | cut -d. -f1; }
DUMP_MAJOR=$(major pg_dump); RESTORE_MAJOR=$(major pg_restore); SERVER_LOCAL=$(major initdb)
echo "tools: pg_dump $DUMP_MAJOR, pg_restore $RESTORE_MAJOR, local server $SERVER_LOCAL, psql $(major psql)"

# ------------------------------------------------------------- the address
if [ -z "${NOSE_DB_ADMIN_URL:-}" ]; then
  [ "$DRY" = 1 ] && { echo 'dry run: NOSE_DB_ADMIN_URL is not set, so the server was not asked'; exit 0; }
  die 'NOSE_DB_ADMIN_URL is not set: to give it to this one session without saving it, type read -rs NOSE_DB_ADMIN_URL && export NOSE_DB_ADMIN_URL, paste the value and press Enter (nothing shows on the screen), run this command again, and close the terminal when you are done'
fi
# host, port, user, password, database - NUL-separated, from the environment.
PARTS=()
while IFS= read -r -d '' part; do PARTS+=("$part"); done < <(node -e '
  try {
    const u = new URL(process.env.NOSE_DB_ADMIN_URL);
    if (!/^postgres(ql)?:$/.test(u.protocol) || u.search || u.hash || !u.hostname || !u.username) process.exit(1);
    const p = [u.hostname, u.port || "5432", decodeURIComponent(u.username), decodeURIComponent(u.password),
               decodeURIComponent(u.pathname.slice(1)) || "postgres"];
    if (p.some(s => /[\0\r\n]/.test(s))) process.exit(1);
    process.stdout.write(p.join("\0") + "\0");
  } catch { process.exit(1); }
')
export -n NOSE_DB_ADMIN_URL
[ "${#PARTS[@]}" = 5 ] || die 'NOSE_DB_ADMIN_URL is not a plain postgresql://<user>:<password>@<host>:<port>/<database> address (no "?" options, so no sslmode)'
unset NOSE_DB_ADMIN_URL
SHOST=${PARTS[0]}; SPORT=${PARTS[1]}; SUSER=${PARTS[2]}; SPASS=${PARTS[3]}; SDB=${PARTS[4]}
[ "$SPORT" != 6543 ] || die 'port 6543 is the transaction pooler: a dump needs the Session pooler string (port 5432)'

WORK=$(mktemp -d "${TMPDIR:-/tmp}/nose-drill.XXXXXX") || die 'could not make a temporary folder'
case "$(cd "$WORK" && pwd -P)/" in "$ROOT"/*) die 'the temporary folder is inside the repository - set TMPDIR elsewhere' ;; esac
chmod 700 "$WORK"
node -e 'process.stdout.write(require(process.argv[1]))' "$ROOT/netlify/functions/lib/supabase-ca.js" > "$WORK/ca.crt" \
  || die 'could not write the CA certificate'

# Run a program against the SOURCE: the PG* variables exist in this subshell only.
source_run() (
  export PGHOST="$SHOST" PGPORT="$SPORT" PGUSER="$SUSER" PGPASSWORD="$SPASS" PGDATABASE="$SDB"
  export PGSSLMODE=verify-full PGSSLROOTCERT="$WORK/ca.crt" PGGSSENCMODE=disable PGCONNECT_TIMEOUT=15
  exec "$BIN/$1" "${@:2}"
)
# Run a program against the LOCAL cluster: its socket, and nothing of the source.
local_run() (
  unset SHOST SPORT SUSER SPASS SDB PARTS
  export PGHOST="$WORK/sock" PGPORT="$PORT" PGUSER=postgres PGDATABASE="${LOCAL_DB:-postgres}"
  exec "$BIN/$1" "${@:2}"
)
# A source message may name the host or the user: blank them.
clean() {
  local line
  while IFS= read -r line; do
    for s in "$SPASS" "$SHOST" "$SUSER"; do [ -n "$s" ] && line=${line//"$s"/<hidden>}; done
    printf '  %s\n' "$line"
  done
}
PSQL=(-X -w -q -A -t -v ON_ERROR_STOP=1)

# ------------------------------------------------------ version, size first
about=$(printf '%s\n' 'begin read only;' \
  "select current_setting('server_version_num') || ' ' || pg_database_size(current_database());" 'commit;' \
  | source_run psql "${PSQL[@]}" 2>"$WORK/err") || { clean < "$WORK/err" >&2; die 'could not ask the server its version and size'; }
about=$(tr -d '\r' <<<"$about")
read -r VNUM BYTES <<<"$about"
[[ "$VNUM" =~ ^[0-9]+$ && "$BYTES" =~ ^[0-9]+$ ]] || die 'the server did not answer with a version and a size'
SERVER=$((VNUM / 10000))
echo "server: PostgreSQL $SERVER, database $((BYTES / 1048576)) MB"
for have in "pg_dump:$DUMP_MAJOR" "pg_restore:$RESTORE_MAJOR" "initdb:$SERVER_LOCAL"; do
  [ "${have#*:}" -ge "$SERVER" ] || die "${have%:*} is version ${have#*:}, older than the server's $SERVER - install postgresql-$SERVER and postgresql-client-$SERVER; $HOW"
done
FREE_KB=$(df -Pk "$WORK" | awk 'NR==2 {print $4}')
[ "$FREE_KB" -ge $((BYTES / 1024 * 3)) ] || die "only $((FREE_KB / 1024)) MB free for the dump and the cluster; three times the database is wanted"
[ "$DRY" = 1 ] && { echo 'dry run: tools and versions are fine; nothing was dumped'; exit 0; }

COUNTS="select 'COUNT ' || schemaname || '.' || tablename || ' ' ||
  (xpath('/row/c/text()', query_to_xml(format('select count(*) as c from %I.%I', schemaname, tablename), false, true, '')))[1]::text
  from pg_tables where schemaname in ('nose', 'b2b') order by schemaname, tablename;"

# ------------------------------------- dump, counted from the same snapshot
SNAP=''
: > "$WORK/source.counts"
coproc SRC { source_run psql "${PSQL[@]}" 2>"$WORK/err"; }
SRC_IN=${SRC[1]:-}; SRC_OUT=${SRC[0]:-}
if [ -n "$SRC_IN" ] && printf '%s\n' 'set idle_in_transaction_session_timeout = 0;' 'set statement_timeout = 0;' \
     'begin transaction isolation level repeatable read read only;' \
     "select 'SNAP ' || pg_export_snapshot();" "$COUNTS" "select 'END';" >&"$SRC_IN"; then
  while IFS= read -r -t 300 line <&"$SRC_OUT"; do
    line=${line%$'\r'}
    case "$line" in
      'SNAP '*) SNAP=${line#SNAP } ;;
      'COUNT '*) echo "${line#COUNT }" >> "$WORK/source.counts" ;;
      END) break ;;
    esac
  done
fi
[[ "$SNAP" =~ ^[0-9A-Fa-f-]+$ ]] && [ -s "$WORK/source.counts" ] || SNAP=''

dump() { source_run pg_dump -w -Fc -n nose -n b2b -f "$WORK/dump" "$@" 2>"$WORK/err"; }
if [ -n "$SNAP" ] && dump --snapshot="$SNAP"; then
  SAME=1
else
  SAME=0
  rm -f "$WORK/dump"
  dump || { clean < "$WORK/err" >&2; die 'pg_dump failed'; }
  printf '%s\n' 'begin read only;' "$COUNTS" 'commit;' | source_run psql "${PSQL[@]}" 2>"$WORK/err" \
    | tr -d '\r' | sed -n 's/^COUNT //p' > "$WORK/source.counts"
fi
if [ -n "${SRC_PID:-}" ]; then
  src=$SRC_PID
  printf '%s\n' 'commit;' '\q' >&"$SRC_IN" 2>/dev/null
  { exec {SRC_IN}>&-; } 2>/dev/null     # and end of input, so it cannot wait for more
  wait "$src" 2>/dev/null
fi
chmod 600 "$WORK/dump" || die 'there is no dump file'
[ -s "$WORK/source.counts" ] || die 'the source gave no row counts'
echo "dumped: schemas nose and b2b ($(($(wc -c < "$WORK/dump") / 1024)) KB)"

# ------------------------------------------------------- the local cluster
mkdir -m 700 "$WORK/sock"
[ "${#WORK}" -le 80 ] || die 'the temporary folder path is too long for a Unix socket - set TMPDIR=/tmp'
MARK="nose-drill-$$-$RANDOM"
local_run initdb -D "$WORK/data" -U postgres -A trust -E UTF8 --no-sync >"$WORK/log" 2>&1 || die 'initdb failed'
local_run pg_ctl -D "$WORK/data" -l "$WORK/server.log" -w \
  -o "-c listen_addresses='' -c unix_socket_directories='$WORK/sock' -c port=$PORT -c cluster_name=$MARK" start >"$WORK/log" 2>&1 \
  || die 'the local cluster did not start'
STARTED=1

# The restore goes only to that cluster: asked, it must say it is the one just
# made, reached by a socket, listening on no TCP address.
guard=$(echo "select current_setting('cluster_name') || '|' || current_setting('listen_addresses') || '|' || coalesce(host(inet_server_addr()), 'socket');" \
  | local_run psql "${PSQL[@]}" 2>"$WORK/err" | tr -d '\r')
[ "$guard" = "$MARK||socket" ] || die 'the restore target is not the throwaway local cluster - nothing was restored'

printf 'create role %s;\n' nose_writer nose_b2b anon authenticated service_role \
  | local_run psql "${PSQL[@]}" >/dev/null 2>"$WORK/err" || die 'could not make the roles'
local_run createdb drill 2>"$WORK/err" || die 'could not make the local database'
LOCAL_DB=drill
local_run pg_restore -w --no-owner --no-acl -d drill "$WORK/dump" 2>"$WORK/restore.err"
RC=$?
bad=0
if [ "$RC" -ne 0 ] || grep -q 'error:' "$WORK/restore.err"; then
  bad=1
  echo "FINDING: pg_restore reported errors (exit $RC). DETAIL and CONTEXT lines, which can hold rows, are left out:"
  grep -vE '^(DETAIL|CONTEXT|Command was|LINE|[[:space:]])' "$WORK/restore.err" | cut -c1-200 | sed 's/^/  /'
fi

echo "$COUNTS" | local_run psql "${PSQL[@]}" 2>"$WORK/err" | tr -d '\r' | sed -n 's/^COUNT //p' > "$WORK/local.counts"
if [ "$SAME" = 1 ]; then
  echo 'row counts, source and dump from one snapshot:'
else
  echo 'row counts - the source was counted AFTER the dump (no shared snapshot), so they may have drifted:'
fi
while read -r table n; do
  got=$(awk -v t="$table" '$1 == t {print $2}' "$WORK/local.counts")
  mark=same; [ "$got" = "$n" ] || { mark=DIFFERENT; bad=1; }
  printf '  %-32s source %8s  restored %8s  %s\n' "$table" "$n" "${got:-missing}" "$mark"
done < "$WORK/source.counts"
[ "$(wc -l < "$WORK/local.counts")" -eq "$(wc -l < "$WORK/source.counts")" ] || { echo 'FINDING: the two hold a different number of tables'; bad=1; }

if [ "$bad" = 0 ]; then echo 'restore drill: restored, every count the same'; else echo 'restore drill: FINDINGS above'; fi
exit "$bad"
