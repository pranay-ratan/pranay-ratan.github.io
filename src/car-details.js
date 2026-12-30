// The bolt-on parts and the insides of the wheel arches: mirrors, front splitter, sill blades, rear
// diffuser and wipers. Built in the car's own coordinates (metres, +z forward), merged per material.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { CAR_DIMENSIONS } from './car-body.js';
import { openEdges } from './car-door.js';

const WELL_REACH = 0.03; // open edges this close to an arch circle belong to it
const DIFFUSER_FINS = Object.freeze([-0.54, -0.27, 0, 0.27, 0.54]);

/** A flat plate from an outline of [x, z] points at height y. */
function plate(outline, y, thickness) {
  const shape = new THREE.Shape(outline.map(([x, z]) => new THREE.Vector2(x, z)));
  return new THREE.ExtrudeGeometry(shape, { depth: thickness, bevelEnabled: true, bevelSize: 0.004, bevelThickness: 0.004, bevelSegments: 2 })
    .rotateX(Math.PI / 2).translate(0, y, 0);
}

const mirrorX = (outline) => [...outline, ...outline.map(([x, z]) => [-x, z]).reverse()];
const plain = (geometry) => {
  geometry.deleteAttribute('uv');
  return geometry.index ? geometry.toNonIndexed() : geometry;
};

function assemble(parts) {
  const group = new THREE.Group();
  parts.forEach(([material, geometries]) => {
    const mesh = new THREE.Mesh(mergeGeometries(geometries.map(plain)), material);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  });
  return group;
}

const createDarkTrim = () => new THREE.MeshPhysicalMaterial({ color: 0x0b0c0e, roughness: 0.38, metalness: 0.2, clearcoat: 0.6, clearcoatRoughness: 0.2 });

/**
 * A slim mirror on a blade stalk at the foot of the front pillar.
 * @param {1|-1} side +1 = driver's side
 * @param {THREE.Material} paint
 */
export function createMirror(side, paint) {
  const turned = (geometry) => geometry.rotateY(side * 0.16);
  return assemble([
    [paint, [turned(new RoundedBoxGeometry(0.16, 0.05, 0.1, 4, 0.022)).translate(side * 1.085, 0.9, 0.5)]],
    [createDarkTrim(), [
      new THREE.BoxGeometry(0.17, 0.014, 0.06).rotateZ(side * 0.4).translate(side * 0.965, 0.852, 0.5),
      turned(new RoundedBoxGeometry(0.15, 0.02, 0.09, 3, 0.009)).translate(side * 1.085, 0.873, 0.5),
    ]],
    [new THREE.MeshStandardMaterial({ color: 0xc8d2da, roughness: 0.03, metalness: 1 }), [turned(new RoundedBoxGeometry(0.14, 0.038, 0.012, 3, 0.005)).translate(side * 1.077, 0.9, 0.449)]],
  ]);
}

/** Everything bolted to the body itself. @returns {THREE.Group} */
export function createExterior() {
  const { noseZ, tailZ } = CAR_DIMENSIONS;
  const splitter = plate(mirrorX([[0.8, noseZ - 0.3], [0.79, noseZ - 0.13], [0.655, noseZ + 0.035]]), 0.125, 0.014);
  const winglets = [-1, 1].map((side) => new THREE.BoxGeometry(0.01, 0.06, 0.17).rotateY(side * -0.66).translate(side * 0.728, 0.15, noseZ - 0.06));
  const sills = [-1, 1].map((side) => plate([[side * 0.88, 0.78], [side * 0.985, 0.72], [side * 0.995, -0.76], [side * 0.88, -0.82]], 0.138, 0.012));
  const fins = DIFFUSER_FINS.map((x) => {
    const outline = new THREE.Shape([[0, 0.19], [0.34, 0.33], [0.4, 0.38], [0.4, 0.47], [0.2, 0.42]].map(([back, y]) => new THREE.Vector2(back, y)));
    return new THREE.ExtrudeGeometry(outline, { depth: 0.012, bevelEnabled: false }).rotateY(Math.PI / 2).translate(x - 0.006, 0, tailZ + 0.4);
  });
  const wipers = [0.08, -0.42].map((x) => new THREE.BoxGeometry(0.5, 0.008, 0.014).rotateY(0.07).translate(x + 0.14, 0.835, 1.035));
  return assemble([[createDarkTrim(), [splitter, ...winglets, ...sills, ...fins, ...wipers]]]);
}

/**
 * The dark liners inside the wheel arches: a wall swept inward from each arch's lip to the inner
 * panel, closed by a flat disc.
 * @param {THREE.BufferGeometry} shell body skin with the arches already cut
 */
export function createWheelWells(shell) {
  const { front, rear, wellInnerX } = CAR_DIMENSIONS;
  const { position } = shell.attributes;
  const point = (v) => new THREE.Vector3().fromBufferAttribute(position, v);
  const onArch = (p) => Math.abs(p.x) > wellInnerX - 0.02
    && [front, rear].some((w) => Math.abs(Math.hypot(p.z - w.z, p.y - w.y) - w.arch) < WELL_REACH);
  const inward = (p) => new THREE.Vector3(Math.sign(p.x) * wellInnerX, p.y, p.z);
  const walls = openEdges(shell)
    .map(([a, b]) => [point(a), point(b)])
    .filter((edge) => edge.every(onArch))
    .flatMap(([a, b]) => [a, inward(a), inward(b), a, inward(b), b]);
  const wall = new THREE.BufferGeometry().setFromPoints(walls);
  wall.computeVertexNormals();
  const discs = [front, rear].flatMap((w) => [-1, 1].map((side) => (
    new THREE.CircleGeometry(w.arch + 0.01, 40).rotateY(side * Math.PI / 2).translate(side * wellInnerX, w.y, w.z))));
  const material = new THREE.MeshStandardMaterial({ color: 0x08090a, roughness: 0.95, side: THREE.DoubleSide });
  const wells = new THREE.Mesh(mergeGeometries([wall, ...discs.map(plain)]), material);
  wells.receiveShadow = true;
  return wells;
}
