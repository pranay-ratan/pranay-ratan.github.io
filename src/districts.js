// City districts on the sphere: roads linking each hub's stops, skylines, trees, street lamps, a few
// set pieces and one landmark monument per hub, plus the university campus. Everything is laid out in the hub's flat "chart"
// coordinates (east, north) and then wrapped onto the planet, so roads, buildings and collision boxes
// always agree.
import * as THREE from 'three';
import { PLANET_RADIUS, chartFrame, offsetOnSphere, sphereToLocal, vecToLatLon, arcDistance, directionTo, moveAlong } from './geo.js';
import { createAsphalt, createConcrete, createRoadPaint } from './surfaces.js';
import { makeWet } from './reflections.js';
import { createLampVolumes } from './volumes.js';
import { createGrass } from './grass.js';
import { createTree, createTraffic } from './props.js';
import { createMonuments, planMonument, rectGap } from './monuments.js';
import { CAMPUS } from './campus.js';
import { createMountains } from './mountains.js';
import { RANGE, createGround } from './terrain.js';

const UNIT_SCALE = new THREE.Vector3(1, 1, 1);
const ROAD_WIDTH = 13;
const ROAD_HEIGHT = 0.035;
const ROAD_STEP = 3;
const LAMP_SPACING = 30;
const BEACON_CLEARANCE = 22;
const TRAFFIC_COLORS = Object.freeze([0xd9dde3, 0x2a2f38, 0x9a1c22, 0x1d3b6a, 0xc8a24a, 0x4a4f57]);
const RANGE_REACH = Math.hypot(Math.max(-RANGE.minE, RANGE.maxE), RANGE.maxN); // from the hub to the range's far corner
const TREE_CLEARANCE = 12;
const TREE_LINE = 24; // no trees above this height
const CHUNK = 64; // city instances are drawn in blocks this size, so blocks out of view cost nothing
const SIGHTLINE_WIDTH = 13; // ground kept open between a monument and the stops people first see it from
const SIGHTLINE_STOPS = 2;
const TRAFFIC_STOP_GAP = 17; // traffic fades out this far from a beacon, and gives way to the player
const TRAFFIC_PLAYER_GAP = 9;
const TRAFFIC_FADE = 6;
const CITY_DRAW_DISTANCE = 900;
const PAD_RADIUS = 11.8; // a beacon's ring
const NEIGHBOUR_RANGE = 160; // how far outside a hub another hub's stops and roads still matter to it
const NESTED_HUB_MARGIN = 12;
const AUTOPILOT_FLY_DISTANCE = 110; // physics.js: the autopilot drives trips up to this long and flies longer ones
const TRIP_SPAN = 260; // how much of a trip's final run into a stop is checked against monuments
const MONUMENT_REACH_MARGIN = 6;
const RAIL_LINE = Object.freeze([[0, -78], [0, -40], [0, 0], [-10, 30], [-29, 78]]);
/** Ground the set pieces below already occupy (hub chart rectangles), so monuments are sited clear of them. */
const SET_PIECE_ZONES = Object.freeze({
  vancouver: [{ minE: -130, maxE: 220, minN: 100, maxN: 270 }], // north shore mountains
  northbay: [{ minE: -3, maxE: 13, minN: -31, maxN: 35 }, { minE: -71, maxE: -21, minN: -7, maxN: 31 }], // station and train, lake
});

// Per-hub look. `cores` are dense centres: [east, north, radius, maxHeight].
const STYLES = Object.freeze({
  vancouver: {
    seed: 42, cores: [[-84, 16, 62, 95], [20, 70, 46, 24], [96, -66, 40, 30]],
    sprawl: 0.1, palette: [0x1b222c, 0x232b36, 0x18202a, 0x2a3440], tree: 'conifer', trees: 950,
  },
  seattle: {
    seed: 63, cores: [[-4, 6, 30, 70]], sprawl: 0.08, palette: [0x1a222e, 0x222b38, 0x26303c, 0x1c2630], tree: 'conifer', trees: 120,
  },
  northbay: {
    seed: 7, cores: [[30, 22, 34, 16]], sprawl: 0.05, palette: [0x2a2622, 0x302a25, 0x24262b], tree: 'conifer', trees: 620,
  },
  montreal: {
    seed: 21, cores: [[4, 2, 30, 46]], sprawl: 0.06, palette: [0x1d232d, 0x2b2622, 0x252a33, 0x332c27], tree: 'conifer', trees: 160,
  },
  mumbai: {
    seed: 99, cores: [[10, 0, 58, 48], [-14, 18, 26, 22]], sprawl: 0.16,
    palette: [0x8a5a44, 0x9a7650, 0x6f7f86, 0xb08a5a, 0x7a4e52, 0xa39a86], tree: 'palm', trees: 520,
  },
});

function mulberry32(seed) {
  let a = seed;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Matrix placing an object at chart (e, n) on the hub: x = east, y = up, z = south. */
function placement(hub, e, n, height, scale, yaw = 0) {
  const fr = chartFrame(hub.p, e, n);
  const east = new THREE.Vector3(...fr.east);
  const up = new THREE.Vector3(...fr.up);
  const south = new THREE.Vector3(...fr.north).negate();
  const m = new THREE.Matrix4().makeBasis(east, up, south);
  if (yaw) m.multiply(new THREE.Matrix4().makeRotationY(yaw));
  m.scale(scale);
  m.setPosition(up.multiplyScalar(PLANET_RADIUS + height));
  return m;
}

/** Distance from (e, n) to the segment a-b. */
function segmentGap([ae, an], [be, bn], e, n) {
  const dx = be - ae;
  const dy = bn - an;
  const t = Math.min(1, Math.max(0, ((e - ae) * dx + (n - an) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(e - ae - dx * t, n - an - dy * t);
}

/** Road network: a minimum spanning tree over the stops plus a few short extra links for loops. */
function planRoads(stops) {
  const dist = (a, b) => Math.hypot(a.at[0] - b.at[0], a.at[1] - b.at[1]);
  const edges = [];
  const inTree = new Set([0]);
  while (inTree.size < stops.length) {
    let best = null;
    for (const i of inTree) {
      stops.forEach((_, j) => {
        if (inTree.has(j)) return;
        const d = dist(stops[i], stops[j]);
        if (!best || d < best.d) best = { i, j, d };
      });
    }
    edges.push([best.i, best.j]);
    inTree.add(best.j);
  }
  const has = (i, j) => edges.some(([a, b]) => (a === i && b === j) || (a === j && b === i));
  stops.forEach((s, i) => {
    const near = stops.map((t, j) => ({ j, d: dist(s, t) })).filter((x) => x.j !== i).sort((a, b) => a.d - b.d).slice(0, 2);
    near.forEach(({ j, d }) => { if (d < 78 && !has(i, j)) edges.push([i, j]); });
  });
  return edges.map(([i, j], k) => {
    const a = stops[i].at;
    const b = stops[j].at;
    const bend = (k % 2 ? 1 : -1) * 0.14;
    const c = [(a[0] + b[0]) / 2 - (b[1] - a[1]) * bend, (a[1] + b[1]) / 2 + (b[0] - a[0]) * bend];
    const count = Math.max(4, Math.ceil(dist(stops[i], stops[j]) / ROAD_STEP));
    return Array.from({ length: count + 1 }, (_, s) => {
      const t = s / count;
      const u = 1 - t;
      return [u * u * a[0] + 2 * u * t * c[0] + t * t * b[0], u * u * a[1] + 2 * u * t * c[1] + t * t * b[1]];
    });
  });
}

/** Resample a polyline at ROAD_STEP spacing so ribbons hug the sphere and clearance checks see the whole line. */
function subdivide(line) {
  return line.slice(1).flatMap((b, i) => {
    const a = line[i];
    const count = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / ROAD_STEP));
    const points = Array.from({ length: count }, (_, s) => [a[0] + ((b[0] - a[0]) * (s + 1)) / count, a[1] + ((b[1] - a[1]) * (s + 1)) / count]);
    return i === 0 ? [a, ...points] : points;
  });
}

/** Ribbon mesh following polylines on the sphere. UV: x across, y along (world units / 12). */
function ribbonGeometry(hub, lines, width, height) {
  const positions = [];
  const uvs = [];
  const indices = [];
  for (const line of lines) {
    const base = positions.length / 3;
    let along = 0;
    line.forEach(([e, n], i) => {
      const prev = line[Math.max(0, i - 1)];
      const next = line[Math.min(line.length - 1, i + 1)];
      const dx = next[0] - prev[0];
      const dy = next[1] - prev[1];
      const len = Math.hypot(dx, dy) || 1;
      if (i > 0) along += Math.hypot(e - prev[0], n - prev[1]);
      [-1, 1].forEach((side) => {
        const p = offsetOnSphere(hub.p, e + (-dy / len) * side * width / 2, n + (dx / len) * side * width / 2);
        positions.push(p[0] * (PLANET_RADIUS + height), p[1] * (PLANET_RADIUS + height), p[2] * (PLANET_RADIUS + height));
        uvs.push(side * 0.5 + 0.5, along / 12);
      });
      if (i > 0) {
        const a = base + (i - 1) * 2;
        indices.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
      }
    });
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/** Standard material whose shader draws proportioned, randomly lit windows on instanced boxes. */
function buildingMaterial(nightUniform) {
  const concrete = { value: createConcrete() };
  const material = new THREE.MeshStandardMaterial({ roughness: 0.55, metalness: 0.35 });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uNight = nightUniform;
    shader.uniforms.tConcrete = concrete;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vBld;\nvarying vec3 vBldN;\nvarying float vSeed;\nvarying float vRoof;\nvarying vec3 vAcross;\nvarying vec3 vUpward;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vec3 bScale = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));
        vBld = position * bScale; vBldN = normal; vSeed = instanceMatrix[3].x * 0.37 + instanceMatrix[3].z * 0.11;
        vRoof = bScale.y;
        vec3 across = abs(normal.x) > 0.5 ? vec3(0.0, 0.0, 1.0) : vec3(1.0, 0.0, 0.0);
        vec3 upward = abs(normal.y) > 0.5 ? vec3(0.0, 0.0, 1.0) : vec3(0.0, 1.0, 0.0);
        vAcross = normalize((viewMatrix * modelMatrix * instanceMatrix * vec4(across, 0.0)).xyz);
        vUpward = normalize((viewMatrix * modelMatrix * instanceMatrix * vec4(upward, 0.0)).xyz);`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uNight;\nuniform sampler2D tConcrete;\nvarying vec3 vBld;\nvarying vec3 vBldN;\nvarying float vSeed;\nvarying float vRoof;\nvarying vec3 vAcross;\nvarying vec3 vUpward;')
      .replace('#include <color_fragment>', `#include <color_fragment>
        vec2 wg = vec2(abs(vBldN.x) > 0.5 ? vBld.z : vBld.x, vBld.y) / vec2(1.7, 2.3);
        vec2 wf = fract(wg);
        float win = step(0.2, wf.x) * step(wf.x, 0.8) * step(0.28, wf.y) * step(wf.y, 0.78) * (1.0 - step(0.5, abs(vBldN.y)));
        float wh = fract(sin(dot(floor(wg) + vSeed, vec2(12.9898, 78.233))) * 43758.5453);
        vec2 slab = vec2(abs(vBldN.x) > 0.5 ? vBld.z : vBld.x, abs(vBldN.y) > 0.5 ? vBld.z : vBld.y);
        vec3 slabTex = texture2D(tConcrete, slab / 6.8 + vSeed).rgb;
        diffuseColor.rgb *= 0.62 + 0.75 * slabTex.b;
        diffuseColor.rgb *= mix(0.5, 1.0, smoothstep(0.0, 4.5, vBld.y)); // the sky is hidden low between buildings
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.03, 0.04, 0.055), win);`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(0.35 + 0.6 * slabTex.b, 0.08, win);')
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        // Cast concrete relief on the walls, and a bevel where each pane is set back into them.
        vec2 relief = (slabTex.rg - 0.5) * 1.5 * (1.0 - win);
        vec2 inset = vec2(smoothstep(0.16, 0.2, wf.x) * (1.0 - smoothstep(0.2, 0.25, wf.x)) - smoothstep(0.75, 0.8, wf.x) * (1.0 - smoothstep(0.8, 0.84, wf.x)),
          smoothstep(0.24, 0.28, wf.y) * (1.0 - smoothstep(0.28, 0.32, wf.y)) - smoothstep(0.74, 0.78, wf.y) * (1.0 - smoothstep(0.78, 0.82, wf.y)));
        relief += inset * 0.9 * (1.0 - step(0.5, abs(vBldN.y)));
        normal = normalize(normal + vAcross * relief.x + vUpward * relief.y);`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        totalEmissiveRadiance += mix(vec3(1.0, 0.76, 0.42), vec3(0.6, 0.8, 1.0), step(0.82, wh)) * win * step(1.0 - 0.6 * uNight, wh) * 1.5;
        // Neon line round the roof of about half the taller buildings, bright enough to bloom.
        float neon = smoothstep(0.55, 0.42, abs(vRoof - 1.0 - vBld.y)) * step(16.0, vRoof) * step(0.5, fract(vSeed * 3.7)) * (1.0 - step(0.5, abs(vBldN.y)));
        float hue = fract(vSeed * 7.3);
        totalEmissiveRadiance += (hue < 0.4 ? vec3(0.1, 0.75, 1.0) : hue < 0.7 ? vec3(1.0, 0.16, 0.42) : vec3(1.0, 0.6, 0.18)) * neon * (0.5 + 3.2 * uNight);`);
  };
  return material;
}

function instanced(geometry, material, matrices, colors) {
  const mesh = new THREE.InstancedMesh(geometry, material, matrices.length);
  matrices.forEach((m, i) => {
    mesh.setMatrixAt(i, m);
    if (colors) mesh.setColorAt(i, colors[i]);
  });
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  return mesh;
}

/** The same as `instanced`, split by neighbourhood so the renderer can skip those out of sight. */
function chunked(geometry, material, matrices, colors) {
  const blocks = new Map();
  matrices.forEach((m, i) => {
    const key = [12, 13, 14].map((k) => Math.floor(m.elements[k] / CHUNK)).join();
    blocks.set(key, [...(blocks.get(key) ?? []), i]);
  });
  return [...blocks.values()].map((members) => {
    const mesh = instanced(geometry, material, members.map((i) => matrices[i]), members.map((i) => colors[i]));
    mesh.frustumCulled = true;
    return mesh;
  });
}

/** North Bay's station, lake and passenger train. */
function setPieces(hub) {
  const group = new THREE.Group();
  if (hub.id === 'northbay') {
    const steel = new THREE.MeshStandardMaterial({ color: 0xd8dde6, metalness: 0.7, roughness: 0.3 });
    const band = new THREE.MeshBasicMaterial({ color: new THREE.Color(2.2, 0.25, 0.2) });
    const concrete = new THREE.MeshStandardMaterial({ color: 0x343a44, roughness: 0.9 });
    const station = new THREE.Group();
    const platform = new THREE.Mesh(new THREE.BoxGeometry(7, 1, 64).translate(8, 0.5, 0), concrete);
    const roof = new THREE.Mesh(new THREE.BoxGeometry(9, 0.5, 40).translate(8, 6.6, 0), concrete);
    const strip = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.3, 40).translate(3.8, 6.2, 0), new THREE.MeshBasicMaterial({ color: new THREE.Color(1.3, 1.05, 0.7) }));
    station.add(platform, roof, strip);
    [-20, 0, 20].forEach((z, i) => {
      station.add(new THREE.Mesh(new THREE.BoxGeometry(3.8, 4.2, 18.6).translate(0, 2.7, z), steel));
      station.add(new THREE.Mesh(new THREE.BoxGeometry(3.86, 0.4, 18.7).translate(0, 1.7, z), band));
      if (i === 0) station.add(new THREE.Mesh(new THREE.BoxGeometry(3.8, 3.2, 3).translate(0, 2.2, z - 10.6), steel));
    });
    station.applyMatrix4(placement(hub, 0, 2, 0, new THREE.Vector3(1, 1, 1), 0));
    station.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
    const lake = new THREE.Mesh(
      new THREE.CircleGeometry(1, 40).rotateX(-Math.PI / 2),
      makeWet(new THREE.MeshStandardMaterial({ color: 0x0a2236, roughness: 0.08, metalness: 0.6 }), 1),
    );
    lake.applyMatrix4(placement(hub, -46, 12, 0.05, new THREE.Vector3(26, 1, 17), 0.4));
    group.add(station, lake);
  }
  return group;
}

/** One hub's stops, roads and rail in its own chart coordinates. */
function hubLayout(hub, landmarks) {
  const stops = landmarks.filter((l) => l.hub === hub.id);
  const roads = stops.length > 1 ? planRoads(stops) : [];
  const rail = hub.id === 'northbay' ? [subdivide(RAIL_LINE)] : [];
  return { hub, stops, roads, rail, samples: [...roads, ...rail].flat() };
}

/** Buildable test for a hub: on land and not inside a smaller hub that overlaps it (that hub builds its own city). */
function landTest(hub, hubs, isLand, margin = 0) {
  const nested = hubs.filter((other) => other !== hub && other.radius < hub.radius);
  return (e, n) => {
    const point = offsetOnSphere(hub.p, e, n);
    if (nested.some((other) => arcDistance(point, other.p) < other.radius + margin)) return false;
    const q = vecToLatLon(point);
    return isLand(q.lat, q.lon);
  };
}

/**
 * The final run of every autopilot trip that ends at a stop in or near `hub`, in the hub's chart: the autopilot
 * heads straight for its target along the great circle, so each is a straight line into the stop `to`.
 */
function tripsInto(hub, places, near) {
  return places.flatMap((stop) => {
    const to = sphereToLocal(hub.p, stop);
    if (!near(to)) return [];
    return places.filter((other) => other !== stop).map((other) => {
      const arc = arcDistance(stop, other);
      const length = Math.min(arc, TRIP_SPAN);
      const from = sphereToLocal(hub.p, moveAlong(stop, directionTo(stop, other), length / PLANET_RADIUS).p);
      return { to, from, length, flight: arc > AUTOPILOT_FLY_DISTANCE };
    });
  });
}

/** Site a hub's further buildings one after another, each by its own stop and clear of those already placed. */
function planCampus(hubId, stops, world, monument) {
  return (CAMPUS[hubId] ?? []).reduce((placed, spec) => {
    const zones = [...world.zones, monument.bounds, ...placed.map((other) => other.bounds)];
    const focus = stops.find((stop) => stop.id === spec.by)?.at;
    const site = planMonument(hubId, { ...world, zones, focus }, spec);
    return site ? [...placed, { ...site, spec }] : placed;
  }, []);
}

/**
 * Where each hub's monument stands, keyed by hub id (null when no clear ground was found). Small hubs choose
 * first so a larger hub overlapping them plans around their pick, and every hub also keeps clear of its
 * neighbours' stops and roads. `p` and `reach` locate the monument on the planet as a circle.
 */
function planMonuments(layouts, hubs, isLand) {
  const bySize = [...layouts].sort((a, b) => a.hub.radius - b.hub.radius);
  const places = layouts.flatMap(({ hub, stops }) => stops.map((stop) => offsetOnSphere(hub.p, stop.at[0], stop.at[1])));
  return bySize.reduce((sites, layout) => {
    const { hub } = layout;
    const others = layouts.filter((other) => other !== layout);
    const near = (point) => Math.hypot(point[0], point[1]) < hub.radius + NEIGHBOUR_RANGE;
    const fromOther = (other, [e, n]) => sphereToLocal(hub.p, offsetOnSphere(other.hub.p, e, n));
    const taken = Object.values(sites).filter(Boolean);
    const land = landTest(hub, hubs, isLand, NESTED_HUB_MARGIN);
    const world = {
      stops: layout.stops.map((stop) => stop.at),
      otherStops: others.flatMap((other) => other.stops.map((stop) => fromOther(other, stop.at))).filter(near),
      samples: [...layout.samples, ...others.flatMap((other) => other.samples.map((sample) => fromOther(other, sample))).filter(near)],
      zones: SET_PIECE_ZONES[hub.id] ?? [],
      trips: tripsInto(hub, places, near),
      onLand: (e, n) => land(e, n) && taken.every((other) => arcDistance(offsetOnSphere(hub.p, e, n), other.p) > other.reach),
    };
    const site = planMonument(hub.id, world);
    if (!site) return { ...sites, [hub.id]: null };
    const extras = planCampus(hub.id, layout.stops, world, site);
    const { minE, maxE, minN, maxN } = site.bounds;
    const p = offsetOnSphere(hub.p, (minE + maxE) / 2, (minN + maxN) / 2);
    return { ...sites, [hub.id]: { ...site, extras, p, reach: Math.hypot(maxE - minE, maxN - minN) / 2 + MONUMENT_REACH_MARGIN } };
  }, {});
}

/**
 * Build every hub's district.
 * @param {THREE.Scene} scene
 * @param {Array<{id:string, p:number[], radius:number}>} hubs
 * @param {Array<{hub:string, at:number[]}>} landmarks
 * @param {(lat:number, lon:number) => boolean} isLand
 * @returns {{ colliders: Array<{origin:number[], radius:number, boxes:object[], ground?:(e:number, n:number) => number}>, setNight: (n:number) => void,
 *   update: (time:number, car:{p:number[], alt:number}, carPos:THREE.Vector3) => void }}
 */
export function buildDistricts(scene, hubs, landmarks, isLand) {
  const night = { value: 0 };
  const asphalt = createAsphalt();
  const tex = createRoadPaint(asphalt);
  [asphalt.normal, asphalt.roughness].forEach((map) => map.repeat.set(3, 3));
  const roadMaterial = new THREE.MeshStandardMaterial({
    map: tex.map, emissiveMap: tex.glow, emissive: 0xffffff, emissiveIntensity: 0,
    normalMap: asphalt.normal, normalScale: new THREE.Vector2(0.9, 0.9), roughnessMap: asphalt.roughness, roughness: 1,
    polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8,
  });
  makeWet(roadMaterial, 0);
  const lampVolumes = createLampVolumes();
  const lawns = [];
  const railMaterial = new THREE.MeshStandardMaterial({ color: 0x6b6259, roughness: 0.7, metalness: 0.4, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8 });
  const buildings = buildingMaterial(night);
  const lampGlow = new THREE.MeshBasicMaterial({ color: 0x000000 });
  const postMaterial = new THREE.MeshStandardMaterial({ color: 0x15181d, roughness: 0.6, metalness: 0.6 });
  const unitBox = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
  const trafficParts = createTraffic();
  const traffic = [];
  const scale = new THREE.Vector3();
  const monuments = createMonuments();
  const layouts = hubs.map((hub) => hubLayout(hub, landmarks));
  const sites = planMonuments(layouts, hubs, isLand);

  const groups = [];
  const slopes = []; // ground that rises, which the car drives on and the autopilot clears

  const colliders = layouts.map(({ hub, stops, roads, rail, samples }) => {
    const style = STYLES[hub.id];
    const rnd = mulberry32(style.seed);
    const onLand = landTest(hub, hubs, isLand);
    const roadGap = (e, n) => samples.reduce((best, s) => Math.min(best, Math.hypot(s[0] - e, s[1] - n)), Infinity);
    const beaconGap = (e, n) => stops.reduce((best, s) => Math.min(best, Math.hypot(s.at[0] - e, s.at[1] - n)), Infinity);
    const clearance = (e, n) => Math.min(roadGap(e, n), beaconGap(e, n));
    const hasRange = hub.id === 'vancouver';
    const groundHeight = hasRange ? createGround(clearance) : () => 0;
    if (hasRange) slopes.push({ origin: hub.p, radius: RANGE_REACH, boxes: [], ground: groundHeight });
    // This hub's monument (a rectangle) and any neighbouring hub's monument that reaches into this district
    // (a circle in this hub's chart): buildings and trees keep out of both.
    const site = sites[hub.id];
    const sitesHere = site ? [site, ...site.extras] : [];
    const neighbours = Object.entries(sites)
      .filter(([id, other]) => other && id !== hub.id)
      .map(([, other]) => ({ at: sphereToLocal(hub.p, other.p), reach: other.reach }))
      .filter((other) => Math.hypot(other.at[0], other.at[1]) < hub.radius + NEIGHBOUR_RANGE);
    const monumentGap = (e, n) => sitesHere.reduce((least, s) => Math.min(least, rectGap(s.bounds, e, n)), Infinity);
    const onPlaza = (e, n, half) => sitesHere.some((s) => rectGap(s.bounds, e, n) < half + s.plaza);
    const views = site
      ? [...stops].sort((a, b) => Math.hypot(a.at[0] - site.e, a.at[1] - site.n) - Math.hypot(b.at[0] - site.e, b.at[1] - site.n)).slice(0, SIGHTLINE_STOPS)
      : [];
    const inSightline = (e, n) => views.some((stop) => segmentGap(stop.at, [site.e, site.n], e, n) < SIGHTLINE_WIDTH);
    const neighbourGap = (e, n) => neighbours.reduce((best, m) => Math.min(best, Math.hypot(m.at[0] - e, m.at[1] - n) - m.reach), Infinity);

    const group = new THREE.Group();
    groups.push({ hub, group });
    if (roads.length) group.add(new THREE.Mesh(ribbonGeometry(hub, roads, ROAD_WIDTH, ROAD_HEIGHT), roadMaterial));
    if (rail.length) group.add(new THREE.Mesh(ribbonGeometry(hub, rail, 4.4, ROAD_HEIGHT + 0.02), railMaterial));

    // Buildings on a jittered grid: tall and dense near each core, sparse elsewhere. A lot cleared for a
    // monument still draws its random numbers and keeps its footprint, so the rest of the city does not move.
    const boxes = [];
    const footprints = [];
    const matrices = [];
    const colors = [];
    for (let e = -hub.radius; e <= hub.radius; e += 21) {
      for (let n = -hub.radius; n <= hub.radius; n += 21) {
        const je = e + (rnd() - 0.5) * 9;
        const jn = n + (rnd() - 0.5) * 9;
        if (Math.hypot(je, jn) > hub.radius - 12) continue;
        const core = style.cores.reduce((best, [ce, cn, r, h]) => {
          const w = Math.max(0, 1 - Math.hypot(je - ce, jn - cn) / r);
          return w > best.w ? { w, h } : best;
        }, { w: 0, h: 10 });
        if (rnd() > style.sprawl + core.w * 1.1) continue;
        const w = 9 + rnd() * 8;
        const d = 9 + rnd() * 8;
        const h = 7 + rnd() ** 1.7 * core.h * (0.35 + core.w);
        if (roadGap(je, jn) < ROAD_WIDTH / 2 + Math.max(w, d) / 2 + 3 || beaconGap(je, jn) < BEACON_CLEARANCE + 6 || !onLand(je, jn)) continue;
        const color = new THREE.Color(style.palette[Math.floor(rnd() * style.palette.length)]);
        const crown = h > 34 ? h * (0.18 + rnd() * 0.2) : 0; // tall towers get a set-back crown
        const footprint = { minE: je - w / 2, maxE: je + w / 2, minN: jn - d / 2, maxN: jn + d / 2, height: h };
        footprints.push(footprint);
        if (onPlaza(je, jn, Math.max(w, d) / 2) || neighbourGap(je, jn) < Math.max(w, d) / 2 || inSightline(je, jn) || groundHeight(je, jn) > 0) continue;
        matrices.push(placement(hub, je, jn, -0.2, new THREE.Vector3(w, h, d)));
        colors.push(color);
        boxes.push(footprint);
        if (crown) {
          matrices.push(placement(hub, je, jn, h - 0.2, new THREE.Vector3(w * 0.62, crown, d * 0.62)));
          colors.push(color);
        }
      }
    }
    group.add(...chunked(unitBox, buildings, matrices, colors));

    // Trees anywhere that is land, off the road and clear of buildings, beacons and monuments.
    const tree = createTree(style.tree);
    const trees = [];
    const treeColors = [];
    let planted = 0;
    for (let i = 0; i < style.trees * 4 && planted < style.trees; i += 1) {
      const a = rnd() * Math.PI * 2;
      const r = Math.sqrt(rnd()) * (hub.radius + 30);
      const e = Math.cos(a) * r;
      const n = Math.sin(a) * r;
      const clear = footprints.every((b) => e < b.minE - 3 || e > b.maxE + 3 || n < b.minN - 3 || n > b.maxN + 3);
      if (!clear || roadGap(e, n) < ROAD_WIDTH / 2 + 3 || beaconGap(e, n) < BEACON_CLEARANCE || !onLand(e, n)) continue;
      const s = 0.55 + rnd() * 0.75;
      const matrix = placement(hub, e, n, groundHeight(e, n) - 0.1, new THREE.Vector3(s, s * (0.85 + rnd() * 0.4), s), rnd() * 6);
      planted += 1;
      if (groundHeight(e, n) > TREE_LINE || monumentGap(e, n) < TREE_CLEARANCE || neighbourGap(e, n) < TREE_CLEARANCE || inSightline(e, n)) continue;
      trees.push(matrix);
      const light = 0.78 + ((planted * 7) % 10) * 0.05;
      treeColors.push(new THREE.Color(light * (0.94 + ((planted * 3) % 5) * 0.05), light, light * 0.94));
    }
    tree.forEach(({ geometry, material }) => group.add(...chunked(geometry, material, trees, treeColors)));

    // Street lamps along the roads.
    const posts = [];
    const bulbs = [];
    const cones = [];
    roads.forEach((line, r) => {
      let travelled = LAMP_SPACING / 2;
      for (let i = 1; i < line.length; i += 1) {
        travelled += Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]);
        if (travelled < LAMP_SPACING) continue;
        travelled = 0;
        const dx = line[i][0] - line[i - 1][0];
        const dy = line[i][1] - line[i - 1][1];
        const len = Math.hypot(dx, dy) || 1;
        const side = (i + r) % 2 ? 1 : -1;
        const e = line[i][0] + (-dy / len) * side * (ROAD_WIDTH / 2 + 1.2);
        const n = line[i][1] + (dx / len) * side * (ROAD_WIDTH / 2 + 1.2);
        if (beaconGap(e, n) < 14) continue;
        posts.push(placement(hub, e, n, 0, new THREE.Vector3(0.22, 6.2, 0.22)));
        cones.push(placement(hub, e, n, 6.25, UNIT_SCALE));
        bulbs.push(placement(hub, e, n, 6.2, new THREE.Vector3(0.9, 0.35, 0.9)));
      }
    });
    if (posts.length) {
      group.add(instanced(unitBox, postMaterial, posts));
      const bulbMesh = instanced(unitBox, lampGlow, bulbs);
      bulbMesh.castShadow = false;
      const coneMesh = instanced(lampVolumes.geometry, lampVolumes.material, cones);
      Object.assign(coneMesh, { castShadow: false, receiveShadow: false, renderOrder: 12 });
      coneMesh.userData.skipMirror = true;
      group.add(coneMesh);
      group.add(bulbMesh);
    }

    // Traffic: a few cars cruising each road, lights on.
    const cars = roads.flatMap((line, r) => Array.from({ length: Math.max(1, Math.floor(line.length / 18)) }, (_, k) => ({
      line, offset: rnd(), speed: (0.012 + rnd() * 0.01) * (k % 2 ? 1 : -1), lane: k % 2 ? 2.6 : -2.6, key: r,
    })));
    if (cars.length) {
      const fleet = Object.entries(trafficParts).map(([part, { geometry, material }]) => {
        const mesh = new THREE.InstancedMesh(geometry, material, cars.length);
        mesh.castShadow = part === 'body';
        mesh.frustumCulled = false;
        if (part === 'body') cars.forEach((_, i) => mesh.setColorAt(i, new THREE.Color(TRAFFIC_COLORS[i % TRAFFIC_COLORS.length])));
        return mesh;
      });
      group.add(...fleet);
      traffic.push({ hub, cars, fleet });
    }

    group.add(setPieces(hub));
    if (hasRange) group.add(createMountains(hub, groundHeight));
    const zones = SET_PIECE_ZONES[hub.id] ?? [];
    lawns.push({
      hub,
      plantable: (e, n) => boxes.every((b) => e < b.minE - 0.4 || e > b.maxE + 0.4 || n < b.minN - 0.4 || n > b.maxN + 0.4)
        && zones.every((b) => rectGap(b, e, n) > 0) && beaconGap(e, n) > PAD_RADIUS && sitesHere.every((s) => rectGap(s.paved, e, n) > 0.6) && neighbourGap(e, n) > 0
        && roadGap(e, n) > ROAD_WIDTH / 2 + 0.7 && onLand(e, n),
    });
    if (!site) {
      scene.add(group);
      return { origin: hub.p, radius: hub.radius, boxes };
    }
    // The monument: solid to the car, and the collider grows to cover it where it stands beyond the hub's edge.
    const monument = monuments.build(hub.id);
    monument.applyMatrix4(placement(hub, site.e, site.n, 0, UNIT_SCALE, site.yaw));
    group.add(monument);
    site.extras.forEach((extra) => {
      const building = monuments.buildSpec(extra.spec);
      building.applyMatrix4(placement(hub, extra.e, extra.n, 0, UNIT_SCALE, extra.yaw));
      group.add(building);
    });
    scene.add(group);
    const { minE, maxE, minN, maxN } = site.bounds;
    const farCorner = Math.hypot(Math.max(Math.abs(minE), Math.abs(maxE)), Math.max(Math.abs(minN), Math.abs(maxN)));
    return { origin: hub.p, radius: Math.max(hub.radius, farCorner + MONUMENT_REACH_MARGIN), boxes: [...boxes, ...sitesHere.flatMap((s) => s.boxes)] };
  });

  const grass = createGrass(scene, lawns, placement);

  return {
    colliders: [...colliders, ...slopes],
    /** @param {number} n 0 = day, 1 = night */
    setNight(n) {
      night.value = n;
      roadMaterial.emissiveIntensity = n * 0.7;
      lampVolumes.material.uniforms.uPower.value = n * 0.9;
      lampGlow.color.setRGB(2.6 * n + 0.05, 2.0 * n + 0.05, 1.2 * n + 0.04);
      trafficParts.head.material.color.setRGB(0.9 + 3 * n, 0.9 + 2.7 * n, 0.85 + 2.1 * n);
      trafficParts.tail.material.color.setRGB(0.7 + 2.4 * n, 0.05, 0.05);
      monuments.setNight(n);
    },
    /** Move the traffic. Only the district the player is near is animated. */
    update(time, car, carPos) {
      const carP = car.p;
      lampVolumes.material.uniforms.uTime.value = time;
      grass.update(time, car, carPos);
      // Instanced cities are not culled by the renderer, so skip the ones too far round the planet to see.
      groups.forEach(({ hub, group }) => { group.visible = arcDistance(carP, hub.p) < hub.radius + CITY_DRAW_DISTANCE; });
      for (const { hub, cars, fleet } of traffic) {
        if (arcDistance(carP, hub.p) > hub.radius + 260) continue;
        const player = sphereToLocal(hub.p, carP);
        cars.forEach((c, i) => {
          const last = c.line.length - 1;
          const t = (((c.offset + time * c.speed) % 1) + 1) % 1;
          const f = t * last;
          const a = c.line[Math.floor(f)];
          const b = c.line[Math.min(last, Math.floor(f) + 1)];
          const dx = b[0] - a[0];
          const dy = b[1] - a[1];
          const len = Math.hypot(dx, dy) || 1;
          const k = f - Math.floor(f);
          const side = c.speed > 0 ? c.lane : -c.lane;
          const e = a[0] + dx * k + (dy / len) * side;
          const n = a[1] + dy * k - (dx / len) * side;
          const yaw = Math.atan2(dx, -dy) + (c.speed < 0 ? Math.PI : 0); // local +z is south, so heading (east, north) maps to (x, -z)
          // Shrink away near beacons and near the player, so traffic never parks itself in the shot.
          const ends = Math.min(Math.hypot(e - c.line[0][0], n - c.line[0][1]), Math.hypot(e - c.line[last][0], n - c.line[last][1])) - TRAFFIC_STOP_GAP;
          const room = Math.min(ends, Math.hypot(e - player[0], n - player[1]) - TRAFFIC_PLAYER_GAP);
          scale.setScalar(Math.max(0.0001, Math.min(1, room / TRAFFIC_FADE)));
          const matrix = placement(hub, e, n, ROAD_HEIGHT, scale, yaw);
          fleet.forEach((mesh) => mesh.setMatrixAt(i, matrix));
        });
        fleet.forEach((mesh) => { mesh.instanceMatrix.needsUpdate = true; });
      }
    },
  };
}
