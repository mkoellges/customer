# Welcome page and flat background

Date: 2026-08-14
Status: approved, not yet built

## Goal

A welcome page showing the photograph and the title "Personally", reached through
a new Home entry and served as the landing page.

The five working pages lose the photograph. It gets in the way when reading
tables and charts. They get a flat surface instead, in the tone that covers most
of the photograph.

Staging only. Production stays on image 3.0.0.

## The tone was measured, not chosen

The photograph was scaled to 240 by 160, converted to BMP and all 38,400 pixels
counted. Quantised to a 16 step grid:

| Colour | Share | Saturation |
| --- | --- | --- |
| `#485868` | 9.9% | 0.18 |
| `#485858` | 9.2% | 0.10 |
| `#282828` | 8.5% | 0.00 |

90% of the image has a saturation below 0.25. The tone with the largest share is
`#485868`, a blue grey. The mean over all low saturation pixels is `#404a4e`,
which was offered as an alternative and not taken.

Text `#f2f2f2` on `#485868` gives a contrast ratio of 6.45:1, above the 4.5:1
needed for body text.

The chart panels keep their own surface, `#1a1a19`. The palette validation behind
the report page was run against that surface, so it stays valid. The panels now
stand out more than they did against the photograph.

## Pages

| File | Menu entry |
| --- | --- |
| `index.html` | Home, the welcome page |
| `mitarbeiter.html` | Mitarbeiter, renamed from `index.html` |
| `jobs.html` | Positionen |
| `abteilungen.html` | Abteilungen |
| `organigramm.html` | Organigramm |
| `report.html` | Auswertung |

Six entries, Home first.

The welcome page takes over `index.html` rather than living at `home.html`. That
way the bare address lands on it with no server side redirect, and nothing has to
know about a special case.

## The welcome page reuses the original layout

`style.css` still carries `.wrapper` with the photograph and `.center` for
centred content, from the original nginx page. The welcome page uses exactly
those. No new layout is written; the old one finally has a page that suits it.

It shows the title and nothing else. No stage line, no data, no database call.

## The working pages

`.wrapper` gains a second class, `flat`, on the five working pages.
`.wrapper.flat` replaces the image with `#485868`.

`.page` loses its `background: rgba(0, 0, 0, 0.55)`. That overlay existed only to
darken the photograph enough for text. Over a chosen colour it would darken the
result and the surface would no longer be the tone that was measured.

## A test for the rename

Moving `index.html` to `mitarbeiter.html` means touching six navigation bars. A
link left behind fails only in a browser, and only if somebody clicks it.

So a test collects every `href` in every page's navigation and checks that the
file exists, that each page lists exactly six entries, and that each page marks
its own file active. It runs without a database and without a server.

## Versions

`package.json` and the image tag both go to 3.2.0. Staging pins 3.2.0.
Production stays on 3.0.0, so it keeps neither this page nor the Organigramm.

## Out of scope

No database change, no API change, no new endpoint. Production. The `dev`
overlay, which still runs the old static nginx image.
