# Login, roles and task-based navigation

Date: 2026-08-15
Status: approved, not yet built
Version: 3.3.0 → 4.0.0

## Goal

Three things at once, because they only make sense together:

1. The navigation becomes a tree grouped by the task you came to do, instead of
   seven flat entries named after tables.
2. You log in first. `mkoellges` is an administrator. Everyone in `personal`
   gets an account that can reach vacation planning and nothing else.
3. Planned vacation is approved or refused by an administrator.

The second one is what makes the first one interesting: which branches of the
tree you see depends on who you are.

## This changes what the app is

The README currently says the app has no authentication on purpose, that it sits
in a dev cluster behind the gateway and holds invented data, and that it is not
fit to be exposed anywhere real. The last part stays true and the first part
stops being true, so the README has to say something different.

What gets built is demo-grade: no rate limiting, no lockout after failed
attempts, no password change, no second factor, no audit of who logged in when.
The credentials are fixed, shared, and written down in the README. That is
proportionate for invented data behind a gateway and it is not authentication
anybody should trust with anything else. The README will say so in those words,
because "the app has a login now" invites exactly the wrong conclusion.

## Login

No new dependency. The app has `express` and `pg` and Node supplies the rest.

**Passwords** are hashed with scrypt from `node:crypto`, one random salt per
user, stored as `salt$key` in hex. Comparison uses `timingSafeEqual`. The
plaintext exists in the README and nowhere in the code or the database.

**The session** is a signed cookie, not a server-side session store. The cookie
holds `login|rolle|pers_id|expiry` followed by an HMAC-SHA256 over a secret from
the environment. The server verifies the signature and the expiry on every
request and never looks anything up. Cookie flags: `HttpOnly`, `SameSite=Strict`,
`Path=/`, `Max-Age` eight hours, and `Secure` unless `COOKIE_INSECURE=1`, which
is what the local development run sets because it serves plain HTTP.

Stateless is not a preference here. The deployment runs `replicas: 2`, so any
request can land on either pod. A session held in one process would log people
out at random as requests bounce between them.

**`SESSION_SECRET`** arrives as an environment variable from a Kubernetes
Secret, the same way `PGPASSWORD` already does. If it is missing the app refuses
to start. The alternative, generating one per process, gives two pods that
reject each other's cookies and a fleet that logs everyone out on every restart.
A pod that fails loudly at startup is the better failure.

## Users

```sql
CREATE TABLE IF NOT EXISTS benutzer (
  benutzer_id integer      PRIMARY KEY,
  login       varchar(40)  NOT NULL UNIQUE,
  passwort    varchar(200) NOT NULL,
  rolle       varchar(10)  NOT NULL CHECK (rolle IN ('admin','benutzer')),
  pers_id     integer      REFERENCES personal(pers_id) ON DELETE CASCADE,
  CHECK (rolle = 'admin' OR pers_id IS NOT NULL)
);
```

31 rows. `mkoellges` is the administrator and has no `pers_id`, because he is not
one of the thirty invented employees. The other thirty each point at their own
row in `personal`.

The `CHECK` is the point of the table: a non-administrator without a `pers_id`
would have no data to be restricted to, and every rule below is written in terms
of that column. Making it impossible to store such a row is cheaper than
handling it everywhere.

`ON DELETE CASCADE` matches `urlaub` and `urlaubsanspruch`: deleting an employee
takes their account with them.

**Login names** are the first letter of the first name plus the surname, in
lower case, with German umlauts transliterated: `ü` to `ue`, `ö` to `oe`, `ä` to
`ae`, `ß` to `ss`. So Anna Becker is `abecker`, Sarah Krüger is `skrueger`,
Stefanie Köhler is `skoehler` and Oliver König is `okoenig`. All thirty surnames
in the seeded data are distinct, so no two logins collide. Transliterating keeps
the login pure ASCII, which is what survives a keyboard, a form field and a log
search.

**The password hashes are seeded into the ConfigMap** as literal values. A scrypt
hash is not the password, and these are documented demo credentials, so this is
proportionate. It is still credentials in a git repository, and the comment above
the seed block will say that plainly rather than leaving a reader to work out
whether it was considered.

## Navigation from one definition

Today the navigation is written out in all seven HTML files, which is 42 hand
maintained list items that have to agree. A menu whose entries depend on who is
looking cannot work that way.

`app/public/nav-tree.js` holds the tree as one data structure and nothing else.
Every entry carries its label, its target and the role that may see it. It is a
plain ES module, which matters: the server is already `"type": "module"`, so it
imports the very same file to decide which pages an administrator may open, and
the browser loads it through `<script type="module">`. No build step, and no
second copy of the rules on the server to drift from the first.

`app/public/nav.js` does the drawing. Each page carries `<nav id="nav"></nav>`
and loads it; it fetches `/api/me`, filters the tree by role, renders it, opens
the group containing the current page and marks it.

```text
Home
Urlaubsplanung
  Planung          urlaub-planung.html
  Übersicht        urlaub-uebersicht.html
  Genehmigen       urlaub-genehmigen.html      admin
Stammdaten                                     admin
  Mitarbeiter      mitarbeiter.html
  Positionen       jobs.html
  Abteilungen      abteilungen.html
Auswertung                                     admin
  Organigramm      organigramm.html
  Personalkosten   report.html
```

Groups are collapsible and the group holding the current page starts open. A
group whose every child is hidden by role is not rendered at all, so a normal
user sees `Home` and `Urlaubsplanung` with two children and nothing else.

This is the change the HTML files needed anyway. Adding an eighth page under the
old arrangement meant editing seven navigation bars and a test that compares
them to each other.

## Authorisation

A hidden menu entry is not a permission. The rules are enforced on the server and
the menu merely reflects them.

**Pages.** A middleware ahead of `express.static` requires a session for every
path ending in `.html` other than `login.html`, and redirects to the login page
otherwise. Pages the tree marks as admin are additionally checked against the
role, and a normal user asking for one gets 403 rather than a redirect, because
they are logged in and the answer is no, not "log in first". The middleware reads
that from `nav-tree.js`, the same file the menu draws itself from, so a page can
never be hidden from the menu while staying open to a direct request.

**API.** Every route requires a session except `/healthz`, `/api/meta` and
`/api/login`. `/api/meta` stays open because the login page shows the stage and
the pod name, so you can see which environment you are signing in to before you
do, and because it must not depend on the database. Everything else, including
the welcome page, is behind the login.

For role `benutzer`:

| Endpoint | What they get |
| --- | --- |
| `GET /api/urlaub` | only rows for their own `pers_id` |
| `POST`, `PUT`, `DELETE /api/urlaub` | only for their own `pers_id` |
| `GET /api/urlaubsanspruch` | only their own row, read only |
| `POST`, `PUT`, `DELETE /api/urlaubsanspruch` | 403 |
| `GET /api/stats?by=urlaub` | only their own row |
| `GET /api/stats?by=urlaub-gesamt` | totals over their own row alone |
| `GET /api/stats?by=abteilung`, `by=position`, `by=gesamt` | 403 |
| `/api/personal`, `/api/job`, `/api/abteilung` | 403 |

The three master-data endpoints are blocked rather than filtered because a normal
user has nothing to do with them. Their planning form no longer offers a person
to pick, so it never needs the list.

`by=urlaub-gesamt` is filtered rather than blocked because the overview page's
figures come from it. Blocking it would leave a normal user with a page that
half loads. Filtered, it answers the question they actually have, which is how
many days they have left, and `ueberzogen` becomes zero or one.

### Who am I

`GET /api/me` answers `{ login, name, vorname, rolle, pers_id }` for the current
session, or 401. The navigation needs the role to filter itself and the header
needs the name to greet somebody. It is the one endpoint the browser calls before
it knows what it is allowed to draw.

### Editing resets the status

When a user creates or changes one of their own periods the status becomes
`geplant`, whatever it was before. Moving vacation that was already approved
means the approval no longer describes what was agreed, so it has to be given
again. The server enforces it and the user's form does not show a status field at
all. An administrator is not restricted this way and sets any status directly.

## Approving

A fourth status, `abgelehnt`, joins `geplant`, `genehmigt` and `genommen`.

The balance counts `genommen`, `genehmigt` and `geplant`. Refused vacation counts
for nothing but stays visible, so the person who asked can see what happened
instead of finding their entry gone.

`urlaub-genehmigen.html` lists every period still `geplant`, oldest first, with
the person, the dates, the weekday count, and the balance that person would have
left if it were approved. Two buttons per row. Where approving would take
somebody past their allowance the row says so, and approving is still allowed:
the figure is information, not a gate. Deciding is what the page is for.

## Pages

| Before | After |
| --- | --- |
| `urlaub.html` | `urlaub-planung.html` |
| part of `report.html` | `urlaub-uebersicht.html`, the timeline moves out |
| | `urlaub-genehmigen.html`, new |
| | `login.html`, new |
| `report.html` | keeps the salary charts, called Personalkosten in the menu |

Renaming `urlaub.html` breaks any bookmark pointing at it. It is a dev cluster
demo one day old, and the tree reads better with the three vacation pages sharing
a prefix.

`login.html` carries no navigation. There is nothing to navigate to yet.

## What the interface gains

Beyond the tree itself:

- The header says who is logged in, by full name rather than login, and carries a
  logout button.
- A normal user's planning form drops two of its four fields. No person to pick,
  because they can only plan for themselves, and no status, because it is always
  `geplant`. Two fields remain: from and to.
- Their entitlement block stops being a form. They see days, carry-over, used and
  remaining as figures, which is what they wanted from it, without a form they
  are not allowed to submit.

## Tests

All 65 existing tests run without a session today and every one of them will need
one. `api.test.js` gains a login helper that logs in as `mkoellges` once and
carries the cookie, and the existing tests keep running as an administrator, so
what they assert does not change.

New coverage:

- login with the right password, with a wrong password, with an unknown user
- a request with no cookie, with an expired cookie, and with a cookie whose
  signature has been altered by one character
- every endpoint in the table above, called as `abecker`, answering 403 or a
  filtered result
- `abecker` may not read or write another person's vacation, by `pers_id` in the
  body and by row id in the path
- editing an approved period as its owner leaves it `geplant`
- approving and refusing, and that a refused period stops counting against the
  balance while remaining visible
- `pages.test.js` checks the one navigation definition instead of seven copies:
  every target in the tree exists on disk, every page except `login.html` carries
  the nav placeholder and loads `nav.js`, `login.html` carries neither, and no
  page anywhere still holds a hand written navigation bar

## Rolling it out

The `benutzer` table is new, so `CREATE TABLE IF NOT EXISTS` creates it and the
guarded insert fills it, with no migration. The `GRANT` in both seed jobs and in
`test/db.sh` gains it, making seven tables.

`urlaub` gains a fourth allowed status. That one **is** a migration: the existing
`CHECK` constraint on the running databases only permits three values and
`CREATE TABLE IF NOT EXISTS` will not touch a table that already exists. Both
databases need

```sql
ALTER TABLE urlaub DROP CONSTRAINT urlaub_status_check;
ALTER TABLE urlaub ADD CONSTRAINT urlaub_status_check
  CHECK (status IN ('geplant','genehmigt','genommen','abgelehnt'));
```

applied by hand before the new image runs. This is the first change in this
series to need one, and it must be recorded in `docs/migrations/`, which the
schema ConfigMap's own header already points at.

The deployment gains `SESSION_SECRET` from a new Kubernetes Secret in both
overlays, alongside the existing database secret. The app refuses to start
without it, so the Secret has to exist before the new tag rolls.

Version goes to 4.0.0. The major number is not decoration: every page requires a
login it did not require before, one page changes its name, and a database
constraint has to be altered by hand. Anybody reading the tag should expect to do
something.
