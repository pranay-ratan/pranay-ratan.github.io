import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  TILT, DEFAULT_BASELINE, normalizeScreenAngle, readPose, calibrate, tiltToInput, tiltInput, smoothTilt,
  shouldAdoptScreenAngle, createTiltTracker, wheelView,
} from '../src/tilt.js';

// Sensor fixtures, worked out from the DeviceOrientation spec rather than from the code under test:
// beta > 0 lifts the device's top edge, gamma > 0 drops its right edge.
// Landscape with the device's right edge up (screen angle 90), screen leaning back 45 degrees.
const LAND_A = 90;
const landA = (wheelBeta = 0, gamma = -45) => ({ alpha: 0, beta: wheelBeta, gamma });
// The other landscape: the device's left edge up (screen angle 270).
const LAND_B = 270;
const landB = (wheelBeta = 0, gamma = 45) => ({ alpha: 0, beta: wheelBeta, gamma });
// Portrait, leaning back 45 degrees.
const portrait = (gamma = 0, beta = 45) => ({ alpha: 0, beta, gamma });

const baselineA = calibrate(readPose(landA(), LAND_A));
const near = (actual, expected, eps = 1e-6) => assert.ok(Math.abs(actual - expected) < eps, `${actual} is not close to ${expected}`);

test('normalizeScreenAngle maps window.orientation style values into [0, 360)', () => {
  assert.equal(normalizeScreenAngle(-90), 270);
  assert.equal(normalizeScreenAngle(90), 90);
  assert.equal(normalizeScreenAngle(360), 0);
  assert.equal(normalizeScreenAngle(undefined), 0);
  assert.equal(normalizeScreenAngle(NaN), 0);
});

test('readPose measures wheel roll and screen pitch in degrees', () => {
  const pose = readPose(landA(), LAND_A);
  near(pose.roll, 0);
  near(pose.pitch, 45);
  near(readPose(portrait(), 0).pitch, 45);
});

test('neutral pose gives zero steer and zero climb', () => {
  const out = tiltInput(landA(), LAND_A, baselineA);
  assert.equal(out.steer, 0);
  assert.equal(out.climb, 0);
});

test('turning the wheel left gives positive steer, right gives negative', () => {
  // In landscape A the screen's left side is the device's top edge, so a left turn drops it (beta < 0).
  assert.ok(tiltInput(landA(-15), LAND_A, baselineA).steer > 0);
  assert.ok(tiltInput(landA(15), LAND_A, baselineA).steer < 0);
});

test('both landscape orientations steer with the same sign', () => {
  const baselineB = calibrate(readPose(landB(), LAND_B));
  const leftA = tiltInput(landA(-15), LAND_A, baselineA);
  const leftB = tiltInput(landB(15), LAND_B, baselineB);
  assert.ok(leftA.steer > 0 && leftB.steer > 0);
  near(leftA.steer, leftB.steer);
  assert.ok(tiltInput(landB(-15), LAND_B, baselineB).steer < 0);
});

test('portrait steers the same way: left side down turns left', () => {
  const baseline = calibrate(readPose(portrait(), 0));
  assert.ok(tiltInput(portrait(-15), 0, baseline).steer > 0);
  assert.ok(tiltInput(portrait(15), 0, baseline).steer < 0);
});

test('steering saturates at about 35 degrees of wheel rotation and never exceeds 1', () => {
  assert.equal(TILT.steerFullDeg, 35);
  assert.equal(tiltToInput({ roll: 35, pitch: 45, planar: 0.7 }, DEFAULT_BASELINE).steer, 1);
  assert.equal(tiltToInput({ roll: -80, pitch: 45, planar: 0.7 }, DEFAULT_BASELINE).steer, -1);
  assert.equal(tiltInput(landA(-60), LAND_A, baselineA).steer, 1);
  const partial = tiltToInput({ roll: 20, pitch: 45, planar: 0.7 }, DEFAULT_BASELINE).steer;
  assert.ok(partial > 0 && partial < 1);
});

test('the response grows steadily with wheel angle', () => {
  const at = (roll) => tiltToInput({ roll, pitch: 45, planar: 0.7 }, DEFAULT_BASELINE).steer;
  assert.ok(at(10) < at(20) && at(20) < at(30) && at(30) < at(35));
  // The curve is gentler than linear around the centre, for fine control.
  assert.ok(at(10) < 10 / TILT.steerFullDeg);
});

test('a small dead zone ignores hand tremor around neutral', () => {
  assert.equal(tiltInput(landA(-1), LAND_A, baselineA).steer, 0);
  assert.equal(tiltInput(landA(1), LAND_A, baselineA).steer, 0);
  assert.equal(tiltToInput({ roll: TILT.steerDeadDeg, pitch: 45, planar: 0.7 }, DEFAULT_BASELINE).steer, 0);
  assert.equal(tiltToInput({ roll: 0, pitch: 45 + TILT.climbDeadDeg, planar: 0.7 }, DEFAULT_BASELINE).climb, 0);
});

test('tilting the top edge toward you climbs, away descends, and saturates', () => {
  // Leaning the screen further back (flatter) moves its top edge away from the driver.
  const away = tiltInput(landA(0, -25), LAND_A, baselineA);
  const toward = tiltInput(landA(0, -65), LAND_A, baselineA);
  assert.ok(away.climb < 0 && away.climb >= -1);
  assert.ok(toward.climb > 0 && toward.climb <= 1);
  assert.equal(away.steer, 0);
  assert.equal(tiltToInput({ roll: 0, pitch: 45 + TILT.climbFullDeg + 10, planar: 0.5 }, DEFAULT_BASELINE).climb, -1);
  assert.equal(tiltToInput({ roll: 0, pitch: 45 - TILT.climbFullDeg - 10, planar: 0.9 }, DEFAULT_BASELINE).climb, 1);
});

test('recalibrating makes the current pose the new neutral', () => {
  const held = landA(-10, -30);
  assert.ok(tiltInput(held, LAND_A, baselineA).steer > 0);
  assert.ok(tiltInput(held, LAND_A, baselineA).climb < 0);
  const recentred = calibrate(readPose(held, LAND_A));
  const out = tiltInput(held, LAND_A, recentred);
  assert.equal(out.steer, 0);
  assert.equal(out.climb, 0);
  // Returning to the old neutral now reads as a right turn and a descent.
  const back = tiltInput(landA(), LAND_A, recentred);
  assert.ok(back.steer < 0 && back.climb > 0);
});

test('calibrate limits the roll offset and falls back to a default pose', () => {
  assert.equal(calibrate(null), DEFAULT_BASELINE);
  assert.equal(calibrate({ roll: 80, pitch: 45, planar: 0.7 }).roll, TILT.maxBaselineRollDeg);
  assert.equal(calibrate({ roll: -80, pitch: 45, planar: 0.7 }).roll, -TILT.maxBaselineRollDeg);
});

test('NaN, null and missing sensor values are ignored safely', () => {
  const bad = [
    null, undefined, {}, { alpha: null, beta: null, gamma: null }, { alpha: 0, beta: NaN, gamma: 10 },
    { alpha: 0, beta: 10, gamma: undefined }, { alpha: 0, beta: Infinity, gamma: 0 }, { alpha: 0, beta: '12', gamma: 0 },
  ];
  for (const reading of bad) {
    assert.equal(readPose(reading, LAND_A), null);
    const out = tiltInput(reading, LAND_A, baselineA);
    assert.deepEqual({ steer: out.steer, climb: out.climb, valid: out.valid }, { steer: 0, climb: 0, valid: false });
  }
  // A missing compass heading (alpha) does not matter: only gravity is used.
  assert.ok(tiltInput({ alpha: null, beta: -15, gamma: -45 }, LAND_A, baselineA).steer > 0);
  // A bad screen angle or baseline does not produce NaN either.
  const odd = tiltInput(landA(-15), NaN, null);
  assert.ok(Number.isFinite(odd.steer) && Number.isFinite(odd.climb));
});

test('a phone lying flat has no wheel angle, so steering fades out', () => {
  assert.equal(readPose({ alpha: 0, beta: 0, gamma: 0 }, LAND_A).planar, 0);
  assert.equal(tiltInput({ alpha: 0, beta: 0, gamma: 0 }, LAND_A, baselineA).steer, 0);
  const nearlyFlat = tiltInput({ alpha: 0, beta: -8, gamma: -8 }, LAND_A, baselineA).steer;
  assert.ok(nearlyFlat >= 0 && nearlyFlat < 0.5);
});

test('tiltToInput reports the wheel angle for the on-screen yoke, clamped', () => {
  const out = tiltToInput({ roll: 20, pitch: 50, planar: 0.7 }, DEFAULT_BASELINE);
  near(out.wheel, 20);
  near(out.lean, 5);
  assert.equal(tiltToInput({ roll: 170, pitch: 45, planar: 0.7 }, DEFAULT_BASELINE).wheel, TILT.maxWheelDeg);
});

test('smoothTilt eases toward the target without overshooting', () => {
  const prev = { steer: 0, climb: 0, wheel: 0, lean: 0 };
  const target = { steer: 1, climb: -1, wheel: 35, lean: -20 };
  const next = smoothTilt(prev, target, 1 / 60);
  assert.ok(next.steer > 0 && next.steer < 1);
  assert.ok(next.climb < 0 && next.climb > -1);
  assert.ok(next.wheel > 0 && next.wheel < 35);
  assert.deepEqual(prev, { steer: 0, climb: 0, wheel: 0, lean: 0 }, 'input is not mutated');
  let s = prev;
  for (let i = 0; i < 120; i += 1) s = smoothTilt(s, target, 1 / 60);
  near(s.steer, 1, 1e-3);
  near(s.climb, -1, 1e-3);
});

test('smoothTilt is frame-rate independent and safe with bad time steps', () => {
  const prev = { steer: 0, climb: 0, wheel: 0, lean: 0 };
  const target = { steer: 1, climb: 0, wheel: 35, lean: 0 };
  const oneStep = smoothTilt(prev, target, 2 / 60);
  const twoSteps = smoothTilt(smoothTilt(prev, target, 1 / 60), target, 1 / 60);
  near(oneStep.steer, twoSteps.steer, 1e-9);
  assert.deepEqual(smoothTilt(prev, target, 0), prev);
  assert.deepEqual(smoothTilt(prev, target, NaN), prev);
  assert.deepEqual(smoothTilt(prev, target, -1), prev);
  assert.equal(smoothTilt(prev, target, 100).steer, 1);
});

test('shouldAdoptScreenAngle tells a real re-orientation from the screen flipping mid-turn', () => {
  // The driver turned the phone from portrait to landscape: in the new frame the wheel is level.
  assert.equal(shouldAdoptScreenAngle(landA(), LAND_A, DEFAULT_BASELINE), true);
  // A hard right turn in landscape A made the browser rotate the page to portrait: keep the old frame.
  assert.equal(shouldAdoptScreenAngle(landA(55), 0, DEFAULT_BASELINE), false);
  assert.equal(shouldAdoptScreenAngle(null, LAND_A, DEFAULT_BASELINE), false);
});

test('createTiltTracker calibrates on the first reading, then steers around it', () => {
  const tracker = createTiltTracker();
  assert.equal(tracker.hasSignal, false);
  assert.equal(tracker.update(landA(-10), LAND_A, 0), true);
  assert.equal(tracker.hasSignal, true);
  assert.equal(tracker.output.steer, 0, 'the first pose is neutral');
  for (let t = 16; t < 1000; t += 16) tracker.update(landA(-30), LAND_A, t);
  assert.ok(tracker.output.steer > 0.3);
  // 14 degrees of wheel at calibration, 39 now: 25 degrees of turn.
  assert.ok(tracker.output.wheel > 24 && tracker.output.wheel < 26);
});

test('createTiltTracker ignores bad readings and recentres on request', () => {
  const tracker = createTiltTracker();
  assert.equal(tracker.update({ beta: null, gamma: null }, LAND_A, 0), false);
  assert.equal(tracker.hasSignal, false);
  tracker.update(landA(), LAND_A, 0);
  for (let t = 16; t < 1000; t += 16) tracker.update(landA(-15), LAND_A, t);
  const before = tracker.output.steer;
  assert.ok(before > 0);
  assert.equal(tracker.update({ beta: NaN, gamma: 3 }, LAND_A, 1000), false);
  assert.equal(tracker.output.steer, before);
  tracker.recenter(LAND_A);
  assert.equal(tracker.output.steer, 0);
  for (let t = 1016; t < 2000; t += 16) tracker.update(landA(-15), LAND_A, t);
  assert.equal(tracker.output.steer, 0, 'the held pose is the new neutral');
});

test('createTiltTracker keeps its screen frame when the page flips mid-turn, and follows a real re-orientation', () => {
  const tracker = createTiltTracker();
  tracker.update(landA(), LAND_A, 0);
  // A hard right turn; the browser rotates the page to portrait (angle 0) part way through.
  for (let t = 16; t < 1000; t += 16) tracker.update(landA(55), 0, t);
  assert.ok(tracker.output.steer < -0.9, 'still a right turn');
  // The driver now holds the phone upright in portrait: the wheel reads level there, so that frame is adopted.
  for (let t = 1000; t < 2000; t += 16) tracker.update(portrait(), 0, t);
  assert.ok(Math.abs(tracker.output.steer) < 0.01);
  for (let t = 2000; t < 3000; t += 16) tracker.update(portrait(-15), 0, t);
  assert.ok(tracker.output.steer > 0);
});

test('wheelView formats the yoke rotation, horizon offset and a short label', () => {
  assert.deepEqual(wheelView({ wheel: 0.2, lean: 0 }), { wheel: '0.20deg', lean: '0.0px', label: 'Centre' });
  assert.equal(wheelView({ wheel: 12.4, lean: 0 }).label, 'L 12°');
  assert.equal(wheelView({ wheel: -33.6, lean: 0 }).label, 'R 34°');
  assert.equal(wheelView({ wheel: 0, lean: 500 }).lean, wheelView({ wheel: 0, lean: TILT.climbFullDeg }).lean);
  assert.equal(wheelView({ wheel: NaN, lean: undefined }).label, 'Centre');
});
