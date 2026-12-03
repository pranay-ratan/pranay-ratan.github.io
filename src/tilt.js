// Tilt-to-drive maths: turns phone orientation readings into analog steering and climb. No DOM here.
//
// Only gravity is used (beta and gamma), never the compass heading, so nothing drifts. The phone's
// "up" direction is expressed in screen coordinates; its angle inside the screen plane is how far the
// phone has been turned like a steering wheel, and its angle out of that plane is how far the screen
// leans back. Steer +1 = left, to match physics.js.

export const TILT = Object.freeze({
  steerFullDeg: 35,       // wheel rotation that gives full lock
  steerDeadDeg: 2.5,
  steerCurve: 1.5,        // >1 softens the response around centre for fine control
  climbFullDeg: 22,       // lean away from the neutral pose that gives the full climb rate
  climbDeadDeg: 5,
  climbCurve: 1.3,
  maxWheelDeg: 60,        // how far the on-screen yoke is drawn turning
  maxBaselineRollDeg: 20, // a wheel's neutral is level; calibration only trims it this far
  minBaselinePitch: -10,
  maxBaselinePitch: 70,
  flatLimit: 0.17,        // below this much gravity in the screen plane the wheel angle is noise...
  flatFade: 0.15,         // ...and steering fades back in over this much more
  adoptRollDeg: 15,       // a rotated page counts as a real re-orientation once the wheel is this level in it
  smoothing: 0.08,        // low-pass time constant, seconds
});

/** Neutral pose assumed until a reading arrives: wheel level, screen leaning back 45 degrees. */
export const DEFAULT_BASELINE = Object.freeze({ roll: 0, pitch: 45 });

const RAD = Math.PI / 180;
const isNumber = (v) => typeof v === 'number' && Number.isFinite(v);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const wrapDegrees = (deg) => ((((deg + 180) % 360) + 360) % 360) - 180;

/**
 * `screen.orientation.angle` or the older `window.orientation` (which uses -90) as a value in [0, 360).
 * @param {unknown} angle
 * @returns {number}
 */
export function normalizeScreenAngle(angle) {
  return isNumber(angle) ? ((angle % 360) + 360) % 360 : 0;
}

/**
 * @typedef {{roll:number, pitch:number, planar:number}} TiltPose roll: wheel rotation in degrees,
 *   positive when turned left (counter-clockwise as the driver sees it). pitch: how far the screen leans
 *   back, 0 upright to 90 flat on a table. planar: share of gravity in the screen plane (0 when flat).
 */

/**
 * Measure the phone's pose from one deviceorientation reading.
 * @param {{beta?:number|null, gamma?:number|null}|null|undefined} reading
 * @param {number} screenAngle
 * @returns {TiltPose|null} null when the sensor values are missing or not finite
 */
export function readPose(reading, screenAngle) {
  if (!reading || !isNumber(reading.beta) || !isNumber(reading.gamma)) return null;
  const beta = reading.beta * RAD;
  const gamma = reading.gamma * RAD;
  // World "up" in device axes (x to the device's right, y to its top, z out of the screen).
  const ux = -Math.cos(beta) * Math.sin(gamma);
  const uy = Math.sin(beta);
  const uz = Math.cos(beta) * Math.cos(gamma);
  // The same vector along the screen's right and up edges, whichever way the page is rotated.
  const angle = normalizeScreenAngle(screenAngle) * RAD;
  const right = ux * Math.cos(angle) - uy * Math.sin(angle);
  const up = ux * Math.sin(angle) + uy * Math.cos(angle);
  const planar = Math.hypot(right, up);
  return { roll: Math.atan2(right, up) / RAD, pitch: Math.atan2(uz, planar) / RAD, planar };
}

/**
 * The neutral pose to steer around, taken from how the phone is held right now.
 * @param {TiltPose|null} pose
 * @returns {{roll:number, pitch:number}}
 */
export function calibrate(pose) {
  if (!pose || pose.planar < TILT.flatLimit) return DEFAULT_BASELINE;
  return {
    roll: clamp(pose.roll, -TILT.maxBaselineRollDeg, TILT.maxBaselineRollDeg),
    pitch: clamp(pose.pitch, TILT.minBaselinePitch, TILT.maxBaselinePitch),
  };
}

/** Dead zone, rescale to [-1, 1] at `full`, then a power curve that keeps the sign. */
function shape(degrees, dead, full, curve) {
  const size = clamp((Math.abs(degrees) - dead) / (full - dead), 0, 1);
  return size === 0 ? 0 : Math.sign(degrees) * size ** curve;
}

/**
 * @typedef {{steer:number, climb:number, wheel:number, lean:number}} TiltOutput steer and climb in [-1, 1];
 *   wheel and lean are the measured angles in degrees, for the on-screen yoke and attitude indicator.
 */

/**
 * @param {TiltPose} pose
 * @param {{roll:number, pitch:number}|null|undefined} baseline
 * @returns {TiltOutput}
 */
export function tiltToInput(pose, baseline) {
  const neutral = baseline ?? DEFAULT_BASELINE;
  const grip = clamp((pose.planar - TILT.flatLimit) / TILT.flatFade, 0, 1);
  const wheel = wrapDegrees(pose.roll - neutral.roll) * grip;
  const lean = pose.pitch - neutral.pitch;
  return {
    steer: shape(wheel, TILT.steerDeadDeg, TILT.steerFullDeg, TILT.steerCurve),
    // Flight-stick sense: pull the top edge toward you to climb, push it away to descend.
    climb: 0 - shape(lean, TILT.climbDeadDeg, TILT.climbFullDeg, TILT.climbCurve),
    wheel: clamp(wheel, -TILT.maxWheelDeg, TILT.maxWheelDeg),
    lean,
  };
}

const NO_TILT = Object.freeze({ steer: 0, climb: 0, wheel: 0, lean: 0, valid: false });

/**
 * One sensor reading to driving input. Bad readings give a neutral result with `valid: false`.
 * @param {{beta?:number|null, gamma?:number|null}|null|undefined} reading
 * @param {number} screenAngle
 * @param {{roll:number, pitch:number}|null|undefined} baseline
 * @returns {TiltOutput & {valid:boolean}}
 */
export function tiltInput(reading, screenAngle, baseline) {
  const pose = readPose(reading, screenAngle);
  return pose ? { ...tiltToInput(pose, baseline), valid: true } : NO_TILT;
}

/**
 * Low-pass step toward `target`, independent of how often readings arrive. Returns a new object.
 * @param {Readonly<TiltOutput>} prev
 * @param {Readonly<TiltOutput>} target
 * @param {number} dt seconds since the previous step
 * @returns {TiltOutput}
 */
export function smoothTilt(prev, target, dt) {
  if (!isNumber(dt) || dt <= 0) return prev;
  const k = 1 - Math.exp(-dt / TILT.smoothing);
  const ease = (key) => prev[key] + (target[key] - prev[key]) * k;
  return { steer: ease('steer'), climb: ease('climb'), wheel: ease('wheel'), lean: ease('lean') };
}

/**
 * Browsers rotate the page when the phone is turned far enough, which also happens in a hard corner.
 * Steering keeps the screen angle it was calibrated with, and only moves to the page's new angle once
 * the wheel reads level there, which means the driver really did change how they hold the phone.
 * @param {{beta?:number|null, gamma?:number|null}|null|undefined} reading
 * @param {number} newScreenAngle
 * @param {{roll:number, pitch:number}|null|undefined} baseline
 * @returns {boolean}
 */
export function shouldAdoptScreenAngle(reading, newScreenAngle, baseline) {
  const pose = readPose(reading, newScreenAngle);
  if (!pose || pose.planar < TILT.flatLimit + TILT.flatFade) return false;
  return Math.abs(wrapDegrees(pose.roll - (baseline ?? DEFAULT_BASELINE).roll)) < TILT.adoptRollDeg;
}

const TILT_REST = Object.freeze({ steer: 0, climb: 0, wheel: 0, lean: 0 });
const DEFAULT_SENSOR_DT = 1 / 60;
const MAX_SENSOR_DT = 0.1;
const HORIZON_TRAVEL_PX = 11; // how far the attitude indicator's horizon moves at full climb or descent

/**
 * Follows a stream of sensor readings: calibrates on the first one, smooths, and keeps track of which
 * screen angle steering is measured in. The caller supplies readings, the page's current screen angle
 * and event time stamps, so this stays free of any DOM access.
 */
export function createTiltTracker() {
  let baseline = DEFAULT_BASELINE;
  let lockedAngle = 0;
  let lastReading = null;
  let lastStamp = null;
  let output = TILT_REST;
  let calibrationPending = true;

  const recenter = (liveScreenAngle) => {
    lockedAngle = normalizeScreenAngle(liveScreenAngle);
    calibrationPending = !lastReading;
    if (lastReading) baseline = calibrate(readPose(lastReading, lockedAngle));
    output = TILT_REST;
  };

  return {
    /** @returns {TiltOutput} */
    get output() { return output; },
    get hasSignal() { return lastReading !== null; },
    /** Make the pose the phone is held in now the neutral one. */
    recenter,
    /** Forget everything, for a fresh start. */
    reset(liveScreenAngle) {
      lastReading = null;
      lastStamp = null;
      baseline = DEFAULT_BASELINE;
      recenter(liveScreenAngle);
    },
    /**
     * @param {{beta?:number|null, gamma?:number|null}|null|undefined} reading
     * @param {number} liveScreenAngle the page's screen angle right now
     * @param {number} timeStampMs
     * @returns {boolean} false when the reading was unusable and ignored
     */
    update(reading, liveScreenAngle, timeStampMs) {
      if (!readPose(reading, lockedAngle)) return false;
      lastReading = { beta: reading.beta, gamma: reading.gamma };
      const live = normalizeScreenAngle(liveScreenAngle);
      if (live !== lockedAngle && shouldAdoptScreenAngle(reading, live, baseline)) lockedAngle = live;
      if (calibrationPending) recenter(live);
      const elapsed = lastStamp === null || !isNumber(timeStampMs) ? 0 : (timeStampMs - lastStamp) / 1000;
      if (isNumber(timeStampMs)) lastStamp = timeStampMs;
      const dt = elapsed > 0 ? Math.min(elapsed, MAX_SENSOR_DT) : DEFAULT_SENSOR_DT;
      output = smoothTilt(output, tiltInput(reading, lockedAngle, baseline), dt);
      return true;
    },
  };
}

/**
 * What the on-screen yoke needs: CSS values for its rotation and horizon, and a short text label.
 * @param {{wheel:number, lean:number}} out
 * @returns {{wheel:string, lean:string, label:string}}
 */
export function wheelView(out) {
  const wheel = isNumber(out?.wheel) ? out.wheel : 0;
  const lean = isNumber(out?.lean) ? out.lean : 0;
  const degrees = Math.round(wheel);
  return {
    wheel: `${wheel.toFixed(2)}deg`,
    lean: `${(clamp(lean / TILT.climbFullDeg, -1, 1) * HORIZON_TRAVEL_PX).toFixed(1)}px`,
    label: degrees === 0 ? 'Centre' : `${degrees > 0 ? 'L' : 'R'} ${Math.abs(degrees)}°`,
  };
}
