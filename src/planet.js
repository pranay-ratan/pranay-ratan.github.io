// The planet: ground sphere, camera-centred sky dome, atmosphere halo, cloud layer, plus the lighting
// rig for local objects (car, buildings) and the sky reflection map baked for the car's paint.
import * as THREE from 'three';
import { PLANET_RADIUS, latLonToVec } from './geo.js';
import { GROUND_SHADER, SKY_SHADER, HALO_SHADER, CLOUD_SHADER } from './shaders.js';

// Fixed sun: golden hour over Metro Vancouver, night in North Bay, morning in Navi Mumbai.
export const SUN_DIRECTION = Object.freeze(latLonToVec(8, 155));
const MOON_DIRECTION = latLonToVec(20, -60);
const HALO_RADIUS = PLANET_RADIUS * 1.055;
const CLOUD_ALTITUDE = 85;
const SHADOW_RANGE = 90;
const ENV_REBAKE_ANGLE = 0.07; // radians of travel before the car's reflections are re-baked
const ENV_REBAKE_INTERVAL = 0.3;
const MOONLIGHT = new THREE.Color(0.55, 0.68, 1);

const smoothstep = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/**
 * @param {THREE.Scene} scene
 * @param {THREE.WebGLRenderer} renderer
 * @param {{ landTexture: THREE.Texture, hubs: Array<{p:number[], radius:number}>, lowDetail: boolean }} options
 */
export function createPlanet(scene, renderer, { landTexture, hubs, lowDetail }) {
  const sun = new THREE.Vector3(...SUN_DIRECTION);
  const moon = new THREE.Vector3(...MOON_DIRECTION);

  const groundMaterial = new THREE.ShaderMaterial({
    ...GROUND_SHADER,
    defines: { HUB_COUNT: hubs.length },
    uniforms: {
      tLand: { value: landTexture },
      uSun: { value: sun },
      uTime: { value: 0 },
      uHaze: { value: 0.002 },
      uRim: { value: 0 },
      uHubs: { value: hubs.map((h) => new THREE.Vector4(h.p[0], h.p[1], h.p[2], h.radius)) },
      uCarPos: { value: new THREE.Vector3() },
      uCarFwd: { value: new THREE.Vector3(0, 0, 1) },
      uHeadlight: { value: 0 },
    },
  });
  const segments = lowDetail ? 256 : 400;
  const ground = new THREE.Mesh(new THREE.SphereGeometry(PLANET_RADIUS, segments, segments / 2), groundMaterial);

  const skyUniforms = () => ({
    uUp: { value: new THREE.Vector3(0, 1, 0) },
    uSun: { value: sun },
    uMoon: { value: moon },
    uAlt: { value: 0 },
    uTime: { value: 0 },
    uEnv: { value: 0 },
  });
  const skyMaterial = new THREE.ShaderMaterial({
    ...SKY_SHADER, uniforms: skyUniforms(), side: THREE.BackSide, depthTest: false, depthWrite: false,
  });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 24), skyMaterial);
  sky.frustumCulled = false;
  sky.renderOrder = -100;

  const haloMaterial = new THREE.ShaderMaterial({
    ...HALO_SHADER,
    uniforms: { uSun: { value: sun }, uFade: { value: 0 }, uLimb: { value: Math.sqrt(1 - (PLANET_RADIUS / HALO_RADIUS) ** 2) } },
    side: THREE.BackSide, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
  });
  const halo = new THREE.Mesh(new THREE.SphereGeometry(HALO_RADIUS, 96, 48), haloMaterial);
  halo.renderOrder = 30;

  const cloudMaterial = new THREE.ShaderMaterial({
    ...CLOUD_SHADER,
    uniforms: { uSun: { value: sun }, uTime: { value: 0 } },
    side: THREE.DoubleSide, transparent: true, depthWrite: false,
  });
  const clouds = new THREE.Mesh(new THREE.SphereGeometry(PLANET_RADIUS + CLOUD_ALTITUDE, 96, 48), cloudMaterial);
  clouds.renderOrder = 20;
  scene.add(sky, ground, clouds, halo);

  // Lighting for regular materials. One shadow-casting key light stands in for the sun by day and the
  // moon by night; the hemisphere light is re-aimed along the local "up" every frame.
  const key = new THREE.DirectionalLight(0xffffff, 1);
  key.castShadow = !lowDetail;
  key.shadow.mapSize.set(2048, 2048);
  key.shadow.bias = -0.0004;
  key.shadow.normalBias = 0.04;
  Object.assign(key.shadow.camera, { left: -SHADOW_RANGE, right: SHADOW_RANGE, top: SHADOW_RANGE, bottom: -SHADOW_RANGE, near: 10, far: 700 });
  const hemi = new THREE.HemisphereLight(0xffffff, 0x000000, 1);
  scene.add(key, key.target, hemi);

  // A cap of the sphere under the car that only shows shadows (the ground shader is custom-lit).
  const capAngle = 150 / PLANET_RADIUS;
  const shadowCatcher = new THREE.Mesh(
    new THREE.SphereGeometry(PLANET_RADIUS + 0.06, 48, 24, 0, Math.PI * 2, 0, capAngle),
    new THREE.ShadowMaterial({ opacity: 0.5, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 }),
  );
  shadowCatcher.receiveShadow = true;
  shadowCatcher.renderOrder = 5;
  scene.add(shadowCatcher);

  // Reflection map: the same sky shader rendered into a small cube map around the car.
  const haze = new THREE.FogExp2(0x000000, 0);
  scene.fog = haze;
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();
  const envMaterial = new THREE.ShaderMaterial({ ...SKY_SHADER, uniforms: skyUniforms(), side: THREE.BackSide, depthTest: false, depthWrite: false });
  envMaterial.uniforms.uEnv.value = 1;
  const envDome = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 16), envMaterial);
  envDome.frustumCulled = false;
  envScene.add(envDome);
  let envTarget = null;
  let envUp = new THREE.Vector3(0, 0, 0);
  let envAlt = -1;
  let envClock = ENV_REBAKE_INTERVAL;

  function bakeEnvironment(up, alt) {
    envMaterial.uniforms.uUp.value.copy(up);
    envMaterial.uniforms.uAlt.value = alt;
    const next = pmrem.fromScene(envScene, 0, 0.1, 10);
    scene.environment = next.texture;
    if (envTarget) envTarget.dispose();
    envTarget = next;
    envUp = up.clone();
    envAlt = alt;
  }

  const up = new THREE.Vector3();
  const keyDir = new THREE.Vector3();
  const moonDir = new THREE.Vector3();
  const state = { night: 0, day: 1, sunElevation: 0 };

  /**
   * Per-frame update.
   * @param {{ carPos: THREE.Vector3, carUp: THREE.Vector3, carFwd: THREE.Vector3, camera: THREE.Camera,
   *           cameraAltitude: number, time: number, dt: number, headlight: number }} f
   * @returns {{ night:number, day:number, sunElevation:number }} lighting state at the car
   */
  function update({ carPos, carUp, carFwd, camera, cameraAltitude, time, dt, headlight }) {
    up.copy(camera.position).normalize();
    const sunElevation = carUp.dot(sun);
    const day = smoothstep(-0.12, 0.2, sunElevation);
    const twilight = smoothstep(-0.3, 0, sunElevation) * (1 - smoothstep(0.05, 0.45, sunElevation));
    state.sunElevation = sunElevation;
    state.day = day;
    state.night = 1 - smoothstep(-0.2, 0.12, sunElevation);

    // Key light: the sun while it is up, sliding to a high cool "moon" as it sets.
    moonDir.copy(carUp).multiplyScalar(0.85).addScaledVector(sun, -0.35).normalize();
    const sunWeight = smoothstep(-0.02, 0.1, sunElevation);
    keyDir.copy(moonDir).lerp(sun, sunWeight).normalize();
    const warm = smoothstep(0.02, 0.4, sunElevation);
    key.color.setRGB(1, 0.5 + 0.45 * warm, 0.24 + 0.64 * warm).lerp(MOONLIGHT, 1 - sunWeight);
    key.intensity = 0.35 + sunWeight * (1.6 + 1.6 * warm);
    key.position.copy(carPos).addScaledVector(keyDir, 320);
    key.target.position.copy(carPos);
    hemi.position.copy(carUp);
    hemi.color.setRGB(0.075 + 0.38 * day + 0.25 * twilight, 0.11 + 0.49 * day + 0.12 * twilight, 0.22 + 0.66 * day + 0.1 * twilight);
    // Aerial haze gives distance between near and far objects; it thins out as the camera climbs.
    haze.color.setRGB(0.012 + 0.4 * day + 0.34 * twilight, 0.02 + 0.52 * day + 0.12 * twilight, 0.05 + 0.68 * day + 0.08 * twilight);
    haze.density = 0.0042 / (1 + cameraAltitude * 0.035);
    hemi.groundColor.setRGB(0.01 + 0.1 * day, 0.012 + 0.1 * day, 0.016 + 0.08 * day);
    hemi.intensity = 0.9;

    const nearGround = 1 - smoothstep(180, 420, cameraAltitude);
    shadowCatcher.visible = nearGround > 0.01 && key.castShadow;
    shadowCatcher.material.opacity = 0.5 * nearGround * (0.35 + 0.65 * sunWeight);
    shadowCatcher.quaternion.setFromUnitVectors(THREE.Object3D.DEFAULT_UP, carUp);

    groundMaterial.uniforms.uTime.value = time;
    groundMaterial.uniforms.uHaze.value = 0.0032 / (1 + cameraAltitude * 0.06);
    groundMaterial.uniforms.uRim.value = smoothstep(60, 500, cameraAltitude);
    groundMaterial.uniforms.uCarPos.value.copy(carPos).addScaledVector(carUp, 0.7);
    groundMaterial.uniforms.uCarFwd.value.copy(carFwd).addScaledVector(carUp, -0.12).normalize();
    groundMaterial.uniforms.uHeadlight.value = headlight;
    skyMaterial.uniforms.uUp.value.copy(up);
    skyMaterial.uniforms.uAlt.value = cameraAltitude;
    skyMaterial.uniforms.uTime.value = time;
    cloudMaterial.uniforms.uTime.value = time;
    haloMaterial.uniforms.uFade.value = smoothstep(120, 520, cameraAltitude);

    envClock += dt;
    const moved = envUp.angleTo(carUp) > ENV_REBAKE_ANGLE || Math.abs(envAlt - cameraAltitude) > 40 + envAlt * 0.3;
    if (envAlt < 0 || (moved && envClock > ENV_REBAKE_INTERVAL)) {
      envClock = 0;
      bakeEnvironment(carUp, cameraAltitude);
    }
    return state;
  }

  return { update };
}
