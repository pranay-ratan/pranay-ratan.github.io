// Building blocks for the landmark models: simple solids that merge into one mesh per material.
// Everything stands in a local frame with x = east, y = up, z = south.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const Y_AXIS = new THREE.Vector3(0, 1, 0);

/** Reduce any primitive to un-indexed position + normal so different primitives merge cleanly. */
function plain(geometry) {
  const flat = geometry.index ? geometry.toNonIndexed() : geometry;
  Object.keys(flat.attributes).filter((name) => name !== 'position' && name !== 'normal').forEach((name) => flat.deleteAttribute(name));
  if (!flat.attributes.normal) flat.computeVertexNormals();
  return flat;
}

/** Box standing on y0. */
export const box = (w, h, d, x = 0, y0 = 0, z = 0) => new THREE.BoxGeometry(w, h, d).translate(x, y0 + h / 2, z);

/** Upright cylinder or frustum standing on y0. */
export const drum = (rTop, rBottom, h, y0 = 0, sides = 16, x = 0, z = 0) => new THREE.CylinderGeometry(rTop, rBottom, h, sides).translate(x, y0 + h / 2, z);

/** Thin round member between two points. */
export function strut(a, b, radius, sides = 5) {
  const from = new THREE.Vector3(...a);
  const span = new THREE.Vector3(...b).sub(from);
  const length = span.length();
  const geometry = new THREE.CylinderGeometry(radius, radius, length, sides, 1, true);
  geometry.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(Y_AXIS, span.divideScalar(length)));
  return geometry.translate((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2);
}

/** Vertical prism: a plan outline of [x, z] points extruded upward from y0. */
export function prism(outline, y0, height) {
  const shape = new THREE.Shape(outline.map(([x, z]) => new THREE.Vector2(x, -z)));
  return new THREE.ExtrudeGeometry(shape, { depth: height, bevelEnabled: false }).rotateX(-Math.PI / 2).translate(0, y0, 0);
}

/** Wall: an elevation drawn in x/y, extruded to `depth` and centred on z = 0. */
export function wall(shape, depth, curveSegments = 8) {
  return new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false, curveSegments }).translate(0, 0, -depth / 2);
}

/** One mesh per material. `layers` is a list of [material, geometries]. */
export function assemble(layers) {
  const group = new THREE.Group();
  layers.forEach(([material, geometries]) => {
    const mesh = new THREE.Mesh(mergeGeometries(geometries.map(plain)), material);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  });
  return group;
}
