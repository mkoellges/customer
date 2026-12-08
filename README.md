# Example App

A small web application for the kind dev cluster. It edits the test data in the
`example-app-test` database and shows salary figures as charts.

It replaces the earlier static nginx page. The stage and the pod name are still
shown on every page, so you can still see which environment and which pod
answered you.

## Pages

- `index.html` the welcome page, photograph and title
- `urlaub-planung.html` the yearly entitlement and the periods booked against it
- `urlaub-uebersicht.html` the vacation timeline, by department and by person
- `urlaub-genehmigen.html` approving or refusing a submitted period
- `mitarbeiter.html` staff, master data and pay in one form
- `jobs.html` positions with their salary band
- `abteilungen.html` departments
- `organigramm.html` who sits in which department, grouped by level
- `report.html` charts by department and by position, plus totals

`login.html` is the tenth page. It sits outside the menu, because there is
nothing to navigate to before signing in.

The menu is a tree, not a flat list, and what it shows depends on who is looking:

- **Home** `index.html`
- **Urlaubsplanung**: Planung (`urlaub-planung.html`), Übersicht
  (`urlaub-uebersicht.html`), Genehmigen (`urlaub-genehmigen.html`, administrator
  only)
- **Stammdaten** (administrator only): Mitarbeiter (`mitarbeiter.html`),
  Positionen (`jobs.html`), Abteilungen (`abteilungen.html`)
- **Auswertung** (administrator only): Organigramm (`organigramm.html`),
  Personalkosten (`report.html`)

A group marked administrator-only hides every page under it from anyone else,
and a page not named in the tree is treated the same way even if somebody types
its address directly.

Pay is edited inside the staff form, not on a page of its own. There is exactly
one pay row per person, so a separate page would let you edit the same row from
two places.

Vacation is edited on its own pages, unlike pay. There is one pay row per
person, but the entitlement exists once per person and year and the periods any
number of times, so neither fits in the staff form. `urlaub-planung.html` holds
the entitlement above the periods, because setting an allowance and booking
against it is one task; `urlaub-uebersicht.html` and `urlaub-genehmigen.html`
are separate because reading the timeline and deciding on a request are not.

Nothing stores a day count or a remaining balance. Weekdays are counted from the
dates whenever they are asked for, Monday to Friday, with no holiday calendar. A
period lies inside one calendar year, so vacation over New Year is two entries.

Every page carries an About button at the right of the navigation. It opens a
window naming the author and the version, the commit and the build time, plus the
Node version, the stage and the pod. The commit and the build time are baked into
the image by `build-image.sh`; an image built without them says `unbekannt`.

Only the welcome page shows the photograph. The working pages use a flat
`#485868`, the tone covering most of that photograph, measured rather than
picked: the image was scaled down, converted to BMP and its pixels counted. The
photograph was in the way when reading tables and charts.

## Login

Every page needs one. `mkoellges` with `manager123` is the administrator and sees
everything. Every employee has an account made of the first letter of their first
name and their surname, with umlauts written out, and the password `user123`. So
Anna Becker is `abecker`, Sarah Krüger is `skrueger`. Those accounts reach their
own vacation planning and their own overview, and nothing else.

The passwords are scrypt hashes in the database, never plaintext, and the session
is a cookie signed with `SESSION_SECRET`, which the deployment reads from a
Secret. Both replicas need the same value or they reject each other's cookies.

This is demo-grade and deliberately so. There is no rate limiting, no lockout, no
password change, no second factor and no record of who logged in when. The
credentials are shared, fixed, and written down in the file you are reading. It
sits in a dev cluster behind the gateway and holds invented data. It is not fit
to be exposed anywhere real, and the login does not change that.

## Configuration

| Variable                         | Meaning                                                                                                                |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `PGHOST`, `PGPORT`, `PGDATABASE` | database to talk to                                                                                                    |
| `PGUSER`, `PGPASSWORD`           | the `example_app` role and its password                                                                                |
| `PGSSLMODE`                      | `disable` locally; anything else means TLS without certificate check                                                   |
| `PORT`                           | listen port, default 8080                                                                                              |
| `STAGE`                          | shown in the header                                                                                                    |
| `SESSION_SECRET`                 | signs the session cookie; the app refuses to start without it, and both replicas need the same value                   |
| `COOKIE_INSECURE`                | set for the local run and the container test, which serve plain HTTP; unset in the cluster, where the cookie needs TLS |
| `NODE_OPTIONS`, `OTEL_*`         | tracing, see [Tracing](#tracing); set in both overlays                                                                 |

The container runs as the `node` user and cannot bind port 80, so it listens on 8080.

Nothing environment specific is baked into the image. One build serves staging
and production, and the two are told apart by the image tag their overlay pins.
A new tag goes to staging first and to production once staging has proven it.

## Tracing

Staging and production send traces and metrics to the OpenTelemetry Collector
that the gitops repository runs in namespace `monitoring`. Traces go to Tempo,
metrics go to Prometheus.

`app/instrumentation.js` sets this up. Both overlays load it before `server.js`
with `NODE_OPTIONS=--import ./instrumentation.js`. The tests and a local run
don't set that variable, so they run without tracing.

Both environments report as service `example-app`. They are told apart by
`deployment.environment.name` (`staging` or `production`) and by the
namespace. In Prometheus the SDK metrics carry
`job="example-app-staging/example-app"` or
`job="example-app-production/example-app"`.

The SDK loads instrumentation for `http`, `express` and `pg` and nothing else.
A page request becomes one trace, with a span for each middleware and each SQL
query. The span keeps the query text with its `$1` placeholders, not the values.
`/healthz` gets no trace. The readiness probe calls it every 10 seconds, and
those traces would bury the real ones.

Where to look in Grafana:

- Explore with data source Tempo, service `example-app`
- Prometheus, `traces_spanmetrics_calls_total{service="example-app"}` for rate,
  errors and duration per route
- Prometheus, `{job="example-app-<stage>/example-app"}` for the SDK's own HTTP
  metrics

To see the spans locally, start the app with the console exporter:

```bash
OTEL_TRACES_EXPORTER=console OTEL_METRICS_EXPORTER=none OTEL_LOGS_EXPORTER=none \
OTEL_NODE_ENABLED_INSTRUMENTATIONS=http,express,pg \
NODE_OPTIONS="--import ./instrumentation.js" node server.js
```

## Running it locally

```bash
cd app
npm install
set -a; source test/db.sh; set +a   # throwaway database settings
export STAGE=LOCAL PORT=8080 SESSION_SECRET=local-secret-not-used-anywhere-real COOKIE_INSECURE=1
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
```

The tests never touch the kind cluster. They start their own PostgreSQL in
Docker, seed it from the very ConfigMap that gets deployed, and connect as
`example_app`, the same narrow role the app gets in the cluster, so nothing
passes on privileges the app will not have.

Two of them are worth knowing about. One rejects an update and then checks that
neither the master data nor the pay changed, which is what proves the two tables
are written in one transaction. The other stops the database while the container
runs: the app has to answer 503, stay alive, and recover on its own once the
database is back. It did not, the first time it was run.

There is no schema fixture any more. `test/db.sh` reads the SQL out of
`k8s/database/staging/schema-configmap.yaml`, the file that is deployed, so there
is one source and nothing to keep in step.

## Database

Seven tables in `example-app-test`: `abteilung`, `job`, `personal`, `gehalt`,
`urlaubsanspruch`, `urlaub`, `benutzer`. They are owned by `manni`. The app
connects as `example_app`, which holds only `SELECT`, `INSERT`, `UPDATE` and
`DELETE` on those seven tables and no rights to change the schema.

There is no stored yearly salary. It is always computed as
`gehalt_eur_monat * monate`. Beware of the shortcut: the average monthly salary
is its own average, not the yearly average divided by twelve. Those differ as
soon as people are paid over 13 or 14 months.

The CNPG cluster, its MinIO backup target, roles, credentials, schema and seed
data all live in this repository under `k8s/database`. The cluster resources are
deployed by `database-cluster`; staging and production each have their own ArgoCD
Application for the corresponding `Database`, schema and seed job.

They stay in namespace `databases` even so. The `Database` resource has to sit
beside its CNPG `Cluster`, and the seed job needs the credentials of `manni`, who
owns the tables. That is also why they are not part of the app overlays: those
set a namespace transformer that would rewrite it.

See the [PostgreSQL backup runbook](k8s/database/cluster/README.md) to start a
manual full backup and check its status.

The two schemas are identical. The seed job issues the `GRANT`, using the role
from its `APP_ROLE` variable, so the SQL cannot drift between the environments. A
test compares the two ConfigMaps.

CloudNativePG manages the roles in `k8s/database/cluster/cluster.yaml`. Their
password Secrets sit beside the cluster in `credentials.yaml`. The one time
migration that added `abteilung` to the already running database is
`docs/migrations/2026-08-13-add-abteilung.sql`.

## Charts

Hand written SVG, no chart library: there is no build step and nothing can be
fetched from a CDN inside the cluster.

The colours were validated rather than picked by eye. Department payroll is a
size comparison, so it uses one hue and the bar length carries the meaning. The
position chart shows the salary band in grey as context and the average as a red
dot. The chart panels are opaque instead of translucent over the background
photo, because contrast against a photograph cannot be measured.

There is a third chart, the vacation timeline. It has its own year selector, and
draws one row per person, grouped by department, with taken vacation and
planned or approved vacation in two weights of the same hue.

## Building the image

The image is built for **amd64 and arm64**, so it runs on Intel and AMD nodes as
well as on ARM ones and on an Apple Silicon machine.

```bash
cd app
./build-image.sh <name>/<image>:<tag>
```

The script builds both architectures and pushes them as one tag. Docker then
picks the matching one per node, so there is a single tag to write into the
deployment, not one per architecture.

The same thing by hand:

```bash
docker buildx build --platform linux/amd64,linux/arm64 -t <name>/<image>:<tag> --push .
```

Two things to know before writing that command yourself:

**It has to push.** A multi-platform build cannot be loaded into the local image
store; `--load` handles one platform only. So there is no way to build both
architectures now and push later. You need `docker login` first.

**It needs the right builder.** The default `docker` builder cannot produce a
manifest list. `docker buildx ls` shows which builders can, and
`docker buildx create --use --name multiarch` makes one.

To check that both architectures still build, without pushing anything:

```bash
docker buildx build --platform linux/amd64,linux/arm64 .
```

After a push, `docker manifest inspect <name>/<image>:<tag>` lists what ended up
in the tag. Expect `linux/amd64` and `linux/arm64`.

The dependencies are pure JavaScript with no native modules, so nothing has to
be compiled per architecture and the two builds cannot drift apart.

`npm run test:container` builds for the local architecture only, on purpose. It
runs the container, and a manifest list cannot be run. Testing natively is also
the honest test: emulating the other architecture would tell you less, not more.

## Deployment

Two overlays run this app:

| Overlay    | Host               | Namespace                | Database           | Role               |
| ---------- | ------------------ | ------------------------ | ------------------ | ------------------ |
| staging    | `test.koellgma.de` | `example-app-staging`    | `example-app-test` | `example_app`      |
| production | `www.koellgma.de`  | `example-app-production` | `example-app-prod` | `example_app_prod` |

They differ in those four values and, while a release is in flight, in the image
tag. Right now both run 4.1.0. A tag goes to staging first and to production once it has proven
itself there.

Two databases rather than one, and a separate role for each. A delete test in
staging cannot reach production rows: the roles have no rights on the other
database. They can still connect to it, since PostgreSQL allows that by default,
but every table is refused with `permission denied`.

Everything the app needs sits in the overlays, not in `k8s/base`. The base still
describes the old static nginx; keeping the changes in the overlays is what lets
the two environments carry different tags.

Each overlay does four things on top of base:

- pins the image tag through the `images` transformer
- replaces `containerPort` and both probes with 8080, and points readiness at
  `/healthz` so a pod leaves the service while the database is unreachable
- gives the service a `targetPort` of 8080 while it keeps listening on 80, so
  the HTTPRoute stays as it is
- adds the `PG*` variables and the `example-app-db` secret

`STAGE` still comes from the generated ConfigMap, as before.

To check what will be applied, without a cluster:

```bash
docker run --rm -v "$PWD":/w -w /w registry.k8s.io/kustomize/kustomize:v5.4.3 \
  build k8s/overlay/staging
```

### The database secrets are copies

Each overlay has a `db-secret.yaml` repeating the password that
`k8s/database/cluster/credentials.yaml` holds in namespace `databases`.
Kubernetes secrets do not cross
namespaces, so a pod in `example-app-staging` cannot read the original. They have
to be kept in step by hand; when they drift, the app fails to authenticate.

### Releasing

Build a tag, put it in the staging overlay, let it run. When it has proven
itself, put the same tag in the production overlay. Nothing else differs between
the two, so a release is one line in one file.

Both databases get their schema and seed rows from this repository, from
`k8s/database/staging/schema-configmap.yaml` and
`k8s/database/production/schema-configmap.yaml`. The app cannot create tables by
design, so these files and their seed jobs are the only things that build the
schema: a cluster rebuilt without them comes back with empty application
databases.

## Still to do

The old `website/` folder and its entrypoint can go once the new image has
proven itself in staging.
