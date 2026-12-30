// Wheels: low-profile tyre with a moulded tread and sidewall, a forged star of bevelled twin spokes,
// drilled brake discs with a fixed caliper, and lug nuts.
// Built with the wheel axis along local +Y (outer face up), then tipped onto the car's X axis.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

const SPOKE_COUNT = 6;
const LUG_COUNT = 5;
const TREAD_PIXELS = Object.freeze([64, 512]);
const TREAD_REPEAT = 44;
const DISC_PIXELS = 512;

function canvasOf(width, height, draw) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  draw(canvas.getContext('2d'));
  return new THREE.CanvasTexture(canvas);
}

/** Height map wrapped round the tyre: v runs across it (inner wall, tread, outer wall), u repeats round it. */
function tyreRelief() {
  const [w, h] = TREAD_PIXELS;
  const texture = canvasOf(w, h, (ctx) => {
    ctx.fillStyle = '#999';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#111'; // grooves round the tyre
    [0.4, 0.47, 0.53, 0.6].forEach((v) => ctx.fillRect(0, v * h - 4, w, 8));
    ctx.strokeStyle = '#222'; // slanted sipes on the shoulders
    ctx.lineWidth = 5;
    [[0.3, 0.385], [0.615, 0.7]].forEach(([from, to]) => {
      ctx.beginPath();
      ctx.moveTo(w * 0.2, from * h);
      ctx.lineTo(w * 0.75, to * h);
      ctx.stroke();
    });
    ctx.fillStyle = '#ddd'; // moulded rings on the sidewalls
    [0.07, 0.1, 0.22, 0.78, 0.9, 0.93].forEach((v) => ctx.fillRect(0, v * h, w, 3));
  });
  texture.wrapS = THREE.RepeatWrapping;
  texture.repeat.set(TREAD_REPEAT, 1);
  texture.anisotropy = 4;
  return texture;
}

/** A brake disc face: brushed rings with rows of drilled holes. */
function discTexture() {
  const texture = canvasOf(DISC_PIXELS, DISC_PIXELS, (ctx) => {
    const c = DISC_PIXELS / 2;
    ctx.fillStyle = '#7d8187';
    ctx.fillRect(0, 0, DISC_PIXELS, DISC_PIXELS);
    for (let r = c * 0.5; r < c; r += 2) {
      const tone = 112 + ((r * 37) % 34);
      ctx.strokeStyle = `rgb(${tone}, ${tone + 3}, ${tone + 7})`;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(c, c, r, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.fillStyle = '#0a0a0b';
    for (let k = 0; k < 30; k += 1) {
      [0.66, 0.77, 0.88].forEach((r, ring) => {
        const a = ((k + ring * 0.33) / 30) * Math.PI * 2;
        ctx.beginPath();
        ctx.arc(c + Math.cos(a) * c * r, c + Math.sin(a) * c * r, 5, 0, Math.PI * 2);
        ctx.fill();
      });
    }
    ctx.beginPath();
    ctx.arc(c, c, c * 0.5, 0, Math.PI * 2);
    ctx.fill();
  });
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

const createMaterials = () => ({
  tyre: new THREE.MeshStandardMaterial({ color: 0x111112, roughness: 0.88, metalness: 0, bumpMap: tyreRelief(), bumpScale: 2.2 }),
  rim: new THREE.MeshPhysicalMaterial({ color: 0x14161a, roughness: 0.34, metalness: 0.9, clearcoat: 0.8, clearcoatRoughness: 0.12 }),
  cut: new THREE.MeshStandardMaterial({ color: 0xb9bec6, roughness: 0.24, metalness: 1 }),
  disc: new THREE.MeshStandardMaterial({ map: discTexture(), roughness: 0.36, metalness: 0.9 }),
  caliper: new THREE.MeshPhysicalMaterial({ color: 0xa8471c, roughness: 0.4, metalness: 0.2, clearcoat: 1, clearcoatRoughness: 0.1 }),
});
let shared = null;
const materials = () => {
  shared ??= createMaterials();
  return shared;
};

function tyreGeometry(radius, width, rimRadius) {
  const w = width / 2;
  const mid = (rimRadius + radius) / 2;
  const profile = [
    [rimRadius, -w * 0.82], [rimRadius + 0.012, -w * 0.96], [mid, -w], [radius - 0.022, -w * 0.94],
    [radius - 0.004, -w * 0.74], [radius, -w * 0.45], [radius, w * 0.45], [radius - 0.004, w * 0.74],
    [radius - 0.022, w * 0.94], [mid, w], [rimRadius + 0.012, w * 0.96], [rimRadius, w * 0.82],
  ].map(([r, y]) => new THREE.Vector2(r, y));
  return new THREE.LatheGeometry(new THREE.SplineCurve(profile).getPoints(30), 72);
}

const plain = (geometry) => {
  geometry.deleteAttribute('uv');
  return geometry.index ? geometry.toNonIndexed() : geometry;
};

/** One blade seen face-on, tapering from hub to rim, with a bevelled edge that catches the light. */
function bladeGeometry(inner, outer, rootWidth, tipWidth, depth, bevel) {
  const shape = new THREE.Shape([[inner, -rootWidth], [outer, -tipWidth], [outer, tipWidth], [inner, rootWidth]].map(([x, y]) => new THREE.Vector2(x, y)));
  return new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: true, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 2 }).rotateX(-Math.PI / 2);
}

const aroundHub = (count, make) => Array.from({ length: count }, (_, k) => make().rotateY((k / count) * Math.PI * 2));

function rimGeometry(rimRadius, width, faceY) {
  const outer = rimRadius - 0.006;
  // Each arm splits into a V toward the rim; a rib along its spine gives the forged look.
  const arms = aroundHub(SPOKE_COUNT, () => mergeGeometries([-1, 1].map((side) => plain(
    bladeGeometry(0.045, outer, 0.017, 0.0095, 0.02, 0.004).rotateY(side * 0.115).translate(0, faceY - 0.018, 0)))));
  const dish = [[outer, faceY + 0.016], [outer - 0.012, faceY + 0.012], [outer - 0.02, faceY - 0.02], [outer - 0.014, -width * 0.43]].map(([r, y]) => new THREE.Vector2(r, y));
  const barrel = new THREE.LatheGeometry(dish, 64);
  const hub = new THREE.CylinderGeometry(0.052, 0.07, 0.036, 32).translate(0, faceY - 0.006, 0);
  return mergeGeometries([...arms, plain(barrel), plain(hub)]);
}

/** Bright machined parts: the rim's edge, the centre cap and the lug nuts. */
function cutGeometry(rimRadius, faceY) {
  const edge = new THREE.TorusGeometry(rimRadius - 0.004, 0.0065, 8, 72).rotateX(Math.PI / 2).translate(0, faceY + 0.017, 0);
  const cap = new THREE.CylinderGeometry(0.021, 0.024, 0.008, 28).translate(0, faceY + 0.016, 0);
  const lugs = aroundHub(LUG_COUNT, () => new THREE.CylinderGeometry(0.0062, 0.0062, 0.014, 6).translate(0.037, faceY + 0.014, 0));
  return mergeGeometries([edge, cap, ...lugs].map(plain));
}

/**
 * @param {{radius:number, width:number}} spec
 * @param {1|-1} side +1 = right side of the car (outer face toward +x), -1 = left
 * @returns {{ pivot: THREE.Object3D, spinner: THREE.Object3D }} rotate pivot.rotation.y to steer, spinner.rotation.y to roll
 */
export function createWheel(spec, side) {
  const { radius, width } = spec;
  const rimRadius = radius - 0.072;
  const faceY = width * 0.34;
  const { tyre, rim, cut, disc, caliper } = materials();

  const spinner = new THREE.Group();
  const brake = new THREE.Mesh(new THREE.CylinderGeometry(rimRadius * 0.84, rimRadius * 0.84, 0.026, 56), disc);
  brake.position.y = faceY - 0.085;
  spinner.add(
    new THREE.Mesh(tyreGeometry(radius, width, rimRadius), tyre),
    new THREE.Mesh(rimGeometry(rimRadius, width, faceY), rim),
    new THREE.Mesh(cutGeometry(rimRadius, faceY), cut),
    brake,
  );

  const grip = new THREE.Mesh(new RoundedBoxGeometry(0.17, 0.062, 0.078, 3, 0.018), caliper);
  grip.position.set(-rimRadius * 0.5, faceY - 0.078, -rimRadius * 0.52);
  grip.rotation.y = -0.8;

  const tilt = new THREE.Group();
  tilt.rotation.z = -Math.PI / 2; // wheel axis (local +Y) -> car +X
  tilt.add(spinner, grip);

  const pivot = new THREE.Group();
  pivot.scale.x = side;
  pivot.add(tilt);
  pivot.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  return { pivot, spinner };
}
