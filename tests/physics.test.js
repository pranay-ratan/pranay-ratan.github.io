import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createCarState, stepCar, resolveCollisions, nearestLandmark, autopilotInput, autopilotDriveInput,
  speedScale, LIMITS,
} from '../src/physics.js';
import {
  latLonToVec, vecToLatLon, headingVec, arcDistance, signedAngle, offsetOnSphere, sphereToLocal, vec,
} from '../src/geo.js';

const IDLE = Object.freeze({ throttle: 0, steer: 0, boost: false, up: false, down: false, flyToggle: false });
const ORIGIN = latLonToVec(0, 0);
const facingNorth = (extra = {}) => ({ ...createCarState(ORIGIN, headingVec(ORIGIN, 0)), ...extra });
const run = (state, input, seconds, dt = 1 / 60, env) => {
  let s = state;
  for (let t = 0; t < seconds; t += dt) s = stepCar(s, input, dt, env);
  return s;
};

test('stepCar returns a new state and never mutates its input', () => {
  const frozen = Object.freeze({ ...facingNorth(), p: Object.freeze([...ORIGIN]), f: Object.freeze(headingVec(ORIGIN, 0)) });
  const next = stepCar(frozen, { ...IDLE, throttle: 1 }, 1 / 60);
  assert.notEqual(next, frozen);
  assert.notEqual(next.p, frozen.p);
  assert.equal(frozen.speed, 0);
});

test('full throttle drives north along the meridian and respects ground top speed', () => {
  const s = run(facingNorth(), { ...IDLE, throttle: 1 }, 10);
  const { lat, lon } = vecToLatLon(s.p);
  assert.ok(lat > 1, `expected to travel north, lat=${lat}`);
  assert.ok(Math.abs(lon) < 1e-6);
  assert.ok(s.speed <= LIMITS.maxSpeed + 1e-6);
  assert.ok(arcDistance(ORIGIN, s.p) > 300);
});

test('boost raises the ground top speed', () => {
  const s = run(facingNorth(), { ...IDLE, throttle: 1, boost: true }, 10);
  assert.ok(s.speed > LIMITS.maxSpeed);
  assert.ok(s.speed <= LIMITS.boostSpeed + 1e-6);
});

test('top speed scales up with altitude so long trips are quick', () => {
  const high = run(facingNorth({ alt: 600, flying: true }), { ...IDLE, throttle: 1 }, 20);
  assert.ok(high.speed > LIMITS.maxSpeed * 5, `speed at altitude was ${high.speed}`);
  assert.ok(high.speed <= LIMITS.maxSpeed * speedScale(600) + 1e-6);
});

test('car coasts to a stop with no input', () => {
  const s = run(facingNorth({ speed: 40 }), IDLE, 20);
  assert.equal(s.speed, 0);
});

test('steering does nothing while stationary', () => {
  const start = facingNorth();
  const s = run(start, { ...IDLE, steer: 1 }, 2);
  assert.ok(Math.abs(signedAngle(start.f, s.f, start.p)) < 1e-9);
});

test('steer left (+1) while moving turns counter-clockwise', () => {
  const start = facingNorth({ speed: 30 });
  const s = stepCar(start, { ...IDLE, throttle: 1, steer: 1 }, 0.1);
  assert.ok(signedAngle(start.f, s.f, start.p) > 0);
});

test('position and heading stay unit length and perpendicular after a long drive', () => {
  const s = run(facingNorth(), { ...IDLE, throttle: 1, steer: 0.3, boost: true }, 120);
  assert.ok(Math.abs(vec.length(s.p) - 1) < 1e-9);
  assert.ok(Math.abs(vec.length(s.f) - 1) < 1e-9);
  assert.ok(Math.abs(vec.dot(s.p, s.f)) < 1e-9);
});

test('fly toggle enters flight, climbing speeds up with height and stops at max altitude', () => {
  const flying = stepCar(facingNorth(), { ...IDLE, flyToggle: true }, 1 / 60);
  assert.equal(flying.flying, true);
  const low = run(flying, { ...IDLE, up: true }, 1);
  const high = run(flying, { ...IDLE, up: true }, 12);
  assert.ok(low.alt > 15 && low.alt < 80, `after 1s alt=${low.alt}`);
  assert.equal(high.alt, LIMITS.maxAltitude);
});

test('turning flight off brings the car back down to the ground', () => {
  const s = run(facingNorth({ alt: 900, flying: false }), IDLE, 12);
  assert.equal(s.alt, 0);
});

test('a raised floor (water) keeps the car hovering instead of sinking', () => {
  const s = run(facingNorth(), IDLE, 3, 1 / 60, { floor: 1 });
  assert.equal(s.alt, 1);
  const flying = run(facingNorth({ alt: 40, flying: true }), { ...IDLE, down: true }, 5, 1 / 60, { floor: 1 });
  assert.equal(flying.alt, 1);
});

const DISTRICT = Object.freeze({
  origin: latLonToVec(20, 30),
  radius: 200,
  boxes: [{ minE: -10, maxE: 10, minN: -10, maxN: 10, height: 30 }],
});
const inDistrict = (e, n, extra = {}) => {
  const p = offsetOnSphere(DISTRICT.origin, e, n);
  return { ...createCarState(p, headingVec(p, 0)), ...extra };
};

test('resolveCollisions pushes the car out of a building and kills its speed', () => {
  const s = resolveCollisions(inDistrict(9, 0, { speed: 40 }), DISTRICT);
  const [e] = sphereToLocal(DISTRICT.origin, s.p);
  assert.ok(e >= 10 + LIMITS.carRadius - 1e-6, `east=${e}`);
  assert.ok(Math.abs(s.speed) < 40);
  assert.ok(Math.abs(vec.dot(s.p, s.f)) < 1e-9, 'heading stays tangent after the push');
});

test('resolveCollisions ignores buildings the car is flying above', () => {
  const state = inDistrict(0, 0, { alt: 50, flying: true, speed: 40 });
  assert.equal(resolveCollisions(state, DISTRICT), state);
});

test('resolveCollisions ignores districts the car is not in', () => {
  const far = facingNorth({ speed: 40 });
  assert.equal(resolveCollisions(far, DISTRICT), far);
  assert.equal(resolveCollisions(far, null), far);
});

test('nearestLandmark returns the closest landmark within range, or null', () => {
  const marks = [
    { id: 'a', p: offsetOnSphere(ORIGIN, 0, 0) },
    { id: 'b', p: offsetOnSphere(ORIGIN, 100, 0) },
  ];
  assert.equal(nearestLandmark(offsetOnSphere(ORIGIN, 90, 0), marks, 30).id, 'b');
  assert.equal(nearestLandmark(offsetOnSphere(ORIGIN, 50, 0), marks, 30), null);
});

test('autopilot steers toward the target and reports arrival', () => {
  const car = facingNorth();
  const east = autopilotInput(car, offsetOnSphere(ORIGIN, 300, 0));
  assert.ok(east.steer < 0, 'target to the east while facing north should steer right (negative)');
  const west = autopilotInput(car, offsetOnSphere(ORIGIN, -300, 0));
  assert.ok(west.steer > 0, 'target to the west should steer left (positive)');
  assert.equal(east.arrived, false);
  assert.equal(autopilotInput(car, offsetOnSphere(ORIGIN, 0, 3)).arrived, true);
});

test('autopilot brakes when approaching the target too fast', () => {
  const fast = facingNorth({ speed: 55 });
  assert.equal(autopilotInput(fast, offsetOnSphere(ORIGIN, 0, 20)).throttle, -1);
  assert.equal(autopilotInput(facingNorth(), offsetOnSphere(ORIGIN, 0, 300)).throttle, 1);
});

const flyTo = (from, target, maxSeconds) => {
  let car = from;
  let maxAlt = 0;
  let everFlew = false;
  let seconds = 0;
  let arrived = false;
  while (seconds < maxSeconds && !arrived) {
    const ap = autopilotDriveInput(car, target);
    arrived = ap.arrived;
    car = stepCar(car, ap.input, 1 / 60);
    maxAlt = Math.max(maxAlt, car.alt);
    everFlew = everFlew || car.flying;
    seconds += 1 / 60;
  }
  // Let it settle after arrival (autopilot hands back control, no input).
  return { car: run(car, IDLE, 3), arrived, maxAlt, everFlew, seconds };
};

test('autopilot flies Metro Vancouver to Navi Mumbai at orbital altitude and lands there', () => {
  const vancouver = latLonToVec(49.6, -120.9);
  const mumbai = latLonToVec(19.2, 75.3);
  const trip = flyTo(createCarState(vancouver, headingVec(vancouver, 180)), mumbai, 90);
  assert.ok(trip.arrived, 'should arrive within 90 simulated seconds');
  assert.ok(trip.seconds < 45, `trip took ${trip.seconds.toFixed(1)}s`);
  assert.ok(trip.maxAlt > 400, `long hauls should climb high, max alt ${trip.maxAlt.toFixed(0)}`);
  assert.ok(arcDistance(trip.car.p, mumbai) < 40, `ended ${arcDistance(trip.car.p, mumbai).toFixed(1)} units away`);
  assert.equal(trip.car.alt, 0);
});

test('autopilot stays on the road for a short hop', () => {
  const start = facingNorth();
  const trip = flyTo(start, offsetOnSphere(ORIGIN, 40, 60), 30);
  assert.ok(trip.arrived);
  assert.equal(trip.everFlew, false);
});

test('autopilot descends from orbit to a nearby landing (the intro)', () => {
  const start = latLonToVec(44, -128);
  const target = latLonToVec(49.6, -120.9);
  const trip = flyTo({ ...createCarState(start, headingVec(start, 60)), alt: 1500, flying: true }, target, 60);
  assert.ok(trip.arrived);
  assert.ok(arcDistance(trip.car.p, target) < 40);
  assert.equal(trip.car.alt, 0);
});

test('autopilot picked while hovering high above the target still lands before it reports arrival', () => {
  const target = offsetOnSphere(ORIGIN, 0, 2);
  const high = facingNorth({ alt: 300, flying: true });
  assert.equal(autopilotDriveInput(high, target).arrived, false);
  const trip = flyTo(high, target, 30);
  assert.ok(trip.arrived);
  assert.equal(trip.car.alt, 0);
});
