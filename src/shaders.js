// GLSL for the planet: ground (land, ocean, city lights), sky dome, atmosphere halo and clouds.
// All shaders output linear HDR colour; tone mapping happens once in the post-processing output pass.
import { latLonToVec, PLANET_RADIUS } from './geo.js';

const v3 = (v) => `vec3(${v.map((n) => n.toFixed(5)).join(', ')})`;
const blob = ([lat, lon, tightness]) => `exp(-${tightness.toFixed(1)} * (1.0 - dot(N, ${v3(latLonToVec(lat, lon))})))`;

// Rough real-world dry and icy regions as [lat, lon, tightness], so the globe reads as Earth.
const DESERTS = [[23, 12, 14], [24, 45, 40], [-25, 133, 30], [42, 95, 30], [31, -110, 70], [-23, 20, 70], [-24, -69, 140], [30, 62, 60]];
const ICE = [[74, -41, 45], [34, 86, 90]];

const NOISE = /* glsl */ `
float hash13(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.zyx + 31.32);
  return fract((p.x + p.y) * p.z);
}
float vnoise(vec3 p) {
  vec3 i = floor(p), f = fract(p);
  f = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  return mix(
    mix(mix(hash13(i), hash13(i + vec3(1, 0, 0)), f.x), mix(hash13(i + vec3(0, 1, 0)), hash13(i + vec3(1, 1, 0)), f.x), f.y),
    mix(mix(hash13(i + vec3(0, 0, 1)), hash13(i + vec3(1, 0, 1)), f.x), mix(hash13(i + vec3(0, 1, 1)), hash13(i + vec3(1, 1, 1)), f.x), f.y),
    f.z);
}
float fbm(vec3 p) {
  float a = 0.5, s = 0.0;
  for (int i = 0; i < 4; i++) { s += a * vnoise(p); p = p * 2.03 + 17.1; a *= 0.5; }
  return s;
}
`;

const WORLD_VERTEX = /* glsl */ `
varying vec2 vUv;
varying vec3 vPos;
void main() {
  vUv = uv;
  vPos = (modelMatrix * vec4(position, 1.0)).xyz;
  gl_Position = projectionMatrix * viewMatrix * vec4(vPos, 1.0);
}
`;

export const GROUND_SHADER = Object.freeze({
  vertexShader: WORLD_VERTEX,
  fragmentShader: /* glsl */ `
uniform sampler2D tLand;
uniform vec3 uSun;
uniform float uTime;
uniform float uHaze;
uniform float uRim;
uniform vec4 uHubs[HUB_COUNT];
uniform vec3 uCarPos;
uniform vec3 uCarFwd;
uniform float uHeadlight;
varying vec2 vUv;
varying vec3 vPos;
${NOISE}
void main() {
  vec3 N = normalize(vPos);
  vec3 toCam = cameraPosition - vPos;
  float dist = length(toCam);
  vec3 V = toCam / dist;
  float near = 1.0 - smoothstep(250.0, 900.0, dist);

  // Coastline: threshold the soft mask, with a little noise so close-up shores look natural.
  float wobble = near > 0.0 ? (vnoise(N * 600.0) - 0.5) * 0.7 * near : 0.0;
  vec3 m = texture2D(tLand, vUv + vec2(wobble * 0.0012, wobble * 0.0009)).rgb;
  float aa = fwidth(m.r) * 0.9 + 0.004;
  float land = smoothstep(0.5 - aa, 0.5 + aa, m.r);

  // Land colour by latitude, dryness and noise.
  float absLat = abs(asin(clamp(N.y, -1.0, 1.0)));
  float n1 = fbm(N * 6.0);
  float n2 = fbm(N * 30.0 + 3.0);
  float arid = clamp(${DESERTS.map(blob).join(' + ')}, 0.0, 1.0) * smoothstep(0.25, 0.6, n1 + 0.25);
  float ice = clamp(${ICE.map(blob).join(' + ')}, 0.0, 1.0);
  vec3 landCol = mix(vec3(0.035, 0.09, 0.04), vec3(0.11, 0.16, 0.055), smoothstep(0.35, 0.65, n2));
  landCol = mix(landCol, vec3(0.4, 0.31, 0.19), arid);
  landCol = mix(landCol, vec3(0.2, 0.2, 0.17), smoothstep(0.98, 1.16, absLat + (n1 - 0.5) * 0.3));
  landCol = mix(landCol, vec3(0.78, 0.83, 0.88), max(smoothstep(1.14, 1.26, absLat + (n1 - 0.5) * 0.2), ice * smoothstep(0.3, 0.6, n1 + ice * 0.4)));
  // Relief: rolling hills everywhere, with rocky ranges and snow where the terrain noise peaks.
  float hills = fbm(N * 60.0 + 2.0);
  float range = fbm(N * 13.0 + 7.0);
  float rocky = smoothstep(0.56, 0.74, range) * (1.0 - arid * 0.5);
  landCol *= 0.74 + 0.55 * hills;
  landCol = mix(landCol, vec3(0.17, 0.16, 0.155) * (0.7 + 0.6 * hills), rocky * 0.75);
  landCol = mix(landCol, vec3(0.8, 0.84, 0.9), smoothstep(0.74, 0.86, range) * smoothstep(0.35, 0.6, hills) * smoothstep(0.35, 0.9, absLat + 0.25));
  landCol *= mix(1.0, 0.7 + 0.42 * vnoise(vPos * 0.33) + 0.18 * vnoise(vPos * 2.1), near);
  for (int i = 0; i < HUB_COUNT; i++) {
    float d = acos(clamp(dot(N, uHubs[i].xyz), -1.0, 1.0)) * ${PLANET_RADIUS.toFixed(1)};
    float paved = 1.0 - smoothstep(uHubs[i].w * 0.72, uHubs[i].w, d);
    landCol = mix(landCol, landCol * 0.7 + vec3(0.012, 0.014, 0.018), paved * 0.55);
  }
  // Close-up ground: tufts and bare patches, fading out before they can shimmer.
  float close = 1.0 - smoothstep(18.0, 110.0, dist);
  if (close > 0.0) {
    float tuft = vnoise(vPos * 5.5) * 0.6 + vnoise(vPos * 15.0) * 0.4;
    float patchy = smoothstep(0.42, 0.62, vnoise(vPos * 0.21));
    vec3 lush = landCol * (0.62 + 0.85 * tuft) + vec3(0.004, 0.012, 0.002);
    vec3 bare = mix(landCol, vec3(0.115, 0.095, 0.07), 0.6) * (0.75 + 0.5 * tuft);
    landCol = mix(landCol, mix(lush, bare, patchy * 0.7), close);
  }
  float beach = smoothstep(0.5, 0.515, m.r) * (1.0 - smoothstep(0.55, 0.6, m.r));
  landCol = mix(landCol, vec3(0.46, 0.4, 0.28), beach * 0.75);
  float shelf = smoothstep(0.08, 0.5, m.b);
  vec3 sea = mix(vec3(0.004, 0.018, 0.055), vec3(0.015, 0.15, 0.2), shelf * shelf);

  // Sun, sky fill and a soft terminator.
  float ndl = dot(N, uSun);
  float day = smoothstep(-0.1, 0.22, ndl);
  float twilight = smoothstep(-0.22, 0.0, ndl) * (1.0 - smoothstep(0.0, 0.32, ndl));
  vec3 sunCol = mix(vec3(1.0, 0.4, 0.15), vec3(1.0, 0.95, 0.88), smoothstep(0.0, 0.4, ndl)) * 2.6;
  vec3 ambient = mix(vec3(0.011, 0.016, 0.036), vec3(0.2, 0.31, 0.5), day);
  float direct = max(ndl, 0.0) * day;

  // Ocean: animated wave normals, sun glitter and a fresnel sky reflection.
  vec3 wave = vec3(vnoise(vPos * 0.45 + uTime * 0.35), vnoise(vPos * 0.45 + 7.0 - uTime * 0.28), vnoise(vPos * 1.3 + 13.0 + uTime * 0.5)) - 0.5;
  vec3 wN = normalize(N + wave * (0.02 + 0.16 * near));
  vec3 H = normalize(uSun + V);
  float glitter = pow(max(dot(wN, H), 0.0), 240.0) * 7.0 + pow(max(dot(wN, H), 0.0), 22.0) * 0.22;
  float fresnel = pow(1.0 - max(dot(N, V), 0.0), 5.0);
  vec3 skyRefl = mix(vec3(0.008, 0.012, 0.028), vec3(0.32, 0.47, 0.72), day) + vec3(1.0, 0.42, 0.18) * twilight * 0.55;
  vec3 seaLit = sea * (sunCol * direct + ambient) + sunCol * glitter * day + skyRefl * fresnel * 0.65;
  vec3 landLit = landCol * (sunCol * direct * 0.9 + ambient);
  vec3 col = mix(seaLit, landLit, land);

  // Headlights: a real cone of light on whatever the car is pointing at.
  vec3 toFrag = vPos - uCarPos;
  float fragDist = length(toFrag);
  float cone = smoothstep(0.8, 0.97, dot(toFrag / max(fragDist, 0.001), uCarFwd));
  col += mix(sea + 0.01, landCol, land) * cone * uHeadlight * 9.0 / (1.0 + fragDist * fragDist * 0.01);

  // City lights on the night side: sparkles up close, soft glows from orbit.
  float lights = m.g * land * (1.0 - day);
  float sparkle = mix(smoothstep(0.52, 0.72, hash13(floor(N * 1500.0))) * 2.6, 1.0, smoothstep(200.0, 900.0, dist));
  col += vec3(1.0, 0.64, 0.3) * lights * sparkle * 2.4 * smoothstep(60.0, 220.0, dist);

  // Faint map graticule every 10 degrees, visible from altitude.
  vec2 grid = vUv * vec2(36.0, 18.0);
  vec2 gridLine = abs(fract(grid - 0.5) - 0.5) / fwidth(grid);
  col += vec3(0.25, 0.5, 0.8) * (1.0 - min(min(gridLine.x, gridLine.y), 1.0)) * 0.05 * uRim;

  // Atmosphere: limb glow from above, distance haze near the ground.
  float rim = pow(1.0 - max(dot(N, V), 0.0), 3.0);
  vec3 air = mix(vec3(0.01, 0.018, 0.045), vec3(0.24, 0.48, 0.95), day) + vec3(1.0, 0.4, 0.16) * twilight;
  float haze = 1.0 - exp(-dist * uHaze);
  col = mix(col, air * 0.9, clamp(rim * 0.55 * uRim + haze, 0.0, 0.88));
  gl_FragColor = vec4(col, 1.0);
}
`,
});

export const SKY_SHADER = Object.freeze({
  vertexShader: /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = position;
  vec4 p = projectionMatrix * viewMatrix * vec4(position + cameraPosition, 1.0);
  gl_Position = p.xyww;
}
`,
  fragmentShader: /* glsl */ `
uniform vec3 uUp;
uniform vec3 uSun;
uniform vec3 uMoon;
uniform float uAlt;
uniform float uTime;
uniform float uEnv;
varying vec3 vDir;
${NOISE}
float starLayer(vec3 d, float scale) {
  vec3 p = d * scale;
  vec3 cell = floor(p);
  float h = hash13(cell);
  vec3 offset = (vec3(hash13(cell + 1.7), hash13(cell + 5.3), hash13(cell + 9.1)) - 0.5) * 0.6;
  float r = length(fract(p) - 0.5 - offset);
  return smoothstep(0.972, 1.0, h) * smoothstep(0.11, 0.0, r) * (0.65 + 0.35 * sin(uTime * 1.7 + h * 90.0));
}
void main() {
  vec3 d = normalize(vDir);
  float sunE = dot(uUp, uSun);
  float cz = dot(d, uUp);
  float mu = dot(d, uSun);
  float toward = max(mu, 0.0);
  float day = smoothstep(-0.14, 0.2, sunE);
  float twilight = smoothstep(-0.34, -0.04, sunE) * (1.0 - smoothstep(0.1, 0.5, sunE));
  float t = pow(1.0 - clamp(cz, 0.0, 1.0), 2.6);

  vec3 sky = mix(mix(vec3(0.003, 0.006, 0.018), vec3(0.012, 0.02, 0.045), t), mix(vec3(0.05, 0.19, 0.58), vec3(0.42, 0.62, 0.92), t), day);
  sky += (vec3(1.0, 0.4, 0.1) * (pow(toward, 4.0) * t * 1.25 + pow(toward, 32.0) * 0.7)
        + vec3(0.85, 0.3, 0.45) * t * 0.24 * (0.4 + 0.6 * toward)) * twilight;
  float atmo = exp(-uAlt / 150.0);
  vec3 col = sky * atmo;

  // Stars and a faint galactic band, hidden by daylight inside the atmosphere.
  float starVis = clamp(1.0 - day * atmo * 1.5, 0.0, 1.0);
  float band = exp(-pow(dot(d, normalize(vec3(0.3, 0.75, 0.55))) * 3.2, 2.0));
  col += (vec3(starLayer(d, 150.0)) + vec3(0.8, 0.9, 1.0) * starLayer(d, 290.0) * 0.7) * starVis * 1.6;
  col += vec3(0.05, 0.06, 0.1) * band * (0.4 + fbm(d * 9.0)) * starVis * 0.5;

  // Sun: reddens and dims as it nears the local horizon.
  vec3 sunTint = mix(vec3(1.0, 0.36, 0.12), vec3(1.0, 0.93, 0.82), smoothstep(0.02, 0.35, mix(1.0, sunE, atmo)));
  col += sunTint * (smoothstep(0.99986, 0.99995, mu) * 6.0 + pow(toward, 1800.0) * 2.0 + pow(toward, 220.0) * 0.22 + pow(toward, 40.0) * 0.07 * (day + twilight));

  // Moon: a lit sphere, so it shows the right phase for where the sun is.
  float md = dot(d, uMoon);
  const float MOON = 0.03;
  vec3 off = (d - uMoon * md) / MOON;
  float r2 = dot(off, off);
  if (md > 0.0 && r2 < 1.0) {
    vec3 n = normalize(off - uMoon * sqrt(1.0 - r2));
    float lit = max(dot(n, uSun), 0.0);
    float maria = 0.72 + 0.28 * fbm(n * 3.5 + 4.0);
    col = mix(col, vec3(0.92, 0.9, 0.84) * (lit * 2.2 * maria + 0.012), smoothstep(1.0, 0.94, r2));
  }

  // When baked into the car's reflection map, the lower hemisphere shows the ground.
  if (uEnv > 0.5) {
    vec3 ground = mix(vec3(0.004, 0.006, 0.012), vec3(0.07, 0.085, 0.07), day) + vec3(0.1, 0.04, 0.015) * twilight;
    col = mix(col, ground, smoothstep(0.02, -0.1, cz));
  }
  gl_FragColor = vec4(col, 1.0);
}
`,
});

export const HALO_SHADER = Object.freeze({
  vertexShader: WORLD_VERTEX,
  fragmentShader: /* glsl */ `
uniform vec3 uSun;
uniform float uFade;
uniform float uLimb;
varying vec3 vPos;
void main() {
  vec3 N = normalize(vPos);
  vec3 V = normalize(cameraPosition - vPos);
  float limb = clamp(-dot(N, V) / uLimb, 0.0, 1.0);
  float ndl = dot(N, uSun);
  float lit = smoothstep(-0.3, 0.25, ndl);
  vec3 tint = mix(vec3(1.0, 0.42, 0.18), vec3(0.3, 0.6, 1.0), smoothstep(-0.05, 0.3, ndl));
  gl_FragColor = vec4(tint * pow(limb, 3.2) * lit * uFade * 1.6, 1.0);
}
`,
});

export const CLOUD_SHADER = Object.freeze({
  vertexShader: WORLD_VERTEX,
  fragmentShader: /* glsl */ `
uniform vec3 uSun;
uniform float uTime;
varying vec3 vPos;
${NOISE}
void main() {
  vec3 N = normalize(vPos);
  // Domain-warped noise gives swirling weather systems instead of blobs.
  vec3 drift = vec3(uTime * 0.004, 0.0, uTime * 0.002);
  vec3 warp = (vec3(vnoise(N * 5.0 + drift), vnoise(N * 5.0 + 5.2), vnoise(N * 5.0 + 9.7 - drift)) - 0.5) * 0.8;
  float n = fbm(N * 7.0 + warp * 2.2) * 0.6 + fbm(N * 26.0 + warp * 3.0) * 0.28 + vnoise(N * 110.0) * 0.12;
  float cover = smoothstep(0.47, 0.66, n);
  float ndl = dot(N, uSun);
  float day = smoothstep(-0.16, 0.2, ndl);
  float twilight = smoothstep(-0.25, 0.0, ndl) * (1.0 - smoothstep(0.0, 0.35, ndl));
  vec3 lit = mix(vec3(0.014, 0.02, 0.04), vec3(1.05), day);
  lit = mix(lit, vec3(1.3, 0.55, 0.3), twilight * 0.75);
  float fade = smoothstep(45.0, 170.0, length(cameraPosition - vPos));
  gl_FragColor = vec4(lit, cover * 0.86 * fade);
}
`,
});
