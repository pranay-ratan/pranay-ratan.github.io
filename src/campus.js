// Simon Fraser University on Burnaby Mountain, at the same toy-town scale as the other landmarks:
// the Academic Quadrangle floating on its columns round a courtyard, the glass-roofed Convocation Mall
// (open at both ends, so you can drive through it), the library beyond it, and the Student Union Building.
// Local frame: x = east, y = up, z = south, front facing +z. `planMonument` turns and sites each piece.
import * as THREE from 'three';
import { PLANET_RADIUS } from './geo.js';
import { box, drum, strut, prism, assemble } from './solids.js';

// Academic Quadrangle: a square ring of two long upper floors held up on piers.
const QUAD = Object.freeze({ x: -11, half: 14, wing: 5.4, under: 4.6, floor: 3.5, floors: 2, finStep: 0.86 });
const QUAD_TOP = QUAD.under + QUAD.floors * QUAD.floor;
// Convocation Mall: a glazed space frame between the Quadrangle and the library.
const MALL = Object.freeze({ x0: 3.6, x1: 14.8, halfZ: 12.4, height: 9.6, depth: 1.5, module: 2.24 });
const FORECOURT = 15; // paved ground in front of the campus, where the drive begins
const UNIVERSITY_SCALE = 0.8; // so the whole campus fits the block beside its stop
const UNIVERSITY_GROUND = Object.freeze([-25.8, 25.4, -14.8, 14.8 + FORECOURT]);
const LIBRARY = Object.freeze({ x0: 15.4, x1: 25, halfZ: 11.5, floor: 2.7, floors: 5 });

const PAVING_HEIGHT = 0.03; // under the layer that carries the shadows (planet.js), like the roads
const PAVING_STEP = 1.6;

/** Ground-level paving over [x0, x1, z0, z1], finely divided so that it can follow the planet. */
function pave(material, [x0, x1, z0, z1]) {
  const geometry = new THREE.PlaneGeometry(x1 - x0, z1 - z0, Math.ceil((x1 - x0) / PAVING_STEP), Math.ceil((z1 - z0) / PAVING_STEP))
    .rotateX(-Math.PI / 2).translate((x0 + x1) / 2, PAVING_HEIGHT, (z0 + z1) / 2);
  Object.assign(material, { polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8 });
  return new THREE.Mesh(geometry, material);
}

/** Bend a flat model down onto the sphere it stands on, then scale it. */
function settle(group, scale = 1) {
  group.traverse(({ geometry }) => {
    if (!geometry) return;
    const { position } = geometry.attributes;
    for (let i = 0; i < position.count; i += 1) {
      const drop = (position.getX(i) ** 2 + position.getZ(i) ** 2) * scale / (2 * PLANET_RADIUS);
      position.setY(i, position.getY(i) - drop);
    }
    geometry.computeBoundingSphere();
  });
  group.scale.setScalar(scale);
  return group;
}

const range = (count) => Array.from({ length: count }, (_, i) => i);

/** The four wings of a square ring as [centre x, centre z, size x, size z]. */
function ringWings(half, depth) {
  const middle = half - depth / 2;
  const inner = 2 * (half - depth);
  return [[0, middle, 2 * half, depth], [0, -middle, 2 * half, depth], [middle, 0, depth, inner], [-middle, 0, depth, inner]];
}

/** Evenly spaced points round a square of half-size `half`: [x, z, along x?]. */
function squarePoints(half, step) {
  const count = Math.round((2 * half) / step);
  return range(count).flatMap((i) => {
    const t = -half + (i + 0.5) * ((2 * half) / count);
    return [[t, half, true], [t, -half, true], [half, t, false], [-half, t, false]];
  });
}

function quadrangle() {
  const { x, half, wing, under, floor, floors, finStep } = QUAD;
  const inner = half - wing;
  const ring = (grow, y, height) => ringWings(half + grow, wing + 2 * grow).map(([cx, cz, w, d]) => box(w, height, d, x + cx, y, cz));
  const fin = (face, out, y) => squarePoints(face, finStep)
    .map(([px, pz, alongX]) => box(alongX ? 0.16 : 0.6, floor - 0.75, alongX ? 0.6 : 0.16, x + px + (alongX ? 0 : Math.sign(px) * out), y + 0.55, pz + (alongX ? Math.sign(pz) * out : 0)));
  const piers = [half - 0.7, inner + 0.7].flatMap((face) => squarePoints(face, 4.4))
    .map(([px, pz, alongX]) => box(alongX ? 0.55 : 0.95, under, alongX ? 0.95 : 0.55, x + px, 0, pz));
  return {
    concrete: [
      ...range(floors + 1).flatMap((i) => ring(i === floors ? 0.42 : 0.3, under + i * floor - 0.05, i === floors ? 0.95 : 0.6)),
      ...range(floors).flatMap((i) => [...fin(half, 0.02, under + i * floor), ...fin(inner, -0.02, under + i * floor)]),
      ...piers,
    ],
    glass: ring(-0.35, under + 0.3, floors * floor - 0.3),
    soffitLights: [half - 2.7].flatMap((face) => squarePoints(face, 4.4)).map(([px, pz]) => box(0.9, 0.06, 0.9, x + px, under - 0.12, pz)),
    lawn: [
      box(2 * inner, 0.12, 2 * inner, x, 0, 0),
      new THREE.ConeGeometry(3.1, 1.9, 4).rotateY(Math.PI / 4).translate(x - 3.6, 1.05, -3.6), // the grass pyramid
    ],
    water: [box(7.6, 0.06, 5.2, x + 3.2, 0.13, 3.8)],
    stones: range(6).map((i) => box(0.8, 0.1, 0.8, x + 0.2 + i * 1.15, 0.17, 3.8 + (i % 2) * 0.7)),
  };
}

/** Where the Mall's piers stand, [x, z]. */
const MALL_PIERS = Object.freeze([MALL.x0 + 0.5, MALL.x1 - 0.5].flatMap((x) => range(5).map((k) => [x, -MALL.halfZ + 1.6 + k * ((2 * MALL.halfZ - 3.2) / 4)])));

/** The Mall's roof: a grid of steel pyramids under sloping glass, on tall concrete piers. */
function mall() {
  const { x0, x1, halfZ, height, depth, module } = MALL;
  const cols = Math.round((x1 - x0) / module);
  const rows = Math.round((2 * halfZ) / module);
  const dx = (x1 - x0) / cols;
  const dz = (2 * halfZ) / rows;
  const top = height + depth;
  const node = (i, j, y, shift = 0) => [x0 + (i + shift) * dx, y, -halfZ + (j + shift) * dz];
  const cells = range(cols).flatMap((i) => range(rows).map((j) => [i, j]));
  return {
    steel: [
      ...cells.flatMap(([i, j]) => [[0, 0], [1, 0], [0, 1], [1, 1]].map(([a, b]) => strut(node(i + a, j + b, top), node(i, j, height, 0.5), 0.045, 3))),
      ...range(cols + 1).map((i) => strut(node(i, 0, top), node(i, rows, top), 0.07, 4)),
      ...range(rows + 1).map((j) => strut(node(0, j, top), node(cols, j, top), 0.07, 4)),
      ...range(cols).map((i) => strut(node(i, 0, height, 0.5), node(i, rows - 1, height, 0.5), 0.06, 4)),
    ],
    glass: [box(x1 - x0, 0.07, 2 * halfZ, (x0 + x1) / 2, top + 0.06, 0)],
    concrete: [
      ...MALL_PIERS.map(([x, z]) => box(0.8, height + 0.2, 1.3, x, 0, z)),
      ...[x0 + 0.5, x1 - 0.5].map((x) => box(1, 0.9, 2 * halfZ, x, height - 0.2, 0)),
    ],
  };
}

/** The library: stacked concrete floors, each stepping out a little over the one below. */
function library() {
  const { x0, x1, halfZ, floor, floors } = LIBRARY;
  const x = (x0 + x1) / 2;
  const w = x1 - x0;
  const spread = (i) => Math.min(i, 3) * 0.45;
  return {
    concrete: [
      ...range(floors + 1).map((i) => box(w - 1.4 + spread(i), 0.95, 2 * halfZ - 1.4 + spread(i), x, i * floor, 0)),
      ...range(floors).flatMap((i) => range(9).flatMap((k) => {
        const z = -halfZ + 1.2 + k * ((2 * halfZ - 2.4) / 8);
        return [-1, 1].map((side) => box(0.35, floor, 0.4, x + side * ((w - 1.9 + spread(i)) / 2), i * floor, z));
      })),
      box(3.4, 2, 5, x - 1, floors * floor + 0.9, -3),
    ],
    glass: [box(w - 2.2, floors * floor, 2 * halfZ - 2.2, x, 0.4, 0)],
  };
}

/**
 * Weather on board-formed concrete: plank lines, blotches and rain streaks, and less daylight close to the
 * ground. `mat` materials are shared by whole merged meshes, so all of it comes from the position.
 */
function weathered(material) {
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWall;\nvarying vec3 vFace;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWall = position; vFace = abs(normal);');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vWall;
        varying vec3 vFace;
        float cpHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float cpNoise(vec2 p) {
          vec2 i = floor(p), f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(mix(cpHash(i), cpHash(i + vec2(1, 0)), f.x), mix(cpHash(i + vec2(0, 1)), cpHash(i + vec2(1, 1)), f.x), f.y);
        }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        vec2 face = vFace.y > 0.5 ? vWall.xz : vec2(vFace.x > 0.5 ? vWall.z : vWall.x, vWall.y);
        float near = 1.0 - smoothstep(0.08, 0.5, fwidth(face.x) + fwidth(face.y));
        float plank = cpHash(vec2(floor(face.x * 5.0), 3.0)) * 0.05 - 0.07 * smoothstep(0.44, 0.5, abs(fract(face.x * 5.0) - 0.5));
        float stain = vFace.y > 0.5 ? cpNoise(face * 0.7) * 0.5 + cpNoise(face * 3.1) * 0.5 : cpNoise(face * vec2(1.1, 0.5)) * 0.65 + cpNoise(face * vec2(4.0, 0.9)) * 0.35;
        diffuseColor.rgb *= 0.84 + 0.22 * stain + plank * near * (1.0 - vFace.y);
        diffuseColor.rgb *= mix(0.62, 1.0, smoothstep(0.0, 3.6, vWall.y));`);
  };
  material.customProgramCacheKey = () => 'weathered-concrete-v1';
  return material;
}

/** Square pavers, each a slightly different shade and gloss, with dark joints that fade out at a distance. */
function tiled(material) {
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vPave;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvPave = position.xz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec2 vPave;
        float pvHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        vec2 slab = vPave / vec2(1.5, 0.75);
        slab.x += 0.5 * mod(floor(slab.y), 2.0);
        vec2 edge = abs(fract(slab) - 0.5);
        vec2 soft = fwidth(vPave) / vec2(1.5, 0.75);
        float clarity = 1.0 - smoothstep(0.1, 0.6, max(soft.x, soft.y));
        float joint = max(smoothstep(0.49 - soft.x, 0.495, edge.x), smoothstep(0.48 - soft.y, 0.49, edge.y)) * clarity;
        float shade = pvHash(floor(slab));
        float speckle = pvHash(floor(vPave * 60.0)) * (1.0 - smoothstep(0.004, 0.02, fwidth(vPave.x)));
        diffuseColor.rgb *= (0.86 + 0.24 * shade * clarity + 0.1 * speckle) * (1.0 - 0.6 * joint);`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor *= 0.85 + 0.25 * shade;');
  };
  material.customProgramCacheKey = () => 'pavers-v1';
  return material;
}

function buildUniversity(mat) {
  const concrete = weathered(mat({ color: 0xaeb0b0, roughness: 0.88 }));
  const glass = mat({ color: 0x52677a, roughness: 0.08, metalness: 0.92, emissive: 0xffd6a0 }, 0.85);
  const roof = mat({ color: 0xbfd6e2, roughness: 0.06, metalness: 0.1, transparent: true, opacity: 0.26, depthWrite: false, emissive: 0xffe2b8 }, 0.3);
  const steel = mat({ color: 0xe4e7ea, roughness: 0.42, metalness: 0.35, emissive: 0xffe2b8 }, 0.2);
  const paving = tiled(mat({ color: 0x9d9489, roughness: 0.72 }));
  const lawn = mat({ color: 0x4a6b35, roughness: 1 });
  const water = mat({ color: 0x0d2a33, roughness: 0.04, metalness: 0.5, emissive: 0x2c7f94 }, 0.35);
  const lamp = mat({ color: 0xfff3df, roughness: 0.5, emissive: 0xffd9a3 }, 2.4);
  const quad = quadrangle();
  const hall = mall();
  const books = library();
  const campus = assemble([
    [concrete, [...quad.concrete, ...hall.concrete, ...books.concrete, ...quad.stones]],
    [glass, [...quad.glass, ...books.glass]],
    [roof, hall.glass],
    [steel, hall.steel],
    [lawn, quad.lawn],
    [water, quad.water],
    [lamp, quad.soffitLights],
  ]);
  campus.add(pave(paving, UNIVERSITY_GROUND));
  return settle(campus, UNIVERSITY_SCALE);
}

// Student Union Building: five floors of glass and steel round one continuous stair.
const UNION = Object.freeze({ halfX: 13, halfZ: 7.4, floor: 3.1, floors: 5, columnStep: 3.25 });

/** Plan outline of the building: its long front folds outward toward one corner. */
const unionOutline = (grow) => {
  const x = UNION.halfX - 0.6 + grow;
  const z = UNION.halfZ - 1.3 + grow;
  return [[-x, -z], [x, -z], [x, z - 0.9], [4, z + 0.9], [-x, z - 1.6]];
};

/** Where the front glass stands at `x`. */
function unionFrontZ(x) {
  const [, , right, fold, left] = unionOutline(0);
  const [a, b] = x < fold[0] ? [left, fold] : [fold, right];
  return a[1] + ((b[1] - a[1]) * (x - a[0])) / (b[0] - a[0]);
}

/** One flight of the feature stair, folding back on itself from floor to floor behind the front glass. */
function stairFlight(level) {
  const { floor } = UNION;
  const steps = 12;
  const rise = floor / steps;
  const direction = level % 2 ? -1 : 1;
  const from = 1 - direction * 4.2;
  return range(steps).map((i) => box(0.74, 0.2, 2, from + direction * i * 0.76, level * floor + (i + 1) * rise, 2.6));
}

function buildStudentUnion(mat) {
  const { halfX, floor, floors, columnStep } = UNION;
  const top = floors * floor;
  const slab = mat({ color: 0xe6e4df, roughness: 0.7, emissive: 0xffdcae }, 0.28);
  const steel = mat({ color: 0x2b2f35, roughness: 0.4, metalness: 0.7 });
  const pane = mat({ color: 0xa9c8d6, roughness: 0.05, metalness: 0.15, transparent: true, opacity: 0.3, depthWrite: false, emissive: 0xffd9a3 }, 0.1);
  const timber = mat({ color: 0xb98a55, roughness: 0.6, emissive: 0xff9d45 }, 0.5);
  const core = mat({ color: 0x565b62, roughness: 0.8, emissive: 0xffcf95 }, 0.35);
  const light = mat({ color: 0xfff6e6, roughness: 0.5, emissive: 0xffe0b0 }, 2.6);
  const paving = tiled(mat({ color: 0x9d9489, roughness: 0.75 }));
  const mullions = range(Math.round((2 * halfX - 1.2) / (columnStep / 2)) + 1).map((i) => -halfX + 0.6 + i * (columnStep / 2));
  const columns = mullions.filter((_, i) => i % 2 === 0);
  const back = -UNION.halfZ + 1.3;
  const building = assemble([
    [slab, [
      ...range(floors).map((i) => prism(unionOutline(0.15), i * floor, 0.32)),
      prism(unionOutline(1.15), top, 0.55), // the roof reaches out over the terrace
      box(6, 1.5, 3.4, -5, top + 0.55, -2),
    ]],
    [pane, [prism(unionOutline(0), 0.3, top - 0.3)]],
    [steel, [
      ...mullions.flatMap((x) => [box(0.09, top, 0.16, x, 0.1, unionFrontZ(x) + 0.06), box(0.09, top, 0.16, x, 0.1, back - 0.06)]),
      ...columns.map((x) => drum(0.17, 0.17, top, 0.1, 10, x, unionFrontZ(x) - 0.9)),
      ...[-1, 1].flatMap((side) => range(floors).map((i) => strut([side * (halfX - 0.55), i * floor + 0.3, i % 2 ? back : 4.2], [side * (halfX - 0.55), (i + 1) * floor, i % 2 ? 4.2 : back], 0.1, 6))),
      ...range(7).map((i) => box(1.5, 0.07, 2.3, -1 + i * 1.62, top + 0.62, 0.6)), // solar panels
    ]],
    [timber, range(floors - 1).flatMap(stairFlight)],
    [core, [box(5, top, 3.4, -7, 0.2, -3), box(4, top, 3.4, 8, 0.2, -3)]],
    [light, range(floors).flatMap((i) => [-9.5, -5, -0.5, 4, 8.5].map((x) => box(2.6, 0.05, 0.14, x, (i + 1) * floor - 0.12, 0.6)))],
  ]);
  building.add(pave(paving, [-halfX, halfX, -UNION.halfZ, UNION.halfZ]));
  return settle(building);
}

const quadBox = (x0, x1, z0, z1) => [QUAD.x + x0, QUAD.x + x1, z0, z1, QUAD_TOP + 1];
const QUAD_INNER = QUAD.half - QUAD.wing;
const scaled = (numbers) => numbers.map((v) => v * UNIVERSITY_SCALE);

/**
 * Buildings a hub has besides its monument, in the monuments' own terms (see `MONUMENTS`). `by` is the stop
 * each one belongs to. Only the Mall's piers are solid: it is a street with a roof.
 */
export const CAMPUS = Object.freeze({
  vancouver: [
    {
      name: 'Simon Fraser University', by: 'sfu', bounds: scaled([-25.8, 25.4, -14.8, 14.8]), paved: scaled(UNIVERSITY_GROUND), plaza: 3,
      solids: [
        quadBox(-QUAD.half, QUAD.half, QUAD_INNER, QUAD.half), quadBox(-QUAD.half, QUAD.half, -QUAD.half, -QUAD_INNER),
        quadBox(QUAD_INNER, QUAD.half, -QUAD.half, QUAD.half), quadBox(-QUAD.half, -QUAD_INNER, -QUAD.half, QUAD.half),
        ...MALL_PIERS.map(([x, z]) => [x - 0.4, x + 0.4, z - 0.65, z + 0.65, MALL.height]),
        [LIBRARY.x0, LIBRARY.x1, -LIBRARY.halfZ, LIBRARY.halfZ, LIBRARY.floors * LIBRARY.floor + 1],
      ].map(scaled),
      anchor: ({ first }) => [first[0] + 34, first[1] + 18], build: buildUniversity,
    },
    {
      name: 'Student Union Building', by: 'sfss-vp', bounds: [-13, 13, -7.4, 7.4], plaza: 3,
      solids: [[-12.6, 12.6, -6.3, 7, UNION.floors * UNION.floor + 0.6]],
      anchor: ({ first }) => [first[0], first[1] - 28], build: buildStudentUnion,
    },
  ],
});
