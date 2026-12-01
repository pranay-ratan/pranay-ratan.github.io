// One recognisable landmark per hub, modelled from three.js primitives and merged to one mesh per material.
// Each monument is built in a local frame (x = east, y = up, z = south, front facing +z) around its own
// origin; `planMonument` picks where it stands in the hub's chart so it never lands on a stop, a road or
// water, and keeps out of the autopilot's way where it can.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/** Clear distance every monument tries to keep from each stop (beacon). */
const STOP_GAP = 30;
const MIN_STOP_GAP = 20; // hard floor for the footprint edge when a full STOP_GAP cannot be found nearby
const GAP_WEIGHT = 2; // how many units of extra travel one unit of missing stop clearance is worth
const TURN_WEIGHT = 10; // cost of turning the front fully away from the hub's first stop, in units of travel
const TRIP_WEIGHT = 60; // one blocked autopilot trip outweighs any move inside the search radius
const TRIP_CLEARANCE = 6; // car radius plus room for a trip that is not dead on its line
// The autopilot (physics.js) steers straight at its target and comes in to land down a shallow glide path.
// These describe that path, slightly on the cautious side, so monuments can stand out of its way.
const GLIDE_SLOPE = 0.3; // altitude per unit of distance still to fly
const GLIDE_FLARE = 3; // the glide path meets the ground this far short of the stop
const ROAD_GAP = 9.5; // footprint edge to road or rail centre line
const ZONE_GAP = 3;
const LAND_MARGIN = 3;
const LAND_SAMPLE = 5;
const SEARCH_RADIUS = 60;
const SEARCH_STEP = 2;
const QUARTER_COS = Object.freeze([1, 0, -1, 0]);
const QUARTER_SIN = Object.freeze([0, 1, 0, -1]);
const Y_AXIS = new THREE.Vector3(0, 1, 0);
const TAU = Math.PI * 2;
const SIGN_TEXT = 'GATEWAY OF THE NORTH';

// ───────────────────────────── geometry helpers ─────────────────────────────

/** Reduce any primitive to un-indexed position + normal so different primitives merge cleanly. */
function plain(geometry) {
  const flat = geometry.index ? geometry.toNonIndexed() : geometry;
  Object.keys(flat.attributes).filter((name) => name !== 'position' && name !== 'normal').forEach((name) => flat.deleteAttribute(name));
  if (!flat.attributes.normal) flat.computeVertexNormals();
  return flat;
}

/** Box standing on y0. */
const box = (w, h, d, x = 0, y0 = 0, z = 0) => new THREE.BoxGeometry(w, h, d).translate(x, y0 + h / 2, z);

/** Upright cylinder or frustum standing on y0. */
const drum = (rTop, rBottom, h, y0 = 0, sides = 16, x = 0, z = 0) => new THREE.CylinderGeometry(rTop, rBottom, h, sides).translate(x, y0 + h / 2, z);

/** Thin round member between two points. */
function strut(a, b, radius, sides = 5) {
  const from = new THREE.Vector3(...a);
  const span = new THREE.Vector3(...b).sub(from);
  const length = span.length();
  const geometry = new THREE.CylinderGeometry(radius, radius, length, sides, 1, true);
  geometry.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(Y_AXIS, span.divideScalar(length)));
  return geometry.translate((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2);
}

/** Vertical prism: a plan outline of [x, z] points extruded upward from y0. */
function prism(outline, y0, height) {
  const shape = new THREE.Shape(outline.map(([x, z]) => new THREE.Vector2(x, -z)));
  return new THREE.ExtrudeGeometry(shape, { depth: height, bevelEnabled: false }).rotateX(-Math.PI / 2).translate(0, y0, 0);
}

/** Wall: an elevation drawn in x/y, extruded to `depth` and centred on z = 0. */
function wall(shape, depth, curveSegments = 8) {
  return new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false, curveSegments }).translate(0, 0, -depth / 2);
}

/** One mesh per material. `layers` is a list of [material, geometries]. */
function assemble(layers) {
  const group = new THREE.Group();
  layers.forEach(([material, geometries]) => {
    const mesh = new THREE.Mesh(mergeGeometries(geometries.map(plain)), material);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  });
  return group;
}

// ───────────────────────────── Vancouver: the five sails ─────────────────────────────

/** A tensile fabric peak: square hem with lifted mid-edges, sweeping up concavely to a point. */
function sailGeometry(width, depth, height, lean) {
  const ring = 16;
  const rows = 7;
  const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
  const positions = [];
  const indices = [];
  for (let r = 0; r <= rows; r += 1) {
    const t = r / rows;
    const spread = (1 - t) ** 1.8;
    for (let k = 0; k < ring; k += 1) {
      const a = corners[Math.floor(k / 4)];
      const b = corners[(Math.floor(k / 4) + 1) % 4];
      const f = (k % 4) / 4;
      const hem = Math.sin(Math.PI * f) * 2.1 * (1 - t) ** 2;
      positions.push((a[0] + (b[0] - a[0]) * f) * spread * width / 2 + lean * t, t * height + hem, (a[1] + (b[1] - a[1]) * f) * spread * depth / 2);
    }
  }
  for (let r = 0; r < rows; r += 1) {
    for (let k = 0; k < ring; k += 1) {
      const a = r * ring + k;
      const b = r * ring + ((k + 1) % ring);
      indices.push(a, b + ring, b, a, a + ring, b + ring);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

function buildSails(mat) {
  const deck = mat({ color: 0x8b9199, roughness: 0.9 });
  const hull = mat({ color: 0xf1f3f6, roughness: 0.5, emissive: 0x9db7d8 }, 0.12);
  const fabric = mat({ color: 0xffffff, roughness: 0.75, side: THREE.DoubleSide, emissive: 0xcfe2ff }, 0.6);
  const glass = mat({ color: 0x24364a, roughness: 0.2, metalness: 0.5, emissive: 0xffd9a3 }, 2);
  const steel = mat({ color: 0xc9ced6, roughness: 0.4, metalness: 0.6 });
  const red = mat({ color: 0xd52b1e, roughness: 0.6, emissive: 0xd52b1e }, 0.25);
  const sailX = [0, 1, 2, 3, 4].map((i) => -13.6 + i * 8.7);
  const lampX = [-18, -11, -4, 3, 10, 17, 24];
  return assemble([
    [deck, [
      prism([[-27, 0], [-21, -6], [27, -6], [27, 6], [-21, 6]], -0.6, 1.5),
      ...lampX.flatMap((x) => [-5.5, 5.5].map((z) => drum(0.07, 0.07, 2.2, 0.9, 5, x, z))),
    ]],
    [hull, [
      prism([[-23.5, 0], [-19, -4.6], [25.5, -4.6], [25.5, 4.6], [-19, 4.6]], 0.9, 3.5),
      prism([[-22, 0], [-18, -5], [26, -5], [26, 5], [-18, 5]], 4.4, 0.5),
      box(1.4, 1.5, 0.06, -23.3, 7.3, 0),
    ]],
    [glass, [
      box(44, 1, 9.3, 3.25, 2.2, 0),
      ...lampX.flatMap((x) => [-5.5, 5.5].map((z) => box(0.32, 0.32, 0.32, x, 3.1, z))),
    ]],
    [fabric, sailX.map((x) => sailGeometry(8.7, 9.8, 11.5, -0.8).translate(x, 4.9, 0))],
    [steel, [
      ...sailX.map((x) => drum(0.09, 0.09, 13.3, 4.9, 5, x - 0.8, 0)),
      drum(0.08, 0.08, 8, 0.9, 5, -24.8, 0),
    ]],
    [red, [
      box(0.7, 1.5, 0.06, -24.35, 7.3, 0),
      box(0.7, 1.5, 0.06, -22.25, 7.3, 0),
      new THREE.BoxGeometry(0.5, 0.5, 0.1).rotateZ(Math.PI / 4).translate(-23.3, 8.05, 0),
    ]],
  ]);
}

// ───────────────────────────── Seattle: the Needle ─────────────────────────────

/** One slender leg in the radial plane: wide at the ground, pinched at the waist, flaring under the saucer. */
function needleLeg() {
  const through = (points) => points.map(([r, y]) => new THREE.Vector2(r, y));
  const shape = new THREE.Shape();
  shape.moveTo(4, 0);
  shape.lineTo(5.2, 0);
  shape.splineThru(through([[3.7, 9], [2.5, 20], [1.75, 31], [1.6, 38], [2.3, 44.5], [4.2, 49], [6.2, 51.4]]));
  shape.lineTo(5, 50.5);
  shape.splineThru(through([[3, 48.1], [1.5, 44], [1, 38], [1.15, 31], [1.8, 20], [2.8, 9], [4, 0]]));
  return new THREE.ExtrudeGeometry(shape, { depth: 0.5, bevelEnabled: false, curveSegments: 3 });
}

function buildNeedle(mat) {
  const white = mat({ color: 0xeef1f4, roughness: 0.45, metalness: 0.25, emissive: 0x8fa8c8 }, 0.22);
  const windows = mat({ color: 0x39424e, roughness: 0.25, metalness: 0.5, emissive: 0xffd9a0 }, 2.4);
  const beacon = mat({ color: 0xd8dde3, emissive: 0xff5540 }, 3);
  const concrete = mat({ color: 0x8d9299, roughness: 0.9 });
  const legs = [0, 1, 2].flatMap((i) => [-0.8, 0.3].map((z) => needleLeg().translate(0, 0, z).rotateY(Math.PI / 2 + (i * TAU) / 3)));
  const spokes = Array.from({ length: 24 }, (_, i) => box(0.9, 0.12, 0.22, 7.3, 52.42, 0).rotateY((i * TAU) / 24));
  return assemble([
    [concrete, [drum(6.2, 6.6, 0.9, -0.6, 24)]],
    [white, [
      ...legs,
      ...spokes,
      drum(0.95, 0.95, 51, 0, 6),
      drum(4.3, 4, 0.7, 10.2, 16),
      drum(2.35, 2.35, 0.35, 20.5, 12),
      drum(1.65, 1.65, 0.35, 31, 12),
      drum(7, 4.6, 2, 50.4, 32),
      new THREE.TorusGeometry(7.75, 0.2, 6, 40).rotateX(Math.PI / 2).translate(0, 52.5, 0),
      drum(7.45, 7.2, 0.4, 53.6, 32),
      drum(1.7, 6.9, 1.6, 55.3, 32),
      drum(1.3, 1.6, 1.5, 56.9, 16),
      drum(0.07, 0.4, 7.2, 58.4, 6),
    ]],
    [windows, [drum(7, 7, 1.2, 52.4, 32), drum(6, 6.5, 1.3, 54, 32)]],
    [beacon, [new THREE.SphereGeometry(0.36, 8, 6).translate(0, 65.7, 0)]],
  ]);
}

// ───────────────────────────── North Bay: the Gateway arch ─────────────────────────────

const ARCH = Object.freeze({ pierX: 11, centreY: -4.62, inner: 17.82, outer: 20.12, half: (34 * Math.PI) / 180 });

function signTextures() {
  const make = (background, ink) => {
    const canvas = document.createElement('canvas');
    canvas.width = 1024;
    canvas.height = 96;
    const g = canvas.getContext('2d');
    g.fillStyle = background;
    g.fillRect(0, 0, canvas.width, canvas.height);
    g.strokeStyle = ink;
    g.lineWidth = 4;
    g.strokeRect(8, 8, canvas.width - 16, canvas.height - 16);
    g.fillStyle = ink;
    g.font = '700 54px Georgia, "Times New Roman", serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(SIGN_TEXT, canvas.width / 2, canvas.height / 2 + 3, canvas.width - 80);
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = 8;
    return texture;
  };
  return { map: make('#173a2b', '#f1e3bd'), glow: make('#000000', '#ffd591') };
}

/** Curved sign board between the two chords of the arch, lettered on both faces. */
function signGeometry() {
  const segments = 28;
  const positions = [];
  const uvs = [];
  const indices = [];
  [0.12, -0.12].forEach((z, face) => {
    const base = positions.length / 3;
    for (let i = 0; i <= segments; i += 1) {
      const angle = -ARCH.half + (2 * ARCH.half * i) / segments;
      [ARCH.inner + 0.1, ARCH.outer - 0.1].forEach((radius, v) => {
        positions.push(radius * Math.sin(angle), ARCH.centreY + radius * Math.cos(angle), z);
        uvs.push(face === 0 ? i / segments : 1 - i / segments, v);
      });
      if (i === segments) continue;
      const a = base + i * 2;
      if (face === 0) indices.push(a, a + 2, a + 3, a, a + 3, a + 1); else indices.push(a, a + 3, a + 2, a, a + 1, a + 3);
    }
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

function buildGatewayArch(mat) {
  const stone = mat({ color: 0x857a6c, roughness: 0.95, flatShading: true, emissive: 0xffc98a }, 0.12);
  const paleStone = mat({ color: 0xa39a8b, roughness: 0.95, flatShading: true, emissive: 0xffc98a }, 0.12);
  const iron = mat({ color: 0x1b2420, roughness: 0.5, metalness: 0.6 });
  const lamp = mat({ color: 0xf2e6c8, roughness: 0.4, emissive: 0xffc070 }, 3);
  const textures = signTextures();
  const board = mat({ map: textures.map, emissiveMap: textures.glow, emissive: 0xffffff, roughness: 0.7 }, 1.6);
  const sides = [-1, 1];
  const end = (radius, side) => [side * radius * Math.sin(ARCH.half), ARCH.centreY + radius * Math.cos(ARCH.half), 0];
  const chord = (radius) => new THREE.TorusGeometry(radius, 0.17, 5, 28, 2 * ARCH.half).rotateZ(Math.PI / 2 - ARCH.half).translate(0, ARCH.centreY, 0);
  const group = assemble([
    [stone, sides.flatMap((side) => [
      box(5.2, 1.4, 5, side * ARCH.pierX, -0.6, 0),
      box(4.6, 1.95, 4.4, side * ARCH.pierX, 0.8, 0),
      box(4.6, 1.95, 4.4, side * ARCH.pierX, 4.7, 0),
    ])],
    [paleStone, sides.flatMap((side) => [
      box(4.3, 1.95, 4.1, side * ARCH.pierX, 2.75, 0),
      box(4.3, 1.95, 4.1, side * ARCH.pierX, 6.65, 0),
      box(5, 0.5, 4.8, side * ARCH.pierX, 8.6, 0),
      box(4.2, 0.35, 4, side * ARCH.pierX, 9.1, 0),
    ])],
    [iron, [
      chord(ARCH.inner),
      chord(ARCH.outer),
      box(1.6, 0.5, 0.7, 0, ARCH.centreY + ARCH.outer, 0),
      ...sides.flatMap((side) => [
        strut(end(ARCH.inner, side), end(ARCH.outer, side), 0.17),
        box(1.4, 1.3, 1, side * 10.4, 9.45, 0),
        drum(0.1, 0.1, 0.9, 9.45, 5, side * 12.3, 0),
        new THREE.ConeGeometry(0.75, 0.5, 4).rotateY(Math.PI / 4).translate(side * 12.3, 11.6, 0),
      ]),
    ]],
    [lamp, [
      ...sides.map((side) => box(0.8, 1, 0.8, side * 12.3, 10.35, 0)),
      new THREE.OctahedronGeometry(0.75).scale(1, 1.5, 0.45).translate(0, ARCH.centreY + ARCH.outer + 1.65, 0),
    ]],
  ]);
  const sign = new THREE.Mesh(signGeometry(), board);
  sign.castShadow = true;
  group.add(sign);
  return group;
}

// ───────────────────────────── Montréal: the Olympic stadium ─────────────────────────────

const STADIUM_STRETCH = 1.1; // the bowl is an ellipse, long axis toward the tower
const TOWER_HEIGHT = 31.5;

/** The inclined mast: a curved fin in side elevation, tapering in width as it climbs. */
function stadiumTower() {
  const shape = new THREE.Shape();
  shape.moveTo(-25, 0);
  shape.quadraticCurveTo(-22.5, 19, -6.6, TOWER_HEIGHT);
  shape.lineTo(-3.2, 29.4);
  shape.quadraticCurveTo(-14.5, 14.5, -16.2, 0);
  const opening = new THREE.Path();
  opening.moveTo(-22.3, 0.05);
  opening.lineTo(-18.3, 0.05);
  opening.lineTo(-18.9, 8.2);
  shape.holes.push(opening);
  const tower = wall(shape, 7, 12);
  const position = tower.attributes.position;
  for (let i = 0; i < position.count; i += 1) {
    position.setZ(i, position.getZ(i) * (1 - (0.62 * Math.max(0, position.getY(i))) / TOWER_HEIGHT));
  }
  tower.computeVertexNormals();
  return tower;
}

function buildStadium(mat) {
  const concrete = mat({ color: 0xd9d6cf, roughness: 0.85, flatShading: true, emissive: 0xbfd0ea }, 0.2);
  const shell = mat({ color: 0xc9c5bc, roughness: 0.85, emissive: 0xbfd0ea }, 0.14);
  const membrane = mat({ color: 0xf4f6f8, roughness: 0.6, emissive: 0xd6e6ff }, 0.5);
  const windows = mat({ color: 0x2c3a48, roughness: 0.25, metalness: 0.5, emissive: 0xffd9a0 }, 2.2);
  const spine = mat({ color: 0xe8edf2, emissive: 0xcfe2ff }, 1.8);
  const cable = mat({ color: 0x4a5058, roughness: 0.5, metalness: 0.6 });
  const stretch = (geometry) => geometry.scale(STADIUM_STRETCH, 1, 1);
  const profile = (points) => points.map(([r, y]) => new THREE.Vector2(r, y));
  const rib = new THREE.Shape(profile([
    [10.4, 0], [12.45, 2.9], [12.9, 4.55], [12.15, 6.15], [10.1, 7.15], [8, 7.6],
    [8, 7.2], [9.9, 6.7], [11.6, 5.8], [12.2, 4.5], [11.8, 2.9], [10, 0],
  ]));
  const ribs = Array.from({ length: 28 }, (_, i) => stretch(new THREE.ExtrudeGeometry(rib, { depth: 0.36, bevelEnabled: false }).translate(0, 0, -0.18).rotateY((i * TAU) / 28)));
  const mastTop = [-3.6, 29.5, 0];
  const cables = Array.from({ length: 9 }, (_, i) => strut(mastTop, [Math.cos((i * TAU) / 9) * 5.2 * STADIUM_STRETCH, 7.8, Math.sin((i * TAU) / 9) * 5.2], 0.06, 4));
  return assemble([
    [shell, [
      stretch(new THREE.LatheGeometry(profile([[10.2, 0], [12.1, 2.9], [12.5, 4.5], [11.8, 5.9], [10, 6.8], [8.2, 7.2]]), 48)),
      stretch(drum(13.2, 13.4, 0.7, -0.6, 48)),
      box(12, 3, 11, -20.5, -0.6, 0),
    ]],
    [concrete, [...ribs, stadiumTower()]],
    [membrane, [stretch(new THREE.LatheGeometry(profile([[8.3, 7.1], [5, 7.8], [1.4, 8.5], [0.01, 8.6]]), 48))]],
    [windows, [
      stretch(new THREE.CylinderGeometry(12.56, 12.42, 0.5, 48, 1, true).translate(0, 4.25, 0)),
      box(10, 0.55, 11.1, -20.5, 1.2, 0),
      new THREE.BoxGeometry(3.2, 0.9, 3.1).rotateZ(-0.55).translate(-5.6, 30, 0),
    ]],
    [spine, [new THREE.TubeGeometry(new THREE.QuadraticBezierCurve3(new THREE.Vector3(-25, 0, 0), new THREE.Vector3(-22.5, 19, 0), new THREE.Vector3(-6.6, TOWER_HEIGHT, 0)), 20, 0.22, 5)]],
    [cable, cables],
  ]);
}

// ───────────────────────────── Navi Mumbai: the Gateway of India ─────────────────────────────

/** Pointed Indo-Saracenic arch opening, drawn in elevation. */
function pointedArch(cx, halfWidth, spring, apex) {
  const shoulder = apex - (apex - spring) * 0.3;
  const path = new THREE.Path();
  path.moveTo(cx - halfWidth, 0.05);
  path.lineTo(cx - halfWidth, spring);
  path.quadraticCurveTo(cx - halfWidth, shoulder, cx, apex);
  path.quadraticCurveTo(cx + halfWidth, shoulder, cx + halfWidth, spring);
  path.lineTo(cx + halfWidth, 0.05);
  return path;
}

/** Octagonal turret with a collar, a small dome and a finial. */
function turret(x, z, radius, top) {
  return [
    drum(radius * 0.93, radius, top + 0.6, -0.6, 8, x, z),
    drum(radius * 1.2, radius * 1.2, 0.4, top - 1.9, 8, x, z),
    drum(radius * 1.15, radius * 1.1, 0.5, top, 8, x, z),
    new THREE.SphereGeometry(radius, 10, 6, 0, TAU, 0, Math.PI / 2).scale(1, 1.15, 1).translate(x, top + 0.5, z),
    drum(0.05, 0.14, 1.1, top + 0.4 + radius * 1.15, 5, x, z),
  ];
}

function buildGatewayOfIndia(mat) {
  const basalt = mat({ color: 0xc8a45c, roughness: 0.85, emissive: 0xffb45e }, 0.3);
  const trim = mat({ color: 0xdcbd78, roughness: 0.8, emissive: 0xffb45e }, 0.34);
  const paving = mat({ color: 0x9c8f7a, roughness: 0.95 });
  const lantern = mat({ color: 0xf4e2b8, roughness: 0.4, emissive: 0xffb24a }, 3);
  const arches = () => [pointedArch(0, 3.7, 8.6, 14.2), pointedArch(-10.5, 2.1, 5.6, 9), pointedArch(10.5, 2.1, 5.6, 9)];
  const mass = new THREE.Shape([[-14, -0.6], [14, -0.6], [14, 12.5], [7, 12.5], [7, 19], [-7, 19], [-7, 12.5], [-14, 12.5]].map(([x, y]) => new THREE.Vector2(x, y)));
  mass.holes.push(...arches());
  const portal = new THREE.Shape([[-5.6, -0.6], [5.6, -0.6], [5.6, 16.6], [-5.6, 16.6]].map(([x, y]) => new THREE.Vector2(x, y)));
  portal.holes.push(pointedArch(0, 3.5, 8.5, 13.9)); // a little tighter than the wall's arch, so the two never share a surface
  const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
  return assemble([
    [paving, [box(30.4, 0.9, 12.8, 0, -0.6, 0)]],
    [basalt, [
      wall(mass, 10),
      box(14.2, 0.9, 10.2, 0, 19.7, 0),
      drum(4.6, 4.8, 1.5, 20.6, 20),
      ...corners.flatMap(([sx, sz]) => [...turret(sx * 7, sz * 5, 1.35, 20.9), ...turret(sx * 14, sz * 5, 0.92, 14)]),
    ]],
    [trim, [
      wall(portal, 10.9),
      box(14.9, 0.7, 10.9, 0, 19, 0),
      box(14.4, 0.4, 10.4, 0, 12.5, 0),
      box(7.5, 0.6, 10.7, -10.6, 12.5, 0),
      box(7.5, 0.6, 10.7, 10.6, 12.5, 0),
      new THREE.SphereGeometry(4.6, 20, 8, 0, TAU, 0, Math.PI / 2).scale(1, 0.78, 1).translate(0, 22.1, 0),
      drum(0.1, 0.28, 1.6, 25.6, 6),
    ]],
    [lantern, [
      box(0.9, 1.2, 0.9, 0, 10.2, 0),
      box(0.55, 0.75, 0.55, -10.5, 6.6, 0),
      box(0.55, 0.75, 0.55, 10.5, 6.6, 0),
      ...corners.map(([sx, sz]) => box(6, 0.2, 0.3, sx * 10.5, 0.3, sz * 5.7)),
    ]],
  ]);
}

// ───────────────────────────── catalogue and siting ─────────────────────────────

const offsetFrom = (point, de, dn) => [point[0] + de, point[1] + dn];

const centroid = (points) => points.reduce((sum, p) => [sum[0] + p[0] / points.length, sum[1] + p[1] / points.length], [0, 0]);

/**
 * Per hub: `bounds` [x0, x1, z0, z1] is the whole footprint, `solids` [x0, x1, z0, z1, height] are what the car
 * collides with, `plaza` is the building-free margin kept around it and `anchor` is where it would ideally stand.
 */
const MONUMENTS = Object.freeze({
  vancouver: {
    bounds: [-27, 27, -6, 6], solids: [[-27, 27, -6, 6, 5]], plaza: 6, // the hall is solid, the fabric peaks are not
    anchor: ({ first }) => offsetFrom(first, 36, -32), build: buildSails,
  },
  seattle: {
    bounds: [-6.6, 6.6, -6.6, 6.6], solids: [[-5.2, 5.2, -5.2, 5.2, 66]], plaza: 4,
    anchor: ({ first }) => offsetFrom(first, 0, -37), build: buildNeedle,
  },
  northbay: {
    bounds: [-13.8, 13.8, -2.8, 2.8], solids: [[-13.7, -8.4, -2.6, 2.6, 12], [8.4, 13.7, -2.6, 2.6, 12]], plaza: 5,
    anchor: ({ first }) => offsetFrom(first, 12, -33), build: buildGatewayArch, // beside the south end of the platform
  },
  montreal: {
    bounds: [-27, 14.6, -13.2, 13.2], solids: [[-14.3, 14.3, -12, 12, 9], [-26.5, -14.3, -5.5, 5.5, 14]], plaza: 4,
    anchor: ({ first }) => offsetFrom(first, 0, 44), build: buildStadium,
  },
  mumbai: {
    bounds: [-15.2, 15.2, -6.4, 6.4], solids: [[-15, -3.5, -6, 6, 27], [3.5, 15, -6, 6, 27]], plaza: 9,
    anchor: ({ stops }) => centroid(stops), build: buildGatewayOfIndia,
  },
});

/** Distance from chart point (e, n) to an axis-aligned rectangle; 0 inside it. */
export function rectGap(rect, e, n) {
  return Math.hypot(Math.max(rect.minE - e, 0, e - rect.maxE), Math.max(rect.minN - n, 0, n - rect.maxN));
}

/** A spec standing at chart (e, n) after `quarter` quarter turns: its yaw, bounds and collision boxes. */
function orient(spec, e, n, quarter) {
  const c = QUARTER_COS[quarter];
  const s = QUARTER_SIN[quarter];
  const toChart = ([x0, x1, z0, z1, height]) => {
    const es = [e + x0 * c + z0 * s, e + x1 * c + z1 * s];
    const ns = [n + x0 * s - z0 * c, n + x1 * s - z1 * c];
    return { minE: Math.min(...es), maxE: Math.max(...es), minN: Math.min(...ns), maxN: Math.max(...ns), height };
  };
  return { e, n, yaw: (quarter * Math.PI) / 2, bounds: toChart(spec.bounds), boxes: spec.solids.map(toChart), plaza: spec.plaza };
}

const overlaps = (a, b, margin) => a.minE - margin < b.maxE && a.maxE + margin > b.minE && a.minN - margin < b.maxN && a.maxN + margin > b.minN;

function standsOnLand(rect, onLand) {
  const cols = Math.ceil((rect.maxE - rect.minE + 2 * LAND_MARGIN) / LAND_SAMPLE);
  const rows = Math.ceil((rect.maxN - rect.minN + 2 * LAND_MARGIN) / LAND_SAMPLE);
  for (let i = 0; i <= cols; i += 1) {
    for (let j = 0; j <= rows; j += 1) {
      const e = rect.minE - LAND_MARGIN + ((rect.maxE - rect.minE + 2 * LAND_MARGIN) * i) / cols;
      const n = rect.minN - LAND_MARGIN + ((rect.maxN - rect.minN + 2 * LAND_MARGIN) * j) / rows;
      if (!onLand(e, n)) return false;
    }
  }
  return true;
}

/**
 * Does a solid box stand in the way of an autopilot trip? A drive meets it anywhere along the line; a flight
 * only where its glide path down to the stop is lower than the box's roof.
 */
function blocksTrip(box, trip) {
  const low = trip.flight ? Math.min(trip.length, box.height / GLIDE_SLOPE + GLIDE_FLARE) : trip.length;
  const spans = [
    [trip.to[0], trip.from[0] - trip.to[0], box.minE - TRIP_CLEARANCE, box.maxE + TRIP_CLEARANCE],
    [trip.to[1], trip.from[1] - trip.to[1], box.minN - TRIP_CLEARANCE, box.maxN + TRIP_CLEARANCE],
  ];
  let enter = 0;
  let leave = low / trip.length;
  for (const [start, delta, min, max] of spans) {
    if (Math.abs(delta) < 1e-9) {
      if (start < min || start > max) return false;
      continue;
    }
    enter = Math.max(enter, Math.min((min - start) / delta, (max - start) / delta));
    leave = Math.min(leave, Math.max((min - start) / delta, (max - start) / delta));
    if (enter > leave) return false;
  }
  return true;
}

/**
 * What it costs to stand at `site` (lower is better), or Infinity when it may not stand there or cannot beat
 * `limit`. `base` is the cost already run up by the distance from the ideal anchor and the turn away from it.
 */
function siteCost(site, base, world, limit) {
  const beacons = [...world.stops, ...world.otherStops];
  const edgeGap = beacons.reduce((least, s) => Math.min(least, rectGap(site.bounds, s[0], s[1])), Infinity);
  const centreGap = beacons.reduce((least, s) => Math.min(least, Math.hypot(s[0] - site.e, s[1] - site.n)), Infinity);
  if (edgeGap < MIN_STOP_GAP || centreGap < STOP_GAP) return Infinity;
  const clear = base + GAP_WEIGHT * Math.max(0, STOP_GAP - edgeGap);
  if (clear >= limit) return Infinity;
  if (world.samples.some((p) => rectGap(site.bounds, p[0], p[1]) < ROAD_GAP)) return Infinity;
  if (world.zones.some((zone) => overlaps(site.bounds, zone, ZONE_GAP))) return Infinity;
  const blocked = world.trips.filter((trip) => site.boxes.some((box) => blocksTrip(box, trip))).length;
  const cost = clear + TRIP_WEIGHT * blocked;
  return cost < limit && standsOnLand(site.bounds, world.onLand) ? cost : Infinity;
}

/**
 * Choose where a hub's monument stands: near its ideal anchor, turned toward the hub's first stop, with its
 * centre at least STOP_GAP from every stop, its footprint clear of roads, set pieces and water, and out of
 * the way of autopilot trips between stops wherever such a place exists. Everything is in the hub's chart
 * coordinates ([east, north]).
 * @param {string} hubId
 * @param {{ stops: number[][], otherStops: number[][], samples: number[][],
 *   zones: Array<{minE:number, maxE:number, minN:number, maxN:number}>,
 *   trips: Array<{to:number[], from:number[], length:number, flight:boolean}>,
 *   onLand: (e:number, n:number) => boolean }} world
 *   `stops` are this hub's own (first one first) and `otherStops` its neighbours'; `samples` are road and rail
 *   centre-line points to stay off; `zones` are rectangles already taken; each trip is a straight run of
 *   `length` units that ends at the stop `to`, having come from the direction of `from`.
 * @returns {{ e:number, n:number, yaw:number, plaza:number, bounds:object, boxes:object[] } | null}
 */
export function planMonument(hubId, world) {
  const spec = MONUMENTS[hubId];
  if (!spec || !world.stops.length) return null;
  const first = world.stops[0];
  const anchor = spec.anchor({ first, stops: world.stops });
  let best = null;
  for (let de = -SEARCH_RADIUS; de <= SEARCH_RADIUS; de += SEARCH_STEP) {
    for (let dn = -SEARCH_RADIUS; dn <= SEARCH_RADIUS; dn += SEARCH_STEP) {
      const shift = Math.hypot(de, dn);
      if (shift > SEARCH_RADIUS || (best && shift >= best.cost)) continue;
      const e = anchor[0] + de;
      const n = anchor[1] + dn;
      const away = Math.hypot(first[0] - e, first[1] - n) || 1;
      for (let quarter = 0; quarter < 4; quarter += 1) {
        // The front (+z) points along (sin, -cos) of the yaw; 1 - cos of its angle to the first stop is the turn.
        const facing = (QUARTER_SIN[quarter] * (first[0] - e) - QUARTER_COS[quarter] * (first[1] - n)) / away;
        const site = orient(spec, e, n, quarter);
        const cost = siteCost(site, shift + TURN_WEIGHT * (1 - facing), world, best ? best.cost : Infinity);
        if (cost < Infinity) best = { ...site, cost };
      }
    }
  }
  return best;
}

/**
 * Monument factory. `build` returns the hub's monument in its local frame (or null if the hub has none);
 * `setNight` drives every window, lantern and floodlit surface (0 = day, 1 = night).
 */
export function createMonuments() {
  const lit = [];
  const mat = (parameters, nightGlow = 0) => {
    const material = new THREE.MeshStandardMaterial({ emissiveIntensity: 0, ...parameters });
    if (nightGlow) lit.push({ material, nightGlow });
    return material;
  };
  return {
    /** @param {string} hubId @returns {THREE.Group|null} */
    build: (hubId) => (MONUMENTS[hubId] ? MONUMENTS[hubId].build(mat) : null),
    /** @param {number} n 0 = day, 1 = night */
    setNight(n) {
      lit.forEach(({ material, nightGlow }) => { material.emissiveIntensity = nightGlow * n; });
    },
  };
}
