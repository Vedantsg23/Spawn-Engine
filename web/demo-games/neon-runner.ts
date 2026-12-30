import * as THREE from 'three';
import '../style.css';
import { AudioSynth } from '../engine/Audio';
import { Engine } from '../engine/Engine';
import { Input } from '../engine/Input';
import { addSky, setupLighting } from '../engine/Lighting';
import {
  aabbIntersectsAABB,
  applyGravity,
  createAABB,
  moveAndCollide,
  sphereIntersectsAABB,
  type AABB,
} from '../engine/Physics';
import { UI } from '../engine/UI';

const TUNING = {
  speed: 13,
  jump: 14,
  gravity: -34,
  sky: 0x3a1650,
};

const ROOF_WIDTH = 9;
const VIEW_DISTANCE = 130;
const NEON = [0x22e3ff, 0xa78bfa, 0x34f5a4, 0xff4fa3] as const;

const canvas = document.querySelector<HTMLCanvasElement>('#game');
if (!canvas) throw new Error('Missing #game canvas');

const input = new Input(canvas);
const engine = new Engine({ canvas, input, fov: 65, bloom: 0.6 });
const lighting = setupLighting(engine.scene, { sky: TUNING.sky, fogNear: 40, fogFar: 135, sunIntensity: 1.6 });
addSky(engine.scene, { top: 0x0a0720, horizon: TUNING.sky, stars: 1 });
const audio = new AudioSynth();
const ui = new UI();
const { scene, camera } = engine;

// The runner always moves towards -z. Each roof owns everything standing on it.
interface Roof {
  group: THREE.Group;
  solid: AABB;
  end: number;
  drones: { mesh: THREE.Object3D; box: AABB; sway: number; homeX: number }[];
  orbs: { mesh: THREE.Mesh; collected: boolean }[];
}

const roofMaterial = new THREE.MeshStandardMaterial({ color: 0x2a2f55, roughness: 0.7 });
const droneMaterial = new THREE.MeshStandardMaterial({ color: 0x35101f, emissive: 0xff2d55, emissiveIntensity: 2.4 });
const orbMaterial = new THREE.MeshStandardMaterial({ color: 0x34f5a4, emissive: 0x10b981, emissiveIntensity: 2.6 });
const neonMaterials = NEON.map((color) => new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(2) }));
const unitBox = new THREE.BoxGeometry(1, 1, 1);
const orbGeometry = new THREE.IcosahedronGeometry(0.4, 1);
const droneGeometry = new THREE.OctahedronGeometry(0.62);
const ringGeometry = new THREE.TorusGeometry(0.86, 0.06, 6, 24).rotateX(Math.PI / 2);

/** Lit windows, drawn once and tiled over every building at 1 tile per 8 units. */
function createWindows(): THREE.CanvasTexture {
  const tile = document.createElement('canvas');
  tile.width = tile.height = 128;
  const context = tile.getContext('2d');
  if (!context) throw new Error('2D canvas is not available');
  const colors = ['#ffd38a', '#4bd8f0', '#c9a6ff'];
  for (let y = 0; y < 8; y += 1) {
    for (let x = 0; x < 8; x += 1) {
      if (Math.random() > 0.38) continue;
      context.fillStyle = colors[Math.floor(Math.random() * colors.length)] ?? '#ffffff';
      context.globalAlpha = 0.35 + Math.random() * 0.65;
      context.fillRect(x * 16 + 4, y * 16 + 3, 8, 9);
    }
  }
  const texture = new THREE.CanvasTexture(tile);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

const buildingMaterial = new THREE.MeshStandardMaterial({
  color: 0x23264a,
  roughness: 0.8,
  emissive: 0xffffff,
  emissiveIntensity: 0.9,
  emissiveMap: createWindows(),
});
const buildingGeometries = [22, 32, 44, 60].map((height) => {
  const geometry = new THREE.BoxGeometry(9, height, 15);
  const uv = geometry.getAttribute('uv');
  const normal = geometry.getAttribute('normal');
  for (let i = 0; i < uv.count; i += 1) {
    // Roofs get a single dark texel, and walls get whole windows.
    const isRoof = Math.abs(normal.getY(i)) > 0.5;
    const width = Math.abs(normal.getX(i)) > 0.5 ? 15 : 9;
    uv.setXY(i, isRoof ? 0 : (uv.getX(i) * width) / 8, isRoof ? 0 : (uv.getY(i) * height) / 8);
  }
  return geometry;
});

const roofs: Roof[] = [];
let roofCount = 0;

function box(material: THREE.Material, width: number, height: number, depth: number): THREE.Mesh {
  const mesh = new THREE.Mesh(unitBox, material);
  mesh.scale.set(width, height, depth);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

function addRoof(): void {
  const previous = roofs[roofs.length - 1];
  const first = previous === undefined;
  const difficulty = Math.min(roofCount / 25, 1);
  const length = first ? 45 : THREE.MathUtils.randFloat(24, 38);
  const gap = first ? 0 : THREE.MathUtils.randFloat(4, 6 + difficulty * 2.5);
  const top = first ? 0 : THREE.MathUtils.clamp(previous.solid.center.y + previous.solid.half.y + THREE.MathUtils.randFloat(-1.4, 1.2), -4, 4);
  const start = first ? 12 : previous.end - gap;
  const center = new THREE.Vector3(0, top - 15, start - length / 2);

  const group = new THREE.Group();
  const tower = box(roofMaterial, ROOF_WIDTH, 30, length);
  tower.position.copy(center);
  group.add(tower);
  const neon = neonMaterials[roofCount % neonMaterials.length] ?? orbMaterial;
  for (const side of [-1, 1]) {
    const strip = box(neon, 0.14, 0.14, length);
    strip.position.set((side * ROOF_WIDTH) / 2, top + 0.05, center.z);
    group.add(strip);
    for (const [distance, floor] of [[17, 0], [31, 1]] as const) {
      const geometry = buildingGeometries[floor + Math.floor(Math.random() * 3)];
      const building = new THREE.Mesh(geometry, buildingMaterial);
      const x = side * (distance + Math.random() * 6);
      const height = geometry?.parameters.height ?? 0;
      building.position.set(x, -16 + height / 2 - Math.random() * 6, center.z + THREE.MathUtils.randFloatSpread(length * 0.6));
      building.receiveShadow = true;
      group.add(building);
      if (floor > 0) continue;
      const sign = box(neon, 0.2, 6, 1);
      sign.position.set(x - side * 4.65, top + 1.5, building.position.z);
      group.add(sign);
    }
  }

  const roof: Roof = { group, solid: createAABB(center, ROOF_WIDTH, 30, length), end: start - length, drones: [], orbs: [] };
  if (!first) {
    const rows = difficulty > 0.4 ? 2 : 1;
    for (let row = 1; row <= rows; row += 1) {
      const z = start - (length * row) / (rows + 1);
      const homeX = THREE.MathUtils.randFloatSpread(ROOF_WIDTH - 3);
      const mesh = new THREE.Mesh(droneGeometry, droneMaterial);
      mesh.castShadow = true;
      mesh.add(new THREE.Mesh(ringGeometry, droneMaterial));
      mesh.position.set(homeX, top + 0.95, z);
      group.add(mesh);
      roof.drones.push({ mesh, box: createAABB(mesh.position, 1.1, 1.1, 1.1), sway: Math.random() < difficulty ? 2 : 0, homeX });
    }
  }
  const lane = THREE.MathUtils.randFloatSpread(ROOF_WIDTH - 3);
  for (let i = 0; i < 4; i += 1) {
    const mesh = new THREE.Mesh(orbGeometry, orbMaterial);
    mesh.position.set(lane, top + 1.1 + Math.sin((i / 3) * Math.PI) * 1.5, start - length * 0.62 - i * 2);
    group.add(mesh);
    roof.orbs.push({ mesh, collected: false });
  }
  scene.add(group);
  roofs.push(roof);
  roofCount += 1;
}

// Geometry and materials are shared, so removing the group from the scene is enough.
function clearRoofs(): void {
  for (const roof of roofs) scene.remove(roof.group);
  roofs.length = 0;
  roofCount = 0;
}

const runner = new THREE.Group();
const body = box(new THREE.MeshStandardMaterial({ color: 0x22e3ff, emissive: 0x0bb4d6, emissiveIntensity: 0.9 }), 0.8, 1, 0.8);
const visor = box(new THREE.MeshBasicMaterial({ color: 0xffffff }), 0.6, 0.16, 0.1);
visor.position.set(0, 0.22, -0.42);
runner.add(body, visor, new THREE.PointLight(0x22e3ff, 14, 9));
scene.add(runner);

// Fading copies of the body, one every few steps.
const TRAIL = 9;
const trail = Array.from({ length: TRAIL }, (_, index) => {
  const ghost = new THREE.Mesh(
    unitBox,
    new THREE.MeshBasicMaterial({ color: 0x22e3ff, transparent: true, opacity: 0.32 * (1 - index / TRAIL), depthWrite: false }),
  );
  ghost.scale.setScalar(0.72 * (1 - index / TRAIL) + 0.08);
  scene.add(ghost);
  return ghost;
});
const trailPoints = Array.from({ length: TRAIL * 3 }, () => new THREE.Vector3(0, -50, 0));

const player = createAABB(new THREE.Vector3(0, 0.6, 0), 0.8, 1, 0.8);
const velocity = new THREE.Vector3();
let jumpsLeft = 2;
let playing = false;
let orbsCollected = 0;
let best = 0;

function score(): number {
  return Math.max(0, Math.floor(-player.center.z)) + orbsCollected * 25;
}

function startRun(): void {
  clearRoofs();
  player.center.set(0, 0.6, 0);
  velocity.set(0, 0, 0);
  jumpsLeft = 2;
  orbsCollected = 0;
  playing = true;
  ui.hideOverlay();
  canvas?.focus();
}

function crash(reason: string): void {
  playing = false;
  const result = score();
  const record = result > best;
  best = Math.max(best, result);
  audio.playHit();
  audio.playGameOver();
  ui.showOverlay({
    title: reason,
    message: `Score ${result}${record ? ', a new best' : `, best ${best}`}.\n${orbsCollected} orbs collected.`,
    buttonLabel: 'Run again',
    onAction: startRun,
  });
}

engine.onUpdate((dt, elapsed) => {
  while (roofs.length === 0 || (roofs[roofs.length - 1]?.end ?? 0) > player.center.z - VIEW_DISTANCE) addRoof();
  while (roofs[0] && roofs[0].end > player.center.z + 25) {
    scene.remove(roofs[0].group);
    roofs.shift();
  }
  for (const roof of roofs) {
    for (const drone of roof.drones) {
      drone.mesh.position.x = drone.homeX + Math.sin(elapsed * 1.8) * drone.sway;
      drone.mesh.rotation.y = elapsed * 3;
      drone.box.center.copy(drone.mesh.position);
    }
    for (const orb of roof.orbs) orb.mesh.rotation.y = elapsed * 2;
  }
  if (!playing) return;

  const pace = TUNING.speed + Math.min(-player.center.z / 120, 9);
  velocity.z = -pace;
  velocity.x += (input.axis().x * 10 - velocity.x) * (1 - Math.exp(-13 * dt));
  if ((input.wasPressed('jump') || input.wasPressed('up')) && jumpsLeft > 0) {
    velocity.y = TUNING.jump * (jumpsLeft === 2 ? 1 : 0.85);
    jumpsLeft -= 1;
    audio.playJump();
  }
  applyGravity(velocity, dt, TUNING.gravity);
  const { grounded, hitWall } = moveAndCollide(player, velocity, roofs.map((roof) => roof.solid), dt);
  if (grounded) jumpsLeft = 2;
  for (let i = trailPoints.length - 1; i > 0; i -= 1) trailPoints[i]?.copy(trailPoints[i - 1] ?? player.center);
  trailPoints[0]?.copy(player.center);

  for (const roof of roofs) {
    for (const orb of roof.orbs) {
      if (orb.collected || !sphereIntersectsAABB({ center: orb.mesh.position, radius: 0.7 }, player)) continue;
      orb.collected = true;
      orb.mesh.visible = false;
      orbsCollected += 1;
      audio.playCollect();
    }
  }
  ui.setScore(score());
  ui.setStatus(`${Math.round(pace * 3.6)} km/h`);

  if (roofs.some((roof) => roof.drones.some((drone) => aabbIntersectsAABB(drone.box, player)))) crash('Hit by a drone');
  else if (hitWall) crash('Hit the wall');
  else if (player.center.y < -9) crash('Missed the roof');
});

const cameraTarget = new THREE.Vector3(0, 1, 0);
engine.onRender((frameDelta) => {
  runner.position.copy(player.center);
  trail.forEach((ghost, index) => ghost.position.copy(trailPoints[index * 3 + 2] ?? player.center));
  runner.rotation.z = -velocity.x * 0.035;
  runner.rotation.x = playing ? -velocity.y * 0.02 : 0;
  const ease = 1 - Math.exp(-8 * frameDelta);
  cameraTarget.x += (player.center.x * 0.6 - cameraTarget.x) * ease;
  cameraTarget.y += (Math.max(player.center.y, -5) - cameraTarget.y) * ease;
  cameraTarget.z = player.center.z;
  camera.position.set(cameraTarget.x, cameraTarget.y + 3.9, cameraTarget.z + 8.2);
  camera.lookAt(cameraTarget.x, cameraTarget.y + 1.7, cameraTarget.z - 9);
  lighting.follow(cameraTarget);
});

ui.showOverlay({
  title: 'Neon Rooftop Runner',
  message: 'Clear the gaps, dodge the drones, grab the orbs.\nA and D to steer, Space to jump, Space again to double jump.',
  buttonLabel: 'Run',
  onAction: startRun,
});
engine.start();
