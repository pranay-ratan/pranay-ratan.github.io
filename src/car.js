// Roadster assembly: faceted body + wheels + pop-up rear wing + lamps + flight thrusters.
// Points +z, sits on y = 0.
import * as THREE from 'three';
import { createBodyGeometry, splitDoor, CAR_DIMENSIONS, DOOR } from './car-body.js';
import { createBodyMaterial, createGlassMaterial, createPanelPaint, REAR_THRUSTERS } from './car-paint.js';
import { createExterior, createMirror, createWheelWells } from './car-details.js';
import { createHeadlightVolumes } from './volumes.js';
import { createWheel } from './car-wheels.js';
import { createCabin, createCabinMaterials } from './car-cabin.js';
import { createDoor, edgeBand } from './car-door.js';

const HEAD_GLOW = Object.freeze([[0.65, 0.51, 2.08], [-0.65, 0.51, 2.08]]);
const TAIL_GLOW = Object.freeze([[0.7, 0.81, -2.22], [-0.7, 0.81, -2.22], [0, 0.81, -2.22]]);
const HOVER_NOZZLES = Object.freeze([[0.76, 0.74], [-0.76, 0.74], [0.76, -0.8], [-0.76, -0.8]]);
const MAX_STEER_ANGLE = 0.42;
const JAMB_DEPTH = 0.07;
const CONTACT_SHADOW = 0.85;
const CABIN_LAMP = Object.freeze({ shut: 0.5, open: 2.2 });
const WING = Object.freeze({ span: 1.72, chord: 0.34, stowedY: 0.932, lift: 0.3, z: -1.98 });

function glowTexture() {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.25, 'rgba(255,255,255,0.45)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  return new THREE.CanvasTexture(canvas);
}

function makeGlows(points, color, scale, texture) {
  const material = new THREE.SpriteMaterial({
    map: texture, color, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true,
  });
  const sprites = points.map(([x, y, z]) => {
    const sprite = new THREE.Sprite(material);
    sprite.position.set(x, y, z);
    sprite.scale.setScalar(scale);
    return sprite;
  });
  return { sprites, material };
}

function flameMaterial(inner, outer) {
  return new THREE.ShaderMaterial({
    uniforms: { uInner: { value: new THREE.Color(inner) }, uOuter: { value: new THREE.Color(outer) }, uPower: { value: 1 } },
    vertexShader: `varying vec2 vUv; varying vec3 vN; varying vec3 vV;
      void main(){
        vUv = uv;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vN = normalMatrix * normal;
        vV = -mv.xyz;
        gl_Position = projectionMatrix * mv;
      }`,
    // Soft-edged plume: bright core at the nozzle, fading along its length and toward its silhouette.
    fragmentShader: `uniform vec3 uInner; uniform vec3 uOuter; uniform float uPower; varying vec2 vUv; varying vec3 vN; varying vec3 vV;
      void main(){
        float t = clamp(1.0 - vUv.y, 0.0, 1.0); // multisampling can push vUv just past 1
        float facing = pow(abs(dot(normalize(vN), normalize(vV))), 1.4);
        vec3 col = mix(uOuter, uInner, pow(t, 3.0)) * (1.0 + 2.5 * t * t);
        gl_FragColor = vec4(col * uPower, facing * pow(t, 1.2) * 0.85 * uPower);
      }`,
    transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
  });
}

/** Cone with its base at the origin and its tip `length` away along -Y (uv.y: 0 at base, 1 at tip). */
function flameGeometry(radius, length) {
  const geo = new THREE.ConeGeometry(radius, length, 20, 1, true);
  geo.rotateX(Math.PI);
  geo.translate(0, -length / 2, 0);
  return geo;
}

/** Active rear wing: lies flush on the tail when stowed, rises on two struts when deployed. */
function makeWing(paint) {
  const group = new THREE.Group();
  const dark = new THREE.MeshStandardMaterial({ color: 0x0c0d0f, roughness: 0.45, metalness: 0.6 });
  const blade = new THREE.Mesh(new THREE.BoxGeometry(WING.span, 0.028, WING.chord), paint);
  const endplates = [-1, 1].map((side) => {
    const plate = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.13, WING.chord * 1.08), paint);
    plate.position.set(side * (WING.span / 2), -0.045, 0);
    plate.rotation.z = side * -0.3;
    return plate;
  });
  const light = new THREE.Mesh(
    new THREE.BoxGeometry(WING.span * 0.9, 0.012, 0.012),
    new THREE.MeshBasicMaterial({ color: new THREE.Color(4, 0.12, 0.1) }),
  );
  light.position.set(0, -0.012, -WING.chord / 2 - 0.004);
  const struts = [-0.46, 0.46].map((x) => {
    const strut = new THREE.Mesh(new THREE.BoxGeometry(0.05, 1, 0.14), dark);
    strut.position.set(x, 0, 0.02);
    return strut;
  });
  group.add(blade, ...endplates, light, ...struts);
  group.position.z = WING.z;
  group.traverse((o) => { if (o.isMesh) o.castShadow = true; });

  /** @param {number} deploy 0 = stowed, 1 = fully raised */
  function setDeploy(deploy) {
    const rise = WING.lift * deploy;
    group.position.y = WING.stowedY + rise;
    group.rotation.x = -0.17 + 0.3 * deploy; // lies along the fastback when stowed, bites the air when raised
    struts.forEach((strut) => {
      strut.scale.y = Math.max(0.001, rise + 0.02);
      strut.position.y = -(rise + 0.02) / 2;
      strut.visible = deploy > 0.02;
    });
    light.visible = deploy > 0.2;
  }
  setDeploy(0);
  return { group, setDeploy };
}

/** The soft darkness right under a parked car, where hardly any sky reaches the ground. */
function contactShadow() {
  const canvas = document.createElement('canvas');
  [canvas.width, canvas.height] = [128, 256];
  const ctx = canvas.getContext('2d');
  ctx.filter = 'blur(13px)';
  ctx.fillRect(28, 32, 72, 192);
  ctx.filter = 'blur(5px)';
  [[32, 62], [82, 62], [30, 178], [82, 178]].forEach(([x, y]) => ctx.fillRect(x, y, 14, 24)); // the tyres
  const { noseZ, tailZ } = CAR_DIMENSIONS;
  const length = noseZ - tailZ;
  const shadow = new THREE.Mesh(
    new THREE.PlaneGeometry(3.45, length * 1.33).rotateX(-Math.PI / 2).translate(0, 0.03, (noseZ + tailZ) / 2),
    new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(canvas), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -10 }),
  );
  shadow.renderOrder = 6;
  shadow.userData.skipMirror = true;
  return shadow;
}

/**
 * Build the roadster.
 * @returns {{ root: THREE.Group, setDoor: (open:number) => void,
 *   update: (s: {speed:number, steer:number, flying:boolean, boost:boolean, braking:boolean, night:number, dt:number}) => void }}
 */
export function createRoadster() {
  const root = new THREE.Group();
  const chassis = new THREE.Group();
  root.add(chassis);

  const paint = createBodyMaterial();
  const { shell, door: doorSkin } = splitDoor(createBodyGeometry());
  const body = new THREE.Mesh(shell, paint.material);
  body.castShadow = true;
  body.receiveShadow = true;
  const panelPaint = createPanelPaint();
  const glass = createGlassMaterial();
  const wing = makeWing(panelPaint);

  // Driver's door and the cabin behind it. Both are seen through the tinted glass.
  const cabinMaterials = createCabinMaterials();
  const cabin = createCabin(shell, cabinMaterials);
  const aroundDoor = (x, y, z) => x > DOOR.minX && z > DOOR.rearZ - 0.05 && z < DOOR.frontZ + 0.4; // not the nose and tail caps
  const jamb = new THREE.Mesh(edgeBand(shell, JAMB_DEPTH, aroundDoor), cabinMaterials.trim);
  cabin.group.add(jamb);
  const door = createDoor(doorSkin, paint.material, glass, cabinMaterials);
  chassis.add(createWheelWells(shell), createExterior(), createMirror(-1, panelPaint), new THREE.Mesh(shell, glass), body, wing.group, cabin.group, door.pivot);

  door.panel.add(createMirror(1, panelPaint));

  /** @param {number} open 0 = shut, 1 = fully open */
  function setDoor(open) {
    cabinMaterials.light.value = THREE.MathUtils.lerp(CABIN_LAMP.shut, CABIN_LAMP.open, Math.min(1, open * 2.5));
    door.setOpen(open);
  }

  setDoor(0);

  const glowMap = glowTexture();
  const headGlow = makeGlows(HEAD_GLOW, 0xcfe6ff, 0.26, glowMap);
  const tailGlow = makeGlows(TAIL_GLOW, 0xff1420, 0.36, glowMap);
  chassis.add(...headGlow.sprites, ...tailGlow.sprites);

  const beam = new THREE.SpotLight(0xdff0ff, 0, 110, 0.46, 0.55, 1.3);
  beam.position.set(0, 0.7, 2.0);
  beam.target.position.set(0, -0.6, 24);
  root.add(beam, beam.target);

  const { front, rear, tailZ } = CAR_DIMENSIONS;
  const wheels = [
    { spec: front, side: 1, steers: true }, { spec: front, side: -1, steers: true },
    { spec: rear, side: 1, steers: false }, { spec: rear, side: -1, steers: false },
  ].map(({ spec, side, steers }) => {
    const wheel = createWheel(spec, side);
    wheel.pivot.position.set(side * spec.x, spec.radius, spec.z);
    root.add(wheel.pivot);
    return { ...wheel, radius: spec.radius, steers };
  });

  // Hover nozzles tucked just under the floor behind the sills, and their plumes.
  const nozzleMaterial = new THREE.MeshStandardMaterial({ color: 0x2a2c30, roughness: 0.35, metalness: 0.9 });
  const nozzleGeo = new THREE.CylinderGeometry(0.05, 0.062, 0.04, 20);
  const hoverFlame = flameMaterial(0xffffff, 0x35b6ff);
  const hoverGeo = flameGeometry(0.13, 1.2);
  const hovers = HOVER_NOZZLES.map(([x, z]) => {
    const nozzle = new THREE.Mesh(nozzleGeo, nozzleMaterial);
    nozzle.position.set(x, 0.125, z);
    const flame = new THREE.Mesh(hoverGeo, hoverFlame);
    flame.position.set(x, 0.105, z);
    root.add(nozzle, flame);
    return flame;
  });
  const mainFlame = flameMaterial(0xffffff, 0x4aa8ff);
  const mainGeo = flameGeometry(0.075, 2.2);
  mainGeo.rotateX(Math.PI / 2); // tip toward -z
  const mains = REAR_THRUSTERS.map(([x, y]) => {
    const flame = new THREE.Mesh(mainGeo, mainFlame);
    flame.position.set(x, y, tailZ - 0.01);
    root.add(flame);
    return flame;
  });

  const contact = contactShadow();
  root.add(contact);

  const volumes = createHeadlightVolumes();
  chassis.add(volumes.group);

  let spin = 0;
  let lean = 0;
  let pitch = 0;
  let thrust = 0;
  let deploy = 0;
  let time = 0;

  function update({ speed, steer, flying, boost, braking, night, dt }) {
    time += dt;
    const ease = (rate) => Math.min(1, dt * rate);
    spin += speed * dt;
    wheels.forEach((w) => {
      w.spinner.rotation.y = spin / w.radius;
      if (w.steers) w.pivot.rotation.y = steer * MAX_STEER_ANGLE;
    });

    const speedFactor = Math.min(1, Math.abs(speed) / 45);
    lean += ((flying ? 0.32 : 0.03) * -steer * speedFactor - lean) * ease(5);
    pitch += ((flying ? -0.05 : 0) - pitch) * ease(4);
    chassis.rotation.z = -lean;
    chassis.rotation.x = pitch;
    chassis.position.y = flying ? Math.sin(time * 2.6) * 0.03 : 0;

    // The wing rises at speed, under boost, when braking hard, and in flight.
    const wantWing = flying || boost || Math.abs(speed) > 38 || (braking && Math.abs(speed) > 15) ? 1 : 0;
    deploy += (wantWing - deploy) * ease(3.5);
    wing.setDeploy(deploy);

    thrust += ((flying ? 1 : 0) - thrust) * ease(6);
    contact.material.opacity = CONTACT_SHADOW * (1 - thrust);
    contact.visible = thrust < 0.98;
    hoverFlame.uniforms.uPower.value = thrust;
    hovers.forEach((f, i) => {
      f.visible = thrust > 0.02;
      f.scale.set(1, (0.75 + Math.sin(time * 38 + i * 1.7) * 0.18) * thrust, 1);
    });
    const push = Math.max(thrust * 0.45, boost ? 1 : 0) * Math.min(1, Math.abs(speed) / 60 + 0.25);
    mainFlame.uniforms.uPower.value = push;
    mains.forEach((f, i) => {
      f.visible = push > 0.02;
      f.scale.set(1, 1, (0.7 + Math.sin(time * 44 + i) * 0.2) * (0.5 + push));
    });

    paint.uniforms.uThrust.value = push;
    paint.uniforms.uHead.value = 1.8 + night * 3.4;
    paint.uniforms.uTail.value = (braking ? 5.5 : 2.6) + night * 1.2;
    headGlow.material.opacity = 0.2 + night * 0.8;
    tailGlow.material.opacity = (braking ? 1 : 0.5) * (0.45 + night * 0.55);
    beam.intensity = night * 130;
    volumes.group.visible = night > 0.02;
    volumes.material.uniforms.uPower.value = night * 0.75;
    volumes.material.uniforms.uTime.value = time;
  }

  return { root, update, setDoor };
}
