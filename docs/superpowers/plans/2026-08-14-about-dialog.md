# About dialog Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An About button at the right of the navigation that opens a small window over the page, naming the author and the version and build details.

**Architecture:** `/api/meta` grows the fields, sourced from `package.json` at startup and from build arguments baked into the image. The dialog is a `<button>` plus a shared `about.js` on all six pages, so the navigation link tests stay untouched. The container test builds with known build arguments and checks they arrive, which proves the chain from build script to dialog.

**Tech Stack:** Node 26, Express 5, vanilla JavaScript, Docker build arguments.

## Global Constraints

- Spec: `docs/superpowers/specs/2026-08-14-about-dialog-design.md`. Approved.
- Author line reads exactly **Manfred Köllges**.
- Build fields fall back to the literal string **`unbekannt`** when the image was built without the arguments. Never an empty string, never a guess.
- About is a `<button>`, never an `<a href="#">`. The navigation test counts links to pages and checks each resolves to a file; a seventh pseudo-link would break it or force it to accept non-pages.
- The dialog closes on a click outside, on Escape and on its close button. Focus moves in on open and back to the About button on close.
- The dialog panel uses `#1a1a19`, the surface already validated for the chart panels. No new colour is introduced.
- `/api/meta` must not touch the database. The welcome page loads `about.js` and must stay free of database calls.
- **Staging only.** `package.json` and image tag both **3.2.1**, staging overlay pinned to it. Production stays on 3.2.0. Do not touch `k8s/overlay/production/` or `k8s/overlay/dev/`.
- No database change, no schema change, nothing under `k8s/database/`.
- Asset links carry `?v=<package.json version>`; a test enforces it.
- **Project rule:** the user runs all `git` commits/pushes, all cluster commands, and the image build and push.

---

## File structure

- `app/server.js`: `/api/meta` gains the fields. It reads `package.json` once at module load, not per request.
- `app/public/about.js`: builds the dialog, wires the three ways to close it, fills it from `/api/meta`. Its own file because it runs on all six pages, including the welcome page, which has no other script.
- `app/public/style.css`: the nav button, the backdrop and the panel.
- `app/public/*.html`: the button in the navigation and the script tag, six files.
- `app/Dockerfile`: two `ARG`s and two `ENV`s.
- `app/build-image.sh`: passes the two build arguments.
- `app/test/api.test.js` and `app/test/pages.test.js`: the checks.
- `app/test/container.sh`: builds with known values and verifies they arrive.

---

### Task 1: `/api/meta` carries version and build details

**Files:**

- Modify: `app/server.js`, `app/test/api.test.js`

**Interfaces:**

- Produces: `GET /api/meta` returning `{stage, hostname, version, commit, buildDate, node}`. All strings. `commit` and `buildDate` are `unbekannt` when the build arguments were not set. Task 2 reads exactly these names.

- [ ] **Step 1: Write the failing test**

Append to `app/test/api.test.js`:

```js
test("meta carries the version and the build details", async () => {
  const { readFile } = await import("node:fs/promises");
  const pkg = JSON.parse(
    await readFile(new URL("../package.json", import.meta.url)),
  );

  const body = await (await fetch(`${base}/api/meta`)).json();
  assert.equal(body.version, pkg.version);
  assert.equal(body.node, process.version);

  // Nothing sets the build arguments in a local test run, so both fields have to
  // say so. An empty string here would show as a blank line in the dialog, which
  // reads like a bug rather than like a plain build.
  assert.equal(body.commit, "unbekannt");
  assert.equal(body.buildDate, "unbekannt");

  // The header still needs what it always needed.
  assert.equal(body.stage, "TEST");
  assert.ok(body.hostname.length > 0);
});

test("meta answers without touching the database", async () => {
  // The welcome page loads about.js and nothing else. If meta ever grew a query,
  // that page would start failing whenever the database is down, which is
  // exactly what it must not do.
  const before = await (await fetch(`${base}/api/meta`)).json();
  assert.ok(before.version);
  const text = await (
    await import("node:fs/promises")
  ).readFile(new URL("../server.js", import.meta.url), "utf8");
  const metaBlock = text.slice(
    text.indexOf("app.get('/api/meta'"),
    text.indexOf("app.use('/api/abteilung'"),
  );
  assert.ok(
    !metaBlock.includes("q("),
    "the meta handler queries the database, which the welcome page cannot afford",
  );
});
```

- [ ] **Step 2: Run to verify they fail**

```bash
cd /Users/mkoellges/repos/gitlab/she-ag/tools/kind/customer/app
npm test
```

Expected: the first fails on `body.version` being undefined. The second passes already; that is fine, it is a guard against a future change rather than a driver for this one.

- [ ] **Step 3: Extend the handler**

In `app/server.js`, add the read near the top, after the existing imports:

```js
import { readFileSync } from "node:fs";

// Read once at load, not per request. The file cannot change under a running
// container.
const pkg = JSON.parse(
  readFileSync(new URL("./package.json", import.meta.url)),
);
```

Then replace the meta handler:

```js
// Stage and pod name. This display is the original purpose of the example-app
// and every page keeps showing it. The build details ride along, so the About
// dialog needs no second request.
//
// No database call in here on purpose: the welcome page loads about.js and
// nothing else, and it must not depend on the database being up.
app.get("/api/meta", (_req, res) => {
  res.json({
    stage: process.env.STAGE ?? "UNKNOWN",
    hostname: hostname(),
    version: pkg.version,
    // Set as build arguments in the Dockerfile. A plain docker build leaves
    // them unset, and then the dialog says so rather than showing a blank.
    commit: process.env.GIT_COMMIT || "unbekannt",
    buildDate: process.env.BUILD_DATE || "unbekannt",
    node: process.version,
  });
});
```

- [ ] **Step 4: Run to verify they pass**

```bash
cd app && npm test
```

Expected: all tests pass.

- [ ] **Step 5: Commit**

```bash
git add app/server.js app/test/api.test.js
git commit -m "feat(api): report version and build details from meta"
```

---

### Task 2: The dialog

**Files:**

- Create: `app/public/about.js`
- Modify: `app/public/style.css`, all six `app/public/*.html`, `app/test/pages.test.js`

**Interfaces:**

- Consumes: `/api/meta` from Task 1, by the field names listed there.
- Produces: a `<button id="about-open">` in every navigation and `about.js` loaded on every page. Task 3 stamps its script tag with the version.

- [ ] **Step 1: Write the failing test**

Append to `app/test/pages.test.js`:

```js
// About is a button, not a link. The navigation tests above count links to pages
// and check each target exists; a seventh entry with href="#" would either break
// them or force them to accept targets that are not pages.
test("every page carries the About button and loads about.js", async () => {
  for (const p of PAGES) {
    const source = await html(p.file);
    assert.match(
      source,
      /<button[^>]*id="about-open"[^>]*>About<\/button>/,
      `${p.file} has no About button`,
    );
    assert.match(
      source,
      /<script src="about\.js(\?v=[^"]*)?"><\/script>/,
      `${p.file} does not load about.js`,
    );
    assert.ok(
      !source.includes('href="#"'),
      `${p.file} has a placeholder link, which the navigation tests cannot check`,
    );
  }
});
```

- [ ] **Step 2: Run to verify it fails**

```bash
cd app && npm test
```

Expected: it fails on the first page, no About button.

- [ ] **Step 3: Write the dialog**

Create `app/public/about.js`:

```js
// The About window. Loaded on all six pages, the welcome page included, which is
// why it fetches /api/meta itself rather than relying on a page script: the
// welcome page has none.
//
// /api/meta touches no database, so this stays harmless there.

function esc(v) {
  return String(v).replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
}

const ROWS = [
  ["Version", "version"],
  ["Commit", "commit"],
  ["Gebaut", "buildDate"],
  ["Node", "node"],
  ["Stage", "stage"],
  ["Pod", "hostname"],
];

let backdrop = null;
let opener = null;

function close() {
  if (!backdrop) return;
  backdrop.remove();
  backdrop = null;
  document.removeEventListener("keydown", onKey);
  if (opener) opener.focus();
}

function onKey(e) {
  if (e.key === "Escape") close();
}

async function open(button) {
  if (backdrop) return;
  opener = button;

  let meta;
  try {
    const r = await fetch("/api/meta");
    if (!r.ok) throw new Error(`meta antwortete ${r.status}`);
    meta = await r.json();
  } catch (err) {
    meta = {
      version: "unbekannt",
      commit: "unbekannt",
      buildDate: "unbekannt",
      node: "unbekannt",
      stage: "unbekannt",
      hostname: err.message,
    };
  }

  const rows = ROWS.map(
    ([label, key]) =>
      `<div class="about-k">${esc(label)}</div>` +
      `<div class="about-v">${esc(meta[key] ?? "unbekannt")}</div>`,
  ).join("");

  backdrop = document.createElement("div");
  backdrop.className = "about-backdrop";
  backdrop.innerHTML = `
    <div class="about-panel" role="dialog" aria-modal="true" aria-label="About Personally">
      <h2 class="about-title">Personally</h2>
      <div class="about-author">Autor <span>Manfred Köllges</span></div>
      <div class="about-grid">${rows}</div>
      <button class="act about-close" type="button">Schließen</button>
    </div>`;

  // A click on the backdrop closes; a click inside the panel must not.
  backdrop.addEventListener("click", (e) => {
    if (e.target === backdrop) close();
  });
  backdrop.querySelector(".about-close").addEventListener("click", close);
  document.addEventListener("keydown", onKey);
  document.body.appendChild(backdrop);
  backdrop.querySelector(".about-close").focus();
}

document
  .querySelector("#about-open")
  ?.addEventListener("click", (e) => open(e.currentTarget));
```

- [ ] **Step 4: Style it**

Append to `app/public/style.css`:

```css
/* --- About ----------------------------------------------------------------
   The trigger is a button, because it opens a window instead of navigating.
   These rules make it sit in the navigation like the links beside it. */
.navbar ul li button.about-nav {
  font-size: 20px;
  font-family: "Roboto", sans-serif;
  color: white;
  background: none;
  border: none;
  padding: 6px 13px;
  cursor: pointer;
  transition: 0.4s;
  line-height: 80px;
}
.navbar ul li button.about-nav:hover {
  background: red;
  border-radius: 2px;
}

.about-backdrop {
  position: fixed;
  inset: 0;
  z-index: 20;
  background: rgba(0, 0, 0, 0.6);
  display: flex;
  align-items: center;
  justify-content: center;
}
/* Same surface as the chart panels, which was validated for contrast. */
.about-panel {
  background: #1a1a19;
  border: 1px solid rgba(255, 255, 255, 0.16);
  border-radius: 6px;
  padding: 26px 30px 24px;
  min-width: 340px;
  max-width: 90vw;
  font-family: "Roboto", sans-serif;
  color: #f2f2f2;
  box-shadow: 0 18px 50px rgba(0, 0, 0, 0.55);
}
.about-title {
  font-size: 26px;
  margin-bottom: 2px;
}
.about-author {
  font-size: 14px;
  color: #c3c2b7;
  margin-bottom: 18px;
}
.about-author span {
  color: #f2f2f2;
  font-weight: 700;
}
.about-grid {
  display: grid;
  grid-template-columns: auto 1fr;
  gap: 6px 18px;
  font-size: 14px;
  margin-bottom: 22px;
}
.about-k {
  color: #c3c2b7;
}
.about-v {
  font-variant-numeric: tabular-nums;
  word-break: break-all;
}
```

- [ ] **Step 5: Put the button and the script on all six pages**

```bash
cd /Users/mkoellges/repos/gitlab/she-ag/tools/kind/customer/app/public
python3 - <<'PYEOF'
import pathlib, re
BTN = '        <li><button class="about-nav" id="about-open" type="button">About</button></li>\n'
for f in ['index.html','mitarbeiter.html','jobs.html','abteilungen.html',
          'organigramm.html','report.html']:
    p = pathlib.Path(f); s = p.read_text()
    if 'about-open' not in s:
        s = re.sub(r'(\n      </ul>)', '\n' + BTN.rstrip('\n') + r'\1', s, count=1)
    if 'about.js' not in s:
        s = s.replace('</body>', '  <script src="about.js"></script>\n</body>', 1)
    p.write_text(s)
    print(f'  {f}: Knopf={"about-open" in s}, Skript={"about.js" in s}')
PYEOF
```

- [ ] **Step 6: Run to verify it passes**

```bash
cd .. && npm test
```

Expected: all tests pass, the navigation link tests among them, unchanged.

- [ ] **Step 7: Look at it in a browser**

```bash
cd /Users/mkoellges/repos/gitlab/she-ag/tools/kind/customer/app
set -a; source test/db.sh; set +a
export STAGE=LOCAL PORT=8080
db_up && node server.js &
sleep 1
open http://127.0.0.1:8080/
```

Check:

- About sits at the right end of the navigation on every page and looks like the links beside it.
- It opens the window over the page, the background dims.
- Author reads Manfred Köllges. Version reads 3.2.0 for now, Commit and Gebaut read `unbekannt`, Stage reads LOCAL.
- It closes on the close button, on a click on the dark area, and on Escape.
- After closing, the About button has the focus ring.
- On the welcome page it works too, which is the page without any other script.

Then `kill %1` and `db_down`.

- [ ] **Step 8: Commit**

```bash
git add app/public/ app/test/pages.test.js
git commit -m "feat(app): add the About window"
```

---

### Task 3: Build details into the image, and 3.2.1 to staging

**Files:**

- Modify: `app/Dockerfile`, `app/build-image.sh`, `app/test/container.sh`
- Modify: `app/package.json`, `app/public/*.html`, `k8s/overlay/staging/kustomization.yaml`, `README.md`

**Interfaces:**

- Consumes: the `GIT_COMMIT` and `BUILD_DATE` environment variables read in Task 1.

- [ ] **Step 1: Take the arguments in the Dockerfile**

In `app/Dockerfile`, insert directly **after** the `COPY . .` line and before `USER node`:

```dockerfile
# Passed by build-image.sh. Left unset by a plain docker build, and then the
# About window says unbekannt rather than showing a blank line.
#
# Declared here, after the dependency layer, on purpose: these change on every
# build, and in front of `RUN npm ci` they would invalidate that cache each time.
ARG GIT_COMMIT=""
ARG BUILD_DATE=""
ENV GIT_COMMIT=$GIT_COMMIT
ENV BUILD_DATE=$BUILD_DATE
```

Check the order afterwards; `ARG` has to precede the `ENV` that reads it, and both have to sit behind `RUN npm ci`:

```bash
grep -n "RUN npm ci\|^ARG\|^ENV\|^COPY\|^USER" app/Dockerfile
```

Expected: `RUN npm ci` before the two `ARG` lines, and `USER node` after the two `ENV` lines.

- [ ] **Step 2: Pass them from the build script**

In `app/build-image.sh`, replace the build line:

```bash
docker buildx build --builder "$BUILDER" --platform "$PLATFORMS" -t "$TAG" --push .
```

with:

```bash
# Recorded in the image so the About window can name the exact build. The commit
# gains a -dirty suffix when the tree has uncommitted changes, because an image
# built from a dirty tree does not correspond to any commit.
COMMIT=$(git rev-parse --short HEAD 2>/dev/null || echo unbekannt)
git diff --quiet 2>/dev/null || COMMIT="$COMMIT-dirty"
BUILT=$(date -u +'%Y-%m-%d %H:%M UTC')
echo "commit $COMMIT, gebaut $BUILT"

docker buildx build --builder "$BUILDER" --platform "$PLATFORMS" \
  --build-arg GIT_COMMIT="$COMMIT" --build-arg BUILD_DATE="$BUILT" \
  -t "$TAG" --push .
```

- [ ] **Step 3: Have the container test prove the chain**

In `app/test/container.sh`, replace the build line:

```bash
docker build -t "$IMAGE" . >/dev/null || fail "docker build failed"
```

with:

```bash
# Known values, so the check below proves the whole chain: build argument,
# Dockerfile, environment variable, API, and on to the dialog. Testing that
# "some string" arrives would prove nothing.
TEST_COMMIT="c0ffee1"
TEST_BUILT="2026-01-02 03:04 UTC"
docker build -t "$IMAGE" \
  --build-arg GIT_COMMIT="$TEST_COMMIT" \
  --build-arg BUILD_DATE="$TEST_BUILT" . >/dev/null || fail "docker build failed"
```

and after the existing meta check, add:

```bash
echo "--- meta reports the build details baked into the image ---"
meta=$(curl -sf http://127.0.0.1:18080/api/meta)
echo "$meta" | grep -q "\"commit\":\"$TEST_COMMIT\"" \
  || fail "meta did not report the commit from the build argument: $meta"
echo "$meta" | grep -q '"buildDate":"2026-01-02 03:04 UTC"' \
  || fail "meta did not report the build date from the build argument: $meta"
echo "$meta" | grep -q '"version":"3.2.1"' \
  || fail "meta did not report version 3.2.1: $meta"

echo "--- the About script is served ---"
curl -sf -o /dev/null http://127.0.0.1:18080/about.js || fail "about.js was not served"
```

- [ ] **Step 4: Bump the version and restamp**

```bash
cd /Users/mkoellges/repos/gitlab/she-ag/tools/kind/customer/app
node -e "
  const fs=require('fs'); const p=JSON.parse(fs.readFileSync('package.json'));
  p.version='3.2.1'; fs.writeFileSync('package.json', JSON.stringify(p,null,2)+'\n');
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
    s = re.sub(r'src="(app|charts|organigramm|about)\.js(\?v=[^"]*)?"',
               rf'src="\1.js?v={ver}"', s)
    p.write_text(s)
    print(f"  {f:20s} " + ", ".join(re.findall(r'(?:href|src)="([^"]*\?v=[^"]*)"', s)))
PYEOF
```

- [ ] **Step 5: Run both test suites**

```bash
cd /Users/mkoellges/repos/gitlab/she-ag/tools/kind/customer/app
npm test
npm run test:container
```

Expected: all unit tests pass, and the container test ends in its PASS line having checked `c0ffee1` and the fixed build date.

- [ ] **Step 6: Point staging at 3.2.1**

In `k8s/overlay/staging/kustomization.yaml`, set `newTag: 3.2.1`. Then verify only staging moved:

```bash
cd /Users/mkoellges/repos/gitlab/she-ag/tools/kind/customer
for ov in dev staging production; do
  printf '  %-12s %s\n' "$ov" "$(docker run --rm -v "$PWD":/w -w /w \
    registry.k8s.io/kustomize/kustomize:v5.4.3 build k8s/overlay/$ov \
    | grep -m1 'image:' | sed 's/.*image: //')"
done
```

Expected: `dev` on 1.31, `staging` on 3.2.1, `production` on 3.2.0.

- [ ] **Step 7: Update the README**

Under Pages, after the list, add:

```markdown
Every page carries an About button at the right of the navigation. It opens a
window naming the author and the version, the commit and the build time, plus the
Node version, the stage and the pod. The commit and the build time are baked into
the image by `build-image.sh`; an image built without them says `unbekannt`.
```

And in the Deployment paragraph, change the tag sentence to name 3.2.1 for staging and 3.2.0 for production.

Then:

```bash
grep -n '[—–“”]' README.md || echo "sauber"
```

- [ ] **Step 8: Hand the build and the commits to the user**

```bash
cd /Users/mkoellges/repos/gitlab/she-ag/tools/kind/customer/app
./build-image.sh mkoellges/example:3.2.1
```

It now prints the commit and the build time it recorded. Check that the commit matches `git rev-parse --short HEAD` and carries no `-dirty` suffix; if it does, commit first and build again, otherwise the About window will name a build that matches no commit.

```bash
cd ..
git add app/ k8s/overlay/staging/kustomization.yaml README.md docs/superpowers/
git commit -m "feat(app): add the About window, release 3.2.1 to staging"
git push
```

After the sync, open `https://test.koellgma.de/` with `Cmd+Shift+R` and check the About window names the commit you just pushed.

---

## Rollback

`newTag: 3.2.0` in the staging overlay, commit, sync. The change is additive: a new endpoint field, a new script, a new button. Nothing else has to be undone and the database was not touched.
