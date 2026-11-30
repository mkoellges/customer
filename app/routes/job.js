import { Router } from 'express';
import { q, tx } from '../db.js';
import { sendError } from '../errors.js';

const router = Router();

// float8 casts on purpose: pg hands numeric back as a string, and the frontend
// and the tests both want numbers.
const LIST = `
  select j.job_id, j.bezeichnung, j.ebene,
         j.min_eur_monat::float8 as min_eur_monat,
         j.max_eur_monat::float8 as max_eur_monat,
         count(p.pers_id)::int as mitarbeiter
    from job j
    left join personal p on p.job_id = j.job_id
   group by j.job_id, j.bezeichnung, j.ebene, j.min_eur_monat, j.max_eur_monat
   order by j.ebene, j.job_id`;

const RETURNING = `returning job_id, bezeichnung, ebene,
  min_eur_monat::float8 as min_eur_monat, max_eur_monat::float8 as max_eur_monat`;

router.get('/', async (_req, res) => {
  try {
    res.json(await q(LIST));
  } catch (err) {
    sendError(res, err);
  }
});

router.post('/', async (req, res) => {
  const { bezeichnung, ebene, min_eur_monat, max_eur_monat } = req.body ?? {};
  try {
    const row = await tx(async (c) => {
      const { rows: [next] } = await c.query(
        'select coalesce(max(job_id), 0) + 1 as id from job');
      const { rows: [created] } = await c.query(
        `insert into job (job_id, bezeichnung, ebene, min_eur_monat, max_eur_monat)
         values ($1, $2, $3, $4, $5) ${RETURNING}`,
        [next.id, bezeichnung, ebene, min_eur_monat, max_eur_monat]);
      return created;
    });
    res.status(201).json({ ...row, mitarbeiter: 0 });
  } catch (err) {
    sendError(res, err);
  }
});

// Narrowing a band is allowed even when it leaves people outside it. The report
// shows that as "ausserhalb Band" instead of the API refusing the edit.
router.put('/:id', async (req, res) => {
  const { bezeichnung, ebene, min_eur_monat, max_eur_monat } = req.body ?? {};
  try {
    const rows = await q(
      `update job set bezeichnung = $2, ebene = $3,
                      min_eur_monat = $4, max_eur_monat = $5
        where job_id = $1 ${RETURNING}`,
      [req.params.id, bezeichnung, ebene, min_eur_monat, max_eur_monat]);
    if (rows.length === 0) return res.status(404).json({ error: 'Nicht gefunden.' });
    res.json(rows[0]);
  } catch (err) {
    sendError(res, err);
  }
});

router.delete('/:id', async (req, res) => {
  try {
    const rows = await q('delete from job where job_id = $1 returning job_id',
      [req.params.id]);
    if (rows.length === 0) return res.status(404).json({ error: 'Nicht gefunden.' });
    res.status(204).end();
  } catch (err) {
    if (err.code === '23503') {
      const [info] = await q(
        `select j.bezeichnung, count(p.pers_id)::int as mitarbeiter
           from job j join personal p on p.job_id = j.job_id
          where j.job_id = $1 group by j.bezeichnung`,
        [req.params.id]).catch(() => [null]);
      const detail = info
        ? `Position ${info.bezeichnung} hat noch ${info.mitarbeiter} Mitarbeiter.`
        : undefined;
      return sendError(res, err, detail);
    }
    sendError(res, err);
  }
});

export default router;
