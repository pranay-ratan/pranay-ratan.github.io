// Written by scripts/build-driver.py, which also bakes models/driver.glb to match. Metres.
// Standing, the pelvis joint is `hipHeight` above the ground; limbs hang straight down from their joints.
// Eyes and temples are measured from the head joint, so the glasses fit the face.
export const MODEL_VERSION = '655b22e8c4'; // in the model's address, so a new one is never mixed with an old rig
export const BODY = Object.freeze({
  hipHeight: 0.9748,
  hipHalfWidth: 0.1123,
  hipDrop: 0.0200,
  thigh: 0.4397,
  shin: 0.4446,
  ankleHeight: 0.0765,
  waist: 0.0758,
  waistZ: -0.0220,
  shoulderHalfWidth: 0.1928,
  shoulderHeight: 0.3811,
  shoulderZ: 0.0481,
  upperArm: 0.2605,
  forearm: 0.2690,
  neckHeight: 0.5486,
  neckZ: 0.0559,
  eyeX: 0.0314,
  eyeY: 0.0805,
  eyeZ: 0.1229,
  templeX: 0.0788,
});
