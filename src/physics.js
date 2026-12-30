// Pure, immutable arcade physics for the roadster on a sphere. No three.js here, so it is unit-testable.
// The car lives at unit position `p` with unit tangent heading `f`, at `alt` units above the ground.
// Steer +1 = left (counter-clockwise about local up). Top speed and climb rate grow with altitude, so
// driving feels grounded while crossing the planet takes seconds (like zooming out on a map).
// Keyboard and touch use the digital fields (throttle pedal, up/down keys). The autopilot adds the optional
// analog fields `accel` and `climb`, which take priority and respond proportionally, so it can fly smoothly.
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
  climbSlew: 2.5,
  fallRate: 25,
  fallGain: 1.2,
  floorRise: 4,
  maxAltitude: 2200,
  carRadius: 2.2,
  maxSlope: 0.7,        // steepest rise the car can drive up, about 35 degrees
  stopThreshold: 0.5,
  arriveDistance: 12,
});

// Autopilot tuning. Gains are per second; speeds and distances are world units.
const AUTOPILOT = Object.freeze({
  flyDistance: 110,     // farther than this, take off instead of driving
  cruiseMax: 700,       // cruise altitude cap for the longest trips
  glideSlope: 0.32,     // altitude per unit of remaining distance on the way down
  flareDistance: 3,     // the glide path meets the ground this far short of the target
  touchdownBias: 0.3,   // aim this far below the ground so the car settles onto it instead of hovering
  altitudeGain: 1.5,    // how hard altitude error is corrected
  climbAngle: 0.5,      // climb no steeper than this fraction of forward speed (about 27 degrees)
  liftoffRate: 3,       // climb allowed while standing still, so takeoff starts as a gentle lift
  maxDescent: 0.85,     // largest fraction of the full descent rate
  flareSink: 1,         // descent allowed at ground level; more is allowed the higher the car is (the flare)
  speedGain: 3,         // how hard speed error is corrected
  approachGain: 2,      // final approach: target speed per unit of distance left before the stop radius
  comfortDecel: 40,     // deceleration the approach is planned around, well inside the brakes
  stopRadius: 2,        // the approach aims to come to rest this far out
  arriveSpeed: 2,       // "arrived" needs the car slower than this
  launchFloor: 0.15,    // acceleration fraction available from rest...
  launchSpeed: 12,      // ...growing to full as speed builds, so the launch is not a kick
  maxBrake: 0.8,        // largest fraction of the brakes
  steerGain: 2.5,
  turnSlowdown: 0.75,   // how much to slow down when the target is directly behind
  boostDistance: 70,    // flights use boost until this close (by then they are below the normal top speed)
  landedAltitude: 6,
});

const DEFAULT_ENV = Object.freeze({ floor: 0 });

/**
 * `vAlt` is the vertical speed the last step applied (units/s, positive = up).
 * @typedef {{p:number[], f:number[], alt:number, speed:number, flying:boolean, vAlt:number}} CarState
 */
/**
 * `accel` and `climb` are optional analog commands in [-1, 1]. When present they replace `throttle` and
 * `up`/`down`: accel is a fraction of the engine (positive) or brakes (negative) and 0 holds speed; climb is
 * a fraction of the full climb rate, eased in at LIMITS.climbSlew per second.
 * @typedef {{throttle:number, steer:number, boost:boolean, up:boolean, down:boolean, flyToggle:boolean,
 *   accel?:number, climb?:number}} CarInput
 */

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const isAnalog = (v) => typeof v === 'number' && Number.isFinite(v);
const climbUnit = (alt) => LIMITS.climbRate + Math.max(0, alt) * LIMITS.climbGain;

/** How much faster the car may travel at a given altitude. */
export const speedScale = (alt) => 1 + Math.max(0, alt) / LIMITS.altitudeSpeedUnit;

/**
 * @param {number[]} p unit position
 * @param {number[]} f unit tangent heading
 * @returns {CarState}
 */
export function createCarState(p, f) {
  return { p: [...p], f: [...f], alt: 0, speed: 0, flying: false, vAlt: 0 };
}

/** Proportional speed response for the analog `accel` command: no coasting drag, brakes scale with it. */
function analogSpeed(speed, accel, boost, alt, dt) {
  const scale = speedScale(alt);
  const cap = (boost ? LIMITS.boostSpeed : LIMITS.maxSpeed) * scale;
  const bleed = Math.max(0, speed - cap) * LIMITS.overspeedBleed;
  if (accel < 0) {
    if (speed <= 0) return Math.max(-LIMITS.maxReverse, speed + LIMITS.accel * accel * dt);
    return Math.max(0, speed - Math.max(LIMITS.brake * scale * -accel, bleed) * dt);
  }
  if (speed < 0) return Math.min(0, speed + LIMITS.brake * scale * accel * dt);
  if (speed > cap) return Math.max(cap, speed - bleed * dt);
  const rate = (boost ? LIMITS.boostAccel : LIMITS.accel) * scale;
  return Math.min(cap, speed + rate * accel * dt);
}

function nextSpeed(speed, input, alt, dt) {
  if (isAnalog(input.accel)) return analogSpeed(speed, clamp(input.accel, -1, 1), input.boost, alt, dt);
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

/** Fraction of the full climb rate to apply this tick. Keys act at once; the analog command is eased in. */
function climbFraction(state, input, dt) {
  if (!isAnalog(input.climb)) return (input.up ? 1 : 0) - (input.down ? 1 : 0);
  // The fraction applied last tick: vAlt over the full rate at the altitude it was applied from.
  const vAlt = state.vAlt ?? 0;
  const current = clamp(vAlt / climbUnit(state.alt - vAlt * dt), -1, 1);
  const step = LIMITS.climbSlew * dt;
  return current + clamp(clamp(input.climb, -1, 1) - current, -step, step);
}

function nextAltitude(state, flying, input, dt, floor) {
  const { alt } = state;
  if (alt < floor) return Math.min(floor, alt + LIMITS.floorRise * dt);
  if (!flying) return Math.max(floor, alt - (LIMITS.fallRate + alt * LIMITS.fallGain) * dt);
  return clamp(alt + climbFraction(state, input, dt) * climbUnit(alt) * dt, floor, LIMITS.maxAltitude);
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
  const alt = nextAltitude(state, flying, input, dt, env.floor);
  const vAlt = dt > 0 ? (alt - state.alt) / dt : state.vAlt ?? 0;
  const speed = nextSpeed(state.speed, input, alt, dt);
  const grip = clamp(speed / LIMITS.fullTurnSpeed, -1, 1);
  const turned = rotateAbout(state.f, state.p, input.steer * LIMITS.turnRate * grip * dt);
  const moved = moveAlong(state.p, turned, (speed * dt) / PLANET_RADIUS);
  return { p: moved.p, f: moved.f, alt, speed, flying, vAlt };
}

/**
 * Height of the ground under a point: above 0 only where a district has slopes.
 * @param {number[]} p unit position
 * @param {ReadonlyArray<{origin:number[], radius:number, ground?:(e:number, n:number) => number}>} districts
 */
export function groundUnder(p, districts) {
  return districts.reduce((highest, { origin, radius, ground }) => (
    ground && arcDistance(p, origin) <= radius ? Math.max(highest, ground(...sphereToLocal(origin, p))) : highest
  ), 0);
}

const SLOPE_PROBE = 1.5; // the slope is measured over this distance

/** Lift the car onto rising ground, or stop it against a face too steep to drive up. */
function resolveSlope(state, district) {
  const heightAt = (p) => groundUnder(p, [district]);
  const height = heightAt(state.p);
  if (state.alt >= height) return state;
  const back = -Math.sign(state.speed) || 0;
  const slope = back ? (height - heightAt(moveAlong(state.p, state.f, (back * SLOPE_PROBE) / PLANET_RADIUS).p)) / SLOPE_PROBE : 0;
  if (slope <= LIMITS.maxSlope) return { ...state, alt: height };
  const retreat = Math.min(SLOPE_PROBE, (height - state.alt) / slope);
  const { p, f } = moveAlong(state.p, state.f, (back * retreat) / PLANET_RADIUS);
  return { ...state, p, f, alt: Math.max(state.alt, heightAt(p)), speed: state.speed * -0.2 };
}

/**
 * Push the car out of any building it overlaps (only when below the roof). Boxes are in the district's
 * local chart coordinates. Returns the same state object when nothing was hit.
 * @param {Readonly<CarState>} state
 * @param {{origin:number[], radius:number, boxes:ReadonlyArray<{minE:number,maxE:number,minN:number,maxN:number,height:number}>,
 *   ground?:(e:number, n:number) => number}|null} district
 * @returns {CarState}
 */
export function resolveCollisions(state, district) {
  if (!district || arcDistance(state.p, district.origin) > district.radius) return state;
  if (district.ground) return resolveSlope(state, district);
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

/** Where the target is relative to the car: distance and the signed turn needed to face it. */
function bearingTo(state, target) {
  const distance = arcDistance(state.p, target);
  const direction = directionTo(state.p, target) ?? state.f;
  return { distance, angle: signedAngle(state.f, direction, state.p) };
}

/**
 * Proportional steering. It fades out over the last few units, where the bearing swings wildly, and eases
 * in with speed relative to altitude, so a standing start high up does not snap the heading round.
 */
function steerToward(state, distance, angle) {
  const { stopRadius, steerGain } = AUTOPILOT;
  const nearTarget = clamp((distance - stopRadius) / (LIMITS.arriveDistance - stopRadius), 0, 1);
  // stepCar already scales turning by speed / fullTurnSpeed; stretch that ramp by the altitude scale.
  const scale = speedScale(state.alt);
  const easeIn = clamp(Math.abs(state.speed) / (LIMITS.fullTurnSpeed * scale), 1 / scale, 1);
  return clamp(angle * steerGain, -1, 1) * nearTarget * easeIn;
}

/**
 * Room to brake in: the distance left, weighted by how much harder the car can brake at altitude
 * (speedScale) along the path it will fly: level until it meets the glide path, then down it.
 */
function brakingRoom(distance, alt) {
  const onGlide = Math.min(distance, Math.max(0, alt) / AUTOPILOT.glideSlope);
  const glideGain = (AUTOPILOT.glideSlope * onGlide * onGlide) / (2 * LIMITS.altitudeSpeedUnit);
  return onGlide + glideGain + (distance - onGlide) * speedScale(alt);
}

/**
 * Fastest speed that still stops in `room`: a steady comfortDecel from far out, easing into a
 * proportional final approach. The two pieces meet with matching slope, so braking never steps.
 */
function brakingSpeed(room) {
  const { approachGain, comfortDecel } = AUTOPILOT;
  const knee = comfortDecel / (approachGain * approachGain);
  return room < knee ? approachGain * room : Math.sqrt(2 * comfortDecel * (room - knee / 2));
}

/**
 * Speed to aim for: the cap far away, then whatever still brakes comfortably to rest at the stop radius.
 * Slower through sharp turns; near the target the car only advances while it is still closing, so a near
 * miss stops beside the beacon instead of orbiting it. The braking term looks one control time-constant
 * ahead, which cancels the lag of chasing a falling target (without it the car runs fast down the glide
 * and overshoots).
 */
function approachSpeed(state, distance, angle, cap) {
  const { stopRadius, turnSlowdown, speedGain } = AUTOPILOT;
  const lookahead = 1 / speedGain;
  const ahead = distance - Math.max(0, state.speed * Math.cos(angle)) * lookahead;
  const altAhead = state.alt + (state.vAlt ?? 0) * lookahead;
  const braking = brakingSpeed(brakingRoom(Math.max(0, ahead - stopRadius), altAhead));
  const turn = 1 - turnSlowdown * (1 - Math.cos(angle)) / 2;
  const nearness = clamp(2 - distance / LIMITS.arriveDistance, 0, 1);
  const closing = 1 - nearness * (1 - Math.max(0, Math.cos(angle)));
  return Math.min(cap, braking) * turn * closing;
}

/** Analog accel command that eases the car toward `wanted` speed: proportional, with a soft launch. */
function accelToward(state, wanted, boost) {
  const { speedGain, launchFloor, launchSpeed, maxBrake } = AUTOPILOT;
  const scale = speedScale(state.alt);
  const needed = (speedGain * (wanted - state.speed)) / scale;
  if (needed < 0) return Math.max(-maxBrake, needed / LIMITS.brake);
  const launch = launchFloor + Math.abs(state.speed) / (scale * launchSpeed);
  return Math.min(1, launch, needed / (boost ? LIMITS.boostAccel : LIMITS.accel));
}

/** Has the car come to rest at the target? (Altitude is checked by the caller.) */
const isAtRest = (state, distance) => distance < LIMITS.arriveDistance && Math.abs(state.speed) < AUTOPILOT.arriveSpeed;

/**
 * Steering and throttle that drive to a target point along the great circle. `throttle` is analog:
 * feed it to stepCar as `accel` for a smooth ride.
 * @param {Readonly<CarState>} state
 * @param {number[]} target unit position
 * @returns {{throttle:number, steer:number, arrived:boolean, distance:number}}
 */
export function autopilotInput(state, target) {
  const { distance, angle } = bearingTo(state, target);
  const wanted = approachSpeed(state, distance, angle, LIMITS.maxSpeed * speedScale(state.alt));
  return {
    throttle: accelToward(state, wanted, false),
    steer: steerToward(state, distance, angle),
    arrived: isAtRest(state, distance),
    distance,
  };
}

/**
 * Altitude the flight should be at for the distance still to go, and how fast that altitude changes per
 * unit travelled: a glide path that meets the ground just short of the target, capped at the cruise
 * altitude. Longer trips meet the path higher up.
 */
function flightPath(distance) {
  const { cruiseMax, glideSlope, flareDistance, touchdownBias } = AUTOPILOT;
  const glide = glideSlope * (distance - flareDistance);
  const onGlide = glide > 0 && glide < cruiseMax;
  return { altitude: clamp(glide, 0, cruiseMax) - touchdownBias, slope: onGlide ? glideSlope : 0 };
}

/**
 * Analog climb command: follow the flight path (anticipating its descent, so the car rides down it rather
 * than chasing it). The climb-out is limited to a shallow angle and the descent flares out near the
 * ground, so the car meets it (or the water) softly wherever the floor turns out to be.
 */
function climbToward(state, distance, angle) {
  const { altitudeGain, climbAngle, liftoffRate, maxDescent, flareSink } = AUTOPILOT;
  const unit = climbUnit(state.alt);
  const path = flightPath(distance);
  const closingSpeed = Math.max(0, state.speed * Math.cos(angle));
  const wanted = (altitudeGain * (path.altitude - state.alt) - path.slope * closingSpeed) / unit;
  const climbOut = (liftoffRate + climbAngle * Math.max(0, state.speed)) / unit;
  const flare = (flareSink + altitudeGain * Math.max(0, state.alt)) / unit;
  return clamp(wanted, -Math.min(maxDescent, flare), Math.min(1, climbOut));
}

/** Input for the flying part of a trip: take off, follow the flight altitude, switch flight off on the ground. */
function flightInput(state, distance, angle) {
  const scale = speedScale(state.alt);
  const boost = distance > AUTOPILOT.boostDistance || state.speed > LIMITS.maxSpeed * scale;
  const cap = (boost ? LIMITS.boostSpeed : LIMITS.maxSpeed) * scale;
  const accel = accelToward(state, approachSpeed(state, distance, angle, cap), boost);
  const climb = state.flying ? climbToward(state, distance, angle) : 0;
  // Resting on the ground (or hovering on the water) beside the target: the flight is over.
  const settled = state.flying && distance < LIMITS.arriveDistance
    && state.alt < AUTOPILOT.landedAltitude && (state.vAlt ?? 0) === 0;
  return {
    throttle: accel, accel, steer: steerToward(state, distance, angle), boost,
    up: climb > 0, down: climb < 0, climb,
    flyToggle: !state.flying || settled,
  };
}

/**
 * Full autopilot: drive there, or for long trips take off gently, climb to a cruise altitude that grows
 * with the trip, glide down and land under power at the destination. Commands are analog and continuous.
 * @param {Readonly<CarState>} state
 * @param {number[]} target unit position
 * @returns {{ input: CarInput, arrived: boolean, distance: number }} arrived only once the car is on the ground
 */
export function autopilotDriveInput(state, target) {
  const { distance, angle } = bearingTo(state, target);
  if (state.flying || distance > AUTOPILOT.flyDistance) {
    return { arrived: false, distance, input: flightInput(state, distance, angle) };
  }
  const drive = autopilotInput(state, target);
  return {
    // Over the target but still coming down is not "arrived": wait until the car has settled.
    arrived: drive.arrived && state.alt < AUTOPILOT.landedAltitude && (state.vAlt ?? 0) === 0,
    distance,
    input: {
      throttle: drive.throttle, accel: drive.throttle, steer: drive.steer, boost: false,
      up: false, down: false, climb: 0, flyToggle: false,
    },
  };
}

const ROOF = Object.freeze({ margin: 8, sideMargin: 5, lookSeconds: 2.2, minLook: 40, maxLook: 280, step: 4, targetGap: 10, climbGain: 0.08 });

/**
 * Height of the tallest building or slope on the car's straight path within `reach` units, or 0.
 * @param {Readonly<CarState>} state
 * @param {ReadonlyArray<{origin:number[], radius:number, boxes:ReadonlyArray<object>}>} districts
 * @param {number} reach
 */
export function roofAhead(state, districts, reach) {
  let tallest = 0;
  for (const district of districts) {
    if (arcDistance(state.p, district.origin) > district.radius + reach) continue;
    for (let d = 0; d <= reach; d += ROOF.step) {
      const [e, n] = sphereToLocal(district.origin, moveAlong(state.p, state.f, d / PLANET_RADIUS).p);
      if (district.ground) tallest = Math.max(tallest, district.ground(e, n));
      for (const b of district.boxes) {
        if (b.height <= tallest) continue;
        const m = ROOF.sideMargin;
        if (e > b.minE - m && e < b.maxE + m && n > b.minN - m && n < b.maxN + m) tallest = b.height;
      }
    }
  }
  return tallest;
}

/**
 * The autopilot's input, held above any rooftop between the car and its target.
 * @param {Readonly<CarState>} state
 * @param {{input:CarInput, distance:number}} plan from autopilotDriveInput
 * @param {ReadonlyArray<object>} districts
 * @returns {CarInput}
 */
export function clearRoofs(state, plan, districts) {
  if (!state.flying) return plan.input;
  const look = clamp(Math.abs(state.speed) * ROOF.lookSeconds, ROOF.minLook, ROOF.maxLook);
  const roof = roofAhead(state, districts, Math.min(look, Math.max(0, plan.distance - ROOF.targetGap)));
  const short = roof + ROOF.margin - state.alt;
  if (roof === 0 || short < -ROOF.margin * 2) return plan.input;
  const hold = clamp(short * ROOF.climbGain, 0, 1);
  return { ...plan.input, climb: Math.max(plan.input.climb ?? 0, hold), flyToggle: false };
}
