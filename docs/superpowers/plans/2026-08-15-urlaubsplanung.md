# Urlaubsplanung Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give the example-app vacation planning: how many days a person gets per year, when they took or planned them, how many are left, with a maintenance page and a year timeline on the report page.

**Architecture:** Two new tables (`urlaubsanspruch`, `urlaub`) in the schema ConfigMap, two CRUD routers plus two stats variants in Express, a new `urlaub.html` driven by the existing generic maintenance code in `app.js` after that file learns to mount more than one resource per page, and a hand written inline SVG timeline in `charts.js`. Day counts and remaining balances are always computed in Postgres, never stored.

**Tech Stack:** Node 26 ESM, Express 5, pg 8, PostgreSQL 16.3, vanilla browser JS with no build step and no CDN, kustomize manifests applied by ArgoCD.

**Spec:** `docs/superpowers/specs/2026-08-15-urlaubsplanung-design.md`

## Global Constraints

- Version goes from `3.2.1` to `3.3.0`. That value appears in `app/package.json` and in every `?v=` query string on every page in `app/public/*.html`. All of them move together.
- No build step, no bundler, no CDN. Browser code is plain ES5-compatible-enough script files loaded with `<script src>`. Nothing may be fetched from outside the cluster.
- All user-facing strings are German. All identifiers, comments and commit messages are English, matching the existing files.
- Chart surface is `#1a1a19`. Taken vacation is `#e66767` (the existing `--accent`), approved and planned vacation is `#b05a5a`. These two were validated together as an ordinal ramp; do not substitute other values.
- Day counting is Monday to Friday. Public holidays are never deducted.
- A vacation period lies inside one calendar year. `bis >= von`.
- Both `geplant` and `genehmigt` count against the balance, the same as `genommen`.
- Numbers that can be derived are derived. No column stores a day count or a remaining balance.
- Tests run with `cd app && npm test`. That needs Docker and `yq` on PATH and starts its own throwaway PostgreSQL on host port 55433. It never touches the kind cluster.
- **Commits are run by the user, not by the agent.** Each task ends with the exact command to hand over. Do not run `git commit` or `git push`.

---

## File structure

| File | Responsibility |
| --- | --- |
| `k8s/database/staging/schema-configmap.yaml` | schema and seed, source of truth |
| `k8s/database/production/schema-configmap.yaml` | same SQL, different database and ConfigMap name |
| `k8s/database/{staging,production}/seed-job.yaml` | the `GRANT` the app runs on |
| `app/test/db.sh` | mirrors that grant for the test database, asserts seeded row counts |
| `app/routes/urlaubsanspruch.js` | CRUD for the yearly entitlement |
| `app/routes/urlaub.js` | CRUD for the periods, owns the overlap and year rules |
| `app/routes/stats.js` | gains `by=urlaub` and `by=urlaub-gesamt` |
| `app/server.js` | mounts the two new routers |
| `app/public/app.js` | generic maintenance code, gains `mount(root, resource)` |
| `app/public/urlaub.html` | the maintenance page, two mounted blocks |
| `app/public/charts.js` | gains the timeline |
| `app/public/report.html` | gains the timeline block and the year selector |
| `app/public/style.css` | timeline classes and the dim accent token |
| `app/test/api.test.js` | API tests |
| `app/test/pages.test.js` | navigation and page wiring tests |

---

### Task 1: Schema, seed data and grants

**Files:**
- Modify: `k8s/database/staging/schema-configmap.yaml` (append after the `gehalt` INSERT, at the end of the file)
- Modify: `k8s/database/production/schema-configmap.yaml` (same append)
- Modify: `k8s/database/staging/seed-job.yaml:~100` (the `GRANT` statement and the row count echoes)
- Modify: `k8s/database/production/seed-job.yaml` (same)
- Modify: `app/test/db.sh:86` (grant) and `app/test/db.sh:90-97` (row count assertion)
- Scratch: `gen-seed.mjs`, run once to produce the seed rows, not committed

**Interfaces:**
- Consumes: nothing.
- Produces: tables `urlaubsanspruch(anspruch_id, pers_id, jahr, tage_anspruch, tage_uebertrag)` and `urlaub(urlaub_id, pers_id, von, bis, status)`, seeded with 60 and 180 rows. Every later task reads these names.

- [ ] **Step 1: Extend the row count assertion in `app/test/db.sh` so it fails**

Replace the block at the end of `db_up` (currently lines 89 to 97):

```bash
  # Prove the schema really is there before any test relies on it.
  local counts
  counts=$(docker exec -e PGPASSWORD="$PGPASSWORD" "$DB_CT" \
    psql -h 127.0.0.1 -U example_app -d "$PGDATABASE" -tAX -c \
    "select (select count(*) from abteilung) || '|' || (select count(*) from job)
         || '|' || (select count(*) from personal) || '|' || (select count(*) from gehalt)
         || '|' || (select count(*) from urlaubsanspruch) || '|' || (select count(*) from urlaub)") \
    || { _die "could not read the seeded data as example_app"; return 1; }
  [ "$counts" = "5|4|30|30|60|180" ] \
    || { _die "seeded row counts are '$counts', expected 5|4|30|30|60|180"; return 1; }
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `cd app && npm test`
Expected: FAIL during `db_up` with `db.sh: could not read the seeded data as example_app`. The underlying psql error is `relation "urlaubsanspruch" does not exist`. No test file runs at all.

- [ ] **Step 3: Write the seed generator to the scratch directory**

The seed rows are literal `VALUES` in the ConfigMap, like every other table in that file. They are produced once by this generator so the numbers are consistent rather than invented row by row. Save it outside the repository, run it, paste its output, then discard it. It is reproduced here so the rules behind the data stay readable.

Save as `gen-seed.mjs` in a scratch directory:

```javascript
// Generates the urlaubsanspruch and urlaub seed rows for the example-app schema.
// Deterministic: no Math.random, no Date.now, so re-running produces the
// identical output.
//
// Two invariants the generated data satisfies, both checked at the bottom:
//
//   1. A person's 2026 carry-over equals what they left over in 2025. The
//      seeded numbers explain each other instead of being three unrelated
//      piles.
//   2. Periods of one person never overlap and never cross 31 December.

const TODAY = '2026-08-15';

// pers_id, ebene. Names are only here to label the check output.
const PEOPLE = [
  [1, 1, 'Becker'], [2, 2, 'Schneider'], [3, 2, 'Fischer'], [4, 2, 'Weber'],
  [5, 3, 'Meyer'], [6, 3, 'Wagner'], [7, 3, 'Schulz'], [8, 3, 'Hoffmann'],
  [9, 3, 'Koch'], [10, 3, 'Richter'], [11, 4, 'Klein'], [12, 4, 'Wolf'],
  [13, 4, 'Neumann'], [14, 4, 'Schwarz'], [15, 4, 'Zimmermann'], [16, 4, 'Braun'],
  [17, 4, 'Krüger'], [18, 4, 'Hartmann'], [19, 4, 'Lange'], [20, 4, 'Werner'],
  [21, 4, 'Krause'], [22, 4, 'Lehmann'], [23, 4, 'Köhler'], [24, 4, 'Herrmann'],
  [25, 4, 'Walter'], [26, 4, 'König'], [27, 4, 'Mayer'], [28, 4, 'Huber'],
  [29, 4, 'Kaiser'], [30, 4, 'Fuchs'],
];

const day = 86400000;
const d = (s) => new Date(`${s}T00:00:00Z`);
const iso = (t) => new Date(t).toISOString().slice(0, 10);
const dow = (t) => new Date(t).getUTCDay(); // 0 Sun .. 6 Sat

function weekdays(vonIso, bisIso) {
  let n = 0;
  for (let t = d(vonIso).getTime(); t <= d(bisIso).getTime(); t += day) {
    if (dow(t) >= 1 && dow(t) <= 5) n += 1;
  }
  return n;
}

function mondayOnOrAfter(t) {
  while (dow(t) !== 1) t += day;
  return t;
}

// Expands a start date into a range covering exactly `len` weekdays.
function block(startT, len) {
  let von = startT;
  while (dow(von) === 0 || dow(von) === 6) von += day;
  let bis = von;
  let counted = 1;
  while (counted < len) {
    bis += day;
    if (dow(bis) >= 1 && dow(bis) <= 5) counted += 1;
  }
  return { von: iso(von), bis: iso(bis), tage: len };
}

const anspruchTage = (ebene, persId) => (ebene <= 3 ? 30 : (persId % 3 === 0 ? 28 : 30));

// Carry-over into 2026. Everyone else used their 2025 allowance up.
const CARRY_OVER = new Map([[3, 5], [7, 3], [14, 2], [19, 4], [26, 3]]);
const carry = (persId) => CARRY_OVER.get(persId) ?? 0;

// The two people who book more than they have, so the warning has a subject.
const OVERBOOKED = new Map([[6, -4], [23, -3]]);

// Days a person still has left at the end of 2026. Deterministic, 2 to 14.
function rest2026(persId) {
  if (OVERBOOKED.has(persId)) return OVERBOOKED.get(persId);
  return 2 + ((persId * 5) % 13);
}

// Even split with the remainder pushed onto the earlier blocks, then a fixed
// per-person shift so the blocks are not all the same length.
function split(total, parts, persId) {
  const base = Math.floor(total / parts);
  const out = Array.from({ length: parts }, (_, i) => base + (i < total % parts ? 1 : 0));
  const shift = 1 + (persId % 3);
  out[0] += shift;
  out[parts - 1] -= shift;
  if (out.some((n) => n < 2)) return Array.from({ length: parts }, (_, i) =>
    base + (i < total % parts ? 1 : 0));
  return out;
}

// Four windows in 2026 and two in 2025, each jittered per person so the bars do
// not line up into columns across the chart.
function starts2026(persId) {
  const jit = (weeks) => weeks * 7 * day;
  return [
    mondayOnOrAfter(d('2026-02-02').getTime() + jit(persId % 4)),
    mondayOnOrAfter(d('2026-05-04').getTime() + jit((persId * 3) % 5)),
    mondayOnOrAfter(d('2026-07-06').getTime() + jit((persId * 2) % 4)),
    // Spread wide, from late September to early December, so the planned half
    // of the year is not one solid column either.
    mondayOnOrAfter(d('2026-09-21').getTime() + jit((persId * 5) % 11)),
  ];
}

function starts2025(persId) {
  const jit = (weeks) => weeks * 7 * day;
  return [
    mondayOnOrAfter(d('2025-03-03').getTime() + jit(persId % 6)),
    mondayOnOrAfter(d('2025-08-04').getTime() + jit((persId * 3) % 8)),
  ];
}

function statusFor(bisIso, jahr) {
  if (jahr < 2026) return 'genommen';
  if (d(bisIso).getTime() < d(TODAY).getTime()) return 'genommen';
  return d(bisIso).getTime() < d('2026-11-01').getTime() ? 'genehmigt' : 'geplant';
}

const anspruch = [];
const urlaub = [];
let anspruchId = 0;
let urlaubId = 0;

for (const [persId, ebene] of PEOPLE) {
  const tage = anspruchTage(ebene, persId);

  for (const jahr of [2025, 2026]) {
    anspruchId += 1;
    anspruch.push({
      anspruch_id: anspruchId,
      pers_id: persId,
      jahr,
      tage_anspruch: tage,
      tage_uebertrag: jahr === 2026 ? carry(persId) : 0,
    });
  }

  // 2025 consumes exactly what is not carried into 2026.
  const total2025 = tage - carry(persId);
  const lens2025 = split(total2025, 2, persId);
  starts2025(persId).forEach((s, i) => {
    const b = block(s, lens2025[i]);
    urlaubId += 1;
    urlaub.push({ urlaub_id: urlaubId, pers_id: persId, ...b, status: statusFor(b.bis, 2025) });
  });

  // 2026 consumes allowance plus carry-over, minus what is left at year end.
  const total2026 = tage + carry(persId) - rest2026(persId);
  const lens2026 = split(total2026, 4, persId);
  starts2026(persId).forEach((s, i) => {
    const b = block(s, lens2026[i]);
    urlaubId += 1;
    urlaub.push({ urlaub_id: urlaubId, pers_id: persId, ...b, status: statusFor(b.bis, 2026) });
  });
}

const problems = [];

const byPerson = new Map();
for (const u of urlaub) {
  if (!byPerson.has(u.pers_id)) byPerson.set(u.pers_id, []);
  byPerson.get(u.pers_id).push(u);
}
for (const [persId, list] of byPerson) {
  const sorted = [...list].sort((a, b) => a.von.localeCompare(b.von));
  for (let i = 1; i < sorted.length; i += 1) {
    if (sorted[i].von <= sorted[i - 1].bis) {
      problems.push(`overlap pers ${persId}: ${sorted[i - 1].von}..${sorted[i - 1].bis} / ${sorted[i].von}`);
    }
  }
}

for (const u of urlaub) {
  if (u.von.slice(0, 4) !== u.bis.slice(0, 4)) problems.push(`crosses year: ${JSON.stringify(u)}`);
  if (u.bis < u.von) problems.push(`bis before von: ${JSON.stringify(u)}`);
  if (weekdays(u.von, u.bis) !== u.tage) problems.push(`weekday count off: ${JSON.stringify(u)}`);
  if (dow(d(u.von).getTime()) === 0 || dow(d(u.von).getTime()) === 6) problems.push(`starts on a weekend: ${JSON.stringify(u)}`);
  if (dow(d(u.bis).getTime()) === 0 || dow(d(u.bis).getTime()) === 6) problems.push(`ends on a weekend: ${JSON.stringify(u)}`);
}

const balance = anspruch.map((a) => {
  const verbraucht = urlaub
    .filter((u) => u.pers_id === a.pers_id && u.von.startsWith(String(a.jahr)))
    .reduce((s, u) => s + weekdays(u.von, u.bis), 0);
  return { ...a, verbraucht, rest: a.tage_anspruch + a.tage_uebertrag - verbraucht };
});

for (const [persId] of PEOPLE) {
  const b25 = balance.find((b) => b.pers_id === persId && b.jahr === 2025);
  const b26 = balance.find((b) => b.pers_id === persId && b.jahr === 2026);
  if (b25.rest !== b26.tage_uebertrag) {
    problems.push(`carry-over mismatch pers ${persId}: 2025 rest ${b25.rest}, 2026 carry ${b26.tage_uebertrag}`);
  }
  if (b26.rest !== rest2026(persId)) {
    problems.push(`rest mismatch pers ${persId}: wanted ${rest2026(persId)}, got ${b26.rest}`);
  }
}

const over = balance.filter((b) => b.jahr === 2026 && b.rest < 0);
const mix = (s) => urlaub.filter((u) => u.von.startsWith('2026') && u.status === s).length;
const pad = (v, n) => String(v).padStart(n);

console.log('-- checks --');
console.log(problems.length ? problems.join('\n') : 'no problems');
console.log(`anspruch rows: ${anspruch.length}`);
console.log(`urlaub rows:   ${urlaub.length}  (2025: ${urlaub.filter((u) => u.von.startsWith('2025')).length}, 2026: ${urlaub.filter((u) => u.von.startsWith('2026')).length})`);
console.log(`2026 status mix: genommen=${mix('genommen')} genehmigt=${mix('genehmigt')} geplant=${mix('geplant')}`);
console.log(`2026 over allowance: ${over.map((b) => `pers ${b.pers_id} (${b.rest})`).join(', ') || 'none'}`);

console.log('\n-- urlaubsanspruch VALUES --');
console.log(anspruch.map((a) =>
  `      (${pad(a.anspruch_id, 3)}, ${pad(a.pers_id, 2)}, ${a.jahr}, ${pad(a.tage_anspruch, 2)}, ${pad(a.tage_uebertrag, 1)})`
).join(',\n'));

console.log('\n-- urlaub VALUES --');
console.log(urlaub.map((u) =>
  `      (${pad(u.urlaub_id, 3)}, ${pad(u.pers_id, 2)}, '${u.von}', '${u.bis}', '${u.status}')`
).join(',\n'));
```

- [ ] **Step 4: Run the generator and confirm the expected output**

Run: `node gen-seed.mjs > seed-out.txt && head -8 seed-out.txt`

Expected, exactly:

```text
-- checks --
no problems
anspruch rows: 60
urlaub rows:   180  (2025: 60, 2026: 120)
2026 status mix: genommen=90 genehmigt=16 geplant=14
2026 over allowance: pers 6 (-4), pers 23 (-3)
```

If any line differs, stop. The generator is deterministic; a difference means it was transcribed wrongly, and the row count assertion from step 1 will not match.

Two rows to spot-check in the output, used later as test fixtures:

```text
      (  3,  1, '2026-02-09', '2026-02-18', 'genommen'),
      (  6,  1, '2026-10-26', '2026-10-28', 'genehmigt'),
```

- [ ] **Step 5: Append the schema and seed to the staging ConfigMap**

Append to the end of `k8s/database/staging/schema-configmap.yaml`, keeping the four-space indentation the rest of `init.sql` uses. Paste the two `VALUES` blocks from `seed-out.txt` where marked.

```sql

    -- Vacation entitlement, one row per person and year. anspruch_id is a
    -- surrogate: (pers_id, jahr) would identify a row perfectly well, but the
    -- generic maintenance code in app.js addresses a row by one id, and the
    -- UNIQUE below keeps the pair unique anyway.
    CREATE TABLE IF NOT EXISTS urlaubsanspruch (
      anspruch_id    integer  PRIMARY KEY,
      pers_id        integer  NOT NULL REFERENCES personal(pers_id) ON DELETE CASCADE,
      jahr           smallint NOT NULL CHECK (jahr BETWEEN 2000 AND 2100),
      tage_anspruch  smallint NOT NULL CHECK (tage_anspruch BETWEEN 0 AND 60),
      tage_uebertrag smallint NOT NULL DEFAULT 0 CHECK (tage_uebertrag BETWEEN 0 AND 30),
      UNIQUE (pers_id, jahr)
    );

    -- Vacation periods. There is deliberately no column for the number of
    -- days, for the same reason gehalt has no yearly column: a stored count can
    -- disagree with the dates it came from. Count the weekdays instead:
    --   select count(*) from generate_series(von, bis, interval '1 day') d
    --    where extract(isodow from d) < 6
    --
    -- A period lies inside one calendar year. Christmas across New Year is two
    -- rows. That keeps the yearly balance a plain sum and keeps the timeline
    -- from having to draw a bar that runs off the end of its axis.
    CREATE TABLE IF NOT EXISTS urlaub (
      urlaub_id integer     PRIMARY KEY,
      pers_id   integer     NOT NULL REFERENCES personal(pers_id) ON DELETE CASCADE,
      von       date        NOT NULL,
      bis       date        NOT NULL,
      status    varchar(10) NOT NULL CHECK (status IN ('geplant','genehmigt','genommen')),
      CHECK (bis >= von),
      CHECK (extract(year from von) = extract(year from bis))
    );

    -- Entitlement for 2025 and 2026. Levels 1 to 3 get 30 days, level 4 gets 28
    -- or 30. Five people carry days into 2026, and the amount is exactly what
    -- their 2025 periods left over, so the three numbers explain each other.
    INSERT INTO urlaubsanspruch (anspruch_id, pers_id, jahr, tage_anspruch, tage_uebertrag)
    SELECT * FROM (VALUES
    [the 60 lines from seed-out.txt between "-- urlaubsanspruch VALUES --" and the
     blank line before "-- urlaub VALUES --", pasted verbatim, indentation included]
    ) AS v (anspruch_id, pers_id, jahr, tage_anspruch, tage_uebertrag)
    WHERE NOT EXISTS (SELECT 1 FROM urlaubsanspruch);

    -- Periods. Two per person in 2025, four in 2026. Today is 15 August 2026,
    -- so 2026 periods that have ended are genommen, the nearer future is
    -- genehmigt and the rest is geplant. Wagner (6) and Köhler (23) are booked
    -- past their allowance on purpose, so the warning has something to show.
    INSERT INTO urlaub (urlaub_id, pers_id, von, bis, status)
    SELECT * FROM (VALUES
    [the 180 lines from seed-out.txt after "-- urlaub VALUES --", pasted verbatim]
    ) AS v (urlaub_id, pers_id, von, bis, status)
    WHERE NOT EXISTS (SELECT 1 FROM urlaub);
```

The `VALUES` list types `von` and `bis` as `text`, so add an explicit cast on the two date columns by writing the column list of the outer SELECT instead of `*`:

```sql
    INSERT INTO urlaub (urlaub_id, pers_id, von, bis, status)
    SELECT v.urlaub_id, v.pers_id, v.von::date, v.bis::date, v.status FROM (VALUES
    ...
```

Also update the header comment at the top of the file, which lists the tables to drop for a rebuild:

```text
    #   psql -d example-app-test -c "drop table if exists urlaub, urlaubsanspruch, gehalt, personal, job, abteilung"
```

- [ ] **Step 6: Add the grant to `app/test/db.sh`**

Replace the grant at line 86:

```bash
  docker exec -i "$DB_CT" psql -U manni -d "$PGDATABASE" -q -v ON_ERROR_STOP=1 -c \
    'GRANT SELECT, INSERT, UPDATE, DELETE ON abteilung, job, personal, gehalt, urlaubsanspruch, urlaub TO example_app' \
    || { _die "could not grant the application rights"; return 1; }
```

Update the comment above it from "four tables" to "six tables".

- [ ] **Step 7: Run the tests to verify they pass**

Run: `cd app && npm test`
Expected: `db_up` completes, the row count assertion passes, and every existing test in `api.test.js` and `pages.test.js` passes unchanged.

- [ ] **Step 8: Mirror the SQL into the production ConfigMap**

Copy the same block into `k8s/database/production/schema-configmap.yaml`, adjusting only the database name in the header comment (`example-app-prod`).

Verify the two files still differ only in the four known places:

Run: `diff k8s/database/staging/schema-configmap.yaml k8s/database/production/schema-configmap.yaml`
Expected: four hunks, all of them the `example-app-test` versus `example-app-prod` and `example-app-test-schema` versus `example-app-prod-schema` naming. No SQL differences.

- [ ] **Step 9: Add the grant and the row echoes to both seed jobs**

In `k8s/database/staging/seed-job.yaml` and `k8s/database/production/seed-job.yaml`, replace the grant:

```yaml
              psql -q -v ON_ERROR_STOP=1 -c \
                "GRANT SELECT, INSERT, UPDATE, DELETE
                    ON abteilung, job, personal, gehalt, urlaubsanspruch, urlaub
                    TO $APP_ROLE"
              echo "granted DML on six tables to $APP_ROLE"
```

and extend the echoes below it:

```yaml
              echo "abteilung:       $(psql -qtAXc 'select count(*) from abteilung') rows"
              echo "job:             $(psql -qtAXc 'select count(*) from job') rows"
              echo "personal:        $(psql -qtAXc 'select count(*) from personal') rows"
              echo "gehalt:          $(psql -qtAXc 'select count(*) from gehalt') rows"
              echo "urlaubsanspruch: $(psql -qtAXc 'select count(*) from urlaubsanspruch') rows"
              echo "urlaub:          $(psql -qtAXc 'select count(*) from urlaub') rows"
```

Also update the comment near the top of both files that says "all four tables have to belong to manni" to say six.

- [ ] **Step 10: Hand the commit to the user**

```bash
git add k8s/database app/test/db.sh
git commit -m "feat(db): add urlaubsanspruch and urlaub tables with seed data"
```

---

### Task 2: `/api/urlaubsanspruch`

**Files:**
- Create: `app/routes/urlaubsanspruch.js`
- Modify: `app/server.js:10` (import) and `app/server.js:55` (mount)
- Test: `app/test/api.test.js` (append a new section)

**Interfaces:**
- Consumes: tables from Task 1.
- Produces: `GET /api/urlaubsanspruch` optionally filtered by `?jahr=`, plus POST, PUT and DELETE. A row is `{ anspruch_id, pers_id, name, vorname, abteilung, jahr, tage_anspruch, tage_uebertrag, verbraucht, rest }`, all numbers as JSON numbers.

- [ ] **Step 1: Write the failing tests**

Append to `app/test/api.test.js`:

```javascript
// --- urlaubsanspruch ---------------------------------------------------------

test('urlaubsanspruch lists both seeded years with names and a computed rest', async () => {
  const rows = await (await fetch(`${base}/api/urlaubsanspruch`)).json();
  assert.equal(rows.length, 60);
  // Anna Becker, level 1, 30 days in 2026, nothing carried over.
  const anna = rows.find((r) => r.pers_id === 1 && r.jahr === 2026);
  assert.equal(anna.name, 'Becker');
  assert.equal(anna.vorname, 'Anna');
  assert.equal(anna.abteilung, 'Geschäftsführung');
  assert.equal(anna.tage_anspruch, 30);
  assert.equal(anna.tage_uebertrag, 0);
  assert.equal(anna.rest, anna.tage_anspruch + anna.tage_uebertrag - anna.verbraucht);
});

test('urlaubsanspruch filters by year', async () => {
  const rows = await (await fetch(`${base}/api/urlaubsanspruch?jahr=2026`)).json();
  assert.equal(rows.length, 30);
  assert.ok(rows.every((r) => r.jahr === 2026));
});

// The carry-over is not decoration: what a person left in 2025 is what they
// start 2026 with. If the seed ever drifts, this is what says so.
test('the 2026 carry-over equals what 2025 left over', async () => {
  const rows = await (await fetch(`${base}/api/urlaubsanspruch`)).json();
  for (const persId of [3, 7, 14, 19, 26, 1, 30]) {
    const y25 = rows.find((r) => r.pers_id === persId && r.jahr === 2025);
    const y26 = rows.find((r) => r.pers_id === persId && r.jahr === 2026);
    assert.equal(y26.tage_uebertrag, y25.rest, `pers ${persId}`);
  }
});

test('urlaubsanspruch round trips through create, update and delete', async () => {
  const created = await (await fetch(`${base}/api/urlaubsanspruch`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ pers_id: 1, jahr: 2027, tage_anspruch: 32, tage_uebertrag: 4 }),
  })).json();
  assert.equal(created.jahr, 2027);
  assert.equal(created.tage_anspruch, 32);
  // Nothing booked in 2027, so the whole allowance is still there.
  assert.equal(created.rest, 36);

  const updated = await (await fetch(`${base}/api/urlaubsanspruch/${created.anspruch_id}`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ pers_id: 1, jahr: 2027, tage_anspruch: 33, tage_uebertrag: 0 }),
  })).json();
  assert.equal(updated.tage_anspruch, 33);
  assert.equal(updated.rest, 33);

  const gone = await fetch(`${base}/api/urlaubsanspruch/${created.anspruch_id}`, { method: 'DELETE' });
  assert.equal(gone.status, 204);
  const missing = await fetch(`${base}/api/urlaubsanspruch/${created.anspruch_id}`, { method: 'DELETE' });
  assert.equal(missing.status, 404);
});

test('a second entitlement for the same person and year is refused', async () => {
  const res = await fetch(`${base}/api/urlaubsanspruch`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ pers_id: 1, jahr: 2026, tage_anspruch: 30, tage_uebertrag: 0 }),
  });
  assert.equal(res.status, 409);
  assert.match((await res.json()).error, /bereits/);
});

test('an entitlement outside the allowed range is refused', async () => {
  const res = await fetch(`${base}/api/urlaubsanspruch`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ pers_id: 1, jahr: 2028, tage_anspruch: 99, tage_uebertrag: 0 }),
  });
  assert.equal(res.status, 400);
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `cd app && npm test`
Expected: the six new tests FAIL. The list request answers 404 from the static handler, so `await res.json()` throws `Unexpected token`, or `rows.length` is undefined. The existing tests still pass.

- [ ] **Step 3: Write the router**

Create `app/routes/urlaubsanspruch.js`:

```javascript
import { Router } from 'express';
import { q, tx } from '../db.js';
import { sendError } from '../errors.js';

const router = Router();

// verbraucht is summed from the periods rather than stored, the same way the
// yearly salary is multiplied out rather than kept in a column. The inner
// lateral counts weekdays; the outer one adds them up for the year.
//
// coalesce around the sum, because a person with an entitlement and no periods
// has consumed nothing, and sum() over no rows is null, not zero.
const SELECT_ONE = `
  select ua.anspruch_id, ua.pers_id, p.name, p.vorname,
         a.bezeichnung as abteilung,
         ua.jahr, ua.tage_anspruch, ua.tage_uebertrag,
         coalesce(v.verbraucht, 0) as verbraucht,
         ua.tage_anspruch + ua.tage_uebertrag - coalesce(v.verbraucht, 0) as rest
    from urlaubsanspruch ua
    join personal p on p.pers_id = ua.pers_id
    join abteilung a on a.abt_id = p.abteilung_id
    left join lateral (
      select sum(w.werktage)::int as verbraucht
        from urlaub u
        cross join lateral (
          select count(*)::int as werktage
            from generate_series(u.von, u.bis, interval '1 day') g
           where extract(isodow from g) < 6
        ) w
       where u.pers_id = ua.pers_id
         and extract(year from u.von) = ua.jahr
    ) v on true`;

const FIELDS = ['pers_id', 'jahr', 'tage_anspruch', 'tage_uebertrag'];

router.get('/', async (req, res) => {
  const jahr = req.query.jahr;
  try {
    const where = jahr ? ' where ua.jahr = $1' : '';
    res.json(await q(
      `${SELECT_ONE}${where} order by ua.jahr desc, p.name, p.vorname`,
      jahr ? [jahr] : []));
  } catch (err) {
    sendError(res, err);
  }
});

router.post('/', async (req, res) => {
  const b = req.body ?? {};
  try {
    const id = await tx(async (c) => {
      // No sequence behind anspruch_id, the seed writes fixed values. Reading
      // the maximum inside the transaction keeps two inserts off one number.
      const { rows: [next] } = await c.query(
        'select coalesce(max(anspruch_id), 0) + 1 as id from urlaubsanspruch');
      await c.query(
        `insert into urlaubsanspruch (anspruch_id, ${FIELDS.join(', ')})
         values ($1, $2, $3, $4, $5)`,
        [next.id, ...FIELDS.map((f) => b[f])]);
      return next.id;
    });
    const [row] = await q(`${SELECT_ONE} where ua.anspruch_id = $1`, [id]);
    res.status(201).json(row);
  } catch (err) {
    // The UNIQUE on (pers_id, jahr) is the real gate. The generic message for
    // 23505 says nothing about which pair collided, so name it here.
    if (err.code === '23505') {
      return sendError(res, err,
        `Für diesen Mitarbeiter gibt es bereits einen Anspruch für ${b.jahr}.`);
    }
    sendError(res, err);
  }
});

router.put('/:id', async (req, res) => {
  const b = req.body ?? {};
  try {
    const rows = await q(
      `update urlaubsanspruch
          set pers_id = $2, jahr = $3, tage_anspruch = $4, tage_uebertrag = $5
        where anspruch_id = $1
       returning anspruch_id`,
      [req.params.id, ...FIELDS.map((f) => b[f])]);
    if (rows.length === 0) return res.status(404).json({ error: 'Nicht gefunden.' });
    const [row] = await q(`${SELECT_ONE} where ua.anspruch_id = $1`, [req.params.id]);
    res.json(row);
  } catch (err) {
    if (err.code === '23505') {
      return sendError(res, err,
        `Für diesen Mitarbeiter gibt es bereits einen Anspruch für ${b.jahr}.`);
    }
    sendError(res, err);
  }
});

router.delete('/:id', async (req, res) => {
  try {
    const rows = await q(
      'delete from urlaubsanspruch where anspruch_id = $1 returning anspruch_id',
      [req.params.id]);
    if (rows.length === 0) return res.status(404).json({ error: 'Nicht gefunden.' });
    res.status(204).end();
  } catch (err) {
    sendError(res, err);
  }
});

export default router;
```

- [ ] **Step 4: Mount it in `app/server.js`**

Add the import next to the others:

```javascript
import urlaubsanspruchRouter from './routes/urlaubsanspruch.js';
```

and the mount next to the others, before the static handler:

```javascript
  app.use('/api/urlaubsanspruch', urlaubsanspruchRouter);
```

- [ ] **Step 5: Run the tests to verify they pass**

Run: `cd app && npm test`
Expected: all tests PASS, including the six new ones.

- [ ] **Step 6: Hand the commit to the user**

```bash
git add app/routes/urlaubsanspruch.js app/server.js app/test/api.test.js
git commit -m "feat(api): add urlaubsanspruch resource with computed balance"
```

---

### Task 3: `/api/urlaub`

**Files:**
- Create: `app/routes/urlaub.js`
- Modify: `app/server.js` (import and mount)
- Test: `app/test/api.test.js` (append a new section)

**Interfaces:**
- Consumes: tables from Task 1.
- Produces: `GET /api/urlaub` optionally filtered by `?jahr=`, plus POST, PUT and DELETE. A row is `{ urlaub_id, pers_id, name, vorname, abteilung, von, bis, status, werktage }`. `von` and `bis` are `YYYY-MM-DD` strings. Task 7 reads this endpoint for the timeline bars.

- [ ] **Step 1: Write the failing tests**

Append to `app/test/api.test.js`:

```javascript
// --- urlaub ------------------------------------------------------------------

test('urlaub lists the seeded periods with weekday counts', async () => {
  const rows = await (await fetch(`${base}/api/urlaub`)).json();
  assert.equal(rows.length, 180);
  // Anna Becker's first 2026 period runs Monday 9 to Wednesday 18 February.
  // That is 9 to 13 plus 16 to 18, so eight weekdays: the weekend of the 14th
  // and 15th does not count.
  const feb = rows.find((r) => r.pers_id === 1 && r.von === '2026-02-09');
  assert.equal(feb.bis, '2026-02-18');
  assert.equal(feb.werktage, 8);
  assert.equal(feb.status, 'genommen');
  assert.equal(feb.name, 'Becker');
});

test('urlaub filters by year', async () => {
  const rows = await (await fetch(`${base}/api/urlaub?jahr=2026`)).json();
  assert.equal(rows.length, 120);
  assert.ok(rows.every((r) => r.von.startsWith('2026')));
});

// A single Monday is one weekday. A Friday through the following Monday is two,
// because the weekend in between does not count.
test('weekdays are counted Monday to Friday', async () => {
  const cases = [
    { von: '2026-03-02', bis: '2026-03-02', werktage: 1 },
    { von: '2026-03-06', bis: '2026-03-09', werktage: 2 },
    { von: '2026-03-02', bis: '2026-03-06', werktage: 5 },
    { von: '2026-03-07', bis: '2026-03-08', werktage: 0 },
  ];
  const made = [];
  for (const c of cases) {
    const res = await fetch(`${base}/api/urlaub`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ pers_id: 30, von: c.von, bis: c.bis, status: 'geplant' }),
    });
    assert.equal(res.status, 201, `${c.von}..${c.bis}`);
    const row = await res.json();
    assert.equal(row.werktage, c.werktage, `${c.von}..${c.bis}`);
    made.push(row.urlaub_id);
  }
  for (const id of made) {
    await fetch(`${base}/api/urlaub/${id}`, { method: 'DELETE' });
  }
});

test('an overlapping period for the same person is refused', async () => {
  // Anna Becker is away 9 to 18 February 2026.
  const res = await fetch(`${base}/api/urlaub`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ pers_id: 1, von: '2026-02-16', bis: '2026-02-20', status: 'geplant' }),
  });
  assert.equal(res.status, 409);
  assert.match((await res.json()).error, /09\.02\.2026/);
});

test('the same dates for a different person are fine', async () => {
  const res = await fetch(`${base}/api/urlaub`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ pers_id: 2, von: '2026-02-16', bis: '2026-02-20', status: 'geplant' }),
  });
  // pers 2 may already be away then; either it is accepted, or it is refused
  // for its own overlap, but never for Anna's.
  if (res.status === 201) {
    const row = await res.json();
    await fetch(`${base}/api/urlaub/${row.urlaub_id}`, { method: 'DELETE' });
  } else {
    assert.equal(res.status, 409);
  }
});

test('a period may not cross into the next year', async () => {
  const res = await fetch(`${base}/api/urlaub`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ pers_id: 30, von: '2026-12-28', bis: '2027-01-05', status: 'geplant' }),
  });
  assert.equal(res.status, 400);
  assert.match((await res.json()).error, /Kalenderjahr/);
});

test('bis before von is refused', async () => {
  const res = await fetch(`${base}/api/urlaub`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ pers_id: 30, von: '2026-04-10', bis: '2026-04-01', status: 'geplant' }),
  });
  assert.equal(res.status, 400);
});

test('an unknown status is refused', async () => {
  const res = await fetch(`${base}/api/urlaub`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ pers_id: 30, von: '2026-04-06', bis: '2026-04-10', status: 'vielleicht' }),
  });
  assert.equal(res.status, 400);
});

// Editing a period must not collide with itself.
test('a period can be edited without tripping its own overlap check', async () => {
  const created = await (await fetch(`${base}/api/urlaub`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ pers_id: 30, von: '2026-04-06', bis: '2026-04-10', status: 'geplant' }),
  })).json();

  const updated = await (await fetch(`${base}/api/urlaub/${created.urlaub_id}`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ pers_id: 30, von: '2026-04-06', bis: '2026-04-15', status: 'genehmigt' }),
  })).json();
  assert.equal(updated.bis, '2026-04-15');
  assert.equal(updated.status, 'genehmigt');
  assert.equal(updated.werktage, 8);

  const gone = await fetch(`${base}/api/urlaub/${created.urlaub_id}`, { method: 'DELETE' });
  assert.equal(gone.status, 204);
});

test('deleting a person takes their vacation with them', async () => {
  const person = await (await fetch(`${base}/api/personal`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      name: 'Testfall', vorname: 'Urlaub', strasse: 'Nirgendweg 1',
      plz: '10115', ort: 'Berlin', job_id: 4, abteilung_id: 2,
      gehalt_eur_monat: 4200, monate: 12,
    }),
  })).json();

  await fetch(`${base}/api/urlaub`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ pers_id: person.pers_id, von: '2026-06-01', bis: '2026-06-05', status: 'geplant' }),
  });
  await fetch(`${base}/api/urlaubsanspruch`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ pers_id: person.pers_id, jahr: 2026, tage_anspruch: 30, tage_uebertrag: 0 }),
  });

  const del = await fetch(`${base}/api/personal/${person.pers_id}`, { method: 'DELETE' });
  assert.equal(del.status, 204);

  const urlaub = await (await fetch(`${base}/api/urlaub`)).json();
  assert.equal(urlaub.filter((r) => r.pers_id === person.pers_id).length, 0);
  const anspruch = await (await fetch(`${base}/api/urlaubsanspruch`)).json();
  assert.equal(anspruch.filter((r) => r.pers_id === person.pers_id).length, 0);
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `cd app && npm test`
Expected: the ten new tests FAIL because `/api/urlaub` is not mounted. Tasks 1 and 2 stay green.

- [ ] **Step 3: Write the router**

Create `app/routes/urlaub.js`:

```javascript
import { Router } from 'express';
import { q, tx } from '../db.js';
import { sendError } from '../errors.js';

const router = Router();

// to_char rather than the raw date column: pg hands a date back as a JS Date in
// the server's timezone, and JSON.stringify then shifts it by an hour and can
// move it to the previous day. The browser wants YYYY-MM-DD anyway.
const SELECT_ONE = `
  select u.urlaub_id, u.pers_id, p.name, p.vorname,
         a.bezeichnung as abteilung,
         to_char(u.von, 'YYYY-MM-DD') as von,
         to_char(u.bis, 'YYYY-MM-DD') as bis,
         u.status,
         w.werktage
    from urlaub u
    join personal p on p.pers_id = u.pers_id
    join abteilung a on a.abt_id = p.abteilung_id
    cross join lateral (
      select count(*)::int as werktage
        from generate_series(u.von, u.bis, interval '1 day') g
       where extract(isodow from g) < 6
    ) w`;

// daterange with && finds any overlap. This needs no extension: btree_gist is
// only required for an EXCLUDE constraint, and the seed job cannot rely on
// having the rights to create it, so the rule lives here instead.
//
// The last parameter is the row being edited, excluded so a PUT does not
// collide with itself.
const OVERLAP = `
  select to_char(u.von, 'DD.MM.YYYY') as von, to_char(u.bis, 'DD.MM.YYYY') as bis
    from urlaub u
   where u.pers_id = $1
     and daterange(u.von, u.bis, '[]') && daterange($2::date, $3::date, '[]')
     and ($4::int is null or u.urlaub_id <> $4)
   order by u.von
   limit 1`;

// Checked here rather than left to the CHECK constraint, which would come back
// as the generic "Ein Wert liegt außerhalb des erlaubten Bereichs" and leave
// the user guessing which of the three rules they broke. The constraint stays
// as the guarantee; this is the message.
function ruleBroken(b) {
  if (!b.von || !b.bis) return 'Von und Bis sind Pflichtfelder.';
  if (b.bis < b.von) return 'Bis darf nicht vor Von liegen.';
  if (b.von.slice(0, 4) !== b.bis.slice(0, 4)) {
    return 'Ein Urlaub muss innerhalb eines Kalenderjahres liegen. '
      + 'Urlaub über den Jahreswechsel sind zwei Einträge.';
  }
  if (!['geplant', 'genehmigt', 'genommen'].includes(b.status)) {
    return 'Status muss geplant, genehmigt oder genommen sein.';
  }
  return null;
}

async function overlapMessage(client, persId, von, bis, ignoreId) {
  const { rows } = await client.query(OVERLAP, [persId, von, bis, ignoreId ?? null]);
  if (rows.length === 0) return null;
  return `Überschneidet sich mit dem Urlaub vom ${rows[0].von} bis ${rows[0].bis}.`;
}

router.get('/', async (req, res) => {
  const jahr = req.query.jahr;
  try {
    const where = jahr ? ' where extract(year from u.von) = $1' : '';
    res.json(await q(
      `${SELECT_ONE}${where} order by p.name, p.vorname, u.von`,
      jahr ? [jahr] : []));
  } catch (err) {
    sendError(res, err);
  }
});

router.post('/', async (req, res) => {
  const b = req.body ?? {};
  const broken = ruleBroken(b);
  if (broken) return res.status(400).json({ error: broken });
  try {
    const outcome = await tx(async (c) => {
      const clash = await overlapMessage(c, b.pers_id, b.von, b.bis, null);
      if (clash) return { clash };
      const { rows: [next] } = await c.query(
        'select coalesce(max(urlaub_id), 0) + 1 as id from urlaub');
      await c.query(
        `insert into urlaub (urlaub_id, pers_id, von, bis, status)
         values ($1, $2, $3, $4, $5)`,
        [next.id, b.pers_id, b.von, b.bis, b.status]);
      return { id: next.id };
    });
    if (outcome.clash) return res.status(409).json({ error: outcome.clash });
    const [row] = await q(`${SELECT_ONE} where u.urlaub_id = $1`, [outcome.id]);
    res.status(201).json(row);
  } catch (err) {
    sendError(res, err);
  }
});

router.put('/:id', async (req, res) => {
  const b = req.body ?? {};
  const id = req.params.id;
  const broken = ruleBroken(b);
  if (broken) return res.status(400).json({ error: broken });
  try {
    const outcome = await tx(async (c) => {
      const clash = await overlapMessage(c, b.pers_id, b.von, b.bis, Number(id));
      if (clash) return { clash };
      const { rowCount } = await c.query(
        `update urlaub set pers_id = $2, von = $3, bis = $4, status = $5
          where urlaub_id = $1`,
        [id, b.pers_id, b.von, b.bis, b.status]);
      return { found: rowCount > 0 };
    });
    if (outcome.clash) return res.status(409).json({ error: outcome.clash });
    if (!outcome.found) return res.status(404).json({ error: 'Nicht gefunden.' });
    const [row] = await q(`${SELECT_ONE} where u.urlaub_id = $1`, [id]);
    res.json(row);
  } catch (err) {
    sendError(res, err);
  }
});

router.delete('/:id', async (req, res) => {
  try {
    const rows = await q('delete from urlaub where urlaub_id = $1 returning urlaub_id',
      [req.params.id]);
    if (rows.length === 0) return res.status(404).json({ error: 'Nicht gefunden.' });
    res.status(204).end();
  } catch (err) {
    sendError(res, err);
  }
});

export default router;
```

- [ ] **Step 4: Mount it in `app/server.js`**

```javascript
import urlaubRouter from './routes/urlaub.js';
```

```javascript
  app.use('/api/urlaub', urlaubRouter);
```

Mount `/api/urlaub` **after** `/api/urlaubsanspruch`. Express 5 matches mount paths on whole segments, so the order does not actually matter here, but keeping the longer path first makes that independent of Express behaviour.

- [ ] **Step 5: Run the tests to verify they pass**

Run: `cd app && npm test`
Expected: all tests PASS.

- [ ] **Step 6: Hand the commit to the user**

```bash
git add app/routes/urlaub.js app/server.js app/test/api.test.js
git commit -m "feat(api): add urlaub resource with overlap and calendar year rules"
```

---

### Task 4: Vacation statistics

**Files:**
- Modify: `app/routes/stats.js` (add two query constants and two branches)
- Test: `app/test/api.test.js` (append a new section)

**Interfaces:**
- Consumes: tables from Task 1.
- Produces: `GET /api/stats?by=urlaub&jahr=YYYY` returning one row per person as `{ pers_id, name, vorname, abt_id, abteilung, tage_anspruch, tage_uebertrag, tage_genommen, tage_verplant, rest }`, ordered by `abt_id` then name. And `GET /api/stats?by=urlaub-gesamt&jahr=YYYY` returning `{ mitarbeiter, summe_anspruch, summe_uebertrag, summe_genommen, summe_verplant, summe_rest, ueberzogen, ohne_anspruch }`. Task 7 reads both.

- [ ] **Step 1: Write the failing tests**

Append to `app/test/api.test.js`:

```javascript
// --- vacation statistics -----------------------------------------------------

test('stats by urlaub lists every person, grouped by department', async () => {
  const rows = await (await fetch(`${base}/api/stats?by=urlaub&jahr=2026`)).json();
  assert.equal(rows.length, 30);
  // Ordered by abt_id, so Geschäftsführung comes first.
  assert.equal(rows[0].abteilung, 'Geschäftsführung');
  const ids = rows.map((r) => r.abt_id);
  assert.deepEqual(ids, [...ids].sort((a, b) => a - b), 'not grouped by department');
});

test('the balance is allowance plus carry-over minus taken minus planned', async () => {
  const rows = await (await fetch(`${base}/api/stats?by=urlaub&jahr=2026`)).json();
  for (const r of rows) {
    assert.equal(r.rest,
      r.tage_anspruch + r.tage_uebertrag - r.tage_genommen - r.tage_verplant,
      `pers ${r.pers_id}`);
  }
});

test('planned vacation counts against the balance, not only taken', async () => {
  const rows = await (await fetch(`${base}/api/stats?by=urlaub&jahr=2026`)).json();
  const withPlan = rows.filter((r) => r.tage_verplant > 0);
  assert.ok(withPlan.length > 0, 'the seed has no planned vacation left to check');
  for (const r of withPlan) {
    assert.ok(r.rest < r.tage_anspruch + r.tage_uebertrag - r.tage_genommen,
      `pers ${r.pers_id} ignores its planned days`);
  }
});

test('the two overbooked people come back with a negative balance', async () => {
  const rows = await (await fetch(`${base}/api/stats?by=urlaub&jahr=2026`)).json();
  const negative = rows.filter((r) => r.rest < 0).map((r) => r.pers_id).sort((a, b) => a - b);
  assert.deepEqual(negative, [6, 23]);
});

test('a person without an entitlement row is listed with nulls, not zeros', async () => {
  const person = await (await fetch(`${base}/api/personal`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      name: 'Ohnesoll', vorname: 'Anna', strasse: 'Nirgendweg 2',
      plz: '10115', ort: 'Berlin', job_id: 4, abteilung_id: 2,
      gehalt_eur_monat: 4200, monate: 12,
    }),
  })).json();
  await fetch(`${base}/api/urlaub`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ pers_id: person.pers_id, von: '2026-06-01', bis: '2026-06-05', status: 'geplant' }),
  });

  const rows = await (await fetch(`${base}/api/stats?by=urlaub&jahr=2026`)).json();
  const row = rows.find((r) => r.pers_id === person.pers_id);
  assert.ok(row, 'the person is missing from the statistics');
  assert.equal(row.tage_anspruch, null);
  assert.equal(row.tage_uebertrag, null);
  assert.equal(row.rest, null, 'a missing entitlement must not read as a zero balance');
  // The days they booked are still real.
  assert.equal(row.tage_verplant, 5);

  await fetch(`${base}/api/personal/${person.pers_id}`, { method: 'DELETE' });
});

test('stats by urlaub-gesamt adds the per person rows up', async () => {
  const rows = await (await fetch(`${base}/api/stats?by=urlaub&jahr=2026`)).json();
  const total = await (await fetch(`${base}/api/stats?by=urlaub-gesamt&jahr=2026`)).json();
  const sum = (key) => rows.reduce((s, r) => s + (r[key] ?? 0), 0);
  assert.equal(total.summe_anspruch, sum('tage_anspruch'));
  assert.equal(total.summe_uebertrag, sum('tage_uebertrag'));
  assert.equal(total.summe_genommen, sum('tage_genommen'));
  assert.equal(total.summe_verplant, sum('tage_verplant'));
  assert.equal(total.summe_rest, sum('rest'));
  assert.equal(total.ueberzogen, rows.filter((r) => r.rest < 0).length);
  assert.equal(total.ohne_anspruch, rows.filter((r) => r.tage_anspruch === null).length);
});

test('the year defaults to the current one', async () => {
  const now = new Date().getFullYear();
  const explicit = await (await fetch(`${base}/api/stats?by=urlaub-gesamt&jahr=${now}`)).json();
  const implied = await (await fetch(`${base}/api/stats?by=urlaub-gesamt`)).json();
  assert.deepEqual(implied, explicit);
});

test('a year with no data still answers, with zeros', async () => {
  const total = await (await fetch(`${base}/api/stats?by=urlaub-gesamt&jahr=2019`)).json();
  assert.equal(total.summe_anspruch, 0);
  assert.equal(total.summe_genommen, 0);
  assert.equal(total.ueberzogen, 0);
});

test('an unknown by value is still rejected', async () => {
  const res = await fetch(`${base}/api/stats?by=unsinn`);
  assert.equal(res.status, 400);
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `cd app && npm test`
Expected: the nine new tests FAIL with status 400 and `by muss abteilung, position oder gesamt sein.`

- [ ] **Step 3: Add the queries and the branches to `app/routes/stats.js`**

Add after the `GESAMT` constant:

```javascript
// One row per person, whether or not they have an entitlement for the year. A
// left join, not an inner one: somebody with no entitlement row is a gap in the
// data that should be visible, so they stay in the list with nulls where the
// allowance would be.
//
// The filtered sums treat geplant and genehmigt alike. Booked vacation is gone
// whether or not somebody signed it off, and a balance that ignored planned
// absence would be the one number a planning view must not show.
const URLAUB_BY_PERSON = `
  with tage as (
    select u.pers_id, u.status, w.werktage
      from urlaub u
      cross join lateral (
        select count(*)::int as werktage
          from generate_series(u.von, u.bis, interval '1 day') g
         where extract(isodow from g) < 6
      ) w
     where extract(year from u.von) = $1
  )
  select p.pers_id, p.name, p.vorname,
         a.abt_id, a.bezeichnung as abteilung,
         ua.tage_anspruch, ua.tage_uebertrag,
         coalesce(sum(t.werktage) filter (where t.status = 'genommen'), 0)::int
           as tage_genommen,
         coalesce(sum(t.werktage) filter (where t.status in ('geplant','genehmigt')), 0)::int
           as tage_verplant,
         (case when ua.anspruch_id is null then null
               else ua.tage_anspruch + ua.tage_uebertrag - coalesce(sum(t.werktage), 0)
          end)::int as rest
    from personal p
    join abteilung a on a.abt_id = p.abteilung_id
    left join urlaubsanspruch ua on ua.pers_id = p.pers_id and ua.jahr = $1
    left join tage t on t.pers_id = p.pers_id
   group by p.pers_id, p.name, p.vorname, a.abt_id, a.bezeichnung,
            ua.anspruch_id, ua.tage_anspruch, ua.tage_uebertrag
   order by a.abt_id, p.name, p.vorname`;

// Wraps the query above rather than repeating its CTE. The totals must agree
// with the rows the chart draws, and the only way to guarantee that is to add
// up those very rows.
const URLAUB_GESAMT = `
  select count(*)::int as mitarbeiter,
         coalesce(sum(tage_anspruch), 0)::int as summe_anspruch,
         coalesce(sum(tage_uebertrag), 0)::int as summe_uebertrag,
         coalesce(sum(tage_genommen), 0)::int as summe_genommen,
         coalesce(sum(tage_verplant), 0)::int as summe_verplant,
         coalesce(sum(rest), 0)::int as summe_rest,
         count(*) filter (where rest < 0)::int as ueberzogen,
         count(*) filter (where tage_anspruch is null)::int as ohne_anspruch
    from (${URLAUB_BY_PERSON}) je_person`;
```

Replace the route handler with:

```javascript
router.get('/', async (req, res) => {
  const by = req.query.by;
  // The vacation views are year based. Defaulting here rather than in SQL keeps
  // the two queries taking the same single parameter.
  const jahr = Number(req.query.jahr) || new Date().getFullYear();
  try {
    if (by === 'abteilung') return res.json(await q(BY_ABTEILUNG));
    if (by === 'position') return res.json(await q(BY_POSITION));
    if (by === 'gesamt') {
      const [row] = await q(GESAMT);
      return res.json(row);
    }
    if (by === 'urlaub') return res.json(await q(URLAUB_BY_PERSON, [jahr]));
    if (by === 'urlaub-gesamt') {
      const [row] = await q(URLAUB_GESAMT, [jahr]);
      return res.json(row);
    }
    res.status(400).json({
      error: 'by muss abteilung, position, gesamt, urlaub oder urlaub-gesamt sein.',
    });
  } catch (err) {
    sendError(res, err);
  }
});
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `cd app && npm test`
Expected: all tests PASS.

- [ ] **Step 5: Hand the commit to the user**

```bash
git add app/routes/stats.js app/test/api.test.js
git commit -m "feat(api): add vacation statistics per person and in total"
```

---

### Task 5: Teach `app.js` to mount more than one resource

**Files:**
- Modify: `app/public/app.js` (whole file)
- Test: `app/test/pages.test.js` (the resource wiring test)

**Interfaces:**
- Consumes: nothing new.
- Produces: `window.RESOURCE` accepts a string or an array of strings. Each entry is mounted into its own `<section class="resource" data-resource="<name>">`, which must contain `h2.mode`, `form.edit` and `table.grid`. A page that sets a plain string keeps working with the existing markup, so the four existing pages are untouched. Task 6 passes an array.

This task changes no behaviour. It is done when the existing tests still pass and the four existing pages still work in a browser.

- [ ] **Step 1: Update the resource wiring test in `app/test/pages.test.js`**

Replace the `EXPECTED` map and the assertion so it reads both spellings:

```javascript
// The maintenance pages share app.js and pick their resources through
// window.RESOURCE, which is either one name or a list of them. urlaub.html is
// the first page to edit two tables, which is why the list form exists.
test('each page sets the resources it edits, and only those pages set any', async () => {
  const EXPECTED = {
    'index.html': [],
    'mitarbeiter.html': ['personal'],
    'jobs.html': ['job'],
    'abteilungen.html': ['abteilung'],
    'organigramm.html': [],
    'urlaub.html': ['urlaubsanspruch', 'urlaub'],
    'report.html': [],
  };
  for (const p of PAGES) {
    const source = await html(p.file);
    const found = source.match(/window\.RESOURCE\s*=\s*(\[[^\]]*\]|'[^']+')/);
    const names = found
      ? [...found[1].matchAll(/'([^']+)'/g)].map(([, n]) => n)
      : [];
    assert.deepEqual(names, EXPECTED[p.file],
      `${p.file} sets ${names.length ? names.join(', ') : 'no resource'}`);
  }
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `cd app && npm test`
Expected: `pages.test.js` FAILS. `every page exists` fails on the missing `urlaub.html`, and the resource test fails on the same. This is expected: Task 6 creates that page. Note the failure list, so step 5 can confirm nothing else broke.

- [ ] **Step 3: Rewrite `app/public/app.js`**

The `RESOURCES` description at the top gains two capabilities, `type: 'date'` (already carried through by the attribute assembly, so only the two new field lists use it) and `options.values` for a fixed list. Everything below the description moves into `mount`.

Replace the whole file with:

```javascript
// One table and one form, driven by a description of the resource. The
// maintenance pages differ only in which entries of RESOURCES they select, so
// this logic exists once instead of once per page.
//
// A page names its resources in window.RESOURCE, either as one name or as a
// list. Each one is mounted into its own <section class="resource">, so a page
// can edit two tables without the two fighting over the same element ids.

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

// Every fetch goes through here, so an error message from the API is shown
// instead of vanishing into the console.
async function call(url, options) {
  const r = await fetch(url, options);
  if (r.status === 204) return null;
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(body.error ?? `Fehler ${r.status}`);
  return body;
}

// User supplied text goes through here before it reaches innerHTML. Without it
// a department called <script> would run.
function esc(v) {
  return String(v).replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// One notice box per page, shared by every mounted block. Two boxes competing
// for the same corner of the screen would be worse than one that occasionally
// reports on the other block.
function show(kind, text) {
  const box = document.querySelector('#notice');
  box.className = `notice ${kind}`;
  box.textContent = text;
  box.hidden = false;
  if (kind === 'ok') setTimeout(() => { box.hidden = true; }, 2500);
}

async function renderMeta() {
  const m = await call('/api/meta');
  document.querySelector('#meta').innerHTML =
    `Stage <span class="stage">${esc(m.stage)}</span> · `
    + `Node <span class="node">${esc(m.hostname)}</span>`;
}

function cell(row, col) {
  const v = row[col.key];
  if (v === null || v === undefined) return '';
  return esc(col.money ? euro.format(v) : v);
}

// Everything a single block needs lives in here. The editing state used to sit
// in module variables, which worked only as long as a page had one table.
//
// onChange is called after every save and delete. On a page with two blocks it
// reloads both, because saving an entitlement changes the balance the other
// block shows and the other way round.
async function mount(root, res, onChange) {
  let editingId = null;
  let rows = [];

  const form = root.querySelector('form.edit');
  const grid = root.querySelector('table.grid');
  const mode = root.querySelector('.mode');

  async function renderTable() {
    rows = await call(res.endpoint);
    const head = res.columns
      .map((c) => `<th class="${c.num ? 'num' : ''}">${esc(c.label)}</th>`).join('');
    const body = rows.map((row) => `
      <tr>
        ${res.columns.map((c) => `<td class="${c.num ? 'num' : ''}">${cell(row, c)}</td>`).join('')}
        <td><button class="row-act" data-edit="${esc(row[res.id])}">ändern</button></td>
        <td><button class="row-act" data-del="${esc(row[res.id])}">löschen</button></td>
      </tr>`).join('');
    grid.innerHTML =
      `<thead><tr>${head}<th></th><th></th></tr></thead><tbody>${body}</tbody>`;
  }

  async function renderForm() {
    const parts = [];
    for (const f of res.fields) {
      if (f.options?.from) {
        const opts = await call(f.options.from);
        const list = opts.map((o) =>
          `<option value="${esc(o[f.options.value])}">${esc(o[f.options.text])}</option>`).join('');
        parts.push(`<label>${esc(f.label)}<select name="${f.key}">${list}</select></label>`);
      } else if (f.options?.values) {
        // A fixed list, for columns whose values are a CHECK constraint rather
        // than another table.
        const list = f.options.values.map((v) =>
          `<option value="${esc(v)}">${esc(v)}</option>`).join('');
        parts.push(`<label>${esc(f.label)}<select name="${f.key}">${list}</select></label>`);
      } else {
        const attrs = [
          `name="${f.key}"`,
          `type="${f.type ?? 'text'}"`,
          f.step ? `step="${f.step}"` : '',
          f.min ? `min="${f.min}"` : '',
          f.max ? `max="${f.max}"` : '',
        ].filter(Boolean).join(' ');
        parts.push(`<label>${esc(f.label)}<input ${attrs} required></label>`);
      }
    }
    parts.push(`<div class="actions">
      <button class="act" type="submit">Speichern</button>
      <button class="act ghost" type="button" data-reset>Neu</button>
    </div>`);
    form.innerHTML = parts.join('');
  }

  function fillForm(row) {
    for (const f of res.fields) {
      const el = form.querySelector(`[name="${f.key}"]`);
      if (el) el.value = row[f.key] ?? '';
    }
  }

  function clearForm() {
    editingId = null;
    form.reset();
    mode.textContent = 'Neuer Eintrag';
  }

  await renderForm();
  await renderTable();

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const body = {};
    for (const f of res.fields) {
      const raw = form.querySelector(`[name="${f.key}"]`).value;
      // Dates and free text stay strings. Everything numeric is sent as a
      // number, so the API never has to guess.
      body[f.key] = (f.type === 'number' || f.key.endsWith('_id')) ? Number(raw) : raw;
    }
    try {
      await call(editingId === null ? res.endpoint : `${res.endpoint}/${editingId}`, {
        method: editingId === null ? 'POST' : 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      show('ok', editingId === null ? 'Angelegt.' : 'Gespeichert.');
      clearForm();
      await onChange();
    } catch (err) {
      show('error', err.message);
    }
  });

  form.addEventListener('click', (e) => {
    if (e.target.dataset.reset !== undefined) clearForm();
  });

  grid.addEventListener('click', async (e) => {
    const editId = e.target.dataset.edit;
    const delId = e.target.dataset.del;
    if (editId) {
      editingId = editId;
      fillForm(rows.find((r) => String(r[res.id]) === editId));
      mode.textContent = `Eintrag ${editId} ändern`;
      root.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
    if (delId) {
      try {
        await call(`${res.endpoint}/${delId}`, { method: 'DELETE' });
        show('ok', 'Gelöscht.');
        await onChange();
      } catch (err) {
        show('error', err.message);
      }
    }
  });

  return { reload: renderTable };
}

async function boot() {
  const names = Array.isArray(window.RESOURCE) ? window.RESOURCE : [window.RESOURCE];
  await renderMeta();

  const title = document.querySelector('#title');
  if (title) title.textContent = RESOURCES[names[0]].title;

  const mounted = [];
  // mounted is empty while the first block is being built and full by the time
  // any save can fire this, because mount only wires listeners, it never calls
  // onChange itself.
  const reloadAll = async () => {
    for (const m of mounted) await m.reload();
  };

  // Mounted one after another rather than in parallel: renderForm fetches the
  // option lists, and two blocks on the same page usually want the same one.
  for (const name of names) {
    const root = document.querySelector(`.resource[data-resource="${name}"]`);
    mounted.push(await mount(root, RESOURCES[name], reloadAll));
  }
}

boot().catch((err) => show('error', err.message));
```

Two things moved. `document.querySelector('#title').textContent = res.title` was the last line of the old file and ran at module scope; it is now inside `boot`, because with a list of resources there is no single `res` at module scope any more. And the "Neu" button is found through `data-reset` instead of `id="reset"`, because a page with two blocks would otherwise have two elements claiming the same id.

- [ ] **Step 4: Update the four existing pages to the new markup**

Each of `mitarbeiter.html`, `jobs.html` and `abteilungen.html` currently has:

```html
      <h2 id="mode">Neuer Eintrag</h2>
      <form class="edit" id="form"></form>
      <table class="grid" id="grid"></table>
```

Replace with, using that page's own resource name:

```html
      <section class="resource" data-resource="personal">
        <h2 class="mode">Neuer Eintrag</h2>
        <form class="edit"></form>
        <table class="grid"></table>
      </section>
```

`jobs.html` uses `data-resource="job"`, `abteilungen.html` uses `data-resource="abteilung"`.

- [ ] **Step 5: Run the tests to verify only the expected failures remain**

Run: `cd app && npm test`
Expected: the same failures as step 2 and no others. `urlaub.html` is still missing, so `every page exists` and the resource test still fail. `api.test.js` passes in full.

- [ ] **Step 6: Check the three pages in a browser**

Run:

```bash
cd app
set -a; source test/db.sh; set +a
export STAGE=LOCAL PORT=8080
db_up && node server.js
```

Open `http://127.0.0.1:8080/mitarbeiter.html`, `jobs.html` and `abteilungen.html`. On each: the table fills, "ändern" loads a row into the form, saving reports `Gespeichert.`, and "Neu" clears the form. Then `db_down`.

This is a refactor with no test coverage of the browser code, so it gets looked at rather than assumed.

- [ ] **Step 7: Hand the commit to the user**

```bash
git add app/public/app.js app/public/mitarbeiter.html app/public/jobs.html app/public/abteilungen.html app/test/pages.test.js
git commit -m "refactor(ui): mount maintenance blocks per resource instead of per page"
```

---

### Task 6: The `urlaub.html` maintenance page

**Files:**
- Create: `app/public/urlaub.html`
- Modify: `app/public/app.js` (two new entries in `RESOURCES`)
- Modify: all seven pages in `app/public/*.html` (the navigation bar)
- Modify: `app/test/pages.test.js` (the `PAGES` list)

**Interfaces:**
- Consumes: `mount` and the `RESOURCES` description from Task 5, the two endpoints from Tasks 2 and 3.
- Produces: a page reachable at `urlaub.html`, listed seventh in every navigation bar between Organigramm and Auswertung.

- [ ] **Step 1: Add `urlaub.html` to the `PAGES` list in `app/test/pages.test.js`**

```javascript
const PAGES = [
  { file: 'index.html', label: 'Home' },
  { file: 'mitarbeiter.html', label: 'Mitarbeiter' },
  { file: 'jobs.html', label: 'Positionen' },
  { file: 'abteilungen.html', label: 'Abteilungen' },
  { file: 'organigramm.html', label: 'Organigramm' },
  { file: 'urlaub.html', label: 'Urlaub' },
  { file: 'report.html', label: 'Auswertung' },
];
```

Also rename the test `every page lists the same six entries in the same order` to `... the same seven entries ...`.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `cd app && npm test`
Expected: `every page exists` FAILS on `urlaub.html`, and the navigation tests FAIL on all six existing pages because none of them carries the seventh entry yet.

- [ ] **Step 3: Add the two resources to `RESOURCES` in `app/public/app.js`**

Insert after the `abteilung` entry:

```javascript
  urlaubsanspruch: {
    title: 'Urlaub',
    endpoint: '/api/urlaubsanspruch',
    id: 'anspruch_id',
    columns: [
      { key: 'anspruch_id', label: 'ID', num: true },
      { key: 'name', label: 'Name' },
      { key: 'vorname', label: 'Vorname' },
      { key: 'abteilung', label: 'Abteilung' },
      { key: 'jahr', label: 'Jahr', num: true },
      { key: 'tage_anspruch', label: 'Anspruch', num: true },
      { key: 'tage_uebertrag', label: 'Übertrag', num: true },
      { key: 'verbraucht', label: 'Verbraucht', num: true },
      // The number the person filling this form is aiming at. Making them open
      // the report page to see it would be a poor dialog.
      { key: 'rest', label: 'Rest', num: true },
    ],
    fields: [
      { key: 'pers_id', label: 'Mitarbeiter', options: { from: '/api/personal', value: 'pers_id', text: 'name' } },
      { key: 'jahr', label: 'Jahr', type: 'number', min: '2000', max: '2100' },
      { key: 'tage_anspruch', label: 'Urlaubstage', type: 'number', min: '0', max: '60' },
      { key: 'tage_uebertrag', label: 'Übertrag aus Vorjahr', type: 'number', min: '0', max: '30' },
    ],
  },
  urlaub: {
    title: 'Urlaub',
    endpoint: '/api/urlaub',
    id: 'urlaub_id',
    columns: [
      { key: 'urlaub_id', label: 'ID', num: true },
      { key: 'name', label: 'Name' },
      { key: 'vorname', label: 'Vorname' },
      { key: 'abteilung', label: 'Abteilung' },
      { key: 'von', label: 'Von' },
      { key: 'bis', label: 'Bis' },
      { key: 'werktage', label: 'Werktage', num: true },
      { key: 'status', label: 'Status' },
    ],
    fields: [
      { key: 'pers_id', label: 'Mitarbeiter', options: { from: '/api/personal', value: 'pers_id', text: 'name' } },
      { key: 'von', label: 'Von', type: 'date' },
      { key: 'bis', label: 'Bis', type: 'date' },
      { key: 'status', label: 'Status', options: { values: ['geplant', 'genehmigt', 'genommen'] } },
    ],
  },
```

The `pers_id` dropdown shows only the surname, because `/api/personal` has no combined name column and the option text comes from one key. Two people share no surname in the seeded data.

- [ ] **Step 4: Create `app/public/urlaub.html`**

```html
<!DOCTYPE html>
<html lang="de">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Urlaub · example-app</title>
  <link rel="stylesheet" href="style.css?v=3.2.1">
</head>
<body>
  <div class="wrapper flat">
    <nav class="navbar">
      <img class="logo" src="logo.png" alt="">
      <ul>
        <li><a href="index.html">Home</a></li>
        <li><a href="mitarbeiter.html">Mitarbeiter</a></li>
        <li><a href="jobs.html">Positionen</a></li>
        <li><a href="abteilungen.html">Abteilungen</a></li>
        <li><a href="organigramm.html">Organigramm</a></li>
        <li><a class="active" href="urlaub.html">Urlaub</a></li>
        <li><a href="report.html">Auswertung</a></li>
        <li><button class="about-nav" id="about-open" type="button">About</button></li>
      </ul>
    </nav>
    <div class="page">
      <h1 id="title"></h1>
      <div class="meta" id="meta"></div>
      <div class="notice" id="notice" hidden></div>

      <section class="resource" data-resource="urlaubsanspruch">
        <h2 class="block">Jahresanspruch</h2>
        <p class="hint">Wieviel Urlaub jemand in einem Jahr hat. Rest ist Anspruch plus
           Übertrag minus aller Zeiträume dieses Jahres, geplante eingerechnet.</p>
        <h2 class="mode">Neuer Eintrag</h2>
        <form class="edit"></form>
        <table class="grid"></table>
      </section>

      <section class="resource" data-resource="urlaub">
        <h2 class="block">Urlaubszeiträume</h2>
        <p class="hint">Werktage werden gezählt, Montag bis Freitag, ohne Feiertage.
           Ein Zeitraum liegt in einem Kalenderjahr: Urlaub über Silvester sind
           zwei Einträge.</p>
        <h2 class="mode">Neuer Eintrag</h2>
        <form class="edit"></form>
        <table class="grid"></table>
      </section>
    </div>
  </div>
  <script>window.RESOURCE = ['urlaubsanspruch', 'urlaub'];</script>
  <script src="app.js?v=3.2.1"></script>
  <script src="about.js?v=3.2.1"></script>
</body>
</html>
```

- [ ] **Step 5: Add the navigation entry to the other six pages**

In `index.html`, `mitarbeiter.html`, `jobs.html`, `abteilungen.html`, `organigramm.html` and `report.html`, insert between the Organigramm and Auswertung list items:

```html
        <li><a href="urlaub.html">Urlaub</a></li>
```

- [ ] **Step 6: Add the block heading style to `app/public/style.css`**

`style.css` styles the maintenance markup entirely through element and class selectors (`form.edit`, `table.grid`, `button.act`), never through the ids that Task 5 removed, so nothing existing needs rewriting. Confirm that before adding anything:

Run: `grep -n '#mode\|#title\|#form\|#grid' app/public/style.css`
Expected: no output.

Then add next to the other page rules:

```css
.resource + .resource { margin-top: 46px; border-top: 1px solid rgba(255, 255, 255, .14); padding-top: 24px; }
.resource h2.block { font-size: 20px; margin: 0 0 4px; }
.resource p.hint { font-size: 13px; color: #c3c2b7; margin: 0 0 18px; max-width: 70ch; }
.resource h2.mode { font-size: 16px; margin: 0 0 10px; }
```

`.resource p.hint` repeats the colour `#c3c2b7` as a literal instead of using `var(--ink-2)`. That token is defined on `.viz`, which only the report page carries; `urlaub.html` is a plain `.page`, so the variable would resolve to nothing there.

- [ ] **Step 7: Run the tests to verify they pass**

Run: `cd app && npm test`
Expected: all tests PASS, including every navigation test across all seven pages.

- [ ] **Step 8: Check the page in a browser**

Start the app as in Task 5 step 6 and open `http://127.0.0.1:8080/urlaub.html`. Confirm:

- both tables fill, the entitlement table shows 60 rows and the period table 180
- the Von and Bis fields are date pickers, the Status field is a dropdown with three entries
- entering a period that overlaps an existing one for the same person shows the German overlap message with the clashing dates, not a generic error
- entering 28 December to 5 January shows the calendar year message
- "ändern" on a period loads its dates into the date fields

Then `db_down`.

- [ ] **Step 9: Hand the commit to the user**

```bash
git add app/public app/test/pages.test.js
git commit -m "feat(ui): add the Urlaub maintenance page"
```

---

### Task 7: The vacation timeline on the report page

**Files:**
- Modify: `app/public/charts.js` (comment block at the top, a new `timelineChart`, the `boot` function)
- Modify: `app/public/report.html` (a third chart block and the year selector)
- Modify: `app/public/style.css` (the dim accent token and the timeline classes)

**Interfaces:**
- Consumes: `GET /api/stats?by=urlaub&jahr=`, `GET /api/stats?by=urlaub-gesamt&jahr=` and `GET /api/urlaub?jahr=` from Tasks 3 and 4.
- Produces: nothing other tasks depend on.

- [ ] **Step 1: Add the year selector and the block to `app/public/report.html`**

Insert before the closing `</div>` of `.page.viz`, after the position chart:

```html
      <div class="chart">
        <h2>Urlaub im Jahresverlauf</h2>
        <p class="hint">Eine Zeile je Mitarbeiter, nach Abteilung gruppiert. Die Achse ist
           das Kalenderjahr. Rechts steht der Resturlaub, also Anspruch plus Übertrag
           minus aller Zeiträume, geplante eingerechnet.</p>
        <div class="chart-bar">
          <label class="pick">Jahr
            <select id="urlaub-jahr"></select>
          </label>
          <ul class="c-legend">
            <li><span class="sw sw-genommen"></span>genommen</li>
            <li><span class="sw sw-geplant"></span>genehmigt oder geplant</li>
          </ul>
        </div>
        <div class="kpis" id="urlaub-kpis"></div>
        <div id="chart-urlaub"></div>
        <details>
          <summary>Zahlen anzeigen</summary>
          <div id="table-urlaub"></div>
        </details>
      </div>
```

Leave the `?v=3.2.1` query strings in this file alone. Task 8 bumps every page in one sweep, and doing it here would make that sweep's check miss a file.

- [ ] **Step 2: Add the styles to `app/public/style.css`**

Extend the `.viz` token block with the dim step:

```css
.viz {
	--surface-1: #1a1a19;
	--accent: #e66767;      /* validated: L in band, chroma ok, >= 3:1 on surface */
	--accent-dim: #b05a5a;  /* ordinal step 2: dL over gate, 3.70:1 on surface */
	--ink-1: #f2f2f2;
	--ink-2: #c3c2b7;
	--context: rgba(255, 255, 255, 0.38);
}
```

Add after the existing `.c-*` rules:

```css
/* Timeline. One hue at two weights: the past is the accent, the future the dim
   step. Both are fills, so the difference is weight, not shape. */
.c-vac-taken   { fill: var(--accent); }
.c-vac-planned { fill: var(--accent-dim); }
.c-vac-taken:hover   { fill: #f08a8a; }
.c-vac-planned:hover { fill: #c46a6a; }

/* Recessive month rules and the department headings between the row groups. */
.c-grid  { stroke: rgba(255, 255, 255, 0.12); stroke-width: 1; }
.c-month { fill: var(--ink-2); font: 11px 'Roboto', sans-serif; }
.c-group { fill: var(--ink-1); font: 13px 'Roboto', sans-serif; font-weight: 700; }
.c-row   { fill: var(--ink-2); font: 13px 'Roboto', sans-serif; }
.c-rest  { fill: var(--ink-2); font: 13px 'Roboto', sans-serif; font-variant-numeric: tabular-nums; }
.c-rest.over { fill: var(--accent); }

.chart-bar { display: flex; align-items: center; gap: 26px; flex-wrap: wrap; margin-bottom: 16px; }
.pick { font-size: 13px; color: var(--ink-2); display: inline-flex; align-items: center; gap: 8px; }
.pick select {
	background: #0d0d0c; color: var(--ink-1);
	border: 1px solid rgba(255, 255, 255, .2); border-radius: 3px;
	padding: 4px 8px; font: inherit;
}

/* Two series, so a legend is not optional. */
.c-legend { display: flex; gap: 18px; list-style: none; margin: 0; padding: 0;
            font-size: 13px; color: var(--ink-2); }
.c-legend li { display: inline-flex; align-items: center; gap: 7px; }
.c-legend .sw { width: 13px; height: 13px; border-radius: 3px; display: inline-block; }
.c-legend .sw-genommen { background: var(--accent); }
.c-legend .sw-geplant  { background: var(--accent-dim); }
```

- [ ] **Step 3: Extend the colour note at the top of `app/public/charts.js`**

Append to the existing comment block, before the closing line:

```javascript
//   The timeline is a third case: taken against planned is an ordinal
//   difference, past versus future, so it takes ONE hue at two weights rather
//   than two hues. #b05a5a is the second step, darker rather than lighter,
//   because the surface is nearly black and the recessive step is the one
//   closer to it. Validated as an ordinal ramp against #1a1a19: lightness
//   monotone, adjacent dL above the 0.06 gate, #b05a5a at 3.70:1 on the
//   surface, hue spread 1 degree. That 3.70:1 clears the 3:1 floor for marks,
//   not only the 2:1 relief an ordinal light end is allowed.
```

- [ ] **Step 4: Add `timelineChart` to `app/public/charts.js`**

Insert after `bandChart`:

```javascript
const MONATE = ['J', 'F', 'M', 'A', 'M', 'J', 'J', 'A', 'S', 'O', 'N', 'D'];
// timeZone UTC on purpose: the timestamps below are UTC midnight, and a browser
// west of Greenwich would otherwise render every date one day early.
const datum = new Intl.DateTimeFormat('de-DE', {
  day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'UTC',
});

// Dates arrive as YYYY-MM-DD. Parsed as UTC on purpose: `new Date('2026-03-01')`
// is already UTC midnight, but `new Date(2026, 2, 1)` is local, and mixing the
// two shifts a bar by a day either side of a daylight saving change.
const utc = (s) => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10));

// One row per person, grouped by department. The question this answers is not
// "when is Marie away", which the maintenance page already answers, but "who
// else in this team is away at the same time", and that needs the rows of one
// department next to each other.
function timelineChart(people, periods, jahr) {
  const padL = 210, padR = 96, padT = 30, padB = 12;
  const rowH = 22, groupH = 30, barH = 12;
  const w = 1000;
  const plotW = w - padL - padR;

  const from = Date.UTC(jahr, 0, 1);
  // The scale runs to 1 January of the next year, so a bar ending on 31
  // December covers that last day instead of stopping at its start.
  const to = Date.UTC(jahr + 1, 0, 1);
  const x = (ms) => padL + ((ms - from) / (to - from)) * plotW;

  const byPerson = new Map();
  for (const p of periods) {
    if (!byPerson.has(p.pers_id)) byPerson.set(p.pers_id, []);
    byPerson.get(p.pers_id).push(p);
  }

  // people already arrives ordered by abt_id then name, so the groups fall out
  // of a single pass.
  const groups = [];
  for (const person of people) {
    const last = groups[groups.length - 1];
    if (last && last.abt_id === person.abt_id) last.people.push(person);
    else groups.push({ abt_id: person.abt_id, abteilung: person.abteilung, people: [person] });
  }

  const h = padT + groups.reduce((s, g) => s + groupH + g.people.length * rowH, 0) + padB;

  // Month rules and their letters. Recessive: they orient, they are not data.
  let scale = '';
  for (let m = 0; m < 12; m += 1) {
    const mx = x(Date.UTC(jahr, m, 1));
    scale += `<line x1="${mx}" y1="${padT - 12}" x2="${mx}" y2="${h - padB}" class="c-grid"/>`
      + `<text x="${mx + 4}" y="${padT - 16}" class="c-month">${MONATE[m]}</text>`;
  }
  scale += `<line x1="${padL + plotW}" y1="${padT - 12}" x2="${padL + plotW}" y2="${h - padB}" class="c-grid"/>`;

  let y = padT;
  let marks = '';
  for (const g of groups) {
    marks += `<text x="8" y="${y + 16}" class="c-group">${esc(g.abteilung)}</text>`;
    y += groupH;

    for (const person of g.people) {
      const mid = y + rowH / 2;
      marks += `<text x="${padL - 12}" y="${mid + 4}" text-anchor="end" class="c-row">`
        + `${esc(person.name)}, ${esc(person.vorname)}</text>`;

      for (const p of byPerson.get(person.pers_id) ?? []) {
        const x1 = x(utc(p.von));
        // bis is inclusive, so the bar runs to the end of that day.
        const x2 = x(utc(p.bis) + 86400000);
        const bw = Math.max(x2 - x1, 2);
        const cls = p.status === 'genommen' ? 'c-vac-taken' : 'c-vac-planned';
        const tip = `<b>${esc(person.name)}, ${esc(person.vorname)}</b>`
          + `<br>${datum.format(utc(p.von))} bis ${datum.format(utc(p.bis))}`
          + `<br>${esc(p.werktage)} Werktage`
          + `<br>${esc(p.status)}`;
        marks += `<rect x="${x1}" y="${mid - barH / 2}" width="${bw}" height="${barH}" rx="3"`
          + ` class="${cls}" data-tip="${esc(tip)}"/>`;
      }

      // The balance. A negative one is put in the accent, but the minus sign
      // and the table view carry it too, so the colour reinforces rather than
      // being the only channel. This is not the c-warn treatment the position
      // chart uses: that one appends a separate warning label, and here the
      // number being negative is already the warning.
      const rest = person.rest;
      const label = rest === null ? 'kein Anspruch' : `${rest} Tage`;
      const over = rest !== null && rest < 0 ? ' over' : '';
      marks += `<text x="${w - padR + 12}" y="${mid + 4}" class="c-rest${over}">`
        + `${esc(label)}</text>`;
      y += rowH;
    }
  }

  return svg(w, h, scale + marks, `Urlaub im Jahresverlauf ${jahr}`);
}
```

- [ ] **Step 5: Wire it into `boot` in `app/public/charts.js`**

Add these two functions above `boot`:

```javascript
// The year list comes from the data rather than from a range around today, so
// it never offers a year nobody has an entry for.
async function urlaubJahre() {
  const alle = await get('/api/urlaub');
  const jahre = [...new Set(alle.map((u) => Number(u.von.slice(0, 4))))].sort((a, b) => b - a);
  return jahre.length ? jahre : [new Date().getFullYear()];
}

async function renderUrlaub(jahr) {
  const [gesamt, people, periods] = await Promise.all([
    get(`/api/stats?by=urlaub-gesamt&jahr=${jahr}`),
    get(`/api/stats?by=urlaub&jahr=${jahr}`),
    get(`/api/urlaub?jahr=${jahr}`),
  ]);

  // Days, kept apart from the euro figures at the top of the page. Four
  // unrelated numbers in one strip would read as one set.
  document.querySelector('#urlaub-kpis').innerHTML = [
    ['Anspruch inkl. Übertrag', String(gesamt.summe_anspruch + gesamt.summe_uebertrag)],
    ['Genommen', String(gesamt.summe_genommen)],
    ['Verplant', String(gesamt.summe_verplant)],
    ['Rest', String(gesamt.summe_rest)],
    ['Überzogen', String(gesamt.ueberzogen)],
  ].map(([k, v]) =>
    `<div class="kpi"><div class="kpi-v">${esc(v)}</div><div class="kpi-k">${esc(k)}</div></div>`
  ).join('');

  document.querySelector('#chart-urlaub').innerHTML = timelineChart(people, periods, jahr);

  document.querySelector('#table-urlaub').innerHTML = table(people, [
    { key: 'name', label: 'Name' },
    { key: 'vorname', label: 'Vorname' },
    { key: 'abteilung', label: 'Abteilung' },
    { key: 'tage_anspruch', label: 'Anspruch', num: true, fmt: (v) => v ?? '–' },
    { key: 'tage_uebertrag', label: 'Übertrag', num: true, fmt: (v) => v ?? '–' },
    { key: 'tage_genommen', label: 'Genommen', num: true },
    { key: 'tage_verplant', label: 'Verplant', num: true },
    { key: 'rest', label: 'Rest', num: true, fmt: (v) => v ?? '–' },
  ]);
}
```

Then, inside `boot`, replace the single closing line `wireTooltips(document.querySelector('.page'));` with:

```javascript
  const jahre = await urlaubJahre();
  const picker = document.querySelector('#urlaub-jahr');
  picker.innerHTML = jahre.map((j) => `<option value="${j}">${j}</option>`).join('');
  // The newest year with data, which is what somebody planning is looking at.
  picker.value = String(jahre[0]);
  picker.addEventListener('change', () => {
    renderUrlaub(Number(picker.value)).catch((err) => {
      const n = document.querySelector('#notice');
      n.textContent = err.message;
      n.className = 'notice error';
      n.hidden = false;
    });
  });
  await renderUrlaub(jahre[0]);

  // Last, and once: the handler is delegated from .page, so it covers the bars
  // the line above just drew as well as everything the year selector redraws
  // later. Re-running it per redraw would stack duplicate listeners.
  wireTooltips(document.querySelector('.page'));
```

- [ ] **Step 6: Run the tests to verify nothing broke**

Run: `cd app && npm test`
Expected: all tests PASS. No test covers the chart drawing, so this only proves nothing else regressed.

- [ ] **Step 7: Look at the chart in a browser**

Start the app as in Task 5 step 6 and open `http://127.0.0.1:8080/report.html`. Scroll to the third block and confirm:

- five KPI tiles, `Überzogen` reads 2
- five department groups in `abt_id` order, Geschäftsführung first, 30 rows in total
- month letters across the top, one rule per month
- bars in two weights, and the darker one only appears from late August onward
- Wagner and Köhler show a negative balance in the accent colour
- hovering a bar gives a tooltip with dates in `DD.MM.YYYY`, the weekday count and the status
- switching the year to 2025 redraws with only dark bars and no negative balances
- the block scrolls sideways inside its own panel instead of widening the page

Take a screenshot of the chart to check for label collisions between long surnames and the plot edge. Then `db_down`.

- [ ] **Step 8: Hand the commit to the user**

```bash
git add app/public/charts.js app/public/report.html app/public/style.css
git commit -m "feat(report): add the vacation timeline with a year selector"
```

---

### Task 8: Version bump and documentation

**Files:**
- Modify: `app/package.json:3`
- Modify: every `app/public/*.html` (the `?v=` query strings)
- Modify: `README.md` (the pages list and a note on the new tables)

**Interfaces:**
- Consumes: everything above.
- Produces: the About dialog reporting 3.3.0.

- [ ] **Step 1: Bump the version in `app/package.json`**

```json
  "version": "3.3.0",
```

- [ ] **Step 2: Bump every cache busting query string**

Run: `cd app/public && grep -rn '?v=3\.2\.1' .`
Expected: hits in all seven HTML files, on the stylesheet and on every script tag.

Rewrite every one of them to `3.3.0`:

```bash
cd app/public && sed -i '' 's/?v=3\.2\.1/?v=3.3.0/g' *.html
```

Run: `grep -rn '?v=3\.2\.1' . ; grep -rc '?v=3\.3\.0' *.html`
Expected: the first grep finds nothing. The second reports a non-zero count for all seven files.

- [ ] **Step 3: Update `README.md`**

In the pages list, add between `organigramm.html` and `report.html`:

```markdown
- `urlaub.html` vacation, yearly entitlement and the periods against it
```

Change the `report.html` line to name the third chart:

```markdown
- `report.html` charts by department and by position, the vacation timeline, plus totals
```

Add after the paragraph that explains why pay is edited inside the staff form:

```markdown
Vacation is edited on its own page, unlike pay. There is one pay row per person,
but the entitlement exists once per person and year and the periods any number of
times, so neither fits in the staff form. Both live on `urlaub.html`, the
entitlement above the periods, because setting an allowance and booking against
it is one task.

Nothing stores a day count or a remaining balance. Weekdays are counted from the
dates whenever they are asked for, Monday to Friday, with no holiday calendar. A
period lies inside one calendar year, so vacation over New Year is two entries.
```

- [ ] **Step 4: Run the full test suite and the container test**

Run: `cd app && npm test && npm run test:container`
Expected: both PASS. The container test builds the image and checks the running container, so it is the last thing that would catch a file left out of the Dockerfile context.

- [ ] **Step 5: Confirm the About dialog**

Start the app as in Task 5 step 6, open any page, click About. It reports version 3.3.0.

- [ ] **Step 6: Hand the commit to the user**

```bash
git add app/package.json app/public README.md
git commit -m "chore: release 3.3.0 with vacation planning"
```

---

## Deployment note

This change adds tables and never alters one, so no migration runs against the
databases that already exist. `CREATE TABLE IF NOT EXISTS` creates the two new
ones on the next ArgoCD sync, and the `WHERE NOT EXISTS` guards fill them
because they start empty.

The one thing that must land before the new image does is the grant in
`seed-job.yaml`. Without it the app reads a table it has no rights on,
PostgreSQL answers 42501, and `errors.js` maps that to a 500 on purpose, so the
page says "Interner Fehler" and nothing points at the grant. Sync the database
application first, check the seed job log for `granted DML on six tables`, then
roll the image tag.

"Staging first, production once staging has proven it" is true of the image.
It is not true of the schema. Both ConfigMaps and both seed jobs land in the
same merge, and each database has its own ArgoCD Application, so if production
auto-syncs it gets the two new tables and all 240 seed rows at merge time,
while production still serves the old image and does not use them yet. That is
harmless, not a staged rollout of the database, and worth saying plainly so
nobody expects the schema to wait for staging the way the image does.

The seed now skips any row whose person is missing, rather than failing the
whole insert: `WHERE NOT EXISTS (SELECT 1 FROM urlaubsanspruch) AND EXISTS
(SELECT 1 FROM personal p WHERE p.pers_id = v.pers_id)`. That guard exists
because `personal` has a working delete endpoint, and by the time this sync
runs on `example-app-test` or `example-app-prod`, some of pers_id 1 to 30 may
already have been deleted by hand. Without it, one missing person raises a
foreign key violation on first sync, and `psql -1 -v ON_ERROR_STOP=1` rolls
back the entire transaction, `CREATE TABLE` statements included.

If a sync ever does fail the PostSync hook, `psql -1` means the tables are
simply absent, not half built: there is nothing partially created to clean up.
Fix whatever raised the error and let ArgoCD re-sync; no manual cleanup is
needed first.

Staging first, production once staging has proven it, as with every other tag.
This branch does not move either overlay's image tag: `k8s/overlay/staging/kustomization.yaml`
still pins `3.2.1` and `k8s/overlay/production/kustomization.yaml` still pins
`3.2.0`. Merging this branch can only move the database half described above;
it cannot put the new image in front of users out of order.
