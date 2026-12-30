// The cabin you see when the driver's door lifts: a dark liner on the inside of the body shell,
// two bucket seats, a centre console, a dash with screens and a steering wheel. Everything is
// baked in the car's own coordinates (metres, +z forward),
// seen through the tinted glass, and lit by a dome lamp that brightens as the door lifts.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { sectionOutline, CAR_DIMENSIONS } from './car-body.js';

/** Where the driver sits and what he reaches for. Shared with the boarding animation. */
export const CABIN = Object.freeze({
  seatX: 0.38,
  hip: Object.freeze([0.38, 0.285, -0.16]),
  recline: 0.47,
  floorY: 0.16,
  pedalZ: 0.5,
  wheel: Object.freeze([0.38, 0.76, 0.17]),
  wheelRadius: 0.15,
  wheelTilt: 0.35,
});

const REAR_BULKHEAD_Z = -0.8;
const FRONT_BULKHEAD_Z = 0.86;
const LAMP = Object.freeze([0.1, 1.02, -0.05]); // a soft dome light in the headliner
const LAMP_COLOR = Object.freeze([1.0, 0.8, 0.6]);
const SCREEN_PIXELS = Object.freeze([256, 144]);

const glsl = (values) => values.map((v) => v.toFixed(3)).join(', ');

/**
 * A matte material that also takes light from the cabin's dome lamp. The lamp is evaluated in the
 * shader (no scene light), so it costs nothing while the door is shut.
 */
function cabinMaterial(parameters, light) {
  const material = new THREE.MeshStandardMaterial(parameters);
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, { uCabinLight: light });
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vCabinPos;\nvarying vec3 vCabinNormal;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvCabinPos = position;\nvCabinNormal = normal;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uCabinLight;\nvarying vec3 vCabinPos;\nvarying vec3 vCabinNormal;')
      .replace('#include <emissivemap_fragment>', /* glsl */ `#include <emissivemap_fragment>
        {
          vec3 toLamp = vec3(${glsl(LAMP)}) - vCabinPos;
          vec3 lampNormal = normalize(vCabinNormal) * (gl_FrontFacing ? 1.0 : -1.0);
          float d2 = dot(toLamp, toLamp);
          float lit = (0.3 + 0.7 * max(dot(lampNormal, toLamp) * inversesqrt(d2), 0.0)) / (1.0 + 1.4 * d2);
          totalEmissiveRadiance += diffuseColor.rgb * vec3(${glsl(LAMP_COLOR)}) * (lit * uCabinLight);
        }`);
  };
  material.customProgramCacheKey = () => 'roadster-cabin-v1';
  return material;
}

/** @returns the shared cabin materials and the uniform that dims their lamp */
export function createCabinMaterials() {
  const light = { value: 0 };
  return {
    light,
    liner: cabinMaterial({ color: 0x15161a, roughness: 0.92, side: THREE.BackSide }, light),
    trim: cabinMaterial({ color: 0x17181c, roughness: 0.82 }, light),
    leather: cabinMaterial({ color: 0x24252b, roughness: 0.55 }, light),
    accent: cabinMaterial({ color: 0x9a6a45, roughness: 0.6 }, light),
    metal: cabinMaterial({ color: 0x8d929b, roughness: 0.35, metalness: 0.85 }, light),
    glow: new THREE.MeshBasicMaterial({ color: new THREE.Color(1.0, 0.72, 0.45) }),
  };
}

const box = (w, h, d, radius) => new RoundedBoxGeometry(w, h, d, 3, radius);

/** A bucket seat centred on x: cushion, reclined back with bolsters and a headrest, plus tan inserts. */
function seatGeometries(x) {
  const cushion = box(0.5, 0.09, 0.52, 0.04).rotateX(-0.12).translate(x, 0.19, -0.1);
  const cushionBolsters = [-0.22, 0.22].map((dx) => box(0.09, 0.1, 0.5, 0.04).rotateX(-0.12).translate(x + dx, 0.225, -0.1));
  // The back is built upright with its base at the origin, then reclined and set behind the cushion.
  const settle = (geometry) => geometry.rotateX(-CABIN.recline).translate(x, 0.19, -0.37);
  const back = settle(box(0.46, 0.62, 0.11, 0.045).translate(0, 0.31, 0));
  const backBolsters = [-0.21, 0.21].map((dx) => settle(box(0.08, 0.5, 0.14, 0.04).translate(dx, 0.3, 0.035)));
  const headrest = settle(box(0.24, 0.2, 0.1, 0.045).translate(0, 0.7, 0.01));
  const inserts = [
    box(0.27, 0.03, 0.38, 0.012).rotateX(-0.12).translate(x, 0.227, -0.08),
    settle(box(0.25, 0.4, 0.03, 0.012).translate(0, 0.32, 0.048)),
  ];
  return { leather: [cushion, ...cushionBolsters, back, ...backBolsters, headrest], accent: inserts };
}

function steeringWheelGeometries() {
  const [x, y, z] = CABIN.wheel;
  const radius = CABIN.wheelRadius;
  const place = (geometry) => geometry.rotateX(CABIN.wheelTilt).translate(x, y, z);
  const rim = place(new THREE.TorusGeometry(radius, 0.017, 10, 40));
  const spokes = [
    place(box(radius * 2 - 0.02, 0.034, 0.014, 0.006)),
    place(box(0.034, radius - 0.01, 0.014, 0.006).translate(0, -radius / 2, 0)),
  ];
  const hub = place(box(0.1, 0.075, 0.035, 0.014));
  const columnEnd = new THREE.Vector3(x, 0.66, 0.6);
  const columnStart = new THREE.Vector3(x, y, z);
  const length = columnStart.distanceTo(columnEnd);
  const column = new THREE.CylinderGeometry(0.024, 0.03, length, 12)
    .applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), columnEnd.clone().sub(columnStart).normalize()))
    .translate(...columnStart.clone().lerp(columnEnd, 0.5).toArray());
  return { leather: [rim, hub, column], metal: spokes };
}

/** Flat panel closing the cabin off from the nose or tail, cut to the body's own cross-section. */
function bulkheadGeometry(z, facing) {
  const outline = sectionOutline(z, 0.985).map(([px, py]) => new THREE.Vector2(px, py));
  const geometry = new THREE.ShapeGeometry(new THREE.Shape(outline));
  if (facing < 0) geometry.rotateY(Math.PI);
  return geometry.translate(0, 0, z);
}

/** Whether a skin vertex lies in a window (see the glass spans in car-paint.js). */
const inWindow = (span, z) => z < CAR_DIMENSIONS.cowlZ && ((span >= 7 && span <= 7.8) || span > 8.24);

/** The body shell's own solid panels between the bulkheads, drawn from the inside as the headliner, walls and floor. */
function linerGeometry(shell) {
  const position = shell.attributes.position;
  const source = shell.index.array;
  const inCabin = (v) => position.getZ(v) >= REAR_BULKHEAD_Z - 0.03 && position.getZ(v) <= FRONT_BULKHEAD_Z + 0.03;
  const span = shell.attributes.aSpan;
  const glazed = (v) => inWindow(span.getX(v), position.getZ(v));
  const indices = [];
  for (let i = 0; i < source.length; i += 3) {
    if (glazed(source[i]) && glazed(source[i + 1]) && glazed(source[i + 2])) continue;
    if (inCabin(source[i]) && inCabin(source[i + 1]) && inCabin(source[i + 2])) indices.push(source[i], source[i + 1], source[i + 2]);
  }
  const liner = new THREE.BufferGeometry();
  liner.setAttribute('position', position);
  liner.setAttribute('normal', shell.attributes.normal);
  liner.setIndex(indices);
  return liner;
}

/** A dim touchscreen image: a route line and a few soft tiles. Reads as "a screen" without any text. */
function screenTexture() {
  const [w, h] = SCREEN_PIXELS;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  const sky = ctx.createLinearGradient(0, 0, 0, h);
  sky.addColorStop(0, '#0d1826');
  sky.addColorStop(1, '#060a11');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = 'rgba(120, 190, 255, 0.85)';
  ctx.lineWidth = 3;
  ctx.lineJoin = 'round';
  ctx.beginPath();
  [[18, 120], [70, 86], [112, 96], [150, 52], [200, 40]].forEach(([px, py], i) => (i ? ctx.lineTo(px, py) : ctx.moveTo(px, py)));
  ctx.stroke();
  ctx.fillStyle = 'rgba(255, 190, 120, 0.9)';
  ctx.beginPath();
  ctx.arc(200, 40, 5, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = 'rgba(150, 200, 255, 0.28)';
  [[14, 12, 56, 10], [14, 28, 34, 6], [186, 104, 56, 26], [124, 118, 52, 12]].forEach((r) => ctx.fillRect(...r));
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/**
 * Build the cabin.
 * @param {THREE.BufferGeometry} shell body shell with the door already cut out
 * @param {ReturnType<typeof createCabinMaterials>} materials
 * @returns {{ group: THREE.Group }}
 */
export function createCabin(shell, materials) {
  const group = new THREE.Group();
  const parts = { trim: [], leather: [], accent: [], metal: [], glow: [] };
  const collect = (set) => Object.entries(set).forEach(([key, list]) => parts[key].push(...list));

  collect(seatGeometries(CABIN.seatX));
  collect(seatGeometries(-CABIN.seatX));
  collect(steeringWheelGeometries());
  collect({
    trim: [
      box(1.72, 0.34, 0.3, 0.05).translate(0, 0.57, 0.71), // dash
      box(0.24, 0.3, 1.25, 0.04).translate(0, 0.29, 0.02), // centre console
      box(0.38, 0.23, 0.02, 0.012).rotateX(0.16).translate(0, 0.72, 0.535), // centre screen housing
      box(0.24, 0.09, 0.02, 0.01).rotateX(0.16).translate(CABIN.seatX, 0.75, 0.55), // driver display housing
      bulkheadGeometry(REAR_BULKHEAD_Z, 1),
      bulkheadGeometry(FRONT_BULKHEAD_Z, -1),
    ],
    accent: [
      box(1.6, 0.05, 0.014, 0.006).translate(0, 0.61, 0.556), // dash band
      box(0.2, 0.03, 0.42, 0.012).translate(0, 0.45, -0.3), // console armrest
    ],
    glow: [new THREE.BoxGeometry(1.6, 0.006, 0.006).translate(0, 0.578, 0.556)],
  });

  Object.entries(parts).forEach(([key, list]) => {
    // Rounded boxes carry uvs and the bulkhead shapes do not; only position and normal are needed.
    list.forEach((geometry) => geometry.deleteAttribute('uv'));
    const mesh = new THREE.Mesh(mergeGeometries(list.map((g) => (g.index ? g.toNonIndexed() : g))), materials[key]);
    mesh.receiveShadow = key !== 'glow';
    group.add(mesh);
  });

  const liner = new THREE.Mesh(linerGeometry(shell), materials.liner);
  liner.receiveShadow = true;
  group.add(liner);

  const screenMaterial = new THREE.MeshBasicMaterial({ map: screenTexture(), color: 0xb8b8b8 });
  const screens = [
    new THREE.PlaneGeometry(0.35, 0.2).rotateY(Math.PI).rotateX(0.16).translate(0, 0.72, 0.523),
    new THREE.PlaneGeometry(0.21, 0.065).rotateY(Math.PI).rotateX(0.16).translate(CABIN.seatX, 0.75, 0.538),
  ];
  group.add(new THREE.Mesh(mergeGeometries(screens), screenMaterial));
  return { group };
}
