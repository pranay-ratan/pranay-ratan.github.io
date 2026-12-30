// Paint for the faceted body: one physically-based material whose shader "paints" the bronze glass,
// black cladding, door shut lines, light bars and thruster ports procedurally from the car's own
// coordinates, so every edge stays razor sharp at any zoom (no textures).
import * as THREE from 'three';
import { CAR_DIMENSIONS, DOOR } from './car-body.js';

const PAINT = Object.freeze({ color: 0xd9dbde, metalness: 0.32, roughness: 0.42, clearcoat: 1, clearcoatRoughness: 0.035, envMapIntensity: 1.1 }); // pearl white under a deep clearcoat
const ARCH_LIP = 0.011; // black edge around each wheel arch
/** Behind the seats the glass covers the powertrain, so it is opaque there. */
const SEE_THROUGH_FROM_Z = -0.72;
const GLASS_TINT = 0.72; // share of the light the tinted glass stops
const fl = (n) => n.toFixed(4);
const { front, rear, cowlZ, noseZ, tailZ } = CAR_DIMENSIONS;

/** Rear thruster ports on the tail face: [x, y]. Exported so the flames can line up with them. */
export const REAR_THRUSTERS = Object.freeze([[-0.45, 0.56], [-0.15, 0.56], [0.15, 0.56], [0.45, 0.56]]);

const LIVERY_GLSL = /* glsl */ `
uniform float uTail;
uniform float uHead;
uniform float uThrust;
varying float vSpan;
varying vec3 vObj;

struct Livery { float glass; float trim; float tail; float head; float amber; float seam; float accent; float port; float frit; };

float lvAbove(float edge, float x) {
  float w = fwidth(x) * 0.75 + 1e-5;
  return smoothstep(edge - w, edge + w, x);
}
float lvSegment(vec2 p, vec2 a, vec2 b) {
  vec2 pa = p - a, ba = b - a;
  return length(pa - ba * clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0));
}
float lvLine(float d, float halfWidth) {
  return 1.0 - smoothstep(halfWidth, halfWidth + fwidth(d) * 1.2 + 1e-5, abs(d));
}

Livery livery() {
  float ax = abs(vObj.x), y = vObj.y, z = vObj.z, s = vSpan;
  float onNoseFace = lvAbove(${fl(noseZ - 0.004)}, z);
  float onTailFace = 1.0 - lvAbove(${fl(tailZ + 0.004)}, z);
  float behindCowl = 1.0 - lvAbove(${fl(cowlZ)}, z);

  // Glass: side windows between the beltline (7) and the A-line ridge (8); windshield, roof and rear
  // panel inboard of the ridge. A body-colour rail is left along the ridge itself.
  float side = lvAbove(7.0, s) * (1.0 - lvAbove(7.8, s));
  float top = lvAbove(8.24, s) * lvAbove(-1.95, z);
  float glass = behindCowl * max(side, top) * (1.0 - onTailFace);

  // Black cladding: underbody, a sill that rises toward the tail, wheel wells, front and rear fascia.
  float lower = 1.0 - lvAbove(5.0, s);
  float underbody = 1.0 - lvAbove(2.4, s);
  float cladLine = 0.25 + 0.42 * clamp((-0.3 - z) / 1.9, 0.0, 1.0) + 0.05 * clamp((z - 1.85) / 0.35, 0.0, 1.0);
  float cladding = (1.0 - lvAbove(cladLine, y)) * lower;
  float wellF = 1.0 - lvAbove(${fl(front.arch + ARCH_LIP)}, length(vec2(z - ${fl(front.z)}, y - ${fl(front.y)})));
  float wellR = 1.0 - lvAbove(${fl(rear.arch + ARCH_LIP)}, length(vec2(z - ${fl(rear.z)}, y - ${fl(rear.y)})));
  float well = max(wellF, wellR) * lvAbove(0.5, ax) * (1.0 - lvAbove(7.9, s));
  float noseFascia = onNoseFace * (1.0 - lvAbove(0.3, y));
  float tailFascia = onTailFace * (1.0 - lvAbove(0.64, y));
  float trim = max(max(max(underbody, cladding), well), max(noseFascia, tailFascia));

  // Headlights sit in a dark pocket on the facet between the hood panel edge (9) and the ridge (8).
  float pocketZone = lvAbove(8.06, s) * (1.0 - lvAbove(8.94, s));
  float pocket = pocketZone * lvAbove(1.96, z) * (1.0 - onNoseFace);
  float head = (1.0 - lvAbove(0.011, lvSegment(vec2(ax, z), vec2(0.6, 2.1), vec2(0.7, 2.01)))) * pocketZone;
  // Full-width front light bar along the leading edge of the hood.
  float frontBar = onNoseFace * lvLine(y - 0.418, 0.008) * (1.0 - lvAbove(0.6, ax));
  head = max(head, frontBar);
  trim = max(trim, pocket) * (1.0 - head);

  // Tail: one full-width bar with a thinner bar beneath it.
  float tail = onTailFace * max(lvLine(y - 0.81, 0.011), lvLine(y - 0.757, 0.0035)) * (1.0 - lvAbove(0.9, ax));
  trim *= 1.0 - tail;

  // Thruster ports in the rear fascia: a metal ring around a core that lights up in flight.
  float port = 0.0;
  float ring = 0.0;
  ${REAR_THRUSTERS.filter(([x]) => x > 0).map(([x, y]) => `{
    float d = length(vec2(ax - ${fl(x)}, y - ${fl(y)}));
    port = max(port, 1.0 - lvAbove(0.04, d));
    ring = max(ring, lvLine(d - 0.05, 0.009));
  }`).join('\n  ')}
  port *= onTailFace;
  float fins = onTailFace * (1.0 - lvAbove(0.47, y)) * lvLine(fract(ax * 5.0 + 0.5) - 0.5, 0.04);
  // Front intake: a shallow mesh of slats set into the nose fascia.
  float slats = onNoseFace * lvAbove(0.19, y) * (1.0 - lvAbove(0.275, y)) * (1.0 - lvAbove(0.52, ax)) * lvLine(fract(y * 36.0) - 0.5, 0.12);
  float accent = max(max(ring * onTailFace, fins), slats * 0.3);

  // Amber side marker on the shoulder crease behind the front wheel.
  float amber = (1.0 - lvAbove(0.05, abs(z - 0.9))) * lvLine(y - 0.728, 0.01) * lvAbove(0.9, ax);

  // Door shut lines (the front one leans forward at the top) and a flush pull handle under the beltline.
  float doorZone = (1.0 - lvAbove(7.0, s)) * lvAbove(3.0, s);
  float shut = max(lvLine(z - ${fl(DOOR.frontZ)} - (y - 0.3) * ${fl(DOOR.frontLean)}, 0.0022), lvLine(z - ${fl(DOOR.rearZ)}, 0.0022));
  float handle = 1.0 - lvAbove(0.011, lvSegment(vec2(z, y), vec2(-0.45, 0.648), vec2(-0.31, 0.652)));
  float seam = max(shut, handle * lvAbove(0.5, ax)) * doorZone * (1.0 - trim);

  float sideFrit = max(1.0 - smoothstep(7.03, 7.08, s), smoothstep(7.7, 7.75, s));
  float topFrit = max(1.0 - smoothstep(8.3, 8.36, s), max(smoothstep(0.97, 1.0, z), lvLine(z + 0.1, 0.05)));
  float frit = s < 8.0 ? sideFrit : topFrit;

  return Livery(glass, trim, tail, head, amber, seam, accent, port, frit);
}
`;

const SPAN_VARYINGS = Object.freeze([
  ['#include <common>', '#include <common>\nattribute float aSpan;\nvarying float vSpan;\nvarying vec3 vObj;'],
  ['#include <begin_vertex>', '#include <begin_vertex>\nvSpan = aSpan;\nvObj = position;'],
]);
const passSpans = (shader) => SPAN_VARYINGS.reduce((source, [from, to]) => source.replace(from, to), shader.vertexShader);

/** Plain painted parts (wing, mirrors) in the same finish as the body. */
export const createPanelPaint = () => new THREE.MeshPhysicalMaterial(PAINT);

/**
 * The tinted glass, drawn over the same skin as the paint: reflections at full strength on top of a
 * darkened view of whatever is inside. The paint leaves a hole here.
 */
export function createGlassMaterial() {
  const material = new THREE.MeshPhysicalMaterial({
    color: 0x0b0806, metalness: 0, roughness: 0.03, ior: 1.5, specularColor: new THREE.Color(1, 0.9, 0.8), clearcoat: 1, clearcoatRoughness: 0.01, envMapIntensity: 0.95,
    transparent: true, depthWrite: false,
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
  });
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, { uTail: { value: 0 }, uHead: { value: 0 }, uThrust: { value: 0 } });
    shader.vertexShader = passSpans(shader);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${LIVERY_GLSL}`)
      .replace('#include <color_fragment>', /* glsl */ `#include <color_fragment>
        Livery lv = livery();
        if (lv.glass < 0.5 || vObj.z < ${fl(SEE_THROUGH_FROM_Z)}) discard;`)
      .replace('#include <opaque_fragment>', /* glsl */ `
        float grazing = 1.0 - abs(dot(normal, normalize(vViewPosition)));
        diffuseColor.a = mix(${fl(GLASS_TINT)}, 0.96, pow(grazing, 4.0));
        // A printed black border hides where the glass is bonded to the body.
        diffuseColor.a = max(diffuseColor.a, lv.frit);
        gl_FragColor = vec4(outgoingLight, diffuseColor.a);`);
  };
  material.customProgramCacheKey = () => 'roadster-glass-v1';
  return material;
}

/**
 * @returns {{ material: THREE.MeshPhysicalMaterial,
 *   uniforms: { uTail: {value:number}, uHead: {value:number}, uThrust: {value:number} } }}
 */
export function createBodyMaterial() {
  const uniforms = { uTail: { value: 2.4 }, uHead: { value: 1.6 }, uThrust: { value: 0 } };
  const material = new THREE.MeshPhysicalMaterial({
    ...PAINT,
  });
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = passSpans(shader);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${LIVERY_GLSL}`)
      .replace('#include <color_fragment>', /* glsl */ `#include <color_fragment>
        Livery lv = livery();
        if (lv.glass > 0.5 && vObj.z > ${fl(SEE_THROUGH_FROM_Z)}) discard; // the glass material draws this part
        // Pearl: fine flakes that each catch the light a little differently, faded out before they could shimmer.
        vec3 flakeCell = floor(vObj * 900.0);
        float flake = fract(sin(dot(flakeCell, vec3(12.9898, 78.233, 37.719))) * 43758.5453);
        diffuseColor.rgb *= 1.0 + (flake - 0.5) * 0.16 * (1.0 - smoothstep(0.25, 1.0, fwidth(vObj.x + vObj.y + vObj.z) * 900.0));
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.012, 0.01, 0.009), lv.glass);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.014), lv.trim);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.2, 0.21, 0.23), lv.accent);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.004), lv.port);
        diffuseColor.rgb *= 1.0 - 0.72 * lv.seam;`)
      .replace('#include <roughnessmap_fragment>', /* glsl */ `#include <roughnessmap_fragment>
        roughnessFactor = mix(roughnessFactor, 0.05, lv.glass);
        roughnessFactor = mix(roughnessFactor, 0.6, lv.trim);`)
      .replace('#include <metalnessmap_fragment>', /* glsl */ `#include <metalnessmap_fragment>
        metalnessFactor = mix(metalnessFactor, 0.6, lv.glass);
        metalnessFactor = mix(metalnessFactor, 0.1, lv.trim);
        metalnessFactor = mix(metalnessFactor, 0.9, lv.accent);`)
      .replace('#include <emissivemap_fragment>', /* glsl */ `#include <emissivemap_fragment>
        totalEmissiveRadiance += vec3(1.0, 0.04, 0.03) * lv.tail * uTail;
        totalEmissiveRadiance += vec3(0.86, 0.93, 1.0) * lv.head * uHead;
        totalEmissiveRadiance += vec3(1.0, 0.45, 0.05) * lv.amber * 1.6;
        totalEmissiveRadiance += vec3(0.45, 0.75, 1.0) * lv.port * uThrust * 6.0;`)
      .replace('#include <lights_physical_fragment>', /* glsl */ `#include <lights_physical_fragment>
        #ifdef USE_CLEARCOAT
          material.clearcoat = mix(material.clearcoat, 1.0, lv.glass) * (1.0 - lv.trim);
          material.clearcoatRoughness = mix(material.clearcoatRoughness, 0.03, lv.glass);
        #endif`);
  };
  material.customProgramCacheKey = () => 'roadster-livery-v11';
  return { material, uniforms };
}
