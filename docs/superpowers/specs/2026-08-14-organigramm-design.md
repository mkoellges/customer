# Organigramm page

Date: 2026-08-14
Status: approved, not yet built

## Goal

A fifth navigation entry next to Auswertung, showing who works in which
organisational unit.

Staging only for now. Production keeps running image 3.0.0 and does not get the
page yet.

## What it is not

There is no reporting relationship in the data. `personal` carries a department
and a position, `job` carries a level from 1 to 4, and nothing anywhere says who
reports to whom.

A tree with lines between people would therefore have to invent those lines.
Entwicklung has three Team-Leiter and eight Engineers; splitting the engineers
between the leads would be a guess presented as a fact. So the page shows
membership, which is what the data holds, and no hierarchy.

Adding a `vorgesetzter_id` column was considered and dropped. It would need a
migration against the running database, the same change in production later, and
the relationships would still be made up.

## What it shows

One block per department, in `abt_id` order, so Geschäftsführung comes first.
Each block has the department name, its location and its head count, and then its
people grouped by level:

```text
Entwicklung · München · 12 Mitarbeiter
  Bereichsleiter
    Marie Fischer
  Team-Leiter
    Felix Wagner · Laura Schulz · David Richter
  Engineer
    Nina Klein · Simon Wolf · Katrin Neumann · …
```

Level is carried by the grouping heading and by indentation, not by colour. Four
categorical hues would have to clear the palette validator, and level is an
ordinal scale anyway, not a set of identities.

Not every department has every level, and the seeded data already shows it:
Geschäftsführung has only level 1, and Finanzen has no Bereichsleiter at all, it
is led by a Team-Leiter. So the page renders only the levels a department
actually has. An empty heading would suggest a vacancy that nobody recorded.

## No new endpoint

The page composes what already exists:

- `GET /api/personal` for people with their position and department
- `GET /api/abteilung` for the location and head count

Grouping happens in the browser.

One column has to be added to the existing `/api/personal` query: `j.ebene`.
Without it the page can sort people by position name but not by rank. It is one
more column in a query that already joins `job`, and every existing consumer
ignores extra fields.

## HTML, not SVG

The other charts are hand written SVG because they place values on axes. This
page arranges 30 names in boxes, which is layout, not plotting.

In SVG every box width would have to be computed from the text, and a long name
like Zimmermann would overflow silently until somebody looked at it in a browser.
CSS grid reflows on its own and wraps text. So this page is plain HTML with grid,
styled from the same tokens as the rest.

## Files

New:

- `app/public/organigramm.html`
- `app/public/organigramm.js`

Changed:

- the navbar in all five pages, now with Organigramm between Abteilungen and
  Auswertung
- `app/public/style.css`, box styling for the page
- `app/routes/personal.js`, one extra column
- `app/package.json`, version to 3.1.0
- the `?v=` stamps on every page
- `k8s/overlay/staging/kustomization.yaml`, image tag to 3.1.0

## Versions

`package.json` and the image tag are aligned on 3.1.0. They had drifted apart,
2.0.0 against 3.0.0, which meant two numbers for one thing and a `?v=` stamp that
did not match the tag being deployed. From here there is one number.

## Tests

- `/api/personal` returns `ebene`, and it matches the position: CEO is 1,
  Engineer is 4.
- Every person carries a department and a position, so no block can be built with
  gaps.
- The existing asset version test catches a `?v=` stamp left behind on any page,
  including the new one.
- The container test lists `organigramm.html` among the pages that must be served.

How it looks is checked in a browser. No automated test replaces that.

## Out of scope

Production. It stays on 3.0.0 until this has run in staging. Rolling it forward
is then one line in the production overlay, since the image carries nothing
environment specific.
