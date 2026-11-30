// Unit tests for the page-guard key derivation. No database, no server: this
// file exists because the ordering of decode, normalise and append inside
// seitenSchluessel is the security-critical part of pageGuard, and it cannot
// be pinned from outside through HTTP. The default-deny rule means a wrongly
// ordered derivation produces a key that is *less* recognised, not more, so
// every wrong ordering answers with the same status as the right one — an
// anonymous request gets 302 either way, a benutzer gets 403 either way.
// Testing the pure function directly is the only way to catch a reordering.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { seitenSchluessel } from '../middleware.js';

test('a percent-encoded dot resolves like the literal one', () => {
  assert.equal(seitenSchluessel('/mitarbeiter%2Ehtml'), 'mitarbeiter.html');
});

// The case that tells decode-before-normalise apart from normalise-before-
// decode: decoding first turns %2e%2e into "..", which normalise then
// collapses away. Normalising first sees a path with no ".." segments at all
// (the encoded dots are not dots yet) and passes the escaped text through
// unresolved.
test('a percent-encoded traversal segment is resolved after decoding, not before', () => {
  assert.equal(seitenSchluessel('/%2e%2e/mitarbeiter.html'), 'mitarbeiter.html');
});

test('an unrooted traversal is clamped at the root, the same as a rooted one', () => {
  assert.equal(seitenSchluessel('..%2fmitarbeiter.html'), 'mitarbeiter.html');
});

test('a percent-encoded trailing slash is still an index request', () => {
  assert.equal(seitenSchluessel('/berichte%2f'), 'berichte/index.html');
});

test('a doubled slash, a dotted prefix and a traversal all settle on the same page', () => {
  for (const pfad of ['//mitarbeiter.html', '/./mitarbeiter.html', '/sub/../mitarbeiter.html']) {
    assert.equal(seitenSchluessel(pfad), 'mitarbeiter.html', pfad);
  }
});

test('the bare root resolves to index.html', () => {
  assert.equal(seitenSchluessel('/'), 'index.html');
});

test('the key is lowercased, so a case-insensitive filesystem cannot be used to dodge it', () => {
  assert.equal(seitenSchluessel('/MITARBEITER.HTML'), 'mitarbeiter.html');
});

test('a non-page asset is not a page request', () => {
  assert.equal(seitenSchluessel('/style.css'), null);
});

// The case that tells append-before-normalise apart from append-after: this
// path does not end in "/" until normalise fully collapses it to the root,
// which does. Appending before that collapse sees a path that does not end
// in "/" yet, skips the append, and the request is refused as a non-page
// (null) instead of resolving to the root's own index.html.
test('a traversal that only becomes root-shaped after normalising still gets its index appended', () => {
  assert.equal(seitenSchluessel('/berichte/..'), 'index.html');
});

test('an undecodable path and one carrying a null byte are both refused outright', () => {
  assert.equal(seitenSchluessel('/%E0%A4%A.html'), 'ungueltig');
  assert.equal(seitenSchluessel('/foo\0.html'), 'ungueltig');
});
