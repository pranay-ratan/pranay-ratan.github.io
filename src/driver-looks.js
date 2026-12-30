// What the driver is made of: skin that scatters light, woven cloth, wet eyes, a head of real curls
// (ribbons of strands, one instanced draw) and dark green acetate glasses.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { BODY } from './driver-rig.js';

const WEAVE_PIXELS = 64;
const WEAVE_REPEAT = 90;
const STRAND_PIXELS = Object.freeze([64, 256]);
const CURL_SEGMENTS = 14;
const RIBBONS_PER_LOCK = 6;
const FRAME = Object.freeze({ halfWidth: 0.0282, halfHeight: 0.0203, spacing: 0.0366, rim: 0.0024, depth: 0.0042 });

function canvasTexture(width, height, draw, color = false) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  draw(canvas.getContext('2d'), width, height);
  const texture = new THREE.CanvasTexture(canvas);
  if (color) texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

/** Normal map of a fine twill weave: diagonal ribs crossed by the thread. */
function weaveTexture() {
  const texture = canvasTexture(WEAVE_PIXELS, WEAVE_PIXELS, (ctx, w, h) => {
    const image = ctx.createImageData(w, h);
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const rib = Math.sin(((x + y) / w) * Math.PI * 16);
        const thread = Math.sin(((x - y) / w) * Math.PI * 32);
        image.data.set([128 + rib * 46 + thread * 18, 128 + rib * 46 - thread * 18, 232, 255], (y * w + x) * 4);
      }
    }
    ctx.putImageData(image, 0, 0);
  });
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(WEAVE_REPEAT, WEAVE_REPEAT);
  return texture;
}

/** A lock of hair seen flat: many fine strands with gaps between them, thinning toward the tip. */
function strandTexture() {
  return canvasTexture(...STRAND_PIXELS, (ctx, w, h) => {
    for (let i = 0; i < 24; i += 1) {
      const x = 3 + ((i * 37) % (w - 6));
      const light = 9 + ((i * 53) % 17);
      ctx.strokeStyle = `rgb(${light + 3}, ${light}, ${light - 2})`;
      ctx.lineWidth = 1.5 + ((i * 29) % 10) / 6;
      ctx.beginPath();
      ctx.moveTo(x, h);
      ctx.quadraticCurveTo(x + (((i * 17) % 9) - 4), h / 2, w / 2 + (x - w / 2) * 0.72, ((i * 71) % 60));
      ctx.stroke();
    }
  }, true);
}

/**
 * Skin: light that enters near the edge of a shadow comes out red, so the terminator is warm and soft
 * instead of grey, and thin or grazing areas pick up a faint glow.
 */
function skinMaterial(map) {
  const material = new THREE.MeshPhysicalMaterial({
    map, vertexColors: true, roughness: 0.52, bumpMap: map, bumpScale: 1.1, specularIntensity: 0.75,
    sheen: 0.25, sheenRoughness: 0.45, sheenColor: new THREE.Color(0.6, 0.45, 0.36),
  });
  material.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace('#include <lights_fragment_end>', /* glsl */ `#include <lights_fragment_end>
      #if NUM_DIR_LIGHTS > 0
        float wrapped = dot(normal, directionalLights[0].direction);
        float bleed = exp(-pow((wrapped - 0.06) / 0.24, 2.0));
        reflectedLight.directDiffuse += diffuseColor.rgb * vec3(0.2, 0.055, 0.03) * bleed * directionalLights[0].color * RECIPROCAL_PI;
      #endif`);
  };
  material.customProgramCacheKey = () => 'driver-skin-v1';
  return material;
}

/** @param {Record<string, THREE.Texture|null>} maps the model's own textures, by part name */
export function createLooks(maps) {
  const weave = weaveTexture();
  const cutout = (map) => new THREE.MeshStandardMaterial({ map, transparent: true, depthWrite: false, roughness: 0.7, polygonOffset: true, polygonOffsetFactor: -1 });
  return {
    skin: skinMaterial(maps.skin),
    suit: new THREE.MeshPhysicalMaterial({
      map: maps.suit, vertexColors: true, roughness: 0.82, normalMap: weave, normalScale: new THREE.Vector2(0.35, 0.35), side: THREE.DoubleSide,
      sheen: 0.35, sheenRoughness: 0.5, sheenColor: new THREE.Color(0.07, 0.07, 0.08),
    }),
    tee: new THREE.MeshPhysicalMaterial({ color: 0xe9e8e4, roughness: 0.9, normalMap: weave, normalScale: new THREE.Vector2(0.18, 0.18), sheen: 0.3, sheenRoughness: 0.8 }),
    shoes: new THREE.MeshPhysicalMaterial({ map: maps.shoes, roughness: 0.42, clearcoat: 0.35, clearcoatRoughness: 0.3 }),
    eyes: new THREE.MeshPhysicalMaterial({ map: maps.eyes, roughness: 0.25, clearcoat: 1, clearcoatRoughness: 0.02 }),
    brows: cutout(maps.brows),
    lashes: cutout(maps.lashes),
  };
}

/**
 * One wavy ribbon of hair: it grows up +y, then falls over toward +x while winding round its own path.
 * @param {number} phase where in the wave it starts, so ribbons of one lock run together without overlapping
 */
function curlGeometry({ turns, radius, length, width, fall, phase }) {
  const positions = [];
  const normals = [];
  const uvs = [];
  const indices = [];
  for (let i = 0; i <= CURL_SEGMENTS; i += 1) {
    const t = i / CURL_SEGMENTS;
    const bend = t * fall;
    // Position along an arc that turns through `fall` radians, and the arc's own frame there.
    const spine = [(length / fall) * (1 - Math.cos(bend)), (length / fall) * Math.sin(bend)];
    const outward = [Math.cos(bend), -Math.sin(bend)];
    const angle = phase + t * turns * Math.PI * 2;
    const swell = radius * Math.min(1, t * 2.5);
    const [c, s] = [Math.cos(angle) * swell, Math.sin(angle) * swell];
    const half = (width / 2) * (1 - 0.7 * t ** 3);
    [-1, 1].forEach((side) => {
      const across = side * half;
      positions.push(spine[0] + outward[0] * c + across * Math.sin(bend) * 0.4, spine[1] + outward[1] * c + across * Math.cos(bend) * 0.4, s + across * 0.9);
      normals.push(outward[0] * Math.cos(angle) + Math.sin(bend) * 0.5, outward[1] * Math.cos(angle) + 0.7, Math.sin(angle));
      uvs.push(side * 0.5 + 0.5, 1 - t);
    });
    if (i < CURL_SEGMENTS) indices.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  return geometry;
}

/** Repeatable pseudo-random numbers in [0, 1), so the hair is the same on every visit. */
function seededRandom(seed) {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state / 4294967296;
  };
}

/**
 * Curls rooted all over the scalp: long and loose on top, short and tight at the sides and nape.
 * @param {THREE.BufferGeometry} roots points with normals, in the head joint's frame
 */
export function createHair(roots) {
  const { position, normal } = roots.attributes;
  const random = seededRandom(7);
  const lock = mergeGeometries(Array.from({ length: RIBBONS_PER_LOCK }, (_, i) => curlGeometry({
    turns: 0.85 + i * 0.07, radius: 0.0078 + (i % 3) * 0.0016, length: 0.045 + (i % 3) * 0.007, width: 0.0062, fall: 1.35 + (i % 3) * 0.2, phase: (i / RIBBONS_PER_LOCK) * Math.PI * 1.3,
  }).translate(((i % 3) - 1) * 0.003, 0, ((i % 2) - 0.5) * 0.005)));
  const material = new THREE.MeshPhysicalMaterial({
    map: strandTexture(), alphaTest: 0.35, side: THREE.DoubleSide, roughness: 0.46, specularIntensity: 0.32,
  });
  const hair = new THREE.InstancedMesh(lock, material, position.count);
  const root = new THREE.Vector3();
  const grow = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  const place = new THREE.Matrix4();
  const turn = new THREE.Quaternion();
  const spin = new THREE.Quaternion();
  const size = new THREE.Vector3();
  const shade = new THREE.Color();
  for (let i = 0; i < position.count; i += 1) {
    root.fromBufferAttribute(position, i);
    grow.fromBufferAttribute(normal, i);
    const onTop = THREE.MathUtils.smoothstep(root.y, BODY.eyeY + 0.035, BODY.eyeY + 0.085);
    const forelock = onTop * THREE.MathUtils.smoothstep(root.z, 0.03, 0.09);
    grow.x += (random() - 0.5) * 0.9;
    grow.y += (random() - 0.5) * 0.7 + forelock * 0.35 - (1 - onTop) * 0.45;
    grow.z += (random() - 0.5) * 0.9 + forelock * 0.32;
    turn.setFromUnitVectors(up, grow.normalize()).multiply(spin.setFromAxisAngle(up, random() * Math.PI * 2));
    const reach = 0.42 + onTop * 0.62 + random() * 0.3;
    const loose = 0.6 + onTop * 0.4 + random() * 0.3;
    size.set(loose, reach, loose);
    hair.setMatrixAt(i, place.compose(root.addScaledVector(grow, -0.002), turn, size));
    hair.setColorAt(i, shade.setScalar(0.65 + random() * 0.7));
  }
  hair.castShadow = true;
  hair.receiveShadow = true;
  hair.frustumCulled = false;
  return hair;
}

/** A softly squared lens outline, a little wider at the brow than at the cheek. */
function lensOutline(grow, Type) {
  const outline = new Type();
  const points = Array.from({ length: 40 }, (_, i) => {
    const a = (i / 40) * Math.PI * 2;
    const c = Math.cos(a);
    const s = Math.sin(a);
    const x = Math.sign(c) * Math.abs(c) ** 0.5 * (FRAME.halfWidth + grow) * (1 + 0.05 * s);
    return new THREE.Vector2(x, Math.sign(s) * Math.abs(s) ** 0.5 * (FRAME.halfHeight + grow));
  });
  outline.setFromPoints(points);
  outline.closePath();
  return outline;
}

/** A flat acetate bar between two points. */
function bar(from, to) {
  const along = from.clone().sub(to);
  const middle = from.clone().add(to).multiplyScalar(0.5);
  return new THREE.BoxGeometry(0.003, 0.006, along.length() + 0.003)
    .applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), along.normalize()))
    .translate(middle.x, middle.y, middle.z)
    .toNonIndexed();
}

export function createGlasses() {
  const { eyeZ, templeX } = BODY;
  const eyeX = FRAME.spacing;
  const eyeY = BODY.eyeY - 0.0045; // they sit a little below the brows
  const z = eyeZ + 0.0135;
  const acetate = new THREE.MeshPhysicalMaterial({ color: 0x12291d, roughness: 0.18, clearcoat: 1, clearcoatRoughness: 0.06 });
  const glass = new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.02, metalness: 0, transparent: true, opacity: 0.09, clearcoat: 1, clearcoatRoughness: 0.01, envMapIntensity: 1.6, depthWrite: false });
  const rimShape = lensOutline(FRAME.rim, THREE.Shape);
  rimShape.holes.push(lensOutline(0, THREE.Path));
  const rim = new THREE.ExtrudeGeometry(rimShape, { depth: FRAME.depth, bevelEnabled: true, bevelSize: 0.0006, bevelThickness: 0.0008, bevelSegments: 2, curveSegments: 1 });
  const hinge = FRAME.halfWidth + FRAME.rim;
  const parts = [-1, 1].flatMap((side) => {
    const wrap = side * 0.09; // the lenses follow the curve of the face
    const hingePoint = new THREE.Vector3(side * (eyeX + hinge - 0.002), eyeY + 0.0135, z + 0.001);
    const corner = new THREE.Vector3(side * (templeX - 0.003), eyeY + 0.0125, z - 0.014);
    const ear = new THREE.Vector3(side * (templeX + 0.003), eyeY + 0.006, 0.01);
    return [
      rim.clone().rotateY(wrap).translate(side * eyeX, eyeY - 0.001, z),
      bar(hingePoint, corner),
      bar(corner, ear),
    ];
  });
  const inner = eyeX - FRAME.halfWidth;
  const bridge = new THREE.TorusGeometry(inner, 0.0025, 8, 18, Math.PI).scale(1, 0.4, 1.1).translate(0, eyeY + 0.0085, z + 0.0022).toNonIndexed();
  const studs = [-1, 1].map((side) => new THREE.BoxGeometry(0.004, 0.0014, 0.0008).translate(side * (eyeX + hinge - 0.0015), eyeY + 0.0135, z + 0.0052));
  const frames = new THREE.Mesh(mergeGeometries([...parts, bridge]), acetate);
  frames.castShadow = true;
  const lenses = new THREE.Mesh(mergeGeometries([-1, 1].map((side) => (
    new THREE.ShapeGeometry(lensOutline(0, THREE.Shape)).rotateY(side * 0.09).translate(side * eyeX, eyeY - 0.001, z + 0.002)
  ))), glass);
  const hinges = new THREE.Mesh(mergeGeometries(studs), new THREE.MeshStandardMaterial({ color: 0xd4d8dc, roughness: 0.2, metalness: 1 }));
  return [frames, lenses, hinges];
}
