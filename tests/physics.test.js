import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createCarState, stepCar, resolveCollisions, nearestLandmark, autopilotInput, autopilotDriveInput, roofAhead, clearRoofs, groundUnder,
  speedScale, LIMITS,
} from '../src/physics.js';
import {
  latLonToVec, vecToLatLon, headingVec, arcDistance, signedAngle, offsetOnSphere, sphereToLocal, directionTo, vec,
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

test('autopilot brakes when approaching the target too fast, harder the faster it is going', () => {
  const near = offsetOnSphere(ORIGIN, 0, 40);
  const fast = autopilotInput(facingNorth({ speed: 55 }), near).throttle;
  const brisk = autopilotInput(facingNorth({ speed: 45 }), near).throttle;
  assert.ok(fast < -0.5, `expected firm braking at 55, got ${fast}`);
  assert.ok(brisk < 0 && brisk > fast, `expected gentler braking at 45 (${brisk}) than at 55 (${fast})`);
  assert.ok(autopilotInput(facingNorth(), offsetOnSphere(ORIGIN, 0, 300)).throttle > 0);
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

// ---- Analog input contract (used by the autopilot; keyboard and touch keep the digital fields) ----

const climbUnit = (alt) => LIMITS.climbRate + alt * LIMITS.climbGain;
const DT = 1 / 60;

test('stepCar records the vertical speed it applied as vAlt', () => {
  const grounded = stepCar(facingNorth(), IDLE, DT);
  const climbing = stepCar(facingNorth({ flying: true }), { ...IDLE, up: true }, DT);
  assert.equal(grounded.vAlt, 0);
  assert.ok(Math.abs(climbing.vAlt - LIMITS.climbRate) < 1e-9, `vAlt=${climbing.vAlt}`);
});

test('analog climb settles at a fraction of the full climb rate and overrides the up/down keys', () => {
  const start = facingNorth({ alt: 100, flying: true });
  const s = run(start, { ...IDLE, climb: 0.5, down: true }, 2);
  assert.ok(s.alt > start.alt, `should have climbed, alt=${s.alt}`);
  assert.ok(Math.abs(s.vAlt / climbUnit(s.alt) - 0.5) < 0.02, `settled at ${(s.vAlt / climbUnit(s.alt)).toFixed(3)} of full rate`);
});

test('analog climb ramps in so vertical speed never jumps, while the up key stays instant', () => {
  const start = facingNorth({ alt: 100, flying: true });
  const analog = stepCar(start, { ...IDLE, climb: 1 }, DT);
  const key = stepCar(start, { ...IDLE, up: true }, DT);
  assert.ok(analog.vAlt > 0, 'analog climb should start rising straight away');
  assert.ok(analog.vAlt <= LIMITS.climbSlew * DT * climbUnit(100) + 1e-9, `first-frame vAlt=${analog.vAlt}`);
  assert.ok(Math.abs(key.vAlt - climbUnit(100)) < 1e-9, 'keyboard climb is unchanged: full rate at once');
});

test('analog accel brakes in proportion and holds speed at zero, leaving the throttle pedal unchanged', () => {
  const moving = facingNorth({ speed: 40 });
  const halfBrake = stepCar(moving, { ...IDLE, accel: -0.5 }, 0.1);
  const hold = stepCar(moving, { ...IDLE, accel: 0 }, 0.1);
  const launch = stepCar(facingNorth(), { ...IDLE, accel: 0.5 }, 0.1);
  const pedalBrake = stepCar(moving, { ...IDLE, throttle: -0.5 }, 0.1);
  const pedalCoast = stepCar(moving, IDLE, 0.1);
  assert.ok(Math.abs(halfBrake.speed - (40 - 0.5 * LIMITS.brake * 0.1)) < 1e-9, `half brake -> ${halfBrake.speed}`);
  assert.equal(hold.speed, 40);
  assert.ok(Math.abs(launch.speed - 0.5 * LIMITS.accel * 0.1) < 1e-9, `half accel -> ${launch.speed}`);
  assert.ok(Math.abs(pedalBrake.speed - (40 - LIMITS.brake * 0.1)) < 1e-9, 'a pulled-back stick still brakes fully');
  assert.ok(pedalCoast.speed < 40, 'a released pedal still coasts down');
});

test('analog accel can reverse from rest and brings a reversing car back to a stop', () => {
  const reversing = stepCar(facingNorth(), { ...IDLE, accel: -1 }, 0.1);
  const stopped = run(facingNorth({ speed: -10 }), { ...IDLE, accel: 1 }, 0.5);
  const capped = run(facingNorth({ speed: 80 }), { ...IDLE, accel: 0 }, 5);
  assert.ok(Math.abs(reversing.speed + LIMITS.accel * 0.1) < 1e-9, `reverse speed ${reversing.speed}`);
  assert.ok(stopped.speed >= 0, `should have stopped reversing, speed ${stopped.speed}`);
  assert.ok(Math.abs(capped.speed - LIMITS.maxSpeed) < 0.1, `overspeed should bleed to the cap, speed ${capped.speed}`);
});

test('autopilot never mutates the car state it is given', () => {
  const frozen = Object.freeze({ ...facingNorth({ alt: 50, flying: true, speed: 80 }), p: Object.freeze([...ORIGIN]), f: Object.freeze(headingVec(ORIGIN, 0)) });
  const ap = autopilotDriveInput(frozen, offsetOnSphere(ORIGIN, 300, 400));
  assert.equal(ap.arrived, false);
  assert.equal(frozen.speed, 80);
});

// ---- Autopilot flight profile: simulate whole trips frame by frame and measure how smooth they are ----
// Rates are normalised the way the chase camera sees them: speed by speedScale(alt), climb by the full
// climb rate at that altitude (so 1 = flat out up, -1 = flat out down).

const traceTrip = (from, target, maxSeconds, env, dt = DT) => {
  let car = from;
  let arrived = false;
  const frames = [];
  while (frames.length * dt < maxSeconds && !arrived) {
    const ap = autopilotDriveInput(car, target);
    arrived = ap.arrived;
    if (arrived) break;
    const next = stepCar(car, ap.input, dt, env);
    const moved = Math.abs(next.speed) > 1e-9 ? directionTo(car.p, next.p) : null;
    const course = moved && next.speed < 0 ? vec.scale(moved, -1) : moved;
    frames.push({
      alt: next.alt,
      speed: next.speed,
      flying: next.flying,
      distance: arcDistance(next.p, target),
      accel: (next.speed - car.speed) / dt / speedScale(next.alt),
      climb: (next.alt - car.alt) / dt / climbUnit(car.alt),
      sink: (car.alt - next.alt) / dt,
      yawRate: course ? signedAngle(car.f, course, car.p) / dt : 0,
    });
    car = next;
  }
  return { arrivedCar: car, settled: run(car, IDLE, 3, dt, env), frames, arrived, seconds: frames.length * dt };
};

const column = (frames, key) => frames.map((frame) => frame[key]);
/** Largest frame-to-frame change. Every trip here starts at rest, so the series is taken to start from 0. */
const largestStep = (values) => values.reduce((worst, v, i) => Math.max(worst, Math.abs(v - (i === 0 ? 0 : values[i - 1]))), 0);
const largest = (values) => values.reduce((worst, v) => Math.max(worst, Math.abs(v)), 0);
/** How many times a signal flips direction, ignoring anything inside the deadband. */
const reversals = (values, deadband) => {
  let previous = 0;
  let count = 0;
  for (const v of values) {
    const sign = v > deadband ? 1 : v < -deadband ? -1 : 0;
    if (sign !== 0 && previous !== 0 && sign !== previous) count += 1;
    if (sign !== 0) previous = sign;
  }
  return count;
};
/** The frame where the car first sits on the ground for good, or -1 if it never left it. */
const touchdownIndex = (frames, floor) => frames.findIndex(
  (frame, i) => i > 0 && frames[i - 1].alt > floor && frames.slice(i).every((later) => later.alt === floor),
);

const SMOOTH = Object.freeze({
  accel: 60,           // normalised units/s^2: never beyond what the car itself can do
  jerkPerFrame: 10,    // largest frame-to-frame change in normalised acceleration, launch included
  climbPerFrame: 0.05, // largest frame-to-frame change in normalised climb rate while airborne
  yawPerFrame: 0.2,    // rad/s per frame
  accelReversals: 2,   // speed up, slow down (plus one correction at most)
  climbReversals: 1,   // up, then down
  yawReversals: 1,
  touchdownSink: 4,    // units/s over the last quarter second before the wheels touch (or reach the water)
  touchdownSpeed: 10,
  touchdownRange: 10,
  handoverSpeed: 2,    // speed when the autopilot reports arrival
  finalDistance: 10,
});
const TOUCHDOWN_WINDOW = 15;

const assertSmoothTrip = (trip, target, maxSeconds, floor = 0) => {
  const { frames } = trip;
  assert.ok(trip.arrived, `should arrive within ${maxSeconds}s`);
  assert.ok(trip.seconds < maxSeconds, `trip took ${trip.seconds.toFixed(1)}s`);

  const touchdown = touchdownIndex(frames, floor);
  const accel = column(frames, 'accel');
  const climb = column(frames, 'climb');
  const yaw = column(frames, 'yawRate');
  // Meeting the ground stops the descent in one frame by definition; that contact is judged below.
  const airborneClimb = touchdown > 0 ? climb.slice(0, touchdown) : climb;
  assert.ok(largest(accel) <= SMOOTH.accel, `peak acceleration ${largest(accel).toFixed(1)}`);
  assert.ok(largestStep(accel) <= SMOOTH.jerkPerFrame, `acceleration jumped by ${largestStep(accel).toFixed(1)} in one frame`);
  assert.ok(largestStep(airborneClimb) <= SMOOTH.climbPerFrame, `climb rate jumped by ${largestStep(airborneClimb).toFixed(3)} in one frame`);
  assert.ok(largestStep(yaw) <= SMOOTH.yawPerFrame, `yaw rate jumped by ${largestStep(yaw).toFixed(3)} in one frame`);
  assert.ok(reversals(accel, 1) <= SMOOTH.accelReversals, `acceleration reversed ${reversals(accel, 1)} times`);
  assert.ok(reversals(climb, 0.01) <= SMOOTH.climbReversals, `vertical speed reversed ${reversals(climb, 0.01)} times`);
  assert.ok(reversals(yaw, 0.02) <= SMOOTH.yawReversals, `heading rate reversed ${reversals(yaw, 0.02)} times`);

  if (largest(column(frames, 'alt')) > floor) {
    assert.ok(touchdown > 0, 'a trip that flew should touch down before it reports arrival');
    const finalApproach = frames.slice(Math.max(0, touchdown - TOUCHDOWN_WINDOW), touchdown + 1);
    const sink = Math.max(...column(finalApproach, 'sink'));
    assert.ok(sink <= SMOOTH.touchdownSink, `sank at ${sink.toFixed(1)} units/s into the ground`);
    assert.ok(frames[touchdown].speed <= SMOOTH.touchdownSpeed, `touched down at ${frames[touchdown].speed.toFixed(1)} units/s`);
    assert.ok(frames[touchdown].distance <= SMOOTH.touchdownRange, `touched down ${frames[touchdown].distance.toFixed(1)} units out`);
  }

  // Arrival is only reported once the car is down, out of flight mode and nearly stopped.
  assert.equal(trip.arrivedCar.alt, floor);
  assert.equal(trip.arrivedCar.flying, false);
  assert.ok(Math.abs(trip.arrivedCar.speed) <= SMOOTH.handoverSpeed, `handed back at ${trip.arrivedCar.speed.toFixed(1)} units/s`);
  const finalDistance = arcDistance(trip.settled.p, target);
  assert.ok(finalDistance < SMOOTH.finalDistance, `ended ${finalDistance.toFixed(1)} units away`);
  assert.equal(trip.settled.alt, floor);
  assert.equal(trip.settled.speed, 0);
};

const VANCOUVER = latLonToVec(49.6, -120.9);
const MUMBAI = latLonToVec(19.2, 75.3);
const SHORT_HOP = offsetOnSphere(ORIGIN, 36, 48);
const MEDIUM_HOP = offsetOnSphere(ORIGIN, 480, 640);
const peakAltitude = (trip) => largest(column(trip.frames, 'alt'));

test('autopilot short hop (60 units) drives smoothly and stops at the target', () => {
  const trip = traceTrip(facingNorth(), SHORT_HOP, 15);
  assertSmoothTrip(trip, SHORT_HOP, 15);
  assert.equal(peakAltitude(trip), 0);
});

test('autopilot medium trip (800 units) takes off, glides down and lands smoothly', () => {
  const trip = traceTrip(facingNorth(), MEDIUM_HOP, 25);
  assertSmoothTrip(trip, MEDIUM_HOP, 25);
  assert.ok(peakAltitude(trip) > 60, `peak altitude ${peakAltitude(trip).toFixed(0)}`);
});

test('autopilot long haul Vancouver to Mumbai is smooth from takeoff to touchdown', () => {
  const trip = traceTrip(createCarState(VANCOUVER, headingVec(VANCOUVER, 180)), MUMBAI, 60);
  assertSmoothTrip(trip, MUMBAI, 60);
  assert.ok(peakAltitude(trip) > 400, `peak altitude ${peakAltitude(trip).toFixed(0)}`);
});

test('autopilot started at altitude 1500 descends smoothly to a nearby landing', () => {
  const start = latLonToVec(44, -128);
  const from = { ...createCarState(start, headingVec(start, 60)), alt: 1500, flying: true };
  const trip = traceTrip(from, VANCOUVER, 30);
  assertSmoothTrip(trip, VANCOUVER, 30);
  assert.equal(reversals(column(trip.frames, 'climb'), 0.01), 0, 'should only ever descend');
});

test('autopilot cruise altitude grows with the length of the trip', () => {
  const hop = peakAltitude(traceTrip(facingNorth(), offsetOnSphere(ORIGIN, 0, 150), 20));
  const medium = peakAltitude(traceTrip(facingNorth(), MEDIUM_HOP, 25));
  const long = peakAltitude(traceTrip(createCarState(VANCOUVER, headingVec(VANCOUVER, 180)), MUMBAI, 60));
  assert.ok(hop > 5 && hop < medium && medium < long, `peaks: ${hop.toFixed(0)}, ${medium.toFixed(0)}, ${long.toFixed(0)}`);
});

test('autopilot stays in flight until it is just above the ground instead of free-falling', () => {
  const trip = traceTrip(facingNorth(), MEDIUM_HOP, 25);
  const droppedOutOfFlight = trip.frames.filter((frame) => !frame.flying && frame.alt > 0.5);
  assert.equal(droppedOutOfFlight.length, 0);
});

test('autopilot lands on a raised floor (water) and still reports arrival', () => {
  const env = { floor: 1 };
  const trip = traceTrip(facingNorth({ alt: 1 }), MEDIUM_HOP, 25, env);
  assertSmoothTrip(trip, MEDIUM_HOP, 25, env.floor);
});

test('autopilot that cannot line up in time stops beside the target instead of circling it', () => {
  const abeam = offsetOnSphere(ORIGIN, 15, 0);
  const trip = traceTrip(facingNorth(), abeam, 10);
  assert.ok(trip.arrived, 'should settle within 10 seconds');
  assert.ok(arcDistance(trip.settled.p, abeam) < LIMITS.arriveDistance);
  assert.ok(reversals(column(trip.frames, 'yawRate'), 0.02) <= 1);
});

test('autopilot flies the same smooth trip at 30 and 120 frames per second', () => {
  for (const fps of [30, 120]) {
    const trip = traceTrip(facingNorth(), MEDIUM_HOP, 25, undefined, 1 / fps);
    assert.ok(trip.arrived, `should arrive at ${fps} fps`);
    assert.ok(Math.abs(trip.seconds - 8.1) < 0.5, `took ${trip.seconds.toFixed(2)}s at ${fps} fps`);
    assert.ok(reversals(column(trip.frames, 'accel'), 1) <= SMOOTH.accelReversals, `acceleration flip-flopped at ${fps} fps`);
    assert.ok(reversals(column(trip.frames, 'climb'), 0.01) <= SMOOTH.climbReversals, `climb flip-flopped at ${fps} fps`);
    assert.ok(arcDistance(trip.settled.p, MEDIUM_HOP) < SMOOTH.finalDistance);
    assert.equal(trip.settled.alt, 0);
  }
});

test('roofAhead finds the tallest building on the path, and only on the path', () => {
  const district = { origin: ORIGIN, radius: 300, boxes: [
    { minE: -8, maxE: 8, minN: 60, maxN: 76, height: 80 },
    { minE: -8, maxE: 8, minN: 30, maxN: 40, height: 20 },
    { minE: 40, maxE: 56, minN: 60, maxN: 76, height: 200 },
  ] };
  const car = facingNorth({ alt: 20, flying: true });
  assert.equal(roofAhead(car, [district], 100), 80);
  assert.equal(roofAhead(car, [district], 45), 20);
  assert.equal(roofAhead({ ...car, f: headingVec(ORIGIN, 180) }, [district], 100), 0);
});

test('clearing a tower on the way in never touches it and still lands promptly', () => {
  const target = offsetOnSphere(ORIGIN, 0, 1400);
  const district = { origin: target, radius: 300, boxes: [{ minE: -9, maxE: 9, minN: -75, maxN: -57, height: 95 }] };
  let car = facingNorth();
  let hits = 0;
  let seconds = 0;
  let peak = 0;
  for (let arrived = false; !arrived && seconds < 60; seconds += 1 / 60) {
    const ap = autopilotDriveInput(car, target);
    arrived = ap.arrived;
    const stepped = stepCar(car, clearRoofs(car, ap, [district]), 1 / 60);
    car = resolveCollisions(stepped, district);
    if (car !== stepped) hits += 1;
    if (seconds > 8) peak = Math.max(peak, car.alt);
  }
  assert.equal(hits, 0);
  assert.ok(seconds < 30, `took ${seconds.toFixed(1)}s`);
  assert.equal(car.alt, 0);
  assert.ok(peak < 260, `peak ${peak.toFixed(0)}`);
});

const slopeDistrict = (rise) => ({ origin: DISTRICT.origin, radius: 300, boxes: [], ground: (_, n) => Math.max(0, (n - 20) * rise) });

function driveNorth(district, seconds) {
  let car = inDistrict(0, 0);
  for (let t = 0; t < seconds; t += 1 / 60) {
    car = resolveCollisions(stepCar(car, { ...IDLE, throttle: 1 }, 1 / 60, { floor: groundUnder(car.p, [district]) }), district);
    assert.ok(car.alt >= groundUnder(car.p, [district]) - 1e-6, 'the car is never inside the slope');
  }
  return { car, n: sphereToLocal(district.origin, car.p)[1] };
}

test('the car drives up a gentle slope', () => {
  const { car, n } = driveNorth(slopeDistrict(0.3), 4);
  assert.ok(n > 60 && car.alt > 10, `n=${n} alt=${car.alt}`);
});

test('a steep face stops the car near its foot', () => {
  const { car, n } = driveNorth(slopeDistrict(2), 6);
  assert.ok(n < 23 && car.alt < 6, `n=${n} alt=${car.alt}`);
});

test('roofAhead sees slopes as well as buildings', () => {
  assert.ok(roofAhead(inDistrict(0, 0, { flying: true }), [slopeDistrict(1)], 100) > 70);
});
