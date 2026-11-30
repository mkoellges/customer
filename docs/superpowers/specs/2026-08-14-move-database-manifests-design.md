# Move the database manifests into the app repository

Date: 2026-08-14
Status: approved, not yet built

## The flaw

The schema of the example-app lives in the gitops repository, under
`argocd/databases/cnpg/postgresql-01/`, next to the cluster it happens to run on.
It belongs to the app. Whoever deploys the app should bring its tables.

Six files move: the `Database` resource, the schema ConfigMap and the seed job,
for staging and for production.

## What forces the namespace

The resources move repositories but stay in namespace `databases`. Three reasons,
none of them negotiable:

- `Database.spec.cluster` is a local reference. The resource has to sit in the
  same namespace as the CNPG `Cluster`.
- The seed job needs the credentials of `manni`, who owns the tables and is the
  only role that can create them and grant rights on them. That secret is in
  `databases`, and secrets do not cross namespaces. Copying it into the app
  namespace would put a superuser password there, which is worse than the layout
  we are fixing.
- The ConfigMap is mounted by the job, so it goes where the job goes.

## Why a separate application and not the app overlay

The app overlays set `namespace: example-app-staging`. Kustomize's namespace
transformer rewrites every resource it sees, including any added here, and
exempting individual resources needs a hand written transformer configuration
that breaks quietly on the next change.

So the database resources get their own path and their own ArgoCD Application per
environment, with `destination.namespace: databases`. The files sit next to the
app's code, the namespace stays right, and no transformer has to be outwitted.

```text
customer/
  k8s/database/staging/      database.yaml schema-configmap.yaml seed-job.yaml kustomization.yaml
  k8s/database/production/   the same four
  applications/example-app-db.yaml
```

The kustomizations there set no `namespace:` field. Each resource carries its own.

## The GRANT moves into the job

Today the two schema files differ in exactly one line, the role named in the
`GRANT`. Two nearly identical files of 150 lines drift apart eventually.

The job issues the grant instead, using the role from `APP_ROLE`, which it already
carries for its wait loop. The SQL then becomes byte for byte identical for both
environments.

Self healing is unaffected: the job runs on every sync and re-grants. It is still
in git, just in the job rather than the schema.

## The test fixture disappears

`app/test/schema.sql` existed because the schema lived in another repository and
had to be copied to be testable. A test compared the two whenever `GITOPS_REPO`
pointed at a checkout, and skipped otherwise.

With the schema in this repository there is nothing to copy. `test/db.sh` reads
the SQL straight out of `k8s/database/staging/schema-configmap.yaml` with `yq`.
One source, so no drift and no comparison to skip. `GITOPS_REPO` disappears from
the test run.

What remains is one new check: the staging and production ConfigMaps must carry
identical `init.sql`. Both files are now local, so it always runs.

## Ordering

Sync waves order resources inside one Application, not between two. If the app
syncs before the seed, its pods answer 503 on readiness, stay alive and recover
once the tables exist. That behaviour is already covered by the container test,
so no artificial ordering is built.

## The prerequisite this can fail on

The `customer` AppProject is not in either repository; it exists only in the
cluster. If its destinations do not include `databases`, ArgoCD refuses the sync.

Check before pushing:

```bash
kubectl get appproject customer -n argocd -o jsonpath='{.spec.destinations}' | jq
```

A `namespace: '*'` or an entry for `databases` is fine. Otherwise the project has
to be widened first, and nothing here works until it is.

## What stays in the gitops repository

The role `example_app` and `example_app_prod` sit in `spec.managed.roles` of the
`Cluster`, and their secrets are referenced from there. CNPG manages roles as part
of the cluster definition, so they cannot move without giving up declarative
management of them. They stay, with a comment saying where the schema went and
why the role could not follow.

## Out of scope

No change to the application, its image or its version. No database change: the
same SQL produces the same tables, and both databases already have them.
