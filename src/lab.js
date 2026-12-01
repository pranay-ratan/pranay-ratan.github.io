// Developer page: renders the roadster in a neutral studio from several fixed angles in one frame.
// Open lab.html. Add ?view=N to fill the window with a single view, ?fly=1 to show flight mode.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { createRoadster } from './car.js';
import { createDriver, playBoarding } from './driver.js';

const VIEWS = Object.freeze([
  { name: 'side', pos: [11.5, 0.9, 0], look: [0, 0.6, 0] },
  { name: 'front 3/4', pos: [5.6, 1.7, 6.6], look: [0, 0.5, 0.1] },
  { name: 'rear 3/4', pos: [-5.4, 1.9, -6.8], look: [0, 0.5, -0.1] },
  { name: 'top', pos: [0.01, 12, 0], look: [0, 0, 0] },
  { name: 'front', pos: [0, 0.95, 9], look: [0, 0.6, 0] },
  { name: 'rear', pos: [0, 1.0, -9], look: [0, 0.6, 0] },
  { name: 'low front', pos: [3.2, 0.55, 5.2], look: [0, 0.5, 0.6] },
  { name: 'high rear', pos: [-2.8, 3.0, -5.4], look: [0, 0.5, 0] },
  { name: 'driver side', pos: [6.2, 2.0, 4.6], look: [0.7, 0.85, 0] },
]);
const COLUMNS = 3;

const params = new URLSearchParams(location.search);
const single = params.has('view') ? Number(params.get('view')) : null;
const flying = params.get('fly') === '1';
const night = Number(params.get('night') ?? 0);

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
document.body.append(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x2a2d33);
scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.03).texture;

const sun = new THREE.DirectionalLight(0xffffff, 2.2);
sun.position.set(5, 9, 4);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -5, right: 5, top: 5, bottom: -5, near: 1, far: 30 });
scene.add(sun);

const floor = new THREE.Mesh(new THREE.PlaneGeometry(60, 60), new THREE.MeshStandardMaterial({ color: 0x3a3e46, roughness: 0.9 }));
floor.rotation.x = -Math.PI / 2;
floor.receiveShadow = true;
scene.add(floor);

const car = createRoadster();
scene.add(car.root);
if (flying) car.root.position.y = 1.2;
// ?board=SECONDS freezes the boarding scene at that moment (e.g. board=2.4 shows the door up).
const boardAt = params.has('board') ? Number(params.get('board')) : null;
const driver = createDriver();
driver.group.visible = false;
car.root.add(driver.group);

const cameras = VIEWS.map((v) => {
  const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 100);
  camera.position.set(...v.pos);
  camera.lookAt(...v.look);
  return camera;
});

const clock = new THREE.Clock();
function frame() {
  const dt = clock.getDelta();
  if (boardAt !== null) playBoarding(driver, car.setDoor, boardAt);
  car.update({ speed: flying ? 40 : boardAt !== null ? 0 : 6, steer: 0, flying, boost: flying, braking: false, night, dt });
  const w = window.innerWidth;
  const h = window.innerHeight;
  renderer.setSize(w, h, false);
  renderer.domElement.style.width = `${w}px`;
  renderer.domElement.style.height = `${h}px`;
  renderer.setScissorTest(true);
  const list = single === null ? cameras.map((c, i) => [c, i]) : [[cameras[single], 0]];
  const cols = single === null ? COLUMNS : 1;
  const rows = Math.ceil(list.length / cols);
  list.forEach(([camera, i]) => {
    const vw = w / cols;
    const vh = h / rows;
    const x = (i % cols) * vw;
    const y = h - (Math.floor(i / cols) + 1) * vh;
    renderer.setViewport(x, y, vw, vh);
    renderer.setScissor(x, y, vw, vh);
    camera.aspect = vw / vh;
    camera.updateProjectionMatrix();
    renderer.render(scene, camera);
  });
}
renderer.setAnimationLoop(frame);
