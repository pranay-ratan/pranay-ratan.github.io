// Vancouver's north shore mountains: one ridged height field wrapped onto the sphere, with forest, bare
// rock and snow painted by a shader from each point's height and steepness.
import * as THREE from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { PLANET_RADIUS, offsetOnSphere } from './geo.js';
import { RANGE, CELL } from './terrain.js';

const SKIRT = 0.8; // how far the edge sinks below the ground, so no gap shows

function rangeGeometry(hub, ground) {
  const cols = Math.round((RANGE.maxE - RANGE.minE) / CELL);
  const rows = Math.round((RANGE.maxN - RANGE.minN) / CELL);
  const positions = [];
  const heights = [];
  const indices = [];
  for (let j = 0; j <= rows; j += 1) {
    for (let i = 0; i <= cols; i += 1) {
      const e = RANGE.minE + i * CELL;
      const n = RANGE.minN + j * CELL;
      const height = ground(e, n);
      const p = offsetOnSphere(hub.p, e, n).map((v) => v * (PLANET_RADIUS + (height > 0 ? height : -SKIRT)));
      positions.push(...p);
      heights.push(height);
      if (i === cols || j === rows) continue;
      const a = j * (cols + 1) + i;
      indices.push(a, a + 1, a + cols + 1, a + 1, a + cols + 2, a + cols + 1);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('aHeight', new THREE.Float32BufferAttribute(heights, 1));
  // Leave out the flat ground the range does not cover.
  geometry.setIndex(indices.filter((_, k) => { const t = k - (k % 3); return heights[indices[t]] + heights[indices[t + 1]] + heights[indices[t + 2]] > 0; }));
  const trimmed = mergeVertices(geometry.toNonIndexed());
  trimmed.computeVertexNormals();
  return trimmed;
}

const NOISE_GLSL = /* glsl */ `
  varying float vHeight;
  varying vec3 vGround;
  varying float vLevel;
  float mtHash(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
  float mtNoise(vec3 p) {
    vec3 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(mix(mtHash(i), mtHash(i + vec3(1, 0, 0)), f.x), mix(mtHash(i + vec3(0, 1, 0)), mtHash(i + vec3(1, 1, 0)), f.x), f.y),
               mix(mix(mtHash(i + vec3(0, 0, 1)), mtHash(i + vec3(1, 0, 1)), f.x), mix(mtHash(i + vec3(0, 1, 1)), mtHash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
  }
`;

function rangeMaterial() {
  const material = new THREE.MeshStandardMaterial({ roughness: 0.95 });
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aHeight;\nvarying float vHeight;\nvarying vec3 vGround;\nvarying float vLevel;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvHeight = aHeight; vGround = position; vLevel = dot(normal, normalize(position));');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${NOISE_GLSL}`)
      .replace('#include <color_fragment>', /* glsl */ `#include <color_fragment>
        float broad = mtNoise(vGround * 0.16);
        float fine = mtNoise(vGround * 0.9) * 0.6 + mtNoise(vGround * 2.7) * 0.4;
        vec3 rock = mix(vec3(0.085, 0.088, 0.1), vec3(0.2, 0.19, 0.185), fine * 0.7 + broad * 0.3);
        vec3 forest = mix(vec3(0.014, 0.032, 0.021), vec3(0.05, 0.085, 0.045), fine);
        float treeLine = (1.0 - smoothstep(21.0, 33.0, vHeight + (broad - 0.5) * 16.0)) * smoothstep(0.35, 0.6, vLevel + (fine - 0.5) * 0.3);
        // Snow lies on everything high enough and flat enough, thinning out in streaks below.
        float snow = smoothstep(24.0, 40.0, vHeight + (broad - 0.5) * 18.0) * smoothstep(0.36, 0.56, vLevel + (fine - 0.5) * 0.34);
        diffuseColor.rgb = mix(mix(rock, forest, treeLine), vec3(0.82, 0.86, 0.93), snow);`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.62, snow);')
      .replace('#include <normal_fragment_maps>', /* glsl */ `#include <normal_fragment_maps>
        float bump = (fine + broad) * mix(1.1, 0.3, snow);
        vec3 across = dFdx(vViewPosition), along = dFdy(vViewPosition);
        vec3 r1 = cross(along, normal), r2 = cross(normal, across);
        float det = dot(across, r1);
        vec3 slope = sign(det) * (dFdx(bump) * r1 + dFdy(bump) * r2);
        normal = normalize(abs(det) * normal + slope * 0.9);`);
  };
  material.customProgramCacheKey = () => 'mountains-v1';
  return material;
}

/**
 * @param {{p:number[]}} hub
 * @param {(e:number, n:number) => number} ground from createGround (terrain.js)
 * @returns {THREE.Mesh}
 */
export function createMountains(hub, ground) {
  const mesh = new THREE.Mesh(rangeGeometry(hub, ground), rangeMaterial());
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}
