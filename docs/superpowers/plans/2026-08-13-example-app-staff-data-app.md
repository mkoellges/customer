# example-app staff data app Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the static nginx example-app with a Node application that edits the four tables in `example-app-test` and draws salary charts by department, by position and in total.

**Architecture:** Express serves a static frontend and a JSON API. The frontend is plain HTML with vanilla JavaScript, no framework and no build step, reusing the existing site design. Charts are hand written inline SVG. The app connects as a narrow-rights PostgreSQL role. Everything is tested against a throwaway PostgreSQL in Docker, never against the kind cluster.

**Tech Stack:** Node 26, Express 5, `pg`, `node:test`, Docker, PostgreSQL 16, CloudNativePG managed roles.

## Global Constraints

- Spec: `docs/superpowers/specs/2026-08-13-example-app-staff-data-app-design.md` in this repo. It is approved. Do not change the design without asking.
- Two repositories are touched. App code in `tools/kind/customer` (this repo). Schema, role and secret in `tools/kind/gitops`. Referred to below as **customer repo** and **gitops repo**.
- Tables: `abteilung`, `job`, `personal`, `gehalt`, all in schema `public` of database `example-app-test`, all owned by `manni`. Create order: `abteilung`, `job`, `personal`, `gehalt`.
- `abteilung` columns: `abt_id smallint PRIMARY KEY`, `bezeichnung varchar(60) NOT NULL UNIQUE`, `standort varchar(80) NOT NULL`.
- `personal` gains `abteilung_id smallint NOT NULL REFERENCES abteilung(abt_id)`, no cascade.
- Departments: 1 Geschäftsführung Berlin, 2 Entwicklung München, 3 Vertrieb Hamburg, 4 Finanzen Frankfurt am Main, 5 IT-Betrieb Köln. Head counts 1, 12, 5, 3, 9.
- Department per `pers_id`: `(1,1),(2,3),(3,2),(4,5),(5,4),(6,2),(7,2),(8,3),(9,5),(10,2),(11,2),(12,2),(13,2),(14,2),(15,2),(16,2),(17,2),(18,2),(19,3),(20,3),(21,3),(22,4),(23,4),(24,5),(25,5),(26,5),(27,5),(28,5),(29,5),(30,5)`.
- App database role: `example_app`, `login: true`, `superuser: false`, password from secret `postgresql-01-example-app-password`. Rights are exactly `SELECT, INSERT, UPDATE, DELETE` on the four tables. No DDL rights, ever.
- The app listens on `PORT`, default **8080**. It runs as the `node` user and therefore cannot bind 80.
- Image base: `node:26-alpine`. Same major as the development machine, checked to give v26.7.0.
- **The image must stay environment neutral.** One image serves staging and production. Everything that differs between them arrives through the environment: `STAGE`, the `PG*` variables, `PORT`. Never bake a stage, a hostname, a database name or a credential into the image, and never build a separate prod image. The overlays already inject `STAGE` through `configMapGenerator`, so that mechanism keeps working unchanged.
- The two environments differ only by which **image tag** they pin. A new tag goes to staging first and to production later, once staging has proven it. Building and tagging is the user's job, and production comes after staging works, not alongside it.
- `gehalt` has no yearly column. Yearly pay is always `gehalt_eur_monat * monate`, computed in SQL or in the browser, never stored.
- Numeric columns come back from `pg` as strings. Every aggregate and money value the API returns is cast with `::float8` in SQL so the JSON carries numbers, not strings.
- Primary keys have no sequences. The API assigns `coalesce(max(id), 0) + 1` inside the same transaction as the insert.
- No authentication. Write it in the README, do not add a login.
- `website/` is not touched by this plan. It is the source of the image that currently runs.
- **Out of scope:** naming, building and pushing the image to Docker Hub; wiring it into `k8s/`; removing `website/`. Do not edit anything under `k8s/`.
- **Project rule:** the user runs all `git` commits/pushes and all cluster commands (`kubectl`, `argocd`, `psql` against the cluster) himself. Steps below give the exact commands; hand them over rather than running them.
- Local Docker is fine to use directly. It is not the cluster.
- Scratchpad for throwaway files: `/private/tmp/claude-501/-Users-mkoellges-repos-gitlab-she-ag-tools-kind-gitops/145cea7a-5132-4b9e-ace2-b87400e34db7/scratchpad`, called `$SP` below.

---

## File structure

Customer repo, all new:

- `app/package.json`, `app/package-lock.json`: dependencies, `"type": "module"`, test script.
- `app/db.js`: the `pg` pool, a `q()` helper for one-off queries and a `tx()` helper for transactions. Nothing else knows about `pg`.
- `app/errors.js`: maps PostgreSQL error codes to HTTP status and message. One place, so no route invents its own.
- `app/server.js`: builds the Express app, mounts routes and static files, `/healthz`, `/api/meta`, starts listening.
- `app/routes/abteilung.js`, `app/routes/job.js`: CRUD for the two lookup tables.
- `app/routes/personal.js`: CRUD spanning `personal` and `gehalt` in one transaction.
- `app/routes/stats.js`: the three aggregate shapes.
- `app/public/`: `index.html`, `jobs.html`, `abteilungen.html`, `report.html`, `style.css`, `app.js`, `charts.js`, `logo.png`, `bg1.jpg`.
- `app/test/schema.sql`: byte for byte copy of the seed `init.sql` from the gitops repo.
- `app/test/db.sh`: brings up and tears down the test database. Sourced by the other scripts.
- `app/test/run-tests.sh`: schema check, database up, `node --test`, teardown.
- `app/test/container.sh`: builds the image and runs it against the test database.
- `app/test/api.test.js`: the API tests.
- `app/Dockerfile`, `app/.dockerignore`.
- `README.md`: rewritten for the new app.

Gitops repo, modified:

- `argocd/databases/cnpg/postgresql-01/db-example-app-test-schema-configmap.yaml`: `abteilung` plus `personal.abteilung_id` plus the department rows.
- `argocd/databases/cnpg/postgresql-01/db-cluster.yaml`: the `example_app` managed role.
- `argocd/databases/cnpg/postgresql-01/db-user-secrets.yaml`: its password secret.
- `docs/migrations/2026-08-13-add-abteilung.sql`: new, the one time migration for the running database. Deliberately outside `argocd/`, so ArgoCD never sees it.

Splitting the routes by table rather than into one big `api.js` keeps each file short enough to hold in one view, and `personal.js` is the only one with transaction logic.

---

### Task 1: Test database harness and schema fixture

**Files:**
- Create: `app/test/schema.sql`
- Create: `app/test/db.sh`
- Create: `app/package.json`
- Test: `app/test/db.sh` is its own test at this stage

**Interfaces:**
- Produces: `app/test/db.sh` exporting `db_up`, `db_down`, and the connection settings `PGHOST=127.0.0.1 PGPORT=55433 PGDATABASE=example-app-test PGUSER=example_app PGPASSWORD=app-test-pw`. Tasks 3 to 10 all source this file.
- Produces: container name `example-app-test-db` and Docker network `example-app-net`, used by Task 10.
- Produces: `app/test/schema.sql`, the schema every later task tests against.

- [ ] **Step 1: Write the schema fixture**

Create `app/test/schema.sql`. It is the current seed `init.sql` from the gitops repo with `abteilung` added. Extract the current one first so nothing is retyped:

```bash
cd /Users/mkoellges/repos/gitlab/she-ag/tools/kind/customer
yq -e '.data."init.sql"' \
  ../gitops/argocd/databases/cnpg/postgresql-01/db-example-app-test-schema-configmap.yaml \
  > app/test/schema.sql
```

Then edit `app/test/schema.sql` so it reads exactly like this. The `abteilung` block goes first, `personal` gains the column and the `job_id`/`abteilung_id` values, everything else is unchanged:

```sql
-- Departments. Created first, because personal references it.
CREATE TABLE IF NOT EXISTS abteilung (
  abt_id      smallint    PRIMARY KEY,
  bezeichnung varchar(60) NOT NULL UNIQUE,
  standort    varchar(80) NOT NULL
);

-- Job catalogue. The salary band is part of the schema so the pay structure is
-- visible in the model, not only in the seeded rows.
CREATE TABLE IF NOT EXISTS job (
  job_id        smallint      PRIMARY KEY,
  bezeichnung   varchar(60)   NOT NULL UNIQUE,
  ebene         smallint      NOT NULL CHECK (ebene BETWEEN 1 AND 4),
  min_eur_monat numeric(10,2) NOT NULL CHECK (min_eur_monat > 0),
  max_eur_monat numeric(10,2) NOT NULL,
  CHECK (max_eur_monat >= min_eur_monat)
);

-- Master data, one row per person. job_id and abteilung_id are NOT NULL, so
-- nobody exists without a job or a department, and neither reference cascades:
-- deleting a job or a department that still has people has to fail instead of
-- removing them silently.
CREATE TABLE IF NOT EXISTS personal (
  pers_id      integer      PRIMARY KEY,
  name         varchar(60)  NOT NULL,
  vorname      varchar(60)  NOT NULL,
  strasse      varchar(120) NOT NULL,
  plz          char(5)      NOT NULL,
  ort          varchar(80)  NOT NULL,
  job_id       smallint     NOT NULL REFERENCES job(job_id),
  abteilung_id smallint     NOT NULL REFERENCES abteilung(abt_id)
);

-- Pay, exactly one row per person. pers_id is primary key and foreign key at
-- once, so a second salary row cannot be inserted.
--
-- monate is how many monthly salaries are paid per year: 12, or 13 and 14 where
-- Weihnachtsgeld and Urlaubsgeld apply. There is deliberately no yearly column.
-- Compute it when you need it:
--   select gehalt_eur_monat * monate as gehalt_eur_jahr from gehalt
CREATE TABLE IF NOT EXISTS gehalt (
  pers_id          integer       PRIMARY KEY REFERENCES personal(pers_id) ON DELETE CASCADE,
  gehalt_eur_monat numeric(10,2) NOT NULL CHECK (gehalt_eur_monat > 0),
  monate           smallint      NOT NULL CHECK (monate BETWEEN 12 AND 14)
);

-- Five departments.
INSERT INTO abteilung (abt_id, bezeichnung, standort)
SELECT * FROM (VALUES
  (1, 'Geschäftsführung', 'Berlin'),
  (2, 'Entwicklung',      'München'),
  (3, 'Vertrieb',         'Hamburg'),
  (4, 'Finanzen',         'Frankfurt am Main'),
  (5, 'IT-Betrieb',       'Köln')
) AS v (abt_id, bezeichnung, standort)
WHERE NOT EXISTS (SELECT 1 FROM abteilung);

-- Four roles. Monthly gross bands, oriented on German pay levels: an engineer
-- on 12 months lands between 50k and 82k a year, a division head between 120k
-- and 168k.
INSERT INTO job (job_id, bezeichnung, ebene, min_eur_monat, max_eur_monat)
SELECT * FROM (VALUES
  (1, 'CEO',            1, 18000.00, 25000.00),
  (2, 'Bereichsleiter', 2, 10000.00, 14000.00),
  (3, 'Team-Leiter',    3,  7000.00,  9500.00),
  (4, 'Engineer',       4,  4200.00,  6800.00)
) AS v (job_id, bezeichnung, ebene, min_eur_monat, max_eur_monat)
WHERE NOT EXISTS (SELECT 1 FROM job);

-- 30 people. pers_id 1 is the CEO, 2 to 4 are Bereichsleiter, 5 to 10 are
-- Team-Leiter, 11 to 30 are Engineers. The blocks are contiguous so the
-- structure is readable at a glance.
INSERT INTO personal (pers_id, name, vorname, strasse, plz, ort, job_id, abteilung_id)
SELECT * FROM (VALUES
  ( 1, 'Becker',     'Anna',      'Hauptstraße 12',   '10115', 'Berlin',            1, 1),
  ( 2, 'Schneider',  'Lukas',     'Lindenweg 4',      '20095', 'Hamburg',           2, 3),
  ( 3, 'Fischer',    'Marie',     'Am Wallgraben 27', '80331', 'München',           2, 2),
  ( 4, 'Weber',      'Jonas',     'Rosenstraße 9',    '50667', 'Köln',              2, 5),
  ( 5, 'Meyer',      'Sophie',    'Birkenallee 33',   '60311', 'Frankfurt am Main', 3, 4),
  ( 6, 'Wagner',     'Felix',     'Kirchgasse 18',    '70173', 'Stuttgart',         3, 2),
  ( 7, 'Schulz',     'Laura',     'Mühlenweg 5',      '40213', 'Düsseldorf',        3, 2),
  ( 8, 'Hoffmann',   'Tim',       'Bahnhofstraße 41', '44135', 'Dortmund',          3, 3),
  ( 9, 'Koch',       'Julia',     'Ahornstraße 7',    '45127', 'Essen',             3, 5),
  (10, 'Richter',    'David',     'Seestraße 22',     '04109', 'Leipzig',           3, 2),
  (11, 'Klein',      'Nina',      'Feldweg 14',       '28195', 'Bremen',            4, 2),
  (12, 'Wolf',       'Simon',     'Talstraße 3',      '01067', 'Dresden',           4, 2),
  (13, 'Neumann',    'Katrin',    'Gartenstraße 56',  '30159', 'Hannover',          4, 2),
  (14, 'Schwarz',    'Philipp',   'Uferweg 11',       '90402', 'Nürnberg',          4, 2),
  (15, 'Zimmermann', 'Lena',      'Bergstraße 8',     '47051', 'Duisburg',          4, 2),
  (16, 'Braun',      'Tobias',    'Eichenweg 19',     '44787', 'Bochum',            4, 2),
  (17, 'Krüger',     'Sarah',     'Marktplatz 2',     '42103', 'Wuppertal',         4, 2),
  (18, 'Hartmann',   'Daniel',    'Waldstraße 37',    '33602', 'Bielefeld',         4, 2),
  (19, 'Lange',      'Christina', 'Sonnenallee 25',   '53111', 'Bonn',              4, 3),
  (20, 'Werner',     'Markus',    'Brunnenstraße 6',  '68159', 'Mannheim',          4, 3),
  (21, 'Krause',     'Melanie',   'Hochstraße 48',    '76133', 'Karlsruhe',         4, 3),
  (22, 'Lehmann',    'Andreas',   'Wiesenweg 13',     '09111', 'Chemnitz',          4, 4),
  (23, 'Köhler',     'Stefanie',  'Parkstraße 21',    '39104', 'Magdeburg',         4, 4),
  (24, 'Herrmann',   'Christian', 'Ringstraße 9',     '24103', 'Kiel',              4, 5),
  (25, 'Walter',     'Bianca',    'Lerchenweg 30',    '55116', 'Mainz',             4, 5),
  (26, 'König',      'Oliver',    'Schulstraße 17',   '66111', 'Saarbrücken',       4, 5),
  (27, 'Mayer',      'Vanessa',   'Dorfstraße 44',    '99084', 'Erfurt',            4, 5),
  (28, 'Huber',      'Sebastian', 'Erlenweg 2',       '18055', 'Rostock',           4, 5),
  (29, 'Kaiser',     'Denise',    'Lindenstraße 52',  '38100', 'Braunschweig',      4, 5),
  (30, 'Fuchs',      'Matthias',  'Steinweg 26',      '06108', 'Halle (Saale)',     4, 5)
) AS v (pers_id, name, vorname, strasse, plz, ort, job_id, abteilung_id)
WHERE NOT EXISTS (SELECT 1 FROM personal);

-- Monthly salary and how many months are paid out. Every value sits inside the
-- band of that person's job.
INSERT INTO gehalt (pers_id, gehalt_eur_monat, monate)
SELECT * FROM (VALUES
  ( 1, 21500.00, 12),
  ( 2, 11800.00, 13),
  ( 3, 12400.00, 13),
  ( 4, 10900.00, 13),
  ( 5,  7400.00, 13),
  ( 6,  8100.00, 13),
  ( 7,  7900.00, 13),
  ( 8,  8800.00, 13),
  ( 9,  7200.00, 12),
  (10,  9100.00, 13),
  (11,  4350.00, 12),
  (12,  5100.00, 13),
  (13,  4800.00, 12),
  (14,  6200.00, 14),
  (15,  5650.00, 13),
  (16,  4450.00, 12),
  (17,  5900.00, 13),
  (18,  6500.00, 14),
  (19,  4700.00, 12),
  (20,  5300.00, 13),
  (21,  6050.00, 13),
  (22,  4250.00, 12),
  (23,  5450.00, 13),
  (24,  6750.00, 14),
  (25,  4950.00, 12),
  (26,  5750.00, 13),
  (27,  4600.00, 12),
  (28,  6350.00, 14),
  (29,  5200.00, 13),
  (30,  4400.00, 12)
) AS v (pers_id, gehalt_eur_monat, monate)
WHERE NOT EXISTS (SELECT 1 FROM gehalt);
```

- [ ] **Step 2: Write the database harness**

Create `app/test/db.sh`:

```bash
#!/usr/bin/env bash
# Brings up a throwaway PostgreSQL for the tests and tears it down again.
# Sourced by run-tests.sh and container.sh. Never touches the kind cluster.
set -euo pipefail

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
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

db_up() {
  db_down
  docker network create "$DB_NET" >/dev/null
  docker run -d --name "$DB_CT" --network "$DB_NET" \
    -e POSTGRES_PASSWORD=postgres -p "$DB_PORT_HOST:5432" \
    postgres:16.3 >/dev/null

  for _ in $(seq 1 60); do
    docker exec "$DB_CT" pg_isready -U postgres -q && break
    sleep 1
  done
  docker exec "$DB_CT" pg_isready -U postgres -q \
    || { echo "test database never became ready" >&2; return 1; }

  # Mirror the cluster: manni owns the schema, the app gets a narrow role.
  _su -qc "CREATE ROLE manni LOGIN SUPERUSER PASSWORD 'manager123'"
  _su -qc "CREATE ROLE example_app LOGIN PASSWORD '$PGPASSWORD'"
  _su -qc 'CREATE DATABASE "example-app-test" OWNER manni'

  docker cp "$APP_DIR/test/schema.sql" "$DB_CT:/tmp/schema.sql" >/dev/null
  docker exec -i "$DB_CT" psql -U manni -d "$PGDATABASE" -q -1 \
    -v ON_ERROR_STOP=1 -f /tmp/schema.sql

  # Exactly the rights from the spec. No DDL, no other database.
  docker exec -i "$DB_CT" psql -U manni -d "$PGDATABASE" -q -v ON_ERROR_STOP=1 -c \
    'GRANT SELECT, INSERT, UPDATE, DELETE ON abteilung, job, personal, gehalt TO example_app'
}
```

Make it executable: `chmod +x app/test/db.sh`.

- [ ] **Step 3: Write package.json**

Create `app/package.json`:

```json
{
  "name": "example-app",
  "version": "2.0.0",
  "private": true,
  "type": "module",
  "description": "Staff data maintenance and salary report for the kind dev cluster",
  "engines": {
    "node": ">=26"
  },
  "scripts": {
    "start": "node server.js",
    "test": "bash test/run-tests.sh"
  },
  "dependencies": {
    "express": "^5.1.0",
    "pg": "^8.13.0"
  }
}
```

Install so the lockfile exists:

```bash
cd app && npm install
```

- [ ] **Step 4: Verify the harness stands up a working database with narrow rights**

Run:

```bash
cd /Users/mkoellges/repos/gitlab/she-ag/tools/kind/customer/app
set -a; source test/db.sh; set +a
db_up

# 5 departments, 4 jobs, 30 people, 30 pay rows, read as example_app over TCP
docker exec -e PGPASSWORD="$PGPASSWORD" example-app-test-db \
  psql -h 127.0.0.1 -U example_app -d example-app-test -tAX -c \
  "select (select count(*) from abteilung), (select count(*) from job),
          (select count(*) from personal), (select count(*) from gehalt)"

# head count per department must be 1,12,5,3,9
docker exec -e PGPASSWORD="$PGPASSWORD" example-app-test-db \
  psql -h 127.0.0.1 -U example_app -d example-app-test -tAX -c \
  "select string_agg(c::text, ',' order by abt_id) from (
     select a.abt_id, count(*) c from personal p
       join abteilung a on a.abt_id = p.abteilung_id group by a.abt_id) t"

# the narrow role must NOT be able to change the schema
docker exec -e PGPASSWORD="$PGPASSWORD" example-app-test-db \
  psql -h 127.0.0.1 -U example_app -d example-app-test -tAX -c \
  "alter table personal add column darf_nicht text" 2>&1 | head -2

db_down
```

Expected: `5|4|30|30`, then `1,12,5,3,9`, then `ERROR:  must be owner of table personal`.

That last one matters. If the `ALTER` succeeds, the grants are too wide and every later test would pass under rights the app will not have in the cluster.

- [ ] **Step 5: Hand the commit to the user**

```bash
git add app/package.json app/package-lock.json app/test/schema.sql app/test/db.sh
git commit -m "test(app): add throwaway database harness and schema fixture"
```

---

### Task 2: Gitops schema, application role and the one time migration

**Files (gitops repo):**
- Modify: `argocd/databases/cnpg/postgresql-01/db-example-app-test-schema-configmap.yaml`
- Modify: `argocd/databases/cnpg/postgresql-01/db-cluster.yaml`
- Modify: `argocd/databases/cnpg/postgresql-01/db-user-secrets.yaml`
- Create: `docs/migrations/2026-08-13-add-abteilung.sql`

**Interfaces:**
- Consumes: `app/test/schema.sql` from Task 1. The ConfigMap's `init.sql` must end up byte for byte identical to it.
- Produces: role `example_app` and secret `postgresql-01-example-app-password` in the cluster, which Task 10 and the deployment step use.

- [ ] **Step 1: Put the fixture into the ConfigMap**

The fixture from Task 1 is the truth for both sides. Write it into the ConfigMap with `yq`, so no indentation is retyped:

```bash
cd /Users/mkoellges/repos/gitlab/she-ag/tools/kind/gitops
CM=argocd/databases/cnpg/postgresql-01/db-example-app-test-schema-configmap.yaml
SQL=../customer/app/test/schema.sql
yq -i ".data.\"init.sql\" = load_str(\"$SQL\")" "$CM"
```

- [ ] **Step 2: Verify both sides are identical**

A plain `diff` does not work here: `yq` appends its own newline when it prints the string, so the
last line always looks different even when the content is identical. Compare through command
substitution, which strips trailing newlines from both sides:

```bash
cd /Users/mkoellges/repos/gitlab/she-ag/tools/kind/gitops
CM=argocd/databases/cnpg/postgresql-01/db-example-app-test-schema-configmap.yaml
SQL=../customer/app/test/schema.sql
a=$(yq -e '.data."init.sql"' "$CM"); b=$(cat "$SQL")
if [ "$a" = "$b" ]; then echo "identisch"; else
  echo "ABWEICHUNG:"; diff <(printf '%s\n' "$a") <(printf '%s\n' "$b"); fi
```

Expected: `identisch`. Check the comparison itself once, so a green result means something:

```bash
c=$(printf '%s\n-- kuenstliche Zeile' "$b")
[ "$a" = "$c" ] && echo "FEHLER: haelt Unterschiedliches fuer gleich" || echo "erkennt Abweichungen"
```

Expected: `erkennt Abweichungen`.

If `yq` writes the block scalar as `|+` instead of `|`, the fixture ends in a blank line. Trim it
with `python3 -c "p='$SQL'; s=open(p).read(); open(p,'w').write(s.rstrip(chr(10))+chr(10))"` and
write the ConfigMap again. A drifting fixture is worse than no fixture, because it makes the tests
lie.

- [ ] **Step 3: Add the application role to the cluster**

In `argocd/databases/cnpg/postgresql-01/db-cluster.yaml`, under `spec.managed.roles`, append after the `customer` entry:

```yaml
      # Used by the example-app to read and write its four tables. No superuser
      # and no createdb: the app changes rows, never schema. The GRANTs live in
      # docs/migrations/2026-08-13-add-abteilung.sql because the tables belong
      # to manni and CNPG does not manage table privileges.
      - name: example_app
        login: true
        superuser: false
        createdb: false
        createrole: false
        inherit: true
        passwordSecret:
          name: postgresql-01-example-app-password
```

- [ ] **Step 4: Add its password secret**

In `argocd/databases/cnpg/postgresql-01/db-user-secrets.yaml`, append a fourth document:

```yaml
---
apiVersion: v1
kind: Secret
metadata:
  name: postgresql-01-example-app-password
  namespace: databases
type: Opaque
stringData:
  username: example_app
  password: manager123
```

- [ ] **Step 5: Verify the two manifests**

Check the role one property at a time. Chaining them with `and` after a `[... | select(...)][0]`
does not evaluate the way it reads in `yq` and reports `false` for a correct manifest, which sends
you hunting for a bug that is not there.

```bash
cd /Users/mkoellges/repos/gitlab/she-ag/tools/kind/gitops
C=argocd/databases/cnpg/postgresql-01/db-cluster.yaml
for expr in '.login == true' '.superuser == false' '.createdb == false' \
            '.createrole == false' '.inherit == true' \
            '.passwordSecret.name == "postgresql-01-example-app-password"'; do
  r=$(yq "select(.kind == \"Cluster\") | .spec.managed.roles[] | select(.name == \"example_app\") | $expr" "$C")
  printf '%-58s %s\n' "$expr" "$r"
  [ "$r" = "true" ] || { echo "FEHLER bei $expr"; exit 1; }
done

F=argocd/databases/cnpg/postgresql-01/db-user-secrets.yaml
for key in username password; do
  yq "select(.kind == \"Secret\" and .metadata.name == \"postgresql-01-example-app-password\")
      | .stringData | has(\"$key\")" "$F" | grep -qx true \
    && echo "$key: ok" || { echo "$key: MISSING"; exit 1; }
done
```

Expected: six lines of `true`, then `username: ok` and `password: ok`.

The secret file holds several documents, so `yq -e` cannot be used for the key check. It evaluates once per document and exits 0 as long as any document produced output, which makes a missing key look green.

- [ ] **Step 6: Write the one time migration**

Create `docs/migrations/2026-08-13-add-abteilung.sql` in the gitops repo:

```sql
-- One time migration for the already running example-app-test database.
--
-- Needed because CREATE TABLE IF NOT EXISTS skips a table that already exists,
-- so the new abteilung table and the new personal.abteilung_id column cannot
-- arrive through an ArgoCD sync. A cluster built from scratch gets the finished
-- schema from init.sql and does not need this file.
--
-- Run as manni. Everything is one transaction: a mistake in the middle leaves
-- nothing half migrated.

BEGIN;

CREATE TABLE IF NOT EXISTS abteilung (
  abt_id      smallint    PRIMARY KEY,
  bezeichnung varchar(60) NOT NULL UNIQUE,
  standort    varchar(80) NOT NULL
);

INSERT INTO abteilung (abt_id, bezeichnung, standort) VALUES
  (1, 'Geschäftsführung', 'Berlin'),
  (2, 'Entwicklung',      'München'),
  (3, 'Vertrieb',         'Hamburg'),
  (4, 'Finanzen',         'Frankfurt am Main'),
  (5, 'IT-Betrieb',       'Köln')
ON CONFLICT (abt_id) DO NOTHING;

-- Added nullable on purpose. Adding it as NOT NULL would fail on the 30 rows
-- that are already there.
ALTER TABLE personal
  ADD COLUMN IF NOT EXISTS abteilung_id smallint REFERENCES abteilung(abt_id);

UPDATE personal p SET abteilung_id = m.abt_id
  FROM (VALUES
    ( 1,1),( 2,3),( 3,2),( 4,5),( 5,4),( 6,2),( 7,2),( 8,3),( 9,5),(10,2),
    (11,2),(12,2),(13,2),(14,2),(15,2),(16,2),(17,2),(18,2),(19,3),(20,3),
    (21,3),(22,4),(23,4),(24,5),(25,5),(26,5),(27,5),(28,5),(29,5),(30,5)
  ) AS m (pers_id, abt_id)
 WHERE p.pers_id = m.pers_id;

-- This is the self check. If any row were left without a department, it fails
-- and rolls the whole migration back.
ALTER TABLE personal ALTER COLUMN abteilung_id SET NOT NULL;

-- The tables belong to manni, so the app role needs explicit rights. DML only.
GRANT SELECT, INSERT, UPDATE, DELETE
   ON abteilung, job, personal, gehalt
   TO example_app;

COMMIT;

-- Check afterwards: expected 1,12,5,3,9
-- select string_agg(c::text, ',' order by abt_id) from (
--   select a.abt_id, count(*) c from personal p
--     join abteilung a on a.abt_id = p.abteilung_id group by a.abt_id) t;
```

- [ ] **Step 7: Prove the migration works, before the user runs it on the cluster**

The migration has to be tested against a database in the *old* three table shape, not against the fixture. Build that shape by taking the fixture and stripping what the migration is supposed to add:

```bash
cd /Users/mkoellges/repos/gitlab/she-ag/tools/kind/customer
SP=/private/tmp/claude-501/-Users-mkoellges-repos-gitlab-she-ag-tools-kind-gitops/145cea7a-5132-4b9e-ace2-b87400e34db7/scratchpad
CT=pg-migration-test

# Old schema: drop the abteilung table, the column and the column's values.
python3 - <<'EOF'
import re
src = open('app/test/schema.sql').read()
# remove the abteilung CREATE and its INSERT
src = re.sub(r'-- Departments\..*?\n\);\n\n', '', src, flags=re.S)
src = re.sub(r'-- Five departments\..*?WHERE NOT EXISTS \(SELECT 1 FROM abteilung\);\n\n', '', src, flags=re.S)
# personal: drop the abteilung_id column definition and the trailing value
src = src.replace("  job_id       smallint     NOT NULL REFERENCES job(job_id),\n  abteilung_id smallint     NOT NULL REFERENCES abteilung(abt_id)\n",
                  "  job_id       smallint     NOT NULL REFERENCES job(job_id)\n")
src = src.replace("INSERT INTO personal (pers_id, name, vorname, strasse, plz, ort, job_id, abteilung_id)",
                  "INSERT INTO personal (pers_id, name, vorname, strasse, plz, ort, job_id)")
src = src.replace(") AS v (pers_id, name, vorname, strasse, plz, ort, job_id, abteilung_id)",
                  ") AS v (pers_id, name, vorname, strasse, plz, ort, job_id)")
src = re.sub(r"(\d+, '[^']*',\s+'[^']*',\s+'[^']*',\s+'\d{5}', '[^']*',\s+\d+), \d+\)", r"\1)", src)
open('/tmp/old-schema.sql','w').write(src)
print("alte Schemadatei geschrieben")
EOF
cp /tmp/old-schema.sql "$SP/old-schema.sql"

docker rm -f $CT >/dev/null 2>&1 || true
docker run -d --name $CT -e POSTGRES_PASSWORD=postgres postgres:16.3 >/dev/null
for _ in $(seq 1 60); do docker exec $CT pg_isready -U postgres -q && break; sleep 1; done
docker exec $CT psql -U postgres -qc "CREATE ROLE manni LOGIN SUPERUSER PASSWORD 'x'" >/dev/null
docker exec $CT psql -U postgres -qc "CREATE ROLE example_app LOGIN PASSWORD 'y'" >/dev/null
docker exec $CT psql -U postgres -qc 'CREATE DATABASE "example-app-test" OWNER manni' >/dev/null
docker cp "$SP/old-schema.sql" $CT:/tmp/old.sql >/dev/null
docker exec $CT psql -U manni -d example-app-test -q -1 -v ON_ERROR_STOP=1 -f /tmp/old.sql

echo "--- vor der Migration: keine Spalte abteilung_id ---"
docker exec $CT psql -U manni -d example-app-test -tAXc \
  "select count(*) from information_schema.columns
    where table_name='personal' and column_name='abteilung_id'"

docker cp ../gitops/docs/migrations/2026-08-13-add-abteilung.sql $CT:/tmp/mig.sql >/dev/null
docker exec $CT psql -U manni -d example-app-test -q -v ON_ERROR_STOP=1 -f /tmp/mig.sql

echo "--- nach der Migration: Verteilung ---"
docker exec $CT psql -U manni -d example-app-test -tAXc \
  "select string_agg(c::text, ',' order by abt_id) from (
     select a.abt_id, count(*) c from personal p
       join abteilung a on a.abt_id = p.abteilung_id group by a.abt_id) t"

echo "--- nach der Migration: Spalte ist NOT NULL ---"
docker exec $CT psql -U manni -d example-app-test -tAXc \
  "select is_nullable from information_schema.columns
    where table_name='personal' and column_name='abteilung_id'"

echo "--- zweiter Lauf muss fehlerfrei durchgehen ---"
docker exec $CT psql -U manni -d example-app-test -q -v ON_ERROR_STOP=1 -f /tmp/mig.sql \
  && echo "idempotent"

docker rm -f $CT >/dev/null
```

Expected: `0` before, then `1,12,5,3,9`, then `NO`, then `idempotent`.

If the second run fails, the migration is not safe to re-run and has to be fixed. `ON CONFLICT DO NOTHING`, `IF NOT EXISTS` and a `SET NOT NULL` on an already non-null column are all repeatable, so it should pass.

- [ ] **Step 8: Hand the gitops commit and the migration to the user**

Two separate things. The commit:

```bash
cd /Users/mkoellges/repos/gitlab/she-ag/tools/kind/gitops
git add argocd/databases/cnpg/postgresql-01/db-example-app-test-schema-configmap.yaml \
        argocd/databases/cnpg/postgresql-01/db-cluster.yaml \
        argocd/databases/cnpg/postgresql-01/db-user-secrets.yaml \
        docs/migrations/2026-08-13-add-abteilung.sql
git commit -m "feat(db): add abteilung table and example_app role"
git push
```

And, after the sync has created the role, the migration against the running database:

```bash
kubectl cp docs/migrations/2026-08-13-add-abteilung.sql \
  databases/postgresql-01-1:/tmp/add-abteilung.sql -c postgres
kubectl exec -n databases postgresql-01-1 -c postgres -- \
  psql -d example-app-test -v ON_ERROR_STOP=1 -f /tmp/add-abteilung.sql
kubectl exec -n databases postgresql-01-1 -c postgres -- \
  psql -d example-app-test -tAc "select string_agg(c::text, ',' order by abt_id) from (
    select a.abt_id, count(*) c from personal p
      join abteilung a on a.abt_id = p.abteilung_id group by a.abt_id) t"
```

Expected from the last command: `1,12,5,3,9`.

Order matters: the role has to exist before the `GRANT` runs, so push and let ArgoCD sync first, then run the migration.

---

### Task 3: Database module, server skeleton, health and meta

**Files:**
- Create: `app/db.js`
- Create: `app/server.js`
- Test: `app/test/api.test.js`
- Create: `app/test/run-tests.sh`

**Interfaces:**
- Consumes: `app/test/db.sh` from Task 1.
- Produces: `db.js` exporting `pool`, `q(text, params) -> Promise<rows>` and `tx(fn) -> Promise<any>` where `fn` receives a `pg` client with `BEGIN` already issued.
- Produces: `server.js` exporting `createApp() -> express.Application` and starting a listener only when run directly.
- Produces: `GET /healthz` and `GET /api/meta`, used by every page and by the container test.

- [ ] **Step 1: Write the failing test**

Create `app/test/api.test.js`:

```js
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../server.js';
import { pool } from '../db.js';

let base;
let server;

before(async () => {
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await new Promise((r) => server.close(r));
  await pool.end();
});

test('healthz reports ok while the database is up', async () => {
  const res = await fetch(`${base}/healthz`);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { status: 'ok' });
});

test('meta reports stage and hostname', async () => {
  const res = await fetch(`${base}/api/meta`);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.stage, 'TEST');
  assert.equal(typeof body.hostname, 'string');
  assert.ok(body.hostname.length > 0);
});
```

- [ ] **Step 2: Write the test runner**

Create `app/test/run-tests.sh`:

```bash
#!/usr/bin/env bash
# Runs the API tests against a throwaway PostgreSQL. Never the kind cluster.
set -euo pipefail

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$APP_DIR"

set -a; source test/db.sh; set +a
export STAGE=TEST

# The fixture must match the seed in the gitops repo. Compared when a checkout
# is pointed at, skipped loudly when it is not.
if [ -n "${GITOPS_REPO:-}" ]; then
  CM="$GITOPS_REPO/argocd/databases/cnpg/postgresql-01/db-example-app-test-schema-configmap.yaml"
  if diff <(yq -e '.data."init.sql"' "$CM") test/schema.sql >/dev/null; then
    echo "schema fixture matches the gitops seed"
  else
    echo "FAIL: test/schema.sql and the gitops seed have drifted apart" >&2
    diff <(yq -e '.data."init.sql"' "$CM") test/schema.sql >&2 || true
    exit 1
  fi
else
  echo "NOTE: GITOPS_REPO is not set, skipping the schema comparison."
  echo "      Run with GITOPS_REPO=../../gitops to include it."
fi

trap db_down EXIT
db_up

# A glob, not the directory: on Node 26 `node --test test/` tries to load the
# directory as a module and dies with MODULE_NOT_FOUND.
node --test 'test/**/*.test.js'
```

Make both scripts executable:

```bash
chmod +x app/test/run-tests.sh app/test/db.sh
```

- [ ] **Step 3: Run the test to verify it fails**

```bash
cd /Users/mkoellges/repos/gitlab/she-ag/tools/kind/customer/app
npm test
```

Expected: the schema comparison note, the database comes up, then a failure from `node --test` because `../server.js` cannot be imported. The message names `server.js`. If the failure is anything else, the harness is broken rather than the test.

- [ ] **Step 4: Write db.js**

Create `app/db.js`:

```js
// The only file that knows about pg. Routes use q() and tx().
import pg from 'pg';

export const pool = new pg.Pool({
  host: process.env.PGHOST ?? '127.0.0.1',
  port: Number(process.env.PGPORT ?? 5432),
  database: process.env.PGDATABASE ?? 'example-app-test',
  user: process.env.PGUSER ?? 'example_app',
  password: process.env.PGPASSWORD,
  ssl: process.env.PGSSLMODE === 'disable' ? false : { rejectUnauthorized: false },
  max: 5,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 5_000,
});

// One-off query. Returns the rows, because no caller has ever needed more.
export async function q(text, params = []) {
  const res = await pool.query(text, params);
  return res.rows;
}

// Runs fn inside a transaction and hands it a client. Commits on return,
// rolls back on throw. Callers that touch two tables must use this.
export async function tx(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const out = await fn(client);
    await client.query('COMMIT');
    return out;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}
```

The TLS setting deserves a word. In the cluster the connection goes to
`postgresql-01-rw` with a certificate signed by the cluster's own CA, which the app does not
carry, so verification is switched off while encryption stays on. Locally `PGSSLMODE=disable`
turns it off completely because the test container serves no TLS at all.

- [ ] **Step 5: Write server.js**

Create `app/server.js`:

```js
import express from 'express';
import { hostname } from 'node:os';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { q } from './db.js';

const here = dirname(fileURLToPath(import.meta.url));

export function createApp() {
  const app = express();
  app.use(express.json());

  // Liveness and readiness. 503 rather than 500: the app is fine, its
  // dependency is not, and Kubernetes should take it out of rotation.
  app.get('/healthz', async (_req, res) => {
    try {
      await q('select 1');
      res.json({ status: 'ok' });
    } catch {
      res.status(503).json({ status: 'no database' });
    }
  });

  // Stage and pod name. This display is the original purpose of the
  // example-app and every page keeps showing it.
  app.get('/api/meta', (_req, res) => {
    res.json({ stage: process.env.STAGE ?? 'UNKNOWN', hostname: hostname() });
  });

  app.use(express.static(join(here, 'public')));
  return app;
}

// Only listen when started directly, so tests can pick their own port.
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT ?? 8080);
  createApp().listen(port, () => console.log(`example-app listening on ${port}`));
}
```

- [ ] **Step 6: Run the test to verify it passes**

```bash
cd /Users/mkoellges/repos/gitlab/she-ag/tools/kind/customer/app
npm test
```

Expected: both tests pass. `STAGE=TEST` is set by `run-tests.sh`, which is why the meta test expects `TEST`.

- [ ] **Step 7: Hand the commit to the user**

```bash
git add app/db.js app/server.js app/test/api.test.js app/test/run-tests.sh
git commit -m "feat(app): add server skeleton with health and meta endpoints"
```

---

### Task 4: PostgreSQL error mapping

**Files:**
- Create: `app/errors.js`
- Modify: `app/test/api.test.js`

**Interfaces:**
- Produces: `errors.js` exporting `statusFor(err) -> number` and `sendError(res, err, detail)`. Routes call `sendError` in their `catch`. `detail` is an optional string that replaces the generic message, used where the route knows more than the error code does.

- [ ] **Step 1: Write the failing test**

Append to `app/test/api.test.js`:

```js
import { statusFor } from '../errors.js';

test('postgres error codes map to http status', () => {
  assert.equal(statusFor({ code: '23503' }), 409); // foreign key
  assert.equal(statusFor({ code: '23505' }), 409); // unique
  assert.equal(statusFor({ code: '23514' }), 400); // check
  assert.equal(statusFor({ code: '23502' }), 400); // not null
  assert.equal(statusFor({ code: '42501' }), 500); // insufficient privilege
  assert.equal(statusFor({}), 500);
  assert.equal(statusFor(new Error('boom')), 500);
});
```

`42501` is in there on purpose. Insufficient privilege is a deployment mistake, not something the caller did wrong, so it must not turn into a 4xx that makes the browser look guilty.

- [ ] **Step 2: Run the test to verify it fails**

```bash
cd app && npm test
```

Expected: failure importing `../errors.js`.

- [ ] **Step 3: Write errors.js**

Create `app/errors.js`:

```js
// Turns PostgreSQL error codes into HTTP answers. Without this a rejected
// delete reaches the browser as a 500 with database internals in it.
const STATUS_BY_CODE = {
  '23503': 409, // foreign_key_violation, something still points at this row
  '23505': 409, // unique_violation, that value is taken
  '23514': 400, // check_violation, a rule rejected the value
  '23502': 400, // not_null_violation, a required field was empty
};

const MESSAGE_BY_CODE = {
  '23503': 'Der Datensatz wird noch verwendet und kann nicht gelöscht werden.',
  '23505': 'Dieser Wert ist bereits vergeben.',
  '23514': 'Ein Wert liegt außerhalb des erlaubten Bereichs.',
  '23502': 'Ein Pflichtfeld ist leer.',
};

export function statusFor(err) {
  return STATUS_BY_CODE[err?.code] ?? 500;
}

// detail wins over the generic text, for cases where the route knows more,
// for example how many people still sit in the department.
export function sendError(res, err, detail) {
  const status = statusFor(err);
  if (status === 500) {
    console.error('unhandled database error:', err);
    return res.status(500).json({ error: 'Interner Fehler.' });
  }
  res.status(status).json({ error: detail ?? MESSAGE_BY_CODE[err.code] });
}
```

- [ ] **Step 4: Run the test to verify it passes**

```bash
cd app && npm test
```

Expected: all three tests pass.

- [ ] **Step 5: Commit**

```bash
git add app/errors.js app/test/api.test.js
git commit -m "feat(app): map postgres error codes to http responses"
```

---

### Task 5: CRUD for abteilung and job

**Files:**
- Create: `app/routes/abteilung.js`
- Create: `app/routes/job.js`
- Modify: `app/server.js`
- Modify: `app/test/api.test.js`

**Interfaces:**
- Consumes: `q`, `tx` from `db.js`; `sendError` from `errors.js`.
- Produces: `abteilungRouter` and `jobRouter`, both default exports, mounted at `/api/abteilung` and `/api/job`.
- Produces response shape for `GET /api/abteilung`: `[{abt_id, bezeichnung, standort, mitarbeiter}]` where `mitarbeiter` is a number.
- Produces response shape for `GET /api/job`: `[{job_id, bezeichnung, ebene, min_eur_monat, max_eur_monat, mitarbeiter}]`, all numbers except `bezeichnung`.

- [ ] **Step 1: Write the failing tests**

Append to `app/test/api.test.js`:

```js
test('abteilung list carries head counts', async () => {
  const rows = await (await fetch(`${base}/api/abteilung`)).json();
  assert.equal(rows.length, 5);
  assert.deepEqual(rows.map((r) => r.mitarbeiter), [1, 12, 5, 3, 9]);
  assert.equal(rows[0].bezeichnung, 'Geschäftsführung');
  assert.equal(rows[0].standort, 'Berlin');
});

test('job list carries head counts and numeric bands', async () => {
  const rows = await (await fetch(`${base}/api/job`)).json();
  assert.equal(rows.length, 4);
  assert.deepEqual(rows.map((r) => r.mitarbeiter), [1, 3, 6, 20]);
  const ceo = rows.find((r) => r.bezeichnung === 'CEO');
  assert.equal(ceo.min_eur_monat, 18000);   // number, not "18000.00"
  assert.equal(ceo.max_eur_monat, 25000);
});

test('a new abteilung gets the next free id', async () => {
  const res = await fetch(`${base}/api/abteilung`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ bezeichnung: 'Marketing', standort: 'Bremen' }),
  });
  assert.equal(res.status, 201);
  const created = await res.json();
  assert.equal(created.abt_id, 6);
  assert.equal(created.mitarbeiter, 0);
});

test('a duplicate abteilung name is refused with 409', async () => {
  const res = await fetch(`${base}/api/abteilung`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ bezeichnung: 'Entwicklung', standort: 'Kiel' }),
  });
  assert.equal(res.status, 409);
  assert.match((await res.json()).error, /bereits vergeben/);
});

test('an empty abteilung can be deleted', async () => {
  const res = await fetch(`${base}/api/abteilung/6`, { method: 'DELETE' });
  assert.equal(res.status, 204);
});

test('deleting an abteilung with people gives 409 and names the count', async () => {
  const res = await fetch(`${base}/api/abteilung/2`, { method: 'DELETE' });
  assert.equal(res.status, 409);
  const body = await res.json();
  assert.match(body.error, /Entwicklung/);
  assert.match(body.error, /12/);
});

test('deleting a job with people gives 409 and names the count', async () => {
  const res = await fetch(`${base}/api/job/4`, { method: 'DELETE' });
  assert.equal(res.status, 409);
  const body = await res.json();
  assert.match(body.error, /Engineer/);
  assert.match(body.error, /20/);
});

test('a job band can be narrowed even though people fall outside it', async () => {
  const res = await fetch(`${base}/api/job/4`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      bezeichnung: 'Engineer', ebene: 4,
      min_eur_monat: 6000, max_eur_monat: 6800,
    }),
  });
  assert.equal(res.status, 200);
  assert.equal((await res.json()).min_eur_monat, 6000);
});

test('an unknown id gives 404', async () => {
  const res = await fetch(`${base}/api/abteilung/999`, { method: 'DELETE' });
  assert.equal(res.status, 404);
});
```

These tests change data and run in file order, so the ids they use are chosen not to collide: `Marketing` becomes 6 and is deleted again, and the band change on job 4 comes after the delete test that relies on job 4 still existing.

- [ ] **Step 2: Run to verify they fail**

```bash
cd app && npm test
```

Expected: the new tests fail with 404 from the static handler, because nothing is mounted at `/api/abteilung` yet.

- [ ] **Step 3: Write routes/abteilung.js**

Create `app/routes/abteilung.js`:

```js
import { Router } from 'express';
import { q, tx } from '../db.js';
import { sendError } from '../errors.js';

const router = Router();

const LIST = `
  select a.abt_id, a.bezeichnung, a.standort,
         count(p.pers_id)::int as mitarbeiter
    from abteilung a
    left join personal p on p.abteilung_id = a.abt_id
   group by a.abt_id, a.bezeichnung, a.standort
   order by a.abt_id`;

router.get('/', async (_req, res) => {
  try {
    res.json(await q(LIST));
  } catch (err) {
    sendError(res, err);
  }
});

router.post('/', async (req, res) => {
  const { bezeichnung, standort } = req.body ?? {};
  try {
    const row = await tx(async (c) => {
      // No sequence behind abt_id, the seed writes fixed values. Reading the
      // maximum inside the transaction keeps two inserts off the same number.
      const { rows: [next] } = await c.query(
        'select coalesce(max(abt_id), 0) + 1 as id from abteilung');
      const { rows: [created] } = await c.query(
        `insert into abteilung (abt_id, bezeichnung, standort)
         values ($1, $2, $3) returning abt_id, bezeichnung, standort`,
        [next.id, bezeichnung, standort]);
      return created;
    });
    res.status(201).json({ ...row, mitarbeiter: 0 });
  } catch (err) {
    sendError(res, err);
  }
});

router.put('/:id', async (req, res) => {
  const { bezeichnung, standort } = req.body ?? {};
  try {
    const rows = await q(
      `update abteilung set bezeichnung = $2, standort = $3
        where abt_id = $1
       returning abt_id, bezeichnung, standort`,
      [req.params.id, bezeichnung, standort]);
    if (rows.length === 0) return res.status(404).json({ error: 'Nicht gefunden.' });
    res.json(rows[0]);
  } catch (err) {
    sendError(res, err);
  }
});

router.delete('/:id', async (req, res) => {
  try {
    const rows = await q('delete from abteilung where abt_id = $1 returning abt_id',
      [req.params.id]);
    if (rows.length === 0) return res.status(404).json({ error: 'Nicht gefunden.' });
    res.status(204).end();
  } catch (err) {
    // The foreign key is the real gate. The count is only for the message, so
    // it is fetched after the fact rather than checked up front, which would
    // race and still not be authoritative.
    if (err.code === '23503') {
      const [info] = await q(
        `select a.bezeichnung, count(p.pers_id)::int as mitarbeiter
           from abteilung a join personal p on p.abteilung_id = a.abt_id
          where a.abt_id = $1 group by a.bezeichnung`,
        [req.params.id]).catch(() => [null]);
      const detail = info
        ? `Abteilung ${info.bezeichnung} hat noch ${info.mitarbeiter} Mitarbeiter.`
        : undefined;
      return sendError(res, err, detail);
    }
    sendError(res, err);
  }
});

export default router;
```

- [ ] **Step 4: Write routes/job.js**

Create `app/routes/job.js`:

```js
import { Router } from 'express';
import { q, tx } from '../db.js';
import { sendError } from '../errors.js';

const router = Router();

// float8 casts on purpose: pg hands numeric back as a string, and the frontend
// and the tests both want numbers.
const LIST = `
  select j.job_id, j.bezeichnung, j.ebene,
         j.min_eur_monat::float8 as min_eur_monat,
         j.max_eur_monat::float8 as max_eur_monat,
         count(p.pers_id)::int as mitarbeiter
    from job j
    left join personal p on p.job_id = j.job_id
   group by j.job_id, j.bezeichnung, j.ebene, j.min_eur_monat, j.max_eur_monat
   order by j.ebene, j.job_id`;

const RETURNING = `returning job_id, bezeichnung, ebene,
  min_eur_monat::float8 as min_eur_monat, max_eur_monat::float8 as max_eur_monat`;

router.get('/', async (_req, res) => {
  try {
    res.json(await q(LIST));
  } catch (err) {
    sendError(res, err);
  }
});

router.post('/', async (req, res) => {
  const { bezeichnung, ebene, min_eur_monat, max_eur_monat } = req.body ?? {};
  try {
    const row = await tx(async (c) => {
      const { rows: [next] } = await c.query(
        'select coalesce(max(job_id), 0) + 1 as id from job');
      const { rows: [created] } = await c.query(
        `insert into job (job_id, bezeichnung, ebene, min_eur_monat, max_eur_monat)
         values ($1, $2, $3, $4, $5) ${RETURNING}`,
        [next.id, bezeichnung, ebene, min_eur_monat, max_eur_monat]);
      return created;
    });
    res.status(201).json({ ...row, mitarbeiter: 0 });
  } catch (err) {
    sendError(res, err);
  }
});

// Narrowing a band is allowed even when it leaves people outside it. The
// report shows that as "ausserhalb Band" instead of the API refusing the edit.
router.put('/:id', async (req, res) => {
  const { bezeichnung, ebene, min_eur_monat, max_eur_monat } = req.body ?? {};
  try {
    const rows = await q(
      `update job set bezeichnung = $2, ebene = $3,
                      min_eur_monat = $4, max_eur_monat = $5
        where job_id = $1 ${RETURNING}`,
      [req.params.id, bezeichnung, ebene, min_eur_monat, max_eur_monat]);
    if (rows.length === 0) return res.status(404).json({ error: 'Nicht gefunden.' });
    res.json(rows[0]);
  } catch (err) {
    sendError(res, err);
  }
});

router.delete('/:id', async (req, res) => {
  try {
    const rows = await q('delete from job where job_id = $1 returning job_id',
      [req.params.id]);
    if (rows.length === 0) return res.status(404).json({ error: 'Nicht gefunden.' });
    res.status(204).end();
  } catch (err) {
    if (err.code === '23503') {
      const [info] = await q(
        `select j.bezeichnung, count(p.pers_id)::int as mitarbeiter
           from job j join personal p on p.job_id = j.job_id
          where j.job_id = $1 group by j.bezeichnung`,
        [req.params.id]).catch(() => [null]);
      const detail = info
        ? `Position ${info.bezeichnung} hat noch ${info.mitarbeiter} Mitarbeiter.`
        : undefined;
      return sendError(res, err, detail);
    }
    sendError(res, err);
  }
});

export default router;
```

- [ ] **Step 5: Mount both routers**

In `app/server.js`, add the imports next to the existing ones:

```js
import abteilungRouter from './routes/abteilung.js';
import jobRouter from './routes/job.js';
```

and mount them directly above the `express.static` line, because the static handler answers everything it can and would swallow unknown API paths:

```js
  app.use('/api/abteilung', abteilungRouter);
  app.use('/api/job', jobRouter);
```

- [ ] **Step 6: Run to verify they pass**

```bash
cd app && npm test
```

Expected: every test passes.

- [ ] **Step 7: Commit**

```bash
git add app/routes/abteilung.js app/routes/job.js app/server.js app/test/api.test.js
git commit -m "feat(app): add CRUD for abteilung and job"
```

---

### Task 6: CRUD for personal including pay

**Files:**
- Create: `app/routes/personal.js`
- Modify: `app/server.js`
- Modify: `app/test/api.test.js`

**Interfaces:**
- Consumes: `q`, `tx`, `sendError`.
- Produces: `personalRouter`, default export, mounted at `/api/personal`.
- Produces response shape: `[{pers_id, name, vorname, strasse, plz, ort, job_id, job, abteilung_id, abteilung, gehalt_eur_monat, monate, gehalt_eur_jahr}]`. `gehalt_eur_monat`, `monate` and `gehalt_eur_jahr` are numbers, or `null` when a person has no pay row.

- [ ] **Step 1: Write the failing tests**

Append to `app/test/api.test.js`:

```js
test('personal list joins job, abteilung and pay', async () => {
  const rows = await (await fetch(`${base}/api/personal`)).json();
  assert.equal(rows.length, 30);
  const ceo = rows[0];
  assert.equal(ceo.pers_id, 1);
  assert.equal(ceo.name, 'Becker');
  assert.equal(ceo.job, 'CEO');
  assert.equal(ceo.abteilung, 'Geschäftsführung');
  assert.equal(ceo.gehalt_eur_monat, 21500);
  assert.equal(ceo.monate, 12);
  assert.equal(ceo.gehalt_eur_jahr, 258000);
});

test('creating a person writes both tables and picks the next id', async () => {
  const res = await fetch(`${base}/api/personal`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      name: 'Neu', vorname: 'Nina', strasse: 'Testweg 1',
      plz: '12345', ort: 'Teststadt', job_id: 4, abteilung_id: 2,
      gehalt_eur_monat: 5000, monate: 13,
    }),
  });
  assert.equal(res.status, 201);
  const created = await res.json();
  assert.equal(created.pers_id, 31);
  assert.equal(created.gehalt_eur_jahr, 65000);
  assert.equal(created.abteilung, 'Entwicklung');

  const rows = await (await fetch(`${base}/api/personal`)).json();
  assert.equal(rows.length, 31);
});

test('updating a person changes both tables', async () => {
  const res = await fetch(`${base}/api/personal/31`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      name: 'Neu', vorname: 'Nina', strasse: 'Testweg 2',
      plz: '54321', ort: 'Andersstadt', job_id: 3, abteilung_id: 4,
      gehalt_eur_monat: 7500, monate: 12,
    }),
  });
  assert.equal(res.status, 200);
  const updated = await res.json();
  assert.equal(updated.strasse, 'Testweg 2');
  assert.equal(updated.job, 'Team-Leiter');
  assert.equal(updated.abteilung, 'Finanzen');
  assert.equal(updated.gehalt_eur_jahr, 90000);
});

test('months outside 12 to 14 are refused with 400', async () => {
  const res = await fetch(`${base}/api/personal/31`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      name: 'Neu', vorname: 'Nina', strasse: 'Testweg 2',
      plz: '54321', ort: 'Andersstadt', job_id: 3, abteilung_id: 4,
      gehalt_eur_monat: 7500, monate: 18,
    }),
  });
  assert.equal(res.status, 400);
  assert.match((await res.json()).error, /Bereich/);
});

test('a rejected update leaves the row untouched', async () => {
  const rows = await (await fetch(`${base}/api/personal`)).json();
  const p = rows.find((r) => r.pers_id === 31);
  assert.equal(p.monate, 12);
  assert.equal(p.gehalt_eur_jahr, 90000);
});

test('deleting a person removes the pay row too', async () => {
  const res = await fetch(`${base}/api/personal/31`, { method: 'DELETE' });
  assert.equal(res.status, 204);

  const rows = await (await fetch(`${base}/api/personal`)).json();
  assert.equal(rows.length, 30);

  // Creating a person again reuses pers_id 31, because max(pers_id) is 30
  // again. If the old pay row had survived the delete, inserting into gehalt
  // would hit the primary key and come back as 409. A 201 proves the cascade
  // fired. No gehalt endpoint is needed to show it.
  const again = await fetch(`${base}/api/personal`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      name: 'Nochmal', vorname: 'Nils', strasse: 'Testweg 3',
      plz: '99999', ort: 'Wiederstadt', job_id: 4, abteilung_id: 2,
      gehalt_eur_monat: 4400, monate: 12,
    }),
  });
  assert.equal(again.status, 201);
  assert.equal((await again.json()).pers_id, 31);

  // Leave the table as the later aggregate tests expect it: exactly 30 people.
  assert.equal((await fetch(`${base}/api/personal/31`, { method: 'DELETE' })).status, 204);
});

test('an unknown department is refused with 409', async () => {
  const res = await fetch(`${base}/api/personal`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      name: 'Falsch', vorname: 'Fritz', strasse: 'Weg 1',
      plz: '11111', ort: 'Nirgendwo', job_id: 4, abteilung_id: 99,
      gehalt_eur_monat: 5000, monate: 12,
    }),
  });
  assert.equal(res.status, 409);
});
```

The "rejected update leaves the row untouched" test is the one that proves the transaction. Without `tx`, the `personal` update would already be committed when the `gehalt` update fails on the check constraint, and the row would carry the new street with the old pay.

- [ ] **Step 2: Run to verify they fail**

```bash
cd app && npm test
```

Expected: the personal tests fail, nothing is mounted at `/api/personal`.

- [ ] **Step 3: Write routes/personal.js**

Create `app/routes/personal.js`:

```js
import { Router } from 'express';
import { q, tx } from '../db.js';
import { sendError } from '../errors.js';

const router = Router();

// left join on gehalt: a person whose pay row was deleted by hand should still
// be visible and fixable, not silently disappear from the list.
const SELECT_ONE = `
  select p.pers_id, p.name, p.vorname, p.strasse, p.plz, p.ort,
         p.job_id, j.bezeichnung as job,
         p.abteilung_id, a.bezeichnung as abteilung,
         g.gehalt_eur_monat::float8 as gehalt_eur_monat,
         g.monate,
         (g.gehalt_eur_monat * g.monate)::float8 as gehalt_eur_jahr
    from personal p
    join job j on j.job_id = p.job_id
    join abteilung a on a.abt_id = p.abteilung_id
    left join gehalt g on g.pers_id = p.pers_id`;

const FIELDS = ['name', 'vorname', 'strasse', 'plz', 'ort', 'job_id', 'abteilung_id'];

router.get('/', async (_req, res) => {
  try {
    res.json(await q(`${SELECT_ONE} order by p.pers_id`));
  } catch (err) {
    sendError(res, err);
  }
});

router.post('/', async (req, res) => {
  const b = req.body ?? {};
  try {
    const id = await tx(async (c) => {
      const { rows: [next] } = await c.query(
        'select coalesce(max(pers_id), 0) + 1 as id from personal');
      await c.query(
        `insert into personal (pers_id, ${FIELDS.join(', ')})
         values ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [next.id, ...FIELDS.map((f) => b[f])]);
      await c.query(
        `insert into gehalt (pers_id, gehalt_eur_monat, monate) values ($1, $2, $3)`,
        [next.id, b.gehalt_eur_monat, b.monate]);
      return next.id;
    });
    const [row] = await q(`${SELECT_ONE} where p.pers_id = $1`, [id]);
    res.status(201).json(row);
  } catch (err) {
    sendError(res, err);
  }
});

// Both tables in one transaction. A check violation on the pay row must not
// leave the master data half updated.
router.put('/:id', async (req, res) => {
  const b = req.body ?? {};
  const id = req.params.id;
  try {
    const found = await tx(async (c) => {
      const { rowCount } = await c.query(
        `update personal set name = $2, vorname = $3, strasse = $4, plz = $5,
                             ort = $6, job_id = $7, abteilung_id = $8
          where pers_id = $1`,
        [id, ...FIELDS.map((f) => b[f])]);
      if (rowCount === 0) return false;
      await c.query(
        `insert into gehalt (pers_id, gehalt_eur_monat, monate)
         values ($1, $2, $3)
         on conflict (pers_id) do update
            set gehalt_eur_monat = excluded.gehalt_eur_monat,
                monate = excluded.monate`,
        [id, b.gehalt_eur_monat, b.monate]);
      return true;
    });
    if (!found) return res.status(404).json({ error: 'Nicht gefunden.' });
    const [row] = await q(`${SELECT_ONE} where p.pers_id = $1`, [id]);
    res.json(row);
  } catch (err) {
    sendError(res, err);
  }
});

router.delete('/:id', async (req, res) => {
  try {
    // gehalt follows through ON DELETE CASCADE.
    const rows = await q('delete from personal where pers_id = $1 returning pers_id',
      [req.params.id]);
    if (rows.length === 0) return res.status(404).json({ error: 'Nicht gefunden.' });
    res.status(204).end();
  } catch (err) {
    sendError(res, err);
  }
});

export default router;
```

The upsert in `PUT` covers the person whose pay row is missing: the same request repairs it instead of failing.

- [ ] **Step 4: Mount it**

In `app/server.js`, add the import and mount it with the others:

```js
import personalRouter from './routes/personal.js';
```

```js
  app.use('/api/personal', personalRouter);
```

- [ ] **Step 5: Run to verify they pass**

```bash
cd app && npm test
```

Expected: every test passes.

- [ ] **Step 6: Commit**

```bash
git add app/routes/personal.js app/server.js app/test/api.test.js
git commit -m "feat(app): add CRUD for personal including pay"
```

---

### Task 7: Aggregates for the report

**Files:**
- Create: `app/routes/stats.js`
- Modify: `app/server.js`
- Modify: `app/test/api.test.js`

**Interfaces:**
- Produces: `statsRouter`, mounted at `/api/stats`, answering `?by=abteilung`, `?by=position`, `?by=gesamt`.
- `by=abteilung` returns `[{label, anzahl, summe_jahr, mittel_jahr, min_monat, max_monat}]`.
- `by=position` returns the same plus `{min_band, max_band, ausserhalb_band}`.
- `by=gesamt` returns one object `{anzahl, summe_jahr, mittel_jahr, ausserhalb_band}`.
- All numbers are JSON numbers. Task 9 reads exactly these names.

- [ ] **Step 1: Compute the expected figures by hand**

The tests must not check the code against itself. Work the numbers out from the seed data first:

```bash
cd /Users/mkoellges/repos/gitlab/she-ag/tools/kind/customer
python3 - <<'EOF'
pay = {1:(21500,12),2:(11800,13),3:(12400,13),4:(10900,13),5:(7400,13),
       6:(8100,13),7:(7900,13),8:(8800,13),9:(7200,12),10:(9100,13),
       11:(4350,12),12:(5100,13),13:(4800,12),14:(6200,14),15:(5650,13),
       16:(4450,12),17:(5900,13),18:(6500,14),19:(4700,12),20:(5300,13),
       21:(6050,13),22:(4250,12),23:(5450,13),24:(6750,14),25:(4950,12),
       26:(5750,13),27:(4600,12),28:(6350,14),29:(5200,13),30:(4400,12)}
dept = {1:1,2:3,3:2,4:5,5:4,6:2,7:2,8:3,9:5,10:2,11:2,12:2,13:2,14:2,15:2,
        16:2,17:2,18:2,19:3,20:3,21:3,22:4,23:4,24:5,25:5,26:5,27:5,28:5,29:5,30:5}
job  = {**{1:1}, **{i:2 for i in (2,3,4)}, **{i:3 for i in range(5,11)},
        **{i:4 for i in range(11,31)}}
names = {1:'Geschäftsführung',2:'Entwicklung',3:'Vertrieb',4:'Finanzen',5:'IT-Betrieb'}
jn = {1:'CEO',2:'Bereichsleiter',3:'Team-Leiter',4:'Engineer'}
jahr = {p:(m*n) for p,(m,n) in pay.items()}
print("GESAMT anzahl", len(pay), "summe_jahr", sum(jahr.values()),
      "mittel_jahr", round(sum(jahr.values())/len(jahr), 2))
for d in sorted(names):
    ids = [p for p in pay if dept[p]==d]
    print(f"abteilung {names[d]:18s} anzahl {len(ids):2d} summe_jahr {sum(jahr[p] for p in ids):9d}")
for j in sorted(jn):
    ids = [p for p in pay if job[p]==j]
    print(f"position  {jn[j]:18s} anzahl {len(ids):2d} summe_jahr {sum(jahr[p] for p in ids):9d}")
EOF
```

Write the printed numbers into the test in Step 2. Do not copy them out of a query against the database, that would only prove the query agrees with itself.

- [ ] **Step 2: Write the failing tests**

Append to `app/test/api.test.js`. The figures below are the ones Step 1 prints, already filled in.
Verify they match your run before moving on; if they differ, the seed data was changed and the
expectations have to follow.

```js
// Helper so the band tests do not depend on what an earlier test left behind.
async function setEngineerBand(min, max) {
  const res = await fetch(`${base}/api/job/4`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      bezeichnung: 'Engineer', ebene: 4,
      min_eur_monat: min, max_eur_monat: max,
    }),
  });
  assert.equal(res.status, 200);
}

test('gesamt aggregate matches hand computed figures', async () => {
  const s = await (await fetch(`${base}/api/stats?by=gesamt`)).json();
  assert.equal(s.anzahl, 30);
  assert.equal(s.summe_jahr, 2714000);
  assert.equal(s.mittel_jahr, 90466.67);
});

test('abteilung aggregate has one row per department in id order', async () => {
  const rows = await (await fetch(`${base}/api/stats?by=abteilung`)).json();
  assert.deepEqual(rows.map((r) => r.label),
    ['Geschäftsführung', 'Entwicklung', 'Vertrieb', 'Finanzen', 'IT-Betrieb']);
  assert.deepEqual(rows.map((r) => r.anzahl), [1, 12, 5, 3, 9]);
  assert.deepEqual(rows.map((r) => r.summe_jahr),
    [258000, 1044950, 471750, 218050, 721250]);
  assert.equal(typeof rows[1].summe_jahr, 'number'); // not "1044950.00"
});

test('position aggregate matches hand computed figures', async () => {
  await setEngineerBand(4200, 6800); // the band this test expects
  const rows = await (await fetch(`${base}/api/stats?by=position`)).json();
  assert.deepEqual(rows.map((r) => r.label),
    ['CEO', 'Bereichsleiter', 'Team-Leiter', 'Engineer']);
  assert.deepEqual(rows.map((r) => r.anzahl), [1, 3, 6, 20]);
  assert.deepEqual(rows.map((r) => r.summe_jahr),
    [258000, 456300, 623300, 1376400]);
  assert.deepEqual(rows.map((r) => r.mittel_jahr),
    [258000, 152100, 103883.33, 68820]);
  const eng = rows.find((r) => r.label === 'Engineer');
  assert.equal(eng.min_band, 4200);
  assert.equal(eng.max_band, 6800);
  assert.equal(eng.ausserhalb_band, 0);
});

test('narrowing a band raises ausserhalb_band instead of failing', async () => {
  await setEngineerBand(6000, 6800);
  const rows = await (await fetch(`${base}/api/stats?by=position`)).json();
  const eng = rows.find((r) => r.label === 'Engineer');
  // Of the 20 engineers only 6200, 6350, 6500, 6050 and 6750 stay inside.
  assert.equal(eng.ausserhalb_band, 15);
  assert.equal(eng.anzahl, 20);
  await setEngineerBand(4200, 6800); // leave the data as it was found
});

test('an unknown by value gives 400', async () => {
  const res = await fetch(`${base}/api/stats?by=quatsch`);
  assert.equal(res.status, 400);
});
```

Each band test sets the band it needs and the narrowing test puts it back. That way these tests
do not depend on running after or before the band test in Task 5, which would otherwise make the
result depend on file order.

- [ ] **Step 3: Run to verify they fail**

```bash
cd app && npm test
```

Expected: the stats tests fail, nothing is mounted at `/api/stats`.

- [ ] **Step 4: Write routes/stats.js**

Create `app/routes/stats.js`:

```js
import { Router } from 'express';
import { q } from '../db.js';
import { sendError } from '../errors.js';

const router = Router();

// float8 everywhere, because pg returns numeric as a string and both the
// charts and the tests want numbers.
const BY_ABTEILUNG = `
  select a.bezeichnung as label,
         count(*)::int as anzahl,
         sum(g.gehalt_eur_monat * g.monate)::float8 as summe_jahr,
         round(avg(g.gehalt_eur_monat * g.monate), 2)::float8 as mittel_jahr,
         min(g.gehalt_eur_monat)::float8 as min_monat,
         max(g.gehalt_eur_monat)::float8 as max_monat
    from personal p
    join abteilung a on a.abt_id = p.abteilung_id
    join gehalt g on g.pers_id = p.pers_id
   group by a.abt_id, a.bezeichnung
   order by a.abt_id`;

const BY_POSITION = `
  select j.bezeichnung as label,
         count(*)::int as anzahl,
         sum(g.gehalt_eur_monat * g.monate)::float8 as summe_jahr,
         round(avg(g.gehalt_eur_monat * g.monate), 2)::float8 as mittel_jahr,
         min(g.gehalt_eur_monat)::float8 as min_monat,
         max(g.gehalt_eur_monat)::float8 as max_monat,
         j.min_eur_monat::float8 as min_band,
         j.max_eur_monat::float8 as max_band,
         count(*) filter (
           where g.gehalt_eur_monat not between j.min_eur_monat and j.max_eur_monat
         )::int as ausserhalb_band
    from personal p
    join job j on j.job_id = p.job_id
    join gehalt g on g.pers_id = p.pers_id
   group by j.job_id, j.bezeichnung, j.ebene, j.min_eur_monat, j.max_eur_monat
   order by j.ebene, j.job_id`;

const GESAMT = `
  select count(*)::int as anzahl,
         sum(g.gehalt_eur_monat * g.monate)::float8 as summe_jahr,
         round(avg(g.gehalt_eur_monat * g.monate), 2)::float8 as mittel_jahr,
         count(*) filter (
           where g.gehalt_eur_monat not between j.min_eur_monat and j.max_eur_monat
         )::int as ausserhalb_band
    from personal p
    join job j on j.job_id = p.job_id
    join gehalt g on g.pers_id = p.pers_id`;

router.get('/', async (req, res) => {
  const by = req.query.by;
  try {
    if (by === 'abteilung') return res.json(await q(BY_ABTEILUNG));
    if (by === 'position') return res.json(await q(BY_POSITION));
    if (by === 'gesamt') {
      const [row] = await q(GESAMT);
      return res.json(row);
    }
    res.status(400).json({ error: 'by muss abteilung, position oder gesamt sein.' });
  } catch (err) {
    sendError(res, err);
  }
});

export default router;
```

- [ ] **Step 5: Mount it**

In `app/server.js`:

```js
import statsRouter from './routes/stats.js';
```

```js
  app.use('/api/stats', statsRouter);
```

- [ ] **Step 6: Run to verify they pass**

```bash
cd app && npm test
```

Expected: every test passes. If `summe_jahr` comes back as a string, a `::float8` cast is missing.

- [ ] **Step 7: Commit**

```bash
git add app/routes/stats.js app/server.js app/test/api.test.js
git commit -m "feat(app): add salary aggregates by department, position and total"
```

---

### Task 8: Maintenance pages

**Files:**
- Create: `app/public/style.css`, `app/public/app.js`
- Create: `app/public/index.html`, `app/public/jobs.html`, `app/public/abteilungen.html`
- Copy: `app/public/logo.png`, `app/public/bg1.jpg`

**Interfaces:**
- Consumes: the API shapes from Tasks 5 and 6.
- Produces: `app.js` reading a global `window.RESOURCE` set by each page, and a `RESOURCES` map holding one entry per resource. Task 9's `report.html` reuses `style.css` and the navbar markup, not `app.js`.

- [ ] **Step 1: Copy the design assets**

```bash
cd /Users/mkoellges/repos/gitlab/she-ag/tools/kind/customer
mkdir -p app/public
cp website/html/logo.png website/html/bg1.jpg app/public/
cp website/html/style.css app/public/style.css
```

- [ ] **Step 2: Extend the stylesheet**

The existing file centres one block of text over a full-screen background, which suits a splash page and not a table. Append to `app/public/style.css`, keeping everything already there so the navbar and buttons stay identical:

```css
/* --- Added for the data app. The original rules above are untouched, so the
   navbar, the red buttons and the background keep the look of the old site. --- */

/* The splash layout centres its content absolutely. Pages with tables need to
   scroll instead, so they use .page rather than .center. */
.page {
  padding: 110px 40px 60px;
  font-family: 'Roboto', sans-serif;
  color: #f2f2f2;
  min-height: 100vh;
  background: rgba(0, 0, 0, 0.55);
}
.page h1 { font-size: 32px; margin-bottom: 6px; }
.page .meta { font-size: 14px; color: #cfcfcf; margin-bottom: 24px; }
.page .meta .stage { color: #ff4d4d; font-weight: 700; }
.page .meta .node { color: #ffe066; font-weight: 700; }

table.grid { border-collapse: collapse; width: 100%; margin-bottom: 28px; }
table.grid th, table.grid td {
  padding: 8px 10px;
  border-bottom: 1px solid rgba(255, 255, 255, 0.15);
  text-align: left;
  font-size: 15px;
}
table.grid th { color: #ffb3b3; text-transform: uppercase; font-size: 12px; letter-spacing: .5px; }
table.grid tr:hover td { background: rgba(255, 255, 255, 0.06); }
table.grid td.num, table.grid th.num { text-align: right; font-variant-numeric: tabular-nums; }

form.edit { display: grid; grid-template-columns: repeat(4, minmax(140px, 1fr)); gap: 12px 16px; }
form.edit label { display: flex; flex-direction: column; font-size: 13px; color: #cfcfcf; }
form.edit input, form.edit select {
  margin-top: 4px; padding: 7px 9px; font-size: 15px;
  border: 1px solid #555; border-radius: 3px;
  background: rgba(0, 0, 0, 0.5); color: #fff;
}
form.edit .actions { grid-column: 1 / -1; display: flex; gap: 12px; margin-top: 6px; }

button.act {
  height: 40px; padding: 0 22px; font-size: 15px; font-weight: 600;
  color: #ffb3b3; background: red; border: 1px solid #cc0000;
  border-radius: 20px; cursor: pointer; transition: .4s;
}
button.act:hover { background: #cc0000; }
button.act.ghost { background: transparent; color: #ffb3b3; }
button.act.ghost:hover { background: rgba(255, 0, 0, 0.25); }
button.row-act {
  background: none; border: none; color: #ff8080;
  cursor: pointer; font-size: 14px; text-decoration: underline;
}

.notice { padding: 10px 14px; border-radius: 3px; margin-bottom: 18px; font-size: 15px; }
.notice.error { background: rgba(180, 0, 0, 0.75); color: #fff; }
.notice.ok { background: rgba(0, 110, 40, 0.75); color: #fff; }
.notice[hidden] { display: none; }
```

- [ ] **Step 3: Write the shared frontend logic**

Create `app/public/app.js`:

```js
// One table and one form, driven by a description of the resource. The three
// maintenance pages differ only in which entry of RESOURCES they select, so
// this logic exists once instead of three times.

const RESOURCES = {
  personal: {
    title: 'Mitarbeiter',
    endpoint: '/api/personal',
    id: 'pers_id',
    columns: [
      { key: 'pers_id', label: 'ID', num: true },
      { key: 'name', label: 'Name' },
      { key: 'vorname', label: 'Vorname' },
      { key: 'strasse', label: 'Straße' },
      { key: 'plz', label: 'PLZ' },
      { key: 'ort', label: 'Ort' },
      { key: 'job', label: 'Position' },
      { key: 'abteilung', label: 'Abteilung' },
      { key: 'gehalt_eur_monat', label: 'Monat €', num: true, money: true },
      { key: 'monate', label: 'Monate', num: true },
      { key: 'gehalt_eur_jahr', label: 'Jahr €', num: true, money: true },
    ],
    fields: [
      { key: 'name', label: 'Name' },
      { key: 'vorname', label: 'Vorname' },
      { key: 'strasse', label: 'Straße' },
      { key: 'plz', label: 'PLZ' },
      { key: 'ort', label: 'Ort' },
      { key: 'job_id', label: 'Position', options: { from: '/api/job', value: 'job_id', text: 'bezeichnung' } },
      { key: 'abteilung_id', label: 'Abteilung', options: { from: '/api/abteilung', value: 'abt_id', text: 'bezeichnung' } },
      { key: 'gehalt_eur_monat', label: 'Gehalt € / Monat', type: 'number', step: '0.01' },
      { key: 'monate', label: 'Monate (12-14)', type: 'number', min: '12', max: '14' },
    ],
  },
  job: {
    title: 'Positionen',
    endpoint: '/api/job',
    id: 'job_id',
    columns: [
      { key: 'job_id', label: 'ID', num: true },
      { key: 'bezeichnung', label: 'Bezeichnung' },
      { key: 'ebene', label: 'Ebene', num: true },
      { key: 'min_eur_monat', label: 'Band von €', num: true, money: true },
      { key: 'max_eur_monat', label: 'Band bis €', num: true, money: true },
      { key: 'mitarbeiter', label: 'Mitarbeiter', num: true },
    ],
    fields: [
      { key: 'bezeichnung', label: 'Bezeichnung' },
      { key: 'ebene', label: 'Ebene (1-4)', type: 'number', min: '1', max: '4' },
      { key: 'min_eur_monat', label: 'Band von € / Monat', type: 'number', step: '0.01' },
      { key: 'max_eur_monat', label: 'Band bis € / Monat', type: 'number', step: '0.01' },
    ],
  },
  abteilung: {
    title: 'Abteilungen',
    endpoint: '/api/abteilung',
    id: 'abt_id',
    columns: [
      { key: 'abt_id', label: 'ID', num: true },
      { key: 'bezeichnung', label: 'Bezeichnung' },
      { key: 'standort', label: 'Standort' },
      { key: 'mitarbeiter', label: 'Mitarbeiter', num: true },
    ],
    fields: [
      { key: 'bezeichnung', label: 'Bezeichnung' },
      { key: 'standort', label: 'Standort' },
    ],
  },
};

const euro = new Intl.NumberFormat('de-DE', {
  minimumFractionDigits: 2, maximumFractionDigits: 2,
});

const res = RESOURCES[window.RESOURCE];
let editingId = null;

function show(kind, text) {
  const box = document.querySelector('#notice');
  box.className = `notice ${kind}`;
  box.textContent = text;
  box.hidden = false;
  if (kind === 'ok') setTimeout(() => { box.hidden = true; }, 2500);
}

// Every fetch goes through here so an error message from the API is shown
// instead of vanishing into the console.
async function call(url, options) {
  const r = await fetch(url, options);
  if (r.status === 204) return null;
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(body.error ?? `Fehler ${r.status}`);
  return body;
}

async function renderMeta() {
  const m = await call('/api/meta');
  document.querySelector('#meta').innerHTML =
    `Stage <span class="stage">${m.stage}</span> · Node <span class="node">${m.hostname}</span>`;
}

function cell(row, col) {
  const v = row[col.key];
  if (v === null || v === undefined) return '';
  return col.money ? euro.format(v) : String(v);
}

async function renderTable() {
  const rows = await call(res.endpoint);
  const head = res.columns.map((c) => `<th class="${c.num ? 'num' : ''}">${c.label}</th>`).join('');
  const body = rows.map((row) => `
    <tr>
      ${res.columns.map((c) => `<td class="${c.num ? 'num' : ''}">${cell(row, c)}</td>`).join('')}
      <td><button class="row-act" data-edit="${row[res.id]}">ändern</button></td>
      <td><button class="row-act" data-del="${row[res.id]}">löschen</button></td>
    </tr>`).join('');
  document.querySelector('#grid').innerHTML =
    `<thead><tr>${head}<th></th><th></th></tr></thead><tbody>${body}</tbody>`;
  window.__rows = rows;
}

async function renderForm() {
  const parts = [];
  for (const f of res.fields) {
    if (f.options) {
      const opts = await call(f.options.from);
      const list = opts.map((o) =>
        `<option value="${o[f.options.value]}">${o[f.options.text]}</option>`).join('');
      parts.push(`<label>${f.label}<select name="${f.key}">${list}</select></label>`);
    } else {
      const attrs = [
        `name="${f.key}"`,
        `type="${f.type ?? 'text'}"`,
        f.step ? `step="${f.step}"` : '',
        f.min ? `min="${f.min}"` : '',
        f.max ? `max="${f.max}"` : '',
      ].filter(Boolean).join(' ');
      parts.push(`<label>${f.label}<input ${attrs} required></label>`);
    }
  }
  parts.push(`<div class="actions">
    <button class="act" type="submit">Speichern</button>
    <button class="act ghost" type="button" id="reset">Neu</button>
  </div>`);
  document.querySelector('#form').innerHTML = parts.join('');
}

function fillForm(row) {
  for (const f of res.fields) {
    const el = document.querySelector(`[name="${f.key}"]`);
    if (el) el.value = row[f.key] ?? '';
  }
}

function clearForm() {
  editingId = null;
  document.querySelector('#form').reset();
  document.querySelector('#mode').textContent = 'Neuer Eintrag';
}

async function boot() {
  await renderMeta();
  await renderForm();
  await renderTable();

  document.querySelector('#form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const body = {};
    for (const f of res.fields) {
      const raw = document.querySelector(`[name="${f.key}"]`).value;
      body[f.key] = f.type === 'number' || f.key.endsWith('_id') ? Number(raw) : raw;
    }
    try {
      await call(editingId === null ? res.endpoint : `${res.endpoint}/${editingId}`, {
        method: editingId === null ? 'POST' : 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      show('ok', editingId === null ? 'Angelegt.' : 'Gespeichert.');
      clearForm();
      await renderTable();
    } catch (err) {
      show('error', err.message);
    }
  });

  document.querySelector('#reset').addEventListener('click', clearForm);

  document.querySelector('#grid').addEventListener('click', async (e) => {
    const editId = e.target.dataset.edit;
    const delId = e.target.dataset.del;
    if (editId) {
      editingId = editId;
      fillForm(window.__rows.find((r) => String(r[res.id]) === editId));
      document.querySelector('#mode').textContent = `Eintrag ${editId} ändern`;
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
    if (delId) {
      try {
        await call(`${res.endpoint}/${delId}`, { method: 'DELETE' });
        show('ok', 'Gelöscht.');
        await renderTable();
      } catch (err) {
        show('error', err.message);
      }
    }
  });
}

document.querySelector('#title').textContent = res.title;
boot().catch((err) => show('error', err.message));
```

The delete path is where the error mapping from Task 4 pays off. Deleting Entwicklung shows
"Abteilung Entwicklung hat noch 12 Mitarbeiter." in the red notice, not a blank failure.

- [ ] **Step 4: Write the three pages**

Create `app/public/index.html`:

```html
<!DOCTYPE html>
<html lang="de">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Mitarbeiter · example-app</title>
  <link rel="stylesheet" href="style.css">
</head>
<body>
  <div class="wrapper">
    <nav class="navbar">
      <img class="logo" src="logo.png" alt="">
      <ul>
        <li><a class="active" href="index.html">Mitarbeiter</a></li>
        <li><a href="jobs.html">Positionen</a></li>
        <li><a href="abteilungen.html">Abteilungen</a></li>
        <li><a href="report.html">Auswertung</a></li>
      </ul>
    </nav>
    <div class="page">
      <h1 id="title"></h1>
      <div class="meta" id="meta"></div>
      <div class="notice" id="notice" hidden></div>
      <h2 id="mode">Neuer Eintrag</h2>
      <form class="edit" id="form"></form>
      <table class="grid" id="grid"></table>
    </div>
  </div>
  <script>window.RESOURCE = 'personal';</script>
  <script src="app.js"></script>
</body>
</html>
```

Create `app/public/jobs.html` as the same document with three changes: the `<title>` reads
`Positionen · example-app`, the `active` class moves to the `jobs.html` link, and the script line
reads `window.RESOURCE = 'job';`.

Create `app/public/abteilungen.html` the same way: title `Abteilungen · example-app`, `active` on
the `abteilungen.html` link, and `window.RESOURCE = 'abteilung';`.

- [ ] **Step 5: Look at all three pages in a browser**

The API tests cover the server. These pages need eyes, no automated check replaces that.

```bash
cd /Users/mkoellges/repos/gitlab/she-ag/tools/kind/customer/app
set -a; source test/db.sh; set +a
export STAGE=LOCAL PORT=8080
db_up
node server.js &
sleep 1
open http://127.0.0.1:8080/index.html
```

Walk through this list:

- The navbar, the background and the red buttons look like the old site.
- Stage shows `LOCAL` and the node line shows your machine name.
- The staff table shows 30 rows with position, department and both salary figures, thousands separated.
- Change a person: click "ändern", the form fills, save, the table updates.
- Create a person: "Neu", fill everything, save, they appear with id 31.
- Set months to 18 and save: the red notice says a value is out of range, and the table is unchanged.
- Delete the person you created.
- On Abteilungen, delete Entwicklung: the red notice names 12 Mitarbeiter.
- On Positionen, the bands and the head counts 1, 3, 6, 20 are shown.

Then stop the server with `kill %1` and run `db_down`.

- [ ] **Step 6: Commit**

```bash
git add app/public/
git commit -m "feat(app): add maintenance pages for staff, positions and departments"
```

---

### Task 9: Report page with charts

**Files:**
- Create: `app/public/charts.js`, `app/public/report.html`
- Modify: `app/public/style.css`

**Interfaces:**
- Consumes: `/api/stats?by=gesamt|abteilung|position` from Task 7, exactly the field names listed there.
- Produces: `charts.js` exporting nothing; it runs on load and fills `#kpis`, `#chart-abteilung` and `#chart-position`.

- [ ] **Step 1: Read the dataviz skill before writing any chart code**

Invoke the `dataviz` skill and follow it. It carries the colour formula, the accessibility rules
and the mark specifications this page has to follow. The design here is dark with red accents,
which is exactly the case where a naive palette turns unreadable.

Do not write the SVG first and adjust the colours afterwards.

- [ ] **Step 2: Write the chart code**

Create `app/public/charts.js`, following the palette and axis rules from the skill. The structure:

```js
// Hand written SVG. No chart library: there is no build step, nothing can be
// fetched from a CDN inside the cluster, and this keeps the image small.

const euro0 = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 0 });

async function get(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url} antwortete ${r.status}`);
  return r.json();
}

function svg(w, h, inner) {
  return `<svg viewBox="0 0 ${w} ${h}" role="img" width="100%" height="${h}">${inner}</svg>`;
}

// Horizontal bars. Labels sit outside the plot so long department names stay
// readable, and the value is written at the end of each bar so the chart can
// be read without counting gridlines.
function barChart(rows, { valueKey, labelKey = 'label', fmt = euro0.format }) {
  const padL = 150, padR = 90, padT = 10, rowH = 34;
  const w = 900, h = padT * 2 + rows.length * rowH;
  const plotW = w - padL - padR;
  const max = Math.max(...rows.map((r) => r[valueKey]), 1);
  const parts = rows.map((r, i) => {
    const y = padT + i * rowH;
    const bw = (r[valueKey] / max) * plotW;
    return `
      <text x="${padL - 12}" y="${y + 21}" text-anchor="end" class="c-label">${r[labelKey]}</text>
      <rect x="${padL}" y="${y + 7}" width="${bw}" height="20" rx="2" class="c-bar"/>
      <text x="${padL + bw + 8}" y="${y + 21}" class="c-value">${fmt(r[valueKey])}</text>`;
  }).join('');
  return svg(w, h, `<line x1="${padL}" y1="${padT}" x2="${padL}" y2="${h - padT}" class="c-axis"/>${parts}`);
}

// Average pay drawn against the band from the job table, so you can see where
// in their band people actually sit. The bracket is the band, the dot is the
// average, and the axis is shared across positions so they are comparable.
function bandChart(rows) {
  const padL = 150, padR = 90, padT = 20, rowH = 44;
  const w = 900, h = padT * 2 + rows.length * rowH;
  const plotW = w - padL - padR;
  const lo = Math.min(...rows.map((r) => Math.min(r.min_band, r.min_monat)));
  const hi = Math.max(...rows.map((r) => Math.max(r.max_band, r.max_monat)));
  const x = (v) => padL + ((v - lo) / (hi - lo || 1)) * plotW;
  const parts = rows.map((r, i) => {
    const y = padT + i * rowH + 16;
    const avgMonat = r.mittel_jahr / 12;
    const warn = r.ausserhalb_band > 0
      ? `<text x="${w - padR + 8}" y="${y + 4}" class="c-warn">${r.ausserhalb_band} außerhalb</text>`
      : '';
    return `
      <text x="${padL - 12}" y="${y + 4}" text-anchor="end" class="c-label">${r.label}</text>
      <line x1="${x(r.min_band)}" y1="${y}" x2="${x(r.max_band)}" y2="${y}" class="c-band"/>
      <line x1="${x(r.min_band)}" y1="${y - 7}" x2="${x(r.min_band)}" y2="${y + 7}" class="c-tick"/>
      <line x1="${x(r.max_band)}" y1="${y - 7}" x2="${x(r.max_band)}" y2="${y + 7}" class="c-tick"/>
      <circle cx="${x(avgMonat)}" cy="${y}" r="5" class="c-dot"/>
      ${warn}`;
  }).join('');
  return svg(w, h, parts);
}

async function boot() {
  const m = await get('/api/meta');
  document.querySelector('#meta').innerHTML =
    `Stage <span class="stage">${m.stage}</span> · Node <span class="node">${m.hostname}</span>`;

  const gesamt = await get('/api/stats?by=gesamt');
  document.querySelector('#kpis').innerHTML = [
    ['Mitarbeiter', String(gesamt.anzahl)],
    ['Personalkosten pro Jahr', `${euro0.format(gesamt.summe_jahr)} €`],
    ['Durchschnitt pro Jahr', `${euro0.format(gesamt.mittel_jahr)} €`],
    ['Außerhalb Gehaltsband', String(gesamt.ausserhalb_band)],
  ].map(([k, v]) => `<div class="kpi"><div class="kpi-v">${v}</div><div class="kpi-k">${k}</div></div>`).join('');

  const byAbt = await get('/api/stats?by=abteilung');
  document.querySelector('#chart-abteilung').innerHTML =
    barChart(byAbt, { valueKey: 'summe_jahr', fmt: (v) => `${euro0.format(v)} €` });

  const byPos = await get('/api/stats?by=position');
  document.querySelector('#chart-position').innerHTML = bandChart(byPos);
}

boot().catch((err) => {
  document.querySelector('#notice').textContent = err.message;
  document.querySelector('#notice').className = 'notice error';
  document.querySelector('#notice').hidden = false;
});
```

Add the chart and KPI styling to `app/public/style.css`, with the colours the skill prescribes:

```css
/* --- Report --- */
.kpis { display: flex; gap: 18px; flex-wrap: wrap; margin-bottom: 34px; }
.kpi { background: rgba(0,0,0,0.45); border: 1px solid rgba(255,255,255,0.12);
       border-radius: 4px; padding: 16px 20px; min-width: 190px; }
.kpi-v { font-size: 26px; font-weight: 700; font-variant-numeric: tabular-nums; }
.kpi-k { font-size: 12px; text-transform: uppercase; letter-spacing: .5px; color: #cfcfcf; margin-top: 4px; }

.chart { background: rgba(0,0,0,0.45); border: 1px solid rgba(255,255,255,0.12);
         border-radius: 4px; padding: 18px; margin-bottom: 30px; overflow-x: auto; }
.chart h2 { font-size: 19px; margin-bottom: 4px; }
.chart p.hint { font-size: 13px; color: #cfcfcf; margin-bottom: 14px; }

.c-label { fill: #f2f2f2; font: 14px 'Roboto', sans-serif; }
.c-value { fill: #cfcfcf; font: 13px 'Roboto', sans-serif; font-variant-numeric: tabular-nums; }
.c-axis  { stroke: rgba(255,255,255,0.35); stroke-width: 1; }
.c-bar   { fill: #e03131; }
.c-band  { stroke: rgba(255,255,255,0.4); stroke-width: 3; stroke-linecap: round; }
.c-tick  { stroke: rgba(255,255,255,0.55); stroke-width: 2; }
.c-dot   { fill: #ffd43b; stroke: #1a1a1a; stroke-width: 1.5; }
.c-warn  { fill: #ff8787; font: 12px 'Roboto', sans-serif; }
```

- [ ] **Step 3: Write report.html**

Create `app/public/report.html`:

```html
<!DOCTYPE html>
<html lang="de">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Auswertung · example-app</title>
  <link rel="stylesheet" href="style.css">
</head>
<body>
  <div class="wrapper">
    <nav class="navbar">
      <img class="logo" src="logo.png" alt="">
      <ul>
        <li><a href="index.html">Mitarbeiter</a></li>
        <li><a href="jobs.html">Positionen</a></li>
        <li><a href="abteilungen.html">Abteilungen</a></li>
        <li><a class="active" href="report.html">Auswertung</a></li>
      </ul>
    </nav>
    <div class="page">
      <h1>Auswertung</h1>
      <div class="meta" id="meta"></div>
      <div class="notice" id="notice" hidden></div>

      <div class="kpis" id="kpis"></div>

      <div class="chart">
        <h2>Personalkosten pro Jahr nach Abteilung</h2>
        <p class="hint">Summe aus Monatsgehalt mal Anzahl Auszahlungsmonate.</p>
        <div id="chart-abteilung"></div>
      </div>

      <div class="chart">
        <h2>Gehalt im Verhältnis zum Band, nach Position</h2>
        <p class="hint">Die Klammer ist das Gehaltsband der Position, der Punkt das
           durchschnittliche Monatsgehalt. Beides in Euro pro Monat.</p>
        <div id="chart-position"></div>
      </div>
    </div>
  </div>
  <script src="charts.js"></script>
</body>
</html>
```

- [ ] **Step 4: Check the report in a browser**

```bash
cd /Users/mkoellges/repos/gitlab/she-ag/tools/kind/customer/app
set -a; source test/db.sh; set +a
export STAGE=LOCAL PORT=8080
db_up
node server.js &
sleep 1
open http://127.0.0.1:8080/report.html
```

Check:

- Four figures at the top. Head count 30, and the yearly payroll matches the number computed by
  hand in Task 7 Step 1.
- Five bars for the departments, longest for Entwicklung, each labelled with its value.
- Four rows for the positions, each with a band bracket and a dot, dot inside the bracket, and no
  "außerhalb" marker while nobody is outside.
- Narrow the Engineer band on the Positionen page, come back, and the "außerhalb" marker appears
  with a count.
- Both charts are legible: text against the dark background, bar colour distinguishable from the
  background, and nothing clipped at the right edge.

Then `kill %1` and `db_down`.

- [ ] **Step 5: Commit**

```bash
git add app/public/charts.js app/public/report.html app/public/style.css
git commit -m "feat(app): add salary report with SVG charts"
```

---

### Task 10: Container image

**Files:**
- Create: `app/Dockerfile`, `app/.dockerignore`
- Create: `app/test/container.sh`

**Interfaces:**
- Consumes: everything from Tasks 3 to 9, plus `db_up`/`db_down` and the network name `example-app-net` from Task 1.
- Produces: a local image tagged `example-app:dev`. Naming and pushing it is the user's job.

- [ ] **Step 1: Write the Dockerfile**

Create `app/Dockerfile`. Note what is *not* in it: no `STAGE`, no database host, no credential.
The same image runs in staging and in production, and the two differ only by the tag they pin and
by the environment the overlay injects. Baking a stage in here would force two builds of the same
code.

```dockerfile
# Node 26 to match the machine the tests run on. Testing on one major and
# shipping another invites bugs that only appear in the container.
#
# Nothing environment specific belongs in this image. STAGE, the PG* settings
# and PORT all arrive at runtime, so one build serves staging and production and
# the two are told apart by their image tag alone.
FROM node:26-alpine

WORKDIR /app

# Dependencies first, so a code change does not invalidate the npm layer.
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY . .

# The node user cannot bind port 80, which is why the app listens on 8080.
USER node
EXPOSE 8080
CMD ["node", "server.js"]
```

Create `app/.dockerignore`:

```text
node_modules
npm-debug.log
test
Dockerfile
.dockerignore
```

`test` is excluded so the image carries no test fixture and no schema copy.

- [ ] **Step 2: Write the container test**

Create `app/test/container.sh`:

```bash
#!/usr/bin/env bash
# Builds the image and runs it against the throwaway database, so the container
# is proven before anyone tags and pushes it.
set -euo pipefail

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$APP_DIR"
set -a; source test/db.sh; set +a

APP_CT="example-app-under-test"
IMAGE="example-app:dev"

fail() { echo "FAIL: $*" >&2; exit 1; }
cleanup() { docker rm -f "$APP_CT" >/dev/null 2>&1 || true; db_down; }
trap cleanup EXIT

echo "--- build ---"
docker build -t "$IMAGE" . >/dev/null || fail "docker build failed"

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
  -p 18080:8080 "$IMAGE" >/dev/null

for _ in $(seq 1 30); do
  curl -sf http://127.0.0.1:18080/healthz >/dev/null && break
  sleep 1
done

echo "--- healthz ---"
curl -sf http://127.0.0.1:18080/healthz | grep -q '"ok"' || fail "healthz did not answer ok"

echo "--- meta reports the stage from the environment ---"
curl -sf http://127.0.0.1:18080/api/meta | grep -q '"CONTAINER"' \
  || fail "meta did not report STAGE=CONTAINER"

echo "--- api returns the 30 people ---"
count=$(curl -sf http://127.0.0.1:18080/api/personal | grep -o '"pers_id"' | wc -l | tr -d ' ')
[ "$count" = "30" ] || fail "api/personal returned $count people, expected 30"

echo "--- the pages are served ---"
for page in index.html jobs.html abteilungen.html report.html style.css app.js charts.js; do
  curl -sf -o /dev/null "http://127.0.0.1:18080/$page" || fail "$page was not served"
done

echo "--- healthz turns 503 when the database goes away ---"
docker stop example-app-test-db >/dev/null
sleep 2
code=$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:18080/healthz)
[ "$code" = "503" ] || fail "healthz answered $code without a database, expected 503"

echo "PASS: image builds, runs as node, serves the app, and fails healthz without a database"
```

Make it executable and add a script entry. In `app/package.json`, extend `scripts`:

```json
  "scripts": {
    "start": "node server.js",
    "test": "bash test/run-tests.sh",
    "test:container": "bash test/container.sh"
  }
```

- [ ] **Step 3: Run the container test**

```bash
cd /Users/mkoellges/repos/gitlab/she-ag/tools/kind/customer/app
chmod +x test/container.sh
npm run test:container
```

Expected: the final `PASS` line. The 503 check at the end is the one that proves the probe is
worth wiring up: without it a pod with a dead database would still report itself healthy.

- [ ] **Step 4: Commit**

```bash
git add app/Dockerfile app/.dockerignore app/test/container.sh app/package.json
git commit -m "feat(app): add container image and container test"
```

- [ ] **Step 5: Hand the build and push to the user**

Naming and pushing is yours. The local image is `example-app:dev`:

```bash
cd /Users/mkoellges/repos/gitlab/she-ag/tools/kind/customer/app
docker build -t <deinname>/<image>:<tag> .
docker push <deinname>/<image>:<tag>
```

One build covers both environments. There is no separate production image: staging and production
pin different tags of the same repository, staging gets a new tag first and production follows once
staging has proven it.

Do not run these. Do not edit anything under `k8s/`; wiring the image in is a separate step, and
it also has to move `containerPort`, both probes and the service from 80 to 8080.

---

### Task 11: README and the deployment notes

**Files:**
- Modify: `README.md`

**Interfaces:**
- Consumes: nothing. This is the last task and only writes prose.

- [ ] **Step 1: Rewrite the README**

Replace `README.md` with this. Keep it in simple English and run the `humanizer` skill over it
before finishing, which is this project's rule for documentation.

```markdown
# Example App

A small web application for the kind dev cluster. It edits the test data in the
`example-app-test` database and shows salary figures as charts.

It replaces the earlier static nginx page. The stage and the pod name are still
shown on every page, so you can still see which environment and which pod
answered you.

## Pages

- `index.html` staff, master data and pay in one form
- `jobs.html` positions with their salary band
- `abteilungen.html` departments
- `report.html` charts by department and by position, plus totals

## No login

The app has no authentication, on purpose. It sits in a dev cluster behind the
gateway and holds invented data. It is not fit to be exposed anywhere real.

## Configuration

| Variable | Meaning |
| --- | --- |
| `PGHOST`, `PGPORT`, `PGDATABASE` | database to talk to |
| `PGUSER`, `PGPASSWORD` | the `example_app` role and its password |
| `PGSSLMODE` | `disable` locally, anything else means TLS without certificate check |
| `PORT` | listen port, default 8080 |
| `STAGE` | shown in the header |

The container runs as the `node` user and cannot bind port 80, so it listens on
8080.

## Running it locally

```bash
cd app
npm install
set -a; source test/db.sh; set +a   # throwaway database settings
export STAGE=LOCAL PORT=8080
db_up                                # starts postgres in Docker and seeds it
node server.js
# http://127.0.0.1:8080
db_down                              # when you are done
```

## Tests

```bash
cd app
npm test                             # API tests against a throwaway database
npm run test:container               # builds the image and tests the container

# include the check that the schema fixture still matches the gitops seed
GITOPS_REPO=../../gitops npm test
```

The tests never touch the kind cluster. They start their own PostgreSQL in
Docker.

`test/schema.sql` is a copy of the seed `init.sql` in the gitops repository. That
repository is the source of truth. Setting `GITOPS_REPO` makes the test compare
them and fail when they have drifted.

## Database

Four tables in `example-app-test`: `abteilung`, `job`, `personal`, `gehalt`.
They are owned by `manni`; the app connects as `example_app`, which holds only
`SELECT`, `INSERT`, `UPDATE` and `DELETE` on those four tables and no rights to
change the schema.

Schema and seed data live in the gitops repository under
`argocd/databases/cnpg/postgresql-01/`. The one time migration that added
`abteilung` to the already running database is
`docs/migrations/2026-08-13-add-abteilung.sql` there.

## Building the image

```bash
cd app
docker build -t <name>/<image>:<tag> .
docker push <name>/<image>:<tag>
```

The image holds no environment specific settings. `STAGE`, the `PG*` variables
and `PORT` all come from the environment at runtime, so one build serves both
staging and production. The two are told apart by the image tag their overlay
pins. A new tag goes to staging first; production follows once staging has
proven it.

## Still to do

Wiring the image into `k8s/`. That step has to change `containerPort` and both
probes in `k8s/base/pod.yaml` from 80 to 8080, add a matching `targetPort` to
`k8s/base/service.yaml`, and add the database environment variables from the
secret. The old `website/` folder can go once the new image runs.
```

- [ ] **Step 2: Run the humanizer over it**

Invoke the `humanizer` skill on `README.md` and apply what it finds. Then check by hand:

```bash
cd /Users/mkoellges/repos/gitlab/she-ag/tools/kind/customer
grep -n '[—–“”]' README.md || echo "keine Dashes oder typografischen Anfuehrungszeichen"
```

- [ ] **Step 3: Verify every command in the README actually works**

A README with a command that fails is worse than no README. Run the local block exactly as
written, from a clean shell:

```bash
cd /Users/mkoellges/repos/gitlab/she-ag/tools/kind/customer/app
npm install
set -a; source test/db.sh; set +a
export STAGE=LOCAL PORT=8080
db_up
node server.js &
sleep 1
curl -sf http://127.0.0.1:8080/api/meta && echo
kill %1
db_down
GITOPS_REPO=../../gitops npm test
```

Expected: the meta line shows `"stage":"LOCAL"`, and the last command reports
`schema fixture matches the gitops seed` followed by passing tests.

- [ ] **Step 4: Commit**

```bash
git add README.md
git commit -m "docs: rewrite README for the staff data app"
```

---

## Rollback

Nothing here changes what is deployed. The running pods keep using
`mkoellges/example:1.31` from `website/`, because `k8s/` is untouched.

To undo the app: delete `app/`, restore `README.md`, and drop the commits.

To undo the database part, in the gitops repo: revert the three manifests, and against the
running database drop what the migration added.

```bash
kubectl exec -n databases postgresql-01-1 -c postgres -- \
  psql -d example-app-test -c "
    REVOKE ALL ON abteilung, job, personal, gehalt FROM example_app;
    ALTER TABLE personal DROP COLUMN IF EXISTS abteilung_id;
    DROP TABLE IF EXISTS abteilung;"
```

Order matters: the column has to go before the table it points at.
