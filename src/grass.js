// A field of grass that follows the car. Tufts belong to fixed cells of the city's ground, and one instanced
// mesh holds only the cells around the car: as it moves, cells left behind are reused ahead of it.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { arcDistance, sphereToLocal } from './geo.js';

const CELL = 0.82;
const ACROSS = 78; // cells along each side of the field
const MAX_ALTITUDE = 24;
const TINTS = Object.freeze({ mumbai: [0.62, 0.55, 0.26], northbay: [0.24, 0.42, 0.2] });
const DEFAULT_TINT = [0.34, 0.44, 0.14];

function tuftGeometry() {
  const blades = [0, 1, 2, 3, 4, 5, 6].map((k) => {
    const height = 0.17 + ((k * 7) % 5) * 0.045;
    const blade = new THREE.PlaneGeometry(0.034, height, 1, 2).translate(0, height / 2, 0);
    const pos = blade.attributes.position;
    const colors = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i += 1) {
      const t = pos.getY(i) / height;
      pos.setX(i, pos.getX(i) * (1 - t * 0.9));
      pos.setZ(i, t * t * 0.1);
      colors.fill(0.35 + 0.85 * t, i * 3, i * 3 + 3);
    }
    blade.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    return blade.rotateY(k * 2.4).translate(Math.cos(k * 2.4) * (0.08 + k * 0.045), 0, Math.sin(k * 2.4) * (0.08 + k * 0.045));
  });
  const geometry = mergeGeometries(blades);
  const normals = geometry.attributes.normal;
  for (let i = 0; i < normals.count; i += 1) normals.setXYZ(i, 0, 1, 0); // light it like the ground it grows from
  return geometry;
}

const hash = (a, b) => { const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return s - Math.floor(s); };

/**
 * @param {THREE.Scene} scene
 * @param {ReadonlyArray<{hub:{id:string, p:number[], radius:number}, plantable:(e:number, n:number) => boolean}>} fields
 * @param {(hub:object, e:number, n:number, height:number, scale:THREE.Vector3, yaw:number) => THREE.Matrix4} place
 */
export function createGrass(scene, fields, place) {
  const uniforms = { uGrassTime: { value: 0 }, uGrassCentre: { value: new THREE.Vector3() } };
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, side: THREE.DoubleSide });
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uGrassTime;\nuniform vec3 uGrassCentre;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vec3 root = instanceMatrix[3].xyz;
        float bend = position.y * position.y * 1.6;
        transformed.x += bend * (sin(uGrassTime * 1.7 + root.x * 0.35 + root.z * 0.27) * 0.35 + sin(uGrassTime * 4.1 + root.y * 1.3) * 0.12);
        transformed *= 1.0 - smoothstep(${(ACROSS * CELL * 0.34).toFixed(1)}, ${(ACROSS * CELL * 0.49).toFixed(1)}, distance(root, uGrassCentre));`);
  };
  const mesh = new THREE.InstancedMesh(tuftGeometry(), material, ACROSS * ACROSS);
  mesh.setColorAt(0, new THREE.Color(1, 1, 1));
  Object.assign(mesh, { frustumCulled: false, receiveShadow: true, visible: false });
  mesh.userData.skipMirror = true;
  scene.add(mesh);

  const held = new Array(ACROSS * ACROSS).fill('');
  const none = new THREE.Matrix4().makeScale(0, 0, 0);
  const size = new THREE.Vector3();
  const colour = new THREE.Color();
  let lastKey = '';

  function fill({ hub, plantable }, ce, cn) {
    const tint = TINTS[hub.id] ?? DEFAULT_TINT;
    const half = ACROSS / 2;
    for (let i = ce - half; i < ce + half; i += 1) {
      for (let j = cn - half; j < cn + half; j += 1) {
        const slot = (((j % ACROSS) + ACROSS) % ACROSS) * ACROSS + (((i % ACROSS) + ACROSS) % ACROSS);
        const key = `${hub.id}:${i}:${j}`;
        if (held[slot] === key) continue;
        held[slot] = key;
        const e = (i + hash(i, j)) * CELL;
        const n = (j + hash(j, i)) * CELL;
        if (!plantable(e, n)) { mesh.setMatrixAt(slot, none); continue; }
        const s = 0.6 + hash(i + 9, j) * 0.8;
        mesh.setMatrixAt(slot, place(hub, e, n, 0, size.set(s, s, s), hash(i, j + 5) * 6.3));
        const light = 0.7 + hash(i + 3, j + 7) * 0.5;
        mesh.setColorAt(slot, colour.setRGB(tint[0] * light, tint[1] * light, tint[2] * light));
      }
    }
    mesh.instanceMatrix.needsUpdate = true;
    mesh.instanceColor.needsUpdate = true;
  }

  return {
    /** @param {number} time @param {{p:number[], alt:number}} car @param {THREE.Vector3} centre the car in world space */
    update(time, car, centre) {
      const field = car.alt < MAX_ALTITUDE
        ? fields.filter((f) => arcDistance(car.p, f.hub.p) < f.hub.radius + 20).sort((a, b) => a.hub.radius - b.hub.radius)[0]
        : undefined;
      mesh.visible = Boolean(field);
      if (!field) return;
      uniforms.uGrassTime.value = time;
      uniforms.uGrassCentre.value.copy(centre);
      const [e, n] = sphereToLocal(field.hub.p, car.p);
      const ce = Math.floor(e / CELL);
      const cn = Math.floor(n / CELL);
      const key = `${field.hub.id}:${ce}:${cn}`;
      if (key === lastKey) return;
      lastKey = key;
      fill(field, ce, cn);
    },
  };
}
