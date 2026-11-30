import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { request as httpRequest } from 'node:http';
import { createApp } from '../server.js';
import { pool } from '../db.js';
import { statusFor } from '../errors.js';

let base;
let server;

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
// An explicit cookie header on the call wins over the admin default: Tasks 8
// and 9 need to assert that a benutzer session is refused where an admin is
// allowed, and that only works if fetch(url, { headers: { cookie } }) actually
// runs as that cookie's owner rather than silently as admin.
const bareFetch = globalThis.fetch;
globalThis.fetch = (url, options = {}) => bareFetch(url, {
  ...options,
  // Object.fromEntries(new Headers(...)) accepts a plain object, a Headers
  // instance or an array of pairs alike, and lower-cases every name, so a
  // caller-supplied "Cookie" cannot end up alongside a lowercase "cookie" as
  // two separate headers.
  headers: {
    ...(cookie ? { cookie } : {}),
    ...Object.fromEntries(new Headers(options.headers)),
  },
});

// fetch() runs every request-target through the WHATWG URL parser, which
// quietly collapses ".." and "." segments before the bytes ever leave the
// process. That hides exactly the gap the page guard has to close: Express's
// req.path is neither decoded nor normalised, so the guard must cope with
// whatever a raw HTTP client sends. This bypasses fetch entirely and puts the
// given string on the request line unchanged, the way a browser omitting the
// URL object, a proxy, or curl could.
function rawRequest(path, { headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const req = httpRequest({
      hostname: '127.0.0.1',
      port: server.address().port,
      path,
      method: 'GET',
      headers,
    }, (res) => {
      res.resume();
      res.on('end', () => resolve(res));
    });
    req.on('error', reject);
    req.end();
  });
}

before(async () => {
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  const admin = await login('mkoellges', 'manager123');
  assert.equal(admin.res.status, 200, 'the suite could not log in as mkoellges');
  cookie = admin.cookie;
});

after(async () => {
  await new Promise((r) => server.close(r));
  await pool.end();
});

test('healthz reports ok while the database is up', async () => {
  const res = await fetch(`${base}/healthz`);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { status: 'ok' });
});

test('meta reports stage and hostname', async () => {
  const res = await fetch(`${base}/api/meta`);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.stage, 'TEST');
  assert.equal(typeof body.hostname, 'string');
  assert.ok(body.hostname.length > 0);
});

// --- Task 4: error mapping ---------------------------------------------------

test('postgres error codes map to http status', () => {
  assert.equal(statusFor({ code: '23503' }), 409); // foreign key
  assert.equal(statusFor({ code: '23505' }), 409); // unique
  assert.equal(statusFor({ code: '23514' }), 400); // check
  assert.equal(statusFor({ code: '23502' }), 400); // not null
  // Insufficient privilege is a deployment mistake, not a caller mistake, so it
  // must not turn into a 4xx that makes the browser look guilty.
  assert.equal(statusFor({ code: '42501' }), 500);
  assert.equal(statusFor({}), 500);
  assert.equal(statusFor(new Error('boom')), 500);
});

// --- Task 5: abteilung and job ----------------------------------------------

test('abteilung list carries head counts', async () => {
  const rows = await (await fetch(`${base}/api/abteilung`)).json();
  assert.equal(rows.length, 5);
  assert.deepEqual(rows.map((r) => r.mitarbeiter), [1, 12, 5, 3, 9]);
  assert.equal(rows[0].bezeichnung, 'Geschäftsführung');
  assert.equal(rows[0].standort, 'Berlin');
});

test('job list carries head counts and numeric bands', async () => {
  const rows = await (await fetch(`${base}/api/job`)).json();
  assert.equal(rows.length, 4);
  assert.deepEqual(rows.map((r) => r.mitarbeiter), [1, 3, 6, 20]);
  const ceo = rows.find((r) => r.bezeichnung === 'CEO');
  assert.equal(ceo.min_eur_monat, 18000);   // number, not "18000.00"
  assert.equal(ceo.max_eur_monat, 25000);
});

test('a new abteilung gets the next free id', async () => {
  const res = await fetch(`${base}/api/abteilung`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ bezeichnung: 'Marketing', standort: 'Bremen' }),
  });
  assert.equal(res.status, 201);
  const created = await res.json();
  assert.equal(created.abt_id, 6);
  assert.equal(created.mitarbeiter, 0);
});

test('a duplicate abteilung name is refused with 409', async () => {
  const res = await fetch(`${base}/api/abteilung`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ bezeichnung: 'Entwicklung', standort: 'Kiel' }),
  });
  assert.equal(res.status, 409);
  assert.match((await res.json()).error, /bereits vergeben/);
});

test('an abteilung can be renamed', async () => {
  const res = await fetch(`${base}/api/abteilung/6`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ bezeichnung: 'Marketing', standort: 'Lübeck' }),
  });
  assert.equal(res.status, 200);
  assert.equal((await res.json()).standort, 'Lübeck');
});

test('an empty abteilung can be deleted', async () => {
  const res = await fetch(`${base}/api/abteilung/6`, { method: 'DELETE' });
  assert.equal(res.status, 204);
  const rows = await (await fetch(`${base}/api/abteilung`)).json();
  assert.equal(rows.length, 5);
});

test('deleting an abteilung with people gives 409 and names the count', async () => {
  const res = await fetch(`${base}/api/abteilung/2`, { method: 'DELETE' });
  assert.equal(res.status, 409);
  const body = await res.json();
  assert.match(body.error, /Entwicklung/);
  assert.match(body.error, /12/);
});

test('deleting a job with people gives 409 and names the count', async () => {
  const res = await fetch(`${base}/api/job/4`, { method: 'DELETE' });
  assert.equal(res.status, 409);
  const body = await res.json();
  assert.match(body.error, /Engineer/);
  assert.match(body.error, /20/);
});

test('a job band can be narrowed even though people fall outside it', async () => {
  const narrow = await fetch(`${base}/api/job/4`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      bezeichnung: 'Engineer', ebene: 4,
      min_eur_monat: 6000, max_eur_monat: 6800,
    }),
  });
  assert.equal(narrow.status, 200);
  assert.equal((await narrow.json()).min_eur_monat, 6000);

  // Put it back, so the aggregate tests further down do not depend on this one.
  const restore = await fetch(`${base}/api/job/4`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      bezeichnung: 'Engineer', ebene: 4,
      min_eur_monat: 4200, max_eur_monat: 6800,
    }),
  });
  assert.equal(restore.status, 200);
});

test('an unknown abteilung id gives 404 on delete and on put', async () => {
  assert.equal((await fetch(`${base}/api/abteilung/999`, { method: 'DELETE' })).status, 404);
  const put = await fetch(`${base}/api/abteilung/999`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ bezeichnung: 'Nirgendwo', standort: 'X' }),
  });
  assert.equal(put.status, 404);
});

// --- Task 6: personal including pay -----------------------------------------

test('personal list joins job, abteilung and pay', async () => {
  const rows = await (await fetch(`${base}/api/personal`)).json();
  assert.equal(rows.length, 30);
  const ceo = rows[0];
  assert.equal(ceo.pers_id, 1);
  assert.equal(ceo.name, 'Becker');
  assert.equal(ceo.job, 'CEO');
  assert.equal(ceo.abteilung, 'Geschäftsführung');
  assert.equal(ceo.gehalt_eur_monat, 21500);
  assert.equal(ceo.monate, 12);
  assert.equal(ceo.gehalt_eur_jahr, 258000);
});

test('creating a person writes both tables and picks the next id', async () => {
  const res = await fetch(`${base}/api/personal`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      name: 'Neu', vorname: 'Nina', strasse: 'Testweg 1',
      plz: '12345', ort: 'Teststadt', job_id: 4, abteilung_id: 2,
      gehalt_eur_monat: 5000, monate: 13,
    }),
  });
  assert.equal(res.status, 201);
  const created = await res.json();
  assert.equal(created.pers_id, 31);
  assert.equal(created.gehalt_eur_jahr, 65000);
  assert.equal(created.abteilung, 'Entwicklung');
  assert.equal((await (await fetch(`${base}/api/personal`)).json()).length, 31);
});

test('updating a person changes both tables', async () => {
  const res = await fetch(`${base}/api/personal/31`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      name: 'Neu', vorname: 'Nina', strasse: 'Testweg 2',
      plz: '54321', ort: 'Andersstadt', job_id: 3, abteilung_id: 4,
      gehalt_eur_monat: 7500, monate: 12,
    }),
  });
  assert.equal(res.status, 200);
  const updated = await res.json();
  assert.equal(updated.strasse, 'Testweg 2');
  assert.equal(updated.job, 'Team-Leiter');
  assert.equal(updated.abteilung, 'Finanzen');
  assert.equal(updated.gehalt_eur_jahr, 90000);
});

test('months outside 12 to 14 are refused with 400', async () => {
  const res = await fetch(`${base}/api/personal/31`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      name: 'Kaputt', vorname: 'Klaus', strasse: 'Sollnichtdurch 9',
      plz: '11111', ort: 'Nirgendwo', job_id: 3, abteilung_id: 4,
      gehalt_eur_monat: 7500, monate: 18,
    }),
  });
  assert.equal(res.status, 400);
  assert.match((await res.json()).error, /Bereich/);
});

// This is the test that proves the transaction. Without tx() the personal row
// would already be committed when the gehalt update hits the check constraint,
// and the row would carry the new name with the old pay.
test('a rejected update leaves the row completely untouched', async () => {
  const rows = await (await fetch(`${base}/api/personal`)).json();
  const p = rows.find((r) => r.pers_id === 31);
  assert.equal(p.name, 'Neu');            // not "Kaputt"
  assert.equal(p.strasse, 'Testweg 2');   // not "Sollnichtdurch 9"
  assert.equal(p.monate, 12);
  assert.equal(p.gehalt_eur_jahr, 90000);
});

test('deleting a person removes the pay row too', async () => {
  assert.equal((await fetch(`${base}/api/personal/31`, { method: 'DELETE' })).status, 204);
  assert.equal((await (await fetch(`${base}/api/personal`)).json()).length, 30);

  // Creating again reuses pers_id 31, because max(pers_id) is 30 again. If the
  // old pay row had survived, inserting into gehalt would hit the primary key
  // and come back as 409. A 201 proves the cascade fired.
  const again = await fetch(`${base}/api/personal`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      name: 'Nochmal', vorname: 'Nils', strasse: 'Testweg 3',
      plz: '99999', ort: 'Wiederstadt', job_id: 4, abteilung_id: 2,
      gehalt_eur_monat: 4400, monate: 12,
    }),
  });
  assert.equal(again.status, 201);
  assert.equal((await again.json()).pers_id, 31);

  // Leave exactly 30 people behind for the aggregate tests.
  assert.equal((await fetch(`${base}/api/personal/31`, { method: 'DELETE' })).status, 204);
});

test('an unknown department is refused with 409', async () => {
  const res = await fetch(`${base}/api/personal`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      name: 'Falsch', vorname: 'Fritz', strasse: 'Weg 1',
      plz: '11111', ort: 'Nirgendwo', job_id: 4, abteilung_id: 99,
      gehalt_eur_monat: 5000, monate: 12,
    }),
  });
  assert.equal(res.status, 409);
  assert.equal((await (await fetch(`${base}/api/personal`)).json()).length, 30);
});

test('an unknown person gives 404 on put and on delete', async () => {
  assert.equal((await fetch(`${base}/api/personal/999`, { method: 'DELETE' })).status, 404);
  const put = await fetch(`${base}/api/personal/999`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      name: 'X', vorname: 'Y', strasse: 'Z 1', plz: '00000', ort: 'Q',
      job_id: 4, abteilung_id: 2, gehalt_eur_monat: 5000, monate: 12,
    }),
  });
  assert.equal(put.status, 404);
});

// --- Task 7: aggregates ------------------------------------------------------

async function setEngineerBand(min, max) {
  const res = await fetch(`${base}/api/job/4`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      bezeichnung: 'Engineer', ebene: 4,
      min_eur_monat: min, max_eur_monat: max,
    }),
  });
  assert.equal(res.status, 200);
}

test('gesamt aggregate matches hand computed figures', async () => {
  const s = await (await fetch(`${base}/api/stats?by=gesamt`)).json();
  assert.equal(s.anzahl, 30);
  assert.equal(s.summe_jahr, 2714000);
  assert.equal(s.mittel_jahr, 90466.67);
});

test('abteilung aggregate matches hand computed figures', async () => {
  const rows = await (await fetch(`${base}/api/stats?by=abteilung`)).json();
  assert.deepEqual(rows.map((r) => r.label),
    ['Geschäftsführung', 'Entwicklung', 'Vertrieb', 'Finanzen', 'IT-Betrieb']);
  assert.deepEqual(rows.map((r) => r.anzahl), [1, 12, 5, 3, 9]);
  assert.deepEqual(rows.map((r) => r.summe_jahr),
    [258000, 1044950, 471750, 218050, 721250]);
  assert.equal(typeof rows[1].summe_jahr, 'number'); // not "1044950.00"
});

test('position aggregate matches hand computed figures', async () => {
  await setEngineerBand(4200, 6800);
  const rows = await (await fetch(`${base}/api/stats?by=position`)).json();
  assert.deepEqual(rows.map((r) => r.label),
    ['CEO', 'Bereichsleiter', 'Team-Leiter', 'Engineer']);
  assert.deepEqual(rows.map((r) => r.anzahl), [1, 3, 6, 20]);
  assert.deepEqual(rows.map((r) => r.summe_jahr),
    [258000, 456300, 623300, 1376400]);
  assert.deepEqual(rows.map((r) => r.mittel_jahr),
    [258000, 152100, 103883.33, 68820]);
  const eng = rows.find((r) => r.label === 'Engineer');
  assert.equal(eng.min_band, 4200);
  assert.equal(eng.max_band, 6800);
  assert.equal(eng.ausserhalb_band, 0);
});

test('narrowing a band raises ausserhalb_band instead of failing', async () => {
  await setEngineerBand(6000, 6800);
  const rows = await (await fetch(`${base}/api/stats?by=position`)).json();
  const eng = rows.find((r) => r.label === 'Engineer');
  // Of the 20 engineers only 6050, 6200, 6350, 6500 and 6750 stay inside.
  assert.equal(eng.ausserhalb_band, 15);
  assert.equal(eng.anzahl, 20);
  await setEngineerBand(4200, 6800);
});

test('an unknown by value gives 400', async () => {
  const res = await fetch(`${base}/api/stats?by=quatsch`);
  assert.equal(res.status, 400);
  assert.match((await res.json()).error, /abteilung, position, gesamt, urlaub oder urlaub-gesamt/);
});

test('mittel_monat is its own average, not the yearly mean divided by twelve', async () => {
  const rows = await (await fetch(`${base}/api/stats?by=position`)).json();
  // Hand computed from the seed: CEO 21500, Bereichsleiter 35100/3,
  // Team-Leiter 48500/6, Engineer 106700/20.
  assert.deepEqual(rows.map((r) => r.mittel_monat), [21500, 11700, 8083.33, 5335]);

  // The Bereichsleiter row is the one that catches the mistake: they are paid
  // over 13 months, so mittel_jahr / 12 gives 12675, which is higher than any
  // salary in that group and outside the range it claims to summarise.
  const bl = rows.find((r) => r.label === 'Bereichsleiter');
  assert.notEqual(bl.mittel_monat, bl.mittel_jahr / 12);

  // The invariant behind it: a mean always sits inside its own range.
  for (const r of rows) {
    assert.ok(r.mittel_monat >= r.min_monat && r.mittel_monat <= r.max_monat,
      `${r.label}: mittel_monat ${r.mittel_monat} outside ${r.min_monat}..${r.max_monat}`);
  }
});

// The old nginx site served /style.css at the same hostname with no
// Cache-Control and a Last-Modified from 2023. Browsers then guess a freshness
// lifetime of roughly a tenth of the age, which is months, and never ask the
// server. After the switch the pages arrived styled by a three year old
// stylesheet. The version query makes every release a new URL, so a cached
// asset from the previous one cannot be reused.
test('asset links carry the current version, so a cached copy cannot win', async () => {
  const { readFile } = await import('node:fs/promises');
  const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url)));
  const pages = ['index.html', 'mitarbeiter.html', 'jobs.html', 'abteilungen.html',
                 'organigramm.html', 'report.html'];

  for (const page of pages) {
    const html = await readFile(new URL(`../public/${page}`, import.meta.url), 'utf8');
    const refs = [...html.matchAll(/(?:href|src)="([^"]+\.(?:css|js))(\?v=([^"]*))?"/g)];
    // One is enough: the welcome page links the stylesheet and no script.
    // What matters is that every link a page does carry is stamped.
    assert.ok(refs.length >= 1, `${page} links no assets at all`);
    for (const [, file, , version] of refs) {
      assert.equal(version, pkg.version,
        `${page} links ${file} with version ${version}, package.json says ${pkg.version}`);
    }
  }
});

test('personal rows carry the level of their position', async () => {
  const rows = await (await fetch(`${base}/api/personal`)).json();

  const byJob = { CEO: 1, Bereichsleiter: 2, 'Team-Leiter': 3, Engineer: 4 };
  for (const r of rows) {
    assert.equal(r.ebene, byJob[r.job],
      `${r.vorname} ${r.name} is ${r.job} but carries ebene ${r.ebene}`);
  }
  assert.deepEqual(
    [1, 2, 3, 4].map((e) => rows.filter((r) => r.ebene === e).length),
    [1, 3, 6, 20]);
});

// The page builds a block per department and a heading per level. A person
// without either would land in no block at all and silently disappear.
test('every person has a department and a position', async () => {
  const rows = await (await fetch(`${base}/api/personal`)).json();
  for (const r of rows) {
    assert.ok(r.abteilung, `${r.pers_id} has no department`);
    assert.ok(r.job, `${r.pers_id} has no position`);
    assert.ok(Number.isInteger(r.ebene), `${r.pers_id} has no level`);
  }
});

// The two environments must run the same schema. They used to differ in the line
// that granted rights, which the seed job now issues instead, so the SQL is
// identical and this test says so. Both files are in this repository, so it
// always runs; when the schema lived in the gitops repo the comparison was
// skipped unless somebody pointed GITOPS_REPO at a checkout.
test('the staging and production schemas are identical', async () => {
  const { execFile } = await import('node:child_process');
  const { promisify } = await import('node:util');
  const run = promisify(execFile);
  const read = async (env) => (await run('yq',
    ['-e', '.data."init.sql"', `../k8s/database/${env}/schema-configmap.yaml`])).stdout;

  const staging = await read('staging');
  const production = await read('production');
  assert.equal(staging, production, 'the two schema ConfigMaps have drifted apart');
  assert.ok(staging.includes('CREATE TABLE IF NOT EXISTS abteilung'),
    'the schema does not look like the schema');
  assert.ok(!staging.includes('GRANT'),
    'the GRANT belongs in the seed job, not in the schema');
});

test('meta carries the version and the build details', async () => {
  const { readFile } = await import('node:fs/promises');
  const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url)));

  const body = await (await fetch(`${base}/api/meta`)).json();
  assert.equal(body.version, pkg.version);
  assert.equal(body.node, process.version);

  // Nothing sets the build arguments in a local test run, so both fields have to
  // say so. An empty string here would show as a blank line in the dialog, which
  // reads like a bug rather than like a plain build.
  assert.equal(body.commit, 'unbekannt');
  assert.equal(body.buildDate, 'unbekannt');

  // The header still needs what it always needed.
  assert.equal(body.stage, 'TEST');
  assert.ok(body.hostname.length > 0);
});

test('meta answers without touching the database', async () => {
  // The welcome page loads about.js and nothing else. If meta ever grew a query,
  // that page would start failing whenever the database is down, which is
  // exactly what it must not do.
  const text = await (await import('node:fs/promises'))
    .readFile(new URL('../server.js', import.meta.url), 'utf8');
  const metaBlock = text.slice(text.indexOf("app.get('/api/meta'"),
                               text.indexOf("app.use('/api', authRouter)"));
  assert.ok(metaBlock.length > 0, 'could not find the meta handler');
  assert.ok(!metaBlock.includes('q('),
    'the meta handler queries the database, which the welcome page cannot afford');
});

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
  // Deleted right after each case, not batched at the end: two of these date
  // ranges overlap each other (the lone 2nd overlaps the 2nd-to-6th, which
  // overlaps the 6th-to-9th), and they all use the same person, so a later
  // case would otherwise collide with an earlier one still sitting in the table.
  for (const c of cases) {
    const res = await fetch(`${base}/api/urlaub`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ pers_id: 30, von: c.von, bis: c.bis, status: 'geplant' }),
    });
    assert.equal(res.status, 201, `${c.von}..${c.bis}`);
    const row = await res.json();
    assert.equal(row.werktage, c.werktage, `${c.von}..${c.bis}`);
    await fetch(`${base}/api/urlaub/${row.urlaub_id}`, { method: 'DELETE' });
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

test('an unknown urlaub id gives 404 on delete and on put', async () => {
  assert.equal((await fetch(`${base}/api/urlaub/999999`, { method: 'DELETE' })).status, 404);

  // Person 30 is free in March and April 2026, so this pins the not-found path
  // rather than the overlap path. The route checks overlap before existence,
  // so a PUT to an unknown id whose dates do clash with a seeded period would
  // answer 409, not 404; that case is deliberately not asserted here.
  const put = await fetch(`${base}/api/urlaub/999999`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ pers_id: 30, von: '2026-03-02', bis: '2026-03-06', status: 'geplant' }),
  });
  assert.equal(put.status, 404);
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

// The plan pins these four flags in words; this is what checks the code still
// says what the plan promises. Between this test and a cookie shipped without
// HttpOnly, or with SameSite left off, there is nothing but a one-word typo.
test('the session cookie carries HttpOnly, SameSite=Strict, Path=/ and a Max-Age', async () => {
  const res = await fetch(`${base}/api/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ login: 'mkoellges', passwort: 'manager123' }),
  });
  const setCookie = res.headers.getSetCookie?.()[0] ?? res.headers.get('set-cookie') ?? '';
  assert.match(setCookie, /(?:^|;\s*)HttpOnly(?:;|$)/i);
  assert.match(setCookie, /(?:^|;\s*)SameSite=Strict(?:;|$)/i);
  assert.match(setCookie, /(?:^|;\s*)Path=\//i);
  assert.match(setCookie, /(?:^|;\s*)Max-Age=\d+/i);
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

test('an explicit cookie header overrides the suite default, not the other way round', async () => {
  // The guard for Tasks 8 and 9: they need fetch(url, { headers: { cookie } })
  // to run as that cookie's own account, not silently as the admin default.
  const { res: loginRes, cookie: benutzerCookie } = await login('abecker', 'user123');
  assert.equal(loginRes.status, 200);
  const me = await (await fetch(`${base}/api/me`, { headers: { cookie: benutzerCookie } })).json();
  assert.equal(me.login, 'abecker');
  assert.notEqual(me.login, 'mkoellges');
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

// --- page guard: bypasses --------------------------------------------------
// req.path is parseurl(req).pathname: neither percent-decoded nor normalised.
// serve-static decodes and normalises before it opens a file. Each case below
// is a string where those two disagree, and the guard has to land on the same
// answer serve-static would, or the file gets served (or refused) on the raw
// string instead of the real one.

test('a percent-encoded dot still requires a session', async () => {
  for (const path of ['/mitarbeiter%2Ehtml', '/mitarbeiter.htm%6C']) {
    const res = await rawRequest(path);
    assert.equal(res.statusCode, 302, path);
    assert.equal(res.headers.location, '/login.html', path);
  }
});

test('a different case still requires a session', async () => {
  for (const path of ['/MITARBEITER.HTML', '/mitarbeiter.HTML']) {
    const res = await rawRequest(path);
    assert.equal(res.statusCode, 302, path);
    assert.equal(res.headers.location, '/login.html', path);
  }
});

test('a doubled slash or a dotted prefix still enforces the role', async () => {
  const { cookie: c } = await login('abecker', 'user123');
  for (const path of ['//mitarbeiter.html', '/./mitarbeiter.html', '/sub/../mitarbeiter.html']) {
    const res = await rawRequest(path, { headers: { cookie: c } });
    assert.equal(res.statusCode, 403, path);
  }
});

test('a trailing slash, a query string and the bare paths behave as their target would', async () => {
  // serve-static resolves /mitarbeiter.html/ to mitarbeiter.html/index.html, a
  // directory that does not exist, so this used to fall through the guard (it
  // does not end in .html) to a static 404. The guard now maps a trailing
  // slash the same way, sees an unknown page and redirects before static ever
  // gets a chance to answer 404.
  assert.equal((await rawRequest('/mitarbeiter.html/')).statusCode, 302);
  for (const path of ['/mitarbeiter.html?x=1', '/', '/index.html']) {
    assert.equal((await rawRequest(path)).statusCode, 302, path);
  }
});

// serve-static maps every directory to <dir>/index.html, not just the site
// root, so a request for a directory must be guarded like its index would be,
// even if the directory (and therefore the index.html behind it) does not
// exist on disk. Before this, such a path did not end in .html, so the guard
// waved it through with no session check at all.
test('a directory-style path is guarded like its index, with no file behind it', async () => {
  assert.equal((await rawRequest('/berichte/')).statusCode, 302);
});

test('the bare root still resolves to index.html', async () => {
  assert.equal((await rawRequest('/')).statusCode, 302);
});

// Same fix, arrived at by a different route each time. These two only check
// that the live server ends up somewhere sane; they cannot pin the ordering
// of decode, normalise and append inside the guard itself, because the
// default-deny rule means a wrongly ordered key is *less* recognised, not
// more, so a wrong ordering fails at least as closed as the right one and
// answers with the same status. seitenSchluessel's ordering is pinned
// directly, by unit tests in middleware.test.js that check the derived key
// rather than an HTTP status.
test('a percent-encoded or doubled slash still reaches the directory-index fix', async () => {
  // decodeURIComponent turns %2f into /, landing on the same "/berichte/"
  // the guard already treats as an index request.
  assert.equal((await rawRequest('/berichte%2f')).statusCode, 302);
  // The doubled trailing slash survives normalise, so this is still a
  // request ending in "/", not the doubled leading slash case above.
  assert.equal((await rawRequest('//berichte//')).statusCode, 302);
});

// This pins a fixture-dependent fact, not a property of the guard: with no
// public/berichte/ directory on disk, posix.normalize('/berichte/.') collapses
// to "/berichte" (no trailing slash, no .html suffix), the guard treats it as
// a bare extension-less asset and lets it fall through to static's own 404. If
// public/berichte/index.html existed, express.static would answer this same
// request with its own 301 to /berichte/./ first, and the guard would then
// see and correctly redirect that on the next hop. Either way nothing leaks;
// this only checks the no-file case, which is what exists today.
test('a trailing dot segment normalises the slash away, falling through to a 404 with no such resource', async () => {
  assert.equal((await rawRequest('/berichte/.')).statusCode, 404);
});

test('a page the tree does not name defaults to admin, not to open', async () => {
  const { cookie: c } = await login('abecker', 'user123');
  const res = await rawRequest('/urlaub.html', { headers: { cookie: c } });
  assert.equal(res.statusCode, 403);
});

test('a malformed percent escape is refused with 400, not an unhandled throw', async () => {
  const res = await rawRequest('/%E0%A4%A.html');
  assert.equal(res.statusCode, 400);
});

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

// The point of Fix 1: a refused period must not block its own dates. If the
// dates are then agreed after all, either verbally or by an administrator
// booking on the person's behalf, the same range has to be plannable again,
// not rejected against a row everybody can see is abgelehnt.
test('a refused period does not block the same dates from being planned again', async () => {
  const refused = await (await fetch(`${base}/api/urlaub`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ pers_id: 30, von: '2026-03-02', bis: '2026-03-06', status: 'abgelehnt' }),
  })).json();

  const again = await fetch(`${base}/api/urlaub`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ pers_id: 30, von: '2026-03-02', bis: '2026-03-06', status: 'geplant' }),
  });
  assert.equal(again.status, 201);
  const row = await again.json();

  await fetch(`${base}/api/urlaub/${refused.urlaub_id}`, { method: 'DELETE' });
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

test('deciding an already-decided row is refused, naming the status it already has', async () => {
  const created = await (await fetch(`${base}/api/urlaub`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ pers_id: 30, von: '2026-03-02', bis: '2026-03-06', status: 'geplant' }),
  })).json();

  const erste = await fetch(`${base}/api/urlaub/${created.urlaub_id}/entscheidung`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ status: 'genehmigt' }),
  });
  assert.equal(erste.status, 200);

  const zweite = await fetch(`${base}/api/urlaub/${created.urlaub_id}/entscheidung`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ status: 'abgelehnt' }),
  });
  assert.equal(zweite.status, 409);
  assert.match((await zweite.json()).error, /genehmigt/);

  await fetch(`${base}/api/urlaub/${created.urlaub_id}`, { method: 'DELETE' });
});

test('deciding a row that was already taken is refused and leaves it untouched', async () => {
  const rows = await (await fetch(`${base}/api/urlaub?jahr=2026`)).json();
  const genommen = rows.find((r) => r.status === 'genommen');
  assert.ok(genommen, 'the seed has no genommen row to test against');

  const res = await fetch(`${base}/api/urlaub/${genommen.urlaub_id}/entscheidung`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ status: 'genehmigt' }),
  });
  assert.equal(res.status, 409);
  assert.match((await res.json()).error, /genommen/);

  const nachher = await (await fetch(`${base}/api/urlaub?jahr=2026`)).json();
  assert.equal(nachher.find((r) => r.urlaub_id === genommen.urlaub_id).status, 'genommen');
});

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

// Guard for Task 10: its trimmed benutzer form drops the status field
// entirely, so the request it sends carries no status at all. The status is
// always forced to geplant regardless, so its absence must not be a 400.
test('a normal account may leave out status altogether; it is forced to geplant anyway', async () => {
  const res = await alsBenutzer('/api/urlaub', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ pers_id: 1, von: '2026-03-02', bis: '2026-03-06' }),
  });
  assert.equal(res.status, 201);
  const created = await res.json();
  assert.equal(created.status, 'geplant');
  await fetch(`${base}/api/urlaub/${created.urlaub_id}`, { method: 'DELETE' });
});

// Number(b.pers_id) would turn a string like "1.0" into the caller's own id,
// letting it past the ownership check and on into an integer column, where
// Postgres (not this code) would be the one to refuse it.
test('a pers_id that only coerces to an integer is refused with 400, not a database error', async () => {
  const res = await alsBenutzer('/api/urlaub', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ pers_id: '1.0', von: '2026-03-02', bis: '2026-03-06', status: 'geplant' }),
  });
  assert.equal(res.status, 400);
});

test('an administrator is not restricted by any of this', async () => {
  const rows = await (await fetch(`${base}/api/urlaub?jahr=2026`)).json();
  assert.ok(new Set(rows.map((r) => r.pers_id)).size > 1);
  assert.equal((await fetch(`${base}/api/personal`)).status, 200);
  assert.equal((await fetch(`${base}/api/stats?by=gesamt`)).status, 200);
});
