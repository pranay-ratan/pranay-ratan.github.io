// Wheels: thin low-profile tyre, black six-spoke star over a bright machined face, and a caliper.
// Built with the wheel axis along local +Y (outer face up), then tipped onto the car's X axis.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const SPOKE_COUNT = 6;

const MATERIALS = Object.freeze({
  tire: new THREE.MeshStandardMaterial({ color: 0x0b0b0c, roughness: 0.86, metalness: 0 }),
  rimDark: new THREE.MeshStandardMaterial({ color: 0x0c0d0f, roughness: 0.32, metalness: 0.85 }),
  rimMetal: new THREE.MeshStandardMaterial({ color: 0xa9aeb6, roughness: 0.3, metalness: 1 }),
  disc: new THREE.MeshStandardMaterial({ color: 0x4b4f56, roughness: 0.45, metalness: 0.9 }),
  caliper: new THREE.MeshStandardMaterial({ color: 0x1a1b1e, roughness: 0.4, metalness: 0.5 }),
});

function tireGeometry(radius, width, rimRadius) {
  const w = width / 2;
  const mid = (rimRadius + radius) / 2;
  const profile = [
    [rimRadius, -w * 0.82], [rimRadius + 0.012, -w * 0.96], [mid, -w], [radius - 0.022, -w * 0.94],
    [radius - 0.004, -w * 0.74], [radius, -w * 0.45], [radius, w * 0.45], [radius - 0.004, w * 0.74],
    [radius - 0.022, w * 0.94], [mid, w], [rimRadius + 0.012, w * 0.96], [rimRadius, w * 0.82],
  ].map(([r, y]) => new THREE.Vector2(r, y));
  return new THREE.LatheGeometry(profile, 56);
}

/** Six slim blade spokes (a star), each tapering toward the rim, plus the outer lip and hub. */
function spokesGeometry(rimRadius, faceY) {
  const inner = 0.05;
  const outer = rimRadius - 0.004;
  const length = outer - inner;
  const spokes = Array.from({ length: SPOKE_COUNT }, (_, k) => {
    const blade = new THREE.BoxGeometry(length, 0.03, 0.062);
    // Taper: narrow the blade toward the rim and rake its face back toward the hub.
    const pos = blade.attributes.position;
    for (let i = 0; i < pos.count; i += 1) {
      const t = (pos.getX(i) + length / 2) / length;
      pos.setZ(i, pos.getZ(i) * (1 - 0.55 * t));
      pos.setY(i, pos.getY(i) - 0.02 * (1 - t));
    }
    blade.computeVertexNormals();
    blade.translate(inner + length / 2, faceY, 0);
    blade.rotateY((k / SPOKE_COUNT) * Math.PI * 2);
    return blade;
  });
  const lip = new THREE.TorusGeometry(rimRadius - 0.004, 0.012, 8, 56);
  lip.rotateX(Math.PI / 2);
  lip.translate(0, faceY + 0.012, 0);
  const hub = new THREE.CylinderGeometry(0.05, 0.062, 0.04, 6);
  hub.translate(0, faceY + 0.004, 0);
  return mergeGeometries([...spokes, lip, hub]);
}

function darkPartsGeometry(rimRadius, width, faceY) {
  const barrel = new THREE.CylinderGeometry(rimRadius, rimRadius, width * 0.86, 48, 1, true);
  const backing = new THREE.CylinderGeometry(rimRadius - 0.004, rimRadius - 0.004, 0.012, 40);
  backing.translate(0, faceY - 0.075, 0);
  return mergeGeometries([barrel, backing]);
}

/**
 * @param {{radius:number, width:number}} spec
 * @param {1|-1} side +1 = right side of the car (outer face toward +x), -1 = left
 * @returns {{ pivot: THREE.Object3D, spinner: THREE.Object3D }} rotate pivot.rotation.y to steer, spinner.rotation.y to roll
 */
export function createWheel(spec, side) {
  const { radius, width } = spec;
  const rimRadius = radius - 0.072;
  const faceY = width * 0.3;

  const spinner = new THREE.Group();
  // A bright machined face sits behind the black star, like the reference wheels.
  const disc = new THREE.Mesh(new THREE.CylinderGeometry(rimRadius * 0.97, rimRadius * 0.97, 0.02, 48), MATERIALS.rimMetal);
  disc.position.y = faceY - 0.04;
  spinner.add(
    new THREE.Mesh(tireGeometry(radius, width, rimRadius), MATERIALS.tire),
    new THREE.Mesh(darkPartsGeometry(rimRadius, width, faceY), MATERIALS.rimDark),
    new THREE.Mesh(spokesGeometry(rimRadius, faceY), MATERIALS.rimDark),
    disc,
  );

  const caliper = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.05, 0.07), MATERIALS.caliper);
  caliper.position.set(-rimRadius * 0.62, faceY - 0.08, rimRadius * 0.5);
  caliper.rotation.y = 0.7;

  const tilt = new THREE.Group();
  tilt.rotation.z = -Math.PI / 2; // wheel axis (local +Y) -> car +X
  tilt.add(spinner, caliper);

  const pivot = new THREE.Group();
  pivot.scale.x = side;
  pivot.add(tilt);
  pivot.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  return { pivot, spinner };
}
