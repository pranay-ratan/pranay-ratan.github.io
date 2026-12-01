// Pure sphere math for the planet. No three.js, so it is unit-testable.
// Convention: y is the north pole, longitude 0 is +x, east is toward -z (matches THREE.SphereGeometry UVs
// with an equirectangular texture whose left edge is longitude -180).

export const PLANET_RADIUS = 1600;
export const KM_PER_UNIT = 6371 / PLANET_RADIUS;
const DEG = Math.PI / 180;
const EPS = 1e-9;

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/** Tiny immutable vec3 helpers on plain [x, y, z] arrays. */
export const vec = Object.freeze({
  dot: (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
  cross: (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]],
  scale: (a, s) => [a[0] * s, a[1] * s, a[2] * s],
  add: (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]],
  sub: (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]],
  length: (a) => Math.hypot(a[0], a[1], a[2]),
  normalize: (a) => {
    const len = Math.hypot(a[0], a[1], a[2]);
    return len < EPS ? [0, 0, 0] : [a[0] / len, a[1] / len, a[2] / len];
  },
});

/** @returns {[number, number, number]} unit vector for a latitude/longitude in degrees */
export function latLonToVec(lat, lon) {
  const phi = lat * DEG;
  const lam = lon * DEG;
  return [Math.cos(phi) * Math.cos(lam), Math.sin(phi), -Math.cos(phi) * Math.sin(lam)];
}

/** @returns {{lat:number, lon:number}} degrees */
export function vecToLatLon(v) {
  return { lat: Math.asin(clamp(v[1], -1, 1)) / DEG, lon: Math.atan2(-v[2], v[0]) / DEG };
}

/** Local east/north/up at a unit position. East is arbitrary (but valid) exactly at the poles. */
export function tangentFrame(p) {
  const raw = vec.cross([0, 1, 0], p);
  const east = vec.length(raw) < 1e-6 ? [0, 0, -1] : vec.normalize(raw);
  return { east, north: vec.cross(p, east), up: p };
}

/** Rotate v about a unit axis by angle (Rodrigues). Positive = counter-clockwise looking down the axis. */
export function rotateAbout(v, axis, angle) {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const k = vec.dot(axis, v) * (1 - c);
  const x = vec.cross(axis, v);
  return [v[0] * c + x[0] * s + axis[0] * k, v[1] * c + x[1] * s + axis[1] * k, v[2] * c + x[2] * s + axis[2] * k];
}

/** Move along the great circle through p in direction f by a central angle. Returns new {p, f}. */
export function moveAlong(p, f, angle) {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const np = vec.normalize(vec.add(vec.scale(p, c), vec.scale(f, s)));
  const nf = vec.sub(vec.scale(f, c), vec.scale(p, s));
  // Re-orthogonalise so numeric drift never tilts the heading out of the tangent plane.
  return { p: np, f: vec.normalize(vec.sub(nf, vec.scale(np, vec.dot(nf, np)))) };
}

/** Great-circle distance in world units. */
export function arcDistance(a, b, radius = PLANET_RADIUS) {
  return radius * Math.acos(clamp(vec.dot(a, b), -1, 1));
}

/** Point reached by travelling (east, north) world units from origin (azimuthal equidistant chart). */
export function offsetOnSphere(origin, east, north, radius = PLANET_RADIUS) {
  const d = Math.hypot(east, north);
  if (d < EPS) return [origin[0], origin[1], origin[2]];
  const fr = tangentFrame(origin);
  const dir = vec.add(vec.scale(fr.east, east / d), vec.scale(fr.north, north / d));
  const a = d / radius;
  return vec.normalize(vec.add(vec.scale(origin, Math.cos(a)), vec.scale(dir, Math.sin(a))));
}

/** Inverse of offsetOnSphere: chart coordinates [east, north] of p around origin. */
export function sphereToLocal(origin, p, radius = PLANET_RADIUS) {
  const c = clamp(vec.dot(origin, p), -1, 1);
  const a = Math.acos(c);
  const t = vec.sub(p, vec.scale(origin, c));
  const len = vec.length(t);
  if (a < EPS || len < EPS) return [0, 0];
  const fr = tangentFrame(origin);
  return [(vec.dot(t, fr.east) / len) * a * radius, (vec.dot(t, fr.north) / len) * a * radius];
}

/** Unit tangent at p pointing toward target along the great circle, or null if undefined. */
export function directionTo(p, target) {
  const t = vec.sub(target, vec.scale(p, vec.dot(p, target)));
  const len = vec.length(t);
  return len < EPS ? null : vec.scale(t, 1 / len);
}

/** Signed angle from `from` to `to` about `axis`. Positive = counter-clockwise (a left turn about up). */
export function signedAngle(from, to, axis) {
  return Math.atan2(vec.dot(axis, vec.cross(from, to)), vec.dot(from, to));
}

/** Compass bearing in degrees (0 = north, 90 = east) of tangent direction f at p. */
export function bearingDeg(p, f) {
  const fr = tangentFrame(p);
  return ((Math.atan2(vec.dot(f, fr.east), vec.dot(f, fr.north)) / DEG) + 360) % 360;
}

/** Unit tangent at p for a compass bearing in degrees. */
export function headingVec(p, bearing) {
  const fr = tangentFrame(p);
  const b = bearing * DEG;
  return vec.normalize(vec.add(vec.scale(fr.north, Math.cos(b)), vec.scale(fr.east, Math.sin(b))));
}

/**
 * Frame for an object placed at chart coordinates (east, north) around origin, with axes aligned to the
 * chart (not to true geographic east), so buildings, roads and collision boxes all agree.
 */
export function chartFrame(origin, east, north, radius = PLANET_RADIUS) {
  const position = offsetOnSphere(origin, east, north, radius);
  const ahead = offsetOnSphere(origin, east + 0.5, north, radius);
  const raw = vec.sub(ahead, position);
  const eastDir = vec.normalize(vec.sub(raw, vec.scale(position, vec.dot(raw, position))));
  return { position, east: eastDir, north: vec.cross(position, eastDir), up: position };
}
