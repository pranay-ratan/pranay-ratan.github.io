// Faceted wedge roadster body. The shape is described by "rails": straight character lines running
// nose to tail (floor edge, shoulder crease, the A-line ridge that runs roof edge -> A-pillar -> fender
// -> headlight, hood panel edge, centreline). Each cross-section is a polyline through the rails, so
// the body is made of flat planes with crisp creases. Units are metres, +z forward, y up, ground y = 0.
// No brand marks.
import * as THREE from 'three';

export const CAR_DIMENSIONS = Object.freeze({
  tailZ: -2.2,
  noseZ: 2.2,
  cowlZ: 1.05,
  front: Object.freeze({ z: 1.3, y: 0.365, radius: 0.365, width: 0.26, x: 0.86, arch: 0.41 }),
  rear: Object.freeze({ z: -1.35, y: 0.38, radius: 0.38, width: 0.32, x: 0.855, arch: 0.425 }),
  wellInnerX: 0.6,
});

/** Section parameters: denser near each crease so the edges stay tight when normals are smoothed. */
const SPAN_SAMPLES = Object.freeze([0, 0.04, 0.1, 0.17, 0.25, 0.33, 0.41, 0.5, 0.59, 0.67, 0.75, 0.83, 0.9, 0.96]);
export const SPANS_PER_SIDE = 10;
const MAIN_STEP = 0.02;
const CREASE_OFFSET = 0.01;
const ARCH_REACH = 0.15; // no vertex further than this outside an arch touches one inside it
const SIDE_SPAN_LIMIT = 7.9; // arches only cut the body side, never the hood or roof planes
const TAIL_AXIS_Y = 0.68;
const NOSE_AXIS_Y = 0.28;

/** Piecewise-linear interpolation through [z, value] keys. */
function rail(keys) {
  const fn = (z) => {
    if (z <= keys[0][0]) return keys[0][1];
    for (let i = 1; i < keys.length; i += 1) {
      if (z <= keys[i][0]) {
        const t = (z - keys[i - 1][0]) / (keys[i][0] - keys[i - 1][0]);
        return keys[i - 1][1] + (keys[i][1] - keys[i - 1][1]) * t;
      }
    }
    return keys[keys.length - 1][1];
  };
  fn.keys = keys.map((k) => k[0]);
  return fn;
}

// Rails: [z, value]. Tuned against front, side, rear and top reference views.
const RAILS = Object.freeze({
  topY: rail([[-2.2, 0.88], [-0.4, 1.19], [0.0, 1.185], [1.05, 0.82], [2.2, 0.43]]),
  ridgeW: rail([[-2.2, 0.6], [-0.4, 0.47], [0.0, 0.47], [1.05, 0.76], [1.3, 0.87], [1.75, 0.84], [2.05, 0.72], [2.2, 0.64]]),
  ridgeY: rail([[-2.2, 0.88], [-0.4, 1.18], [0.0, 1.175], [1.05, 0.82], [1.3, 0.86], [2.2, 0.44]]),
  innerW: rail([[-2.2, 0.36], [1.05, 0.46], [2.2, 0.6]]),
  shoulderW: rail([[-2.2, 0.93], [-1.35, 1.02], [-0.4, 0.98], [0.6, 0.97], [0.9, 1.0], [1.75, 1.0], [2.05, 0.88], [2.2, 0.7]]),
  shoulderY: rail([[-2.2, 0.82], [-1.35, 0.82], [-0.4, 0.72], [0.6, 0.7], [0.9, 0.74], [1.3, 0.8], [2.2, 0.42]]),
  floorW: rail([[-2.2, 0.82], [-1.35, 0.9], [1.75, 0.9], [2.05, 0.8], [2.2, 0.64]]),
  floorY: rail([[-2.2, 0.5], [-1.75, 0.16], [1.9, 0.14], [2.2, 0.13]]),
  // How far up the side plane (shoulder -> ridge) the side glass starts. Reaches 1 where the glass ends in a point.
  beltT: rail([[-2.2, 1], [-1.25, 1], [-0.4, 0.52], [1.05, 0.34]]),
});

/** Panels bulge very slightly between their creases, so reflections flow across them like pressed metal: [first span, last span, metres]. */
const CROWNS = Object.freeze([[3, 5, 0.014], [5, 8, 0.009], [8, 10, 0.012]]);

const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];

/** The eleven control points of the right half-section at station z, floor centre to top centre. */
function sectionControlPoints(z) {
  const r = Object.fromEntries(Object.entries(RAILS).map(([k, fn]) => [k, fn(z)]));
  const sill = [r.floorW + 0.04, r.floorY + 0.07];
  const shoulder = [r.shoulderW, r.shoulderY];
  const ridge = [r.ridgeW, r.ridgeY];
  const top = [0, r.topY];
  const onHood = z > CAR_DIMENSIONS.cowlZ;
  const belt = onHood ? 2 / 3 : r.beltT;
  // Behind the cowl the roof/windshield is one flat plane; ahead of it the hood is a flat centre panel.
  const inner = onHood ? [r.innerW, r.topY] : mix(top, ridge, r.innerW / r.ridgeW);
  return [
    [0, r.floorY],
    [r.floorW * 0.6, r.floorY],
    [r.floorW, r.floorY],
    sill,
    mix(sill, shoulder, 0.5),
    shoulder,
    mix(shoulder, ridge, belt / 2),
    mix(shoulder, ridge, belt),
    ridge,
    inner,
    top,
  ];
}

/** Push a point of the section outward by its panel's crown: nothing at the creases, most in the middle. */
function crowned([x, y], span, ctrl) {
  const panel = CROWNS.find(([first, last]) => span >= first && span < last);
  if (!panel) return [x, y];
  const [ax, ay] = ctrl[panel[0]];
  const [bx, by] = ctrl[panel[1]];
  const width = Math.hypot(bx - ax, by - ay);
  const t = Math.min(1, Math.hypot(x - ax, y - ay) / width);
  const bulge = panel[2] * 4 * t * (1 - t);
  return [x + ((by - ay) / width) * bulge, y - ((bx - ax) / width) * bulge];
}

/** Sample the right half-section as a polyline, with each point's span parameter (0..SPANS_PER_SIDE). */
function sampleHalfSection(z, collapseToY) {
  const ctrl = sectionControlPoints(z);
  const points = [];
  for (let span = 0; span < SPANS_PER_SIDE; span += 1) {
    for (const t of SPAN_SAMPLES) {
      const [x, y] = crowned(mix(ctrl[span], ctrl[span + 1], t), span, ctrl);
      points.push({ x, y: collapseToY ?? y, s: span + t });
    }
  }
  const last = ctrl[SPANS_PER_SIDE];
  points.push({ x: last[0], y: collapseToY ?? last[1], s: SPANS_PER_SIDE });
  return points;
}

/**
 * Stations along the car: an even grid plus extra stations hugging every crease, and flat end caps.
 * Each end is: ring, a duplicate ring (so the cap face keeps its own flat normals), then the ring
 * squashed onto a horizontal line, which closes the body with a planar face.
 */
function buildStations() {
  const { tailZ, noseZ } = CAR_DIMENSIONS;
  const zs = new Set();
  const add = (z) => { if (z > tailZ + 1e-4 && z < noseZ - 1e-4) zs.add(Math.round(z * 1e4) / 1e4); };
  for (let z = tailZ + MAIN_STEP; z < noseZ; z += MAIN_STEP) add(z);
  Object.values(RAILS).flatMap((fn) => fn.keys).concat([CAR_DIMENSIONS.cowlZ, tailZ, noseZ]).forEach((key) => {
    add(key - CREASE_OFFSET);
    add(key);
    add(key + CREASE_OFFSET);
  });
  const middle = [...zs].sort((a, b) => a - b).map((z) => ({ z }));
  return [
    { z: tailZ, collapseToY: TAIL_AXIS_Y }, { z: tailZ }, { z: tailZ },
    ...middle,
    { z: noseZ }, { z: noseZ }, { z: noseZ, collapseToY: NOSE_AXIS_Y },
  ];
}

/**
 * Cut the wheel wells. Vertices inside an arch circle (on the body side only, below the ridge) are
 * marked, and the caller drops every triangle that uses one. Every outside vertex that touches an inside
 * one is slid onto the circle itself, so the arch lip is a clean, true circle with no ragged edges.
 */
function cutWheelArches(positions, spans, stationCount, ringCount) {
  const { front, rear, wellInnerX } = CAR_DIMENSIONS;
  const total = stationCount * ringCount;
  const removed = new Uint8Array(total);
  for (const wheel of [front, rear]) {
    const dist = new Float32Array(total);
    const inside = new Uint8Array(total);
    for (let v = 0; v < total; v += 1) {
      const dz = positions[v * 3 + 2] - wheel.z;
      const dy = positions[v * 3 + 1] - wheel.y;
      dist[v] = Math.hypot(dz, dy);
      const onSide = Math.abs(positions[v * 3]) > wellInnerX && spans[v] < SIDE_SPAN_LIMIT;
      inside[v] = onSide && dist[v] < wheel.arch ? 1 : 0;
    }
    for (let i = 0; i < stationCount; i += 1) {
      for (let j = 0; j < ringCount; j += 1) {
        const v = i * ringCount + j;
        if (inside[v] || Math.abs(positions[v * 3]) <= wellInnerX || spans[v] >= SIDE_SPAN_LIMIT || dist[v] > wheel.arch + ARCH_REACH) continue;
        // All eight neighbours: triangles also join diagonal corners of each grid cell.
        const jPrev = (j + ringCount - 1) % ringCount;
        const jNext = (j + 1) % ringCount;
        const neighbours = [i - 1, i, i + 1]
          .filter((row) => row >= 0 && row < stationCount)
          .flatMap((row) => [jPrev, j, jNext].map((col) => row * ringCount + col));
        if (!neighbours.some((n) => inside[n])) continue;
        const scale = wheel.arch / dist[v];
        positions[v * 3 + 2] = wheel.z + (positions[v * 3 + 2] - wheel.z) * scale;
        positions[v * 3 + 1] = wheel.y + (positions[v * 3 + 1] - wheel.y) * scale;
      }
    }
    for (let v = 0; v < total; v += 1) if (inside[v]) removed[v] = 1;
  }
  return removed;
}

/**
 * Build the body shell geometry. The `aSpan` attribute (0 = underbody centre, 5 = shoulder crease,
 * 7 = beltline, 8 = A-line ridge, 10 = top centre) lets the paint shader draw glass, trim and lamps
 * along the car's own lines.
 * @returns {THREE.BufferGeometry}
 */
export function createBodyGeometry() {
  const stations = buildStations();
  const half = stations.map((st) => sampleHalfSection(st.z, st.collapseToY));
  const halfCount = half[0].length;
  const ringCount = halfCount * 2 - 2;
  const positions = new Float32Array(stations.length * ringCount * 3);
  const spans = new Float32Array(stations.length * ringCount);

  stations.forEach((station, i) => {
    for (let j = 0; j < ringCount; j += 1) {
      const mirrored = j >= halfCount;
      const src = half[i][mirrored ? ringCount - j : j];
      const o = (i * ringCount + j) * 3;
      positions[o] = mirrored ? -src.x : src.x;
      positions[o + 1] = src.y;
      positions[o + 2] = station.z;
      spans[i * ringCount + j] = src.s;
    }
  });
  const removed = cutWheelArches(positions, spans, stations.length, ringCount);

  const indices = new Uint32Array((stations.length - 1) * ringCount * 6);
  let k = 0;
  for (let i = 0; i < stations.length - 1; i += 1) {
    for (let j = 0; j < ringCount; j += 1) {
      const j1 = (j + 1) % ringCount;
      const a = i * ringCount + j;
      const b = (i + 1) * ringCount + j;
      const c = i * ringCount + j1;
      const d = (i + 1) * ringCount + j1;
      indices.set([a, c, b, b, c, d], k);
      k += 6;
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('aSpan', new THREE.BufferAttribute(spans, 1));
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  geometry.computeVertexNormals();
  // Drop the panels inside the arches only now, so the lip keeps the smooth shading of the whole side.
  const kept = [];
  for (let i = 0; i < indices.length; i += 3) {
    if (!removed[indices[i]] && !removed[indices[i + 1]] && !removed[indices[i + 2]]) kept.push(indices[i], indices[i + 1], indices[i + 2]);
  }
  geometry.setIndex(kept);
  geometry.computeBoundingSphere();
  return geometry;
}

/** Where the driver's door is cut: left side (+x), between the shut lines, sill to roof rail. */
export const DOOR = Object.freeze({ rearZ: -0.55, frontZ: 0.72, frontLean: 0.22, minSpan: 3, maxSpan: 8, minX: 0.3 });

/** Signed distances to the two shut lines (positive = on the door's side of the line). */
const SHUT_LINES = Object.freeze([
  (v) => v.z - DOOR.rearZ,
  (v) => DOOR.frontZ + (v.y - 0.3) * DOOR.frontLean - v.z,
]);

/** Collects triangles of shared vertex records into an indexed geometry. */
function createMeshBuilder() {
  const slot = new Map();
  const positions = [];
  const normals = [];
  const spans = [];
  const indices = [];
  const indexOf = (v) => {
    if (!slot.has(v)) {
      slot.set(v, positions.length / 3);
      positions.push(v.x, v.y, v.z);
      normals.push(v.nx, v.ny, v.nz);
      spans.push(v.s);
    }
    return slot.get(v);
  };
  return {
    add(polygon) {
      for (let i = 1; i < polygon.length - 1; i += 1) indices.push(indexOf(polygon[0]), indexOf(polygon[i]), indexOf(polygon[i + 1]));
    },
    build() {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
      geometry.setAttribute('aSpan', new THREE.Float32BufferAttribute(spans, 1));
      geometry.setIndex(indices);
      geometry.computeBoundingSphere();
      return geometry;
    },
  };
}

/**
 * Split a convex polygon along the zero line of `distance`. Points where an edge crosses the line are
 * created once per edge (cached), so both halves, and neighbouring triangles, share them exactly.
 */
function splitPolygon(polygon, distance, cache) {
  const inside = [];
  const outside = [];
  polygon.forEach((a, i) => {
    const b = polygon[(i + 1) % polygon.length];
    const da = distance(a);
    const db = distance(b);
    (da >= 0 ? inside : outside).push(a);
    if ((da >= 0) === (db >= 0)) return;
    const [lo, hi] = a.id < b.id ? [a, b] : [b, a];
    const key = `${lo.id}:${hi.id}`;
    if (!cache.has(key)) {
      const t = distance(lo) / (distance(lo) - distance(hi));
      const lerp = (field) => lo[field] + (hi[field] - lo[field]) * t;
      const n = new THREE.Vector3(lerp('nx'), lerp('ny'), lerp('nz')).normalize();
      cache.set(key, { id: cache.nextId(), x: lerp('x'), y: lerp('y'), z: lerp('z'), nx: n.x, ny: n.y, nz: n.z, s: lerp('s') });
    }
    const cut = cache.get(key);
    inside.push(cut);
    outside.push(cut);
  });
  return { inside, outside };
}

/**
 * Cut the driver's door out of the body shell along its shut lines. Triangles that straddle a line
 * are split on it, so both the door and the opening get clean, straight edges that match exactly.
 * @param {THREE.BufferGeometry} body geometry from createBodyGeometry()
 * @returns {{ shell: THREE.BufferGeometry, door: THREE.BufferGeometry }}
 */
export function splitDoor(body) {
  const { position, normal, aSpan } = body.attributes;
  const vertices = Array.from({ length: position.count }, (_, v) => ({
    id: v,
    x: position.getX(v), y: position.getY(v), z: position.getZ(v),
    nx: normal.getX(v), ny: normal.getY(v), nz: normal.getZ(v),
    s: aSpan.getX(v),
  }));
  let nextId = position.count;
  const caches = SHUT_LINES.map(() => Object.assign(new Map(), { nextId: () => { nextId += 1; return nextId; } }));
  const inPanel = (v) => v.x > DOOR.minX && v.s >= DOOR.minSpan && v.s <= DOOR.maxSpan;

  const shell = createMeshBuilder();
  const door = createMeshBuilder();
  const index = body.index.array;
  const others = [];
  for (let i = 0; i < index.length; i += 3) {
    const triangle = [vertices[index[i]], vertices[index[i + 1]], vertices[index[i + 2]]];
    if (!triangle.every(inPanel)) {
      others.push(triangle);
      continue;
    }
    const remaining = SHUT_LINES.reduce((polygon, distance, line) => {
      if (polygon.length < 3) return polygon;
      const { inside, outside } = splitPolygon(polygon, distance, caches[line]);
      if (outside.length >= 3) shell.add(outside);
      return inside;
    }, triangle);
    if (remaining.length >= 3) door.add(remaining);
  }
  // A panel next to the door shares an edge with it. Where a shut line split that edge, give the
  // neighbour the same point, so the skin stays watertight (no T-junctions at the door's corners).
  const cutOn = (a, b) => {
    const key = a.id < b.id ? `${a.id}:${b.id}` : `${b.id}:${a.id}`;
    return caches.map((cache) => cache.get(key)).find(Boolean);
  };
  others.forEach((triangle) => {
    const edge = [0, 1, 2].find((i) => cutOn(triangle[i], triangle[(i + 1) % 3]));
    if (edge === undefined) {
      shell.add(triangle);
      return;
    }
    const [a, b, c] = [triangle[edge], triangle[(edge + 1) % 3], triangle[(edge + 2) % 3]];
    shell.add([cutOn(a, b), b, c, a]);
  });
  return { shell: shell.build(), door: door.build() };
}

/**
 * The closed outline of the body's cross-section at station z, as [x, y] points (for bulkheads).
 * @param {number} z
 * @param {number} [inset] shrink factor toward the section's middle, so a panel sits just inside the skin
 */
export function sectionOutline(z, inset = 1) {
  const right = sectionControlPoints(z);
  const left = right.slice(1, -1).reverse().map(([x, y]) => [-x, y]);
  const midY = (right[0][1] + right[right.length - 1][1]) / 2;
  return [...right, ...left].map(([x, y]) => [x * inset, midY + (y - midY) * inset]);
}
