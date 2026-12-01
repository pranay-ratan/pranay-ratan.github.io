// A stylised 3D Pranay (curly dark hair, glasses, navy blazer over a white tee) and the short
// boarding scene: he walks to the car, the door swings up, he climbs in, the door closes.
// The figure lives in the car's own coordinates (metres, +x = driver's side, +z = forward).
import * as THREE from 'three';

export const BOARDING_SECONDS = 4.2;
const START = new THREE.Vector3(2.7, 0, 1.5);
const DOORSTEP = new THREE.Vector3(1.38, 0, 0.12);
const SEAT = new THREE.Vector3(0.42, -0.34, 0.02);
const WALK_END = 1.3;
const DOOR_OPEN = [1.0, 1.9];
const CLIMB = [1.9, 2.9];
const DOOR_CLOSE = [3.0, 3.8];

const ease = (t) => t * t * (3 - 2 * t);
const span = (t, [a, b]) => ease(Math.min(1, Math.max(0, (t - a) / (b - a))));

function limb(radius, length, material) {
  const pivot = new THREE.Group();
  const mesh = new THREE.Mesh(new THREE.CapsuleGeometry(radius, length - radius * 2, 4, 10), material);
  mesh.position.y = -length / 2;
  mesh.castShadow = true;
  pivot.add(mesh);
  return pivot;
}

/** @returns {{ group: THREE.Group, pose: (stride:number) => void }} figure about 1.78 m tall, facing +z */
export function createDriver() {
  const skin = new THREE.MeshStandardMaterial({ color: 0xa6714e, roughness: 0.75 });
  const hair = new THREE.MeshStandardMaterial({ color: 0x0c0c10, roughness: 0.95, flatShading: true });
  const blazer = new THREE.MeshStandardMaterial({ color: 0x1b2640, roughness: 0.7 });
  const tee = new THREE.MeshStandardMaterial({ color: 0xf2f2f0, roughness: 0.8 });
  const trousers = new THREE.MeshStandardMaterial({ color: 0x14161c, roughness: 0.8 });
  const frames = new THREE.MeshStandardMaterial({ color: 0x050506, roughness: 0.3, metalness: 0.4 });

  const group = new THREE.Group();
  const add = (geometry, material, x, y, z) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(x, y, z);
    mesh.castShadow = true;
    group.add(mesh);
    return mesh;
  };
  add(new THREE.CapsuleGeometry(0.2, 0.36, 6, 14), blazer, 0, 1.2, 0).scale.set(1, 1, 0.72);
  add(new THREE.BoxGeometry(0.13, 0.4, 0.02), tee, 0, 1.24, 0.14);
  add(new THREE.CylinderGeometry(0.055, 0.06, 0.1, 10), skin, 0, 1.52, 0);
  add(new THREE.SphereGeometry(0.125, 20, 16), skin, 0, 1.655, 0).scale.set(0.94, 1.06, 1);
  add(new THREE.IcosahedronGeometry(0.142, 1), hair, 0, 1.715, -0.022).scale.set(1.02, 0.82, 1.04);
  [-0.048, 0.048].forEach((x) => { add(new THREE.TorusGeometry(0.036, 0.007, 6, 18), frames, x, 1.665, 0.118); });
  add(new THREE.BoxGeometry(0.03, 0.008, 0.008), frames, 0, 1.668, 0.12);

  const arms = [-1, 1].map((side) => {
    const arm = limb(0.058, 0.62, blazer);
    arm.position.set(side * 0.255, 1.44, 0);
    arm.rotation.z = side * 0.09;
    group.add(arm);
    return arm;
  });
  const legs = [-1, 1].map((side) => {
    const leg = limb(0.078, 0.9, trousers);
    leg.position.set(side * 0.1, 0.92, 0);
    const shoe = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.07, 0.26), tee);
    shoe.position.set(0, -0.89, 0.05);
    shoe.castShadow = true;
    leg.add(shoe);
    group.add(leg);
    return leg;
  });

  /** @param {number} stride walking phase in radians; 0 stands still */
  function pose(stride) {
    const swing = Math.sin(stride) * 0.55;
    legs[0].rotation.x = swing;
    legs[1].rotation.x = -swing;
    arms[0].rotation.x = -swing * 0.7;
    arms[1].rotation.x = swing * 0.7;
  }
  return { group, pose };
}

/**
 * Drive the boarding scene.
 * @param {{ group: THREE.Group, pose: (stride:number) => void }} driver figure parented to the car
 * @param {(open:number) => void} setDoor
 * @param {number} t seconds since the scene started
 * @returns {boolean} true once the scene has finished
 */
export function playBoarding(driver, setDoor, t) {
  const { group } = driver;
  const walk = ease(Math.min(1, t / WALK_END));
  const climb = span(t, CLIMB);
  group.visible = climb < 1;
  group.position.lerpVectors(START, DOORSTEP, walk).lerp(SEAT, climb);
  // Face the way he is walking, then turn to face forward as he drops into the seat.
  const heading = Math.atan2(DOORSTEP.x - START.x, DOORSTEP.z - START.z);
  group.rotation.y = heading * (1 - climb);
  group.scale.setScalar(1 - 0.3 * climb);
  driver.pose(walk < 1 ? t * 9 : 0);
  setDoor(span(t, DOOR_OPEN) * (1 - span(t, DOOR_CLOSE)));
  return t >= BOARDING_SECONDS;
}
