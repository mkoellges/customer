import { Router } from 'express';
import { q, tx } from '../db.js';
import { sendError } from '../errors.js';
import { requireAdmin, nurEigene } from '../middleware.js';

const router = Router();

// verbraucht is summed from the periods rather than stored, the same way the
// yearly salary is multiplied out rather than kept in a column. The inner
// lateral counts weekdays; the outer one adds them up for the year.
//
// coalesce around the sum, because a person with an entitlement and no periods
// has consumed nothing, and sum() over no rows is null, not zero.
const SELECT_ONE = `
  select ua.anspruch_id, ua.pers_id, p.name, p.vorname,
         a.bezeichnung as abteilung,
         ua.jahr, ua.tage_anspruch, ua.tage_uebertrag,
         coalesce(v.verbraucht, 0) as verbraucht,
         ua.tage_anspruch + ua.tage_uebertrag - coalesce(v.verbraucht, 0) as rest
    from urlaubsanspruch ua
    join personal p on p.pers_id = ua.pers_id
    join abteilung a on a.abt_id = p.abteilung_id
    left join lateral (
      select sum(w.werktage)::int as verbraucht
        from urlaub u
        cross join lateral (
          select count(*)::int as werktage
            from generate_series(u.von, u.bis, interval '1 day') g
           where extract(isodow from g) < 6
        ) w
       where u.pers_id = ua.pers_id
         and extract(year from u.von) = ua.jahr
         and u.status <> 'abgelehnt'
    ) v on true`;

const FIELDS = ['pers_id', 'jahr', 'tage_anspruch', 'tage_uebertrag'];

router.get('/', async (req, res) => {
  const jahr = req.query.jahr;
  const eigene = nurEigene(req);
  try {
    const params = [];
    const wo = [];
    if (jahr) { params.push(jahr); wo.push(`ua.jahr = $${params.length}`); }
    if (eigene !== null) { params.push(eigene); wo.push(`ua.pers_id = $${params.length}`); }
    const where = wo.length ? ` where ${wo.join(' and ')}` : '';
    res.json(await q(`${SELECT_ONE}${where} order by ua.jahr desc, p.name, p.vorname`, params));
  } catch (err) {
    sendError(res, err);
  }
});

router.post('/', requireAdmin, async (req, res) => {
  const b = req.body ?? {};
  try {
    const id = await tx(async (c) => {
      // No sequence behind anspruch_id, the seed writes fixed values. Reading
      // the maximum inside the transaction keeps two inserts off one number.
      const { rows: [next] } = await c.query(
        'select coalesce(max(anspruch_id), 0) + 1 as id from urlaubsanspruch');
      await c.query(
        `insert into urlaubsanspruch (anspruch_id, ${FIELDS.join(', ')})
         values ($1, $2, $3, $4, $5)`,
        [next.id, ...FIELDS.map((f) => b[f])]);
      return next.id;
    });
    const [row] = await q(`${SELECT_ONE} where ua.anspruch_id = $1`, [id]);
    res.status(201).json(row);
  } catch (err) {
    // The UNIQUE on (pers_id, jahr) is the real gate. The generic message for
    // 23505 says nothing about which pair collided, so name it here.
    if (err.code === '23505') {
      return sendError(res, err,
        `Für diesen Mitarbeiter gibt es bereits einen Anspruch für ${b.jahr}.`);
    }
    sendError(res, err);
  }
});

router.put('/:id', requireAdmin, async (req, res) => {
  const b = req.body ?? {};
  try {
    const rows = await q(
      `update urlaubsanspruch
          set pers_id = $2, jahr = $3, tage_anspruch = $4, tage_uebertrag = $5
        where anspruch_id = $1
       returning anspruch_id`,
      [req.params.id, ...FIELDS.map((f) => b[f])]);
    if (rows.length === 0) return res.status(404).json({ error: 'Nicht gefunden.' });
    const [row] = await q(`${SELECT_ONE} where ua.anspruch_id = $1`, [req.params.id]);
    res.json(row);
  } catch (err) {
    if (err.code === '23505') {
      return sendError(res, err,
        `Für diesen Mitarbeiter gibt es bereits einen Anspruch für ${b.jahr}.`);
    }
    sendError(res, err);
  }
});

router.delete('/:id', requireAdmin, async (req, res) => {
  try {
    const rows = await q(
      'delete from urlaubsanspruch where anspruch_id = $1 returning anspruch_id',
      [req.params.id]);
    if (rows.length === 0) return res.status(404).json({ error: 'Nicht gefunden.' });
    res.status(204).end();
  } catch (err) {
    sendError(res, err);
  }
});

export default router;
