import { Router } from 'express';
import { q, tx } from '../db.js';
import { sendError } from '../errors.js';

const router = Router();

// left join on gehalt: a person whose pay row was deleted by hand should still
// be visible and fixable, not silently disappear from the list.
const SELECT_ONE = `
  select p.pers_id, p.name, p.vorname, p.strasse, p.plz, p.ort,
         p.job_id, j.bezeichnung as job, j.ebene,
         p.abteilung_id, a.bezeichnung as abteilung,
         g.gehalt_eur_monat::float8 as gehalt_eur_monat,
         g.monate,
         (g.gehalt_eur_monat * g.monate)::float8 as gehalt_eur_jahr
    from personal p
    join job j on j.job_id = p.job_id
    join abteilung a on a.abt_id = p.abteilung_id
    left join gehalt g on g.pers_id = p.pers_id`;

const FIELDS = ['name', 'vorname', 'strasse', 'plz', 'ort', 'job_id', 'abteilung_id'];

router.get('/', async (_req, res) => {
  try {
    res.json(await q(`${SELECT_ONE} order by p.pers_id`));
  } catch (err) {
    sendError(res, err);
  }
});

router.post('/', async (req, res) => {
  const b = req.body ?? {};
  try {
    const id = await tx(async (c) => {
      const { rows: [next] } = await c.query(
        'select coalesce(max(pers_id), 0) + 1 as id from personal');
      await c.query(
        `insert into personal (pers_id, ${FIELDS.join(', ')})
         values ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [next.id, ...FIELDS.map((f) => b[f])]);
      await c.query(
        'insert into gehalt (pers_id, gehalt_eur_monat, monate) values ($1, $2, $3)',
        [next.id, b.gehalt_eur_monat, b.monate]);
      return next.id;
    });
    const [row] = await q(`${SELECT_ONE} where p.pers_id = $1`, [id]);
    res.status(201).json(row);
  } catch (err) {
    sendError(res, err);
  }
});

// Both tables in one transaction, master data first. A check violation on the
// pay row must not leave the person updated with their old salary.
router.put('/:id', async (req, res) => {
  const b = req.body ?? {};
  const id = req.params.id;
  try {
    const found = await tx(async (c) => {
      const { rowCount } = await c.query(
        `update personal set name = $2, vorname = $3, strasse = $4, plz = $5,
                             ort = $6, job_id = $7, abteilung_id = $8
          where pers_id = $1`,
        [id, ...FIELDS.map((f) => b[f])]);
      if (rowCount === 0) return false;
      // Upsert, so a person whose pay row went missing is repaired by the same
      // request instead of failing.
      await c.query(
        `insert into gehalt (pers_id, gehalt_eur_monat, monate)
         values ($1, $2, $3)
         on conflict (pers_id) do update
            set gehalt_eur_monat = excluded.gehalt_eur_monat,
                monate = excluded.monate`,
        [id, b.gehalt_eur_monat, b.monate]);
      return true;
    });
    if (!found) return res.status(404).json({ error: 'Nicht gefunden.' });
    const [row] = await q(`${SELECT_ONE} where p.pers_id = $1`, [id]);
    res.json(row);
  } catch (err) {
    sendError(res, err);
  }
});

router.delete('/:id', async (req, res) => {
  try {
    // gehalt follows through ON DELETE CASCADE.
    const rows = await q('delete from personal where pers_id = $1 returning pers_id',
      [req.params.id]);
    if (rows.length === 0) return res.status(404).json({ error: 'Nicht gefunden.' });
    res.status(204).end();
  } catch (err) {
    sendError(res, err);
  }
});

export default router;
