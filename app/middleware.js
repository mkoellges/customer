// The two gates. Kept out of server.js so both can be unit-reasoned about in one
// place, and out of the routes so no route can forget to apply one.
import { posix } from 'node:path';
import { readSession, parseCookies, COOKIE_NAME } from './auth.js';
import { NAV, seiten } from './public/nav-tree.js';

// Read once. A missing secret is a deployment mistake and the app must not come
// up pretending otherwise: with two replicas, a per-process secret would mean
// each pod rejecting the other's cookies.
export const SESSION_SECRET = process.env.SESSION_SECRET;
if (!SESSION_SECRET) {
  throw new Error('SESSION_SECRET is not set. The application cannot sign sessions.');
}

// Attaches req.benutzer or answers 401. Never redirects: this is for /api, whose
// callers are fetch(), and a redirect would arrive as a confusing 200.
export function sessionGate(req, res, next) {
  const token = parseCookies(req.headers.cookie)[COOKIE_NAME];
  const session = readSession(token, SESSION_SECRET);
  if (!session) return res.status(401).json({ error: 'Nicht angemeldet.' });
  req.benutzer = session;
  next();
}

// The message every admin-only gate answers with, spelled once so a fourth
// site cannot drift from the other three.
export const KEINE_RECHTE = 'Dafür fehlen die Rechte.';

// 403 rather than 401: the caller is logged in, and the answer is no rather
// than "log in first".
//
// The role comes from the cookie, frozen at login, not from a fresh read of
// benutzer: an administrator stripped of the role keeps admin authority for up
// to eight hours. Deliberate, not overlooked, and not merely theoretical
// either: mitarbeiter.html can delete an employee, which cascades through
// benutzer.pers_id ... ON DELETE CASCADE and destroys their account too, and
// the deleted account's cookie keeps authenticating against the data routes
// for the rest of its eight hours. /api/me is the only route that re-reads
// benutzer, so a browser calling it gets redirected, but a direct request
// does not. Re-reading here would put a second query on every request in an
// app whose routes otherwise cost one each, and the session is stateless by
// design because the deployment runs two replicas, so neither a role change
// nor a deletion could be pushed to both anyway. Any new route that returns
// something other than the caller's own rows has to weigh this window.
export function requireAdmin(req, res, next) {
  if (req.benutzer?.rolle !== 'admin') {
    return res.status(403).json({ error: KEINE_RECHTE });
  }
  next();
}

// null means no filter. An administrator sees everything; everybody else sees
// only their own rows, and this is the one place that decides which.
export const nurEigene = (req) => (req.benutzer.rolle === 'admin' ? null : req.benutzer.pers_id);

// The pages the tree names, lowercased so a case-insensitive filesystem (every
// macOS and Windows box, including the one the suite runs on) cannot be used to
// step around a check written against the on-disk casing.
const ALLE_SEITEN = seiten();
const BEKANNTE_SEITEN = new Set(ALLE_SEITEN.map((s) => s.href.toLowerCase()));
const ADMIN_SEITEN = new Set(
  ALLE_SEITEN.filter((s) => s.rolle === 'admin').map((s) => s.href.toLowerCase()));

export const adminSeiten = () => ADMIN_SEITEN;

// The key pageGuard decides on. Exported so it can be tested directly: the
// ordering of decode, normalise and append is the security-critical part, and
// it cannot be observed from outside, because an unrecognised key fails closed
// and every wrong ordering therefore answers with the same status as the
// right one. See middleware.test.js.
//
// req.path is parseurl(req).pathname: neither percent-decoded nor normalised.
// serve-static decodes and normalises before it opens a file, so deciding on
// the raw string leaves a gap between what this function inspects and what it
// is actually guarding. /mitarbeiter%2Ehtml, //mitarbeiter.html and
// /MITARBEITER.HTML must all resolve to the same decision serve-static would
// make for them, or one of the three walks straight through.
//
// Returns null when the path is not a page request (does not resolve to a key
// ending in .html), or the string 'ungueltig' when it cannot be decoded or
// carries a raw null byte.
export function seitenSchluessel(pfad) {
  let dekodiert;
  try {
    dekodiert = decodeURIComponent(pfad);
  } catch {
    return 'ungueltig';
  }
  // A raw null byte cannot appear in a real filename and has no legitimate
  // reading here; refusing it outright is simpler than reasoning about what
  // posix.normalize would do with one.
  if (dekodiert.includes('\0')) return 'ungueltig';
  // req.path always starts with "/", but this is anchored defensively too, so
  // a leading ".." cannot walk out of an unrooted string before normalise
  // gets a chance to clamp it at the root the way it clamps one that starts
  // there already.
  const verankert = dekodiert.startsWith('/') ? dekodiert : `/${dekodiert}`;
  // posix.normalize collapses "." and ".." segments but leaves a doubled
  // leading slash alone (that is platform-defined), so the leading slashes are
  // squashed explicitly afterwards.
  let normalisiert = posix.normalize(verankert).replace(/^\/+/, '/');
  // serve-static resolves any directory to its index.html, not just the site
  // root, so a key ending in a slash is a page request even though it does not
  // look like one.
  if (normalisiert.endsWith('/')) normalisiert += 'index.html';

  const klein = normalisiert.toLowerCase();
  if (!klein.endsWith('.html')) return null;
  return klein.slice(1);
}

// Guards the HTML pages. Assets are left alone: the login page needs the
// stylesheet and the logo before anybody has a session.
export function pageGuard(req, res, next) {
  const seite = seitenSchluessel(req.path);
  if (seite === 'ungueltig') return res.status(400).send('Ungültige Adresse.');
  if (seite === null) return next();
  if (seite === 'login.html') return next();

  const token = parseCookies(req.headers.cookie)[COOKIE_NAME];
  const session = readSession(token, SESSION_SECRET);
  // A browser asking for a page gets sent somewhere it can do something about
  // it, unlike fetch(), which gets a status.
  if (!session) return res.redirect('/login.html');

  // Default deny: a page the tree does not name is treated as admin-only
  // rather than open. The whole point of the guard is that a page cannot be
  // hidden from the menu while staying open to a direct request, and an
  // open-by-default branch would make that false for exactly the pages
  // nobody remembered to list.
  const brauchtAdmin = !BEKANNTE_SEITEN.has(seite) || ADMIN_SEITEN.has(seite);
  if (brauchtAdmin && session.rolle !== 'admin') {
    return res.status(403).send(KEINE_RECHTE);
  }
  next();
}
