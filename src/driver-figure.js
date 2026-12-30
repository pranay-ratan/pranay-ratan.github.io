// The driver: a skinned human model on a small skeleton (pelvis, spine, head, two-bone arms and legs),
// so he can walk, duck and sit. The skeleton exists at once; the model (models/driver.glb, baked by
// scripts/build-driver.py) loads in the background and is hung on it. Metres, facing +z, his left is +x.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { BODY, MODEL_VERSION } from './driver-rig.js';
import { createLooks, createHair, createGlasses } from './driver-looks.js';

export { BODY };

const MODEL_URL = new URL(`../models/driver.glb?v=${MODEL_VERSION}`, import.meta.url).href;
const NO_SHADOW = new Set(['brows', 'lashes', 'eyes']);

function joint(name, parent, position) {
  const bone = new THREE.Bone();
  bone.name = name;
  bone.position.set(...position);
  parent.add(bone);
  return bone;
}

/** Hang the loaded model on the skeleton. */
function dress(gltf, group, bones) {
  const parts = [];
  let roots = null;
  gltf.scene.traverse((node) => {
    if (node.isSkinnedMesh) parts.push(node);
    if (node.isPoints) roots = node.geometry;
  });
  if (!parts.length || !roots) throw new Error('driver.glb is missing its body or its hair roots');
  const looks = createLooks(Object.fromEntries(parts.map((part) => [part.material.name, part.material.map])));
  const { skeleton } = parts[0];
  const ours = new THREE.Skeleton(skeleton.bones.map(({ name }) => bones[name]), skeleton.boneInverses);
  parts.forEach((part) => {
    const { name } = part.material;
    const mesh = new THREE.SkinnedMesh(part.geometry, looks[name]);
    mesh.bind(ours, new THREE.Matrix4());
    mesh.castShadow = !NO_SHADOW.has(name);
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    group.add(mesh);
  });
  bones.head.add(createHair(roots), ...createGlasses());
}

/**
 * @returns {{ group: THREE.Group, pelvis: THREE.Bone, torso: THREE.Bone, head: THREE.Bone,
 *   arms: {shoulder: THREE.Bone, elbow: THREE.Bone, hand: THREE.Bone}[],
 *   legs: {hip: THREE.Bone, knee: THREE.Bone, foot: THREE.Bone}[], ready: Promise<boolean> }}
 *   about 1.8 m tall, standing on y = 0; arms[0] and legs[0] are his left (+x). `ready` settles to
 *   false if the model could not be loaded, in which case nobody is seen getting in.
 */
export function createFigure() {
  const group = new THREE.Group();
  const pelvis = joint('pelvis', group, [0, BODY.hipHeight, 0]);
  const torso = joint('torso', pelvis, [0, BODY.waist, BODY.waistZ]);
  const head = joint('head', torso, [0, BODY.neckHeight, BODY.neckZ]);
  const sides = [['L', 1], ['R', -1]];
  const arms = sides.map(([side, x]) => {
    const shoulder = joint(`shoulder${side}`, torso, [x * BODY.shoulderHalfWidth, BODY.shoulderHeight, BODY.shoulderZ]);
    const elbow = joint(`elbow${side}`, shoulder, [0, -BODY.upperArm, 0]);
    return { shoulder, elbow, hand: joint(`hand${side}`, elbow, [0, -BODY.forearm, 0]) };
  });
  const legs = sides.map(([side, x]) => {
    const hip = joint(`hip${side}`, pelvis, [x * BODY.hipHalfWidth, -BODY.hipDrop, 0]);
    const knee = joint(`knee${side}`, hip, [0, -BODY.thigh, 0]);
    return { hip, knee, foot: joint(`foot${side}`, knee, [0, -BODY.shin, 0]) };
  });
  const bones = Object.fromEntries([pelvis, torso, head, ...arms.flatMap(Object.values), ...legs.flatMap(Object.values)].map((bone) => [bone.name, bone]));
  const ready = new GLTFLoader().loadAsync(MODEL_URL).then((gltf) => {
    dress(gltf, group, bones);
    return true;
  }).catch((error) => {
    console.error('The driver model could not load; the car will start without him.', error);
    return false;
  });
  return { group, pelvis, torso, head, arms, legs, ready };
}
