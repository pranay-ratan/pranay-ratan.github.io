// Light you can see in the air: soft cones under street lamps and ahead of the headlights. Each cone is
// brightest where you look through the most of it and thins out with distance from its lamp.
import * as THREE from 'three';

function volumeMaterial(color, softness) {
  return new THREE.ShaderMaterial({
    uniforms: { uColor: { value: new THREE.Color(color) }, uPower: { value: 0 }, uTime: { value: 0 } },
    vertexShader: /* glsl */ `
varying vec3 vNormalView;
varying vec3 vToEye;
varying vec3 vWorld;
varying float vAlong;
void main() {
  mat4 model = modelMatrix;
  #ifdef USE_INSTANCING
    model = modelMatrix * instanceMatrix;
  #endif
  vec4 world = model * vec4(position, 1.0);
  vec4 view = viewMatrix * world;
  vNormalView = mat3(viewMatrix) * mat3(model) * normal;
  vToEye = -view.xyz;
  vWorld = world.xyz;
  vAlong = 1.0 - uv.y;
  gl_Position = projectionMatrix * view;
}`,
    fragmentShader: /* glsl */ `
uniform vec3 uColor;
uniform float uPower, uTime;
varying vec3 vNormalView;
varying vec3 vToEye;
varying vec3 vWorld;
varying float vAlong;
void main() {
  float along = clamp(vAlong, 0.0, 1.0);
  // Looking down a beam its walls are edge-on, so keep a floor under the thickness term.
  float through = 0.22 + pow(clamp(abs(dot(normalize(vNormalView), normalize(vToEye))), 0.0, 1.0), ${softness.toFixed(1)});
  float mist = 0.75 + 0.25 * sin(vWorld.x * 0.7 + uTime * 0.6) * sin(vWorld.y * 0.9 - uTime * 0.4) * sin(vWorld.z * 0.8 + uTime * 0.3);
  float fade = (1.0 - along) * (1.0 - along) * smoothstep(0.0, 0.05, along);
  float near = smoothstep(1.0, 7.0, length(vToEye));
  gl_FragColor = vec4(uColor * through * fade * mist * near * uPower, 1.0);
}`,
    transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false,
  });
}

/** A cone whose tip is at the origin and which opens along -Y (uv.y is 1 at the tip). */
const coneGeometry = (radius, length) => new THREE.ConeGeometry(radius, length, 28, 1, true).translate(0, -length / 2, 0);

export function createLampVolumes() {
  return { geometry: coneGeometry(3.6, 6.3), material: volumeMaterial(0xffc98a, 1.6) };
}

/** Two headlight beams in the car's own coordinates (+z ahead). */
export function createHeadlightVolumes() {
  const material = volumeMaterial(0xcfe4ff, 1.2);
  const geometry = coneGeometry(3.4, 24).rotateX(-Math.PI / 2);
  const group = new THREE.Group();
  [-0.62, 0.62].forEach((x) => {
    const beam = new THREE.Mesh(geometry, material);
    beam.position.set(x, 0.62, 2.2);
    beam.rotation.x = 0.035;
    beam.userData.skipMirror = true;
    group.add(beam);
  });
  group.renderOrder = 12;
  return { group, material };
}
