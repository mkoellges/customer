# shellcheck shell=bash
# No shebang on purpose: this file is sourced, not executed.
#
# Brings up a throwaway PostgreSQL for the tests and tears it down again.
# Sourced by run-tests.sh, container.sh and by hand. Never touches the kind
# cluster.
#
# This file is a library, so it deliberately does not set -euo pipefail: those
# options would leak into the shell that sourced it and kill an interactive
# session on the first failed command. Every step below checks itself instead.
#
# It is sourced from bash and from zsh, which is why the path is derived from
# BASH_SOURCE with a fallback to $0. zsh does not define BASH_SOURCE but does
# set $0 to the sourced file.

_db_self="${BASH_SOURCE[0]:-$0}"
APP_DIR="$(cd "$(dirname "$_db_self")/.." && pwd)"
unset _db_self

DB_CT="example-app-test-db"
DB_NET="example-app-net"
DB_PORT_HOST="55433"

# What the application under test uses. Deliberately the narrow role, not manni.
export PGHOST=127.0.0.1
export PGPORT="$DB_PORT_HOST"
export PGDATABASE="example-app-test"
export PGUSER="example_app"
export PGPASSWORD="app-test-pw"
export PGSSLMODE=disable

db_down() {
  docker rm -f "$DB_CT" >/dev/null 2>&1 || true
  docker network rm "$DB_NET" >/dev/null 2>&1 || true
}

# Runs psql inside the container as the superuser, for setup only.
_su() { docker exec -i "$DB_CT" psql -U postgres -v ON_ERROR_STOP=1 "$@"; }

_die() { echo "db.sh: $*" >&2; return 1; }

db_up() {
  # The schema comes out of the ConfigMap that is actually deployed, rather than
  # a copy. When it lived in another repository a copy was the only option and a
  # test compared the two; now there is one source and nothing can drift.
  local cm="$APP_DIR/../k8s/database/staging/schema-configmap.yaml"
  local schema="$APP_DIR/test/.schema.generated.sql"
  # Checked before anything starts. Without this the schema silently never gets
  # applied and every later test fails with "relation does not exist", which
  # points at the wrong problem.
  [ -f "$cm" ] || { _die "schema ConfigMap not found at $cm"; return 1; }
  yq -e '.data."init.sql"' "$cm" > "$schema" \
    || { _die "could not read init.sql out of $cm"; return 1; }

  db_down
  docker network create "$DB_NET" >/dev/null || { _die "could not create network"; return 1; }
  docker run -d --name "$DB_CT" --network "$DB_NET" \
    -e POSTGRES_PASSWORD=postgres -p "$DB_PORT_HOST:5432" \
    postgres:16.3 >/dev/null || { _die "could not start the database container"; return 1; }

  local i
  for i in $(seq 1 60); do
    docker exec "$DB_CT" pg_isready -U postgres -q && break
    sleep 1
  done
  docker exec "$DB_CT" pg_isready -U postgres -q \
    || { _die "database never became ready"; return 1; }

  # Mirror the cluster: manni owns the schema, the app gets a narrow role.
  _su -qc "CREATE ROLE manni LOGIN SUPERUSER PASSWORD 'manager123'" \
    || { _die "could not create role manni"; return 1; }
  _su -qc "CREATE ROLE example_app LOGIN PASSWORD '$PGPASSWORD'" \
    || { _die "could not create role example_app"; return 1; }
  _su -qc 'CREATE DATABASE "example-app-test" OWNER manni' \
    || { _die "could not create the database"; return 1; }

  docker cp "$schema" "$DB_CT:/tmp/schema.sql" >/dev/null \
    || { _die "could not copy the schema into the container"; return 1; }
  docker exec -i "$DB_CT" psql -U manni -d "$PGDATABASE" -q -1 \
    -v ON_ERROR_STOP=1 -f /tmp/schema.sql \
    || { _die "the schema failed to apply"; return 1; }

  # The seed job issues this in the cluster right after applying the schema.
  # Mirrored here so the tests run on exactly the rights the deployment grants.
  docker exec -i "$DB_CT" psql -U manni -d "$PGDATABASE" -q -v ON_ERROR_STOP=1 -c \
    'GRANT SELECT, INSERT, UPDATE, DELETE ON abteilung, job, personal, gehalt, urlaubsanspruch, urlaub, benutzer TO example_app' \
    || { _die "could not grant the application rights"; return 1; }

  # Prove the schema really is there before any test relies on it.
  local counts
  counts=$(docker exec -e PGPASSWORD="$PGPASSWORD" "$DB_CT" \
    psql -h 127.0.0.1 -U example_app -d "$PGDATABASE" -tAX -c \
    "select (select count(*) from abteilung) || '|' || (select count(*) from job)
         || '|' || (select count(*) from personal) || '|' || (select count(*) from gehalt)
         || '|' || (select count(*) from urlaubsanspruch) || '|' || (select count(*) from urlaub)
         || '|' || (select count(*) from benutzer)") \
    || { _die "could not read the seeded data as example_app"; return 1; }
  [ "$counts" = "5|4|30|30|60|180|31" ] \
    || { _die "seeded row counts are '$counts', expected 5|4|30|30|60|180|31"; return 1; }
}
