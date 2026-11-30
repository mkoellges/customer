import { Router } from 'express';
import { q, tx } from '../db.js';
import { sendError } from '../errors.js';

const router = Router();

const LIST = `
  select a.abt_id, a.bezeichnung, a.standort,
         count(p.pers_id)::int as mitarbeiter
    from abteilung a
    left join personal p on p.abteilung_id = a.abt_id
   group by a.abt_id, a.bezeichnung, a.standort
   order by a.abt_id`;

router.get('/', async (_req, res) => {
  try {
    res.json(await q(LIST));
  } catch (err) {
    sendError(res, err);
  }
});

router.post('/', async (req, res) => {
  const { bezeichnung, standort } = req.body ?? {};
  try {
    const row = await tx(async (c) => {
      // No sequence behind abt_id, the seed writes fixed values. Reading the
      // maximum inside the transaction keeps two inserts off the same number.
      const { rows: [next] } = await c.query(
        'select coalesce(max(abt_id), 0) + 1 as id from abteilung');
      const { rows: [created] } = await c.query(
        `insert into abteilung (abt_id, bezeichnung, standort)
         values ($1, $2, $3) returning abt_id, bezeichnung, standort`,
        [next.id, bezeichnung, standort]);
      return created;
    });
    res.status(201).json({ ...row, mitarbeiter: 0 });
  } catch (err) {
    sendError(res, err);
  }
});

router.put('/:id', async (req, res) => {
  const { bezeichnung, standort } = req.body ?? {};
  try {
    const rows = await q(
      `update abteilung set bezeichnung = $2, standort = $3
        where abt_id = $1
       returning abt_id, bezeichnung, standort`,
      [req.params.id, bezeichnung, standort]);
    if (rows.length === 0) return res.status(404).json({ error: 'Nicht gefunden.' });
    res.json(rows[0]);
  } catch (err) {
    sendError(res, err);
  }
});

router.delete('/:id', async (req, res) => {
  try {
    const rows = await q('delete from abteilung where abt_id = $1 returning abt_id',
      [req.params.id]);
    if (rows.length === 0) return res.status(404).json({ error: 'Nicht gefunden.' });
    res.status(204).end();
  } catch (err) {
    // The foreign key is the real gate. The count is only for the message, so
    // it is fetched after the fact rather than checked up front, which would
    // race and still not be authoritative.
    if (err.code === '23503') {
      const [info] = await q(
        `select a.bezeichnung, count(p.pers_id)::int as mitarbeiter
           from abteilung a join personal p on p.abteilung_id = a.abt_id
          where a.abt_id = $1 group by a.bezeichnung`,
        [req.params.id]).catch(() => [null]);
      const detail = info
        ? `Abteilung ${info.bezeichnung} hat noch ${info.mitarbeiter} Mitarbeiter.`
        : undefined;
      return sendError(res, err, detail);
    }
    sendError(res, err);
  }
});

export default router;
