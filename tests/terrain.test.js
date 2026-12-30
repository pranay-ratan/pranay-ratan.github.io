import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RANGE, CELL, createGround, mountainHeight } from '../src/terrain.js';

const FAR = 1000;
const samples = [];
for (let e = RANGE.minE; e <= RANGE.maxE; e += 7) for (let n = RANGE.minN; n <= RANGE.maxN; n += 7) samples.push([e, n]);

test('the mountains leave roads and stops on flat ground', () => {
  samples.forEach(([e, n]) => assert.equal(mountainHeight(e, n, 10), 0));
});

test('the mountains meet the ground at every edge of their zone', () => {
  for (let e = RANGE.minE; e <= RANGE.maxE; e += 5) {
    assert.equal(mountainHeight(e, RANGE.minN, FAR), 0);
    assert.equal(mountainHeight(e, RANGE.maxN, FAR), 0);
  }
  for (let n = RANGE.minN; n <= RANGE.maxN; n += 5) {
    assert.equal(mountainHeight(RANGE.minE, n, FAR), 0);
    assert.equal(mountainHeight(RANGE.maxE, n, FAR), 0);
  }
});

test('the range is high enough to carry snow and never negative', () => {
  const heights = samples.map(([e, n]) => mountainHeight(e, n, FAR));
  assert.ok(Math.min(...heights) >= 0);
  assert.ok(Math.max(...heights) > 40 && Math.max(...heights) < 80);
});

test('the sampled ground agrees with the height function and is flat outside the range', () => {
  const ground = createGround(() => FAR);
  [[40, 40], [90, 30], [20, 50]].forEach(([i, j]) => {
    const [e, n] = [RANGE.minE + i * CELL, RANGE.minN + j * CELL];
    assert.ok(Math.abs(ground(e, n) - mountainHeight(e, n, FAR)) < 1e-3);
  });
  assert.equal(ground(0, 0), 0);
  assert.equal(ground(RANGE.maxE + 1, 190), 0);
});
