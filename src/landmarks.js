// Glowing beacons for each resume item, tall hub markers that can be seen from orbit, and their labels.
import * as THREE from 'three';
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { PLANET_RADIUS, KM_PER_UNIT, arcDistance, chartFrame } from './geo.js';

const BEACON_LABEL_RANGE = 420;
const AREA_LABEL_RANGE = 260;
const HUB_LABEL_MIN_ALTITUDE = 140;
const MAX_LABELS = 6;
const LABEL_PADDING = 6;
const DECLUTTER_EVERY = 6; // frames
const BEAM_HEIGHT = 90;
const HUB_BEAM_HEIGHT = 520;
const OCCLUSION_RADIUS = PLANET_RADIUS * 0.992;

function beamMaterial(color) {
  return new THREE.ShaderMaterial({
    uniforms: { uColor: { value: new THREE.Color(color) }, uBoost: { value: 0 } },
    vertexShader: 'varying float vY; void main(){ vY = uv.y; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
    fragmentShader: 'uniform vec3 uColor; uniform float uBoost; varying float vY; void main(){ float a = pow(clamp(1.0 - vY, 0.0, 1.0), 2.2) * (0.16 + uBoost * 0.2); gl_FragColor = vec4(uColor * (0.9 + uBoost * 0.5), a); }',
    transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
  });
}

function label(className, color, lines) {
  const el = document.createElement('div');
  el.className = className;
  el.style.setProperty('--c', color);
  lines.forEach(([cls, text]) => {
    const span = document.createElement('span');
    span.className = cls;
    span.textContent = text;
    el.append(span);
  });
  return new CSS2DObject(el);
}

/** Orient a group so its +Y is the local up at a unit position. */
function standOn(group, p, height = 0) {
  const up = new THREE.Vector3(...p);
  group.quaternion.setFromUnitVectors(THREE.Object3D.DEFAULT_UP, up);
  group.position.copy(up).multiplyScalar(PLANET_RADIUS + height);
}

/** True when the planet blocks the line of sight from the camera to a world position. */
function hiddenByPlanet(camera, target) {
  const d = target.clone().sub(camera);
  const len = d.length();
  d.divideScalar(len);
  const t = -camera.dot(d);
  if (t <= 0 || t >= len) return false;
  return camera.clone().addScaledVector(d, t).length() < OCCLUSION_RADIUS;
}

/**
 * @param {THREE.Scene} scene
 * @param {ReadonlyArray<any>} landmarks landmarks with unit position `p`
 * @param {ReadonlyArray<any>} hubs hubs with unit position `p`, `areas` and `stops`
 * @param {Record<string,{label:string,color:string}>} categories
 */
export function buildLandmarks(scene, landmarks, hubs, categories) {
  const beacons = landmarks.map((lm) => {
    const { color, label: categoryLabel } = categories[lm.category];
    const group = new THREE.Group();
    standOn(group, lm.p);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(11, 0.32, 8, 72), new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(0.8) }));
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.25;
    const pad = new THREE.Mesh(
      new THREE.CircleGeometry(11, 48),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.025, depthWrite: false }),
    );
    pad.rotation.x = -Math.PI / 2;
    pad.position.y = 0.16;
    const material = beamMaterial(color);
    const beam = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 1.1, BEAM_HEIGHT, 16, 1, true), material);
    beam.position.y = BEAM_HEIGHT / 2;
    const gem = new THREE.Mesh(
      new THREE.OctahedronGeometry(2.3),
      new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 1.3, metalness: 0.4, roughness: 0.2 }),
    );
    gem.position.y = 9;
    const tag = label('beacon-label', color, [['beacon-kicker', categoryLabel], ['beacon-title', lm.title]]);
    tag.position.y = 16;
    group.add(ring, pad, beam, gem, tag);
    scene.add(group);
    return { lm, ring, gem, material, tag, world: group.position.clone(), phase: Math.random() * 6 };
  });

  const hubMarkers = hubs.map((hub) => {
    const group = new THREE.Group();
    standOn(group, hub.p);
    const material = beamMaterial('#ffffff');
    const beam = new THREE.Mesh(new THREE.CylinderGeometry(5, 5, HUB_BEAM_HEIGHT, 20, 1, true), material);
    beam.position.y = HUB_BEAM_HEIGHT / 2;
    const outline = new THREE.Mesh(
      new THREE.RingGeometry(hub.radius - 1.2, hub.radius + 1.2, 128),
      new THREE.MeshBasicMaterial({ color: 0x9fd4ff, transparent: true, opacity: 0.5, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending }),
    );
    outline.rotation.x = -Math.PI / 2;
    outline.position.y = 9; // lifted clear of the planet's curve across the district
    const distance = document.createElement('span');
    const tag = label('hub-label', '#ffffff', [['hub-name', hub.name], ['hub-region', hub.region], ['hub-stops', `${hub.stops} ${hub.stops === 1 ? 'stop' : 'stops'}`]]);
    distance.className = 'hub-distance';
    tag.element.append(distance);
    tag.position.y = 70;
    group.add(beam, outline, tag);
    scene.add(group);
    const areas = hub.areas.map((area) => {
      const areaTag = label('area-label', '#ffffff', [['area-name', area.name]]);
      const p = chartFrame(hub.p, area.at[0], area.at[1]).position;
      areaTag.position.set(...p).multiplyScalar(PLANET_RADIUS + 26);
      scene.add(areaTag);
      return { tag: areaTag, p };
    });
    return { hub, material, beam, outline, tag, distance, areas, world: group.position.clone().setLength(PLANET_RADIUS + 70) };
  });

  const setTag = (tag, visible, opacity) => {
    tag.visible = visible;
    if (visible) tag.element.style.opacity = String(Math.max(0, Math.min(1, opacity)));
  };

  /**
   * @param {number} time
   * @param {number[]} carP unit position of the car
   * @param {THREE.PerspectiveCamera} camera
   * @param {string|null} activeId landmark the car is parked at
   */
  function update(time, carP, camera, activeId) {
    const cameraPosition = camera.position;
    const cameraAltitude = cameraPosition.length() - PLANET_RADIUS;
    beacons.forEach((b) => {
      const active = b.lm.id === activeId;
      b.gem.rotation.y = time * 1.2 + b.phase;
      b.gem.position.y = 9 + Math.sin(time * 2 + b.phase) * 0.8;
      b.ring.scale.setScalar(active ? 1 + Math.sin(time * 6) * 0.06 : 1);
      // Parked at a beacon, its beam would stand right in front of the car: fade it out and let the ring mark the spot.
      b.material.uniforms.uBoost.value += ((active ? -0.8 : 0) - b.material.uniforms.uBoost.value) * 0.1;
      const d = arcDistance(carP, b.lm.p);
      b.distance = d;
      const visible = !active && d < BEACON_LABEL_RANGE && cameraAltitude < 260 && !hiddenByPlanet(cameraPosition, b.world);
      setTag(b.tag, visible, (BEACON_LABEL_RANGE - d) / 140);
      b.tag.element.classList.toggle('is-active', active);
    });
    hubMarkers.forEach((h) => {
      const d = arcDistance(carP, h.hub.p);
      const far = cameraAltitude > HUB_LABEL_MIN_ALTITUDE;
      setTag(h.tag, far && !hiddenByPlanet(cameraPosition, h.world), 1);
      h.distance.textContent = `${Math.round((d * KM_PER_UNIT) / 10) * 10} km`;
      // Hub markers are navigation aids for flight; on the ground they would just be in the way.
      h.beam.visible = far;
      h.outline.visible = far;
      h.material.uniforms.uBoost.value = 0.8;
      h.areas.forEach((a) => {
        const ad = arcDistance(carP, a.p);
        a.distance = ad;
        setTag(a.tag, ad < AREA_LABEL_RANGE && cameraAltitude < 160, (AREA_LABEL_RANGE - ad) / 90);
      });
    });
    frame += 1;
    if (frame % DECLUTTER_EVERY === 0) declutter(camera);
  }

  const areaTags = hubMarkers.flatMap((h) => h.areas);
  const point = new THREE.Vector3();
  const sizes = new WeakMap();
  let frame = 0;

  /** Show the nearest labels first and hide any that would overlap one already shown, or a HUD panel. */
  function declutter(camera) {
    const { innerWidth: w, innerHeight: h } = window;
    const taken = [...document.querySelectorAll('.nav-pod, .hud-actions, .brand, .dash, .card.is-open')].map((node) => node.getBoundingClientRect());
    const byDistance = (list) => list.filter((x) => x.tag.visible).sort((a, b) => a.distance - b.distance);
    let shown = 0;
    for (const item of [...byDistance(beacons), ...byDistance(areaTags)]) {
      const node = item.tag.element;
      item.tag.getWorldPosition(point).project(camera);
      if (!sizes.has(node) && node.offsetWidth) sizes.set(node, [node.offsetWidth / 2 + LABEL_PADDING, node.offsetHeight / 2 + LABEL_PADDING]);
      const [hw, hh] = sizes.get(node) ?? [90, 26];
      const x = (point.x * 0.5 + 0.5) * w;
      const y = (0.5 - point.y * 0.5) * h;
      const box = { left: x - hw, right: x + hw, top: y - hh, bottom: y + hh };
      const clash = point.z > 1 || shown >= MAX_LABELS
        || taken.some((t) => box.left < t.right && box.right > t.left && box.top < t.bottom && box.bottom > t.top);
      node.classList.toggle('is-crowded', clash);
      if (clash) continue;
      taken.push(box);
      shown += 1;
    }
  }

  return { update };
}
