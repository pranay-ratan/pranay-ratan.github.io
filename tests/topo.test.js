import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decodeLandRings, createLandLookup } from '../src/topo.js';

// A 10°x10° square (arc 0) and a triangle sharing no arcs (arcs 1 and 2, the second used reversed).
const TOPOLOGY = Object.freeze({
  type: 'Topology',
  transform: { scale: [1, 1], translate: [-180, -90] },
  arcs: [
    [[180, 90], [10, 0], [0, 10], [-10, 0], [0, -10]],
    [[220, 100], [10, 0], [-5, 10]],
    [[220, 100], [5, 10]],
  ],
  objects: {
    land: {
      type: 'GeometryCollection',
      geometries: [{ type: 'MultiPolygon', arcs: [[[0]], [[1, -3]]] }],
    },
  },
});

test('decodeLandRings applies the quantisation transform and delta decoding', () => {
  const rings = decodeLandRings(TOPOLOGY);
  assert.equal(rings.length, 2);
  assert.deepEqual(rings[0], [[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]]);
});

test('decodeLandRings stitches arcs, reversing negative indices and dropping shared joints', () => {
  const rings = decodeLandRings(TOPOLOGY);
  assert.deepEqual(rings[1], [[40, 10], [50, 10], [45, 20], [40, 10]]);
});

test('decodeLandRings handles a bare Polygon object and unquantised arcs', () => {
  const rings = decodeLandRings({
    arcs: [[[0, 0], [5, 0], [5, 5], [0, 0]]],
    objects: { land: { type: 'Polygon', arcs: [[0]] } },
  });
  assert.deepEqual(rings, [[[0, 0], [5, 0], [5, 5], [0, 0]]]);
});

test('decodeLandRings rejects data without a land object', () => {
  assert.throws(() => decodeLandRings({ arcs: [], objects: {} }), /land/);
});

test('createLandLookup answers land/water from an equirectangular mask', () => {
  // 4x2 mask: only the top-left cell (lon -180..-90, lat 0..90) is land.
  const width = 4;
  const height = 2;
  const data = new Uint8ClampedArray(width * height * 4);
  data[0] = 255;
  const isLand = createLandLookup({ data, width, height });
  assert.equal(isLand(45, -135), true);
  assert.equal(isLand(45, 135), false);
  assert.equal(isLand(-45, -135), false);
  assert.equal(isLand(90, -180), true, 'clamps at the edges');
  assert.equal(isLand(-90, 180), false);
});
