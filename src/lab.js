// Developer page: renders the roadster in a neutral studio from several fixed angles in one frame.
// Open lab.html. Add ?view=N to fill the window with a single view, ?fly=1 to show flight mode,
// ?door=0..1 to lift the driver's door, ?board=SECONDS to freeze the boarding scene at that moment
// (filmed by its own camera unless ?view or ?cam is given), ?board=play to loop it.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { createRoadster } from './car.js';
import { createDriver, playBoarding, boardingCamera, BOARDING_SECONDS } from './driver.js';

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
const boarding = params.has('board');
const single = params.has('cam') ? 0 : params.has('view') ? Number(params.get('view')) : boarding ? 0 : null;
const filmed = boarding && !params.has('cam') && !params.has('view');
const CHASE_SHOT = Object.freeze({ pos: [0, 3.4, -9.5], look: [0, 1.2, 6], fov: 60 });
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
const driver = createDriver();
driver.group.visible = false;
car.root.add(driver.group);

// ?cam=x,y,z&look=x,y,z[&fov=deg] adds a free camera as the single view.
const vec = (key) => params.get(key).split(',').map(Number);
const views = params.has('cam')
  ? [{ name: 'free', pos: vec('cam'), look: params.has('look') ? vec('look') : [0, 0.6, 0] }]
  : VIEWS;
const fov = Number(params.get('fov') ?? 30);

const cameras = views.map((v) => {
  const camera = new THREE.PerspectiveCamera(fov, 1, 0.1, 100);
  camera.position.set(...v.pos);
  camera.lookAt(...v.look);
  return camera;
});

const clock = new THREE.Clock();
function frame() {
  const dt = clock.getDelta();
  const boardAt = !boarding ? null : params.get('board') === 'play' ? clock.elapsedTime % (BOARDING_SECONDS + 1) : Number(params.get('board'));
  if (boardAt !== null) playBoarding(driver, car.setDoor, boardAt);
  else if (params.has('door')) car.setDoor(Number(params.get('door')));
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
    if (filmed) {
      const shot = boardingCamera(boardAt, camera.aspect, CHASE_SHOT);
      camera.position.set(...shot.pos);
      camera.lookAt(...shot.look);
      camera.fov = shot.fov;
    }
    camera.updateProjectionMatrix();
    renderer.render(scene, camera);
  });
}
renderer.setAnimationLoop(frame);
