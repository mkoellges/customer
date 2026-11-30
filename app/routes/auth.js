import { Router } from 'express';
import { q } from '../db.js';
import { sendError } from '../errors.js';
import { hashPassword, verifyPassword, signSession, COOKIE_NAME } from '../auth.js';
import { SESSION_SECRET } from '../middleware.js';

// Two routers, not one: login and logout must sit outside the session gate,
// while /me must sit inside it, and server.js mounts each accordingly.
const router = Router();
const gatedRouter = Router();

const ACHT_STUNDEN = 8 * 60 * 60 * 1000;

// A fixed hash to run verifyPassword against when the login does not exist, so
// that path costs the same scrypt call as a wrong password on a real account.
// Without this, an unknown login answers after only the database round trip
// while a wrong password additionally pays for scrypt, and the two
// otherwise-identical 401s become distinguishable by timing alone.
//
// A top-level await, which ESM permits: this runs once at module load, not
// per request, the same as if it were computed synchronously.
const DUMMY_HASH = await hashPassword('x', 'dummy');

// The account plus the name to greet somebody by. A left join, because the
// administrator has no personal row.
const SELECT_BENUTZER = `
  select b.benutzer_id, b.login, b.passwort, b.rolle, b.pers_id,
         p.name, p.vorname
    from benutzer b
    left join personal p on p.pers_id = b.pers_id
   where b.login = $1`;

function cookieOptions() {
  return {
    httpOnly: true,
    sameSite: 'strict',
    path: '/',
    maxAge: ACHT_STUNDEN,
    // Plain HTTP locally and in the container test. Behind the gateway it is TLS
    // and the cookie must not travel without it.
    secure: process.env.COOKIE_INSECURE !== '1',
  };
}

const oeffentlich = (b) => ({
  login: b.login, name: b.name ?? null, vorname: b.vorname ?? null,
  rolle: b.rolle, pers_id: b.pers_id ?? null,
});

router.post('/login', async (req, res) => {
  const { login, passwort } = req.body ?? {};
  try {
    const [row] = await q(SELECT_BENUTZER, [String(login ?? '')]);
    // One message and one status for both cases. Saying which of the two was
    // wrong tells an attacker which logins exist.
    const falsch = () => res.status(401).json({ error: 'Anmeldung fehlgeschlagen.' });
    if (!row) {
      // Still pay for a scrypt run, against a fixed hash nobody's password can
      // match, so a missing login takes exactly as long as a wrong password.
      await verifyPassword(String(passwort ?? ''), DUMMY_HASH);
      return falsch();
    }
    if (!(await verifyPassword(String(passwort ?? ''), row.passwort))) return falsch();

    const token = signSession({
      login: row.login, rolle: row.rolle, pers_id: row.pers_id ?? null,
      exp: Date.now() + ACHT_STUNDEN,
    }, SESSION_SECRET);
    res.cookie(COOKIE_NAME, token, cookieOptions());
    res.json(oeffentlich(row));
  } catch (err) {
    sendError(res, err);
  }
});

router.post('/logout', (_req, res) => {
  res.clearCookie(COOKIE_NAME, { ...cookieOptions(), maxAge: undefined });
  res.status(204).end();
});

// Behind the gate: req.benutzer is only set once sessionGate has run.
// Re-reads rather than trusting the cookie, because the account can be gone
// or changed since login; see the comment on requireAdmin in middleware.js
// for how long a stale cookie can outlive the row it once matched.
gatedRouter.get('/me', async (req, res) => {
  try {
    const [row] = await q(SELECT_BENUTZER, [req.benutzer.login]);
    if (!row) return res.status(401).json({ error: 'Nicht angemeldet.' });
    res.json(oeffentlich(row));
  } catch (err) {
    sendError(res, err);
  }
});

export default router;
export { gatedRouter };
