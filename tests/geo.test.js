import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  PLANET_RADIUS, vec, latLonToVec, vecToLatLon, tangentFrame, moveAlong, rotateAbout,
  offsetOnSphere, sphereToLocal, arcDistance, directionTo, signedAngle, bearingDeg, headingVec, chartFrame,
} from '../src/geo.js';

const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `expected ${a} ≈ ${b}`);
const nearVec = (a, b, eps = 1e-6) => a.forEach((v, i) => near(v, b[i], eps));

test('latLonToVec uses y-up with longitude 0 on +x and east toward -z', () => {
  nearVec(latLonToVec(0, 0), [1, 0, 0]);
  nearVec(latLonToVec(90, 0), [0, 1, 0]);
  nearVec(latLonToVec(0, 90), [0, 0, -1]);
});

test('vecToLatLon inverts latLonToVec', () => {
  const { lat, lon } = vecToLatLon(latLonToVec(49.28, -123.12));
  near(lat, 49.28, 1e-9);
  near(lon, -123.12, 1e-9);
});

test('tangentFrame gives east and north at the equator/prime meridian', () => {
  const fr = tangentFrame([1, 0, 0]);
  nearVec(fr.east, [0, 0, -1]);
  nearVec(fr.north, [0, 1, 0]);
});

test('tangentFrame stays finite at the poles', () => {
  const fr = tangentFrame([0, 1, 0]);
  near(vec.length(fr.east), 1);
  near(vec.dot(fr.east, [0, 1, 0]), 0);
});

test('moveAlong follows a great circle and keeps the heading tangent', () => {
  const start = latLonToVec(0, 0);
  const { p, f } = moveAlong(start, [0, 1, 0], Math.PI / 2);
  nearVec(p, [0, 1, 0]);
  near(vec.length(f), 1);
  near(vec.dot(p, f), 0);
});

test('rotateAbout turns north to west for a +90° rotation about up', () => {
  nearVec(rotateAbout([0, 1, 0], [1, 0, 0], Math.PI / 2), [0, 0, 1]);
});

test('offsetOnSphere and sphereToLocal are inverses', () => {
  const origin = latLonToVec(49.6, -120.9);
  const p = offsetOnSphere(origin, 120, -75);
  const [e, n] = sphereToLocal(origin, p);
  near(e, 120, 1e-6);
  near(n, -75, 1e-6);
  near(arcDistance(origin, p), Math.hypot(120, 75), 1e-6);
});

test('offsetOnSphere moves north for a positive north offset', () => {
  const origin = latLonToVec(10, 20);
  const moved = vecToLatLon(offsetOnSphere(origin, 0, 50));
  assert.ok(moved.lat > 10);
  near(moved.lon, 20, 1e-6);
});

test('arcDistance of a quarter turn is a quarter circumference', () => {
  near(arcDistance(latLonToVec(0, 0), latLonToVec(0, 90)), (Math.PI / 2) * PLANET_RADIUS, 1e-6);
});

test('directionTo points along the great circle to the target', () => {
  nearVec(directionTo(latLonToVec(0, 0), latLonToVec(0, 90)), [0, 0, -1]);
  assert.equal(directionTo([1, 0, 0], [1, 0, 0]), null);
});

test('signedAngle is positive for a counter-clockwise (left) turn about up', () => {
  const up = [1, 0, 0];
  near(signedAngle([0, 1, 0], [0, 0, 1], up), Math.PI / 2);
  near(signedAngle([0, 1, 0], [0, 0, -1], up), -Math.PI / 2);
});

test('bearingDeg and headingVec agree (0 = north, 90 = east)', () => {
  const p = latLonToVec(30, 40);
  near(bearingDeg(p, headingVec(p, 0)), 0, 1e-6);
  near(bearingDeg(p, headingVec(p, 90)), 90, 1e-6);
  near(bearingDeg(p, headingVec(p, 250)), 250, 1e-6);
});

test('chartFrame returns an orthonormal frame aligned with the local chart axes', () => {
  const origin = latLonToVec(49.6, -120.9);
  const fr = chartFrame(origin, 200, 60);
  near(vec.length(fr.east), 1, 1e-6);
  near(vec.dot(fr.east, fr.up), 0, 1e-6);
  near(vec.dot(fr.east, fr.north), 0, 1e-6);
  // Stepping along the frame's east should increase the chart's east coordinate only.
  const stepped = vec.normalize(vec.add(fr.position, vec.scale(fr.east, 0.5 / PLANET_RADIUS)));
  const [e, n] = sphereToLocal(origin, stepped);
  near(e, 200.5, 2e-2);
  near(n, 60, 2e-2);
});
