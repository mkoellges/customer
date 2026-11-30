#!/usr/bin/env bash
# Runs the API tests against a throwaway PostgreSQL. Never the kind cluster.
set -euo pipefail

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$APP_DIR"

# shellcheck source=./db.sh
set -a; source test/db.sh; set +a
export STAGE=TEST
# The application refuses to start without this. Any value works for a test run;
# what matters is that it is set, the same way the cluster sets it from a Secret.
export SESSION_SECRET=test-secret-not-used-anywhere-real
export COOKIE_INSECURE=1

# No fixture comparison any more: db.sh reads the schema straight out of
# k8s/database/staging/schema-configmap.yaml, the file that is deployed. One
# source, so there is nothing to compare and nothing to skip.

trap db_down EXIT
db_up

# A glob, not the directory: on Node 26 `node --test test/` tries to load the
# directory as a module and dies with MODULE_NOT_FOUND.
node --test 'test/**/*.test.js'
