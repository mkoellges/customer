# Login, roles and task-based navigation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Put the app behind a login, give `mkoellges` an administrator role and every employee an account limited to their own vacation, and replace the seven hand-maintained navigation bars with one role-filtered tree.

**Architecture:** Passwords are scrypt hashes from `node:crypto`; the session is an HMAC-signed cookie with no server-side store, because the deployment runs two replicas. One ES module, `nav-tree.js`, defines the menu and is imported by both the browser renderer and the server's page guard, so a page cannot be hidden from the menu while staying open to a direct request. Role rules are enforced in the routes, not only in the menu.

**Tech Stack:** Node 26 ESM, Express 5, pg 8, PostgreSQL 16.3, `node:crypto`. No new dependencies. No build step, no bundler, no CDN.

**Spec:** `docs/superpowers/specs/2026-08-15-anmeldung-und-navigation-design.md`

## Global Constraints

- **No new dependencies.** `express` and `pg` remain the only entries in `package.json`.
- Version goes from `3.3.0` to `4.0.0`, in `app/package.json` and in every `?v=` query string on every page. All together, in Task 11.
- Identifiers, comments, commit messages and the README in English. Every user-facing string in German.
- Passwords are scrypt with `keylen` 32, stored as `salt$key` in hex. Never plaintext anywhere in code or database. Comparison uses `timingSafeEqual`.
- The session cookie is named `sitzung`, is `HttpOnly`, `SameSite=Strict`, `Path=/`, `Max-Age` 8 hours, and `Secure` unless `COOKIE_INSECURE=1`.
- `SESSION_SECRET` is required. The app refuses to start without it.
- Roles are exactly `admin` and `benutzer`.
- Login names: first letter of `vorname` plus `name`, lower case, with `ä`→`ae`, `ö`→`oe`, `ü`→`ue`, `ß`→`ss`.
- The balance counts `genommen`, `genehmigt` and `geplant`. `abgelehnt` counts for nothing.
- A `benutzer` creating or editing one of their own periods always leaves it `geplant`.
- Tests run with `cd app && npm test`. Docker and `yq` required; throwaway PostgreSQL on host port 55433; never a real cluster.
- **Commits are local only, on branch `mkoellges`. Never `git push`. Never deploy or apply anything to a cluster** — the user does that through ArgoCD.

---

## File structure

| File | Responsibility |
| --- | --- |
| `app/auth.js` | password hashing, cookie signing and reading, cookie header parsing. No express, no pg, no I/O. |
| `app/routes/auth.js` | `/api/login`, `/api/logout`, `/api/me` |
| `app/middleware.js` | the session gate for the API and the page guard for `.html` |
| `app/public/nav-tree.js` | the menu tree, one definition, imported by browser and server |
| `app/public/nav.js` | renders the tree, marks the current page, shows who is logged in |
| `app/public/login.html` | the only page outside the guard |
| `app/public/urlaub-planung.html` | was `urlaub.html` |
| `app/public/urlaub-uebersicht.html` | the timeline, moved out of `report.html` |
| `app/public/urlaub-genehmigen.html` | open requests, approve or refuse |
| `app/test/auth.test.js` | unit tests for `auth.js`, no database |
| `docs/migrations/` | the one hand-applied `ALTER TABLE` this release needs |

---

### Task 1: The `benutzer` table

**Files:**
- Modify: `k8s/database/staging/schema-configmap.yaml`, `k8s/database/production/schema-configmap.yaml`
- Modify: `k8s/database/staging/seed-job.yaml`, `k8s/database/production/seed-job.yaml`
- Modify: `app/test/db.sh`

**Interfaces:**
- Consumes: nothing.
- Produces: table `benutzer(benutzer_id, login, passwort, rolle, pers_id)` with 31 seeded rows. Task 3 reads it.

- [ ] **Step 1: Extend the row count assertion in `app/test/db.sh` so it fails**

In `db_up`, extend the count query and the expectation:

```bash
    "select (select count(*) from abteilung) || '|' || (select count(*) from job)
         || '|' || (select count(*) from personal) || '|' || (select count(*) from gehalt)
         || '|' || (select count(*) from urlaubsanspruch) || '|' || (select count(*) from urlaub)
         || '|' || (select count(*) from benutzer)") \
    || { _die "could not read the seeded data as example_app"; return 1; }
  [ "$counts" = "5|4|30|30|60|180|31" ] \
    || { _die "seeded row counts are '$counts', expected 5|4|30|30|60|180|31"; return 1; }
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `cd app && npm test`
Expected: FAIL in `db_up` with `could not read the seeded data as example_app`; the underlying psql error is `relation "benutzer" does not exist`. No test file runs.

- [ ] **Step 3: Write the seed generator to the scratch directory**

Save as `gen-users.mjs` outside the repository, run it, paste its output, then discard it. It is an authoring tool and must not be committed.

```javascript
// Generates the benutzer seed rows for the example-app schema.
//
// The salts are NOT random: they are derived from the login, so re-running this
// produces the identical file. A random salt would be better practice and would
// also mean nobody could ever regenerate this block and get the same output,
// which for a seeded demo account list is the worse trade. Real accounts are not
// created by this script.

import { scryptSync } from 'node:crypto';

const KEYLEN = 32;
const hash = (password, salt) =>
  `${salt}$${scryptSync(password, salt, KEYLEN).toString('hex')}`;

const PEOPLE = [
  [1, 'Anna', 'Becker'], [2, 'Lukas', 'Schneider'], [3, 'Marie', 'Fischer'],
  [4, 'Jonas', 'Weber'], [5, 'Sophie', 'Meyer'], [6, 'Felix', 'Wagner'],
  [7, 'Laura', 'Schulz'], [8, 'Tim', 'Hoffmann'], [9, 'Julia', 'Koch'],
  [10, 'David', 'Richter'], [11, 'Nina', 'Klein'], [12, 'Simon', 'Wolf'],
  [13, 'Katrin', 'Neumann'], [14, 'Philipp', 'Schwarz'], [15, 'Lena', 'Zimmermann'],
  [16, 'Tobias', 'Braun'], [17, 'Sarah', 'Krüger'], [18, 'Daniel', 'Hartmann'],
  [19, 'Christina', 'Lange'], [20, 'Markus', 'Werner'], [21, 'Melanie', 'Krause'],
  [22, 'Andreas', 'Lehmann'], [23, 'Stefanie', 'Köhler'], [24, 'Christian', 'Herrmann'],
  [25, 'Bianca', 'Walter'], [26, 'Oliver', 'König'], [27, 'Vanessa', 'Mayer'],
  [28, 'Sebastian', 'Huber'], [29, 'Denise', 'Kaiser'], [30, 'Matthias', 'Fuchs'],
];

// German replacement spelling. The login has to survive a keyboard, a form field
// and a log search, so it stays pure ASCII.
function asciify(s) {
  return s
    .replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue')
    .replace(/Ä/g, 'Ae').replace(/Ö/g, 'Oe').replace(/Ü/g, 'Ue')
    .replace(/ß/g, 'ss');
}

const loginFor = (vorname, name) =>
  asciify(vorname.slice(0, 1) + name).toLowerCase();

const rows = [];
rows.push({ id: 1, login: 'mkoellges', pw: 'manager123', rolle: 'admin', pers: null });
PEOPLE.forEach(([persId, vorname, name], i) => {
  rows.push({
    id: i + 2, login: loginFor(vorname, name), pw: 'user123',
    rolle: 'benutzer', pers: persId,
  });
});

const problems = [];
const seen = new Set();
for (const r of rows) {
  if (seen.has(r.login)) problems.push(`duplicate login: ${r.login}`);
  seen.add(r.login);
  if (!/^[a-z]+$/.test(r.login)) problems.push(`login not plain ascii: ${r.login}`);
  if (r.login.length > 40) problems.push(`login too long: ${r.login}`);
  if (r.rolle !== 'admin' && r.pers === null) problems.push(`non-admin without pers_id: ${r.login}`);
}

const verify = (password, stored) => {
  const [salt, key] = stored.split('$');
  return scryptSync(password, salt, KEYLEN).toString('hex') === key;
};
for (const r of rows) {
  const stored = hash(r.pw, r.login);
  if (!verify(r.pw, stored)) problems.push(`hash does not verify: ${r.login}`);
  if (verify('falsch', stored)) problems.push(`wrong password verifies: ${r.login}`);
}

console.log('-- checks --');
console.log(problems.length ? problems.join('\n') : 'no problems');
console.log(`rows: ${rows.length} (1 admin, ${rows.length - 1} benutzer)`);
console.log(`umlaut logins: ${rows.filter((r) => /krueger|koehler|koenig/.test(r.login)).map((r) => r.login).join(', ')}`);

console.log('\n-- benutzer VALUES --');
const pad = (v, n) => String(v).padStart(n);
console.log(rows.map((r) =>
  `      (${pad(r.id, 2)}, '${r.login}', '${hash(r.pw, r.login)}',`
  + ` '${r.rolle}', ${r.pers === null ? 'NULL' : pad(r.pers, 2)})`
).join(',\n'));
```

- [ ] **Step 4: Run the generator and confirm the expected output**

Run: `node gen-users.mjs > users-out.txt && head -5 users-out.txt`

Expected, exactly:

```text
-- checks --
no problems
rows: 31 (1 admin, 30 benutzer)
umlaut logins: skrueger, skoehler, okoenig
```

The first row must read:

```text
      ( 1, 'mkoellges', 'mkoellges$a448254ace313c943aa6778e238269e847dcf95a1afb19b443810b964399d660', 'admin', NULL),
```

If it differs, stop: the generator was transcribed wrongly.

- [ ] **Step 5: Append the table and seed to the staging ConfigMap**

Append at the end of `k8s/database/staging/schema-configmap.yaml`, four-space indented like the rest of `init.sql`:

```sql

    -- Accounts. mkoellges is the administrator and has no pers_id, because he is
    -- not one of the thirty invented employees. Everybody else points at their
    -- own row in personal.
    --
    -- The CHECK is the point of the table: a non-administrator with no pers_id
    -- would have no data to be restricted to, and every rule in the application
    -- is written in terms of that column. Making the row impossible to store is
    -- cheaper than handling it in every route.
    --
    -- passwort holds a scrypt hash as salt$key, never a password. These are
    -- demo credentials for a dev cluster holding invented data, and their
    -- plaintext is written down in the README on purpose. A hash in a git
    -- repository is still a credential in a git repository; nothing here is fit
    -- for an account anybody cares about.
    CREATE TABLE IF NOT EXISTS benutzer (
      benutzer_id integer      PRIMARY KEY,
      login       varchar(40)  NOT NULL UNIQUE,
      passwort    varchar(200) NOT NULL,
      rolle       varchar(10)  NOT NULL CHECK (rolle IN ('admin','benutzer')),
      pers_id     integer      REFERENCES personal(pers_id) ON DELETE CASCADE,
      CHECK (rolle = 'admin' OR pers_id IS NOT NULL)
    );

    -- Login is the first letter of the first name plus the surname, umlauts in
    -- German replacement spelling: skrueger, skoehler, okoenig. All thirty
    -- surnames are distinct, so no two logins collide.
    --
    -- The EXISTS guard is there for the same reason as on the vacation blocks:
    -- personal has been editable for several releases, and one deleted employee
    -- would otherwise take the whole transaction, and with it the CREATE TABLE,
    -- down with it.
    INSERT INTO benutzer (benutzer_id, login, passwort, rolle, pers_id)
    SELECT * FROM (VALUES
    [the 31 lines from users-out.txt after "-- benutzer VALUES --", pasted verbatim]
    ) AS v (benutzer_id, login, passwort, rolle, pers_id)
    WHERE NOT EXISTS (SELECT 1 FROM benutzer)
      AND (v.pers_id IS NULL OR EXISTS (SELECT 1 FROM personal p WHERE p.pers_id = v.pers_id));
```

Update the header comment's drop list to include `benutzer` first, since it references `personal`.

- [ ] **Step 6: Add the grant to `app/test/db.sh`**

```bash
    'GRANT SELECT, INSERT, UPDATE, DELETE ON abteilung, job, personal, gehalt, urlaubsanspruch, urlaub, benutzer TO example_app' \
```

Update the neighbouring comment from "six tables" to "seven tables".

- [ ] **Step 7: Run the tests to verify they pass**

Run: `cd app && npm test`
Expected: `db_up` completes with `5|4|30|30|60|180|31`, and all 65 existing tests pass unchanged.

- [ ] **Step 8: Mirror into production and update both seed jobs**

Copy the same SQL into `k8s/database/production/schema-configmap.yaml`. Then in both `seed-job.yaml` files change the grant to name seven tables, change the log line to `granted DML on seven tables`, and add an echo:

```yaml
              echo "benutzer:        $(psql -qtAXc 'select count(*) from benutzer') rows"
```

Verify no drift:

Run: `diff <(yq -e '.data."init.sql"' k8s/database/staging/schema-configmap.yaml) <(yq -e '.data."init.sql"' k8s/database/production/schema-configmap.yaml)`
Expected: no output.

- [ ] **Step 9: Hand the commit to the user**

```bash
git add k8s/database app/test/db.sh
git commit -m "feat(db): add the benutzer table with seeded accounts"
```

---

### Task 2: The auth module

**Files:**
- Create: `app/auth.js`
- Create: `app/test/auth.test.js`
- Modify: `app/test/run-tests.sh`, `app/test/container.sh`

**Interfaces:**
- Consumes: nothing.
- Produces: `hashPassword(password, salt?) -> "salt$key"`, `verifyPassword(password, stored) -> boolean`, `signSession(payload, secret) -> token`, `readSession(token, secret) -> payload | null`, `parseCookies(header) -> object`, and the constant `COOKIE_NAME = 'sitzung'`. Task 3 uses all of them.

This module touches no database, no express and no environment. That is what makes it testable on its own.

- [ ] **Step 1: Write the failing tests**

Create `app/test/auth.test.js`:

```javascript
// Unit tests for the auth primitives. No database, no server, no environment:
// this file is why those primitives live in a module of their own.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  hashPassword, verifyPassword, signSession, readSession, parseCookies, COOKIE_NAME,
} from '../auth.js';

test('a hash verifies against its own password and nothing else', () => {
  const stored = hashPassword('manager123');
  assert.match(stored, /^[0-9a-f]{32}\$[0-9a-f]{64}$/);
  assert.equal(verifyPassword('manager123', stored), true);
  assert.equal(verifyPassword('manager124', stored), false);
  assert.equal(verifyPassword('', stored), false);
});

test('two hashes of the same password differ, because the salt is random', () => {
  assert.notEqual(hashPassword('user123'), hashPassword('user123'));
});

test('a hash with a given salt is reproducible', () => {
  assert.equal(hashPassword('user123', 'abecker'), hashPassword('user123', 'abecker'));
});

// The seeded rows are built by a generator that salts with the login. If this
// breaks, every seeded account stops being able to log in.
test('the seeded hash for mkoellges verifies', () => {
  const stored = 'mkoellges$a448254ace313c943aa6778e238269e847dcf95a1afb19b443810b964399d660';
  assert.equal(verifyPassword('manager123', stored), true);
  assert.equal(verifyPassword('user123', stored), false);
});

test('a malformed stored hash is refused rather than throwing', () => {
  for (const bad of ['', 'nosalt', 'a$b$c', null, undefined, 'x$']) {
    assert.equal(verifyPassword('manager123', bad), false, String(bad));
  }
});

test('a signed session reads back as what went in', () => {
  const payload = { login: 'abecker', rolle: 'benutzer', pers_id: 1, exp: Date.now() + 1000 };
  const token = signSession(payload, 'geheim');
  assert.deepEqual(readSession(token, 'geheim'), payload);
});

test('a session signed with one secret is refused by another', () => {
  const token = signSession({ login: 'abecker', exp: Date.now() + 1000 }, 'geheim');
  assert.equal(readSession(token, 'anders'), null);
});

// One flipped character in the signature must be enough.
test('a tampered signature is refused', () => {
  const token = signSession({ login: 'abecker', exp: Date.now() + 1000 }, 'geheim');
  const [body, sig] = token.split('.');
  const flipped = (sig[0] === 'A' ? 'B' : 'A') + sig.slice(1);
  assert.equal(readSession(`${body}.${flipped}`, 'geheim'), null);
});

// Changing the role in the payload invalidates the signature, which is the whole
// point of signing it rather than trusting it.
test('a tampered payload is refused', () => {
  const token = signSession({ login: 'abecker', rolle: 'benutzer', exp: Date.now() + 1000 }, 'geheim');
  const [, sig] = token.split('.');
  const forged = Buffer.from(JSON.stringify({ login: 'abecker', rolle: 'admin', exp: Date.now() + 1000 }))
    .toString('base64url');
  assert.equal(readSession(`${forged}.${sig}`, 'geheim'), null);
});

test('an expired session is refused even though it is correctly signed', () => {
  const token = signSession({ login: 'abecker', exp: Date.now() - 1 }, 'geheim');
  assert.equal(readSession(token, 'geheim'), null);
});

test('rubbish is refused rather than throwing', () => {
  for (const bad of ['', 'x', 'a.b', null, undefined, 'a.b.c']) {
    assert.equal(readSession(bad, 'geheim'), null, String(bad));
  }
});

test('cookies are parsed out of a header', () => {
  assert.deepEqual(parseCookies('sitzung=abc; andere=xyz'), { sitzung: 'abc', andere: 'xyz' });
  assert.deepEqual(parseCookies('sitzung=a%3Db'), { sitzung: 'a=b' });
  assert.deepEqual(parseCookies(''), {});
  assert.deepEqual(parseCookies(undefined), {});
});

test('the cookie name is the one the rest of the app expects', () => {
  assert.equal(COOKIE_NAME, 'sitzung');
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `cd app && npm test`
Expected: `auth.test.js` fails to load, `Cannot find module '../auth.js'`. The other 65 tests still pass.

- [ ] **Step 3: Write `app/auth.js`**

```javascript
// Password hashing and session signing. Deliberately free of express, pg and
// process.env: everything here is a pure function of its arguments, which is
// what lets auth.test.js run without a database or a server.
//
// No dependency is added for any of this. Node ships scrypt and HMAC, and the
// session is a signed cookie rather than a server-side store because the
// deployment runs two replicas and a session held in one process would log
// people out whenever a request landed on the other one.
import { scryptSync, timingSafeEqual, createHmac, randomBytes } from 'node:crypto';

export const COOKIE_NAME = 'sitzung';

const KEYLEN = 32;

// salt defaults to random. The seed generator passes the login instead, so the
// seeded rows can be regenerated byte for byte.
export function hashPassword(password, salt = randomBytes(16).toString('hex')) {
  return `${salt}$${scryptSync(password, salt, KEYLEN).toString('hex')}`;
}

// Returns false rather than throwing on anything malformed. A stored value that
// does not look like a hash is a broken row, not a caller mistake, and the
// caller has exactly one sensible response either way.
export function verifyPassword(password, stored) {
  const parts = String(stored ?? '').split('$');
  if (parts.length !== 2) return false;
  const [salt, key] = parts;
  if (!salt || !key) return false;
  let want;
  try {
    want = Buffer.from(key, 'hex');
  } catch {
    return false;
  }
  const got = scryptSync(password, salt, KEYLEN);
  // timingSafeEqual throws on a length mismatch, so the length is checked first.
  return want.length === got.length && timingSafeEqual(want, got);
}

// body.signature, both base64url. The payload is readable by anyone holding the
// cookie, which is fine: it says who you are, not what you may do. The signature
// is what stops it being edited.
export function signSession(payload, secret) {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${body}.${createHmac('sha256', secret).update(body).digest('base64url')}`;
}

export function readSession(token, secret) {
  const parts = String(token ?? '').split('.');
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  if (!body || !sig) return null;

  const want = createHmac('sha256', secret).update(body).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(want);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;

  let payload;
  try {
    payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  // An unsigned or missing expiry would make the cookie valid forever.
  if (typeof payload?.exp !== 'number' || payload.exp < Date.now()) return null;
  return payload;
}

// Express does not parse cookies and the app adds no dependency to do it.
export function parseCookies(header) {
  const out = {};
  for (const part of String(header ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    const name = part.slice(0, i).trim();
    if (!name) continue;
    try {
      out[name] = decodeURIComponent(part.slice(i + 1).trim());
    } catch {
      out[name] = part.slice(i + 1).trim();
    }
  }
  return out;
}
```

- [ ] **Step 4: Give the test runs a session secret**

In `app/test/run-tests.sh`, next to `export STAGE=TEST`:

```bash
export STAGE=TEST
# The application refuses to start without this. Any value works for a test run;
# what matters is that it is set, the same way the cluster sets it from a Secret.
export SESSION_SECRET=test-secret-not-used-anywhere-real
export COOKIE_INSECURE=1
```

In `app/test/container.sh`, add the same two variables to the `docker run` that starts the container under test, as `-e SESSION_SECRET=...` and `-e COOKIE_INSECURE=1`.

- [ ] **Step 5: Run the tests to verify they pass**

Run: `cd app && npm test`
Expected: all tests pass, 65 existing plus 13 new in `auth.test.js`.

- [ ] **Step 6: Hand the commit to the user**

```bash
git add app/auth.js app/test/auth.test.js app/test/run-tests.sh app/test/container.sh
git commit -m "feat(auth): add password hashing and signed session cookies"
```

---

### Task 3: Login, logout, and the API session gate

**Files:**
- Create: `app/routes/auth.js`, `app/middleware.js`
- Modify: `app/server.js`
- Modify: `app/test/api.test.js`

**Interfaces:**
- Consumes: `auth.js` from Task 2, the `benutzer` table from Task 1.
- Produces: `POST /api/login {login, passwort}` setting the cookie and answering `{login, name, vorname, rolle, pers_id}`; `POST /api/logout` clearing it; `GET /api/me` answering the same shape or 401. From `middleware.js`: `sessionGate(req, res, next)` which sets `req.benutzer` or answers 401, and `requireAdmin(req, res, next)`. Tasks 4, 8 and 9 use both.

- [ ] **Step 1: Write the failing tests**

At the top of `app/test/api.test.js`, after the existing imports, add the helper every later test needs:

```javascript
// Every request now needs a session. The suite logs in once as the administrator
// and carries the cookie, so what the existing tests assert does not change.
let cookie = '';

async function login(login, passwort) {
  const res = await fetch(`${base}/api/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ login, passwort }),
  });
  const setCookie = res.headers.getSetCookie?.()[0] ?? res.headers.get('set-cookie') ?? '';
  return { res, cookie: setCookie.split(';')[0] };
}

// Wraps fetch so every existing call carries the admin cookie without each test
// having to remember. Existing tests keep calling fetch(); this replaces it.
const bareFetch = globalThis.fetch;
globalThis.fetch = (url, options = {}) => bareFetch(url, {
  ...options,
  headers: { ...(options.headers ?? {}), ...(cookie ? { cookie } : {}) },
});
```

and extend the existing `before` hook so it logs in:

```javascript
before(async () => {
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  const admin = await login('mkoellges', 'manager123');
  assert.equal(admin.res.status, 200, 'the suite could not log in as mkoellges');
  cookie = admin.cookie;
});
```

Then append a new section:

```javascript
// --- login ------------------------------------------------------------------

test('login with the right password sets a cookie and names the user', async () => {
  const { res, cookie: c } = await login('mkoellges', 'manager123');
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.login, 'mkoellges');
  assert.equal(body.rolle, 'admin');
  assert.equal(body.pers_id, null);
  assert.match(c, /^sitzung=/);
});

test('a normal account logs in and carries its person', async () => {
  const { res } = await login('abecker', 'user123');
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.rolle, 'benutzer');
  assert.equal(body.pers_id, 1);
  assert.equal(body.name, 'Becker');
  assert.equal(body.vorname, 'Anna');
});

test('the umlaut logins are the transliterated ones', async () => {
  for (const l of ['skrueger', 'skoehler', 'okoenig']) {
    const { res } = await login(l, 'user123');
    assert.equal(res.status, 200, l);
  }
});

test('a wrong password and an unknown user are refused the same way', async () => {
  const wrong = await login('mkoellges', 'falsch');
  assert.equal(wrong.res.status, 401);
  const unknown = await login('gibtesnicht', 'manager123');
  assert.equal(unknown.res.status, 401);
  // The message must not say which of the two it was.
  assert.deepEqual(await wrong.res.json(), await unknown.res.json());
});

test('a request with no cookie is refused', async () => {
  const res = await bareFetch(`${base}/api/personal`);
  assert.equal(res.status, 401);
});

test('a request with a tampered cookie is refused', async () => {
  const [name, value] = cookie.split('=');
  const broken = `${name}=${value.slice(0, -1)}${value.at(-1) === 'A' ? 'B' : 'A'}`;
  const res = await bareFetch(`${base}/api/personal`, { headers: { cookie: broken } });
  assert.equal(res.status, 401);
});

test('me answers for the current session and 401 without one', async () => {
  const mine = await (await fetch(`${base}/api/me`)).json();
  assert.equal(mine.login, 'mkoellges');
  assert.equal(mine.rolle, 'admin');
  const none = await bareFetch(`${base}/api/me`);
  assert.equal(none.status, 401);
});

test('logout clears the cookie', async () => {
  const res = await fetch(`${base}/api/logout`, { method: 'POST' });
  assert.equal(res.status, 204);
  const setCookie = res.headers.getSetCookie?.()[0] ?? res.headers.get('set-cookie') ?? '';
  assert.match(setCookie, /sitzung=;/);
});

test('healthz and meta stay open, because the login page needs them', async () => {
  assert.equal((await bareFetch(`${base}/healthz`)).status, 200);
  assert.equal((await bareFetch(`${base}/api/meta`)).status, 200);
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `cd app && npm test`
Expected: the `before` hook fails with `the suite could not log in as mkoellges`, so every test in `api.test.js` fails. `auth.test.js` and `pages.test.js` still pass. This is the largest failing state in the plan and it is expected.

- [ ] **Step 3: Write `app/middleware.js`**

```javascript
// The two gates. Kept out of server.js so both can be unit-reasoned about in one
// place, and out of the routes so no route can forget to apply one.
import { readSession, parseCookies, COOKIE_NAME } from './auth.js';

// Read once. A missing secret is a deployment mistake and the app must not come
// up pretending otherwise: with two replicas, a per-process secret would mean
// each pod rejecting the other's cookies.
export const SESSION_SECRET = process.env.SESSION_SECRET;
if (!SESSION_SECRET) {
  throw new Error('SESSION_SECRET is not set. The application cannot sign sessions.');
}

// Attaches req.benutzer or answers 401. Never redirects: this is for /api, whose
// callers are fetch(), and a redirect would arrive as a confusing 200.
export function sessionGate(req, res, next) {
  const token = parseCookies(req.headers.cookie)[COOKIE_NAME];
  const session = readSession(token, SESSION_SECRET);
  if (!session) return res.status(401).json({ error: 'Nicht angemeldet.' });
  req.benutzer = session;
  next();
}

// 403 rather than 401: the caller is logged in, and the answer is no rather
// than "log in first".
export function requireAdmin(req, res, next) {
  if (req.benutzer?.rolle !== 'admin') {
    return res.status(403).json({ error: 'Dafür fehlen die Rechte.' });
  }
  next();
}
```

- [ ] **Step 4: Write `app/routes/auth.js`**

```javascript
import { Router } from 'express';
import { q } from '../db.js';
import { sendError } from '../errors.js';
import { verifyPassword, signSession, COOKIE_NAME } from '../auth.js';
import { SESSION_SECRET } from '../middleware.js';

const router = Router();

const ACHT_STUNDEN = 8 * 60 * 60 * 1000;

// The account plus the name to greet somebody by. A left join, because the
// administrator has no personal row.
const SELECT_BENUTZER = `
  select b.benutzer_id, b.login, b.passwort, b.rolle, b.pers_id,
         p.name, p.vorname
    from benutzer b
    left join personal p on p.pers_id = b.pers_id
   where b.login = $1`;

function cookieOptions() {
  return {
    httpOnly: true,
    sameSite: 'strict',
    path: '/',
    maxAge: ACHT_STUNDEN,
    // Plain HTTP locally and in the container test. Behind the gateway it is TLS
    // and the cookie must not travel without it.
    secure: process.env.COOKIE_INSECURE !== '1',
  };
}

const oeffentlich = (b) => ({
  login: b.login, name: b.name ?? null, vorname: b.vorname ?? null,
  rolle: b.rolle, pers_id: b.pers_id ?? null,
});

router.post('/login', async (req, res) => {
  const { login, passwort } = req.body ?? {};
  try {
    const [row] = await q(SELECT_BENUTZER, [String(login ?? '')]);
    // One message and one status for both cases. Saying which of the two was
    // wrong tells an attacker which logins exist.
    const falsch = () => res.status(401).json({ error: 'Anmeldung fehlgeschlagen.' });
    if (!row) return falsch();
    if (!verifyPassword(String(passwort ?? ''), row.passwort)) return falsch();

    const token = signSession({
      login: row.login, rolle: row.rolle, pers_id: row.pers_id ?? null,
      exp: Date.now() + ACHT_STUNDEN,
    }, SESSION_SECRET);
    res.cookie(COOKIE_NAME, token, cookieOptions());
    res.json(oeffentlich(row));
  } catch (err) {
    sendError(res, err);
  }
});

router.post('/logout', (_req, res) => {
  res.clearCookie(COOKIE_NAME, { ...cookieOptions(), maxAge: undefined });
  res.status(204).end();
});

export default router;
```

- [ ] **Step 5: Wire it into `app/server.js`**

Add the imports:

```javascript
import { q } from './db.js';
import authRouter from './routes/auth.js';
import { sessionGate } from './middleware.js';
```

Mount login and logout before the gate, then the gate, then `/api/me`, then everything else:

```javascript
  // Open: the login page shows the stage and the pod so you can see which
  // environment you are signing in to, and neither may need a session.
  app.use('/api', authRouter);

  // Everything from here down needs one.
  app.use('/api', sessionGate);

  app.get('/api/me', async (req, res) => {
    const [row] = await q(
      `select b.login, b.rolle, b.pers_id, p.name, p.vorname
         from benutzer b
         left join personal p on p.pers_id = b.pers_id
        where b.login = $1`,
      [req.benutzer.login]);
    // The account can be gone while a cookie is still valid.
    if (!row) return res.status(401).json({ error: 'Nicht angemeldet.' });
    res.json({
      login: row.login, name: row.name ?? null, vorname: row.vorname ?? null,
      rolle: row.rolle, pers_id: row.pers_id ?? null,
    });
  });

  app.use('/api/abteilung', abteilungRouter);
```

`/healthz` and `/api/meta` are registered above this block already, so they stay open.

- [ ] **Step 6: Run the tests to verify they pass**

Run: `cd app && npm test`
Expected: all tests pass. `api.test.js` now has 9 more.

- [ ] **Step 7: Hand the commit to the user**

```bash
git add app/middleware.js app/routes/auth.js app/server.js app/test/api.test.js
git commit -m "feat(auth): add login, logout and the API session gate"
```

---

### Task 4: The menu tree and the page guard

**Files:**
- Create: `app/public/nav-tree.js`, `app/public/login.html`
- Modify: `app/server.js`, `app/middleware.js`
- Modify: `app/test/api.test.js`

**Interfaces:**
- Consumes: `sessionGate` from Task 3.
- Produces: `NAV` from `nav-tree.js`, an array of `{ label, href?, rolle?, kinder? }`; `pageGuard(req, res, next)` from `middleware.js`; `adminSeiten()` returning the set of admin-only `href` values. Task 5 renders `NAV`.

- [ ] **Step 1: Write the failing tests**

Append to `app/test/api.test.js`:

```javascript
// --- page guard -------------------------------------------------------------

test('a page without a session redirects to the login', async () => {
  const res = await bareFetch(`${base}/mitarbeiter.html`, { redirect: 'manual' });
  assert.equal(res.status, 302);
  assert.equal(res.headers.get('location'), '/login.html');
});

test('the login page itself is reachable without a session', async () => {
  assert.equal((await bareFetch(`${base}/login.html`)).status, 200);
});

test('an admin page is refused to a normal account with 403, not a redirect', async () => {
  const { cookie: c } = await login('abecker', 'user123');
  const res = await bareFetch(`${base}/mitarbeiter.html`, {
    headers: { cookie: c }, redirect: 'manual',
  });
  assert.equal(res.status, 403);
});

test('a normal account reaches the vacation pages', async () => {
  const { cookie: c } = await login('abecker', 'user123');
  for (const page of ['urlaub-planung.html', 'urlaub-uebersicht.html']) {
    const res = await bareFetch(`${base}/${page}`, { headers: { cookie: c } });
    assert.equal(res.status, 200, page);
  }
});

test('every admin page in the tree is refused to a normal account', async () => {
  const { adminSeiten } = await import('../middleware.js');
  const { cookie: c } = await login('abecker', 'user123');
  const seiten = [...adminSeiten()];
  assert.ok(seiten.length >= 4, 'the tree declares no admin pages');
  for (const href of seiten) {
    const res = await bareFetch(`${base}/${href}`, { headers: { cookie: c }, redirect: 'manual' });
    assert.equal(res.status, 403, href);
  }
});

test('static assets that are not pages stay reachable, or the login page breaks', async () => {
  for (const asset of ['style.css', 'logo.png']) {
    assert.equal((await bareFetch(`${base}/${asset}`)).status, 200, asset);
  }
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `cd app && npm test`
Expected: the six new tests fail. `mitarbeiter.html` answers 200 without a session, and `login.html` and `urlaub-planung.html` answer 404 because neither exists yet.

- [ ] **Step 3: Write `app/public/nav-tree.js`**

```javascript
// The menu, once. The browser imports this to draw itself and the server imports
// it to decide which pages an administrator may open, so a page cannot be hidden
// from the menu while staying open to anyone who types the URL.
//
// Both sides can import it because the server is already "type": "module" and
// the browser loads it with <script type="module">. No build step is involved.
//
// rolle on an entry means only that role sees it. A group with no visible child
// is not drawn at all.
export const NAV = [
  { label: 'Home', href: 'index.html' },
  {
    label: 'Urlaubsplanung',
    kinder: [
      { label: 'Planung', href: 'urlaub-planung.html' },
      { label: 'Übersicht', href: 'urlaub-uebersicht.html' },
      { label: 'Genehmigen', href: 'urlaub-genehmigen.html', rolle: 'admin' },
    ],
  },
  {
    label: 'Stammdaten',
    rolle: 'admin',
    kinder: [
      { label: 'Mitarbeiter', href: 'mitarbeiter.html' },
      { label: 'Positionen', href: 'jobs.html' },
      { label: 'Abteilungen', href: 'abteilungen.html' },
    ],
  },
  {
    label: 'Auswertung',
    rolle: 'admin',
    kinder: [
      { label: 'Organigramm', href: 'organigramm.html' },
      { label: 'Personalkosten', href: 'report.html' },
    ],
  },
];

// Every page in the tree, flattened, with the role it needs. A group's role is
// inherited by its children, so Stammdaten being admin makes all three of its
// pages admin without repeating it.
export function seiten() {
  const out = [];
  for (const eintrag of NAV) {
    if (eintrag.href) out.push({ href: eintrag.href, rolle: eintrag.rolle ?? null });
    for (const kind of eintrag.kinder ?? []) {
      out.push({ href: kind.href, rolle: kind.rolle ?? eintrag.rolle ?? null });
    }
  }
  return out;
}
```

- [ ] **Step 4: Add the page guard to `app/middleware.js`**

```javascript
import { NAV, seiten } from './public/nav-tree.js';

// The admin-only pages, taken from the same tree the menu draws itself from.
// Computed once: the tree is a module constant.
const ADMIN_SEITEN = new Set(seiten().filter((s) => s.rolle === 'admin').map((s) => s.href));

export const adminSeiten = () => ADMIN_SEITEN;

// Guards the HTML pages. Assets are left alone: the login page needs the
// stylesheet and the logo before anybody has a session.
export function pageGuard(req, res, next) {
  const pfad = req.path === '/' ? '/index.html' : req.path;
  if (!pfad.endsWith('.html')) return next();
  if (pfad === '/login.html') return next();

  const token = parseCookies(req.headers.cookie)[COOKIE_NAME];
  const session = readSession(token, SESSION_SECRET);
  // A browser asking for a page gets sent somewhere it can do something about
  // it, unlike fetch(), which gets a status.
  if (!session) return res.redirect('/login.html');

  if (ADMIN_SEITEN.has(pfad.slice(1)) && session.rolle !== 'admin') {
    return res.status(403).send('Dafür fehlen die Rechte.');
  }
  next();
}
```

Add `NAV` to the import even though only `seiten` is used here, so the file that owns the rule is visible at the top of the guard. Remove it if the linter objects; there is no linter in this repo.

- [ ] **Step 5: Create `app/public/login.html`**

```html
<!DOCTYPE html>
<html lang="de">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Anmelden · example-app</title>
  <link rel="stylesheet" href="style.css?v=3.3.0">
</head>
<body>
  <div class="wrapper flat">
    <div class="page login">
      <img class="login-logo" src="logo.png" alt="">
      <h1>Anmelden</h1>
      <div class="meta" id="meta"></div>
      <div class="notice" id="notice" hidden></div>
      <form class="edit" id="login-form">
        <label>Benutzername<input name="login" type="text" autocomplete="username" required autofocus></label>
        <label>Passwort<input name="passwort" type="password" autocomplete="current-password" required></label>
        <div class="actions"><button class="act" type="submit">Anmelden</button></div>
      </form>
    </div>
  </div>
  <script src="login.js?v=3.3.0"></script>
</body>
</html>
```

And `app/public/login.js`:

```javascript
// The only page outside the guard, so it carries no navigation and cannot use
// nav.js. It shows the stage and the pod for the same reason every other page
// does: you should be able to see which environment you are signing in to.
async function meta() {
  const r = await fetch('/api/meta');
  if (!r.ok) return;
  const m = await r.json();
  document.querySelector('#meta').innerHTML =
    `Stage <span class="stage">${m.stage}</span> · Node <span class="node">${m.hostname}</span>`;
}

document.querySelector('#login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const form = e.target;
  const body = {
    login: form.querySelector('[name="login"]').value,
    passwort: form.querySelector('[name="passwort"]').value,
  };
  const r = await fetch('/api/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (r.ok) {
    // Straight to the one page every role can open.
    window.location.href = 'urlaub-planung.html';
    return;
  }
  const box = document.querySelector('#notice');
  box.className = 'notice error';
  box.textContent = 'Anmeldung fehlgeschlagen.';
  box.hidden = false;
});

meta();
```

Add to `app/public/style.css`:

```css
.page.login { max-width: 460px; margin: 80px auto; }
.page.login form.edit { grid-template-columns: 1fr; }
.login-logo { width: 160px; margin-bottom: 20px; }
```

- [ ] **Step 6: Mount the guard in `app/server.js`**

Immediately before `app.use(express.static(...))`:

```javascript
  // Before static, so a page cannot be served to somebody who may not have it.
  app.use(pageGuard);
  app.use(express.static(join(here, 'public')));
```

and add `pageGuard` to the `middleware.js` import.

- [ ] **Step 7: Create the three pages the tree names but nothing has built yet**

The tree in step 3 points at `urlaub-planung.html`, `urlaub-uebersicht.html` and `urlaub-genehmigen.html`. Tasks 6 and 9 finish them, but Task 5's `pages.test.js` asserts that every page in the tree exists on disk, and it would fail on all three. Create them now:

```bash
cd app/public
cp urlaub.html urlaub-planung.html
cp report.html urlaub-uebersicht.html
cp report.html urlaub-genehmigen.html
```

Then in `urlaub-uebersicht.html` and `urlaub-genehmigen.html` change the `<title>` to `Übersicht · example-app` and `Genehmigen · example-app`, and mark the right navigation entry active in each. Their content is wrong and Tasks 6 and 9 replace it; what matters here is that the files exist and are served.

Leave `urlaub.html` and `report.html` in place. Task 6 deletes the first and trims the second.

- [ ] **Step 8: Run the tests to verify they pass**

Run: `cd app && npm test`
Expected: all tests pass.

- [ ] **Step 9: Hand the commit to the user**

```bash
git add app/public app/middleware.js app/server.js app/test/api.test.js
git commit -m "feat(auth): guard the pages and add the login screen"
```

---

### Task 5: Render the navigation from the tree

**Files:**
- Create: `app/public/nav.js`
- Modify: all pages in `app/public/*.html` except `login.html`
- Modify: `app/public/style.css`
- Modify: `app/test/pages.test.js`

**Interfaces:**
- Consumes: `NAV` from Task 4, `GET /api/me` from Task 3.
- Produces: pages that carry `<nav id="nav"></nav>` and load `nav.js` as a module. No page holds a navigation bar any more.

- [ ] **Step 1: Rewrite `app/test/pages.test.js`**

Replace the whole file:

```javascript
// Navigation and page wiring, checked against the files on disk. No database and
// no server.
//
// This used to compare seven hand written navigation bars to each other, which
// is what you do when the navigation is copied into every page. It is now in one
// module, so the test checks that module and checks that no page has quietly
// grown a copy of it again.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, access, readdir } from 'node:fs/promises';
import { NAV, seiten } from '../public/nav-tree.js';

const DIR = new URL('../public/', import.meta.url);
const html = (file) => readFile(new URL(file, DIR), 'utf8');

// Every page the tree points at, plus the login page, which is deliberately
// outside the tree because there is nothing to navigate to yet.
const IM_BAUM = seiten().map((s) => s.href);
const ALLE_SEITEN = [...IM_BAUM, 'login.html'];

test('every page the tree points at exists', async () => {
  for (const href of IM_BAUM) await access(new URL(href, DIR));
});

test('the tree covers every page on disk, so nothing is unreachable', async () => {
  const aufPlatte = (await readdir(DIR)).filter((f) => f.endsWith('.html'));
  assert.deepEqual([...aufPlatte].sort(), [...ALLE_SEITEN].sort());
});

test('the tree groups the pages the way the design says', () => {
  assert.deepEqual(NAV.map((e) => e.label),
    ['Home', 'Urlaubsplanung', 'Stammdaten', 'Auswertung']);
  const urlaub = NAV.find((e) => e.label === 'Urlaubsplanung');
  assert.deepEqual(urlaub.kinder.map((k) => k.label), ['Planung', 'Übersicht', 'Genehmigen']);
});

// A group's role reaches its children. Stammdaten is admin, so all three of its
// pages are, without saying so three times.
test('roles are inherited by a group\'s children', () => {
  const byHref = Object.fromEntries(seiten().map((s) => [s.href, s.rolle]));
  assert.equal(byHref['mitarbeiter.html'], 'admin');
  assert.equal(byHref['jobs.html'], 'admin');
  assert.equal(byHref['report.html'], 'admin');
  assert.equal(byHref['urlaub-genehmigen.html'], 'admin');
  assert.equal(byHref['urlaub-planung.html'], null);
  assert.equal(byHref['urlaub-uebersicht.html'], null);
  assert.equal(byHref['index.html'], null);
});

test('every page except the login carries the nav placeholder and loads nav.js', async () => {
  for (const file of IM_BAUM) {
    const source = await html(file);
    assert.match(source, /<nav id="nav"><\/nav>/, `${file} has no nav placeholder`);
    assert.match(source, /<script type="module" src="nav\.js(\?v=[^"]*)?"><\/script>/,
      `${file} does not load nav.js`);
  }
});

test('the login page carries neither', async () => {
  const source = await html('login.html');
  assert.doesNotMatch(source, /<nav/);
  assert.doesNotMatch(source, /nav\.js/);
});

// The whole point of the change. If this fails, somebody pasted a menu back in.
test('no page holds a hand written navigation bar', async () => {
  for (const file of ALLE_SEITEN) {
    const source = await html(file);
    assert.doesNotMatch(source, /<nav class="navbar">/, `${file} has a hand written navbar`);
    assert.doesNotMatch(source, /<li><a[^>]*href="[a-z-]+\.html"/, `${file} has hand written menu links`);
  }
});

test('every page carries the About button and loads about.js', async () => {
  for (const file of IM_BAUM) {
    const source = await html(file);
    assert.match(source, /<button[^>]*id="about-open"[^>]*>About<\/button>/, `${file} has no About button`);
    assert.match(source, /<script src="about\.js(\?v=[^"]*)?"><\/script>/, `${file} does not load about.js`);
  }
});

test('no page carries a placeholder link', async () => {
  for (const file of ALLE_SEITEN) {
    assert.ok(!(await html(file)).includes('href="#"'), `${file} has a placeholder link`);
  }
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `cd app && npm test`
Expected: `pages.test.js` fails on the nav placeholder, on `nav.js` not being loaded, and on every page still holding a hand written navbar. `urlaub.html` also fails the "tree covers every page on disk" check, because Task 4 left it in place. That last one is expected and Task 6 removes it.

- [ ] **Step 3: Write `app/public/nav.js`**

```javascript
// Draws the menu from nav-tree.js, filtered by who is logged in, and puts the
// current user and a logout button next to it.
//
// A module, not a plain script, because it imports the tree the server also
// imports. That is the whole reason there is only one copy of the rules.
import { NAV } from './nav-tree.js';

function esc(v) {
  return String(v).replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

const darf = (eintrag, rolle) => !eintrag.rolle || eintrag.rolle === rolle;

// The file name of the page being viewed, so the right entry can be marked.
const aktuell = () => window.location.pathname.split('/').pop() || 'index.html';

function baum(rolle) {
  const hier = aktuell();
  const teile = [];

  for (const eintrag of NAV) {
    if (!darf(eintrag, rolle)) continue;

    if (eintrag.href) {
      const aktiv = eintrag.href === hier ? ' aktiv' : '';
      teile.push(`<li class="nav-blatt"><a class="nav-link${aktiv}" href="${esc(eintrag.href)}">${esc(eintrag.label)}</a></li>`);
      continue;
    }

    // A group whose children are all hidden is not drawn at all, rather than
    // drawn empty.
    const kinder = (eintrag.kinder ?? []).filter((k) => darf(k, rolle));
    if (kinder.length === 0) continue;

    const offen = kinder.some((k) => k.href === hier);
    const liste = kinder.map((k) => {
      const aktiv = k.href === hier ? ' aktiv' : '';
      return `<li><a class="nav-link${aktiv}" href="${esc(k.href)}">${esc(k.label)}</a></li>`;
    }).join('');

    teile.push(`<li class="nav-gruppe">
      <details${offen ? ' open' : ''}>
        <summary>${esc(eintrag.label)}</summary>
        <ul>${liste}</ul>
      </details>
    </li>`);
  }

  return `<ul class="nav-baum">${teile.join('')}</ul>`;
}

async function boot() {
  const r = await fetch('/api/me');
  // The page guard means this should not happen, but a cookie can expire between
  // the page loading and this call.
  if (!r.ok) { window.location.href = 'login.html'; return; }
  const ich = await r.json();

  const wer = ich.vorname ? `${ich.vorname} ${ich.name}` : ich.login;
  document.querySelector('#nav').innerHTML = `
    <img class="logo" src="logo.png" alt="">
    ${baum(ich.rolle)}
    <div class="nav-wer">
      <span class="wer-name">${esc(wer)}</span>
      <button class="about-nav" id="about-open" type="button">About</button>
      <button class="about-nav" id="abmelden" type="button">Abmelden</button>
    </div>`;

  document.querySelector('#abmelden').addEventListener('click', async () => {
    await fetch('/api/logout', { method: 'POST' });
    window.location.href = 'login.html';
  });

  // about.js binds to #about-open on load, and this button did not exist then.
  window.dispatchEvent(new CustomEvent('nav-bereit'));
}

boot();
```

- [ ] **Step 4: Make `about.js` wait for the button**

Read `app/public/about.js` first and find the line that binds the click handler. It looks like `document.querySelector('#about-open').addEventListener('click', <handler>)` at the bottom of the file. That runs at load time, and `#about-open` is now drawn by `nav.js` afterwards, so as written it throws on null and the About button never works again.

Replace that single line with:

```javascript
// The button is drawn by nav.js, which finishes after this file has loaded, so
// binding happens on its signal as well as immediately. Binding twice is
// harmless: only one of the two calls finds the button.
function bindAbout() {
  const btn = document.querySelector('#about-open');
  if (btn) btn.addEventListener('click', <handler>);
}
window.addEventListener('nav-bereit', bindAbout);
bindAbout();
```

putting the handler that line already used in place of `<handler>`. Change nothing else in the file.

- [ ] **Step 5: Replace the navbar in every page**

In each of `index.html`, `mitarbeiter.html`, `jobs.html`, `abteilungen.html`, `organigramm.html`, `report.html`, `urlaub-planung.html` and `urlaub-uebersicht.html`, delete the whole `<nav class="navbar"> ... </nav>` block and put in its place:

```html
    <nav id="nav"></nav>
```

Then add, next to the existing script tags:

```html
  <script type="module" src="nav.js?v=3.3.0"></script>
```

- [ ] **Step 6: Style the tree in `app/public/style.css`**

Replace the `.navbar` rules with:

```css
#nav {
	position: fixed; top: 0; left: 0; width: 100%; height: 80px;
	background: rgba(0, 0, 0, .4);
	display: flex; align-items: center; gap: 24px;
	padding: 0 40px; box-sizing: border-box; z-index: 20;
}
#nav .logo { width: 120px; height: auto; }

.nav-baum { display: flex; align-items: center; gap: 6px; list-style: none; margin: 0; padding: 0; }
.nav-baum > li { position: relative; }
.nav-link {
	display: block; padding: 6px 13px; font-size: 18px; color: #fff;
	text-decoration: none; border-radius: 3px; transition: .3s;
}
.nav-link:hover { background: rgba(255, 255, 255, .15); }
.nav-link.aktiv { background: #ff0000; }

.nav-gruppe summary {
	list-style: none; cursor: pointer; padding: 6px 13px; font-size: 18px;
	color: #fff; border-radius: 3px; user-select: none;
}
.nav-gruppe summary::-webkit-details-marker { display: none; }
.nav-gruppe summary::after { content: ' \25be'; opacity: .7; }
.nav-gruppe summary:hover { background: rgba(255, 255, 255, .15); }
/* The open group's children hang below the bar rather than pushing it taller. */
.nav-gruppe details[open] > ul {
	position: absolute; top: 46px; left: 0; min-width: 200px;
	background: #1a1a19; border: 1px solid rgba(255, 255, 255, .18);
	border-radius: 4px; padding: 6px; list-style: none; margin: 0;
}
.nav-gruppe details[open] > ul .nav-link { font-size: 16px; }

.nav-wer { margin-left: auto; display: flex; align-items: center; gap: 14px; }
.wer-name { color: #c3c2b7; font-size: 14px; }
```

- [ ] **Step 7: Run the tests to verify they pass**

Run: `cd app && npm test`
Expected: everything passes except the "tree covers every page on disk" test, which still fails on the leftover `urlaub.html`. Task 6 removes it. Record that this is the only failure.

- [ ] **Step 8: Hand the commit to the user**

```bash
git add app/public app/test/pages.test.js
git commit -m "feat(ui): render the navigation from one role-filtered tree"
```

---

### Task 6: Split the pages

**Files:**
- Delete: `app/public/urlaub.html`
- Modify: `app/public/urlaub-planung.html`, `app/public/urlaub-uebersicht.html`, `app/public/report.html`
- Modify: `app/public/charts.js`

**Interfaces:**
- Consumes: the stubs from Task 4.
- Produces: three finished pages. `report.html` keeps only the salary charts; `urlaub-uebersicht.html` holds only the timeline.

- [ ] **Step 1: Run the tests and record the one expected failure**

Run: `cd app && npm test`
Expected: only `the tree covers every page on disk` fails, on the leftover `urlaub.html`.

- [ ] **Step 2: Delete `urlaub.html`**

```bash
git rm app/public/urlaub.html
```

`urlaub-planung.html` is its replacement and already exists from Task 4. Confirm its title says `Urlaub · example-app` and change it to `Urlaubsplanung · example-app`.

- [ ] **Step 3: Take the timeline out of `report.html`**

Remove the third `.chart` block, the one whose heading is `Urlaub im Jahresverlauf`, from `report.html`. It stays exactly as it is in `urlaub-uebersicht.html`. `report.html` keeps its KPI strip and its two salary charts.

- [ ] **Step 4: Finish `urlaub-uebersicht.html`**

It must hold the page heading `Urlaub im Jahresverlauf`, the meta line, the notice box, and the single `.chart` block with the year picker, the legend, `#urlaub-kpis`, `#chart-urlaub` and the `<details>` numbers table. It must **not** hold `#kpis`, `#chart-abteilung` or `#chart-position`.

- [ ] **Step 5: Split `charts.js` by what each page needs**

`charts.js` boots by drawing all three charts. Each page now needs part of it. Give `boot` two halves and pick by what the page contains:

```javascript
async function boot() {
  const m = await get('/api/meta');
  document.querySelector('#meta').innerHTML =
    `Stage <span class="stage">${esc(m.stage)}</span> · `
    + `Node <span class="node">${esc(m.hostname)}</span>`;

  // One file serves both pages, and each draws what it has containers for.
  // Asking the DOM is cheaper than a flag on window that both pages must
  // remember to set correctly.
  if (document.querySelector('#chart-abteilung')) await bootGehalt();
  if (document.querySelector('#chart-urlaub')) await bootUrlaub();

  wireTooltips(document.querySelector('.page'));
}
```

`bootGehalt` holds everything from `const gesamt = await get('/api/stats?by=gesamt')` down to the position table. `bootUrlaub` holds the year picker block and the first `renderUrlaub` call. Neither calls `wireTooltips`; `boot` does, once, at the end.

- [ ] **Step 6: Run the tests to verify they pass**

Run: `cd app && npm test`
Expected: all tests pass, including `the tree covers every page on disk`.

- [ ] **Step 7: Check both pages in a browser**

Start the app:

```bash
cd app
set -a; source test/db.sh; set +a
export STAGE=LOCAL PORT=8080 SESSION_SECRET=lokal COOKIE_INSECURE=1
db_up && node server.js
```

Log in as `mkoellges` / `manager123`. Confirm `report.html` shows two charts and no timeline, `urlaub-uebersicht.html` shows the timeline and no salary charts, and both still show tooltips. Then `db_down`.

- [ ] **Step 8: Hand the commit to the user**

```bash
git add app/public
git commit -m "refactor(ui): split the vacation overview off the salary report"
```

---

### Task 7: The `abgelehnt` status

**Files:**
- Modify: both `schema-configmap.yaml`
- Create: `docs/migrations/2026-08-15-urlaub-status-abgelehnt.md`
- Modify: `app/routes/urlaub.js`, `app/routes/urlaubsanspruch.js`, `app/routes/stats.js`
- Modify: `app/public/app.js`
- Modify: `app/test/api.test.js`

**Interfaces:**
- Consumes: the `urlaub` table.
- Produces: `status` accepts `abgelehnt`; every balance calculation excludes it. Task 9 sets it.

- [ ] **Step 1: Write the failing tests**

Append to `app/test/api.test.js`:

```javascript
// --- abgelehnt --------------------------------------------------------------

test('a refused period is accepted by the schema', async () => {
  const res = await fetch(`${base}/api/urlaub`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ pers_id: 30, von: '2026-03-02', bis: '2026-03-06', status: 'abgelehnt' }),
  });
  assert.equal(res.status, 201);
  const row = await res.json();
  assert.equal(row.status, 'abgelehnt');
  await fetch(`${base}/api/urlaub/${row.urlaub_id}`, { method: 'DELETE' });
});

// The point of keeping a refused row instead of deleting it: it stays visible
// and stops costing the person days.
test('a refused period does not count against the balance', async () => {
  const vorher = (await (await fetch(`${base}/api/stats?by=urlaub&jahr=2026`)).json())
    .find((r) => r.pers_id === 30);

  const created = await (await fetch(`${base}/api/urlaub`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ pers_id: 30, von: '2026-03-02', bis: '2026-03-06', status: 'abgelehnt' }),
  })).json();

  const nachher = (await (await fetch(`${base}/api/stats?by=urlaub&jahr=2026`)).json())
    .find((r) => r.pers_id === 30);
  assert.equal(nachher.rest, vorher.rest, 'a refused period changed the balance');
  assert.equal(nachher.tage_verplant, vorher.tage_verplant);
  assert.equal(nachher.tage_genommen, vorher.tage_genommen);

  // But it is still there to look at.
  const alle = await (await fetch(`${base}/api/urlaub?jahr=2026`)).json();
  assert.ok(alle.some((r) => r.urlaub_id === created.urlaub_id));

  await fetch(`${base}/api/urlaub/${created.urlaub_id}`, { method: 'DELETE' });
});

test('the entitlement view also ignores a refused period', async () => {
  const vorher = (await (await fetch(`${base}/api/urlaubsanspruch?jahr=2026`)).json())
    .find((r) => r.pers_id === 30);
  const created = await (await fetch(`${base}/api/urlaub`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ pers_id: 30, von: '2026-04-06', bis: '2026-04-10', status: 'abgelehnt' }),
  })).json();
  const nachher = (await (await fetch(`${base}/api/urlaubsanspruch?jahr=2026`)).json())
    .find((r) => r.pers_id === 30);
  assert.equal(nachher.rest, vorher.rest);
  assert.equal(nachher.verbraucht, vorher.verbraucht);
  await fetch(`${base}/api/urlaub/${created.urlaub_id}`, { method: 'DELETE' });
});

test('an unknown status is still refused', async () => {
  const res = await fetch(`${base}/api/urlaub`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ pers_id: 30, von: '2026-04-06', bis: '2026-04-10', status: 'vielleicht' }),
  });
  assert.equal(res.status, 400);
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `cd app && npm test`
Expected: the first three fail with 400 from `ruleBroken`, which does not yet know `abgelehnt`. The fourth passes already.

- [ ] **Step 3: Widen the constraint in both ConfigMaps**

In both `schema-configmap.yaml`, change the `urlaub` status check:

```sql
      status    varchar(10) NOT NULL CHECK (status IN ('geplant','genehmigt','genommen','abgelehnt')),
```

Add above it:

```sql
      -- abgelehnt is refused vacation. It stays in the table so the person who
      -- asked can see what happened, and counts for nothing.
```

- [ ] **Step 4: Write the migration note**

Create `docs/migrations/2026-08-15-urlaub-status-abgelehnt.md`:

```markdown
# urlaub: allow the status abgelehnt

Needed by: 4.0.0
Applies to: `example-app-test` (staging) and `example-app-prod` (production)

`CREATE TABLE IF NOT EXISTS` does not touch a table that already exists, so
widening a CHECK constraint in the ConfigMap has no effect on a database that has
already been seeded. Both databases need this applied by hand, as `manni`, before
the 4.0.0 image runs. A database created from scratch after this release already
has the wider constraint and needs nothing.

```sql
ALTER TABLE urlaub DROP CONSTRAINT urlaub_status_check;
ALTER TABLE urlaub ADD CONSTRAINT urlaub_status_check
  CHECK (status IN ('geplant','genehmigt','genommen','abgelehnt'));
```

Without it, approving is unaffected but refusing fails with a check violation,
which `errors.js` turns into 400 and the page reports as a rejected value. No
data is lost and the fix is to run the statement.

Verify:

```sql
select pg_get_constraintdef(oid) from pg_constraint where conname = 'urlaub_status_check';
```

The output must contain all four values.
```

- [ ] **Step 5: Teach the routes about it**

In `app/routes/urlaub.js`, `ruleBroken`:

```javascript
  if (!['geplant', 'genehmigt', 'genommen', 'abgelehnt'].includes(b.status)) {
    return 'Status muss geplant, genehmigt, genommen oder abgelehnt sein.';
  }
```

In `app/routes/urlaubsanspruch.js`, the lateral that sums consumed days gains a filter:

```javascript
       where u.pers_id = ua.pers_id
         and extract(year from u.von) = ua.jahr
         and u.status <> 'abgelehnt'
```

In `app/routes/stats.js`, the `tage` CTE in `URLAUB_BY_PERSON`:

```javascript
     where extract(year from u.von) = $1
       and u.status <> 'abgelehnt'
```

The `filter (where t.status in ('geplant','genehmigt'))` and `filter (where t.status = 'genommen')` clauses already exclude it by naming what they include, but the unfiltered `sum(t.werktage)` inside the `rest` expression does not, which is the one that would go wrong.

In `app/public/app.js`, the `urlaub` resource's status field:

```javascript
      { key: 'status', label: 'Status', options: { values: ['geplant', 'genehmigt', 'genommen', 'abgelehnt'] } },
```

- [ ] **Step 6: Run the tests to verify they pass**

Run: `cd app && npm test`
Expected: all tests pass.

- [ ] **Step 7: Hand the commit to the user**

```bash
git add k8s/database docs/migrations app/routes app/public/app.js app/test/api.test.js
git commit -m "feat(urlaub): add the abgelehnt status and exclude it from balances"
```

---

### Task 8: Role rules on the API

**Files:**
- Modify: `app/routes/urlaub.js`, `app/routes/urlaubsanspruch.js`, `app/routes/stats.js`
- Modify: `app/server.js`
- Modify: `app/test/api.test.js`

**Interfaces:**
- Consumes: `req.benutzer` from Task 3, `requireAdmin` from Task 3.
- Produces: the whole authorisation table from the spec, enforced.

- [ ] **Step 1: Write the failing tests**

Append to `app/test/api.test.js`:

```javascript
// --- what a normal account may do -------------------------------------------

// Its own fetch wrapper, because the module-level one carries the admin cookie.
async function alsBenutzer(pfad, options = {}) {
  const { cookie: c } = await login('abecker', 'user123');
  return bareFetch(`${base}${pfad}`, {
    ...options, headers: { ...(options.headers ?? {}), cookie: c },
  });
}

test('master data is closed to a normal account', async () => {
  for (const pfad of ['/api/personal', '/api/job', '/api/abteilung']) {
    assert.equal((await alsBenutzer(pfad)).status, 403, pfad);
  }
});

test('the salary statistics are closed to a normal account', async () => {
  for (const by of ['abteilung', 'position', 'gesamt']) {
    assert.equal((await alsBenutzer(`/api/stats?by=${by}`)).status, 403, by);
  }
});

test('a normal account sees only its own vacation', async () => {
  const rows = await (await alsBenutzer('/api/urlaub?jahr=2026')).json();
  assert.ok(rows.length > 0);
  assert.ok(rows.every((r) => r.pers_id === 1), 'somebody else\'s vacation leaked');
});

test('a normal account sees only its own entitlement, and cannot change it', async () => {
  const rows = await (await alsBenutzer('/api/urlaubsanspruch')).json();
  assert.ok(rows.every((r) => r.pers_id === 1));

  const post = await alsBenutzer('/api/urlaubsanspruch', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ pers_id: 1, jahr: 2029, tage_anspruch: 99, tage_uebertrag: 0 }),
  });
  assert.equal(post.status, 403);
});

test('the vacation statistics are filtered, not blocked', async () => {
  const rows = await (await alsBenutzer('/api/stats?by=urlaub&jahr=2026')).json();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].pers_id, 1);

  // The overview page reads this. Blocking it would half load the page.
  const total = await (await alsBenutzer('/api/stats?by=urlaub-gesamt&jahr=2026')).json();
  assert.equal(total.mitarbeiter, 1);
  assert.equal(total.summe_rest, rows[0].rest);
});

test('a normal account cannot plan for somebody else', async () => {
  const res = await alsBenutzer('/api/urlaub', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ pers_id: 2, von: '2026-03-02', bis: '2026-03-06', status: 'geplant' }),
  });
  assert.equal(res.status, 403);
});

test('a normal account cannot touch somebody else\'s row by id', async () => {
  // urlaub_id 175 belongs to person 30, not to abecker.
  const put = await alsBenutzer('/api/urlaub/175', {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ pers_id: 1, von: '2026-03-02', bis: '2026-03-06', status: 'geplant' }),
  });
  assert.equal(put.status, 403);
  assert.equal((await alsBenutzer('/api/urlaub/175', { method: 'DELETE' })).status, 403);
});

// Moving vacation that was already signed off means the approval no longer
// describes what was agreed.
test('a normal account\'s own edit falls back to geplant', async () => {
  const created = await (await alsBenutzer('/api/urlaub', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ pers_id: 1, von: '2026-03-02', bis: '2026-03-06', status: 'genehmigt' }),
  })).json();
  // Even asking for genehmigt on create gives geplant.
  assert.equal(created.status, 'geplant');

  // The admin approves it.
  await fetch(`${base}/api/urlaub/${created.urlaub_id}`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ pers_id: 1, von: '2026-03-02', bis: '2026-03-06', status: 'genehmigt' }),
  });

  // The owner moves it, and it needs approving again.
  const moved = await (await alsBenutzer(`/api/urlaub/${created.urlaub_id}`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ pers_id: 1, von: '2026-03-09', bis: '2026-03-13', status: 'genehmigt' }),
  })).json();
  assert.equal(moved.status, 'geplant');

  await fetch(`${base}/api/urlaub/${created.urlaub_id}`, { method: 'DELETE' });
});

test('an administrator is not restricted by any of this', async () => {
  const rows = await (await fetch(`${base}/api/urlaub?jahr=2026`)).json();
  assert.ok(new Set(rows.map((r) => r.pers_id)).size > 1);
  assert.equal((await fetch(`${base}/api/personal`)).status, 200);
  assert.equal((await fetch(`${base}/api/stats?by=gesamt`)).status, 200);
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `cd app && npm test`
Expected: the nine new tests fail. `abecker` currently sees everything, because nothing filters yet.

- [ ] **Step 3: Close the master data in `app/server.js`**

```javascript
  app.use('/api/abteilung', requireAdmin, abteilungRouter);
  app.use('/api/job', requireAdmin, jobRouter);
  app.use('/api/personal', requireAdmin, personalRouter);
```

and add `requireAdmin` to the `middleware.js` import.

- [ ] **Step 4: Filter `app/routes/stats.js`**

At the top of the handler:

```javascript
router.get('/', async (req, res) => {
  const by = req.query.by;
  const jahr = Number(req.query.jahr) || new Date().getFullYear();
  // A normal account sees its own row and nothing else. Passing the pers_id into
  // the query rather than filtering the result keeps the totals honest: they are
  // summed from exactly the rows that come back.
  const nurEigene = req.benutzer.rolle === 'admin' ? null : req.benutzer.pers_id;
  try {
    if (by === 'abteilung' || by === 'position' || by === 'gesamt') {
      if (req.benutzer.rolle !== 'admin') {
        return res.status(403).json({ error: 'Dafür fehlen die Rechte.' });
      }
      if (by === 'abteilung') return res.json(await q(BY_ABTEILUNG));
      if (by === 'position') return res.json(await q(BY_POSITION));
      const [row] = await q(GESAMT);
      return res.json(row);
    }
    if (by === 'urlaub') return res.json(await q(URLAUB_BY_PERSON, [jahr, nurEigene]));
    if (by === 'urlaub-gesamt') {
      const [row] = await q(URLAUB_GESAMT, [jahr, nurEigene]);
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

and add the filter to `URLAUB_BY_PERSON`'s outer query, as a second parameter:

```sql
    from personal p
    join abteilung a on a.abt_id = p.abteilung_id
    left join urlaubsanspruch ua on ua.pers_id = p.pers_id and ua.jahr = $1
    left join tage t on t.pers_id = p.pers_id
   where $2::int is null or p.pers_id = $2
   group by ...
```

`URLAUB_GESAMT` wraps it and therefore inherits both parameters unchanged.

- [ ] **Step 5: Filter `app/routes/urlaubsanspruch.js`**

Add to the top of the file:

```javascript
import { requireAdmin } from '../middleware.js';
```

GET filters, the three writing verbs are closed:

```javascript
router.get('/', async (req, res) => {
  const jahr = req.query.jahr;
  const nurEigene = req.benutzer.rolle === 'admin' ? null : req.benutzer.pers_id;
  try {
    const params = [];
    const wo = [];
    if (jahr) { params.push(jahr); wo.push(`ua.jahr = $${params.length}`); }
    if (nurEigene !== null) { params.push(nurEigene); wo.push(`ua.pers_id = $${params.length}`); }
    const where = wo.length ? ` where ${wo.join(' and ')}` : '';
    res.json(await q(`${SELECT_ONE}${where} order by ua.jahr desc, p.name, p.vorname`, params));
  } catch (err) {
    sendError(res, err);
  }
});

router.post('/', requireAdmin, async (req, res) => {
```

and the same `requireAdmin` on the `put` and `delete` handlers. Setting somebody's allowance is the administrator's job.

- [ ] **Step 6: Filter `app/routes/urlaub.js`**

GET filters by the caller. Writes check ownership and force the status.

```javascript
router.get('/', async (req, res) => {
  const jahr = req.query.jahr;
  const nurEigene = req.benutzer.rolle === 'admin' ? null : req.benutzer.pers_id;
  try {
    const params = [];
    const wo = [];
    if (jahr) { params.push(jahr); wo.push(`extract(year from u.von) = $${params.length}`); }
    if (nurEigene !== null) { params.push(nurEigene); wo.push(`u.pers_id = $${params.length}`); }
    const where = wo.length ? ` where ${wo.join(' and ')}` : '';
    res.json(await q(`${SELECT_ONE}${where} order by p.name, p.vorname, u.von`, params));
  } catch (err) {
    sendError(res, err);
  }
});
```

Add one helper above the handlers:

```javascript
// A normal account may only ever touch its own rows, and whatever it touches
// comes out geplant. Returns an error message or null.
//
// Both halves matter. Without the ownership check somebody could plan for a
// colleague by putting their pers_id in the body; without the status reset they
// could approve their own vacation by asking for genehmigt.
function alsBenutzerErlaubt(req, b) {
  if (req.benutzer.rolle === 'admin') return null;
  if (Number(b.pers_id) !== req.benutzer.pers_id) {
    return 'Sie können nur eigenen Urlaub planen.';
  }
  b.status = 'geplant';
  return null;
}
```

In POST, after `ruleBroken` has run and before the transaction:

```javascript
  const fremd = alsBenutzerErlaubt(req, b);
  if (fremd) return res.status(403).json({ error: fremd });
```

In PUT, the same, plus an ownership check on the row being edited, inside the transaction and before the update:

```javascript
      const { rows: [vorhanden] } = await c.query(
        'select pers_id from urlaub where urlaub_id = $1', [id]);
      if (!vorhanden) return { found: false };
      if (req.benutzer.rolle !== 'admin' && vorhanden.pers_id !== req.benutzer.pers_id) {
        return { fremd: true };
      }
```

and handle `outcome.fremd` with a 403. DELETE gets the same ownership check.

Note that `alsBenutzerErlaubt` runs **before** `ruleBroken` reads the status, so the forced `geplant` is what gets validated and stored.

- [ ] **Step 7: Run the tests to verify they pass**

Run: `cd app && npm test`
Expected: all tests pass.

- [ ] **Step 8: Hand the commit to the user**

```bash
git add app/routes app/server.js app/test/api.test.js
git commit -m "feat(auth): restrict a normal account to its own vacation"
```

---

### Task 9: Approving

**Files:**
- Create: `app/public/urlaub-genehmigen.html`, `app/public/genehmigen.js`
- Modify: `app/routes/urlaub.js`
- Modify: `app/test/api.test.js`

**Interfaces:**
- Consumes: `requireAdmin`, the `abgelehnt` status.
- Produces: `GET /api/urlaub/offen` listing open requests, `POST /api/urlaub/:id/entscheidung {status}` setting `genehmigt` or `abgelehnt`.

- [ ] **Step 1: Write the failing tests**

```javascript
// --- approving --------------------------------------------------------------

test('the open list holds only geplant, with the balance a decision would leave', async () => {
  const offen = await (await fetch(`${base}/api/urlaub/offen`)).json();
  assert.ok(offen.length > 0);
  assert.ok(offen.every((r) => r.status === 'geplant'));
  const erste = offen[0];
  for (const key of ['urlaub_id', 'pers_id', 'name', 'vorname', 'von', 'bis', 'werktage', 'rest_danach']) {
    assert.ok(key in erste, `missing ${key}`);
  }
  // Oldest first: the request that has waited longest is decided first.
  const von = offen.map((r) => r.von);
  assert.deepEqual(von, [...von].sort());
});

test('approving moves a request to genehmigt and keeps it counting', async () => {
  const created = await (await fetch(`${base}/api/urlaub`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ pers_id: 30, von: '2026-03-02', bis: '2026-03-06', status: 'geplant' }),
  })).json();

  const res = await fetch(`${base}/api/urlaub/${created.urlaub_id}/entscheidung`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ status: 'genehmigt' }),
  });
  assert.equal(res.status, 200);
  assert.equal((await res.json()).status, 'genehmigt');

  const offen = await (await fetch(`${base}/api/urlaub/offen`)).json();
  assert.ok(!offen.some((r) => r.urlaub_id === created.urlaub_id));

  await fetch(`${base}/api/urlaub/${created.urlaub_id}`, { method: 'DELETE' });
});

test('refusing keeps the row and stops it costing days', async () => {
  const vorher = (await (await fetch(`${base}/api/stats?by=urlaub&jahr=2026`)).json())
    .find((r) => r.pers_id === 30);

  const created = await (await fetch(`${base}/api/urlaub`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ pers_id: 30, von: '2026-03-02', bis: '2026-03-06', status: 'geplant' }),
  })).json();
  await fetch(`${base}/api/urlaub/${created.urlaub_id}/entscheidung`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ status: 'abgelehnt' }),
  });

  const nachher = (await (await fetch(`${base}/api/stats?by=urlaub&jahr=2026`)).json())
    .find((r) => r.pers_id === 30);
  assert.equal(nachher.rest, vorher.rest);
  const alle = await (await fetch(`${base}/api/urlaub?jahr=2026`)).json();
  assert.equal(alle.find((r) => r.urlaub_id === created.urlaub_id).status, 'abgelehnt');

  await fetch(`${base}/api/urlaub/${created.urlaub_id}`, { method: 'DELETE' });
});

test('only those two decisions are accepted', async () => {
  const created = await (await fetch(`${base}/api/urlaub`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ pers_id: 30, von: '2026-03-02', bis: '2026-03-06', status: 'geplant' }),
  })).json();
  for (const status of ['genommen', 'geplant', 'quatsch']) {
    const res = await fetch(`${base}/api/urlaub/${created.urlaub_id}/entscheidung`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ status }),
    });
    assert.equal(res.status, 400, status);
  }
  await fetch(`${base}/api/urlaub/${created.urlaub_id}`, { method: 'DELETE' });
});

test('a normal account can neither list nor decide', async () => {
  assert.equal((await alsBenutzer('/api/urlaub/offen')).status, 403);
  assert.equal((await alsBenutzer('/api/urlaub/175/entscheidung', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ status: 'genehmigt' }),
  })).status, 403);
});

test('deciding on a row that is not there answers 404', async () => {
  const res = await fetch(`${base}/api/urlaub/999999/entscheidung`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ status: 'genehmigt' }),
  });
  assert.equal(res.status, 404);
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `cd app && npm test`
Expected: the six new tests fail with 404, because neither route exists. Watch for `/api/urlaub/offen` being swallowed by `/:id`. If the failure is a 500 about `offen` not being an integer, that is the ordering problem step 3 fixes.

- [ ] **Step 3: Add both routes to `app/routes/urlaub.js`**

Register these **above** `router.put('/:id')` and `router.delete('/:id')`. Express matches in order, and `/offen` would otherwise be read as an id.

```javascript
import { requireAdmin } from '../middleware.js';

// Open requests, oldest first, each with the balance the person would be left
// with if it were approved. That figure is why this cannot be a filter on the
// ordinary list: it is the number the decision turns on.
const OFFEN = `
  select u.urlaub_id, u.pers_id, p.name, p.vorname,
         a.bezeichnung as abteilung,
         to_char(u.von, 'YYYY-MM-DD') as von,
         to_char(u.bis, 'YYYY-MM-DD') as bis,
         u.status, w.werktage,
         ua.tage_anspruch, ua.tage_uebertrag,
         (case when ua.anspruch_id is null then null
               else ua.tage_anspruch + ua.tage_uebertrag - coalesce(verbraucht.tage, 0)
          end)::int as rest_danach
    from urlaub u
    join personal p on p.pers_id = u.pers_id
    join abteilung a on a.abt_id = p.abteilung_id
    cross join lateral (
      select count(*)::int as werktage
        from generate_series(u.von, u.bis, interval '1 day') g
       where extract(isodow from g) < 6
    ) w
    left join urlaubsanspruch ua
      on ua.pers_id = u.pers_id and ua.jahr = extract(year from u.von)
    left join lateral (
      -- Everything that already counts, including this request. Approving it
      -- does not change the total, because geplant counts too; the figure says
      -- what the person is left with either way.
      select sum(w2.werktage)::int as tage
        from urlaub u2
        cross join lateral (
          select count(*)::int as werktage
            from generate_series(u2.von, u2.bis, interval '1 day') g2
           where extract(isodow from g2) < 6
        ) w2
       where u2.pers_id = u.pers_id
         and extract(year from u2.von) = extract(year from u.von)
         and u2.status <> 'abgelehnt'
    ) verbraucht on true
   where u.status = 'geplant'
   order by u.von, u.urlaub_id`;

router.get('/offen', requireAdmin, async (_req, res) => {
  try {
    res.json(await q(OFFEN));
  } catch (err) {
    sendError(res, err);
  }
});

router.post('/:id/entscheidung', requireAdmin, async (req, res) => {
  const { status } = req.body ?? {};
  if (!['genehmigt', 'abgelehnt'].includes(status)) {
    return res.status(400).json({ error: 'Entscheidung muss genehmigt oder abgelehnt sein.' });
  }
  try {
    const rows = await q(
      'update urlaub set status = $2 where urlaub_id = $1 returning urlaub_id',
      [req.params.id, status]);
    if (rows.length === 0) return res.status(404).json({ error: 'Nicht gefunden.' });
    const [row] = await q(`${SELECT_ONE} where u.urlaub_id = $1`, [req.params.id]);
    res.json(row);
  } catch (err) {
    sendError(res, err);
  }
});
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `cd app && npm test`
Expected: all tests pass.

- [ ] **Step 5: Create `app/public/urlaub-genehmigen.html`**

```html
<!DOCTYPE html>
<html lang="de">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Genehmigen · example-app</title>
  <link rel="stylesheet" href="style.css?v=3.3.0">
</head>
<body>
  <div class="wrapper flat">
    <nav id="nav"></nav>
    <div class="page">
      <h1>Urlaub genehmigen</h1>
      <div class="meta" id="meta"></div>
      <div class="notice" id="notice" hidden></div>
      <p class="hint">Offene Anträge, ältester zuerst. Rest danach ist der Urlaub,
         der dem Antragsteller nach einer Zusage bleibt. Ein Minus ist ein Hinweis,
         keine Sperre.</p>
      <table class="grid" id="offen"></table>
    </div>
  </div>
  <script type="module" src="nav.js?v=3.3.0"></script>
  <script src="genehmigen.js?v=3.3.0"></script>
  <script src="about.js?v=3.3.0"></script>
</body>
</html>
```

- [ ] **Step 6: Create `app/public/genehmigen.js`**

```javascript
// Open requests with two buttons each. Deliberately not built on app.js: this is
// not a maintenance grid. There is no form, the only actions are two decisions,
// and rows leave the list once decided.

const datum = new Intl.DateTimeFormat('de-DE', {
  day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'UTC',
});
const utc = (s) => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10));

function esc(v) {
  return String(v).replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function melde(kind, text) {
  const box = document.querySelector('#notice');
  box.className = `notice ${kind}`;
  box.textContent = text;
  box.hidden = false;
  box.scrollIntoView({ block: 'nearest' });
  if (kind === 'ok') setTimeout(() => { box.hidden = true; }, 2500);
}

async function call(url, options) {
  const r = await fetch(url, options);
  if (r.status === 204) return null;
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(body.error ?? `Fehler ${r.status}`);
  return body;
}

async function zeichne() {
  const m = await call('/api/meta');
  document.querySelector('#meta').innerHTML =
    `Stage <span class="stage">${esc(m.stage)}</span> · `
    + `Node <span class="node">${esc(m.hostname)}</span>`;

  const offen = await call('/api/urlaub/offen');
  if (offen.length === 0) {
    document.querySelector('#offen').innerHTML =
      '<tbody><tr><td>Keine offenen Anträge.</td></tr></tbody>';
    return;
  }

  const zeilen = offen.map((r) => {
    const rest = r.rest_danach === null ? 'kein Anspruch' : `${r.rest_danach} Tage`;
    const warnung = r.rest_danach !== null && r.rest_danach < 0
      ? ' <span class="c-warn-text">überzieht</span>' : '';
    return `<tr>
      <td>${esc(r.name)}, ${esc(r.vorname)}</td>
      <td>${esc(r.abteilung)}</td>
      <td>${datum.format(utc(r.von))}</td>
      <td>${datum.format(utc(r.bis))}</td>
      <td class="num">${esc(r.werktage)}</td>
      <td class="num">${esc(rest)}${warnung}</td>
      <td><button class="row-act" data-ja="${esc(r.urlaub_id)}">genehmigen</button></td>
      <td><button class="row-act" data-nein="${esc(r.urlaub_id)}">ablehnen</button></td>
    </tr>`;
  }).join('');

  document.querySelector('#offen').innerHTML = `
    <thead><tr>
      <th>Name</th><th>Abteilung</th><th>Von</th><th>Bis</th>
      <th class="num">Werktage</th><th class="num">Rest danach</th><th></th><th></th>
    </tr></thead>
    <tbody>${zeilen}</tbody>`;
}

document.querySelector('#offen').addEventListener('click', async (e) => {
  const ja = e.target.dataset.ja;
  const nein = e.target.dataset.nein;
  const id = ja ?? nein;
  if (!id) return;
  try {
    await call(`/api/urlaub/${id}/entscheidung`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ status: ja ? 'genehmigt' : 'abgelehnt' }),
    });
    melde('ok', ja ? 'Genehmigt.' : 'Abgelehnt.');
    await zeichne();
  } catch (err) {
    melde('error', err.message);
  }
});

zeichne().catch((err) => melde('error', err.message));
```

Add to `app/public/style.css`:

```css
.c-warn-text { color: #e66767; font-size: 12px; }
```

- [ ] **Step 7: Run the tests to verify they pass**

Run: `cd app && npm test`
Expected: all tests pass, including `pages.test.js`, whose "tree covers every page on disk" check now finds `urlaub-genehmigen.html`.

- [ ] **Step 8: Hand the commit to the user**

```bash
git add app/routes/urlaub.js app/public app/test/api.test.js
git commit -m "feat(urlaub): add approving and refusing open requests"
```

---

### Task 10: A form that fits the role

**Files:**
- Modify: `app/public/app.js`, `app/public/urlaub-planung.html`
- Modify: `app/public/style.css`

**Interfaces:**
- Consumes: `GET /api/me`, the role rules from Task 8.
- Produces: nothing other tasks depend on.

- [ ] **Step 1: Make `app.js` aware of who is looking**

`boot` currently fetches nothing about the user. Add it, and pass it to every mount. The whole of `boot` becomes:

```javascript
async function boot() {
  // Which fields a block shows depends on who is looking, so this is fetched
  // before anything is drawn rather than checked in five places afterwards.
  const ich = await call('/api/me');
  const names = Array.isArray(window.RESOURCE) ? window.RESOURCE : [window.RESOURCE];
  await renderMeta();

  const title = document.querySelector('#title');
  if (title) title.textContent = RESOURCES[names[0]].title;

  const mounted = [];
  const reloadAll = async () => {
    for (const m of mounted) await m.reload();
  };

  for (const name of names) {
    const root = document.querySelector(`.resource[data-resource="${name}"]`);
    mounted.push(await mount(root, RESOURCES[name], reloadAll, ich));
  }
}
```

The `mount` signature gains a fourth parameter: `async function mount(root, res, onChange, ich)`.

- [ ] **Step 2: Let a resource describe how it narrows for a normal account**

Add to the `urlaub` entry in `RESOURCES`:

```javascript
    // A normal account plans only for itself, and everything it touches comes
    // back geplant, so neither field has a decision left to make. Showing them
    // would be showing two controls that cannot change the outcome.
    fuerBenutzer: {
      felderOhne: ['pers_id', 'status'],
      spaltenOhne: ['name', 'vorname', 'abteilung'],
    },
```

and to `urlaubsanspruch`:

```javascript
    // Setting an allowance is the administrator's job, so for everybody else
    // this block is a read-out, not a form.
    fuerBenutzer: { nurLesen: true, spaltenOhne: ['name', 'vorname', 'abteilung'] },
```

- [ ] **Step 3: Apply it in `mount`**

At the top of `mount(root, res, onChange, ich)`:

```javascript
  // The description is shared by both roles; this narrows the copy this mount
  // works from, so nothing below has to keep asking who is looking.
  const eng = ich.rolle !== 'admin' ? (res.fuerBenutzer ?? {}) : {};
  const felder = res.fields.filter((f) => !(eng.felderOhne ?? []).includes(f.key));
  const spalten = res.columns.filter((c) => !(eng.spaltenOhne ?? []).includes(c.key));
  const nurLesen = Boolean(eng.nurLesen);
```

Use `felder` and `spalten` in place of `res.fields` and `res.columns` throughout, including in the submit handler. When `nurLesen` is true, `renderForm` writes nothing and the form element is hidden, the `.mode` heading is hidden, and `renderTable` omits the two action buttons.

For the `urlaub` resource with `pers_id` removed from the fields, the submit body needs the person put back:

```javascript
    // pers_id is not on the form for a normal account, but the API still wants
    // it, and it is the only value it would accept from them anyway.
    if (!felder.some((f) => f.key === 'pers_id') && ich.pers_id !== null) {
      body.pers_id = ich.pers_id;
    }
```

- [ ] **Step 4: Hide the delete and edit buttons in a read-only block**

In `renderTable`:

```javascript
      ${nurLesen ? '' : `<td><button class="row-act" data-edit="${esc(row[res.id])}">ändern</button></td>
      <td><button class="row-act" data-del="${esc(row[res.id])}">löschen</button></td>`}
```

and the matching header cells.

- [ ] **Step 5: Check both roles in a browser**

Start the app as in Task 6 step 7.

As `mkoellges`: `urlaub-planung.html` shows both blocks with all their fields, exactly as before.

As `abecker` / `user123`: the menu shows only Home and Urlaubsplanung with Planung and Übersicht. The Jahresanspruch block is a table with no form and no buttons. The Urlaubszeiträume form has two fields, Von and Bis. Entering a period creates it as `geplant`. The table lists only Anna Becker's rows.

Then `db_down`.

- [ ] **Step 6: Run the tests and hand the commit to the user**

Run: `cd app && npm test`
Expected: all tests pass.

```bash
git add app/public
git commit -m "feat(ui): narrow the planning page to what a normal account may do"
```

---

### Task 11: Release 4.0.0

**Files:**
- Modify: `app/package.json`, every `app/public/*.html`, `README.md`
- Modify: `k8s/overlay/staging/deployment-patch.yaml`, `k8s/overlay/production/deployment-patch.yaml`
- Create: `k8s/overlay/staging/session-secret.yaml`, `k8s/overlay/production/session-secret.yaml`
- Modify: both `kustomization.yaml`

**Interfaces:**
- Consumes: everything above.
- Produces: the About dialog reporting 4.0.0.

- [ ] **Step 1: Bump the version**

`app/package.json` to `"version": "4.0.0"`, then:

```bash
cd app/public && grep -rn '?v=3\.3\.0' . 
sed -i '' 's/?v=3\.3\.0/?v=4.0.0/g' *.html
grep -rn '?v=3\.3\.0' . ; grep -c '?v=4\.0\.0' *.html
```

The first grep must find nothing afterwards and every one of the nine HTML files must report a non-zero count.

Also update the hardcoded version assertion in `app/test/container.sh` to `"version":"4.0.0"`.

- [ ] **Step 2: Add the session secret to both overlays**

Create `k8s/overlay/staging/session-secret.yaml`:

```yaml
# The key that signs session cookies. Both replicas must use the same one, or
# each rejects the other's cookies and users are logged out at random. The
# application refuses to start without it.
#
# This is a demo value in a dev cluster, committed like the database secret
# beside it. It is not a secret in any sense that matters, and neither are the
# accounts it protects.
apiVersion: v1
kind: Secret
metadata:
  name: example-app-session
  namespace: example-app-staging
type: Opaque
stringData:
  secret: "staging-session-key-not-used-anywhere-real"
```

The production copy differs in the namespace and the value. Add both to their `kustomization.yaml` resource lists.

In both `deployment-patch.yaml`, add to the env list:

```yaml
    - name: SESSION_SECRET
      valueFrom:
        secretKeyRef:
          name: example-app-session
          key: secret
```

- [ ] **Step 3: Rewrite the README's claim about authentication**

Replace the `## No login` section:

```markdown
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
```

Update the pages list to name the nine pages, and describe the menu tree in place of the old flat list.

- [ ] **Step 4: Run both suites**

Run: `cd app && npm test && npm run test:container`
Expected: both pass.

- [ ] **Step 5: Confirm the About dialog**

Start the app, log in, open About. It reports 4.0.0.

- [ ] **Step 6: Hand the commit to the user**

```bash
git add app README.md k8s/overlay
git commit -m "chore: release 4.0.0 with login, roles and the navigation tree"
```

---

## Deployment note

Work through these in order. Nothing in this branch does any of them.

1. **Merge, and let both Applications sync.** Do this first, and do it before
   touching anything else. `session-secret.yaml` lives in the app Application,
   not the database one, so the Secret that step 4 asks you to confirm does not
   exist until the app Application has synced at least once. Confirming it
   earlier means looking for something that is not there yet.

   This is safe ahead of any image change, because merging alone moves no tag.
   Staging keeps running 3.3.0 and production 3.2.0 throughout, and neither of
   those images reads `SESSION_SECRET`, which is new in 4.0.0. So the Secret and
   the `benutzer` table land in both clusters, inert, before either overlay's
   image tag moves.

2. **Check the database sync took.** The `benutzer` table arrives with it like
   every other seeded table and needs nothing by hand. The line to look for in
   the seed job log is `granted DML on seven tables` — that one line
   distinguishes "the table is missing" from "the table is there but the app has
   no rights on it", and the two fail identically from the outside, as a 500
   saying `Interner Fehler`.

3. **Apply the `ALTER TABLE`** from
   `docs/migrations/2026-08-15-urlaub-status-abgelehnt.md`, by hand, to both
   databases. Without it approving works and refusing fails with a check
   violation. Nothing is lost and running the statement afterwards fixes it
   retroactively.

4. **Confirm the `example-app-session` Secret exists** in both namespaces. The
   application refuses to start without `SESSION_SECRET`, so a missing Secret
   crash-loops the new pod while the old ones keep serving. The rollout stalls
   rather than the service dropping, which is the intended failure.

5. **Roll the image tag**, staging first and production once staging has proven
   it. Production is on 3.2.0 and would otherwise jump two features at once, on
   a release that adds a login and needs a hand-applied migration.

The `kubectl` context is `kind-dev-1-api`. Every command above is for the user to
run; nothing in this plan deploys or applies anything.
