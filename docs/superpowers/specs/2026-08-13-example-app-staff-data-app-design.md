# example-app: staff data maintenance and salary report

Date: 2026-08-13
Status: approved, not yet built

## Goal

Replace the static nginx example-app with a small web application that can edit the test data
in the `example-app-test` database and show salary figures as charts, broken down by department,
by position, or in total.

The app keeps the look of the current site and keeps showing the stage and the pod hostname.
That display is the original point of the example-app and it must not get lost.

## Where this spec is the authority

This document covers the whole feature, including the database changes that live in the other
repository (`tools/kind/gitops`). The seed spec over there,
`docs/superpowers/specs/2026-08-13-example-app-test-seed-design.md`, describes three tables. A
pointer is added there so a reader knows a fourth table exists and is specified here. The
schema details are written down once, in this file.

## Starting point

- `website/` holds the source of the running image `mkoellges/example:1.31`: a
  `docker-entrypoint.sh` that writes `index.html` with `$STAGE` and `hostname`, plus
  `html/style.css`, `logo.png` and `bg1.jpg`. There is no Dockerfile in the repository, so the
  current image was built somewhere else.
- `k8s/base/pod.yaml` runs two replicas of that image on port 80 with probes on port 80.
- The database `example-app-test` in cluster `postgresql-01` holds `job`, `personal` and
  `gehalt` with 30 people, owned by the role `manni`.

A static nginx cannot write to PostgreSQL, so this is a change of architecture, not a rewrite
of some HTML.

## Part A: database changes

### New table `abteilung`

```sql
CREATE TABLE IF NOT EXISTS abteilung (
  abt_id      smallint    PRIMARY KEY,
  bezeichnung varchar(60) NOT NULL UNIQUE,
  standort    varchar(80) NOT NULL
);
```

`personal` gains a reference to it:

```sql
  abteilung_id smallint NOT NULL REFERENCES abteilung(abt_id)
```

No `ON DELETE CASCADE`, same reasoning as `job_id`: deleting a department that still has people
has to fail rather than delete employees.

### Departments and who sits where

| abt_id | bezeichnung | standort | people |
| --- | --- | --- | --- |
| 1 | Geschäftsführung | Berlin | 1 |
| 2 | Entwicklung | München | 12 |
| 3 | Vertrieb | Hamburg | 5 |
| 4 | Finanzen | Frankfurt am Main | 3 |
| 5 | IT-Betrieb | Köln | 9 |

Assignment by `pers_id`:

- 1 goes to Geschäftsführung.
- The three Bereichsleiter split up: 2 to Vertrieb, 3 to Entwicklung, 4 to IT-Betrieb.
  Finanzen has no Bereichsleiter, it is led by a Team-Leiter. That is deliberate, a small
  department without its own division head is realistic.
- Team-Leiter: 5 to Finanzen, 6, 7 and 10 to Entwicklung, 8 to Vertrieb, 9 to IT-Betrieb.
- Engineers: 11 to 18 to Entwicklung, 19 to 21 to Vertrieb, 22 and 23 to Finanzen, 24 to 30 to
  IT-Betrieb.

The counts add up to 30.

### The application role

A managed role in the CNPG cluster, not a superuser:

```yaml
- name: example_app
  login: true
  superuser: false
  passwordSecret:
    name: postgresql-01-example-app-password
```

The tables belong to `manni`, so the rights have to be granted:

```sql
GRANT SELECT, INSERT, UPDATE, DELETE
   ON abteilung, job, personal, gehalt
   TO example_app;
```

No DDL rights. The app changes rows, never tables. If the app ever needs a schema change, that
goes through git and the seed job, not through the app.

### The one time migration

The database is already running, and `CREATE TABLE IF NOT EXISTS` never touches an existing
table. So the new column and the assignments cannot arrive through a sync. They need one manual
step against the running database, run by hand:

```sql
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

ALTER TABLE personal
  ADD COLUMN IF NOT EXISTS abteilung_id smallint REFERENCES abteilung(abt_id);

UPDATE personal p SET abteilung_id = m.abt_id
  FROM (VALUES
    ( 1,1),( 2,3),( 3,2),( 4,5),( 5,4),( 6,2),( 7,2),( 8,3),( 9,5),(10,2),
    (11,2),(12,2),(13,2),(14,2),(15,2),(16,2),(17,2),(18,2),(19,3),(20,3),
    (21,3),(22,4),(23,4),(24,5),(25,5),(26,5),(27,5),(28,5),(29,5),(30,5)
  ) AS m (pers_id, abt_id)
 WHERE p.pers_id = m.pers_id;

ALTER TABLE personal ALTER COLUMN abteilung_id SET NOT NULL;

GRANT SELECT, INSERT, UPDATE, DELETE
   ON abteilung, job, personal, gehalt
   TO example_app;

COMMIT;
```

The column is added nullable, filled, and only then set to `NOT NULL`. Adding it as `NOT NULL`
straight away would fail on the 30 existing rows. The whole thing runs in one transaction, so a
mistake in the middle leaves nothing half migrated.

The `SET NOT NULL` step is the check on the mapping: if any row were left without a department,
it fails and rolls back the whole migration.

The seed `init.sql` in git carries the finished schema, so a cluster built from scratch gets it
right without any migration statement left behind.

## Part B: the application

### Layout

```text
app/
  package.json
  server.js            Express app and startup
  db.js                pg Pool and a query helper
  routes/
    personal.js        CRUD over personal and gehalt together
    job.js             CRUD
    abteilung.js       CRUD
    stats.js           aggregates for the charts
  errors.js            maps PostgreSQL error codes to HTTP status
  public/
    index.html         staff, master data and pay in one form
    jobs.html          positions with salary band
    abteilungen.html   departments
    report.html        charts
    style.css          taken from website/html and extended
    app.js             shared table and form logic
    charts.js          hand written SVG charts
    logo.png bg1.jpg   taken from website/html
  test/
    schema.sql         test fixture, mirrors the seed init.sql
    api.test.js        node:test against a throwaway database
    run-tests.sh       starts the container, runs the tests, cleans up
  Dockerfile
  .dockerignore
```

`website/` is left alone for now. It is the source of the image that currently runs, and it
stays until the new image is proven. Removing it belongs to the deployment step.

### API

| Method and path | Behaviour |
| --- | --- |
| `GET /api/personal` | All people, joined with `job`, `abteilung` and `gehalt`. Yearly pay computed as `gehalt_eur_monat * monate`. |
| `POST /api/personal` | Creates the person and the pay row in one transaction. |
| `PUT /api/personal/:id` | Updates both tables in one transaction. |
| `DELETE /api/personal/:id` | Deletes the person, the pay row follows through the cascade. |
| `GET /api/job` | All positions plus a count of people holding them. |
| `POST`, `PUT`, `DELETE /api/job[/:id]` | CRUD. |
| `GET /api/abteilung` | All departments plus a count of people in them. |
| `POST`, `PUT`, `DELETE /api/abteilung[/:id]` | CRUD. |
| `GET /api/stats?by=abteilung\|position\|gesamt` | Aggregates, see below. |
| `GET /api/meta` | Stage and hostname, for the header. |
| `GET /healthz` | `200` with `{"status":"ok"}` when a `select 1` succeeds, `503` otherwise. |

### Assigning primary keys

`pers_id`, `job_id` and `abt_id` are plain integers with no sequence behind them, because the
seed writes fixed values. So the API assigns the next key itself, inside the same transaction as
the insert:

```sql
SELECT coalesce(max(pers_id), 0) + 1 FROM personal;
```

Doing it inside the transaction keeps two parallel inserts from picking the same number. This is
a test database with one user, so the simple approach is enough and a sequence would only have
to be kept in step with the seeded values.

### Aggregates

`by=abteilung` and `by=position` return one row per group:

- `label`, `anzahl`
- `summe_jahr`, `mittel_jahr`
- `min_monat`, `max_monat`

`by=position` adds `ausserhalb_band`: how many people in that position are paid outside the
band stored on the job. Changing a band is allowed, so this number can be greater than zero and
the report has to show it rather than hide it.

`by=gesamt` returns a single object with `anzahl`, `summe_jahr`, `mittel_jahr` and
`ausserhalb_band` over everybody.

### Errors

Without mapping, a rejected delete surfaces as a 500 with PostgreSQL internals in it. The app
translates:

| PostgreSQL code | HTTP | Message |
| --- | --- | --- |
| `23503` foreign key violation | 409 | Names the blocker and the count, for example "Abteilung Entwicklung hat noch 12 Mitarbeiter" |
| `23505` unique violation | 409 | Names the duplicate field, for example a department name used twice |
| `23514` check violation | 400 | Names the rule, for example months outside 12 to 14 |
| `23502` not null violation | 400 | Names the missing field |
| anything else | 500 | Generic text to the client, full error to the log |

### Frontend

Three maintenance pages plus the report, joined by the navbar from the existing design. So four
navbar entries: Mitarbeiter, Positionen, Abteilungen, Auswertung.

Pay is edited inside the staff form, not on a page of its own. `gehalt` stands one to one with
`personal`, so a separate page would let you edit the same row from two places and would need
its own person picker to say which row it means. One form for the person and their pay is both
less code and less confusing.

The three maintenance pages share one table and form implementation in `app.js`, parameterised
by which resource they edit, so the logic is written once rather than three times.

Every page keeps the header showing stage and hostname, fetched from `/api/meta`.

### Charts

Hand written inline SVG, no chart library. There is no build step, no CDN reachable from inside
the cluster, and hand written SVG keeps the image small and the colours under control.

The report page shows:

- A row of figures for the whole company: headcount, yearly payroll, average yearly pay.
- Bars of yearly payroll per department.
- Per position, average monthly pay drawn against the band from `job`, so you can see at a
  glance whether people sit low or high in their band, plus the `ausserhalb_band` count.

Before any chart code is written, read the `dataviz` skill. It covers axis, colour and contrast
rules for light and dark, which this dark red design needs to get right.

## Part C: the container

```dockerfile
FROM node:26-alpine
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY . .
USER node
EXPOSE 8080
CMD ["node", "server.js"]
```

The image is pinned to Node 26 because the development machine runs Node 26. Testing on one
major and shipping another invites the class of bug that only shows up in the container.
`node:26-alpine` was checked and gives v26.7.0.

`npm ci` needs `package-lock.json`, so that file is generated during implementation and
committed.

Configuration comes from the environment: `PGHOST`, `PGPORT`, `PGDATABASE`, `PGUSER`,
`PGPASSWORD`, `PGSSLMODE`, `PORT` (default 8080) and `STAGE`.

Nothing environment specific goes into the image. One build serves staging and production, and the
two are told apart by the image tag their overlay pins, with a new tag reaching staging first and
production only once staging has proven it. That is why `STAGE` stays an environment variable: the
overlays already inject it through `configMapGenerator`, and baking it in would force two builds of
identical code.

The container runs as the `node` user, which cannot bind port 80. The app listens on 8080.

The image is built for `linux/amd64` and `linux/arm64` and pushed as one tag, so the same tag runs
on Intel, AMD and ARM nodes and on an Apple Silicon machine. The dependencies are pure JavaScript
with no native modules, so the two builds cannot drift apart. `app/build-image.sh` wraps the
`docker buildx` call, because a multi-platform build has to be pushed straight to a registry: it
cannot be loaded into the local image store, and it needs a builder with the docker-container
driver. The container test still builds for the local architecture only, since a manifest list
cannot be run.

## Part D, out of scope here

Named so nobody trips over it later:

- Naming, building and pushing the image to Docker Hub. That is yours.
- Wiring the image into `k8s/base/pod.yaml`. That step also has to change `containerPort` and
  both probes from 80 to 8080, and the service with it.
- Removing `website/` and the old entrypoint.
- Any authentication. The app has none, on purpose: it sits in a kind dev cluster behind your
  gateway and holds invented data. It is not fit to be exposed anywhere real.

## Tests

The same shape that already worked twice in the gitops repo: a throwaway PostgreSQL in Docker,
never the kind cluster.

`run-tests.sh` starts `postgres:16.3`, creates `manni`, creates the database, applies
`test/schema.sql` as `manni`, then creates `example_app` with exactly the grants from Part A. The
app under test connects as `example_app`. That way the tests prove the app works with the narrow
rights it will really have, instead of quietly relying on superuser.

`api.test.js` uses `node:test` and covers:

- Reading people returns 30 rows with department, position and computed yearly pay.
- Creating a person writes both tables and assigns the next free `pers_id`.
- Updating changes both tables.
- Deleting a person removes the pay row too.
- Deleting a department that still has people gives 409, not 500, and the message carries the
  count.
- Deleting a position that still has people gives 409.
- A duplicate department name gives 409.
- Months outside 12 to 14 give 400.
- The aggregates match figures computed by hand: 30 people, the department counts 1, 12, 5, 3, 9,
  and a known total payroll.
- Narrowing a band raises `ausserhalb_band` above zero instead of failing.
- `/healthz` answers 200 while the database is up.

`test/schema.sql` is a fixture, not the source of truth. The seed ConfigMap in the gitops repo
is. They have to be kept in step by hand. `run-tests.sh` compares them automatically when the
environment variable `GITOPS_REPO` points at a checkout of that repository, and says out loud
that it skipped the comparison when it does not.

A build test rounds it off: build the image, run the container against the test database, and
check that `/healthz` and `/api/personal` answer.

## Checked assumptions

- `example-app-test` exists and holds `job`, `personal` and `gehalt` with 30 rows, seen in
  pgAdmin on 2026-08-13.
- The tables belong to `manni`, so grants for another role are needed.
- CNPG manages roles declaratively through `spec.managed.roles`, already used for `manni` and
  `customer`.
- `website/html/style.css` and the two images exist and can be reused.
- There is no Dockerfile in the repository yet.
