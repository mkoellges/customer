-- Departments. Created first, because personal references it.
CREATE TABLE IF NOT EXISTS abteilung (
  abt_id      smallint    PRIMARY KEY,
  bezeichnung varchar(60) NOT NULL UNIQUE,
  standort    varchar(80) NOT NULL
);

-- Job catalogue. Created first, because personal references it.
-- The salary band is part of the schema so the pay structure is visible in
-- the model, not only in the seeded rows.
CREATE TABLE IF NOT EXISTS job (
  job_id        smallint      PRIMARY KEY,
  bezeichnung   varchar(60)   NOT NULL UNIQUE,
  ebene         smallint      NOT NULL CHECK (ebene BETWEEN 1 AND 4),
  min_eur_monat numeric(10,2) NOT NULL CHECK (min_eur_monat > 0),
  max_eur_monat numeric(10,2) NOT NULL,
  CHECK (max_eur_monat >= min_eur_monat)
);

-- Master data, one row per person. job_id and abteilung_id are NOT NULL, so
-- nobody exists without a job or a department, and neither reference cascades:
-- deleting a job or a department that still has people has to fail instead of
-- removing them silently.
CREATE TABLE IF NOT EXISTS personal (
  pers_id      integer      PRIMARY KEY,
  name         varchar(60)  NOT NULL,
  vorname      varchar(60)  NOT NULL,
  strasse      varchar(120) NOT NULL,
  plz          char(5)      NOT NULL,
  ort          varchar(80)  NOT NULL,
  job_id       smallint     NOT NULL REFERENCES job(job_id),
  abteilung_id smallint     NOT NULL REFERENCES abteilung(abt_id)
);

-- Pay, exactly one row per person. pers_id is primary key and foreign key
-- at once, so a second salary row cannot be inserted.
--
-- monate is how many monthly salaries are paid per year: 12, or 13 and 14
-- where Weihnachtsgeld and Urlaubsgeld apply. There is deliberately no
-- yearly column. Compute it when you need it:
--   select gehalt_eur_monat * monate as gehalt_eur_jahr from gehalt
CREATE TABLE IF NOT EXISTS gehalt (
  pers_id          integer       PRIMARY KEY REFERENCES personal(pers_id) ON DELETE CASCADE,
  gehalt_eur_monat numeric(10,2) NOT NULL CHECK (gehalt_eur_monat > 0),
  monate           smallint      NOT NULL CHECK (monate BETWEEN 12 AND 14)
);

-- Five departments.
INSERT INTO abteilung (abt_id, bezeichnung, standort)
SELECT * FROM (VALUES
  (1, 'Geschäftsführung', 'Berlin'),
  (2, 'Entwicklung',      'München'),
  (3, 'Vertrieb',         'Hamburg'),
  (4, 'Finanzen',         'Frankfurt am Main'),
  (5, 'IT-Betrieb',       'Köln')
) AS v (abt_id, bezeichnung, standort)
WHERE NOT EXISTS (SELECT 1 FROM abteilung);

-- Four roles. Monthly gross bands, oriented on German pay levels: an
-- engineer on 12 months lands between 50k and 82k a year, a division head
-- between 120k and 168k.
INSERT INTO job (job_id, bezeichnung, ebene, min_eur_monat, max_eur_monat)
SELECT * FROM (VALUES
  (1, 'CEO',            1, 18000.00, 25000.00),
  (2, 'Bereichsleiter', 2, 10000.00, 14000.00),
  (3, 'Team-Leiter',    3,  7000.00,  9500.00),
  (4, 'Engineer',       4,  4200.00,  6800.00)
) AS v (job_id, bezeichnung, ebene, min_eur_monat, max_eur_monat)
WHERE NOT EXISTS (SELECT 1 FROM job);

-- 30 people. pers_id 1 is the CEO, 2 to 4 are Bereichsleiter, 5 to 10 are
-- Team-Leiter, 11 to 30 are Engineers. The blocks are contiguous so the
-- structure is readable at a glance.
INSERT INTO personal (pers_id, name, vorname, strasse, plz, ort, job_id, abteilung_id)
SELECT * FROM (VALUES
  ( 1, 'Becker',     'Anna',      'Hauptstraße 12',   '10115', 'Berlin',            1, 1),
  ( 2, 'Schneider',  'Lukas',     'Lindenweg 4',      '20095', 'Hamburg',           2, 3),
  ( 3, 'Fischer',    'Marie',     'Am Wallgraben 27', '80331', 'München',           2, 2),
  ( 4, 'Weber',      'Jonas',     'Rosenstraße 9',    '50667', 'Köln',              2, 5),
  ( 5, 'Meyer',      'Sophie',    'Birkenallee 33',   '60311', 'Frankfurt am Main', 3, 4),
  ( 6, 'Wagner',     'Felix',     'Kirchgasse 18',    '70173', 'Stuttgart',         3, 2),
  ( 7, 'Schulz',     'Laura',     'Mühlenweg 5',      '40213', 'Düsseldorf',        3, 2),
  ( 8, 'Hoffmann',   'Tim',       'Bahnhofstraße 41', '44135', 'Dortmund',          3, 3),
  ( 9, 'Koch',       'Julia',     'Ahornstraße 7',    '45127', 'Essen',             3, 5),
  (10, 'Richter',    'David',     'Seestraße 22',     '04109', 'Leipzig',           3, 2),
  (11, 'Klein',      'Nina',      'Feldweg 14',       '28195', 'Bremen',            4, 2),
  (12, 'Wolf',       'Simon',     'Talstraße 3',      '01067', 'Dresden',           4, 2),
  (13, 'Neumann',    'Katrin',    'Gartenstraße 56',  '30159', 'Hannover',          4, 2),
  (14, 'Schwarz',    'Philipp',   'Uferweg 11',       '90402', 'Nürnberg',          4, 2),
  (15, 'Zimmermann', 'Lena',      'Bergstraße 8',     '47051', 'Duisburg',          4, 2),
  (16, 'Braun',      'Tobias',    'Eichenweg 19',     '44787', 'Bochum',            4, 2),
  (17, 'Krüger',     'Sarah',     'Marktplatz 2',     '42103', 'Wuppertal',         4, 2),
  (18, 'Hartmann',   'Daniel',    'Waldstraße 37',    '33602', 'Bielefeld',         4, 2),
  (19, 'Lange',      'Christina', 'Sonnenallee 25',   '53111', 'Bonn',              4, 3),
  (20, 'Werner',     'Markus',    'Brunnenstraße 6',  '68159', 'Mannheim',          4, 3),
  (21, 'Krause',     'Melanie',   'Hochstraße 48',    '76133', 'Karlsruhe',         4, 3),
  (22, 'Lehmann',    'Andreas',   'Wiesenweg 13',     '09111', 'Chemnitz',          4, 4),
  (23, 'Köhler',     'Stefanie',  'Parkstraße 21',    '39104', 'Magdeburg',         4, 4),
  (24, 'Herrmann',   'Christian', 'Ringstraße 9',     '24103', 'Kiel',              4, 5),
  (25, 'Walter',     'Bianca',    'Lerchenweg 30',    '55116', 'Mainz',             4, 5),
  (26, 'König',      'Oliver',    'Schulstraße 17',   '66111', 'Saarbrücken',       4, 5),
  (27, 'Mayer',      'Vanessa',   'Dorfstraße 44',    '99084', 'Erfurt',            4, 5),
  (28, 'Huber',      'Sebastian', 'Erlenweg 2',       '18055', 'Rostock',           4, 5),
  (29, 'Kaiser',     'Denise',    'Lindenstraße 52',  '38100', 'Braunschweig',      4, 5),
  (30, 'Fuchs',      'Matthias',  'Steinweg 26',      '06108', 'Halle (Saale)',     4, 5)
) AS v (pers_id, name, vorname, strasse, plz, ort, job_id, abteilung_id)
WHERE NOT EXISTS (SELECT 1 FROM personal);

-- Monthly salary and how many months are paid out. Every value sits inside
-- the band of that person's job.
INSERT INTO gehalt (pers_id, gehalt_eur_monat, monate)
SELECT * FROM (VALUES
  ( 1, 21500.00, 12),
  ( 2, 11800.00, 13),
  ( 3, 12400.00, 13),
  ( 4, 10900.00, 13),
  ( 5,  7400.00, 13),
  ( 6,  8100.00, 13),
  ( 7,  7900.00, 13),
  ( 8,  8800.00, 13),
  ( 9,  7200.00, 12),
  (10,  9100.00, 13),
  (11,  4350.00, 12),
  (12,  5100.00, 13),
  (13,  4800.00, 12),
  (14,  6200.00, 14),
  (15,  5650.00, 13),
  (16,  4450.00, 12),
  (17,  5900.00, 13),
  (18,  6500.00, 14),
  (19,  4700.00, 12),
  (20,  5300.00, 13),
  (21,  6050.00, 13),
  (22,  4250.00, 12),
  (23,  5450.00, 13),
  (24,  6750.00, 14),
  (25,  4950.00, 12),
  (26,  5750.00, 13),
  (27,  4600.00, 12),
  (28,  6350.00, 14),
  (29,  5200.00, 13),
  (30,  4400.00, 12)
) AS v (pers_id, gehalt_eur_monat, monate)
WHERE NOT EXISTS (SELECT 1 FROM gehalt);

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
  -- abgelehnt is refused vacation. It stays in the table so the person who
  -- asked can see what happened, and counts for nothing.
  status    varchar(10) NOT NULL CHECK (status IN ('geplant','genehmigt','genommen','abgelehnt')),
  CHECK (bis >= von),
  CHECK (extract(year from von) = extract(year from bis))
);

-- Entitlement for 2025 and 2026. Levels 1 to 3 get 30 days, level 4 gets 28
-- or 30. Five people carry days into 2026, and the amount is exactly what
-- their 2025 periods left over, so the three numbers explain each other.
INSERT INTO urlaubsanspruch (anspruch_id, pers_id, jahr, tage_anspruch, tage_uebertrag)
SELECT * FROM (VALUES
  (  1,  1, 2025, 30, 0),
  (  2,  1, 2026, 30, 0),
  (  3,  2, 2025, 30, 0),
  (  4,  2, 2026, 30, 0),
  (  5,  3, 2025, 30, 0),
  (  6,  3, 2026, 30, 5),
  (  7,  4, 2025, 30, 0),
  (  8,  4, 2026, 30, 0),
  (  9,  5, 2025, 30, 0),
  ( 10,  5, 2026, 30, 0),
  ( 11,  6, 2025, 30, 0),
  ( 12,  6, 2026, 30, 0),
  ( 13,  7, 2025, 30, 0),
  ( 14,  7, 2026, 30, 3),
  ( 15,  8, 2025, 30, 0),
  ( 16,  8, 2026, 30, 0),
  ( 17,  9, 2025, 30, 0),
  ( 18,  9, 2026, 30, 0),
  ( 19, 10, 2025, 30, 0),
  ( 20, 10, 2026, 30, 0),
  ( 21, 11, 2025, 30, 0),
  ( 22, 11, 2026, 30, 0),
  ( 23, 12, 2025, 28, 0),
  ( 24, 12, 2026, 28, 0),
  ( 25, 13, 2025, 30, 0),
  ( 26, 13, 2026, 30, 0),
  ( 27, 14, 2025, 30, 0),
  ( 28, 14, 2026, 30, 2),
  ( 29, 15, 2025, 28, 0),
  ( 30, 15, 2026, 28, 0),
  ( 31, 16, 2025, 30, 0),
  ( 32, 16, 2026, 30, 0),
  ( 33, 17, 2025, 30, 0),
  ( 34, 17, 2026, 30, 0),
  ( 35, 18, 2025, 28, 0),
  ( 36, 18, 2026, 28, 0),
  ( 37, 19, 2025, 30, 0),
  ( 38, 19, 2026, 30, 4),
  ( 39, 20, 2025, 30, 0),
  ( 40, 20, 2026, 30, 0),
  ( 41, 21, 2025, 28, 0),
  ( 42, 21, 2026, 28, 0),
  ( 43, 22, 2025, 30, 0),
  ( 44, 22, 2026, 30, 0),
  ( 45, 23, 2025, 30, 0),
  ( 46, 23, 2026, 30, 0),
  ( 47, 24, 2025, 28, 0),
  ( 48, 24, 2026, 28, 0),
  ( 49, 25, 2025, 30, 0),
  ( 50, 25, 2026, 30, 0),
  ( 51, 26, 2025, 30, 0),
  ( 52, 26, 2026, 30, 3),
  ( 53, 27, 2025, 28, 0),
  ( 54, 27, 2026, 28, 0),
  ( 55, 28, 2025, 30, 0),
  ( 56, 28, 2026, 30, 0),
  ( 57, 29, 2025, 30, 0),
  ( 58, 29, 2026, 30, 0),
  ( 59, 30, 2025, 28, 0),
  ( 60, 30, 2026, 28, 0)
) AS v (anspruch_id, pers_id, jahr, tage_anspruch, tage_uebertrag)
-- These are the first seed rows that reference a table users can delete
-- from by hand. Without the second condition, one person deleted since the
-- last sync would raise a foreign key violation and roll back the whole
-- transaction, taking the CREATE TABLE statements down with it.
WHERE NOT EXISTS (SELECT 1 FROM urlaubsanspruch)
  AND EXISTS (SELECT 1 FROM personal p WHERE p.pers_id = v.pers_id);

-- Periods. Two per person in 2025, four in 2026. Today is 15 August 2026,
-- so 2026 periods that have ended are genommen, the nearer future is
-- genehmigt and the rest is geplant. Wagner (6) and Köhler (23) are booked
-- past their allowance on purpose, so the warning has something to show.
INSERT INTO urlaub (urlaub_id, pers_id, von, bis, status)
SELECT v.urlaub_id, v.pers_id, v.von::date, v.bis::date, v.status FROM (VALUES
  (  1,  1, '2025-03-10', '2025-04-01', 'genommen'),
  (  2,  1, '2025-08-25', '2025-09-10', 'genommen'),
  (  3,  1, '2026-02-09', '2026-02-18', 'genommen'),
  (  4,  1, '2026-05-25', '2026-06-01', 'genommen'),
  (  5,  1, '2026-07-20', '2026-07-27', 'genommen'),
  (  6,  1, '2026-10-26', '2026-10-28', 'genehmigt'),
  (  7,  2, '2025-03-17', '2025-04-09', 'genommen'),
  (  8,  2, '2025-09-15', '2025-09-30', 'genommen'),
  (  9,  2, '2026-02-16', '2026-02-20', 'genommen'),
  ( 10,  2, '2026-05-11', '2026-05-15', 'genommen'),
  ( 11,  2, '2026-07-06', '2026-07-09', 'genommen'),
  ( 12,  2, '2026-11-30', '2026-12-03', 'geplant'),
  ( 13,  3, '2025-03-24', '2025-04-10', 'genommen'),
  ( 14,  3, '2025-08-11', '2025-08-25', 'genommen'),
  ( 15,  3, '2026-02-23', '2026-03-05', 'genommen'),
  ( 16,  3, '2026-06-01', '2026-06-10', 'genommen'),
  ( 17,  3, '2026-07-20', '2026-07-29', 'genommen'),
  ( 18,  3, '2026-10-19', '2026-10-26', 'genehmigt'),
  ( 19,  4, '2025-03-31', '2025-04-22', 'genommen'),
  ( 20,  4, '2025-09-01', '2025-09-17', 'genommen'),
  ( 21,  4, '2026-02-02', '2026-02-11', 'genommen'),
  ( 22,  4, '2026-05-18', '2026-05-22', 'genommen'),
  ( 23,  4, '2026-07-06', '2026-07-10', 'genommen'),
  ( 24,  4, '2026-11-23', '2026-11-25', 'geplant'),
  ( 25,  5, '2025-04-07', '2025-04-30', 'genommen'),
  ( 26,  5, '2025-09-22', '2025-10-07', 'genommen'),
  ( 27,  5, '2026-02-09', '2026-02-12', 'genommen'),
  ( 28,  5, '2026-05-04', '2026-05-07', 'genommen'),
  ( 29,  5, '2026-07-20', '2026-07-23', 'genommen'),
  ( 30,  5, '2026-10-12', '2026-10-15', 'genehmigt'),
  ( 31,  6, '2025-03-03', '2025-03-24', 'genommen'),
  ( 32,  6, '2025-08-18', '2025-09-04', 'genommen'),
  ( 33,  6, '2026-02-16', '2026-02-27', 'genommen'),
  ( 34,  6, '2026-05-25', '2026-06-04', 'genommen'),
  ( 35,  6, '2026-07-06', '2026-07-15', 'genommen'),
  ( 36,  6, '2026-11-16', '2026-11-24', 'geplant'),
  ( 37,  7, '2025-03-10', '2025-03-31', 'genommen'),
  ( 38,  7, '2025-09-08', '2025-09-22', 'genommen'),
  ( 39,  7, '2026-02-23', '2026-03-04', 'genommen'),
  ( 40,  7, '2026-05-11', '2026-05-18', 'genommen'),
  ( 41,  7, '2026-07-20', '2026-07-24', 'genommen'),
  ( 42,  7, '2026-10-05', '2026-10-07', 'genehmigt'),
  ( 43,  8, '2025-03-17', '2025-04-09', 'genommen'),
  ( 44,  8, '2025-08-04', '2025-08-19', 'genommen'),
  ( 45,  8, '2026-02-02', '2026-02-13', 'genommen'),
  ( 46,  8, '2026-06-01', '2026-06-09', 'genommen'),
  ( 47,  8, '2026-07-06', '2026-07-14', 'genommen'),
  ( 48,  8, '2026-11-09', '2026-11-11', 'geplant'),
  ( 49,  9, '2025-03-24', '2025-04-14', 'genommen'),
  ( 50,  9, '2025-08-25', '2025-09-11', 'genommen'),
  ( 51,  9, '2026-02-09', '2026-02-17', 'genommen'),
  ( 52,  9, '2026-05-18', '2026-05-25', 'genommen'),
  ( 53,  9, '2026-07-20', '2026-07-24', 'genommen'),
  ( 54,  9, '2026-09-28', '2026-10-01', 'genehmigt'),
  ( 55, 10, '2025-03-31', '2025-04-22', 'genommen'),
  ( 56, 10, '2025-09-15', '2025-10-01', 'genommen'),
  ( 57, 10, '2026-02-16', '2026-02-24', 'genommen'),
  ( 58, 10, '2026-05-04', '2026-05-07', 'genommen'),
  ( 59, 10, '2026-07-06', '2026-07-09', 'genommen'),
  ( 60, 10, '2026-11-02', '2026-11-03', 'geplant'),
  ( 61, 11, '2025-04-07', '2025-04-30', 'genommen'),
  ( 62, 11, '2025-08-11', '2025-08-26', 'genommen'),
  ( 63, 11, '2026-02-23', '2026-03-06', 'genommen'),
  ( 64, 11, '2026-05-25', '2026-06-01', 'genommen'),
  ( 65, 11, '2026-07-20', '2026-07-27', 'genommen'),
  ( 66, 11, '2026-09-21', '2026-09-23', 'genehmigt'),
  ( 67, 12, '2025-03-03', '2025-03-21', 'genommen'),
  ( 68, 12, '2025-09-01', '2025-09-17', 'genommen'),
  ( 69, 12, '2026-02-02', '2026-02-09', 'genommen'),
  ( 70, 12, '2026-05-11', '2026-05-15', 'genommen'),
  ( 71, 12, '2026-07-06', '2026-07-09', 'genommen'),
  ( 72, 12, '2026-10-26', '2026-10-28', 'genehmigt'),
  ( 73, 13, '2025-03-10', '2025-04-01', 'genommen'),
  ( 74, 13, '2025-09-22', '2025-10-08', 'genommen'),
  ( 75, 13, '2026-02-09', '2026-02-19', 'genommen'),
  ( 76, 13, '2026-06-01', '2026-06-09', 'genommen'),
  ( 77, 13, '2026-07-20', '2026-07-28', 'genommen'),
  ( 78, 13, '2026-11-30', '2026-12-04', 'geplant'),
  ( 79, 14, '2025-03-17', '2025-04-08', 'genommen'),
  ( 80, 14, '2025-08-18', '2025-09-01', 'genommen'),
  ( 81, 14, '2026-02-16', '2026-02-27', 'genommen'),
  ( 82, 14, '2026-05-18', '2026-05-25', 'genommen'),
  ( 83, 14, '2026-07-06', '2026-07-13', 'genommen'),
  ( 84, 14, '2026-10-19', '2026-10-21', 'genehmigt'),
  ( 85, 15, '2025-03-24', '2025-04-11', 'genommen'),
  ( 86, 15, '2025-09-08', '2025-09-24', 'genommen'),
  ( 87, 15, '2026-02-23', '2026-02-27', 'genommen'),
  ( 88, 15, '2026-05-04', '2026-05-07', 'genommen'),
  ( 89, 15, '2026-07-20', '2026-07-23', 'genommen'),
  ( 90, 15, '2026-11-23', '2026-11-25', 'geplant'),
  ( 91, 16, '2025-03-31', '2025-04-22', 'genommen'),
  ( 92, 16, '2025-08-04', '2025-08-20', 'genommen'),
  ( 93, 16, '2026-02-02', '2026-02-12', 'genommen'),
  ( 94, 16, '2026-05-25', '2026-06-02', 'genommen'),
  ( 95, 16, '2026-07-06', '2026-07-13', 'genommen'),
  ( 96, 16, '2026-10-12', '2026-10-15', 'genehmigt'),
  ( 97, 17, '2025-04-07', '2025-04-30', 'genommen'),
  ( 98, 17, '2025-08-25', '2025-09-09', 'genommen'),
  ( 99, 17, '2026-02-09', '2026-02-19', 'genommen'),
  (100, 17, '2026-05-11', '2026-05-15', 'genommen'),
  (101, 17, '2026-07-20', '2026-07-24', 'genommen'),
  (102, 17, '2026-11-16', '2026-11-17', 'geplant'),
  (103, 18, '2025-03-03', '2025-03-21', 'genommen'),
  (104, 18, '2025-09-15', '2025-10-01', 'genommen'),
  (105, 18, '2026-02-16', '2026-02-20', 'genommen'),
  (106, 18, '2026-06-01', '2026-06-04', 'genommen'),
  (107, 18, '2026-07-06', '2026-07-08', 'genommen'),
  (108, 18, '2026-10-05', '2026-10-06', 'genehmigt'),
  (109, 19, '2025-03-10', '2025-03-28', 'genommen'),
  (110, 19, '2025-08-11', '2025-08-25', 'genommen'),
  (111, 19, '2026-02-23', '2026-03-05', 'genommen'),
  (112, 19, '2026-05-18', '2026-05-26', 'genommen'),
  (113, 19, '2026-07-20', '2026-07-28', 'genommen'),
  (114, 19, '2026-11-09', '2026-11-13', 'geplant'),
  (115, 20, '2025-03-17', '2025-04-09', 'genommen'),
  (116, 20, '2025-09-01', '2025-09-16', 'genommen'),
  (117, 20, '2026-02-02', '2026-02-06', 'genommen'),
  (118, 20, '2026-05-04', '2026-05-08', 'genommen'),
  (119, 20, '2026-07-06', '2026-07-10', 'genommen'),
  (120, 20, '2026-09-28', '2026-10-01', 'genehmigt'),
  (121, 21, '2025-03-24', '2025-04-11', 'genommen'),
  (122, 21, '2025-09-22', '2025-10-08', 'genommen'),
  (123, 21, '2026-02-09', '2026-02-18', 'genommen'),
  (124, 21, '2026-05-25', '2026-06-01', 'genommen'),
  (125, 21, '2026-07-20', '2026-07-27', 'genommen'),
  (126, 21, '2026-11-02', '2026-11-06', 'geplant'),
  (127, 22, '2025-03-31', '2025-04-22', 'genommen'),
  (128, 22, '2025-08-18', '2025-09-03', 'genommen'),
  (129, 22, '2026-02-16', '2026-02-25', 'genommen'),
  (130, 22, '2026-05-11', '2026-05-18', 'genommen'),
  (131, 22, '2026-07-06', '2026-07-10', 'genommen'),
  (132, 22, '2026-09-21', '2026-09-23', 'genehmigt'),
  (133, 23, '2025-04-07', '2025-04-30', 'genommen'),
  (134, 23, '2025-09-08', '2025-09-23', 'genommen'),
  (135, 23, '2026-02-23', '2026-03-10', 'genommen'),
  (136, 23, '2026-06-01', '2026-06-10', 'genommen'),
  (137, 23, '2026-07-20', '2026-07-29', 'genommen'),
  (138, 23, '2026-10-26', '2026-10-30', 'genehmigt'),
  (139, 24, '2025-03-03', '2025-03-21', 'genommen'),
  (140, 24, '2025-08-04', '2025-08-20', 'genommen'),
  (141, 24, '2026-02-02', '2026-02-10', 'genommen'),
  (142, 24, '2026-05-18', '2026-05-25', 'genommen'),
  (143, 24, '2026-07-06', '2026-07-13', 'genommen'),
  (144, 24, '2026-11-30', '2026-12-03', 'geplant'),
  (145, 25, '2025-03-10', '2025-04-01', 'genommen'),
  (146, 25, '2025-08-25', '2025-09-10', 'genommen'),
  (147, 25, '2026-02-09', '2026-02-17', 'genommen'),
  (148, 25, '2026-05-04', '2026-05-08', 'genommen'),
  (149, 25, '2026-07-20', '2026-07-24', 'genommen'),
  (150, 25, '2026-10-19', '2026-10-21', 'genehmigt'),
  (151, 26, '2025-03-17', '2025-04-08', 'genommen'),
  (152, 26, '2025-09-15', '2025-09-26', 'genommen'),
  (153, 26, '2026-02-16', '2026-03-02', 'genommen'),
  (154, 26, '2026-05-25', '2026-06-03', 'genommen'),
  (155, 26, '2026-07-06', '2026-07-15', 'genommen'),
  (156, 26, '2026-11-23', '2026-11-26', 'geplant'),
  (157, 27, '2025-03-24', '2025-04-11', 'genommen'),
  (158, 27, '2025-08-11', '2025-08-27', 'genommen'),
  (159, 27, '2026-02-23', '2026-03-03', 'genommen'),
  (160, 27, '2026-05-11', '2026-05-15', 'genommen'),
  (161, 27, '2026-07-20', '2026-07-24', 'genommen'),
  (162, 27, '2026-10-12', '2026-10-15', 'genehmigt'),
  (163, 28, '2025-03-31', '2025-04-22', 'genommen'),
  (164, 28, '2025-09-01', '2025-09-17', 'genommen'),
  (165, 28, '2026-02-02', '2026-02-10', 'genommen'),
  (166, 28, '2026-06-01', '2026-06-05', 'genommen'),
  (167, 28, '2026-07-06', '2026-07-09', 'genommen'),
  (168, 28, '2026-11-16', '2026-11-17', 'geplant'),
  (169, 29, '2025-04-07', '2025-04-30', 'genommen'),
  (170, 29, '2025-09-22', '2025-10-07', 'genommen'),
  (171, 29, '2026-02-09', '2026-02-20', 'genommen'),
  (172, 29, '2026-05-18', '2026-05-26', 'genommen'),
  (173, 29, '2026-07-20', '2026-07-27', 'genommen'),
  (174, 29, '2026-10-05', '2026-10-07', 'genehmigt'),
  (175, 30, '2025-03-03', '2025-03-21', 'genommen'),
  (176, 30, '2025-08-18', '2025-09-03', 'genommen'),
  (177, 30, '2026-02-16', '2026-02-23', 'genommen'),
  (178, 30, '2026-05-04', '2026-05-08', 'genommen'),
  (179, 30, '2026-07-06', '2026-07-10', 'genommen'),
  (180, 30, '2026-11-09', '2026-11-11', 'geplant')
) AS v (urlaub_id, pers_id, von, bis, status)
-- Same reasoning as the guard above: personal has a working delete
-- endpoint, so a row here can outlive the person it points to. Skip that
-- row instead of letting its foreign key violation abort the transaction
-- and roll back the CREATE TABLE statements too.
WHERE NOT EXISTS (SELECT 1 FROM urlaub)
  AND EXISTS (SELECT 1 FROM personal p WHERE p.pers_id = v.pers_id);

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
  ( 1, 'mkoellges', 'mkoellges$a448254ace313c943aa6778e238269e847dcf95a1afb19b443810b964399d660', 'admin', NULL),
  ( 2, 'abecker', 'abecker$9abac49597c774c7cfab64e95986455e3a1802069e66de5c24c26b7bc3543c69', 'benutzer',  1),
  ( 3, 'lschneider', 'lschneider$cd92218b70232491b42fe2bf8f20d881d8be8b2e9ac4eaa1849f2b551c24b040', 'benutzer',  2),
  ( 4, 'mfischer', 'mfischer$9fe8445abc1c94d6fc2f3c164aa1195c9cf3a4b65ec2c991acd84f599d8eae1e', 'benutzer',  3),
  ( 5, 'jweber', 'jweber$ba1b20fc0743cb8fff56ad4682a71505f95ca1a69b4b18064a28026524964f29', 'benutzer',  4),
  ( 6, 'smeyer', 'smeyer$33d841e7ac0bdc8fff4225c776d57021875f8f9862355b22e21f4a27aa47d579', 'benutzer',  5),
  ( 7, 'fwagner', 'fwagner$818bad37b4563623bd8b7cef2753a4d01589e70b60a432c228554a6eea59b426', 'benutzer',  6),
  ( 8, 'lschulz', 'lschulz$43b12d6bf1527c801e3dd39fb4451fd8428a75e119dc1d9282643f4ad74c0f8e', 'benutzer',  7),
  ( 9, 'thoffmann', 'thoffmann$d8fd16b40480dd604f5439344ceb5a1dbe7057b42dab28051cb343974604a4dc', 'benutzer',  8),
  (10, 'jkoch', 'jkoch$4abdcd245c15f6f30624019fc09aa4f361dfbcd3dd6cd801e02369965c03bdf6', 'benutzer',  9),
  (11, 'drichter', 'drichter$68566201f4426e98cd1de52bb5ab5d94897c7898f4d6eaf136677e906a158576', 'benutzer', 10),
  (12, 'nklein', 'nklein$5deb172b3d7cb4ae8ac2455ee48a072fee443f62a4b39b926d203701a78f0aad', 'benutzer', 11),
  (13, 'swolf', 'swolf$2eea5cb5bc70a0189a5b01d7018abe8dbc2f8d6be519d13228d13984eb55e947', 'benutzer', 12),
  (14, 'kneumann', 'kneumann$14bc49165c984d066afa49b635178f3d164a38a222046bef5500ac45629a6d71', 'benutzer', 13),
  (15, 'pschwarz', 'pschwarz$9fe7139706e0c735ad42f8f4a1e74028ca1affa4830a692cb1d445b8187aa7c1', 'benutzer', 14),
  (16, 'lzimmermann', 'lzimmermann$72a8e04d3a83395b7a7010aa8a4be5a5c13b6f76f2896cdea1330de91d999c55', 'benutzer', 15),
  (17, 'tbraun', 'tbraun$c5ae7a36c16d011aba8a38b048366e6450a8b28a4ae95f09b946503c75853986', 'benutzer', 16),
  (18, 'skrueger', 'skrueger$13e7bada40459bcc77c3438bacd1df319088d41dabecc229f9a32b2159f57052', 'benutzer', 17),
  (19, 'dhartmann', 'dhartmann$77137b1415be8a1e69878cc69c6a87a60b46bfa3d344f62e5eef295495c0ba18', 'benutzer', 18),
  (20, 'clange', 'clange$755d5666e67ea41c1d91ebc5e0ba1bebd28e670b58246e48528beb4642bd68ce', 'benutzer', 19),
  (21, 'mwerner', 'mwerner$db370263d188bb8b28ad33519c03ebd05e4ec4b8f6bf6ea23d638b6e095b4498', 'benutzer', 20),
  (22, 'mkrause', 'mkrause$1b9de932a3a560bb36a38f91b21c063150dd17e54f86775487e9d66f9c1138bb', 'benutzer', 21),
  (23, 'alehmann', 'alehmann$ebc8d8d077009e54f69172cbe66082409b0beaca93318efc5a6c36eb5e49b83c', 'benutzer', 22),
  (24, 'skoehler', 'skoehler$54f39f6577f5ed13ab45835697876df3ec9e2c94464455427505e61788107b32', 'benutzer', 23),
  (25, 'cherrmann', 'cherrmann$ad4c1a20079ab16c08434a22abb48fc7edd4d42fcf751d8bad7de19e94151170', 'benutzer', 24),
  (26, 'bwalter', 'bwalter$09efa99bf281d29eb8b81f3310f435f530f0de4dd8d8aedbad79b10f375a0ebb', 'benutzer', 25),
  (27, 'okoenig', 'okoenig$8324e5c1988cfd9ec9dfae4e8d02936760bd2714cf2e13cd275b7a3567449a7f', 'benutzer', 26),
  (28, 'vmayer', 'vmayer$6f592bd73fc4789354e70d79312d63fedff763cdab25562f233a2c894e96adee', 'benutzer', 27),
  (29, 'shuber', 'shuber$20eacca1413870210f1d6058fa55594ce1c7a055b9f2387037108f6ae7ffd6df', 'benutzer', 28),
  (30, 'dkaiser', 'dkaiser$ad24b0774777b87e704067fc43a68c03ead4bb24ed4dd633b56c9b598e48f68b', 'benutzer', 29),
  (31, 'mfuchs', 'mfuchs$6bc61b9851efdcaa1b68effb8d6772cd227bcbe164320027333dcd594a3c8cca', 'benutzer', 30)
) AS v (benutzer_id, login, passwort, rolle, pers_id)
WHERE NOT EXISTS (SELECT 1 FROM benutzer)
  AND (v.pers_id IS NULL OR EXISTS (SELECT 1 FROM personal p WHERE p.pers_id = v.pers_id));

