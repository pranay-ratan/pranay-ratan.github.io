// Planar reflections for wet roads and still water. The planet is curved, but near the car it is flat to
// within a few centimetres, so the scene is mirrored in the plane that touches the ground under the car.
import * as THREE from 'three';

const SCALE = 0.45; // of the window's size in CSS pixels
const CLIP_BIAS = 0.02;

/** Values shared by every mirrored material. `uMirror` fades the effect in near the ground. */
export const mirrorUniforms = {
  tMirror: { value: null },
  uMirrorMatrix: { value: new THREE.Matrix4() },
  uMirror: { value: 0 },
};

/**
 * Give a standard material puddles that mirror the scene. `flood` 0 leaves damp ground with puddles, 1 is open water.
 * @param {THREE.MeshStandardMaterial} material
 * @param {number} flood
 */
export function makeWet(material, flood) {
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, mirrorUniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWetPos;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvWetPos = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', /* glsl */ `#include <common>
uniform sampler2D tMirror;
uniform mat4 uMirrorMatrix;
uniform float uMirror;
varying vec3 vWetPos;
float wetHash(vec3 p) { p = fract(p * 0.1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
float wetNoise(vec3 p) {
  vec3 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(wetHash(i), wetHash(i + vec3(1, 0, 0)), f.x), mix(wetHash(i + vec3(0, 1, 0)), wetHash(i + vec3(1, 1, 0)), f.x), f.y),
    mix(mix(wetHash(i + vec3(0, 0, 1)), wetHash(i + vec3(1, 0, 1)), f.x), mix(wetHash(i + vec3(0, 1, 1)), wetHash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}`)
      .replace('#include <roughnessmap_fragment>', /* glsl */ `#include <roughnessmap_fragment>
  float puddle = max(${flood.toFixed(2)}, smoothstep(0.5, 0.6, wetNoise(vWetPos * 0.17) * 0.68 + wetNoise(vWetPos * 0.75) * 0.32));
  roughnessFactor = mix(roughnessFactor, 0.05, puddle);
  diffuseColor.rgb *= 1.0 - 0.5 * puddle;`)
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n  normal = normalize(mix(normal, nonPerturbedNormal, puddle * 0.94));')
      .replace('#include <opaque_fragment>', /* glsl */ `
  if (uMirror > 0.0) {
    vec4 spot = uMirrorMatrix * vec4(vWetPos, 1.0);
    vec2 ripple = (normal - nonPerturbedNormal).xy * 0.09;
    vec3 seen = texture2D(tMirror, spot.xy / spot.w + ripple, mix(4.0, 0.0, puddle)).rgb; // damp asphalt blurs what it mirrors
    seen = min(seen, vec3(1.6)); // the mirrored sun should glint, not burn out the road
    float glance = pow(1.0 - clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0), 4.0);
    outgoingLight = mix(outgoingLight, seen, uMirror * mix(0.06 + 0.3 * glance, 0.3 + 0.62 * glance, puddle));
  }
  outgoingLight = min(outgoingLight, vec3(2.2));
#include <opaque_fragment>`);
  };
  material.customProgramCacheKey = () => `wet-${flood}`;
  material.userData.mirrored = true;
  return material;
}

/** Renders the mirror image. Adapted from the approach of three.js's Reflector to a plane that moves with the car. */
export function createReflections(renderer, scene) {
  const target = new THREE.WebGLRenderTarget(2, 2, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
  mirrorUniforms.tMirror.value = target.texture;
  const mirror = new THREE.PerspectiveCamera();
  const forward = new THREE.Vector3();
  const lookAt = new THREE.Vector3();
  const plane = new THREE.Plane();
  const clip = new THREE.Vector4();
  const q = new THREE.Vector4();
  const bias = new THREE.Matrix4().set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);

  function aim(camera, point, normal) {
    const reflectPoint = (v) => v.sub(point).reflect(normal).add(point);
    camera.updateMatrixWorld();
    camera.getWorldDirection(forward);
    lookAt.copy(camera.position).add(forward);
    mirror.position.copy(camera.position);
    reflectPoint(mirror.position);
    reflectPoint(lookAt);
    mirror.up.set(0, 1, 0).applyQuaternion(camera.quaternion).reflect(normal);
    mirror.lookAt(lookAt);
    mirror.near = camera.near;
    mirror.far = camera.far;
    mirror.updateMatrixWorld();
    mirror.projectionMatrix.copy(camera.projectionMatrix);
    mirrorUniforms.uMirrorMatrix.value.copy(bias).multiply(mirror.projectionMatrix).multiply(mirror.matrixWorldInverse);
    // Tilt the near plane onto the ground so nothing below it is drawn.
    plane.setFromNormalAndCoplanarPoint(normal, point).applyMatrix4(mirror.matrixWorldInverse);
    clip.set(plane.normal.x, plane.normal.y, plane.normal.z, plane.constant);
    const e = mirror.projectionMatrix.elements;
    q.set((Math.sign(clip.x) + e[8]) / e[0], (Math.sign(clip.y) + e[9]) / e[5], -1, (1 + e[10]) / e[14]);
    clip.multiplyScalar(2 / clip.dot(q));
    e[2] = clip.x;
    e[6] = clip.y;
    e[10] = clip.z + 1 - CLIP_BIAS;
    e[14] = clip.w;
  }

  return {
    /**
     * @param {THREE.PerspectiveCamera} camera
     * @param {THREE.Vector3} point where the plane touches the ground
     * @param {THREE.Vector3} normal local up
     * @param {number} strength 0 skips the pass entirely
     */
    render(camera, point, normal, strength) {
      mirrorUniforms.uMirror.value = strength;
      if (strength <= 0.01) return;
      const w = Math.round(window.innerWidth * SCALE);
      const h = Math.round(window.innerHeight * SCALE);
      if (target.width !== w || target.height !== h) target.setSize(w, h);
      aim(camera, point, normal);
      const hidden = [];
      scene.traverseVisible((o) => { if (o.material?.userData.mirrored || o.userData.skipMirror) hidden.push(o); });
      hidden.forEach((o) => { o.visible = false; });
      const shadows = renderer.shadowMap.autoUpdate;
      renderer.shadowMap.autoUpdate = false;
      renderer.setRenderTarget(target);
      renderer.clear();
      renderer.render(scene, mirror);
      renderer.setRenderTarget(null);
      renderer.shadowMap.autoUpdate = shadows;
      hidden.forEach((o) => { o.visible = true; });
    },
  };
}
