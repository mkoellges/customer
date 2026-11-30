# Welcome page and flat background Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A welcome page at `index.html` showing the photograph and the title "Personally", reached through a new Home entry, while the five working pages drop the photograph for a flat `#485868` surface.

**Architecture:** The staff page moves from `index.html` to `mitarbeiter.html` so the welcome page can take the landing address without a server side redirect. The welcome page reuses `.wrapper` and `.center`, which are still in the stylesheet from the original nginx page. The working pages get a second class on the wrapper that swaps the photograph for the measured colour.

**Tech Stack:** Static HTML and CSS, `node:test` for the link integrity check, Docker for the container test.

## Global Constraints

- Spec: `docs/superpowers/specs/2026-08-14-welcome-page-and-flat-background-design.md`. Approved.
- Surface colour is **`#485868`**, measured as the most frequent tone in `bg1.jpg` at 9.9% of pixels. Do not substitute a different grey. Text `#f2f2f2` on it gives 6.45:1.
- Chart panels and boxes keep `#1a1a19` as their own surface. The palette behind the report page was validated against that value; changing it would invalidate the check.
- Title on the welcome page is **Personally**, with one `r`. The request said "Presonally" and it was confirmed as a typo.
- Six navigation entries in this order on every page: Home, Mitarbeiter, Positionen, Abteilungen, Organigramm, Auswertung.
- **Staging only.** Image tag and `package.json` both go to **3.2.0**. Production stays on 3.0.0. Do not touch `k8s/overlay/production/` or `k8s/overlay/dev/`.
- No database change, no API change, no new endpoint.
- Asset links carry `?v=<package.json version>`. A test enforces it.
- **Project rule:** the user runs all `git` commits/pushes, all cluster commands, and the image build and push. Hand over the commands rather than running them.

---

## File structure

- `app/public/index.html`: becomes the welcome page. Photograph and title, nothing else.
- `app/public/mitarbeiter.html`: the staff page, moved from `index.html` with `git mv`.
- `app/public/{jobs,abteilungen,organigramm,report}.html`: navigation only.
- `app/public/style.css`: `.wrapper.flat`, and `.page` loses its overlay.
- `app/test/pages.test.js`: new. Link integrity and navigation shape, checked against the files on disk. Its own file because it needs no database and no server, unlike everything in `api.test.js`.
- `app/test/container.sh`, `app/package.json`, `k8s/overlay/staging/kustomization.yaml`, `README.md`.

---

### Task 1: Move the staff page and add the link integrity test

**Files:**

- Rename: `app/public/index.html` to `app/public/mitarbeiter.html`
- Create: `app/test/pages.test.js`
- Modify: the navigation in all page files

**Interfaces:**

- Produces: `mitarbeiter.html` carrying `window.RESOURCE = 'personal'`, which `app.js` reads unchanged.
- Produces: `app/test/pages.test.js`, which every later task keeps green.

- [ ] **Step 1: Write the failing test**

Create `app/test/pages.test.js`:

```js
// Navigation and link integrity, checked against the files on disk. No database
// and no server: this is about what the pages link to, not what they show.
//
// Renaming index.html to mitarbeiter.html means editing six navigation bars. A
// link left pointing at the old name fails only in a browser, and only when
// somebody clicks it. This test is what catches that.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile, access } from "node:fs/promises";

const DIR = new URL("../public/", import.meta.url);

const PAGES = [
  { file: "index.html", label: "Home" },
  { file: "mitarbeiter.html", label: "Mitarbeiter" },
  { file: "jobs.html", label: "Positionen" },
  { file: "abteilungen.html", label: "Abteilungen" },
  { file: "organigramm.html", label: "Organigramm" },
  { file: "report.html", label: "Auswertung" },
];

async function html(file) {
  return readFile(new URL(file, DIR), "utf8");
}

function navLinks(source) {
  const nav = source.match(/<nav class="navbar">[\s\S]*?<\/nav>/);
  assert.ok(nav, "page has no navbar");
  return [
    ...nav[0].matchAll(/<li><a([^>]*)href="([^"]+)"[^>]*>([^<]+)<\/a><\/li>/g),
  ].map(([, attrs, href, text]) => ({
    href,
    text,
    active: attrs.includes("active"),
  }));
}

test("every page exists", async () => {
  for (const p of PAGES) {
    await access(new URL(p.file, DIR));
  }
});

test("every page lists the same six entries in the same order", async () => {
  for (const p of PAGES) {
    const links = navLinks(await html(p.file));
    assert.deepEqual(
      links.map((l) => l.href),
      PAGES.map((x) => x.file),
      `${p.file} has the wrong navigation`,
    );
    assert.deepEqual(
      links.map((l) => l.text),
      PAGES.map((x) => x.label),
      `${p.file} has the wrong labels`,
    );
  }
});

test("every navigation link points at a file that exists", async () => {
  for (const p of PAGES) {
    for (const link of navLinks(await html(p.file))) {
      await access(new URL(link.href, DIR));
    }
  }
});

test("every page marks itself active, and only itself", async () => {
  for (const p of PAGES) {
    const active = navLinks(await html(p.file)).filter((l) => l.active);
    assert.equal(
      active.length,
      1,
      `${p.file} marks ${active.length} entries active`,
    );
    assert.equal(
      active[0].href,
      p.file,
      `${p.file} marks ${active[0].href} active`,
    );
  }
});

test("nothing still links to the old index.html staff page", async () => {
  for (const p of PAGES) {
    const source = await html(p.file);
    assert.equal(
      source.includes("window.RESOURCE"),
      p.file === "mitarbeiter.html",
      `${p.file}: the staff page script belongs on mitarbeiter.html only`,
    );
  }
});
```

- [ ] **Step 2: Run to verify it fails**

```bash
cd /Users/mkoellges/repos/gitlab/she-ag/tools/kind/customer/app
GITOPS_REPO=../../gitops npm test
```

Expected: failures, because `mitarbeiter.html` does not exist and no page lists six entries.

- [ ] **Step 3: Move the staff page**

```bash
cd /Users/mkoellges/repos/gitlab/she-ag/tools/kind/customer
git mv app/public/index.html app/public/mitarbeiter.html
```

`git mv` rather than `cp`, so history follows the file.

Then change its title and its own active marker. In `mitarbeiter.html` the title stays `Mitarbeiter · example-app`, and the active class has to move from the old `index.html` link to `mitarbeiter.html`. Step 5 rewrites every navigation bar including this one, so only the title needs attention here, and it is already right.

- [ ] **Step 4: Write the welcome page**

Create `app/public/index.html`:

```html
<!DOCTYPE html>
<html lang="de">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Personally</title>
    <link rel="stylesheet" href="style.css" />
  </head>
  <body>
    <div class="wrapper">
      <nav class="navbar">
        <img class="logo" src="logo.png" alt="" />
        <ul>
          <li><a class="active" href="index.html">Home</a></li>
          <li><a href="mitarbeiter.html">Mitarbeiter</a></li>
          <li><a href="jobs.html">Positionen</a></li>
          <li><a href="abteilungen.html">Abteilungen</a></li>
          <li><a href="organigramm.html">Organigramm</a></li>
          <li><a href="report.html">Auswertung</a></li>
        </ul>
      </nav>
      <div class="center">
        <h1 class="welcome-title">Personally</h1>
      </div>
    </div>
  </body>
</html>
```

No `.page`, no `viz`, no script. `.wrapper` without `flat` keeps the photograph, and `.center` is the original centring rule, still in the stylesheet from the nginx page.

- [ ] **Step 5: Give every page the six entry navigation**

The five working pages need Home added, the old `index.html` link renamed, and their own entry marked active.

```bash
cd /Users/mkoellges/repos/gitlab/she-ag/tools/kind/customer/app/public
python3 - <<'PYEOF'
import re, pathlib

PAGES = [('index.html','Home'), ('mitarbeiter.html','Mitarbeiter'),
         ('jobs.html','Positionen'), ('abteilungen.html','Abteilungen'),
         ('organigramm.html','Organigramm'), ('report.html','Auswertung')]

def nav_for(current):
    items = []
    for href, label in PAGES:
        cls = ' class="active"' if href == current else ''
        items.append(f'        <li><a{cls} href="{href}">{label}</a></li>')
    return '\n'.join(items)

for href, _ in PAGES:
    p = pathlib.Path(href)
    s = p.read_text()
    new = re.sub(r'(<nav class="navbar">.*?<ul>\n).*?(\n      </ul>)',
                 lambda m: m.group(1) + nav_for(href) + m.group(2),
                 s, count=1, flags=re.S)
    assert new != s or nav_for(href) in s, f'{href}: navbar not replaced'
    p.write_text(new)
    print(f'{href}: navigation rewritten')
PYEOF
```

- [ ] **Step 6: Run to verify it passes**

```bash
cd /Users/mkoellges/repos/gitlab/she-ag/tools/kind/customer/app
GITOPS_REPO=../../gitops npm test
```

Expected: all tests pass, including the five in `pages.test.js`.

- [ ] **Step 7: Prove the test would catch a broken link**

A green test says nothing until it has been seen to fail for the right reason.

```bash
cd app/public
cp jobs.html /tmp/jobs.bak
sed -i '' 's|href="mitarbeiter.html"|href="mitarbeiterX.html"|' jobs.html
cd .. && GITOPS_REPO=../../gitops npm test 2>&1 | grep -E "✖|^ℹ (pass|fail)" | head -4
cp /tmp/jobs.bak public/jobs.html
GITOPS_REPO=../../gitops npm test 2>&1 | grep -E "^ℹ (pass|fail)"
```

Expected: the broken link fails two tests, and restoring the file makes everything green again.

- [ ] **Step 8: Hand the commit to the user**

```bash
git add app/public/ app/test/pages.test.js
git commit -m "feat(app): add the welcome page and move the staff page to mitarbeiter.html"
```

---

### Task 2: Flat surface on the working pages

**Files:**

- Modify: `app/public/style.css`
- Modify: `app/public/{mitarbeiter,jobs,abteilungen,organigramm,report}.html`

**Interfaces:**

- Consumes: the six pages from Task 1.
- Produces: `.wrapper.flat`, used by the five working pages. `index.html` keeps a bare `.wrapper` and therefore the photograph.

- [ ] **Step 1: Add the flat wrapper and the title style**

In `app/public/style.css`, right after the existing `.wrapper` rule, insert:

```css
/* The working pages drop the photograph. It competes with tables and charts.
   #485868 is not a taste decision: the image was scaled to 240x160, converted to
   BMP and all 38400 pixels counted, and this is the tone with the largest share
   at 9.9 percent. Text #f2f2f2 on it gives 6.45:1.

   height auto with a min-height matters. The plain .wrapper is fixed at 100vh,
   which is right for a splash screen; on the staff page with 30 rows the colour
   would stop after one screen and the rest would scroll into white. */
.wrapper.flat {
  background: #485868;
  height: auto;
  min-height: 100vh;
}

/* The welcome title. The centring comes from .center, which is still here from
   the original page. */
.welcome-title {
  font-family: "Roboto", sans-serif;
  font-size: 72px;
  font-weight: 700;
  color: #ffffff;
  letter-spacing: 2px;
  text-shadow: 0 2px 18px rgba(0, 0, 0, 0.65);
  white-space: nowrap;
}
```

The text shadow is there because the title sits on a photograph whose brightness varies. On the sparkler the white would otherwise wash out.

- [ ] **Step 2: Drop the darkening overlay from .page**

In `app/public/style.css`, in the `.page` rule, remove this line:

```css
background: rgba(0, 0, 0, 0.55);
```

It existed only to darken the photograph enough for text. Over a chosen colour it would darken the result, and the surface would no longer be the tone that was measured.

- [ ] **Step 3: Put the class on the five working pages**

```bash
cd /Users/mkoellges/repos/gitlab/she-ag/tools/kind/customer/app/public
python3 - <<'PYEOF'
import pathlib
for f in ['mitarbeiter.html','jobs.html','abteilungen.html','organigramm.html','report.html']:
    p = pathlib.Path(f); s = p.read_text()
    assert '<div class="wrapper">' in s, f'{f}: wrapper not found'
    p.write_text(s.replace('<div class="wrapper">', '<div class="wrapper flat">', 1))
    print(f'{f}: wrapper flat')
PYEOF
echo "--- index.html darf KEIN flat haben ---"
grep -c 'wrapper flat' index.html
```

Expected: five lines of confirmation, then `0` for `index.html`.

- [ ] **Step 4: Check every page in a browser**

```bash
cd /Users/mkoellges/repos/gitlab/she-ag/tools/kind/customer/app
set -a; source test/db.sh; set +a
export STAGE=LOCAL PORT=8080
db_up && node server.js &
sleep 1
open http://127.0.0.1:8080/
```

Walk through:

- The bare address shows the welcome page: photograph, the title Personally centred, Home marked red.
- Every other page has the flat blue grey surface and no photograph.
- On Mitarbeiter, scroll to the bottom of the 30 rows. The colour reaches the end; no white strip appears.
- Table text and headings are readable on the new surface.
- On Auswertung the chart panels are clearly darker than the page around them, and the bars and dots look as before.
- The navigation has six entries everywhere and the current page is the red one.

Then `kill %1` and `db_down`.

- [ ] **Step 5: Hand the commit to the user**

```bash
git add app/public/
git commit -m "feat(app): flat surface on the working pages, photograph only on welcome"
```

---

### Task 3: Version 3.2.0 and the staging rollout

**Files:**

- Modify: `app/package.json`, `app/public/*.html`, `app/test/container.sh`
- Modify: `k8s/overlay/staging/kustomization.yaml`, `README.md`

**Interfaces:**

- Consumes: everything from Tasks 1 and 2.
- Produces: image tag 3.2.0 pinned by the staging overlay.

- [ ] **Step 1: Update the container test page list**

In `app/test/container.sh`, the served pages list has to lose `index.html` as the staff page and gain the new names:

```bash
for page in index.html mitarbeiter.html jobs.html abteilungen.html organigramm.html \
            report.html style.css app.js charts.js organigramm.js logo.png bg1.jpg; do
```

- [ ] **Step 2: Bump the version and restamp**

```bash
cd /Users/mkoellges/repos/gitlab/she-ag/tools/kind/customer/app
node -e "
  const fs=require('fs'); const p=JSON.parse(fs.readFileSync('package.json'));
  p.version='3.2.0'; fs.writeFileSync('package.json', JSON.stringify(p,null,2)+'\n');
  console.log('package.json ->', p.version);
"
cd public
python3 - <<'PYEOF'
import json, re, pathlib
ver = json.load(open('../package.json'))['version']
for f in ['index.html','mitarbeiter.html','jobs.html','abteilungen.html',
          'organigramm.html','report.html']:
    p = pathlib.Path(f); s = p.read_text()
    s = re.sub(r'href="style\.css(\?v=[^"]*)?"', f'href="style.css?v={ver}"', s)
    s = re.sub(r'src="(app|charts|organigramm)\.js(\?v=[^"]*)?"', rf'src="\1.js?v={ver}"', s)
    p.write_text(s)
    print(f"  {f}: " + ", ".join(re.findall(r'(?:href|src)="([^"]*\?v=[^"]*)"', s)) or f"  {f}: nur style.css")
PYEOF
```

The welcome page links only the stylesheet, so it gets one stamp and no script stamp.

- [ ] **Step 3: Relax the lower bound in the asset version test**

The existing test asserts `refs.length >= 2` on every page. The welcome page has one asset link and no script, so that assertion fails on it. This is certain, not a possibility.

In `app/test/api.test.js`, in the test named `asset links carry the current version, so a cached copy cannot win`, replace:

```js
assert.ok(refs.length >= 2, `${page} links fewer assets than expected`);
```

with:

```js
// One is enough: the welcome page links the stylesheet and no script.
// What matters is that every link a page does carry is stamped.
assert.ok(refs.length >= 1, `${page} links no assets at all`);
```

and add `mitarbeiter.html` to that test's page list while removing nothing, so it reads:

```js
const pages = [
  "index.html",
  "mitarbeiter.html",
  "jobs.html",
  "abteilungen.html",
  "organigramm.html",
  "report.html",
];
```

- [ ] **Step 4: Run the tests**

```bash
cd /Users/mkoellges/repos/gitlab/she-ag/tools/kind/customer/app
GITOPS_REPO=../../gitops npm test
```

Expected: everything passes, and the asset version test now covers six pages.

- [ ] **Step 4: Run the container test**

```bash
npm run test:container
```

Expected: the final PASS line. A page missing from the image shows up here.

- [ ] **Step 5: Point staging at 3.2.0**

In `k8s/overlay/staging/kustomization.yaml`:

```yaml
images:
  - name: mkoellges/example
    newTag: 3.2.0
```

Verify that only staging moved:

```bash
cd /Users/mkoellges/repos/gitlab/she-ag/tools/kind/customer
for ov in dev staging production; do
  printf '  %-12s %s\n' "$ov" "$(docker run --rm -v "$PWD":/w -w /w \
    registry.k8s.io/kustomize/kustomize:v5.4.3 build k8s/overlay/$ov \
    | grep -m1 'image:' | sed 's/.*image: //')"
done
```

Expected: `dev` on 1.31, `staging` on 3.2.0, `production` on 3.0.0.

- [ ] **Step 6: Update the README**

Replace the Pages list with:

```markdown
## Pages

- `index.html` the welcome page, photograph and title
- `mitarbeiter.html` staff, master data and pay in one form
- `jobs.html` positions with their salary band
- `abteilungen.html` departments
- `organigramm.html` who sits in which department, grouped by level
- `report.html` charts by department and by position, plus totals

Only the welcome page shows the photograph. The working pages use a flat
`#485868`, which is the tone covering most of that photograph, measured rather
than picked. It was in the way when reading tables and charts.
```

And in the Deployment section, change the tag sentence to name 3.2.0 instead of 3.1.0.

Then check:

```bash
grep -n '[—–“”]' README.md || echo "sauber"
```

- [ ] **Step 7: Hand the build and the commits to the user**

```bash
cd /Users/mkoellges/repos/gitlab/she-ag/tools/kind/customer/app
./build-image.sh mkoellges/example:3.2.0

cd ..
git add app/ k8s/overlay/staging/kustomization.yaml README.md docs/superpowers/
git commit -m "feat(app): welcome page and flat background, release 3.2.0 to staging"
git push
```

Image first, then the commit: otherwise the pods sit in `ImagePullBackOff` until the push lands.

After the sync, `https://test.koellgma.de/` with `Cmd+Shift+R` the first time.

---

## Rollback

One line: `newTag: 3.1.0` in the staging overlay, commit, sync. Nothing else has to be undone. No database was touched, and the old `index.html` staff page comes back with the image.
