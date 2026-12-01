// Pure, immutable arcade physics for the roadster on a sphere. No three.js here, so it is unit-testable.
// The car lives at unit position `p` with unit tangent heading `f`, at `alt` units above the ground.
// Steer +1 = left (counter-clockwise about local up). Top speed and climb rate grow with altitude, so
// driving feels grounded while crossing the planet takes seconds (like zooming out on a map).
import {
  PLANET_RADIUS, vec, moveAlong, rotateAbout, arcDistance, directionTo, signedAngle, offsetOnSphere, sphereToLocal,
} from './geo.js';

export const LIMITS = Object.freeze({
  maxSpeed: 55,
  boostSpeed: 95,
  maxReverse: 15,
  accel: 28,
  boostAccel: 55,
  brake: 70,
  coastDecel: 8,
  dragFactor: 0.15,
  overspeedBleed: 3,
  turnRate: 1.9,
  fullTurnSpeed: 12,
  altitudeSpeedUnit: 60,
  climbRate: 22,
  climbGain: 0.9,
  fallRate: 25,
  fallGain: 1.2,
  floorRise: 4,
  maxAltitude: 2200,
  carRadius: 2.2,
  stopThreshold: 0.5,
  arriveDistance: 12,
});

const AUTOPILOT = Object.freeze({
  flyDistance: 110,
  minCruise: 30,
  descentSlope: 0.45,
  cruiseMax: 900,
  boostDistance: 400,
  landedAltitude: 6,
});

const DEFAULT_ENV = Object.freeze({ floor: 0 });

/** @typedef {{p:number[], f:number[], alt:number, speed:number, flying:boolean}} CarState */
/** @typedef {{throttle:number, steer:number, boost:boolean, up:boolean, down:boolean, flyToggle:boolean}} CarInput */

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/** How much faster the car may travel at a given altitude. */
export const speedScale = (alt) => 1 + Math.max(0, alt) / LIMITS.altitudeSpeedUnit;

/**
 * @param {number[]} p unit position
 * @param {number[]} f unit tangent heading
 * @returns {CarState}
 */
export function createCarState(p, f) {
  return { p: [...p], f: [...f], alt: 0, speed: 0, flying: false };
}

function nextSpeed(speed, input, alt, dt) {
  const scale = speedScale(alt);
  const cap = (input.boost ? LIMITS.boostSpeed : LIMITS.maxSpeed) * scale;
  if (input.throttle > 0) {
    if (speed < 0) return Math.min(0, speed + LIMITS.brake * scale * dt);
    // Above the cap (boost released, or descending) bleed speed off instead of snapping.
    if (speed > cap) return Math.max(cap, speed - Math.max(LIMITS.coastDecel * scale, (speed - cap) * LIMITS.overspeedBleed) * dt);
    const accel = (input.boost ? LIMITS.boostAccel : LIMITS.accel) * scale;
    return Math.min(cap, speed + accel * input.throttle * dt);
  }
  if (input.throttle < 0) {
    if (speed > 0) return Math.max(0, speed - LIMITS.brake * scale * dt);
    return Math.max(-LIMITS.maxReverse, speed + LIMITS.accel * input.throttle * dt);
  }
  const overCap = Math.max(0, Math.abs(speed) - LIMITS.maxSpeed * scale);
  const decel = (LIMITS.coastDecel * scale + Math.abs(speed) * LIMITS.dragFactor + overCap * LIMITS.overspeedBleed) * dt;
  const coasted = speed > 0 ? Math.max(0, speed - decel) : Math.min(0, speed + decel);
  return Math.abs(coasted) < LIMITS.stopThreshold ? 0 : coasted;
}

function nextAltitude(alt, flying, input, dt, floor) {
  if (alt < floor) return Math.min(floor, alt + LIMITS.floorRise * dt);
  if (!flying) return Math.max(floor, alt - (LIMITS.fallRate + alt * LIMITS.fallGain) * dt);
  const direction = (input.up ? 1 : 0) - (input.down ? 1 : 0);
  return clamp(alt + direction * (LIMITS.climbRate + alt * LIMITS.climbGain) * dt, floor, LIMITS.maxAltitude);
}

/**
 * Advance the car one tick. Returns a new state; never mutates `state`.
 * @param {Readonly<CarState>} state
 * @param {Readonly<CarInput>} input
 * @param {number} dt seconds
 * @param {{floor:number}} [env] floor = minimum altitude here (above 0 over water, so the car hovers)
 * @returns {CarState}
 */
export function stepCar(state, input, dt, env = DEFAULT_ENV) {
  const flying = input.flyToggle ? !state.flying : state.flying;
  const alt = nextAltitude(state.alt, flying, input, dt, env.floor);
  const speed = nextSpeed(state.speed, input, alt, dt);
  const grip = clamp(speed / LIMITS.fullTurnSpeed, -1, 1);
  const turned = rotateAbout(state.f, state.p, input.steer * LIMITS.turnRate * grip * dt);
  const moved = moveAlong(state.p, turned, (speed * dt) / PLANET_RADIUS);
  return { p: moved.p, f: moved.f, alt, speed, flying };
}

/**
 * Push the car out of any building it overlaps (only when below the roof). Boxes are in the district's
 * local chart coordinates. Returns the same state object when nothing was hit.
 * @param {Readonly<CarState>} state
 * @param {{origin:number[], radius:number, boxes:ReadonlyArray<{minE:number,maxE:number,minN:number,maxN:number,height:number}>}|null} district
 * @returns {CarState}
 */
export function resolveCollisions(state, district) {
  if (!district || arcDistance(state.p, district.origin) > district.radius) return state;
  const r = LIMITS.carRadius;
  const start = sphereToLocal(district.origin, state.p);
  let e = start[0];
  let n = start[1];
  let hit = false;
  for (const b of district.boxes) {
    if (state.alt >= b.height) continue;
    if (e <= b.minE - r || e >= b.maxE + r || n <= b.minN - r || n >= b.maxN + r) continue;
    const pushes = [
      { axis: 'e', value: b.minE - r, depth: e - (b.minE - r) },
      { axis: 'e', value: b.maxE + r, depth: b.maxE + r - e },
      { axis: 'n', value: b.minN - r, depth: n - (b.minN - r) },
      { axis: 'n', value: b.maxN + r, depth: b.maxN + r - n },
    ];
    const best = pushes.reduce((a, c) => (c.depth < a.depth ? c : a));
    if (best.axis === 'e') e = best.value; else n = best.value;
    hit = true;
  }
  if (!hit) return state;
  const p = offsetOnSphere(district.origin, e, n);
  const f = vec.normalize(vec.sub(state.f, vec.scale(p, vec.dot(state.f, p))));
  return { ...state, p, f, speed: state.speed * -0.2 };
}

/**
 * @template {{p:number[]}} T
 * @param {number[]} p unit position
 * @param {ReadonlyArray<T>} landmarks
 * @param {number} range world units
 * @returns {T|null}
 */
export function nearestLandmark(p, landmarks, range) {
  let best = null;
  let bestDist = range;
  for (const lm of landmarks) {
    const d = arcDistance(p, lm.p);
    if (d <= bestDist) {
      best = lm;
      bestDist = d;
    }
  }
  return best;
}

/**
 * Steering and throttle that head for a target point along the great circle.
 * @param {Readonly<CarState>} state
 * @param {number[]} target unit position
 * @returns {{throttle:number, steer:number, arrived:boolean, distance:number}}
 */
export function autopilotInput(state, target) {
  const distance = arcDistance(state.p, target);
  if (distance < LIMITS.arriveDistance) return { throttle: state.speed > 2 ? -1 : 0, steer: 0, arrived: true, distance };
  const direction = directionTo(state.p, target) ?? state.f;
  const angle = signedAngle(state.f, direction, state.p);
  // Slow down near the target and for sharp turns, so the car doesn't orbit the beacon.
  const turnFactor = 1 - Math.min(1, Math.abs(angle) / Math.PI) * 0.7;
  const cap = LIMITS.boostSpeed * speedScale(state.alt);
  const targetSpeed = Math.max(8, Math.min(cap, distance * 0.9) * turnFactor);
  const throttle = state.speed < targetSpeed ? 1 : state.speed > targetSpeed * 1.1 + 4 ? -1 : 0;
  return { throttle, steer: clamp(angle * 2.5, -1, 1), arrived: false, distance };
}

/**
 * Full autopilot: drive there, or for long trips take off, cruise high (the farther, the higher) and
 * glide down to land at the destination.
 * @param {Readonly<CarState>} state
 * @param {number[]} target unit position
 * @returns {{ input: CarInput, arrived: boolean, distance: number }}
 */
export function autopilotDriveInput(state, target) {
  const ap = autopilotInput(state, target);
  const wantFly = ap.distance > AUTOPILOT.flyDistance;
  const glide = (ap.distance - AUTOPILOT.flyDistance) * AUTOPILOT.descentSlope + AUTOPILOT.minCruise;
  const desiredAlt = wantFly ? clamp(glide, AUTOPILOT.minCruise, AUTOPILOT.cruiseMax) : 0;
  const band = Math.max(3, state.alt * 0.06);
  return {
    // Over the target but still up in the air is not "arrived": keep going until the car has landed.
    arrived: ap.arrived && state.alt < AUTOPILOT.landedAltitude,
    distance: ap.distance,
    input: {
      throttle: ap.throttle,
      steer: ap.steer,
      boost: ap.distance > AUTOPILOT.boostDistance,
      up: state.flying && state.alt < desiredAlt - band,
      down: state.flying && state.alt > desiredAlt + band,
      flyToggle: wantFly !== state.flying,
    },
  };
}
