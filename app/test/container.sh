#!/usr/bin/env bash
# Builds the image and runs it against the throwaway database, so the container
# is proven before anyone tags and pushes it. Never touches the kind cluster.
set -euo pipefail

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$APP_DIR"
# shellcheck source=./db.sh
set -a; source test/db.sh; set +a

APP_CT="example-app-under-test"
IMAGE="example-app:dev"

COOKIE_JAR="$(mktemp)"
fail() { echo "FAIL: $*" >&2; exit 1; }
cleanup() { docker rm -f "$APP_CT" >/dev/null 2>&1 || true; db_down; rm -f "$COOKIE_JAR"; }
trap cleanup EXIT

echo "--- build ---"
# Known values, so the check below proves the whole chain: build argument,
# Dockerfile, environment variable, API, and on to the dialog. Testing that
# "some string" arrives would prove nothing.
TEST_COMMIT="c0ffee1"
TEST_BUILT="2026-01-02 03:04 UTC"
docker build -t "$IMAGE" \
  --build-arg GIT_COMMIT="$TEST_COMMIT" \
  --build-arg BUILD_DATE="$TEST_BUILT" . >/dev/null || fail "docker build failed"

echo "--- the image must not contain the test fixture ---"
docker run --rm "$IMAGE" sh -c '[ ! -e /app/test ]' \
  || fail ".dockerignore did not keep test/ out of the image"

echo "--- runs as a non-root user ---"
whoami_out=$(docker run --rm "$IMAGE" whoami)
[ "$whoami_out" = "node" ] || fail "container runs as '$whoami_out', expected node"

echo "--- start database and app on a shared network ---"
db_up
docker run -d --name "$APP_CT" --network example-app-net \
  -e PGHOST=example-app-test-db -e PGPORT=5432 \
  -e PGDATABASE=example-app-test \
  -e PGUSER=example_app -e PGPASSWORD="$PGPASSWORD" \
  -e PGSSLMODE=disable -e STAGE=CONTAINER -e PORT=8080 \
  -e SESSION_SECRET=test-secret-not-used-anywhere-real -e COOKIE_INSECURE=1 \
  -p 18080:8080 "$IMAGE" >/dev/null

for _ in $(seq 1 30); do
  curl -sf http://127.0.0.1:18080/healthz >/dev/null && break
  sleep 1
done

echo "--- healthz ---"
curl -sf http://127.0.0.1:18080/healthz | grep -q '"ok"' || fail "healthz did not answer ok"

echo "--- log in as mkoellges ---"
# Everything from here on but /healthz, /api/meta and /api/login itself sits
# behind sessionGate, and the HTML pages sit behind pageGuard too. Logging in
# once and carrying the cookie is what makes every check below mean anything,
# rather than proving only that an unauthenticated request was refused.
curl -sf -c "$COOKIE_JAR" -o /dev/null \
  -H 'content-type: application/json' \
  -d '{"login":"mkoellges","passwort":"manager123"}' \
  http://127.0.0.1:18080/api/login || fail "could not log in as mkoellges"

echo "--- meta reports the stage from the environment ---"
curl -sf http://127.0.0.1:18080/api/meta | grep -q '"CONTAINER"' \
  || fail "meta did not report STAGE=CONTAINER"

echo "--- meta reports the build details baked into the image ---"
meta=$(curl -sf http://127.0.0.1:18080/api/meta)
echo "$meta" | grep -q "\"commit\":\"$TEST_COMMIT\"" \
  || fail "meta did not report the commit from the build argument: $meta"
echo "$meta" | grep -q '"buildDate":"2026-01-02 03:04 UTC"' \
  || fail "meta did not report the build date from the build argument: $meta"
echo "$meta" | grep -q '"version":"4.0.0"' \
  || fail "meta did not report version 4.0.0: $meta"

echo "--- api returns the 30 people ---"
count=$(curl -sf -b "$COOKIE_JAR" http://127.0.0.1:18080/api/personal | grep -o '"pers_id"' | wc -l | tr -d ' ')
[ "$count" = "30" ] || fail "api/personal returned $count people, expected 30"

echo "--- aggregates answer ---"
curl -sf -b "$COOKIE_JAR" 'http://127.0.0.1:18080/api/stats?by=gesamt' | grep -q '"summe_jahr":2714000' \
  || fail "the total payroll did not come back as 2714000"

echo "--- the pages are served ---"
# Every page but login.html sits behind pageGuard, which answers a bare
# request with a 302 to /login.html. curl -f does not treat a redirect as
# failure, so an unauthenticated loop here would pass whether or not the page
# guard let it through. The cookie from the login above is what makes this
# assertion mean anything.
#
# Every file in app/public, kept in step by hand: an entry here for a file
# that no longer exists would pass vacuously, and a file with nothing here
# could go missing from the image without either test suite noticing.
for page in index.html login.html mitarbeiter.html jobs.html abteilungen.html organigramm.html \
            urlaub-planung.html urlaub-uebersicht.html urlaub-genehmigen.html report.html \
            style.css app.js charts.js organigramm.js about.js login.js genehmigen.js \
            nav.js nav-tree.js logo.png bg1.jpg; do
  curl -sf -b "$COOKIE_JAR" -o /dev/null "http://127.0.0.1:18080/$page" || fail "$page was not served"
done

echo "--- healthz turns 503 when the database goes away ---"
docker stop example-app-test-db >/dev/null
sleep 2
code=$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:18080/healthz || true)
[ "$code" = "503" ] || fail "healthz answered '$code' without a database, expected 503"

# The container must still be running. An idle pooled client whose connection
# dies emits 'error' on the pool, and without a listener Node kills the process:
# in the cluster every database failover would crash-loop the pods.
running=$(docker inspect -f '{{.State.Running}}' "$APP_CT")
[ "$running" = "true" ] || fail "the app died when the database went away instead of answering 503"

echo "--- and recovers by itself once the database is back ---"
docker start example-app-test-db >/dev/null
for _ in $(seq 1 30); do
  [ "$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:18080/healthz || true)" = "200" ] && break
  sleep 1
done
code=$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:18080/healthz || true)
[ "$code" = "200" ] || fail "healthz stayed at '$code' after the database came back, expected 200"

echo "--- and still serves data afterwards ---"
count=$(curl -sf -b "$COOKIE_JAR" http://127.0.0.1:18080/api/personal | grep -o '"pers_id"' | wc -l | tr -d ' ')
[ "$count" = "30" ] || fail "after recovery api/personal returned $count people, expected 30"

echo "PASS: image builds, runs as node, serves the app, survives losing the database and recovers"
