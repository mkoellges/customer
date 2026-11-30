# Move the database manifests Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Move the six `db-example-app-*` manifests out of the gitops repository into the app repository, deployed by their own ArgoCD Application per environment.

**Architecture:** The resources keep `namespace: databases`, because the `Database` resource must sit beside its CNPG `Cluster` and the seed job needs the owner's secret from there. They get their own path and their own Application rather than joining the app overlays, whose namespace transformer would rewrite them. The `GRANT` moves from the schema into the job, which makes the staging and production SQL identical and lets the local test read the real ConfigMap instead of a copy.

**Tech Stack:** Kustomize, ArgoCD, CloudNativePG, `yq`, `node:test`, Docker.

## Global Constraints

- Spec: `docs/superpowers/specs/2026-08-14-move-database-manifests-design.md`. Approved.
- The moved resources keep `namespace: databases` written on each one. The kustomizations under `k8s/database/` set **no** `namespace:` field.
- Do not add these resources to `k8s/overlay/staging` or `k8s/overlay/production`. Their namespace transformer would rewrite the namespace and break the `Database` reference.
- The SQL is **identical** for staging and production. The `GRANT` is issued by the seed job from `$APP_ROLE`, not by `init.sql`. A test enforces the two ConfigMaps match.
- `app/test/schema.sql` is deleted. `test/db.sh` reads the SQL from `k8s/database/staging/schema-configmap.yaml`. `GITOPS_REPO` disappears from `test/run-tests.sh`.
- The roles `example_app` and `example_app_prod` and their secrets stay in the gitops repository. CNPG manages roles through the `Cluster`, so they cannot move.
- No change to the application, its image or its version. No database change: the same SQL, the same tables.
- **Project rule:** the user runs all `git` commits/pushes and all cluster commands. Hand the commands over.
- **Blocking prerequisite:** the `customer` AppProject must allow `databases` as a destination. It is not in either repository. Hand the user the check in Task 4 before anything is pushed.

---

## File structure

Customer repo, new:

- `k8s/database/staging/database.yaml`: the `Database` resource for `example-app-test`.
- `k8s/database/staging/schema-configmap.yaml`: the schema and seed rows. No `GRANT`.
- `k8s/database/staging/seed-job.yaml`: applies the schema, then grants to `$APP_ROLE`.
- `k8s/database/staging/kustomization.yaml`: lists those three. No namespace transformer.
- `k8s/database/production/`: the same four, for `example-app-prod` and `example_app_prod`.
- `applications/example-app-db.yaml`: two Applications, destination namespace `databases`.

Customer repo, modified: `app/test/db.sh`, `app/test/run-tests.sh`, `app/test/pages.test.js` is untouched, `app/test/api.test.js` loses the fixture comparison test and gains the ConfigMap comparison, `README.md`.

Customer repo, deleted: `app/test/schema.sql`.

Gitops repo, deleted: the six `db-example-app-*` files. Modified: `db-cluster.yaml` and `db-user-secrets.yaml` get a comment.

---

### Task 1: The staging database path

**Files:**
- Create: `k8s/database/staging/{database,schema-configmap,seed-job,kustomization}.yaml`

**Interfaces:**
- Produces: ConfigMap `example-app-test-schema` and Job `example-app-test-seed` in namespace `databases`, and `Database` `example-app-test`. Task 2 mirrors all three for production, Task 3 reads the ConfigMap from disk.

- [ ] **Step 1: Copy the three manifests over, unchanged for now**

```bash
cd /Users/mkoellges/repos/gitlab/she-ag/tools/kind
mkdir -p customer/k8s/database/staging
G=gitops/argocd/databases/cnpg/postgresql-01
cp $G/db-example-app-test.yaml                customer/k8s/database/staging/database.yaml
cp $G/db-example-app-test-schema-configmap.yaml customer/k8s/database/staging/schema-configmap.yaml
cp $G/db-example-app-test-seed-job.yaml       customer/k8s/database/staging/seed-job.yaml
ls -la customer/k8s/database/staging/
```

- [ ] **Step 2: Take the GRANT out of the schema**

The schema ConfigMap ends with a `GRANT` naming `example_app`. Remove it, so the SQL is the same for both environments.

```bash
cd /Users/mkoellges/repos/gitlab/she-ag/tools/kind/customer/k8s/database/staging
python3 - <<'PYEOF'
import re, pathlib, subprocess
p = pathlib.Path('schema-configmap.yaml')
sql = subprocess.run(['yq', '-e', '.data."init.sql"', str(p)],
                     capture_output=True, text=True, check=True).stdout
before = len(sql.splitlines())
sql = re.sub(r'\n-- The tables belong to manni.*?TO example_app;\n', '\n', sql, flags=re.S)
assert 'GRANT' not in sql, 'there is still a GRANT in the schema'
sql = sql.rstrip('\n') + '\n'
pathlib.Path('/tmp/init.sql').write_text(sql)
print(f'{before} -> {len(sql.splitlines())} Zeilen, GRANT entfernt')
PYEOF
yq -i '.data."init.sql" = load_str("/tmp/init.sql") | .data."init.sql" style="literal"' schema-configmap.yaml
yq -e '.data."init.sql"' schema-configmap.yaml | tail -3
```

Expected: the file now ends with the `gehalt` insert, and no `GRANT` appears.

- [ ] **Step 3: Have the job issue the grant**

In `k8s/database/staging/seed-job.yaml`, replace the line that applies the schema:

```yaml
              psql -q -1 -v ON_ERROR_STOP=1 -f /sql/init.sql
```

with the schema followed by the grant:

```yaml
              psql -q -1 -v ON_ERROR_STOP=1 -f /sql/init.sql

              # The grant lives here, not in init.sql, so the SQL is identical
              # for staging and production and cannot drift. manni owns the
              # tables and is the only role that can hand out rights on them.
              # DML only: the app changes rows, the schema comes from git.
              psql -q -v ON_ERROR_STOP=1 -c \
                "GRANT SELECT, INSERT, UPDATE, DELETE
                    ON abteilung, job, personal, gehalt
                    TO $APP_ROLE"
              echo "granted DML on four tables to $APP_ROLE"
```

Also update the file's header comment, which still says init.sql does the granting:

```yaml
# It connects as manni on purpose. PostgreSQL gives table ownership to whoever
# runs CREATE TABLE, and manni also has to own them to be able to GRANT rights
# to the application role, which this job does after applying the schema.
```

- [ ] **Step 4: Write the kustomization**

Create `k8s/database/staging/kustomization.yaml`:

```yaml
# No namespace field on purpose. Every resource here carries namespace:
# databases itself, because the Database resource has to sit beside its CNPG
# Cluster and the seed job needs manni's secret, which lives there. A namespace
# transformer would rewrite all three and break the cluster reference.
resources:
  - database.yaml
  - schema-configmap.yaml
  - seed-job.yaml
```

- [ ] **Step 5: Verify the build**

```bash
cd /Users/mkoellges/repos/gitlab/she-ag/tools/kind/customer
docker run --rm -v "$PWD":/w -w /w registry.k8s.io/kustomize/kustomize:v5.4.3 \
  build k8s/database/staging > /tmp/dbstg.yaml && echo "baut"
grep -c "namespace: databases" /tmp/dbstg.yaml
grep -E "^kind:|^  name:" /tmp/dbstg.yaml | paste - - | sed 's/^/  /'
```

Expected: `baut`, then `3`, then a `Database`, a `ConfigMap` and a `Job`, all named for `example-app-test`.

- [ ] **Step 6: Commit**

```bash
git add k8s/database/staging/
git commit -m "refactor(db): move the staging database manifests into the app repo"
```

---

### Task 2: The production database path

**Files:**
- Create: `k8s/database/production/{database,schema-configmap,seed-job,kustomization}.yaml`

**Interfaces:**
- Consumes: the schema SQL from Task 1, which must be reproduced byte for byte.
- Produces: `Database` `example-app-prod`, ConfigMap `example-app-prod-schema`, Job `example-app-prod-seed`, all in `databases`.

- [ ] **Step 1: Build production from the staging files**

Only four things differ: the database name, the three resource names, `PGDATABASE` and `APP_ROLE`. The SQL is copied over untouched, which is the point of Task 1 Step 2.

```bash
cd /Users/mkoellges/repos/gitlab/she-ag/tools/kind/customer/k8s/database
mkdir -p production
G=../../../../gitops/argocd/databases/cnpg/postgresql-01
cp $G/db-example-app-prod.yaml production/database.yaml
cp staging/seed-job.yaml production/seed-job.yaml
cp staging/schema-configmap.yaml production/schema-configmap.yaml

python3 - <<'PYEOF'
import pathlib
# The ConfigMap keeps the identical SQL and only changes its own name.
p = pathlib.Path('production/schema-configmap.yaml'); s = p.read_text()
s = s.replace('name: example-app-test-schema', 'name: example-app-prod-schema')
s = s.replace('example-app-test database', 'example-app-prod database')
s = s.replace('db-example-app-test-seed-job.yaml', 'seed-job.yaml')
p.write_text(s); print('production/schema-configmap.yaml: umbenannt')

p = pathlib.Path('production/seed-job.yaml'); s = p.read_text()
for a, b in [('name: example-app-test-seed', 'name: example-app-prod-seed'),
             ('value: example-app-test', 'value: example-app-prod'),
             ('value: example_app\n', 'value: example_app_prod\n'),
             ('name: example-app-test-schema', 'name: example-app-prod-schema')]:
    assert a in s, f'nicht gefunden: {a}'
    s = s.replace(a, b)
p.write_text(s); print('production/seed-job.yaml: umgestellt')
PYEOF

cat > production/kustomization.yaml <<'EOF'
# No namespace field on purpose. Every resource here carries namespace:
# databases itself, because the Database resource has to sit beside its CNPG
# Cluster and the seed job needs manni's secret, which lives there. A namespace
# transformer would rewrite all three and break the cluster reference.
resources:
  - database.yaml
  - schema-configmap.yaml
  - seed-job.yaml
EOF
echo "production/kustomization.yaml geschrieben"
```

- [ ] **Step 2: Verify the two schemas are identical and the rest differs**

```bash
cd /Users/mkoellges/repos/gitlab/she-ag/tools/kind/customer/k8s/database
a=$(yq -e '.data."init.sql"' staging/schema-configmap.yaml)
b=$(yq -e '.data."init.sql"' production/schema-configmap.yaml)
[ "$a" = "$b" ] && echo "SQL identisch" || { echo "SQL WEICHT AB"; diff <(printf '%s\n' "$a") <(printf '%s\n' "$b"); }

for f in database schema-configmap seed-job; do
  printf '  %-18s staging=%-28s production=%s\n' "$f" \
    "$(yq -e '.metadata.name' staging/$f.yaml)" \
    "$(yq -e '.metadata.name' production/$f.yaml)"
done
echo -n "  APP_ROLE staging:    "; yq '.spec.template.spec.containers[0].env[] | select(.name=="APP_ROLE") | .value' staging/seed-job.yaml
echo -n "  APP_ROLE production: "; yq '.spec.template.spec.containers[0].env[] | select(.name=="APP_ROLE") | .value' production/seed-job.yaml
```

Expected: `SQL identisch`, three pairs of distinct names, and the roles `example_app` and `example_app_prod`.

- [ ] **Step 3: Verify the build**

```bash
cd /Users/mkoellges/repos/gitlab/she-ag/tools/kind/customer
docker run --rm -v "$PWD":/w -w /w registry.k8s.io/kustomize/kustomize:v5.4.3 \
  build k8s/database/production > /tmp/dbprd.yaml && echo "baut"
grep -c "namespace: databases" /tmp/dbprd.yaml
grep -c "example-app-test" /tmp/dbprd.yaml
```

Expected: `baut`, then `3`, then `0`. A leftover `example-app-test` in the production build would point production at the staging database.

- [ ] **Step 4: Commit**

```bash
git add k8s/database/production/
git commit -m "refactor(db): move the production database manifests into the app repo"
```

---

### Task 3: Tests read the real ConfigMap

**Files:**
- Delete: `app/test/schema.sql`
- Modify: `app/test/db.sh`, `app/test/run-tests.sh`, `app/test/api.test.js`

**Interfaces:**
- Consumes: `k8s/database/staging/schema-configmap.yaml` and `k8s/database/production/schema-configmap.yaml` from Tasks 1 and 2.
- Produces: a test run that needs no `GITOPS_REPO`.

- [ ] **Step 1: Write the failing test**

Nothing is deleted from `api.test.js` in this step. The old fixture comparison was never a test in this file; it lived as a shell block in `run-tests.sh` and goes away in Step 4.

Append to `app/test/api.test.js`:

```js
// The two environments must run the same schema. They used to differ in the
// line that granted rights, which the seed job now issues instead, so the SQL
// is identical and this test says so. Both files are in this repository, so it
// always runs.
test('the staging and production schemas are identical', async () => {
  const { execFile } = await import('node:child_process');
  const { promisify } = await import('node:util');
  const run = promisify(execFile);
  const read = async (env) => (await run('yq',
    ['-e', '.data."init.sql"', `../k8s/database/${env}/schema-configmap.yaml`])).stdout;

  const staging = await read('staging');
  const production = await read('production');
  assert.equal(staging, production,
    'the two schema ConfigMaps have drifted apart');
  assert.ok(staging.includes('CREATE TABLE IF NOT EXISTS abteilung'),
    'the schema does not look like the schema');
  assert.ok(!staging.includes('GRANT'),
    'the GRANT belongs in the seed job, not in the schema');
});
```

- [ ] **Step 2: Run to verify it fails**

```bash
cd /Users/mkoellges/repos/gitlab/she-ag/tools/kind/customer/app
npm test
```

Expected: it fails, because `test/db.sh` still wants `test/schema.sql`, which is about to be deleted, and because the run still expects the fixture. Read the message; if the new test itself passes while others fail, that is fine, the next steps fix the rest.

- [ ] **Step 3: Read the schema from the ConfigMap**

In `app/test/db.sh`, replace the schema handling. The current lines are:

```bash
  local schema="$APP_DIR/test/schema.sql"
  [ -f "$schema" ] || { _die "schema not found at $schema (APP_DIR=$APP_DIR)"; return 1; }
```

Replace with:

```bash
  # The schema comes out of the ConfigMap that is actually deployed, rather than
  # a copy. When it lived in another repository a copy was the only option and a
  # test compared the two; now there is one source and nothing to drift.
  local cm="$APP_DIR/../k8s/database/staging/schema-configmap.yaml"
  local schema="$APP_DIR/test/.schema.generated.sql"
  [ -f "$cm" ] || { _die "schema ConfigMap not found at $cm"; return 1; }
  yq -e '.data."init.sql"' "$cm" > "$schema" \
    || { _die "could not read init.sql out of $cm"; return 1; }
```

And after the schema is applied, add the grant the job issues in the cluster. Find:

```bash
  # The GRANTs are no longer issued here: schema.sql carries them, the same way
  # the seed does in the cluster. If they were repeated here the tests would
  # pass on rights the real deployment might not have.
```

Replace that comment block with:

```bash
  # The seed job issues this in the cluster right after applying the schema.
  # Mirrored here so the tests run on exactly the rights the deployment grants.
  docker exec -i "$DB_CT" psql -U manni -d "$PGDATABASE" -q -v ON_ERROR_STOP=1 -c \
    'GRANT SELECT, INSERT, UPDATE, DELETE ON abteilung, job, personal, gehalt TO example_app' \
    || { _die "could not grant the application rights"; return 1; }
```

- [ ] **Step 4: Drop GITOPS_REPO from the test runner**

In `app/test/run-tests.sh`, delete the whole block from `# The fixture must match the seed in the gitops repo.` down to and including the `fi` that closes the `else` branch printing the NOTE. Replace it with:

```bash
# No fixture comparison any more: db.sh reads the schema straight out of
# k8s/database/staging/schema-configmap.yaml, the file that is deployed. One
# source, so there is nothing to compare and nothing to skip.
```

- [ ] **Step 5: Delete the fixture and ignore the generated file**

```bash
cd /Users/mkoellges/repos/gitlab/she-ag/tools/kind/customer
git rm app/test/schema.sql
printf 'app/test/.schema.generated.sql\n' >> .gitignore
tail -3 .gitignore
```

- [ ] **Step 6: Run the tests**

```bash
cd app && npm test
```

Expected: every test passes, with no `GITOPS_REPO` set and no NOTE about a skipped comparison.

- [ ] **Step 7: Prove the new test catches drift**

```bash
cd /Users/mkoellges/repos/gitlab/she-ag/tools/kind/customer
cp k8s/database/production/schema-configmap.yaml /tmp/prod-cm.bak
yq -i '.data."init.sql" = .data."init.sql" + "\n-- kuenstliche Abweichung\n"' \
  k8s/database/production/schema-configmap.yaml
cd app && npm test 2>&1 | grep -E "✖|^ℹ (pass|fail)" | head -3
cd .. && cp /tmp/prod-cm.bak k8s/database/production/schema-configmap.yaml
cd app && npm test 2>&1 | grep -E "^ℹ (pass|fail)"
```

Expected: the drift fails the test, and restoring the file makes it green again.

- [ ] **Step 8: Commit**

```bash
git add app/test/ .gitignore
git commit -m "test: read the schema from the deployed ConfigMap instead of a copy"
```

---

### Task 4: The ArgoCD Applications, and removing the old files

**Files:**
- Create: `applications/example-app-db.yaml`
- Delete (gitops repo): the six `db-example-app-*` files
- Modify (gitops repo): `db-cluster.yaml`, `db-user-secrets.yaml`
- Modify: `README.md`

**Interfaces:**
- Consumes: the two paths from Tasks 1 and 2.

- [ ] **Step 1: Hand the user the prerequisite check**

Nothing here works if the `customer` AppProject does not allow `databases`. It is in neither repository, so it cannot be read from git.

```bash
kubectl get appproject customer -n argocd -o jsonpath='{.spec.destinations}' | jq
```

A `namespace: "*"` entry, or one naming `databases`, is fine. Anything narrower has to be widened before the commits below are pushed, otherwise both new Applications sit in a permission error.

Wait for the answer before continuing past Step 5.

- [ ] **Step 2: Write the Applications**

Create `applications/example-app-db.yaml`:

```yaml
# The database objects for the example-app: the database itself, its schema and
# the job that seeds it. They live in this repository because they belong to the
# app, not to the cluster it happens to run on.
#
# They need their own Applications rather than joining the app overlays, for two
# reasons. The resources have to be in namespace databases, because the Database
# resource must sit beside its CNPG Cluster and the seed job needs manni's
# secret from there. And the app overlays set a namespace transformer, which
# would rewrite exactly that and break the cluster reference.
#
# No sync ordering against the app on purpose. Sync waves order resources inside
# one Application, not between two. If the app comes up first its pods answer 503
# on readiness, stay alive and recover once the tables exist.
apiVersion: argoproj.io/v1alpha1
kind: Application
metadata:
  name: staging-db
  namespace: customer
spec:
  project: customer
  source:
    repoURL: https://gitlab.com/she-ag/tools/kind/customer.git
    targetRevision: mkoellges
    path: k8s/database/staging
  destination:
    server: https://kubernetes.default.svc
    namespace: databases
  syncPolicy:
    automated:
      prune: true
      selfHeal: true

---
apiVersion: argoproj.io/v1alpha1
kind: Application
metadata:
  name: production-db
  namespace: customer
spec:
  project: customer
  source:
    repoURL: https://gitlab.com/she-ag/tools/kind/customer.git
    targetRevision: mkoellges
    path: k8s/database/production
  destination:
    server: https://kubernetes.default.svc
    namespace: databases
  syncPolicy:
    automated:
      prune: true
      selfHeal: true
```

- [ ] **Step 3: Verify the Applications**

```bash
cd /Users/mkoellges/repos/gitlab/she-ag/tools/kind/customer
yq 'select(.kind == "Application") | "  " + .metadata.name + "  path=" + .spec.source.path + "  ns=" + .spec.destination.namespace' \
  applications/example-app-db.yaml
```

Expected: `staging-db path=k8s/database/staging ns=databases` and the production equivalent.

- [ ] **Step 4: Leave a marker in the gitops repository**

In `argocd/databases/cnpg/postgresql-01/db-cluster.yaml`, replace the comment above `example_app` with:

```yaml
      # Used by the example-app. The role stays here because CNPG manages roles
      # through the Cluster resource; everything else about that app's database,
      # the Database resource, the schema and the seed job, lives in the customer
      # repository under k8s/database/ and is deployed by its own Application.
      # The table privileges are granted by that seed job, not here: the tables
      # belong to manni and CNPG does not manage table privileges.
```

In `argocd/databases/cnpg/postgresql-01/db-user-secrets.yaml`, above the `postgresql-01-example-app-password` document, add:

```yaml
# The two example-app roles keep their passwords here because the Cluster
# resource above references them by name. The app's schema and seed job moved to
# the customer repository, under k8s/database/.
```

- [ ] **Step 5: Delete the six files from the gitops repository**

```bash
cd /Users/mkoellges/repos/gitlab/she-ag/tools/kind/gitops
git rm argocd/databases/cnpg/postgresql-01/db-example-app-test.yaml \
       argocd/databases/cnpg/postgresql-01/db-example-app-test-schema-configmap.yaml \
       argocd/databases/cnpg/postgresql-01/db-example-app-test-seed-job.yaml \
       argocd/databases/cnpg/postgresql-01/db-example-app-prod.yaml \
       argocd/databases/cnpg/postgresql-01/db-example-app-prod-schema-configmap.yaml \
       argocd/databases/cnpg/postgresql-01/db-example-app-prod-seed-job.yaml
ls argocd/databases/cnpg/postgresql-01/
```

Expected: only `backup-schedules.yaml`, `db-cluster.yaml`, `db-user-secrets.yaml`, `poolers.yaml`, `s3-config.yaml`, `service-monitor.yaml` remain.

- [ ] **Step 6: Update the README**

In `README.md`, replace the paragraph under Database that points at the gitops repository:

```markdown
Schema and seed data live in this repository, under `k8s/database/staging` and
`k8s/database/production`, and are deployed by their own ArgoCD Applications.
They belong to the app, not to the cluster it runs on.

They stay in namespace `databases` even so. The `Database` resource has to sit
beside its CNPG `Cluster`, and the seed job needs the credentials of `manni`, who
owns the tables. That is also why they are not part of the app overlays: those
set a namespace transformer that would rewrite it.

The two schemas are identical. The seed job issues the `GRANT`, using the role
from its `APP_ROLE` variable, so the SQL cannot drift between the environments. A
test compares the two ConfigMaps.

The roles themselves stay in the gitops repository, in the `Cluster` resource.
CloudNativePG manages roles as part of the cluster definition.
```

Also update the Tests section, which still mentions `GITOPS_REPO`:

```markdown
```bash
cd app
npm test                             # API tests against a throwaway database
npm run test:container               # builds the image and tests the container
```

The tests never touch the kind cluster. They start their own PostgreSQL in
Docker, seed it from the very ConfigMap that gets deployed, and connect as
`example_app`, the same narrow role the app gets in the cluster.
```

Then check the prose:

```bash
grep -n '[—–“”]' README.md || echo "sauber"
grep -n "GITOPS_REPO" README.md || echo "keine Reste"
```

- [ ] **Step 7: Hand the commits and the sync to the user**

Customer repo first, so the new Applications exist before the old files disappear:

```bash
cd /Users/mkoellges/repos/gitlab/she-ag/tools/kind/customer
git add applications/example-app-db.yaml README.md docs/superpowers/
git commit -m "refactor(db): deploy the app's database objects from the app repo"
git push
argocd app sync staging-db production-db
```

Then the gitops repo:

```bash
cd ../gitops
git add argocd/databases/cnpg/postgresql-01/
git commit -m "refactor(db): hand the example-app schema over to the app repo"
git push
```

Order matters. The gitops application runs with `prune: true`, so removing the six files there deletes those resources from the cluster. Let the new Applications adopt them first; then the removal is a no-op on the objects because they already belong to `staging-db` and `production-db`.

Check afterwards:

```bash
kubectl -n databases get database,configmap,job | grep example-app
kubectl -n databases logs job/example-app-test-seed --tail=6
```

Expected: both databases present, both ConfigMaps, and a seed log ending in `granted DML on four tables to example_app` and `Seed done.`

---

## Rollback

Nothing was deleted from the databases, only the manifests that describe them, and both `Database` resources carry `databaseReclaimPolicy: retain`.

To go back: revert both commits and sync. If the two new Applications have to go first, delete them with `argocd app delete staging-db --cascade=false`, which leaves the objects in place while the old files take them over again.
