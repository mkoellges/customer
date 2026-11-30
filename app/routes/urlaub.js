import { Router } from 'express';
import { q, tx } from '../db.js';
import { sendError } from '../errors.js';
import { requireAdmin, nurEigene } from '../middleware.js';

const router = Router();

// to_char rather than the raw date column: pg hands a date back as a JS Date in
// the server's timezone, and JSON.stringify then shifts it by an hour and can
// move it to the previous day. The browser wants YYYY-MM-DD anyway.
const SELECT_ONE = `
  select u.urlaub_id, u.pers_id, p.name, p.vorname,
         a.bezeichnung as abteilung,
         to_char(u.von, 'YYYY-MM-DD') as von,
         to_char(u.bis, 'YYYY-MM-DD') as bis,
         u.status,
         w.werktage
    from urlaub u
    join personal p on p.pers_id = u.pers_id
    join abteilung a on a.abt_id = p.abteilung_id
    cross join lateral (
      select count(*)::int as werktage
        from generate_series(u.von, u.bis, interval '1 day') g
       where extract(isodow from g) < 6
    ) w`;

// daterange with && finds any overlap. This needs no extension: btree_gist is
// only required for an EXCLUDE constraint, and the seed job cannot rely on
// having the rights to create it, so the rule lives here instead.
//
// The last parameter is the row being edited, excluded so a PUT does not
// collide with itself.
//
// abgelehnt is excluded, the same as in the three balance queries: a refused
// period counts for nothing, and blocking a date range against a row nobody
// can approve is counting for something.
const OVERLAP = `
  select to_char(u.von, 'DD.MM.YYYY') as von, to_char(u.bis, 'DD.MM.YYYY') as bis
    from urlaub u
   where u.pers_id = $1
     and u.status <> 'abgelehnt'
     and daterange(u.von, u.bis, '[]') && daterange($2::date, $3::date, '[]')
     and ($4::int is null or u.urlaub_id <> $4)
   order by u.von
   limit 1`;

// Checked here rather than left to the CHECK constraint, which would come back
// as the generic "Ein Wert liegt außerhalb des erlaubten Bereichs" and leave
// the user guessing which of the three rules they broke. The constraint stays
// as the guarantee; this is the message.
function ruleBroken(b) {
  if (!b.von || !b.bis) return 'Von und Bis sind Pflichtfelder.';
  if (b.bis < b.von) return 'Bis darf nicht vor Von liegen.';
  if (b.von.slice(0, 4) !== b.bis.slice(0, 4)) {
    return 'Ein Urlaub muss innerhalb eines Kalenderjahres liegen. '
      + 'Urlaub über den Jahreswechsel sind zwei Einträge.';
  }
  if (!['geplant', 'genehmigt', 'genommen', 'abgelehnt'].includes(b.status)) {
    return 'Status muss geplant, genehmigt, genommen oder abgelehnt sein.';
  }
  return null;
}

async function overlapMessage(client, persId, von, bis, ignoreId) {
  const { rows } = await client.query(OVERLAP, [persId, von, bis, ignoreId ?? null]);
  if (rows.length === 0) return null;
  return `Überschneidet sich mit dem Urlaub vom ${rows[0].von} bis ${rows[0].bis}.`;
}

router.get('/', async (req, res) => {
  const jahr = req.query.jahr;
  const eigene = nurEigene(req);
  try {
    const params = [];
    const wo = [];
    if (jahr) { params.push(jahr); wo.push(`extract(year from u.von) = $${params.length}`); }
    if (eigene !== null) { params.push(eigene); wo.push(`u.pers_id = $${params.length}`); }
    const where = wo.length ? ` where ${wo.join(' and ')}` : '';
    res.json(await q(`${SELECT_ONE}${where} order by p.name, p.vorname, u.von`, params));
  } catch (err) {
    sendError(res, err);
  }
});

// A normal account may only ever touch its own rows, and whatever it touches
// comes out geplant. Returns { status, error } or null.
//
// Both halves matter. Without the ownership check somebody could plan for a
// colleague by putting their pers_id in the body; without the status reset they
// could approve their own vacation by asking for genehmigt.
//
// Runs before ruleBroken, not after: ruleBroken must validate the status that
// actually gets stored, which for a benutzer is always the forced 'geplant',
// never whatever (or nothing) the caller sent. Task 10 drops the status field
// from the benutzer's form entirely, so its request carries no status at all;
// with the check in the other order that would 400 on a field the user never
// saw and whose value is thrown away regardless.
//
// pers_id must already be a genuine integer, not merely coercible to one:
// Number(b.pers_id) turns ['1'], true, "1.0" and "0x1" all into the caller's
// own id, which would pass the ownership comparison below and then blow up as
// a 500 when the raw, still-uncoerced value hits the integer column. Requiring
// the real type up front turns that into a clean 400 instead.
function alsBenutzerErlaubt(req, b) {
  if (req.benutzer.rolle === 'admin') return null;
  if (typeof b.pers_id !== 'number' || !Number.isInteger(b.pers_id)) {
    return { status: 400, error: 'pers_id muss eine ganze Zahl sein.' };
  }
  if (b.pers_id !== req.benutzer.pers_id) {
    return { status: 403, error: 'Sie können nur eigenen Urlaub planen.' };
  }
  b.status = 'geplant';
  return null;
}

router.post('/', async (req, res) => {
  const b = req.body ?? {};
  const fremd = alsBenutzerErlaubt(req, b);
  if (fremd) return res.status(fremd.status).json({ error: fremd.error });
  const broken = ruleBroken(b);
  if (broken) return res.status(400).json({ error: broken });
  try {
    const outcome = await tx(async (c) => {
      const clash = await overlapMessage(c, b.pers_id, b.von, b.bis, null);
      if (clash) return { clash };
      const { rows: [next] } = await c.query(
        'select coalesce(max(urlaub_id), 0) + 1 as id from urlaub');
      await c.query(
        `insert into urlaub (urlaub_id, pers_id, von, bis, status)
         values ($1, $2, $3, $4, $5)`,
        [next.id, b.pers_id, b.von, b.bis, b.status]);
      return { id: next.id };
    });
    if (outcome.clash) return res.status(409).json({ error: outcome.clash });
    const [row] = await q(`${SELECT_ONE} where u.urlaub_id = $1`, [outcome.id]);
    res.status(201).json(row);
  } catch (err) {
    sendError(res, err);
  }
});

// Open requests, oldest first, each with the balance the person would be left
// with if it were approved. That figure is why this cannot be a filter on the
// ordinary list: it is the number the decision turns on.
const OFFEN = `
  select u.urlaub_id, u.pers_id, p.name, p.vorname,
         a.bezeichnung as abteilung,
         to_char(u.von, 'YYYY-MM-DD') as von,
         to_char(u.bis, 'YYYY-MM-DD') as bis,
         u.status, w.werktage,
         ua.tage_anspruch, ua.tage_uebertrag,
         (case when ua.anspruch_id is null then null
               else ua.tage_anspruch + ua.tage_uebertrag - coalesce(verbraucht.tage, 0)
          end)::int as rest_danach
    from urlaub u
    join personal p on p.pers_id = u.pers_id
    join abteilung a on a.abt_id = p.abteilung_id
    cross join lateral (
      select count(*)::int as werktage
        from generate_series(u.von, u.bis, interval '1 day') g
       where extract(isodow from g) < 6
    ) w
    left join urlaubsanspruch ua
      on ua.pers_id = u.pers_id and ua.jahr = extract(year from u.von)
    left join lateral (
      -- Everything that already counts, including this request. Approving it
      -- does not change the total, because geplant counts too; the figure says
      -- what the person is left with either way.
      select sum(w2.werktage)::int as tage
        from urlaub u2
        cross join lateral (
          select count(*)::int as werktage
            from generate_series(u2.von, u2.bis, interval '1 day') g2
           where extract(isodow from g2) < 6
        ) w2
       where u2.pers_id = u.pers_id
         and extract(year from u2.von) = extract(year from u.von)
         and u2.status <> 'abgelehnt'
    ) verbraucht on true
   where u.status = 'geplant'
   order by u.von, u.urlaub_id`;

router.get('/offen', requireAdmin, async (_req, res) => {
  try {
    res.json(await q(OFFEN));
  } catch (err) {
    sendError(res, err);
  }
});

router.post('/:id/entscheidung', requireAdmin, async (req, res) => {
  const { status } = req.body ?? {};
  if (!['genehmigt', 'abgelehnt'].includes(status)) {
    return res.status(400).json({ error: 'Entscheidung muss genehmigt oder abgelehnt sein.' });
  }
  try {
    // The precondition lives in the statement itself, not in a read beforehand,
    // so the check-and-set stays one atomic step: a request can only ever move
    // a row that is still geplant, never one already decided or already taken.
    const rows = await q(
      `update urlaub set status = $2
        where urlaub_id = $1 and status = 'geplant'
        returning urlaub_id`,
      [req.params.id, status]);
    if (rows.length === 0) {
      // The update matched nothing for one of two reasons, and the caller needs
      // to know which: the row is not there at all, or it exists but is no
      // longer open. A follow-up read only runs on this already-exceptional
      // path, so it costs nothing on the common case.
      const [vorhanden] = await q('select status from urlaub where urlaub_id = $1', [req.params.id]);
      if (!vorhanden) return res.status(404).json({ error: 'Nicht gefunden.' });
      return res.status(409).json({ error: `Der Antrag ist bereits ${vorhanden.status}.` });
    }
    const [row] = await q(`${SELECT_ONE} where u.urlaub_id = $1`, [req.params.id]);
    res.json(row);
  } catch (err) {
    sendError(res, err);
  }
});

router.put('/:id', async (req, res) => {
  const b = req.body ?? {};
  const id = req.params.id;
  const fremd = alsBenutzerErlaubt(req, b);
  if (fremd) return res.status(fremd.status).json({ error: fremd.error });
  const broken = ruleBroken(b);
  if (broken) return res.status(400).json({ error: broken });
  try {
    const outcome = await tx(async (c) => {
      const { rows: [vorhanden] } = await c.query(
        'select pers_id from urlaub where urlaub_id = $1', [id]);
      if (!vorhanden) return { found: false };
      if (req.benutzer.rolle !== 'admin' && vorhanden.pers_id !== req.benutzer.pers_id) {
        return { fremd: true };
      }
      const clash = await overlapMessage(c, b.pers_id, b.von, b.bis, Number(id));
      if (clash) return { clash };
      const { rowCount } = await c.query(
        `update urlaub set pers_id = $2, von = $3, bis = $4, status = $5
          where urlaub_id = $1`,
        [id, b.pers_id, b.von, b.bis, b.status]);
      return { found: rowCount > 0 };
    });
    if (outcome.fremd) {
      return res.status(403).json({ error: 'Sie können nur eigenen Urlaub planen.' });
    }
    if (outcome.clash) return res.status(409).json({ error: outcome.clash });
    if (!outcome.found) return res.status(404).json({ error: 'Nicht gefunden.' });
    const [row] = await q(`${SELECT_ONE} where u.urlaub_id = $1`, [id]);
    res.json(row);
  } catch (err) {
    sendError(res, err);
  }
});

router.delete('/:id', async (req, res) => {
  try {
    const outcome = await tx(async (c) => {
      const { rows: [vorhanden] } = await c.query(
        'select pers_id from urlaub where urlaub_id = $1', [req.params.id]);
      if (!vorhanden) return { found: false };
      if (req.benutzer.rolle !== 'admin' && vorhanden.pers_id !== req.benutzer.pers_id) {
        return { fremd: true };
      }
      const { rowCount } = await c.query(
        'delete from urlaub where urlaub_id = $1', [req.params.id]);
      return { found: rowCount > 0 };
    });
    if (outcome.fremd) {
      return res.status(403).json({ error: 'Sie können nur eigenen Urlaub planen.' });
    }
    if (!outcome.found) return res.status(404).json({ error: 'Nicht gefunden.' });
    res.status(204).end();
  } catch (err) {
    sendError(res, err);
  }
});

export default router;
