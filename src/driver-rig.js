// Written by scripts/build-driver.py, which also bakes models/driver.glb to match. Metres.
// Standing, the pelvis joint is `hipHeight` above the ground; limbs hang straight down from their joints.
// Eyes and temples are measured from the head joint, so the glasses fit the face.
export const MODEL_VERSION = '0c43968f1a'; // in the model's address, so a new one is never mixed with an old rig
export const BODY = Object.freeze({
  hipHeight: 0.9746,
  hipHalfWidth: 0.1124,
  hipDrop: 0.0200,
  thigh: 0.4400,
  shin: 0.4449,
  ankleHeight: 0.0758,
  waist: 0.0758,
  waistZ: -0.0220,
  shoulderHalfWidth: 0.1929,
  shoulderHeight: 0.3814,
  shoulderZ: 0.0482,
  upperArm: 0.2607,
  forearm: 0.2692,
  neckHeight: 0.5492,
  neckZ: 0.0559,
  eyeX: 0.0315,
  eyeY: 0.0803,
  eyeZ: 0.1230,
  templeX: 0.0803,
});
