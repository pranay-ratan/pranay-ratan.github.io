// The boarding scene: Pranay walks up along the driver's side while the door lifts, steps in over
// the sill, ducks under the roof rail, sits, takes the wheel, and the door comes down. Also the
// camera move that films it. Everything is in the car's own coordinates (metres, +x = driver's
// side, +z = forward) and is a pure function of time, so any moment can be frozen and inspected.
import * as THREE from 'three';
import { createFigure, BODY } from './driver-figure.js';
import { CABIN } from './car-cabin.js';

export const BOARDING_SECONDS = 6.4;

const WALK = Object.freeze({ from: [1.95, -3.05], to: [1.3, -0.3], seconds: 2.5, step: 0.62, cruise: 0.7 });
const DOOR_OPEN = Object.freeze([0.15, 1.45]);
const ENTER_AT = 2.6;
const DOOR_CLOSE = Object.freeze([4.6, 5.5]);

const STANCE = 0.6; // share of a stride a foot spends on the ground
const FOOT_SPACING = 0.085;
const BALL_OF_FOOT = 0.13; // ahead of the ankle
const TOE_OFF_PITCH = 0.75;
const HEEL_STRIKE_PITCH = -0.35;
const LEG_POLE = Object.freeze([0.12, 0.25, 1]); // knees point forward and a little out
const ARM_POLE = Object.freeze([0.6, -0.5, -1]); // elbows point down, back and out
const FLOOR_ANKLE = CABIN.floorY + BODY.ankleHeight;

const clamp01 = (v) => Math.min(1, Math.max(0, v));
const smooth = (v) => { const t = clamp01(v); return t * t * (3 - 2 * t); };
const ramp = (t, [a, b]) => smooth((t - a) / (b - a));
const mix = (a, b, t) => (Array.isArray(a) ? a.map((v, i) => v + (b[i] - v) * t) : a + (b - a) * t);

/** Value of a keyframed track [[time, value], ...] at t, easing from key to key. */
function track(keys, t) {
  if (t <= keys[0][0]) return keys[0][1];
  const next = keys.findIndex(([time]) => time >= t);
  if (next === -1) return keys[keys.length - 1][1];
  const [t0, a] = keys[next - 1];
  const [t1, b] = keys[next];
  return mix(a, b, smooth((t - t0) / (t1 - t0)));
}

/** A smooth curve through keys [[time, numbers[]], ...] that flows through the middle keys and rests at both ends. */
function spline(keys, t) {
  const last = keys.length - 1;
  if (t <= keys[0][0]) return keys[0][1];
  if (t >= keys[last][0]) return keys[last][1];
  const i = keys.findIndex(([time]) => time > t) - 1;
  const [t0, p0] = keys[i];
  const [t1, p1] = keys[i + 1];
  const h = t1 - t0;
  const u = (t - t0) / h;
  const slope = (k, n) => (k <= 0 || k >= last ? 0 : (keys[k + 1][1][n] - keys[k - 1][1][n]) / (keys[k + 1][0] - keys[k - 1][0]));
  const u2 = u * u;
  const u3 = u2 * u;
  return p0.map((v, n) => (2 * u3 - 3 * u2 + 1) * v + (u3 - 2 * u2 + u) * h * slope(i, n)
    + (-2 * u3 + 3 * u2) * p1[n] + (u3 - u2) * h * slope(i + 1, n));
}

// --- The walk -------------------------------------------------------------------------------

const walkVector = [WALK.to[0] - WALK.from[0], WALK.to[1] - WALK.from[1]];
const WALK_LENGTH = Math.hypot(...walkVector);
const WALK_DIR = walkVector.map((v) => v / WALK_LENGTH);
const WALK_YAW = Math.atan2(WALK_DIR[0], WALK_DIR[1]);

/** Point on the walking line `along` metres from its start, `left` metres to his left, at height y. */
const onPath = (along, left, y) => [
  WALK.from[0] + WALK_DIR[0] * along + WALK_DIR[1] * left,
  y,
  WALK.from[1] + WALK_DIR[1] * along - WALK_DIR[0] * left,
];

/** Distance walked by time t: a steady pace, then slowing to a stop at the door. */
function distanceWalked(t) {
  const u = clamp01(t / WALK.seconds);
  const pace = 1 / (WALK.cruise + (1 - WALK.cruise) / 2);
  const eased = u < WALK.cruise ? u * pace : 1 - (pace / (2 * (1 - WALK.cruise))) * (1 - u) ** 2;
  return WALK_LENGTH * eased;
}

/** Ankle position and foot pitch while the foot rolls from flat onto its toes (0 = flat, 1 = pushing off). */
function toeOff(plantedAt, side, amount) {
  const pitch = TOE_OFF_PITCH * amount * amount;
  const rise = BODY.ankleHeight * Math.cos(pitch) + BALL_OF_FOOT * Math.sin(pitch);
  const reach = BODY.ankleHeight * Math.sin(pitch) - BALL_OF_FOOT * Math.cos(pitch);
  return { pos: onPath(plantedAt + BALL_OF_FOOT + reach, side * FOOT_SPACING, rise), pitch };
}

/** One foot of the walk cycle: planted while the body passes over it, then swung through to the next step. */
function walkingFoot(distance, index) {
  const side = index === 0 ? 1 : -1;
  const stride = WALK.step * 2;
  const cycle = (distance - WALK.step * index + STANCE * WALK.step) / stride;
  const phase = cycle - Math.floor(cycle);
  const planted = Math.min(WALK_LENGTH, WALK.step * (2 * Math.floor(cycle) + index));
  const landing = Math.min(WALK_LENGTH, planted + stride);
  if (phase < STANCE) {
    const u = phase / STANCE;
    if (u > 0.7) return { ...toeOff(planted, side, (u - 0.7) / 0.3), phase };
    const strike = Math.max(0, 1 - u / 0.15);
    return { pos: onPath(planted, side * FOOT_SPACING, BODY.ankleHeight + 0.02 * strike), pitch: HEEL_STRIKE_PITCH * strike, phase };
  }
  const w = (phase - STANCE) / (1 - STANCE);
  const lift = toeOff(planted, side, 1);
  const land = onPath(landing, side * FOOT_SPACING, BODY.ankleHeight + 0.02);
  const pos = mix(lift.pos, land, smooth(w));
  return { pos: [pos[0], pos[1] + 0.05 * Math.sin(Math.PI * w), pos[2]], pitch: mix(TOE_OFF_PITCH, HEEL_STRIKE_PITCH, smooth(w)), phase };
}

const STAND = Object.freeze({
  pelvis: [WALK.to[0], BODY.hipHeight - 0.005, WALK.to[1]],
  feet: [1, -1].map((side) => onPath(WALK_LENGTH, side * BODY.hipHalfWidth, BODY.ankleHeight)),
});

function walkPose(t) {
  const distance = distanceWalked(t);
  const settle = ramp(t, [WALK.seconds - 0.35, WALK.seconds + 0.05]); // gait fades into standing still
  const gait = 1 - settle;
  const feet = [0, 1].map((i) => {
    const foot = walkingFoot(distance, i);
    return { pos: mix(foot.pos, STAND.feet[i], settle), pitch: foot.pitch * gait, yaw: WALK_YAW, phase: foot.phase };
  });
  const beat = (distance / WALK.step) * Math.PI * 2;
  const bob = -0.03 - 0.016 * (1 - Math.cos(beat));
  const pelvis = mix(onPath(distance, 0.012 * Math.cos(beat / 2) * gait, BODY.hipHeight + bob), STAND.pelvis, settle);
  const legSwing = Math.cos(feet[0].phase * Math.PI * 2) * gait; // +1 when his left foot lands in front
  return {
    pelvis,
    yaw: WALK_YAW,
    pitch: 0.05 * gait,
    roll: 0,
    spine: 0.03 * gait,
    twist: 0.09 * legSwing,
    headPitch: 0,
    headYaw: 0,
    feet,
    arms: [1, -1].map((side) => ({
      swing: 0.45 * side * legSwing,
      spread: 0.1,
      bend: 0.15 + 0.14 * gait + 0.25 * Math.max(0, -side * legSwing),
    })),
    reach: 0,
  };
}

// --- Getting in -----------------------------------------------------------------------------
// Times are seconds after ENTER_AT. Right foot over the sill, hips down and across, left foot in.

const [SEAT_X, SEAT_Y, SEAT_Z] = CABIN.hip;
const ENTER = Object.freeze({
  pelvis: [[0, STAND.pelvis], [0.5, [1.06, 0.8, -0.27]], [1.0, [0.56, 0.4, -0.3]], [1.35, [SEAT_X, SEAT_Y, SEAT_Z]]],
  yaw: [[0, WALK_YAW], [0.5, -0.45], [1.05, -0.2], [1.5, 0]],
  pitch: [[0, 0], [0.5, 0.42], [1.0, 0.12], [1.55, -CABIN.recline]],
  roll: [[0, 0], [0.5, 0.2], [1.0, 0.12], [1.4, 0]],
  spine: [[0, 0], [0.5, 0.34], [1.1, 0.3], [1.65, 0]],
  headPitch: [[0, 0], [0.45, 0.35], [1.25, 0.4], [1.8, 0.34]],
  headYaw: [[0, 0], [0.3, -0.6], [1.0, -0.25], [1.5, 0]],
  feet: [
    {
      pos: [[0.8, STAND.feet[0]], [1.12, [1.02, 0.46, -0.12]], [1.5, [SEAT_X + 0.12, FLOOR_ANKLE, CABIN.pedalZ - 0.04]]],
      pitch: [[0.6, 0], [0.85, 0.5], [1.12, 0.3], [1.5, -0.35]],
      yaw: [[0.8, WALK_YAW], [1.2, 0]],
    },
    {
      pos: [[0, STAND.feet[1]], [0.28, [0.99, 0.44, -0.12]], [0.55, [0.6, FLOOR_ANKLE, 0.1]], [1.0, [0.6, FLOOR_ANKLE, 0.1]], [1.5, [SEAT_X - 0.09, FLOOR_ANKLE, CABIN.pedalZ]]],
      pitch: [[0, 0], [0.25, 0.5], [0.55, 0], [1.0, 0], [1.5, -0.45]],
      yaw: [[0, WALK_YAW], [0.5, 0]],
    },
  ],
  arms: [
    { swing: [[0, 0], [0.6, -0.25], [1.4, -0.9]], spread: [[0, 0.1], [1.4, 0.15]], bend: [[0, 0.15], [0.6, 0.5], [1.4, 0.6]] },
    { swing: [[0, 0], [0.45, -0.7], [1.0, -0.5], [1.4, -0.9]], spread: [[0, 0.1], [0.5, 0.25], [1.4, 0.15]], bend: [[0, 0.15], [0.45, 0.7], [1.4, 0.6]] },
  ],
  reach: [[1.2, 0], [1.8, 1]],
});

function enterPose(e) {
  const sample = (channels) => Object.fromEntries(Object.entries(channels).map(([name, keys]) => [name, track(keys, e)]));
  return {
    pelvis: spline(ENTER.pelvis, e),
    ...sample({ yaw: ENTER.yaw, pitch: ENTER.pitch, roll: ENTER.roll, spine: ENTER.spine, headPitch: ENTER.headPitch, headYaw: ENTER.headYaw, reach: ENTER.reach }),
    twist: 0,
    feet: ENTER.feet.map(sample),
    arms: ENTER.arms.map(sample),
  };
}

/** Where each wrist goes to hold the wheel at ten-and-two (his left hand first). */
const WHEEL_GRIPS = [1, -1].map((side) => {
  const [x, y, z] = CABIN.wheel;
  const across = CABIN.wheelRadius * Math.cos(0.4) * side;
  const upRim = CABIN.wheelRadius * Math.sin(0.4);
  return [x + across, y + upRim * Math.cos(CABIN.wheelTilt) - 0.02, z + upRim * Math.sin(CABIN.wheelTilt) - 0.075];
});

// --- Posing the skeleton --------------------------------------------------------------------

const scratch = {
  toParent: new THREE.Matrix4(), basis: new THREE.Matrix4(), parentTurn: new THREE.Quaternion(), turn: new THREE.Quaternion(),
  target: new THREE.Vector3(), dir: new THREE.Vector3(), side: new THREE.Vector3(), bone: new THREE.Vector3(),
  x: new THREE.Vector3(), y: new THREE.Vector3(), z: new THREE.Vector3(), pole: new THREE.Vector3(), euler: new THREE.Euler(),
};

/**
 * Two-bone reach: turn the upper joint (writing `quaternion`) and return the bend for the lower
 * joint so the limb's end lands on `target`. The middle joint bows toward `pole`. `bendSign` is +1
 * for a knee (bends back) and -1 for an elbow (bends forward).
 */
function solveLimb(quaternion, origin, target, upper, lower, pole, bendSign) {
  const { dir, side, bone, x, y, z, basis } = scratch;
  dir.copy(target).sub(origin);
  const reach = Math.min((upper + lower) * 0.999, Math.max(Math.abs(upper - lower) + 0.001, dir.length()));
  dir.normalize();
  const lean = Math.acos(clamp01((upper * upper + reach * reach - lower * lower) / (2 * upper * reach)));
  const inner = Math.acos(Math.min(1, Math.max(-1, (upper * upper + lower * lower - reach * reach) / (2 * upper * lower))));
  side.copy(pole).addScaledVector(dir, -pole.dot(dir));
  if (side.lengthSq() < 1e-8) side.set(0, 0, 1).addScaledVector(dir, -dir.z);
  side.normalize();
  bone.copy(dir).multiplyScalar(Math.cos(lean)).addScaledVector(side, Math.sin(lean));
  y.copy(bone).negate();
  z.copy(side).addScaledVector(y, -side.dot(y)).normalize().multiplyScalar(bendSign);
  x.crossVectors(y, z);
  quaternion.setFromRotationMatrix(basis.makeBasis(x, y, z));
  return (Math.PI - inner) * bendSign;
}

function applyPose(rig, pose) {
  const { group, pelvis, torso, head, legs, arms } = rig;
  const { toParent, parentTurn, turn, target, pole, euler } = scratch;
  group.position.set(pose.pelvis[0], 0, pose.pelvis[2]);
  group.rotation.set(0, pose.yaw, 0);
  pelvis.position.y = pose.pelvis[1];
  pelvis.rotation.set(pose.pitch, 0, pose.roll);
  torso.rotation.set(pose.spine, pose.twist, 0);
  head.rotation.set(pose.headPitch, pose.headYaw - pose.twist, 0);
  group.updateMatrix();
  pelvis.updateMatrix();
  torso.updateMatrix();

  toParent.multiplyMatrices(group.matrix, pelvis.matrix).invert();
  legs.forEach((leg, i) => {
    const side = i === 0 ? 1 : -1;
    const foot = pose.feet[i];
    target.set(...foot.pos).applyMatrix4(toParent);
    pole.set(LEG_POLE[0] * side, LEG_POLE[1], LEG_POLE[2]);
    leg.knee.rotation.x = solveLimb(leg.hip.quaternion, leg.hip.position, target, BODY.thigh, BODY.shin, pole, 1);
    // Keep the shoe pointing where he does, at its own pitch, whatever the leg above it is doing.
    parentTurn.copy(group.quaternion).multiply(pelvis.quaternion).multiply(leg.hip.quaternion).multiply(leg.knee.quaternion).invert();
    leg.foot.quaternion.copy(parentTurn).multiply(turn.setFromEuler(euler.set(foot.pitch, foot.yaw, 0, 'YXZ')));
  });

  toParent.multiplyMatrices(group.matrix, pelvis.matrix).multiply(torso.matrix).invert();
  arms.forEach((arm, i) => {
    const side = i === 0 ? 1 : -1;
    const { swing, spread, bend } = pose.arms[i];
    arm.shoulder.rotation.set(swing, 0, side * spread);
    let elbow = -bend;
    if (pose.reach > 0) {
      target.set(...WHEEL_GRIPS[i]).applyMatrix4(toParent);
      pole.set(ARM_POLE[0] * side, ARM_POLE[1], ARM_POLE[2]);
      const held = solveLimb(turn, arm.shoulder.position, target, BODY.upperArm, BODY.forearm, pole, -1);
      arm.shoulder.quaternion.slerp(turn, pose.reach);
      elbow = mix(elbow, held, pose.reach);
    }
    arm.elbow.rotation.x = elbow;
  });
}

/** @returns {ReturnType<typeof createFigure>} the figure, to be parented to the car's root */
export function createDriver() {
  return createFigure();
}

/** Put him straight in the driver's seat with his hands on the wheel, for starts without the boarding scene. */
export function seatDriver(driver) {
  driver.group.visible = true;
  applyPose(driver, enterPose(BOARDING_SECONDS - ENTER_AT));
}

/**
 * Pose the boarding scene at time t.
 * @param {ReturnType<typeof createFigure>} driver figure parented to the car
 * @param {(open:number) => void} setDoor
 * @param {number} t seconds since the scene started
 * @returns {boolean} true once the scene has finished
 */
export function playBoarding(driver, setDoor, t) {
  driver.group.visible = true;
  applyPose(driver, t < ENTER_AT ? walkPose(t) : enterPose(t - ENTER_AT));
  setDoor(ramp(t, DOOR_OPEN) * (1 - ramp(t, DOOR_CLOSE)));
  return t >= BOARDING_SECONDS;
}

// --- The camera -----------------------------------------------------------------------------
// One continuous orbit: front three-quarter as he walks up, round the side as he gets in, then
// back and up behind the car, arriving exactly on the chase camera so driving starts without a cut.

const WIDE_SHOT = Object.freeze({ fov: 34, halfWidth: 2.9, follow: 0.12 });
const TALL_SHOT = Object.freeze({ fov: 48, halfWidth: 1.75, follow: 0.6 }); // portrait screens frame him and the door, not the whole car
const ORBIT_RANGE = Object.freeze([5.2, 9]);
// [time, [orbit angle from the nose (degrees), distance x fitted, height, look x, look y, look z]]
const ORBIT = Object.freeze([
  [0, [38, 1.08, 1.0, 0.45, 0.85, -0.1]],
  [2.4, [70, 0.92, 1.2, 0.75, 0.82, -0.2]],
  [4.3, [112, 0.9, 1.4, 0.5, 0.78, 0]],
  [5.4, [150, 1.02, 2.0, 0.2, 0.85, 0.6]],
]);
const ORBIT_END = ORBIT[ORBIT.length - 1][0];

/**
 * Camera for the boarding scene at time t, in the car's coordinates.
 * @param {number} t seconds since the scene started
 * @param {number} aspect viewport width / height
 * @param {{ pos: number[], look: number[], fov: number }} chase the driving camera to hand over to
 * @returns {{ pos: number[], look: number[], fov: number }}
 */
export function boardingCamera(t, aspect, chase) {
  const shot = aspect >= 1 ? WIDE_SHOT : TALL_SHOT;
  const halfAngle = Math.tan(THREE.MathUtils.degToRad(shot.fov / 2)) * aspect;
  const fitted = Math.min(ORBIT_RANGE[1], Math.max(ORBIT_RANGE[0], shot.halfWidth / halfAngle));
  const chaseKey = [
    BOARDING_SECONDS,
    [180, Math.hypot(chase.pos[0], chase.pos[2]) / fitted, chase.pos[1], ...chase.look],
  ];
  const [degrees, distance, height, ...carLook] = spline([...ORBIT, chaseKey], t);
  // While he is still walking up, lean the framing toward him.
  const walker = onPath(distanceWalked(t), 0, 0.95);
  const look = mix(carLook, walker, shot.follow * (1 - ramp(t, [ENTER_AT - 0.8, ENTER_AT + 0.3])));
  const angle = THREE.MathUtils.degToRad(degrees);
  const handover = ramp(t, [ORBIT_END, BOARDING_SECONDS]);
  return {
    pos: [Math.sin(angle) * distance * fitted, height, Math.cos(angle) * distance * fitted],
    look,
    fov: mix(shot.fov, chase.fov, handover),
  };
}
