import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { CSS2DRenderer } from 'three/addons/renderers/CSS2DRenderer.js';

import { PROFILE, CATEGORIES, HUBS, LANDMARKS, SKILLS, TOUR_STOPS } from './data.js';
import { PLANET_RADIUS, latLonToVec, vecToLatLon, headingVec, chartFrame, arcDistance } from './geo.js';
import { createCarState, stepCar, groundUnder, resolveCollisions, nearestLandmark, autopilotDriveInput, clearRoofs } from './physics.js';
import { loadLandRings, buildEarthData } from './earth.js';
import { startTour, stepTour, skipStop, tourView } from './tour.js';
import { timed, bootPhases } from './boot.js';
import { createReflections } from './reflections.js';
import { createGrade } from './grade.js';
import { createPlanet, SUN_DIRECTION } from './planet.js';
import { buildDistricts } from './districts.js';
import { buildLandmarks } from './landmarks.js';
import { createRoadster } from './car.js';
import { createDriver, playBoarding, seatDriver, boardingCamera } from './driver.js';
import { createControls, tiltSupported } from './controls.js';
import { createHud, buildResume } from './hud.js';

const CARD_RANGE = 30;
const CARD_MAX_ALTITUDE = 8;
const MAX_DT = 0.05;
const AUTOPILOT_HOP_SECONDS = 1.6;
const HOP_CEILING = 110; // just above the tallest tower
const HOVER_HEIGHT = 1;
const ROAD_CLEARANCE = 0.04;
const ALTITUDE_SCALE_UNIT = 260; // the car is drawn larger the higher it flies, so it never becomes a speck
// Parked on the forecourt of the SFU campus (campus.js), nose to the mountains, so the boarding shot has the
// evening sun on the driver's side, the Academic Quadrangle behind it and clear ground all round the door.
const START_SPOT = Object.freeze({ hub: 'vancouver', at: [23.5, 74], bearing: 0 });
const CHASE_SHOT = Object.freeze({ pos: [0, 3.4, -9.5], look: [0, 1.2, 6], fov: 60 }); // the driving camera at rest, where the boarding shot ends
const DRIVER_WAIT_MS = 2500; // how long the boarding scene waits for the driver's model to arrive
const BOARDING_SKIP_AFTER = 0.6; // seconds before a key press may skip the boarding scene
const INTRO = Object.freeze({ lat: 40, lon: -133, bearing: 50, altitude: 1150 });
const HERO_SHIFT = 0.23; // on wide screens the start screen frames the car this far right of centre, clear of the text
const TOUR_ORBIT_RATE = 0.075; // radians a second the camera drifts round a parked car during the tour
const TARGET_FRAME_MS = 1000 / 50;
const REFLECTION_MIN_RATIO = 0.95; // below this render scale the machine is struggling: drop reflections first
const RESTORE_FRAME_MS = 18.5; // just above a 60 Hz display's 16.7 ms, so quality can come back

const $ = (id) => document.getElementById(id);
const isTouch = window.matchMedia('(pointer: coarse)').matches;

function webglAvailable() {
  try {
    const c = document.createElement('canvas');
    return Boolean(window.WebGL2RenderingContext && c.getContext('webgl2'));
  } catch {
    return false;
  }
}

function openResume() { document.body.classList.add('show-resume'); $('resume').scrollTop = 0; }
function closeResume() { document.body.classList.remove('show-resume'); }

function setupStaticUi() {
  buildResume($('resume-body'), { landmarks: LANDMARKS, categories: CATEGORIES, profile: PROFILE, skills: SKILLS });
  $('open-resume').addEventListener('click', openResume);
  $('intro-resume').addEventListener('click', openResume);
  $('close-resume').addEventListener('click', closeResume);
  if (location.hash === '#resume') openResume();
}

/** Resolve hubs and landmarks to positions on the planet. */
function placeWorld() {
  const hubs = HUBS.map((hub) => ({
    ...hub,
    p: latLonToVec(hub.lat, hub.lon),
    stops: LANDMARKS.filter((lm) => lm.hub === hub.id).length,
  }));
  const landmarks = LANDMARKS.map((lm) => {
    const hub = hubs.find((h) => h.id === lm.hub);
    return { ...lm, p: chartFrame(hub.p, lm.at[0], lm.at[1]).position };
  });
  return { hubs, landmarks };
}

function createRenderer() {
  const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, isTouch ? 1.5 : 1.75));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.shadowMap.enabled = !isTouch;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  $('stage').append(renderer.domElement);
  return renderer;
}

/** Lowers the render resolution if the device cannot hold a smooth frame rate, and restores it if it can. */
function createResolutionGovernor(renderer, composer) {
  const max = renderer.getPixelRatio();
  let ratio = max;
  let total = 0;
  let frames = 0;
  return (dtMs) => {
    total += Math.min(dtMs, 100); // ignore one-off stalls (shader compile, returning to a background tab)
    frames += 1;
    if (frames < 90) return ratio;
    const average = total / frames;
    total = 0;
    frames = 0;
    const next = average > TARGET_FRAME_MS * 1.25 ? Math.max(0.6, ratio - 0.2) : average < RESTORE_FRAME_MS ? Math.min(max, ratio + 0.1) : ratio;
    if (next === ratio) return ratio;
    ratio = next;
    renderer.setPixelRatio(ratio);
    composer.setPixelRatio(ratio);
    return ratio;
  };
}

async function startGame() {
  if (!webglAvailable()) {
    document.body.classList.add('no-webgl');
    openResume();
    return;
  }
  const { hubs, landmarks } = placeWorld();
  const renderer = createRenderer();
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x000000);
  const camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.5, 40000);
  const labels = new CSS2DRenderer();
  labels.setSize(window.innerWidth, window.innerHeight);
  labels.domElement.className = 'labels';
  labels.domElement.style.transition = 'opacity 0.5s';
  $('stage').append(labels.domElement);

  // Effects render off screen, where the canvas's own anti-aliasing does not apply: multisample the target instead.
  const composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType }));
  composer.renderTarget2.samples = isTouch ? 2 : 4; // the buffer the scene pass draws into; the full-screen passes need none
  composer.setPixelRatio(renderer.getPixelRatio());
  composer.setSize(window.innerWidth, window.innerHeight);
  const grade = createGrade({ reducedMotion: window.matchMedia('(prefers-reduced-motion: reduce)').matches });
  composer.addPass(new RenderPass(scene, camera));
  const bloom = new UnrealBloomPass(new THREE.Vector2(window.innerWidth / 2, window.innerHeight / 2), 0.42, 0.55, 0.95);
  // Bloom smears one invalid pixel across the whole picture, so drop any before they reach it.
  // Capping the rest keeps a sharp sun glint from swelling into a square flare.
  bloom.materialHighPassFilter.fragmentShader = bloom.materialHighPassFilter.fragmentShader.replace(
    'vec4 texel = texture2D( tDiffuse, vUv );',
    'vec4 texel = texture2D( tDiffuse, vUv ); if (any(isnan(texel)) || any(isinf(texel))) texel = vec4(0.0); texel = min(texel, vec4(5.0));',
  );
  composer.addPass(bloom);
  composer.addPass(new OutputPass());
  composer.addPass(grade.pass);
  const govern = createResolutionGovernor(renderer, composer);
  const reflections = isTouch ? null : createReflections(renderer, scene);

  const rings = await timed('Fetch and decode coastlines', loadLandRings);
  const earth = timed('Paint the globe', () => buildEarthData(rings, { width: isTouch ? 1024 : 2048 }));
  // Without coastline data the planet is all ocean; still let the hubs stand as built-up islands.
  const isLand = rings.length ? earth.isLand : () => true;

  const planet = timed('Planet and sky', () => createPlanet(scene, renderer, { landTexture: earth.texture, hubs, lowDetail: isTouch }));
  const districts = timed('Plan and build five cities', () => buildDistricts(scene, hubs, landmarks, isLand));
  const beacons = buildLandmarks(scene, landmarks, hubs, CATEGORIES);
  const roadster = timed('Loft the car body', createRoadster);
  scene.add(roadster.root);
  const driver = createDriver();
  seatDriver(driver);
  roadster.root.add(driver.group);

  const introP = latLonToVec(INTRO.lat, INTRO.lon);
  let car = { ...createCarState(introP, headingVec(introP, INTRO.bearing)), alt: INTRO.altitude, flying: true };
  let mode = 'intro';
  let autopilotTarget = null;
  let menuOpen = false;
  let tour = null;
  let tourRequested = false;
  let orbit = 0;

  const toggleMenu = (open = !menuOpen) => {
    menuOpen = open;
    document.body.classList.toggle('show-menu', open);
  };

  const hud = createHud({
    landmarks, hubs, categories: CATEGORIES, miniRings: earth.miniRings,
    onNavigate: (id) => {
      endTour();
      autopilotTarget = id;
      toggleMenu(false);
    },
  });

  const controls = createControls(
    {
      joystick: $('joystick'), knob: $('knob'), fly: $('btn-fly'), up: $('btn-up'), down: $('btn-down'), boost: $('btn-boost'),
      tilt: {
        hud: $('tilt-yoke'), gas: $('tilt-gas'), brake: $('tilt-brake'), recenter: $('tilt-recenter'), exit: $('tilt-exit'),
        angle: $('tilt-angle'), hint: $('tilt-hint'),
      },
      remote: {
        qr: $('pair-qr'), code: $('pair-code'), link: $('pair-link'), status: $('pair-status'), retry: $('pair-retry'),
        cancel: $('pair-cancel'), wheel: $('remote-wheel'), angle: $('remote-angle'),
      },
      toast: $('toast'),
    },
    {
      isPaused: () => document.body.classList.contains('show-resume') || document.body.classList.contains('show-pair') || menuOpen,
      onAction(code) {
        if (code === 'Escape') { closeResume(); toggleMenu(false); autopilotTarget = null; endTour(); }
        if (code === 'KeyT' && !document.body.matches('.show-resume, .show-pair')) { requestTour(); return; }
        if (mode === 'intro' && code === 'Enter' && !document.body.matches('.show-resume, .show-pair')) beginDrive();
        else if (mode === 'boarding' && code === 'Enter' && boardingTime > BOARDING_SKIP_AFTER) finishBoarding();
        if (mode !== 'drive') return;
        if (code === 'KeyM') toggleMenu();
        if (code === 'KeyR') openResume();
        if (code === 'KeyX') toggleXray();
        if (code === 'KeyN' && tour) setTour(skipStop(tour));
      },
    },
  );

  /** Adopt a new tour state: head for its stop, and keep the tour bar in step. */
  function setTour(next) {
    const moved = next && (next.index !== tour?.index || next.phase !== tour?.phase);
    tour = next?.phase === 'done' ? null : next;
    document.body.classList.toggle('is-touring', Boolean(tour));
    if (!tour) return;
    const view = tourView(tour);
    $('tour-fill').style.transform = `scaleX(${view.progress})`;
    if (!moved) return;
    const stop = landmarks.find((l) => l.id === tour.stops[tour.index]);
    if (tour.phase === 'travel') autopilotTarget = stop.id;
    $('tour-count').textContent = `${view.number} / ${view.total}`;
    $('tour-name').textContent = `${tour.phase === 'travel' ? 'Next: ' : ''}${['experience', 'community'].includes(stop.category) ? stop.org : stop.title}`;
    $('tour-next').textContent = view.last ? 'Finish' : 'Next';
  }

  function endTour() {
    if (tour?.phase === 'travel') autopilotTarget = null;
    setTour(null);
  }

  /** Start the tour now, or straight after the boarding scene when asked for from the start screen. */
  function requestTour() {
    toggleMenu(false);
    if (mode === 'drive') { setTour(startTour(TOUR_STOPS)); return; }
    tourRequested = true;
    beginDrive();
  }

  let xray = null;
  let xrayWanted = false;

  /** X-ray mode is fetched the first time it is opened. */
  async function toggleXray() {
    xrayWanted = !xrayWanted;
    document.body.classList.toggle('show-xray', xrayWanted);
    if (!xrayWanted) { xray?.dispose(); xray = null; return; }
    try {
      const { createXray } = await import('./xray.js');
      if (!xrayWanted || xray) return;
      xray = createXray({ renderer, scene, camera, root: $('xray'), divider: $('xray-cut'), districts: districts.colliders, boot: bootPhases(), onClose: toggleXray });
    } catch (error) {
      console.error('X-ray mode could not load.', error);
      xrayWanted = false;
      document.body.classList.remove('show-xray');
    }
  }
  $('open-xray').addEventListener('click', toggleXray);

  let boardingRequested = false;
  let boardingTime = 0;
  let boardingFov = CHASE_SHOT.fov;
  let boardingFrozenAt = null; // set from the debug hook to hold the scene at one moment

  /** Cut from orbit to the car parked in Burnaby, where Pranay walks up and gets in. */
  async function beginDrive() {
    if (mode !== 'intro' || boardingRequested) return;
    boardingRequested = true;
    await Promise.race([driver.ready, new Promise((resolve) => { setTimeout(resolve, DRIVER_WAIT_MS); })]);
    if (mode !== 'intro') return;
    const hub = hubs.find((h) => h.id === START_SPOT.hub);
    const spot = chartFrame(hub.p, START_SPOT.at[0], START_SPOT.at[1]).position;
    car = createCarState(spot, headingVec(spot, START_SPOT.bearing));
    camFwd.set(...car.f);
    mode = 'boarding';
    boardingTime = 0;
    firstFrame = true;
    labels.domElement.style.opacity = '0'; // no floating beacon tags over the shot
    document.body.classList.add('is-boarding', 'is-cut');
    setTimeout(() => document.body.classList.remove('is-cut'), 150);
  }

  function finishBoarding() {
    mode = 'drive';
    roadster.setDoor(0);
    seatDriver(driver);
    labels.domElement.style.opacity = '';
    document.body.classList.remove('is-boarding');
    document.body.classList.add('is-driving');
    controls.setEnabled(true);
    if (tourRequested) { tourRequested = false; requestTour(); }
  }
  ['start-tour', 'open-tour'].forEach((id) => $(id).addEventListener('click', requestTour));
  $('tour-next').addEventListener('click', () => { if (tour) setTour(skipStop(tour)); });
  $('tour-end').addEventListener('click', endTour);
  $('start').addEventListener('click', beginDrive);
  // Experimental: a phone as the steering wheel. On a phone that means tilting this device; on a
  // desktop it pairs a phone (which opens remote.html) and the drive starts when the phone connects.
  const tiltHere = tiltSupported();
  if (tiltHere) $('start-tilt-label').textContent = 'Tilt to drive';
  $('start-tilt').addEventListener('click', () => {
    if (!tiltHere) { controls.pairPhone(beginDrive); return; }
    controls.startTilt();
    beginDrive();
  });
  $('open-menu').addEventListener('click', () => toggleMenu());
  $('close-menu').addEventListener('click', () => toggleMenu(false));

  function autopilotDrive(state) {
    const target = landmarks.find((l) => l.id === autopilotTarget);
    const ap = autopilotDriveInput(state, target.p);
    if (ap.arrived) autopilotTarget = null;
    return clearRoofs(state, ap, districts.colliders);
  }

  const sun = new THREE.Vector3(...SUN_DIRECTION);
  const up = new THREE.Vector3();
  const fwd = new THREE.Vector3();
  const left = new THREE.Vector3();
  const carPos = new THREE.Vector3();
  const camFwd = new THREE.Vector3(...car.f);
  const camPos = new THREE.Vector3();
  const lookAt = new THREE.Vector3();
  const basis = new THREE.Matrix4();
  const clock = new THREE.Clock();
  let firstFrame = true;
  let hopTime = 0;
  let booting = true;
  let nightLevel = 0;

  function updateCamera(dt, time, scale) {
    let desired;
    if (mode === 'boarding') {
      // An orbit round the driver's side while he gets in, ending on the driving camera.
      const shot = boardingCamera(boardingTime, camera.aspect, CHASE_SHOT);
      const place = ([x, y, z]) => carPos.clone().addScaledVector(left, x).addScaledVector(up, y).addScaledVector(fwd, z);
      desired = place(shot.pos);
      lookAt.copy(place(shot.look));
      boardingFov = shot.fov;
    } else if (mode === 'intro') {
      // Drift to and fro on the sunlit side of the car.
      const sunSide = Math.atan2(sun.dot(fwd), sun.dot(left));
      const a = sunSide + 0.95 + Math.sin(time * 0.16) * 0.4;
      desired = carPos.clone().addScaledVector(left, Math.cos(a) * 10.6 * scale).addScaledVector(fwd, Math.sin(a) * 10.6 * scale).addScaledVector(up, 6.6 * scale);
      lookAt.copy(carPos).addScaledVector(up, -0.5 * scale);
    } else {
      // Smooth only the camera's heading, so it stays locked behind the car at any speed.
      camFwd.lerp(fwd, 1 - Math.exp(-dt * 4));
      camFwd.addScaledVector(up, -camFwd.dot(up)).normalize();
      const back = 9.5 * scale + Math.min(8, Math.abs(car.speed) * 0.03);
      // On the tour the camera drifts round the parked car, and settles behind it again to leave.
      orbit = tour?.phase === 'dwell' ? orbit + dt * TOUR_ORBIT_RATE : orbit * Math.exp(-dt * 1.8);
      const ahead = Math.max(0, 1 - Math.abs(orbit) * 2.2);
      const viewDir = camFwd.clone().applyAxisAngle(up, orbit);
      desired = carPos.clone().addScaledVector(viewDir, -back).addScaledVector(up, 3.4 * scale + car.alt * 0.035);
      lookAt.copy(carPos).addScaledVector(fwd, 6 * scale * ahead).addScaledVector(up, 1.2 * scale - car.alt * 0.06);
    }
    if (firstFrame || mode === 'boarding') camPos.copy(desired); // the boarding shot is already a smooth path
    camPos.lerp(desired, 1 - Math.exp(-dt * (mode === 'intro' ? 2 : 12)));
    if (camPos.length() < PLANET_RADIUS + 1) camPos.setLength(PLANET_RADIUS + 1);
    camera.position.copy(camPos);
    camera.up.copy(up);
    camera.lookAt(lookAt);
    camera.near = 0.4 * scale;
    const fov = 60 + Math.min(14, (Math.abs(car.speed) / (1 + car.alt / 60)) * 0.16);
    camera.fov = mode === 'boarding' ? boardingFov : camera.fov + (fov - camera.fov) * 0.1;
    if (mode === 'intro' && camera.aspect > 1.2) camera.setViewOffset(window.innerWidth, window.innerHeight, -window.innerWidth * HERO_SHIFT, 0, window.innerWidth, window.innerHeight);
    else if (camera.view?.enabled) camera.clearViewOffset();
    camera.updateProjectionMatrix();
  }

  /** Compile every material in the background while the start screen is up, so no city stutters on first sight. */
  function warmUp() {
    renderer.setRenderTarget(composer.renderTarget2); // programs depend on where they draw to
    renderer.compileAsync(scene, camera).catch((error) => console.warn('Shader warm-up was skipped.', error));
    renderer.setRenderTarget(null);
  }

  renderer.info.autoReset = false; // count every pass of a frame, not just the last

  function frame() {
    const frameStart = performance.now();
    renderer.info.reset();
    const rawDt = clock.getDelta();
    const dt = Math.min(rawDt, MAX_DT);
    const time = clock.elapsedTime;
    const renderScale = govern(rawDt * 1000);

    const { lat, lon } = vecToLatLon(car.p);
    const overLand = isLand(lat, lon);
    if (controls.isManual()) { autopilotTarget = null; endTour(); }
    const manual = controls.read();
    const idle = { throttle: 0, steer: 0, boost: false, up: false, down: false, flyToggle: false };
    const planned = mode !== 'drive' ? idle : autopilotTarget ? autopilotDrive(car) : manual;
    // If the autopilot runs into a building or monument, it pops up and flies over instead of pushing at it.
    hopTime = Math.max(0, hopTime - dt);
    const input = autopilotTarget && hopTime > 0 && car.alt < HOP_CEILING
      ? { ...planned, throttle: 0.5, accel: undefined, climb: 1, up: true, down: false, flyToggle: !car.flying }
      : planned;
    if (mode === 'drive') {
      const stepped = stepCar(car, input, dt, { floor: Math.max(overLand ? 0 : HOVER_HEIGHT, groundUnder(car.p, districts.colliders)) });
      // Hubs can overlap (Seattle sits inside Metro Vancouver's region), so check every district.
      car = districts.colliders.reduce((state, district) => resolveCollisions(state, district), stepped);
      if (autopilotTarget && car !== stepped) hopTime = AUTOPILOT_HOP_SECONDS;
    }
    if (mode === 'boarding') {
      boardingTime = boardingFrozenAt ?? boardingTime + dt;
      if (playBoarding(driver, roadster.setDoor, boardingTime)) finishBoarding();
    }
    if (tour && mode === 'drive') {
      const paused = menuOpen || document.body.classList.contains('show-resume');
      const next = stepTour(tour, { dt, arrived: !autopilotTarget, paused });
      if (next !== tour) setTour(next);
    }
    const hovering = !overLand && !car.flying && car.alt <= HOVER_HEIGHT + 0.3;
    const active = mode === 'drive' && car.alt < CARD_MAX_ALTITUDE ? nearestLandmark(car.p, landmarks, CARD_RANGE) : null;
    hud.showCard(active);

    const scale = 1 + Math.min(car.alt, 1400) / ALTITUDE_SCALE_UNIT;
    up.set(...car.p);
    fwd.set(...car.f);
    left.crossVectors(up, fwd);
    carPos.copy(up).multiplyScalar(PLANET_RADIUS + car.alt + ROAD_CLEARANCE);
    basis.makeBasis(left, up, fwd);
    roadster.root.quaternion.setFromRotationMatrix(basis);
    roadster.root.position.copy(carPos);
    roadster.root.scale.setScalar(scale);

    updateCamera(dt, time, scale);
    const cameraAltitude = camera.position.length() - PLANET_RADIUS;
    const lighting = planet.update({
      carPos, carUp: up, carFwd: fwd, camera, cameraAltitude, time, dt,
      headlight: nightLevel * (car.alt < 30 ? 1 - Math.min(1, car.alt / 30) : 0),
    });
    nightLevel = lighting.night;
    districts.setNight(lighting.night);
    districts.update(time, car, carPos);
    const city = hubs.filter((h) => arcDistance(car.p, h.p) < h.radius + 60).sort((a, b) => a.radius - b.radius)[0] ?? null;
    if (reflections) {
      const strength = city && mode !== 'intro' && renderScale > REFLECTION_MIN_RATIO && !window.portfolioDebug?.off.reflections ? 1 - THREE.MathUtils.smoothstep(car.alt, 16, 38) : 0;
      reflections.render(camera, up.clone().multiplyScalar(PLANET_RADIUS + ROAD_CLEARANCE), up, strength);
    }
    renderer.toneMappingExposure = 1 + lighting.night * 0.45;
    roadster.update({
      speed: car.speed, steer: input.steer, flying: car.flying || hovering || mode === 'intro',
      boost: input.boost && input.throttle > 0, braking: input.throttle < 0 && car.speed > 1, night: lighting.night, dt,
    });
    beacons.update(time, car.p, camera, active?.id ?? null);
    hud.update(car, { activeId: active?.id ?? null, autopilotTarget, hovering, overLand });

    grade.update({ time, dt, speed: car.speed, alt: car.alt, boost: input.boost && input.throttle > 0, night: lighting.night, aspect: camera.aspect, city: city?.id ?? null, camera, sun, daylight: lighting.day });
    if (booting) timed('First frame, shaders included', () => composer.render());
    else composer.render();
    if (booting) {
      warmUp();
      driver.ready.then((loaded) => { if (loaded) warmUp(); });
    }
    booting = false;
    labels.render(scene, camera);
    if (xray && mode === 'drive') {
      const info = { calls: renderer.info.render.calls, triangles: renderer.info.render.triangles, programs: renderer.info.programs.length };
      const target = landmarks.find((l) => l.id === autopilotTarget);
      xray.update({ car, target: target?.p ?? null, targetName: target?.title ?? '', dt: rawDt, workMs: performance.now() - frameStart, info });
    }
    if (firstFrame) {
      firstFrame = false;
      document.body.classList.add('is-ready');
    }
  }

  window.addEventListener('resize', () => {
    const w = window.innerWidth;
    const h = window.innerHeight;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h);
    composer.setSize(w, h);
    labels.setSize(w, h);
  });

  if (new URLSearchParams(location.search).has('debug')) {
    // Developer hook for inspecting and positioning the car from the console.
    window.portfolioDebug = {
      boot: bootPhases,
      off: {}, // { reflections: true } skips that pass, to measure its cost
      scene,
      get car() { return car; },
      teleport(latDeg, lonDeg, alt = 0, bearing = 0) {
        const p = latLonToVec(latDeg, lonDeg);
        car = { ...createCarState(p, headingVec(p, bearing)), alt, flying: alt > 0 };
        if (mode === 'boarding') finishBoarding();
        mode = 'drive';
        autopilotTarget = null;
        firstFrame = true; // snap the camera instead of flying it across the planet
        camFwd.set(...car.f);
        document.body.classList.add('is-driving');
        controls.setEnabled(true);
      },
      /** Hold the boarding scene at `seconds` (null lets it run on). */
      board(seconds) { boardingFrozenAt = seconds; if (mode === 'intro') beginDrive(); },
      goto(id) { if (mode === 'boarding') finishBoarding(); mode = 'drive'; document.body.classList.add('is-driving'); controls.setEnabled(true); autopilotTarget = id; },
    };
  }

  renderer.setAnimationLoop(frame);
  if (location.hash === '#tour') requestTour(); // a link that starts the tour by itself
  // Safety net: never leave the loading screen up if the first frame is delayed (e.g. a background tab).
  setTimeout(() => document.body.classList.add('is-ready'), 1500);
}

setupStaticUi();
startGame().catch((error) => {
  // If anything in the 3D scene fails, the visitor still gets the full resume.
  console.error('3D scene failed to start; showing resume instead.', error);
  document.body.classList.add('no-webgl');
  openResume();
});
