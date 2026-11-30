// Unit tests for the auth primitives. No database, no server, no environment:
// this file is why those primitives live in a module of their own.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  hashPassword, verifyPassword, signSession, readSession, parseCookies, COOKIE_NAME,
} from '../auth.js';

test('a hash verifies against its own password and nothing else', async () => {
  const stored = await hashPassword('manager123');
  assert.match(stored, /^[0-9a-f]{32}\$[0-9a-f]{64}$/);
  assert.equal(await verifyPassword('manager123', stored), true);
  assert.equal(await verifyPassword('manager124', stored), false);
  assert.equal(await verifyPassword('', stored), false);
});

test('two hashes of the same password differ, because the salt is random', async () => {
  assert.notEqual(await hashPassword('user123'), await hashPassword('user123'));
});

test('a hash with a given salt is reproducible', async () => {
  assert.equal(await hashPassword('user123', 'abecker'), await hashPassword('user123', 'abecker'));
});

// The seeded rows are built by a generator that salts with the login. If this
// breaks, every seeded account stops being able to log in.
test('the seeded hash for mkoellges verifies', async () => {
  const stored = 'mkoellges$a448254ace313c943aa6778e238269e847dcf95a1afb19b443810b964399d660';
  assert.equal(await verifyPassword('manager123', stored), true);
  assert.equal(await verifyPassword('user123', stored), false);
});

test('a malformed stored hash is refused rather than throwing', async () => {
  for (const bad of ['', 'nosalt', 'a$b$c', null, undefined, 'x$', 'salt$00ff']) {
    assert.equal(await verifyPassword('manager123', bad), false, String(bad));
  }
});

// Buffer.from(key, 'hex') does not throw on junk: it stops decoding at the
// first pair it cannot parse and returns whatever came before, silently. A
// correct 64-char key with two extra characters glued on decodes to exactly
// the right 32 bytes and used to sail through the length check and verify
// true. Only an explicit key.length === 64 hex check catches this.
test('a correct key with trailing junk after it does not verify', async () => {
  const stored = 'mkoellges$a448254ace313c943aa6778e238269e847dcf95a1afb19b443810b964399d660';
  assert.equal(await verifyPassword('manager123', `${stored}zz`), false);
});

test('verifyPassword refuses a non-string password rather than throwing', async () => {
  const stored = await hashPassword('manager123');
  for (const bad of [undefined, 123, [], {}]) {
    assert.equal(await verifyPassword(bad, stored), false, String(bad));
  }
});

test('hashPassword refuses a salt that would make the stored value unparseable', async () => {
  await assert.rejects(() => hashPassword('pw', ''));
  await assert.rejects(() => hashPassword('pw', 'a$b'));
});

test('a signed session reads back as what went in', () => {
  const payload = { login: 'abecker', rolle: 'benutzer', pers_id: 1, exp: Date.now() + 1000 };
  const token = signSession(payload, 'geheim');
  assert.deepEqual(readSession(token, 'geheim'), payload);
});

test('a session signed with one secret is refused by another', () => {
  const token = signSession({ login: 'abecker', exp: Date.now() + 1000 }, 'geheim');
  assert.equal(readSession(token, 'anders'), null);
});

// One flipped character in the signature must be enough.
test('a tampered signature is refused', () => {
  const token = signSession({ login: 'abecker', exp: Date.now() + 1000 }, 'geheim');
  const [body, sig] = token.split('.');
  const flipped = (sig[0] === 'A' ? 'B' : 'A') + sig.slice(1);
  assert.equal(readSession(`${body}.${flipped}`, 'geheim'), null);
});

// Changing the role in the payload invalidates the signature, which is the whole
// point of signing it rather than trusting it.
test('a tampered payload is refused', () => {
  const token = signSession({ login: 'abecker', rolle: 'benutzer', exp: Date.now() + 1000 }, 'geheim');
  const [, sig] = token.split('.');
  const forged = Buffer.from(JSON.stringify({ login: 'abecker', rolle: 'admin', exp: Date.now() + 1000 }))
    .toString('base64url');
  assert.equal(readSession(`${forged}.${sig}`, 'geheim'), null);
});

test('an expired session is refused even though it is correctly signed', () => {
  const token = signSession({ login: 'abecker', exp: Date.now() - 1 }, 'geheim');
  assert.equal(readSession(token, 'geheim'), null);
});

// Both tokens below are signed for real by the module itself, so the
// signature check passes and only the exp check is on trial. Without it, a
// cookie that simply omits exp, or carries it as a string instead of a
// number, would be valid forever.
test('a correctly signed session with no exp at all is refused', () => {
  const token = signSession({ login: 'abecker' }, 'geheim');
  assert.equal(readSession(token, 'geheim'), null);
});

test('a correctly signed session whose exp is a string, not a number, is refused', () => {
  const token = signSession({ login: 'abecker', exp: '9999999999999' }, 'geheim');
  assert.equal(readSession(token, 'geheim'), null);
});

// The session body is base64url of a UTF-8 encoded JSON string. Encoding it as
// latin1 instead would still pass every other test here but would mangle every
// umlaut and eszett on the way through. Umlauts and eszett alone are not
// enough to catch that: every one of them sits at or below U+00FF, where UTF-8
// and latin1 agree on plenty of code points, so a symmetric round trip through
// a latin1-based signSession/readSession pair could still survive this test
// unchanged. The euro sign is U+20AC, above that range, and forces the two
// encodings apart: UTF-8 spends three bytes on it where latin1 cannot
// represent it at all. (Checked by hand: swapping 'utf8' for 'latin1' in both
// functions here does make this test fail, on the euro sign specifically.)
test('a session round trip preserves German characters byte for byte', () => {
  const payload = {
    login: 'skrueger', name: 'Krüger', ort: 'Köln', str: 'Weißenburgstraße', preis: '10€', exp: Date.now() + 1000,
  };
  const token = signSession(payload, 'geheim');
  assert.deepEqual(readSession(token, 'geheim'), payload);
});

test('rubbish is refused rather than throwing', () => {
  for (const bad of ['', 'x', 'a.b', null, undefined, 'a.b.c']) {
    assert.equal(readSession(bad, 'geheim'), null, String(bad));
  }
});

test('cookies are parsed out of a header', () => {
  assert.deepEqual(parseCookies('sitzung=abc; andere=xyz'), { sitzung: 'abc', andere: 'xyz' });
  assert.deepEqual(parseCookies('sitzung=a%3Db'), { sitzung: 'a=b' });
  assert.deepEqual(parseCookies(''), {});
  assert.deepEqual(parseCookies(undefined), {});
});

test('the cookie name is the one the rest of the app expects', () => {
  assert.equal(COOKIE_NAME, 'sitzung');
});
