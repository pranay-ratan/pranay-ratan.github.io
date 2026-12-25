// The last look applied to the picture, after tone mapping: radial speed blur, a little lens fringing,
// a split-tone grade, vignette and fine grain. One pass, so it costs about the same as a plain copy.
import * as THREE from 'three';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';

const SPEED_FOR_FULL_BLUR = 90;
const ALTITUDE_FALLOFF = 120; // the car may travel faster the higher it flies, so blur is judged against that

const GRADE_SHADER = {
  uniforms: {
    tDiffuse: { value: null }, uTime: { value: 0 }, uRush: { value: 0 }, uNight: { value: 0 }, uAspect: { value: 1 }, uGrain: { value: 0.028 },
  },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: /* glsl */ `
uniform sampler2D tDiffuse;
uniform float uTime, uRush, uNight, uAspect, uGrain;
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

  // Cool shadows, warm highlights, and a gentle S-curve.
  float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
  col += mix(vec3(-0.006, 0.004, 0.022), vec3(0.022, 0.008, -0.018), smoothstep(0.1, 0.75, luma)) * (1.0 - 0.4 * uNight);
  col = mix(col, col * col * (3.0 - 2.0 * col), 0.3);
  col = mix(vec3(dot(col, vec3(0.2126, 0.7152, 0.0722))), col, 1.1);
  col *= 1.0 - 0.42 * smoothstep(0.45, 1.25, r);
  col += (hash(gl_FragCoord.xy * 0.71 + fract(uTime * 1.7) * 113.0) - 0.5) * uGrain;
  gl_FragColor = vec4(col, 1.0);
}`,
};

/** @returns {{ pass: ShaderPass, update: (f:{time:number, dt:number, speed:number, alt:number, boost:boolean, night:number, aspect:number}) => void }} */
export function createGrade({ reducedMotion }) {
  const pass = new ShaderPass(GRADE_SHADER);
  const u = pass.uniforms;
  if (reducedMotion) u.uGrain.value = 0;
  return {
    pass,
    update({ time, dt, speed, alt, boost, night, aspect }) {
      const pace = Math.abs(speed) / (1 + Math.max(0, alt) / ALTITUDE_FALLOFF) / SPEED_FOR_FULL_BLUR;
      const target = reducedMotion ? 0 : THREE.MathUtils.clamp((pace - 0.35) * 1.3, 0, 1) * (boost ? 1 : 0.6);
      u.uRush.value += (target - u.uRush.value) * (1 - Math.exp(-dt * 4));
      u.uTime.value = time;
      u.uNight.value = night;
      u.uAspect.value = aspect;
    },
  };
}
