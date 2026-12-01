// A stylised 3D Pranay: curly dark hair, glasses, navy blazer over a white tee, dark trousers and
// white sneakers. Built from smooth lofted forms on a small skeleton (pelvis, spine, head, two-bone
// arms and legs), so he can walk, duck and sit. Metres, facing +z, his left is +x.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

/** Skeleton measurements. Standing, the pelvis joint is `hipHeight` above the ground. */
export const BODY = Object.freeze({
  hipHeight: 0.93,
  hipHalfWidth: 0.092,
  hipDrop: 0.02,
  thigh: 0.43,
  shin: 0.42,
  ankleHeight: 0.06,
  waist: 0.1,
  shoulderHalfWidth: 0.198,
  shoulderHeight: 0.4,
  upperArm: 0.29,
  forearm: 0.25,
  neckHeight: 0.5,
});

const TORSO_POWER = 2.6;
// Blazer cross-sections in the torso's frame (origin at the waist joint): [y, half-width, half-depth].
const TORSO_RINGS = Object.freeze([
  [-0.2, 0.186, 0.125], [-0.08, 0.18, 0.122], [0.05, 0.166, 0.113], [0.2, 0.186, 0.126],
  [0.33, 0.206, 0.134], [0.405, 0.216, 0.118], [0.445, 0.19, 0.104], [0.47, 0.13, 0.086], [0.487, 0.078, 0.07],
]);
const BUTTON_Y = 0.12; // where the blazer closes
const COLLAR_Y = 0.468;
const HAIR_CURLS = 170;

const ring = ([y, rx, rz, cz = 0]) => ({ y, rx, rz, cz });

/**
 * A capped tube through elliptical rings (bottom to top). `power` above 2 squares the section off
 * toward a rounded rectangle, which reads as tailoring on a torso.
 */
function loft(rings, { segments = 20, power = 2 } = {}) {
  const positions = [];
  const indices = [];
  const exponent = 2 / power;
  rings.forEach(({ y, rx, rz, cz }) => {
    for (let k = 0; k < segments; k += 1) {
      const a = (k / segments) * Math.PI * 2;
      const c = Math.cos(a);
      const s = Math.sin(a);
      positions.push(rx * Math.sign(c) * Math.abs(c) ** exponent, y, cz + rz * Math.sign(s) * Math.abs(s) ** exponent);
    }
  });
  const last = rings.length - 1;
  const at = (i, k) => i * segments + (k % segments);
  for (let i = 0; i < last; i += 1) {
    for (let k = 0; k < segments; k += 1) {
      indices.push(at(i, k), at(i + 1, k), at(i, k + 1), at(i, k + 1), at(i + 1, k), at(i + 1, k + 1));
    }
  }
  const bottom = positions.length / 3;
  positions.push(0, rings[0].y, rings[0].cz, 0, rings[last].y, rings[last].cz);
  for (let k = 0; k < segments; k += 1) {
    indices.push(bottom, at(0, k), at(0, k + 1), bottom + 1, at(last, k + 1), at(last, k));
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

/** A limb segment hanging from the origin down -y, tapering from `top` to `bottom` radius, with rounded ends. */
function limbGeometry(length, top, bottom) {
  return loft([
    [-length - bottom * 0.55, bottom * 0.5, bottom * 0.5], [-length - bottom * 0.2, bottom * 0.92, bottom * 0.92],
    [-length, bottom, bottom], [-length * 0.45, (top + bottom) / 2 + 0.003, (top + bottom) / 2 + 0.003],
    [0, top, top], [top * 0.35, top * 0.86, top * 0.86], [top * 0.6, top * 0.5, top * 0.5],
  ].map(ring), { segments: 14 });
}

/** Half-width and half-depth of the blazer at height y (torso frame). */
function torsoSection(y) {
  const found = TORSO_RINGS.findIndex(([ringY]) => ringY >= y);
  const i = found === -1 ? TORSO_RINGS.length - 1 : Math.max(1, found);
  const [y0, rx0, rz0] = TORSO_RINGS[i - 1];
  const [y1, rx1, rz1] = TORSO_RINGS[i];
  const t = Math.min(1, Math.max(0, (y - y0) / (y1 - y0)));
  return [rx0 + (rx1 - rx0) * t, rz0 + (rz1 - rz0) * t];
}

/** Depth of the blazer's front surface at (x, y). */
function chestZ(x, y) {
  const [rx, rz] = torsoSection(y);
  return rz * (1 - Math.min(1, Math.abs(x / rx)) ** TORSO_POWER) ** (1 / TORSO_POWER);
}

/** A patch lying on the chest between two x edges that vary with height, lifted `lift` off the cloth. */
function chestPatch(yBottom, yTop, edges, lift, rows = 18, columns = 5) {
  const positions = [];
  const indices = [];
  for (let r = 0; r <= rows; r += 1) {
    const y = yBottom + ((yTop - yBottom) * r) / rows;
    const [x0, x1] = edges(y);
    for (let c = 0; c <= columns; c += 1) {
      const x = x0 + ((x1 - x0) * c) / columns;
      positions.push(x, y, chestZ(x, y) + lift);
    }
  }
  const at = (r, c) => r * (columns + 1) + c;
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < columns; c += 1) indices.push(at(r, c), at(r, c + 1), at(r + 1, c), at(r + 1, c), at(r, c + 1), at(r + 1, c + 1));
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

/** Half-width of the tee showing between the lapels: a V from the collar down to the button. */
const teeHalfWidth = (y) => 0.08 * Math.max(0, (y - BUTTON_Y) / (COLLAR_Y - BUTTON_Y)) ** 0.85;

/** Lapel width at height y: widens up to a notch at the chest, then a narrower collar. */
function lapelWidth(y) {
  const t = (y - BUTTON_Y) / (COLLAR_Y - BUTTON_Y);
  if (t < 0.6) return 0.008 + 0.056 * (t / 0.6);
  return t < 0.66 ? 0.042 : 0.042 - 0.012 * ((t - 0.66) / 0.34);
}

/** Deterministic pseudo-random numbers in [0, 1), so the hair is the same on every visit. */
function seededRandom(seed) {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state / 4294967296;
  };
}

/** Curly hair: a cloud of small soft tufts over the crown, sides and nape, with extra height on top. */
function hairGeometry() {
  const random = seededRandom(7);
  const golden = Math.PI * (3 - Math.sqrt(5));
  const tufts = [];
  for (let i = 0; i < HAIR_CURLS; i += 1) {
    const y = 1 - (2 * (i + 0.5)) / HAIR_CURLS;
    const r = Math.sqrt(1 - y * y);
    const dir = new THREE.Vector3(Math.cos(i * golden) * r, y, Math.sin(i * golden) * r);
    const overFace = dir.z > 0.34 && dir.y < 0.56;
    const belowHairline = dir.z < -0.3 ? dir.y < -0.42 : dir.y < 0.02;
    if (overFace || belowHairline) continue;
    const lift = 1 + 0.07 * random() + (dir.y > 0.5 ? 0.14 : 0);
    const tuft = new THREE.IcosahedronGeometry(0.027 + 0.012 * random(), 1);
    tuft.translate(dir.x * 0.084 * lift, 0.152 + dir.y * 0.098 * lift, -0.012 + dir.z * 0.1 * lift + (dir.z > 0.34 ? 0.008 : 0));
    tufts.push(tuft);
  }
  const merged = mergeGeometries(tufts);
  merged.deleteAttribute('uv');
  return merged;
}

function createMaterials() {
  const standard = (color, roughness, extra = {}) => new THREE.MeshStandardMaterial({ color, roughness, ...extra });
  return {
    skin: standard(0xa9714d, 0.62),
    hair: standard(0x15110f, 0.8),
    blazer: standard(0x1c2843, 0.72),
    lapel: standard(0x263558, 0.6),
    tee: standard(0xf1f0ec, 0.8),
    trousers: standard(0x17191f, 0.78),
    shoe: standard(0xf4f3ef, 0.55),
    sole: standard(0xd2d1cb, 0.7),
    frames: standard(0x0a0a0c, 0.3, { metalness: 0.5 }),
    feature: standard(0x2a1a14, 0.7),
    lens: new THREE.MeshPhysicalMaterial({ color: 0xcfe0ff, roughness: 0.05, metalness: 0.2, transparent: true, opacity: 0.22 }),
  };
}

function part(geometry, material, parent, position = [0, 0, 0]) {
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.set(...position);
  mesh.castShadow = material.transparent !== true;
  parent.add(mesh);
  return mesh;
}

function joint(parent, position) {
  const group = new THREE.Group();
  group.position.set(...position);
  parent.add(group);
  return group;
}

function buildHead(head, materials) {
  const skull = loft([
    [0.018, 0.03, 0.03, 0.042], [0.045, 0.058, 0.062, 0.02], [0.095, 0.073, 0.086, 0.008], [0.15, 0.077, 0.094, 0],
    [0.2, 0.074, 0.092, -0.004], [0.236, 0.056, 0.072, -0.008], [0.252, 0.022, 0.03, -0.008],
  ].map(ring));
  part(skull, materials.skin, head);
  part(hairGeometry(), materials.hair, head);
  const ear = new THREE.SphereGeometry(0.02, 10, 8).scale(0.5, 1, 0.7);
  const nose = new THREE.ConeGeometry(0.017, 0.042, 4).rotateX(1.2);
  [-1, 1].forEach((side) => {
    part(ear, materials.skin, head, [side * 0.077, 0.132, -0.004]);
    part(new THREE.SphereGeometry(0.0085, 8, 6).scale(1.2, 0.8, 0.5), materials.feature, head, [side * 0.034, 0.151, 0.083]);
    part(new THREE.BoxGeometry(0.032, 0.007, 0.008), materials.hair, head, [side * 0.035, 0.18, 0.084]).rotation.z = side * -0.1;
    part(new THREE.TorusGeometry(0.029, 0.0045, 6, 24).scale(1.1, 0.9, 1), materials.frames, head, [side * 0.036, 0.152, 0.097]);
    part(new THREE.CircleGeometry(0.028, 20).scale(1.1, 0.9, 1), materials.lens, head, [side * 0.036, 0.152, 0.097]);
    part(new THREE.BoxGeometry(0.004, 0.005, 0.1), materials.frames, head, [side * 0.072, 0.155, 0.048]).rotation.y = side * 0.06;
  });
  part(nose, materials.skin, head, [0, 0.118, 0.098]);
  part(new THREE.BoxGeometry(0.016, 0.005, 0.005), materials.frames, head, [0, 0.158, 0.097]);
  part(new THREE.BoxGeometry(0.034, 0.005, 0.004), materials.feature, head, [0, 0.066, 0.083]);
}

function buildTorso(torso, materials) {
  part(loft(TORSO_RINGS.map(ring), { segments: 28, power: TORSO_POWER }), materials.blazer, torso);
  part(chestPatch(BUTTON_Y, COLLAR_Y, (y) => [-teeHalfWidth(y), teeHalfWidth(y)], 0.004), materials.tee, torso);
  const lapels = [-1, 1].map((side) => chestPatch(BUTTON_Y, COLLAR_Y, (y) => {
    const inner = side * teeHalfWidth(y);
    const outer = side * (teeHalfWidth(y) + lapelWidth(y));
    return side > 0 ? [inner, outer] : [outer, inner];
  }, 0.012));
  part(mergeGeometries(lapels), materials.lapel, torso);
  part(new THREE.TorusGeometry(0.057, 0.013, 8, 20).rotateX(Math.PI / 2 + 0.22), materials.tee, torso, [0, 0.482, 0.01]);
  part(new THREE.CylinderGeometry(0.05, 0.057, 0.11, 14), materials.skin, torso, [0, 0.525, 0.002]);
}

function buildHand(hand, materials) {
  const rounded = (w, h, d, radius) => new RoundedBoxGeometry(w, h, d, 2, radius);
  const shapes = [
    rounded(0.034, 0.09, 0.074, 0.016).translate(0, -0.045, 0.004),
    rounded(0.028, 0.075, 0.066, 0.014).translate(0, -0.0375, 0).rotateX(-0.3).translate(0, -0.082, 0.006),
    new THREE.CapsuleGeometry(0.0115, 0.036, 3, 8).rotateX(-0.5).translate(0, -0.052, 0.045),
  ].map((geometry) => { geometry.deleteAttribute('uv'); return geometry.index ? geometry.toNonIndexed() : geometry; });
  part(mergeGeometries(shapes), materials.skin, hand);
}

function buildShoe(foot, materials) {
  const ground = -BODY.ankleHeight;
  part(new RoundedBoxGeometry(0.1, 0.03, 0.275, 2, 0.013), materials.sole, foot, [0, ground + 0.015, 0.056]);
  const upper = mergeGeometries([
    new THREE.SphereGeometry(1, 16, 10).scale(0.047, 0.046, 0.128).translate(0, ground + 0.036, 0.062),
    new THREE.CylinderGeometry(0.043, 0.046, 0.06, 12).translate(0, ground + 0.058, -0.022),
  ]);
  part(upper, materials.shoe, foot);
}

/**
 * @returns {{ group: THREE.Group, pelvis: THREE.Group, torso: THREE.Group, head: THREE.Group,
 *   arms: {shoulder: THREE.Group, elbow: THREE.Group, hand: THREE.Group}[],
 *   legs: {hip: THREE.Group, knee: THREE.Group, foot: THREE.Group}[] }}
 *   about 1.8 m tall, standing on y = 0; arms[0] and legs[0] are his left (+x)
 */
export function createFigure() {
  const materials = createMaterials();
  const group = new THREE.Group();
  const pelvis = joint(group, [0, BODY.hipHeight, 0]);
  part(loft([[-0.12, 0.15, 0.1], [-0.02, 0.166, 0.112], [0.1, 0.15, 0.1]].map(ring), { power: 2.4 }), materials.trousers, pelvis);

  const torso = joint(pelvis, [0, BODY.waist, 0]);
  buildTorso(torso, materials);
  const head = joint(torso, [0, BODY.neckHeight, 0.005]);
  buildHead(head, materials);

  const upperArm = limbGeometry(BODY.upperArm, 0.055, 0.046);
  const forearm = limbGeometry(BODY.forearm, 0.046, 0.038);
  const thigh = limbGeometry(BODY.thigh, 0.086, 0.062);
  const shin = limbGeometry(BODY.shin, 0.06, 0.047);
  const sides = [1, -1];

  const arms = sides.map((side) => {
    const shoulder = joint(torso, [side * BODY.shoulderHalfWidth, BODY.shoulderHeight, 0]);
    part(upperArm, materials.blazer, shoulder);
    const elbow = joint(shoulder, [0, -BODY.upperArm, 0]);
    part(forearm, materials.blazer, elbow);
    const hand = joint(elbow, [0, -BODY.forearm, 0]);
    buildHand(hand, materials);
    return { shoulder, elbow, hand };
  });
  const legs = sides.map((side) => {
    const hip = joint(pelvis, [side * BODY.hipHalfWidth, -BODY.hipDrop, 0]);
    part(thigh, materials.trousers, hip);
    const knee = joint(hip, [0, -BODY.thigh, 0]);
    part(shin, materials.trousers, knee);
    const foot = joint(knee, [0, -BODY.shin, 0]);
    buildShoe(foot, materials);
    return { hip, knee, foot };
  });
  return { group, pelvis, torso, head, arms, legs };
}
