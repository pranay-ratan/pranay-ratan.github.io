import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  TOKEN_LENGTH, makeToken, isValidToken, peerIdFromToken, shortCode, remoteUrl, tokenFromHash,
  encodeInput, parseInput, createRateLimiter, createFlyLatch,
} from '../src/remote-protocol.js';

const bytes = (n, fill = (i) => i * 7) => Uint8Array.from({ length: n }, (_, i) => fill(i));
const TOKEN = makeToken(bytes(TOKEN_LENGTH));
const INPUT = Object.freeze({ steer: 0.5, climb: -0.25, accel: 1, boost: true, fly: 3, wheel: 17.5, lean: -4 });

test('makeToken builds a long id from random bytes, using only unambiguous characters', () => {
  assert.equal(TOKEN.length, TOKEN_LENGTH);
  assert.ok(TOKEN_LENGTH >= 20, 'long enough that it cannot be guessed');
  assert.match(TOKEN, /^[a-z2-9]+$/);
  assert.doesNotMatch(TOKEN, /[lo01]/);
  assert.equal(isValidToken(TOKEN), true);
  assert.notEqual(makeToken(bytes(TOKEN_LENGTH, (i) => i * 11 + 3)), TOKEN);
  assert.throws(() => makeToken(bytes(4)));
  assert.throws(() => makeToken(null));
});

test('isValidToken rejects anything that is not exactly a token', () => {
  for (const bad of [null, undefined, 42, '', 'abc', `${TOKEN}x`, TOKEN.toUpperCase(), `${TOKEN.slice(1)}/`, `${TOKEN.slice(1)}<`]) {
    assert.equal(isValidToken(bad), false);
  }
});

test('peer id and short code are derived from the token', () => {
  assert.match(peerIdFromToken(TOKEN), /^[a-z0-9-]+$/);
  assert.ok(peerIdFromToken(TOKEN).endsWith(TOKEN));
  assert.equal(peerIdFromToken('nope'), null);
  assert.match(shortCode(TOKEN), /^[A-Z2-9]{3}-[A-Z2-9]{3}$/);
  assert.equal(shortCode('nope'), '');
});

test('remoteUrl and tokenFromHash round-trip the token through the URL hash', () => {
  const url = remoteUrl('https://example.github.io/portfolio/index.html?debug#resume', TOKEN);
  assert.equal(url, `https://example.github.io/portfolio/remote.html#k=${TOKEN}`);
  assert.equal(tokenFromHash(new URL(url).hash), TOKEN);
  assert.equal(tokenFromHash(`k=${TOKEN}`), TOKEN);
  assert.equal(tokenFromHash(''), null);
  assert.equal(tokenFromHash('#k=<script>'), null);
  assert.equal(tokenFromHash(undefined), null);
});

test('encodeInput and parseInput round-trip a controller state', () => {
  const wire = encodeInput(INPUT);
  assert.equal(wire.t, 'i');
  assert.deepEqual(parseInput(wire), INPUT);
  assert.deepEqual(parseInput(JSON.parse(JSON.stringify(wire))), INPUT);
  assert.deepEqual(parseInput(JSON.stringify(wire)), INPUT, 'a JSON string is accepted too');
});

test('encodeInput never sends out-of-range or non-finite numbers', () => {
  const wire = encodeInput({ steer: 7, climb: NaN, accel: -Infinity, boost: 'yes', fly: -2, wheel: 1e9, lean: undefined });
  assert.deepEqual(wire, { t: 'i', s: 1, c: 0, a: 0, b: 1, f: 0, w: 60, l: 0 });
});

test('parseInput clamps every numeric field', () => {
  const out = parseInput({ t: 'i', s: 9, c: -9, a: 1.5, b: 0, f: 2, w: 999, l: -999 });
  assert.deepEqual(out, { steer: 1, climb: -1, accel: 1, boost: false, fly: 2, wheel: 60, lean: -90 });
});

test('parseInput ignores anything that is not a well-formed input message', () => {
  const good = encodeInput(INPUT);
  const bad = [
    null, undefined, 0, 'hello', '{"t":"i"', [], [good], () => {}, { t: 'x', s: 0, c: 0, a: 0, b: 0, f: 0 },
    { ...good, s: '0.5' }, { ...good, s: NaN }, { ...good, c: Infinity }, { ...good, a: null }, { ...good, a: {} },
    { ...good, b: 'true' }, { ...good, b: 2 }, { ...good, f: 1.5 }, { ...good, f: -1 }, { ...good, f: '3' },
    { ...good, f: Number.MAX_SAFE_INTEGER + 2 }, { ...good, w: 'x' }, { ...good, l: [] },
    { s: 0.5, c: 0, a: 0, b: 0, f: 0 }, 'x'.repeat(5000),
  ];
  for (const raw of bad) assert.equal(parseInput(raw), null, JSON.stringify(raw) ?? String(raw));
});

test('parseInput returns only known fields, so remote strings never travel further', () => {
  const out = parseInput({ ...encodeInput(INPUT), html: '<img onerror=alert(1)>', __proto__: { steer: 99 }, label: 'x' });
  assert.deepEqual(Object.keys(out).sort(), ['accel', 'boost', 'climb', 'fly', 'lean', 'steer', 'wheel']);
  for (const value of Object.values(out)) assert.notEqual(typeof value, 'string');
});

test('createRateLimiter allows the normal send rate and drops a flood', () => {
  const limiter = createRateLimiter(60);
  let passed = 0;
  for (let t = 0; t < 1000; t += 33) passed += limiter.allow(t) ? 1 : 0;
  assert.equal(passed, 31, 'about 30 messages a second all pass');
  const flood = createRateLimiter(60);
  let let_through = 0;
  for (let i = 0; i < 10000; i += 1) let_through += flood.allow(1000 + i * 0.1) ? 1 : 0; // 10 000 in one second
  assert.ok(let_through <= 121, `let ${let_through} through`);
  assert.equal(flood.allow(NaN), false);
  assert.equal(flood.allow(5000), true, 'recovers once the flood stops');
});

test('createFlyLatch fires once per press and not for the first message or repeats', () => {
  const latch = createFlyLatch();
  assert.equal(latch.changed(4), false, 'the first count only sets the starting point');
  assert.equal(latch.changed(4), false);
  assert.equal(latch.changed(5), true);
  assert.equal(latch.changed(5), false);
  assert.equal(latch.changed(9), true, 'several presses between messages still toggle once');
  latch.reset();
  assert.equal(latch.changed(1), false);
});
