# Organigramm page Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A fifth navigation entry, Organigramm, showing which people sit in which department, grouped by level.

**Architecture:** No new endpoint and no schema change. The page fetches `/api/personal` and `/api/abteilung` and groups in the browser. One column, `ebene`, is added to the existing personal query so people can be sorted by rank. The page is plain HTML with CSS grid rather than SVG, because it arranges names rather than plotting values.

**Tech Stack:** Node 26, Express 5, `pg`, `node:test`, vanilla JavaScript, CSS grid.

## Global Constraints

- Spec: `docs/superpowers/specs/2026-08-14-organigramm-design.md`. Approved. Do not change the design without asking.
- **Staging only.** Production stays on image 3.0.0 and does not get the page. Do not touch `k8s/overlay/production/` or `k8s/overlay/dev/`.
- No database change. No migration. `personal`, `job`, `abteilung`, `gehalt` stay exactly as they are, and the seed files in the gitops repository are not touched.
- No reporting hierarchy is invented. The page shows membership only: department, then level, then names. No lines between people.
- Level is shown by grouping heading and indentation, never by colour.
- Only the levels a department actually has are rendered. Geschäftsführung has only level 1, Finanzen has no Bereichsleiter. An empty heading would imply a vacancy nobody recorded.
- Department order is `abt_id`, so Geschäftsführung comes first. Within a department, level ascending, then surname.
- `package.json` version and the image tag are both **3.1.0**. They had drifted, 2.0.0 against 3.0.0; from here there is one number.
- Every page's `style.css`, `app.js`, `charts.js` and `organigramm.js` link carries `?v=<package.json version>`. A test enforces it.
- **Project rule:** the user runs all `git` commits/pushes, all cluster commands, and the image build and push. Hand over the commands rather than running them.
- Local Docker is fine to use directly. It is not the cluster.

---

## File structure

- `app/public/organigramm.html`: new page, same shell as the other four.
- `app/public/organigramm.js`: fetches, groups, renders. Its own file rather than a branch inside `app.js`, because `app.js` drives the table-and-form pages and this page has neither.
- `app/public/style.css`: box styling appended, same tokens as the rest.
- `app/routes/personal.js`: one extra column in the existing select.
- `app/public/{index,jobs,abteilungen,report}.html`: the navbar gains one entry.
- `app/package.json`: version.
- `app/test/api.test.js`: the `ebene` tests.
- `app/test/container.sh`: `organigramm.html` added to the served-pages list.
- `k8s/overlay/staging/kustomization.yaml`: image tag.

---

### Task 1: `ebene` in the personal API

**Files:**

- Modify: `app/routes/personal.js`
- Modify: `app/test/api.test.js`

**Interfaces:**

- Produces: every row of `GET /api/personal` gains `ebene`, an integer 1 to 4, matching the person's position. Task 2 sorts and groups by it.

- [ ] **Step 1: Write the failing tests**

Append to `app/test/api.test.js`:

```js
test("personal rows carry the level of their position", async () => {
  const rows = await (await fetch(`${base}/api/personal`)).json();

  const byJob = { CEO: 1, Bereichsleiter: 2, "Team-Leiter": 3, Engineer: 4 };
  for (const r of rows) {
    assert.equal(
      r.ebene,
      byJob[r.job],
      `${r.vorname} ${r.name} is ${r.job} but carries ebene ${r.ebene}`,
    );
  }
  assert.deepEqual(
    [1, 2, 3, 4].map((e) => rows.filter((r) => r.ebene === e).length),
    [1, 3, 6, 20],
  );
});

// The page builds a block per department and a heading per level. A person
// without either would land in no block at all and silently disappear.
test("every person has a department and a position", async () => {
  const rows = await (await fetch(`${base}/api/personal`)).json();
  for (const r of rows) {
    assert.ok(r.abteilung, `${r.pers_id} has no department`);
    assert.ok(r.job, `${r.pers_id} has no position`);
    assert.ok(Number.isInteger(r.ebene), `${r.pers_id} has no level`);
  }
});
```

- [ ] **Step 2: Run to verify they fail**

```bash
cd /Users/mkoellges/repos/gitlab/she-ag/tools/kind/customer/app
GITOPS_REPO=../../gitops npm test
```

Expected: both new tests fail, because `ebene` is `undefined` on every row.

- [ ] **Step 3: Add the column**

In `app/routes/personal.js`, in `SELECT_ONE`, change the job line:

```js
         p.job_id, j.bezeichnung as job,
```

to:

```js
         p.job_id, j.bezeichnung as job, j.ebene,
```

The query already joins `job`, so this costs nothing. Every existing consumer ignores fields it does not read.

- [ ] **Step 4: Run to verify they pass**

```bash
cd app && GITOPS_REPO=../../gitops npm test
```

Expected: all tests pass.

- [ ] **Step 5: Hand the commit to the user**

```bash
git add app/routes/personal.js app/test/api.test.js
git commit -m "feat(api): return the position level with each person"
```

---

### Task 2: The Organigramm page

**Files:**

- Create: `app/public/organigramm.html`, `app/public/organigramm.js`
- Modify: `app/public/style.css`
- Modify: `app/public/index.html`, `jobs.html`, `abteilungen.html`, `report.html`

**Interfaces:**

- Consumes: `GET /api/personal` with `ebene` from Task 1, `GET /api/abteilung` for `standort` and `mitarbeiter`, `GET /api/meta` for the header.
- Produces: `organigramm.html`, which Task 3 adds to the container test and stamps with a version.

- [ ] **Step 1: Add the navbar entry to the four existing pages**

Every page carries the same four-item list. Insert Organigramm between Abteilungen and Auswertung in all four, keeping each page's own `class="active"` where it is:

```bash
cd /Users/mkoellges/repos/gitlab/she-ag/tools/kind/customer/app/public
python3 - <<'PYEOF'
import re
NEW = '        <li><a href="organigramm.html">Organigramm</a></li>\n'
for f in ['index.html', 'jobs.html', 'abteilungen.html', 'report.html']:
    s = open(f).read()
    if 'organigramm.html' in s:
        print(f'{f}: already there'); continue
    # insert before the Auswertung line, whichever form it has
    s2 = re.sub(r'(^\s*<li><a[^>]*href="report\.html">Auswertung</a></li>\n)',
                NEW + r'\1', s, count=1, flags=re.M)
    assert s2 != s, f'{f}: could not find the Auswertung entry'
    open(f, 'w').write(s2)
    print(f'{f}: Organigramm inserted')
PYEOF
```

Verify all four now list five entries, and that each still marks its own page active:

```bash
for f in index.html jobs.html abteilungen.html report.html; do
  printf '%-20s %s Eintraege, aktiv: %s\n' "$f" \
    "$(grep -c '<li><a' $f)" "$(grep -o 'class="active" href="[^"]*"' $f)"
done
```

Expected: five entries each, and `active` on the page's own file.

- [ ] **Step 2: Write the page**

Create `app/public/organigramm.html`:

```html
<!DOCTYPE html>
<html lang="de">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Organigramm · example-app</title>
    <link rel="stylesheet" href="style.css" />
  </head>
  <body>
    <div class="wrapper">
      <nav class="navbar">
        <img class="logo" src="logo.png" alt="" />
        <ul>
          <li><a href="index.html">Mitarbeiter</a></li>
          <li><a href="jobs.html">Positionen</a></li>
          <li><a href="abteilungen.html">Abteilungen</a></li>
          <li><a class="active" href="organigramm.html">Organigramm</a></li>
          <li><a href="report.html">Auswertung</a></li>
        </ul>
      </nav>
      <div class="page viz">
        <h1>Organigramm</h1>
        <div class="meta" id="meta"></div>
        <div class="notice" id="notice" hidden></div>
        <p class="hint">
          Wer in welcher Organisationseinheit arbeitet, gruppiert nach Ebene.
          Die Daten enthalten keine Vorgesetzten-Beziehung, deshalb zeigt die
          Seite Zugehörigkeit und keine Berichtswege.
        </p>
        <div id="org"></div>
      </div>
    </div>
    <script src="organigramm.js"></script>
  </body>
</html>
```

- [ ] **Step 3: Write the rendering**

Create `app/public/organigramm.js`:

```js
// Who sits in which department, grouped by level.
//
// Plain HTML with CSS grid, not SVG like the charts on the report page. This
// page arranges names rather than plotting values: in SVG every box width would
// have to be computed from its text, and a long name would overflow without
// anything failing. Grid reflows and wraps on its own.
//
// The data carries no reporting relationship, so no lines are drawn between
// people. Inventing them is the one thing this page must not do.

async function get(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url} antwortete ${r.status}`);
  return r.json();
}

function esc(v) {
  return String(v).replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
}

// Level 1 to 4 as they are seeded. Read from the data rather than hard coded
// names, so a renamed position still gets its heading right.
function levelName(people) {
  return people[0].job;
}

function block(dept, people) {
  const levels = [...new Set(people.map((p) => p.ebene))].sort((a, b) => a - b);

  // Only the levels this department actually has. Geschäftsführung has only
  // level 1 and Finanzen has no Bereichsleiter; an empty heading would look
  // like an unfilled post that nobody recorded.
  const groups = levels
    .map((lvl) => {
      const inLevel = people
        .filter((p) => p.ebene === lvl)
        .sort((a, b) => a.name.localeCompare(b.name, "de"));
      const names = inLevel
        .map(
          (p) => `<li class="org-person">${esc(p.vorname)} ${esc(p.name)}</li>`,
        )
        .join("");
      return `
      <div class="org-level">
        <div class="org-level-name">${esc(levelName(inLevel))}
          <span class="org-count">${inLevel.length}</span></div>
        <ul class="org-people">${names}</ul>
      </div>`;
    })
    .join("");

  return `
    <section class="org-dept">
      <header class="org-dept-head">
        <span class="org-dept-name">${esc(dept.bezeichnung)}</span>
        <span class="org-dept-meta">${esc(dept.standort)} · ${esc(dept.mitarbeiter)} Mitarbeiter</span>
      </header>
      ${groups}
    </section>`;
}

async function boot() {
  const m = await get("/api/meta");
  document.querySelector("#meta").innerHTML =
    `Stage <span class="stage">${esc(m.stage)}</span> · ` +
    `Node <span class="node">${esc(m.hostname)}</span>`;

  const [people, depts] = await Promise.all([
    get("/api/personal"),
    get("/api/abteilung"),
  ]);

  // abteilung comes back in abt_id order, so Geschäftsführung is first.
  const html = depts
    .map((d) => {
      const mine = people.filter((p) => p.abteilung_id === d.abt_id);
      if (mine.length === 0) {
        return `
        <section class="org-dept">
          <header class="org-dept-head">
            <span class="org-dept-name">${esc(d.bezeichnung)}</span>
            <span class="org-dept-meta">${esc(d.standort)} · keine Mitarbeiter</span>
          </header>
        </section>`;
      }
      return block(d, mine);
    })
    .join("");

  document.querySelector("#org").innerHTML = html;
}

boot().catch((err) => {
  const n = document.querySelector("#notice");
  n.textContent = err.message;
  n.className = "notice error";
  n.hidden = false;
});
```

An empty department is handled because the maintenance page can create one: add a department, and it has nobody until somebody is moved into it.

- [ ] **Step 4: Style it**

Append to `app/public/style.css`:

```css
/* --- Organigramm ----------------------------------------------------------
   Membership, not hierarchy: boxes per department, headings per level, no
   connecting lines. Level is carried by the heading and the indent, never by
   colour: four categorical hues would have to clear the palette validator, and
   level is an ordinal scale anyway. */
#org {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(320px, 1fr));
  gap: 18px;
  margin-top: 22px;
}
.org-dept {
  background: var(--surface-1);
  border: 1px solid rgba(255, 255, 255, 0.14);
  border-radius: 4px;
  padding: 16px 18px 18px;
}
.org-dept-head {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding-bottom: 10px;
  margin-bottom: 12px;
  border-bottom: 1px solid rgba(255, 255, 255, 0.14);
}
.org-dept-name {
  font-size: 18px;
  font-weight: 700;
  color: var(--ink-1);
}
.org-dept-meta {
  font-size: 12px;
  color: var(--ink-2);
}

.org-level {
  margin-bottom: 12px;
}
.org-level:last-child {
  margin-bottom: 0;
}
.org-level-name {
  font-size: 11px;
  text-transform: uppercase;
  letter-spacing: 0.5px;
  color: var(--ink-2);
  margin-bottom: 5px;
}
.org-count {
  display: inline-block;
  margin-left: 5px;
  padding: 0 6px;
  border-radius: 8px;
  background: rgba(255, 255, 255, 0.12);
  font-size: 11px;
  color: var(--ink-1);
}
/* The indent is the level marker. */
.org-people {
  list-style: none;
  margin: 0;
  padding-left: 14px;
}
.org-person {
  font-size: 15px;
  color: var(--ink-1);
  line-height: 1.55;
  border-left: 2px solid rgba(255, 255, 255, 0.18);
  padding-left: 10px;
}
.page p.hint {
  font-size: 13px;
  color: var(--ink-2);
  max-width: 70ch;
}
```

`--surface-1`, `--ink-1` and `--ink-2` come from the `.viz` block already in the file, which is why the page carries `class="page viz"`.

- [ ] **Step 5: Check it in a browser**

```bash
cd /Users/mkoellges/repos/gitlab/she-ag/tools/kind/customer/app
set -a; source test/db.sh; set +a
export STAGE=LOCAL PORT=8080
db_up && node server.js &
sleep 1
open http://127.0.0.1:8080/organigramm.html
```

Walk through:

- Five departments, Geschäftsführung first, then Entwicklung, Vertrieb, Finanzen, IT-Betrieb.
- Head counts 1, 12, 5, 3, 9, matching the Abteilungen page.
- Geschäftsführung shows only a CEO heading, no empty Bereichsleiter heading.
- Finanzen starts at Team-Leiter, because it has no Bereichsleiter.
- All 30 names appear once. Count them.
- Narrow the window: the blocks reflow to one column and no name is cut off.
- Every other page's navbar now has Organigramm, and the current page is the red one.

Then `kill %1` and `db_down`.

- [ ] **Step 6: Hand the commit to the user**

```bash
git add app/public/
git commit -m "feat(app): add the Organigramm page"
```

---

### Task 3: Version 3.1.0 and the staging rollout

**Files:**

- Modify: `app/package.json`
- Modify: `app/public/*.html` (the `?v=` stamps)
- Modify: `app/test/container.sh`
- Modify: `k8s/overlay/staging/kustomization.yaml`
- Modify: `README.md`

**Interfaces:**

- Consumes: the page from Task 2.
- Produces: image tag 3.1.0 referenced by the staging overlay.

- [ ] **Step 1: Add the new page to the container test**

In `app/test/container.sh`, extend the served-pages list:

```bash
for page in index.html jobs.html abteilungen.html organigramm.html report.html \
            style.css app.js charts.js organigramm.js logo.png bg1.jpg; do
```

- [ ] **Step 2: Bump the version and restamp every page**

```bash
cd /Users/mkoellges/repos/gitlab/she-ag/tools/kind/customer/app
node -e "
  const fs=require('fs'); const p=JSON.parse(fs.readFileSync('package.json'));
  p.version='3.1.0'; fs.writeFileSync('package.json', JSON.stringify(p,null,2)+'\n');
  console.log('package.json ->', p.version);
"
cd public
python3 - <<'PYEOF'
import json, re, pathlib
ver = json.load(open('../package.json'))['version']
for f in ['index.html','jobs.html','abteilungen.html','organigramm.html','report.html']:
    p = pathlib.Path(f); s = p.read_text()
    s = re.sub(r'href="style\.css(\?v=[^"]*)?"', f'href="style.css?v={ver}"', s)
    s = re.sub(r'src="(app|charts|organigramm)\.js(\?v=[^"]*)?"', rf'src="\1.js?v={ver}"', s)
    p.write_text(s)
    print(f, re.findall(r'(?:href|src)="([^"]*\?v=[^"]*)"', s))
PYEOF
```

`organigramm.html` is written in Task 2 without a stamp; this step gives it one, and the version test then covers it like the others.

- [ ] **Step 3: Run the tests**

```bash
cd /Users/mkoellges/repos/gitlab/she-ag/tools/kind/customer/app
GITOPS_REPO=../../gitops npm test
```

Expected: all tests pass, including the asset version test, which now checks five pages.

- [ ] **Step 4: Run the container test**

```bash
npm run test:container
```

Expected: the final PASS line. This is where a missing `organigramm.js` in the image would show up.

- [ ] **Step 5: Point staging at the new tag**

In `k8s/overlay/staging/kustomization.yaml`:

```yaml
images:
  - name: mkoellges/example
    newTag: 3.1.0
```

Production stays on 3.0.0. Do not touch `k8s/overlay/production/`.

Verify that only staging moved:

```bash
cd /Users/mkoellges/repos/gitlab/she-ag/tools/kind/customer
for ov in dev staging production; do
  printf '  %-12s %s\n' "$ov" "$(docker run --rm -v "$PWD":/w -w /w \
    registry.k8s.io/kustomize/kustomize:v5.4.3 build k8s/overlay/$ov \
    | grep -m1 'image:' | sed 's/.*image: //')"
done
```

Expected: `dev` on 1.31, `staging` on 3.1.0, `production` on 3.0.0.

- [ ] **Step 6: Update the README**

In the Deployment table, the staging and production rows now differ in tag as well. Replace the sentence "They run the same image tag and differ only in those four values." with:

```markdown
They differ in those four values and, while a release is in flight, in the image
tag: staging runs 3.1.0 with the Organigramm page, production still runs 3.0.0
without it.
```

Run the humanizer check afterwards:

```bash
grep -n '[—–“”]' README.md || echo "sauber"
```

- [ ] **Step 7: Hand the build and the commits to the user**

```bash
cd /Users/mkoellges/repos/gitlab/she-ag/tools/kind/customer/app
./build-image.sh mkoellges/example:3.1.0
```

Then:

```bash
cd ..
git add app/ k8s/overlay/staging/kustomization.yaml README.md docs/superpowers/
git commit -m "feat(app): add Organigramm page, release 3.1.0 to staging"
git push
```

The image has to exist in the registry before ArgoCD syncs, otherwise the pods sit in `ImagePullBackOff`. Build and push first, commit second.

After the sync, `https://test.koellgma.de/organigramm.html`, with `Cmd+Shift+R` the first time.

---

## Rollback

Staging back to the previous image is one line: `newTag: 3.0.0` in the staging overlay, commit, sync. The page and its API column are additive, so nothing else has to be undone. The database is untouched by this change.
