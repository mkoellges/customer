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

// The About button used to be a static <li> copied into every hand written
// navbar, so this test used to read it straight off each page. nav.js draws it
// now, once who is logged in is known, so the button lives in nav.js and every
// page only needs to load about.js to answer its click.
test('the About button lives in nav.js, and every page loads about.js', async () => {
  const navSource = await html('nav.js');
  assert.match(navSource, /<button[^>]*id="about-open"[^>]*>About<\/button>/, 'nav.js has no About button');
  for (const file of IM_BAUM) {
    const source = await html(file);
    assert.match(source, /<script src="about\.js(\?v=[^"]*)?"><\/script>/, `${file} does not load about.js`);
  }
});

test('no page carries a placeholder link', async () => {
  for (const file of ALLE_SEITEN) {
    assert.ok(!(await html(file)).includes('href="#"'), `${file} has a placeholder link`);
  }
});
