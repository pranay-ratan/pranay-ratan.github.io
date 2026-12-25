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

/** Nudge vertices so tiers are ragged rather than perfect cones. The same point always moves the same way. */
function roughen(geometry, amount, seed) {
  const pos = geometry.attributes.position;
  const noise = (x, y, z) => { const s = Math.sin(x * 12.9 + y * 78.2 + z * 37.7 + seed) * 43758.5; return s - Math.floor(s) - 0.5; };
  for (let i = 0; i < pos.count; i += 1) {
    const [x, y, z] = [pos.getX(i), pos.getY(i), pos.getZ(i)].map((v) => Math.round(v * 1000) / 1000);
    const r = Math.hypot(x, z);
    if (r < 0.05) continue;
    pos.setXYZ(i, x + noise(x, y, z) * amount, y + noise(z, x, y) * amount * 0.7, z + noise(y, z, x) * amount);
  }
  return geometry;
}

function conifer() {
  const tiers = [[2.35, 3.6, 1.5], [1.95, 3.2, 3.1], [1.5, 2.8, 4.7], [1.05, 2.4, 6.2], [0.6, 1.9, 7.6]];
  return mergeGeometries([
    tint(new THREE.CylinderGeometry(0.17, 0.3, 2.6, 6).translate(0, 1.3, 0), 0x3b2b1f),
    ...tiers.map(([r, h, y], i) => tint(roughen(new THREE.ConeGeometry(r, h, 11, 1).translate(0, y + h / 2, 0), 0.5, i * 7), 0x2c5a3c, (t) => 0.42 + 0.75 * t)),
  ]);
}

function palm() {
  const fronds = Array.from({ length: 9 }, (_, k) => {
    // A long leaf that arches out and droops, folded slightly along its spine.
    const leaf = new THREE.PlaneGeometry(1.05, 4.4, 2, 5).translate(0, 2.2, 0);
    const pos = leaf.attributes.position;
    for (let i = 0; i < pos.count; i += 1) {
      const t = pos.getY(i) / 4.4;
      const x = pos.getX(i) * Math.sin(Math.PI * Math.min(1, t * 0.92 + 0.1));
      pos.setXYZ(i, x, 1.15 * Math.sin(t * 2.5) - t * t * 1.9 - Math.abs(x) * 0.45, t * 3.9);
    }
    const back = leaf.clone();
    back.index.array.reverse(); // both faces, without a double-sided material
    return [leaf, back].map((g) => tint(g.rotateY((k / 9) * Math.PI * 2 + (k % 2) * 0.12).translate(0, 8.9, 0), 0x4b8a3c, (t) => 0.55 + 0.5 * t));
  }).flat();
  const trunk = new THREE.CylinderGeometry(0.15, 0.27, 9, 7, 6).translate(0, 4.5, 0);
  const pos = trunk.attributes.position;
  for (let i = 0; i < pos.count; i += 1) pos.setX(i, pos.getX(i) + 0.5 * Math.sin((pos.getY(i) / 9) * Math.PI)); // a slight lean
  return mergeGeometries([tint(trunk, 0x8a6b4c, (t) => 0.7 + 0.4 * t), ...fronds]);
}

/** @param {'conifer'|'palm'} kind */
export function createTree(kind) {
  return {
    geometry: kind === 'palm' ? palm() : conifer(),
    material: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, flatShading: true }),
  };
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
