import { Router } from 'express';
import { q } from '../db.js';
import { sendError } from '../errors.js';
import { nurEigene, KEINE_RECHTE } from '../middleware.js';

const router = Router();

// float8 everywhere, because pg returns numeric as a string and both the charts
// and the tests want numbers. Yearly pay is always computed, never stored.
//
// mittel_monat is its own average, not mittel_jahr / 12. Those differ as soon as
// people are paid over 13 or 14 months, and dividing the yearly mean by 12 puts
// the figure outside the range of the salaries it summarises.
const BY_ABTEILUNG = `
  select a.bezeichnung as label,
         count(*)::int as anzahl,
         sum(g.gehalt_eur_monat * g.monate)::float8 as summe_jahr,
         round(avg(g.gehalt_eur_monat * g.monate), 2)::float8 as mittel_jahr,
         round(avg(g.gehalt_eur_monat), 2)::float8 as mittel_monat,
         min(g.gehalt_eur_monat)::float8 as min_monat,
         max(g.gehalt_eur_monat)::float8 as max_monat
    from personal p
    join abteilung a on a.abt_id = p.abteilung_id
    join gehalt g on g.pers_id = p.pers_id
   group by a.abt_id, a.bezeichnung
   order by a.abt_id`;

const BY_POSITION = `
  select j.bezeichnung as label,
         count(*)::int as anzahl,
         sum(g.gehalt_eur_monat * g.monate)::float8 as summe_jahr,
         round(avg(g.gehalt_eur_monat * g.monate), 2)::float8 as mittel_jahr,
         round(avg(g.gehalt_eur_monat), 2)::float8 as mittel_monat,
         min(g.gehalt_eur_monat)::float8 as min_monat,
         max(g.gehalt_eur_monat)::float8 as max_monat,
         j.min_eur_monat::float8 as min_band,
         j.max_eur_monat::float8 as max_band,
         count(*) filter (
           where g.gehalt_eur_monat not between j.min_eur_monat and j.max_eur_monat
         )::int as ausserhalb_band
    from personal p
    join job j on j.job_id = p.job_id
    join gehalt g on g.pers_id = p.pers_id
   group by j.job_id, j.bezeichnung, j.ebene, j.min_eur_monat, j.max_eur_monat
   order by j.ebene, j.job_id`;

const GESAMT = `
  select count(*)::int as anzahl,
         sum(g.gehalt_eur_monat * g.monate)::float8 as summe_jahr,
         round(avg(g.gehalt_eur_monat * g.monate), 2)::float8 as mittel_jahr,
         count(*) filter (
           where g.gehalt_eur_monat not between j.min_eur_monat and j.max_eur_monat
         )::int as ausserhalb_band
    from personal p
    join job j on j.job_id = p.job_id
    join gehalt g on g.pers_id = p.pers_id`;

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
       and u.status <> 'abgelehnt'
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
   where $2::int is null or p.pers_id = $2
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

router.get('/', async (req, res) => {
  const by = req.query.by;
  // The vacation views are year based. Defaulting here rather than in SQL keeps
  // the two queries taking the same single parameter.
  const jahr = Number(req.query.jahr) || new Date().getFullYear();
  // A normal account sees its own row and nothing else. Passing the pers_id into
  // the query rather than filtering the result keeps the totals honest: they are
  // summed from exactly the rows that come back.
  const eigene = nurEigene(req);
  try {
    if (by === 'abteilung' || by === 'position' || by === 'gesamt') {
      if (req.benutzer.rolle !== 'admin') {
        return res.status(403).json({ error: KEINE_RECHTE });
      }
      if (by === 'abteilung') return res.json(await q(BY_ABTEILUNG));
      if (by === 'position') return res.json(await q(BY_POSITION));
      const [row] = await q(GESAMT);
      return res.json(row);
    }
    if (by === 'urlaub') return res.json(await q(URLAUB_BY_PERSON, [jahr, eigene]));
    if (by === 'urlaub-gesamt') {
      const [row] = await q(URLAUB_GESAMT, [jahr, eigene]);
      return res.json(row);
    }
    res.status(400).json({
      error: 'by muss abteilung, position, gesamt, urlaub oder urlaub-gesamt sein.',
    });
  } catch (err) {
    sendError(res, err);
  }
});

export default router;
