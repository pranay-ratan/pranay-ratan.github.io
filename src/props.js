// Street-level props drawn many times over: trees and traffic. Each is one merged geometry with its
// colours baked into the vertices, so a whole forest or fleet is a single draw call.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/** Bake a colour into a geometry; `shade(y01)` can vary it from the bottom (0) to the top (1). */
function tint(geometry, color, shade = () => 1) {
  const geo = geometry.index ? geometry.toNonIndexed() : geometry;
  geo.computeVertexNormals();
  geo.computeBoundingBox();
  const { min, max } = geo.boundingBox;
  const base = new THREE.Color(color);
  const pos = geo.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i += 1) {
    const k = shade((pos.getY(i) - min.y) / Math.max(1e-6, max.y - min.y));
    colors.set([base.r * k, base.g * k, base.b * k], i * 3);
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.deleteAttribute('uv');
  return geo;
}

/** A flat spray of fir seen from above: a stem, side twigs that shorten toward the tip, needles on all of it. */
function sprayTexture() {
  const canvas = document.createElement('canvas');
  [canvas.width, canvas.height] = [128, 256];
  const ctx = canvas.getContext('2d');
  const line = (x0, y0, x1, y1, width, shade) => {
    ctx.strokeStyle = `rgb(${shade * 0.68}, ${shade}, ${shade * 0.5})`;
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    ctx.stroke();
  };
  const twig = (x, y, angle, length, seed) => {
    for (let d = 0; d < length; d += 2.6) {
      const [px, py] = [x + Math.cos(angle) * d, y + Math.sin(angle) * d];
      const needle = 11 * (1 - (d / length) * 0.45);
      const shade = 120 + ((seed * 31 + d * 17) % 90);
      [-0.75, 0.75].forEach((turn) => line(px, py, px + Math.cos(angle + turn) * needle, py + Math.sin(angle + turn) * needle, 2.3, shade));
    }
  };
  for (let i = 0; i < 15; i += 1) {
    const y = 244 - i * 15;
    const length = 56 * Math.min(1, 0.45 + i * 0.16) * (1 - (i / 15) ** 2.2) + 6;
    twig(64, y, -Math.PI / 2 + 1.02, length, i);
    twig(64, y, -Math.PI / 2 - 1.02, length, i + 40);
  }
  twig(64, 252, -Math.PI / 2, 236, 7);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

const FIR = Object.freeze({ height: 9.6, firstBranch: 1.1, whorls: 19, reach: 2.6 });

/** One branch: a spray that leaves the trunk, sags under its own weight and lifts at the tip. */
function firBranch(length, width, angle, y, shade) {
  const card = new THREE.PlaneGeometry(width, length, 2, 2).translate(0, length / 2, 0);
  const pos = card.attributes.position;
  const normals = card.attributes.normal;
  const colors = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i += 1) {
    const x = pos.getX(i);
    const t = pos.getY(i) / length;
    pos.setXYZ(i, x, -length * (0.42 * t - 0.12 * t * t) - Math.abs(x) * 0.42, t * length);
    normals.setXYZ(i, x * 0.4, 0.75, 0.75); // lit as part of one full crown, not as a flat card
    colors.fill(shade * (0.42 + 0.68 * t), i * 3, i * 3 + 3);
  }
  card.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return card.rotateY(angle).translate(0, y, 0).toNonIndexed();
}

function conifer() {
  const { height, firstBranch, whorls, reach } = FIR;
  const branches = Array.from({ length: whorls }, (_, k) => {
    const t = k / (whorls - 1);
    const length = 0.35 + reach * (1 - t) ** 0.85;
    const count = t > 0.8 ? 4 : 5;
    return Array.from({ length: count }, (__, i) => {
      const wobble = Math.sin(k * 12.9 + i * 78.2);
      const reachHere = length * (1 + wobble * 0.2);
      return firBranch(reachHere, reachHere * 0.78 + 0.3, ((i + (k % 2) * 0.5) / count) * Math.PI * 2 + wobble * 0.16, firstBranch + (height - firstBranch - 0.3) * t ** 0.92 + wobble * 0.26, 0.72 + 0.34 * t);
    });
  }).flat();
  return mergeGeometries(branches);
}

const firTrunk = () => tint(new THREE.CylinderGeometry(0.03, 0.24, 9.2, 6, 1, true).translate(0, 4.6, 0), 0x3b2b1f);

/** One palm frond: a stiff rib with long leaflets that shorten toward the tip. */
function frondTexture() {
  const canvas = document.createElement('canvas');
  [canvas.width, canvas.height] = [128, 512];
  const ctx = canvas.getContext('2d');
  for (let i = 0; i < 62; i += 1) {
    const t = i / 62;
    const y = 470 - i * 7.3;
    const length = 60 * Math.sin(Math.PI * Math.min(1, t * 0.86 + 0.14)) ** 0.7;
    [-1, 1].forEach((side) => {
      const shade = 128 + ((i * 47 + side * 13) % 70);
      ctx.fillStyle = `rgb(${shade * 0.66}, ${shade}, ${shade * 0.34})`;
      ctx.beginPath();
      ctx.moveTo(64, y + 4);
      ctx.quadraticCurveTo(64 + side * length * 0.6, y - 14, 64 + side * length, y - 30 - t * 26);
      ctx.quadraticCurveTo(64 + side * length * 0.5, y - 22, 64, y - 4);
      ctx.fill();
    });
  }
  ctx.fillStyle = 'rgb(150, 140, 74)';
  ctx.fillRect(61.5, 14, 5, 498);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

const PALM_HEIGHT = 9;

/** A frond arching out of the crown: `lift` is how steeply it leaves it, 1 = nearly upright, 0 = hanging. */
function palmFrond(length, angle, lift) {
  const card = new THREE.PlaneGeometry(1.5, length, 2, 6).translate(0, length / 2, 0);
  const pos = card.attributes.position;
  const normals = card.attributes.normal;
  const colors = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i += 1) {
    const x = pos.getX(i);
    const t = pos.getY(i) / length;
    pos.setXYZ(i, x * 0.92, length * (lift * 0.85 * t - 0.72 * t * t) - Math.abs(x) * 0.5, length * (0.86 * t - 0.14 * t * t));
    normals.setXYZ(i, x * 0.35, 0.85, 0.5);
    colors.fill(0.5 + 0.6 * t, i * 3, i * 3 + 3);
  }
  card.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return card.rotateY(angle).translate(0, PALM_HEIGHT - 0.08, 0).toNonIndexed();
}

const palmCrown = () => mergeGeometries([[7, 1.05, 3.5], [8, 0.62, 4.1], [7, 0.1, 3.7]].flatMap(([count, lift, length], ring) => (
  Array.from({ length: count }, (_, k) => palmFrond(length * (1 + 0.12 * Math.sin(k * 5.1 + ring)), ((k + ring * 0.4) / count) * Math.PI * 2, lift + 0.14 * Math.sin(k * 3.7)))
)));

function palmTrunk() {
  const trunk = new THREE.CylinderGeometry(0.13, 0.25, PALM_HEIGHT, 8, 22).translate(0, PALM_HEIGHT / 2, 0);
  const pos = trunk.attributes.position;
  for (let i = 0; i < pos.count; i += 1) {
    const y = pos.getY(i);
    const ring = Math.round((y / PALM_HEIGHT) * 22) % 2 ? 1.12 : 0.94; // the scars of old fronds
    pos.setXYZ(i, pos.getX(i) * ring + 0.5 * Math.sin((y / PALM_HEIGHT) * Math.PI), y, pos.getZ(i) * ring); // and a slight lean
  }
  return tint(trunk, 0x857059, (t) => 0.6 + 0.4 * t);
}

/**
 * @param {'conifer'|'palm'} kind
 * @returns {ReadonlyArray<{geometry: THREE.BufferGeometry, material: THREE.Material}>} the parts of one tree
 */
export function createTree(kind) {
  const solid = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, flatShading: true });
  const foliage = (map) => new THREE.MeshStandardMaterial({ map, vertexColors: true, roughness: 0.8, side: THREE.DoubleSide, alphaTest: 0.3, alphaToCoverage: true });
  if (kind === 'palm') return [{ geometry: palmCrown(), material: foliage(frondTexture()) }, { geometry: palmTrunk(), material: solid }];
  return [{ geometry: conifer(), material: foliage(sprayTexture()) }, { geometry: firTrunk(), material: solid }];
}

/** A side profile extruded across the car's width. */
function hull(points, width, bevel) {
  const shape = new THREE.Shape(points.map(([z, y]) => new THREE.Vector2(z, y)));
  const depth = width - bevel * 2;
  return new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: true, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 2, steps: 1 })
    .translate(0, 0, -depth / 2).rotateY(-Math.PI / 2);
}

/**
 * Everyday traffic: `body` takes each car's paint through the instance colour, `trim` is glass, tyres and
 * bumpers, and the lamps are their own meshes so they can glow at night. Points +z, sits on y = 0.
 */
export function createTraffic() {
  const body = tint(hull([[-2.1, 0.42], [-2.12, 0.86], [-1.95, 0.96], [0.95, 0.94], [1.95, 0.78], [2.12, 0.62], [2.1, 0.4]], 1.82, 0.08), 0xffffff);
  const roof = tint(hull([[-1.0, 1.38], [-0.2, 1.42], [0.18, 1.36], [0.1, 1.33], [-1.0, 1.33]], 1.36, 0.04), 0xffffff);
  const cabin = tint(hull([[-1.75, 0.94], [-1.0, 1.35], [0.15, 1.35], [1.05, 0.92]], 1.5, 0.05), 0x0d1218);
  const wheels = [[0.8, 1.32], [-0.8, 1.32], [0.8, -1.3], [-0.8, -1.3]].map(([x, z]) => tint(new THREE.CylinderGeometry(0.33, 0.33, 0.24, 14).rotateZ(Math.PI / 2).translate(x, 0.33, z), 0x0a0a0b));
  const lamp = (z, y) => mergeGeometries([-0.62, 0.62].map((x) => new THREE.BoxGeometry(0.4, 0.11, 0.06).translate(x, y, z)));
  return {
    body: { geometry: mergeGeometries([body, roof]), material: new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.32, metalness: 0.45, clearcoat: 0.8, clearcoatRoughness: 0.15 }) },
    trim: { geometry: mergeGeometries([cabin, ...wheels]), material: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.2, metalness: 0.5 }) },
    head: { geometry: lamp(2.17, 0.66), material: new THREE.MeshBasicMaterial({ color: 0xffffff }) },
    tail: { geometry: lamp(-2.17, 0.8), material: new THREE.MeshBasicMaterial({ color: 0xff2020 }) },
  };
}
