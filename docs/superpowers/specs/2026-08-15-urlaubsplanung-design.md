# Urlaubsplanung

Date: 2026-08-15
Status: approved, not yet built
Version: 3.2.1 → 3.3.0

## Goal

The app knows who works where and what they earn. It does not know when anybody
is away. This adds that: how many vacation days a person gets in a year, when
they took or planned them, and how many are left.

Three parts: two new tables, a maintenance page, and a third chart on the
report page.

## Data model

Two tables, both new. Nothing existing changes.

```sql
CREATE TABLE IF NOT EXISTS urlaubsanspruch (
  anspruch_id    integer  PRIMARY KEY,
  pers_id        integer  NOT NULL REFERENCES personal(pers_id) ON DELETE CASCADE,
  jahr           smallint NOT NULL CHECK (jahr BETWEEN 2000 AND 2100),
  tage_anspruch  smallint NOT NULL CHECK (tage_anspruch BETWEEN 0 AND 60),
  tage_uebertrag smallint NOT NULL DEFAULT 0 CHECK (tage_uebertrag BETWEEN 0 AND 30),
  UNIQUE (pers_id, jahr)
);

CREATE TABLE IF NOT EXISTS urlaub (
  urlaub_id integer     PRIMARY KEY,
  pers_id   integer     NOT NULL REFERENCES personal(pers_id) ON DELETE CASCADE,
  von       date        NOT NULL,
  bis       date        NOT NULL,
  status    varchar(10) NOT NULL CHECK (status IN ('geplant','genehmigt','genommen')),
  CHECK (bis >= von),
  CHECK (extract(year from von) = extract(year from bis))
);
```

Both use a manually assigned integer primary key, and both POST routes read
`max(id) + 1` the way `personal` already does. Identity columns would be better
SQL, but four tables use the old pattern and a fifth that differs is a trap for
whoever edits the next one.

`urlaubsanspruch` has a surrogate key even though `(pers_id, jahr)` would do.
The generic maintenance code in `app.js` addresses a row by one id, and a
composite key would mean teaching it a second addressing mode for one caller.
The `UNIQUE` constraint keeps the pair unique either way.

Both foreign keys cascade on delete. A deleted person takes their vacation with
them, the same way they already take their pay row. The references to `job` and
`abteilung` deliberately do not cascade, and that difference stays.

### Days are counted, never stored

There is no column holding the number of days in a period, for the same reason
`gehalt` has no yearly column: a stored copy can disagree with the dates it came
from. Postgres counts the weekdays:

```sql
left join lateral (
  select count(*)::int as werktage
    from generate_series(u.von, u.bis, interval '1 day') d
   where extract(isodow from d) < 6
) w on true
```

Monday to Friday. Public holidays are not deducted. A holiday table would have
to be maintained per year, and German holidays differ by federal state. The five
departments sit in Berlin, München, Hamburg, Frankfurt and Köln, which is five
different sets of rules. The invented data does not justify that.

Remaining days follow from the same two numbers:

```text
rest = tage_anspruch + tage_uebertrag - werktage aller Zeiträume des Jahres
```

Both `geplant` and `genehmigt` periods count against the balance. Vacation you
have booked is gone whether or not somebody signed it off, and a balance that
ignores planned absence is the one number a planning view must not show.

### A period stays inside one calendar year

The check constraint enforces it. Christmas across New Year is two rows.

This is a real restriction and it buys three things: the yearly balance is a
plain sum with no split logic, the timeline never has to draw a bar that runs
off one end of the axis and onto another year's, and nobody has to decide which
year a straddling period is charged to.

### Overlapping periods are rejected in the route

Two vacation periods for the same person may not overlap. The obvious tool is an
exclusion constraint:

```sql
EXCLUDE USING gist (pers_id WITH =, daterange(von, bis, '[]') WITH &&)
```

which needs the `btree_gist` extension, which needs `CREATE EXTENSION`, which
needs rights the seed job may not have in production. The job connects as
`manni`, who owns the tables; whether that role can install an extension in the
CNPG cluster is not something this change should find out the hard way.

So the POST and PUT routes check inside their transaction and answer 409 with a
message naming the period in the way. The rule lives in one place, next to the
only two statements that can break it.

## API

Two CRUD routers and two additions to the existing stats route.

| Route | Answers |
| --- | --- |
| `GET/POST/PUT/DELETE /api/urlaubsanspruch` | entitlement per person and year |
| `GET/POST/PUT/DELETE /api/urlaub` | vacation periods, `?jahr=` filters |
| `GET /api/stats?by=urlaub&jahr=2026` | one row per person: entitlement, carry-over, taken, planned, remaining |
| `GET /api/stats?by=urlaub-gesamt&jahr=2026` | the five figures for the KPI row |

Both list endpoints join `personal` for name and department, so the maintenance
grids show a name rather than a `pers_id`. Both stats variants take `jahr` and
default to the current year when it is missing.

`by=urlaub` returns one row per person, whether or not they have an entitlement
for that year. Without one, `tage_anspruch`, `tage_uebertrag` and `rest` come
back null while the taken and planned counts still hold their real values. A
missing entitlement is a gap somebody should fill, so the person stays in the
list. The null balance reads as "unknown", where a zero would claim they have
none left.

The timeline needs the periods as well as the totals, and it gets them from two
requests rather than one nested result: `/api/stats?by=urlaub&jahr=` for the
numbers on the right of each row, `/api/urlaub?jahr=` for the bars. The browser
groups the periods by `pers_id`. Nesting them in SQL would mean building JSON in
the query for one consumer.

## Maintenance page

A seventh entry in the navigation, `urlaub.html`, between Organigramm and
Auswertung. It carries two blocks, each a form over a table. The first is
Jahresanspruch, with person, year, days and carry-over. The second is
Urlaubszeiträume, with person, from, to and status.

Two blocks rather than two pages, because the two are read together. Setting an
entitlement and then entering the periods against it is one task.

### app.js grows a mount function

`app.js` today keeps the state of one resource in module variables (`res`,
`editingId`, `rows`) and reaches for the fixed ids `#form`, `#grid` and `#mode`.
One page, one resource, by construction.

The rendering moves into `mount(root, resource)`: state goes into the closure,
selectors are scoped to `root`. `window.RESOURCE` keeps accepting a string, so
the four existing pages are untouched; `urlaub.html` passes an array and gets one
mounted block per entry. The `#notice` box stays shared, because one message
area per page reads better than two boxes competing for attention.

Two small additions to the field description:

- `type: 'date'`, which the existing attribute assembly already passes through
- fixed option lists, `options: { values: [...] }`, next to today's
  `options: { from: '/api/…' }`, for `status`

### Numbers on the maintenance page

The entitlement grid shows the remaining days per row. It is the number the
person filling the form is trying to land on, and making them switch to the
report page to see it would be a poor dialog.

## Report page

A third block under the two existing charts, with a year selector. The selector
is filled from the years that actually have data, and starts on the current one.

A KPI row for the year: total entitlement, taken, planned, remaining, and how
many people are over their allowance. Days and euros stay in separate rows.
Mixing them into the existing KPI strip would make unrelated numbers look like
one set.

### The timeline

One row per person, grouped by department, ordered by name inside the group.
The x axis is 1 January to 31 December, linear, with month gridlines. Each
vacation period is a bar. To the right of the plot stands the remaining balance.

```text
Entwicklung          J   F   M   A   M   J   J   A   S   O   N   D    Rest
  Fischer, Marie    ███ ·   ·   ·   ·  ████  ·   ·  ▒▒  ·   ·   ·      11
  Klein, Nina        ·   ·  ██   ·   ·   ·  █████  ·   ·   ·  ▒▒▒       3
  Wagner, Felix      ·  ██   ·   ·   ·   ·  ████  ·   ·   ·   ·  ▒▒    −2 ⚠
```

Grouping by department is the point of the view. The question a planner asks is
not "when is Marie away", which the maintenance page already answers, but "who
else in this team is away at the same time". That is only visible when the rows
sit next to each other.

Taken vacation is drawn in the accent `#e66767`, approved and planned vacation
in `#b05a5a`, a darker step of the same hue. Darker, not lighter: the surface is
`#1a1a19`, so the recessive step is the one that sits closer to it.

Both use one hue at two weights rather than two separate hues, because the
distinction is past against future, which is ordinal, and `charts.js` already
argues why categorical colour is wrong for an ordinal difference. The pair was
run through the dataviz validator as an ordinal ramp against the surface and
passes all four checks: lightness monotone, adjacent ΔL over the 0.06 gate,
`#b05a5a` at 3.70:1 against the surface, hue spread 1 degree. The 3.70:1 clears
the 3:1 floor for marks, not only the 2:1 relief an ordinal light end is allowed.
That reasoning goes into the comment block at the top of `charts.js`, the way the
other two charts' colours are recorded.

A negative balance is put in the accent colour. The minus sign and the table
below carry it too, so the colour reinforces rather than being the only channel.
This is not the `c-warn` treatment the position chart uses: that one appends a
separate label saying how many salaries fall outside their band, and here the
number being negative already is the warning.

Tooltips carry the period, its weekday count and its status. A `<details>` block
below holds the same data as a table, with entitlement, carry-over, taken,
planned and remaining per person, so nothing depends on colour or position
alone.

Thirty rows at 22 pixels plus five department headings at 30 comes to about 850
pixels. That is tall but it is one scroll, and splitting it would break the
comparison the chart exists for.

## Seed data

All 30 people get an entitlement for 2025 and 2026. Levels 1 to 3 get 30 days,
level 4 gets 28 or 30. A handful carry days over into 2026, so the carry-over
column has visible cause.

180 periods: two per person in 2025 and four in 2026, placed in seasonal windows
that are jittered per person so the bars do not line up into columns across the
chart. Today is 15 August 2026, so 2026 periods that have ended are `genommen`,
the nearer future is `genehmigt` and the rest is `geplant`, which comes out at 90
to 16 to 14. All of 2025 is `genommen`. Two people are given more days than they
have, so the over-allowance warning has something to show.

The 2025 periods are not filler. A person's 2025 balance is exactly what they
carry into 2026, so the three numbers explain each other instead of being
unrelated piles, and a test asserts it.

The rows are written out as literal `VALUES`, like the rest of the file. A
generated series would be shorter and would make every row a puzzle.

## Rolling it out

Both `schema-configmap.yaml` files, staging and production, get the tables and
the seed. They differ only in the database name and the ConfigMap name, and that
stays true.

No `ALTER` against the running databases. Only new tables are added, and
`CREATE TABLE IF NOT EXISTS` creates those on the next sync; the `WHERE NOT
EXISTS` guards then fill them because they are empty. This is the first schema
change that needs no migration note.

The `GRANT` in both `seed-job.yaml` files and in `test/db.sh` must name the two
new tables. Without it the app hits error 42501, which `errors.js` maps to 500
on purpose. The page would then say "Interner Fehler" and nothing would point at
the missing grant. The row count assertion at the end of `db.sh` is extended in
the same edit.

Version goes to 3.3.0 in `package.json` and in every `?v=` query string.

## Tests

`api.test.js`:

- CRUD on both resources, including the 404 on an unknown id
- weekday counting, checked against a period with a known answer
- an overlapping period is refused with 409
- a period crossing 31 December is refused with 400
- `rest` equals entitlement plus carry-over minus taken minus planned
- a person without an entitlement row appears in `by=urlaub` with a null
- `?jahr=` filters, and the default is the current year

`pages.test.js`: the seventh navigation entry, in the same position on all seven
pages, with `urlaub.html` present on disk.
