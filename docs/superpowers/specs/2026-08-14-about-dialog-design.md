# About dialog

Date: 2026-08-14
Status: approved, not yet built

## Goal

An About entry at the right of the navigation that opens a small window over the
current page, naming the author and the version and build details.

Staging only, image 3.2.1. Production stays on 3.2.0.

## What it shows

```text
Personally
Autor     Manfred Köllges

Version   3.2.1
Commit    a1b2c3d
Gebaut    2026-08-14 09:41 UTC
Node      v26.7.0
Stage     STAGING
Pod       example-app-7cb79d544b-4zjjf
```

| Field | Source |
| --- | --- |
| Version | `package.json`, read once at startup |
| Commit, build time | `--build-arg` in the Dockerfile, kept as environment variables in the image |
| Node | `process.version` |
| Stage, pod | the environment, as before |

Built without those arguments, a plain `docker build` for instance, the two build
fields read `unbekannt`. Not a made up value and not an empty line: an About box
that quietly shows nothing is worse than one that admits it does not know.

`/api/meta` carries all of it. Every page already fetches that for its header, so
the dialog needs no second request.

## The control is a button, not a link

The navigation holds six links to pages. About does not navigate, it opens a
window, so it is a `<button>` styled to match rather than an `<a>`.

That is not only semantics. The navigation test counts `<li><a href=…>` entries
and checks every target resolves to a file. A seventh entry with `href="#"` would
either break it or force it to accept targets that are not pages. As a button the
six link assertions stay exactly as they are, and the test gains one line: every
page carries the About button and loads `about.js`.

## Behaviour

The backdrop dims. The panel sits on `#1a1a19`, the surface already validated for
the chart panels.

It closes on a click outside, on Escape, and on its close button. Opening moves
focus into the dialog; closing puts it back on the About button.

It is on all six pages, the welcome page included. That page gets a script for the
first time. `/api/meta` touches no database, so the welcome page stays free of
database calls as specified.

## A test for the whole chain

The container test already builds the image. It will build it with build
arguments set to known values and check that exactly those come back from
`/api/meta` in the running container.

That proves the chain holds from the build script through the Dockerfile into the
dialog, rather than proving that some string arrives.

## Versions

`package.json` and the image tag both go to 3.2.1. The staging overlay pins it.
Production stays on 3.2.0.

## Out of scope

Production. Any database change. Any change to what the existing pages show.
