// The driver's door as a solid panel: the painted outer skin cut from the body, a dark inner skin a
// few centimetres in, a band closing the edge between them, and a trimmed door card. It lifts like
// a gullwing on a hinge along the roof rail, so it clears the body and the person getting in.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

const PANEL_DEPTH = 0.055;
const HINGE = Object.freeze([0.46, 1.2, 0]); // runs fore-aft just above the roof rail
const WINDOW_FROM_SPAN = 7; // the beltline
const SWING = 1.98; // radians at fully open: the sill edge ends up above head height

/** Edges that belong to one triangle only, as [a, b] in that triangle's winding order. */
export function openEdges(geometry) {
  const index = geometry.index.array;
  const seen = new Map();
  for (let i = 0; i < index.length; i += 3) {
    for (let e = 0; e < 3; e += 1) {
      const a = index[i + e];
      const b = index[i + ((e + 1) % 3)];
      const reverse = `${b}:${a}`;
      if (seen.has(reverse)) seen.delete(reverse);
      else seen.set(`${a}:${b}`, [a, b]);
    }
  }
  return [...seen.values()];
}

/** A copy of a skin moved `depth` inward along its normals, facing the other way. */
function innerSkin(geometry, depth) {
  const { position, normal } = geometry.attributes;
  const positions = new Float32Array(position.count * 3);
  const normals = new Float32Array(position.count * 3);
  for (let v = 0; v < position.count; v += 1) {
    positions.set([
      position.getX(v) - normal.getX(v) * depth,
      position.getY(v) - normal.getY(v) * depth,
      position.getZ(v) - normal.getZ(v) * depth,
    ], v * 3);
    normals.set([-normal.getX(v), -normal.getY(v), -normal.getZ(v)], v * 3);
  }
  const source = geometry.index.array;
  const glazed = (v) => geometry.attributes.aSpan.getX(v) >= WINDOW_FROM_SPAN;
  const indices = [];
  for (let i = 0; i < source.length; i += 3) {
    if (glazed(source[i]) && glazed(source[i + 1]) && glazed(source[i + 2])) continue; // the window stays clear
    indices.push(source[i], source[i + 2], source[i + 1]);
  }
  const inner = new THREE.BufferGeometry();
  inner.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  inner.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  inner.setIndex(indices);
  return inner;
}

/**
 * A band from a skin's open edge to the same edge `depth` further in, facing away from the skin:
 * the visible thickness of a door, or the jamb around an opening.
 * @param {THREE.BufferGeometry} geometry indexed skin with normals
 * @param {number} depth
 * @param {(x:number, y:number, z:number) => boolean} [keep] which edge points to include
 */
export function edgeBand(geometry, depth, keep = () => true) {
  const { position, normal } = geometry.attributes;
  const outer = (v) => new THREE.Vector3().fromBufferAttribute(position, v);
  const inner = (v) => outer(v).addScaledVector(new THREE.Vector3().fromBufferAttribute(normal, v), -depth);
  const points = openEdges(geometry)
    .filter(([a, b]) => [a, b].every((v) => keep(position.getX(v), position.getY(v), position.getZ(v))))
    .flatMap(([a, b]) => [outer(a), inner(a), inner(b), outer(a), inner(b), outer(b)]);
  const band = new THREE.BufferGeometry().setFromPoints(points);
  band.computeVertexNormals();
  return band;
}

/** Door card on the lower panel: armrest, a tan insert, a grab bar and a thin light line. */
function doorCardGeometries() {
  const box = (w, h, d, radius) => new RoundedBoxGeometry(w, h, d, 3, radius);
  const lean = 0.07; // the lower panel leans out slightly toward the shoulder line
  const place = (geometry, y, inset) => geometry.rotateZ(-lean).translate(0.9 + (y - 0.45) * lean - inset, y, 0.06);
  return {
    trim: [place(box(0.075, 0.06, 1.0, 0.025), 0.53, 0.03), place(box(0.03, 0.12, 0.7, 0.012), 0.3, 0.012)],
    accent: [place(box(0.016, 0.13, 0.96, 0.006), 0.41, 0.004)],
    metal: [place(box(0.02, 0.022, 0.2, 0.008), 0.575, 0.06).translate(0, 0, 0.18)],
    glow: [place(new THREE.BoxGeometry(0.006, 0.006, 0.96), 0.335, 0.008)],
  };
}

/**
 * @param {THREE.BufferGeometry} skin the door's outer skin, in the car's coordinates
 * @param {THREE.Material} paint the body paint
 * @param {THREE.Material} glass the window glass
 * @param {object} materials cabin materials from createCabinMaterials()
 * @returns {{ pivot: THREE.Group, panel: THREE.Group, setOpen: (open:number) => void }} hang parts that lift with the door on `panel`
 */
export function createDoor(skin, paint, glass, materials) {
  const pivot = new THREE.Group();
  pivot.position.set(...HINGE);
  const panel = new THREE.Group();
  panel.position.set(...HINGE).negate();
  pivot.add(panel);

  const outer = new THREE.Mesh(skin, paint);
  outer.castShadow = true;
  outer.receiveShadow = true;

  const lining = new THREE.Group();
  const backing = mergeGeometries([innerSkin(skin, PANEL_DEPTH).toNonIndexed(), edgeBand(skin, PANEL_DEPTH)]);
  lining.add(new THREE.Mesh(backing, materials.trim));
  Object.entries(doorCardGeometries()).forEach(([key, list]) => {
    list.forEach((geometry) => geometry.deleteAttribute('uv'));
    lining.add(new THREE.Mesh(mergeGeometries(list.map((g) => (g.index ? g.toNonIndexed() : g))), materials[key]));
  });
  lining.traverse((o) => { if (o.isMesh) o.castShadow = true; });
  panel.add(outer, new THREE.Mesh(skin, glass), lining);

  /** @param {number} open 0 = shut, 1 = fully raised */
  function setOpen(open) {
    pivot.rotation.z = SWING * open;
  }
  return { pivot, panel, setOpen };
}
