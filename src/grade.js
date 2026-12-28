// The last look applied to the picture, after tone mapping: radial speed blur, a little lens fringing,
// a split-tone grade, vignette and fine grain. One pass, so it costs about the same as a plain copy.
import * as THREE from 'three';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';

const SPEED_FOR_FULL_BLUR = 90;
const ALTITUDE_FALLOFF = 120; // the car may travel faster the higher it flies, so blur is judged against that

const GRADE_SHADER = {
  uniforms: {
    tDiffuse: { value: null }, uTime: { value: 0 }, uRush: { value: 0 }, uNight: { value: 0 }, uAspect: { value: 1 }, uGrain: { value: 0.028 },
    uSunSpot: { value: new THREE.Vector2() }, uShafts: { value: 0 }, uShaftTint: { value: new THREE.Color(1, 0.86, 0.66) },
    uShadowTint: { value: new THREE.Color() }, uLightTint: { value: new THREE.Color() },
  },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: /* glsl */ `
uniform sampler2D tDiffuse;
uniform float uTime, uRush, uNight, uAspect, uGrain, uShafts;
uniform vec2 uSunSpot;
uniform vec3 uShaftTint, uShadowTint, uLightTint;
varying vec2 vUv;
float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
void main() {
  vec2 fromCentre = vUv - vec2(0.5, 0.48);
  float r = length(fromCentre * vec2(uAspect, 1.0));
  // Streaks grow toward the edges and leave the car, in the middle, sharp.
  float reach = uRush * smoothstep(0.24, 0.95, r) * 0.085;
  float jitter = hash(gl_FragCoord.xy + fract(uTime) * 61.0);
  vec3 col = texture2D(tDiffuse, vUv).rgb;
  if (reach > 0.0005) {
    for (int i = 1; i < 8; i++) col += texture2D(tDiffuse, vUv - fromCentre * reach * (float(i) + jitter) / 8.0).rgb;
    col /= 8.0;
  }
  vec2 fringe = fromCentre * r * (0.0016 + 0.0012 * uRush);
  col.r = mix(col.r, texture2D(tDiffuse, vUv - fringe).r, 0.6);
  col.b = mix(col.b, texture2D(tDiffuse, vUv + fringe).b, 0.6);

  // Sun shafts: march toward the sun and gather the bright sky that is not blocked on the way.
  if (uShafts > 0.01) {
    vec2 stride = (uSunSpot - vUv) * 0.8 / 18.0;
    float gathered = 0.0, weight = 1.0;
    for (int i = 0; i < 18; i++) {
      vec2 at = vUv + stride * (float(i) + jitter);
      vec2 off = (at - uSunSpot) * vec2(uAspect, 1.0);
      gathered += smoothstep(0.72, 1.0, dot(texture2D(tDiffuse, at).rgb, vec3(0.33))) * exp(-dot(off, off) * 7.0) * weight;
      weight *= 0.96;
    }
    vec3 shaft = uShaftTint * gathered / 18.0 * uShafts;
    col = 1.0 - (1.0 - min(col, 1.0)) * (1.0 - min(shaft, 1.0));
  }

  // Each city has its own shadow and highlight tint, then a gentle S-curve.
  float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
  col += mix(uShadowTint, uLightTint, smoothstep(0.1, 0.75, luma));
  col = mix(col, col * col * (3.0 - 2.0 * col), 0.3);
  col = mix(vec3(dot(col, vec3(0.2126, 0.7152, 0.0722))), col, 1.1);
  col *= 1.0 - 0.42 * smoothstep(0.45, 1.25, r);
  col += (hash(gl_FragCoord.xy * 0.71 + fract(uTime * 1.7) * 113.0) - 0.5) * uGrain;
  gl_FragColor = vec4(col, 1.0);
}`,
};

/** Shadow and highlight tints per city, blended as the car travels. */
const LOOKS = Object.freeze({
  open: { shadow: [-0.004, 0.003, 0.018], light: [0.016, 0.007, -0.012] },
  vancouver: { shadow: [-0.014, 0.008, 0.026], light: [0.034, 0.012, -0.022] }, // teal and gold
  seattle: { shadow: [-0.01, 0.002, 0.03], light: [0.004, 0.012, 0.016] }, // overcast steel
  northbay: { shadow: [-0.006, 0.0, 0.03], light: [0.03, 0.012, -0.012] }, // blue night, sodium light
  montreal: { shadow: [0.01, -0.006, 0.032], light: [0.03, 0.002, 0.012] }, // violet and rose
  mumbai: { shadow: [0.012, 0.004, -0.004], light: [0.036, 0.018, -0.026] }, // warm haze
});

/** @returns {{ pass: ShaderPass, update: (f:{time:number, dt:number, speed:number, alt:number, boost:boolean, night:number, aspect:number,
 *   city:string|null, camera:THREE.Camera, sun:THREE.Vector3, daylight:number}) => void }} */
export function createGrade({ reducedMotion }) {
  const pass = new ShaderPass(GRADE_SHADER);
  const u = pass.uniforms;
  if (reducedMotion) u.uGrain.value = 0;
  const spot = new THREE.Vector3();
  const facing = new THREE.Vector3();
  const goal = new THREE.Color();
  return {
    pass,
    update({ time, dt, speed, alt, boost, night, aspect, city, camera, sun, daylight }) {
      const look = LOOKS[city] ?? LOOKS.open;
      const blend = 1 - Math.exp(-dt * 1.5);
      u.uShadowTint.value.lerp(goal.setRGB(...look.shadow, THREE.LinearSRGBColorSpace), blend);
      u.uLightTint.value.lerp(goal.setRGB(...look.light, THREE.LinearSRGBColorSpace), blend);
      const ahead = camera.getWorldDirection(facing).dot(sun);
      spot.copy(camera.position).addScaledVector(sun, 1e4).project(camera);
      u.uSunSpot.value.set(spot.x * 0.5 + 0.5, spot.y * 0.5 + 0.5);
      u.uShafts.value = THREE.MathUtils.smoothstep(ahead, 0.35, 0.75) * daylight * 0.5;
      const pace = Math.abs(speed) / (1 + Math.max(0, alt) / ALTITUDE_FALLOFF) / SPEED_FOR_FULL_BLUR;
      const target = reducedMotion ? 0 : THREE.MathUtils.clamp((pace - 0.35) * 1.3, 0, 1) * (boost ? 1 : 0.6);
      u.uRush.value += (target - u.uRush.value) * (1 - Math.exp(-dt * 4));
      u.uTime.value = time;
      u.uNight.value = night;
      u.uAspect.value = aspect;
    },
  };
}
