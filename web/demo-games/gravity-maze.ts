import * as THREE from 'three';
import '../style.css';
import { AudioSynth } from '../engine/Audio';
import { Engine } from '../engine/Engine';
import { Input } from '../engine/Input';
import { addSky, setupLighting } from '../engine/Lighting';
import { createAABB, moveAndCollide, sphereIntersectsAABB, type AABB } from '../engine/Physics';
import { UI } from '../engine/UI';

const TUNING = {
  speed: 11,
  gravity: -26,
  sky: 0x171233,
};

const CELL = 3;
const WALL = 0.5;
const FLOOR_TOP = 0;
const CEILING = 3.4;
const SPIKE_CHANCE = 0.22;
const BALL_RADIUS = 0.55;
const FLIP_COOLDOWN = 0.25;

const canvas = document.querySelector<HTMLCanvasElement>('#game');
if (!canvas) throw new Error('Missing #game canvas');

const input = new Input(canvas);
const engine = new Engine({ canvas, input, fov: 50, bloom: 0.5 });
const lighting = setupLighting(engine.scene, { sky: TUNING.sky, fogNear: 45, fogFar: 110, shadowRange: 30 });
addSky(engine.scene, { top: 0x0a0820, horizon: TUNING.sky, stars: 0.6 });
const audio = new AudioSynth();
const ui = new UI();
const { scene, camera } = engine;

const wallMaterial = new THREE.MeshStandardMaterial({ color: 0x6a5bb8, roughness: 0.55 });
const floorMaterial = new THREE.MeshStandardMaterial({ color: 0x2b2a4d, roughness: 0.85 });
const spikeMaterial = new THREE.MeshStandardMaterial({ color: 0x4a1020, emissive: 0xff2d55, emissiveIntensity: 1.8, flatShading: true });
const orbMaterial = new THREE.MeshStandardMaterial({ color: 0x34f5a4, emissive: 0x10b981, emissiveIntensity: 2.6, flatShading: true });
const trimMaterial = new THREE.MeshBasicMaterial({ color: new THREE.Color(0xa78bfa).multiplyScalar(1.5) });
const exitMaterial = new THREE.MeshBasicMaterial({ color: 0xa78bfa, transparent: true, opacity: 0.55, side: THREE.DoubleSide });

const ball = new THREE.Mesh(
  new THREE.IcosahedronGeometry(BALL_RADIUS, 2),
  new THREE.MeshStandardMaterial({ color: 0x22e3ff, emissive: 0x0bb4d6, emissiveIntensity: 1.8, roughness: 0.25, flatShading: true }),
);
ball.castShadow = true;
const glow = new THREE.PointLight(0x22e3ff, 16, 10);
scene.add(ball, glow);

interface Hazard {
  position: THREE.Vector3;
  mesh: THREE.Mesh;
}

let level = 1;
let size = 5;
let deaths = 0;
let time = 0;
let playing = false;
let gravitySign = 1;
let sinceFlip = Infinity;
let orbsLeft = 0;
let maze = new THREE.Group();
let solids: AABB[] = [];
let spikes: Hazard[] = [];
let orbs: Hazard[] = [];
const exit = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 0.9, CEILING, 20, 1, true), exitMaterial);
const player = createAABB(new THREE.Vector3(), BALL_RADIUS * 2, BALL_RADIUS * 2, BALL_RADIUS * 2);
const velocity = new THREE.Vector3();
const spawn = new THREE.Vector3();

function cellCenter(column: number, row: number, y: number): THREE.Vector3 {
  const offset = ((size - 1) * CELL) / 2;
  return new THREE.Vector3(column * CELL - offset, y, row * CELL - offset);
}

function addSolid(x: number, y: number, z: number, width: number, height: number, depth: number, material: THREE.Material | null): void {
  const center = new THREE.Vector3(x, y, z);
  solids.push(createAABB(center, width, height, depth));
  if (!material) return;
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(width, height, depth), material);
  mesh.position.copy(center);
  mesh.castShadow = material !== floorMaterial;
  mesh.receiveShadow = true;
  maze.add(mesh);
  if (material !== wallMaterial) return;
  // A thin line of light along the top makes the layout easy to read from above.
  const isLong = width > depth;
  const trim = new THREE.Mesh(new THREE.BoxGeometry(isLong ? width : 0.1, 0.06, isLong ? 0.1 : depth), trimMaterial);
  trim.position.set(x, y + height / 2 + 0.03, z);
  maze.add(trim);
}

/** Depth-first maze. openEast/openSouth hold which walls were knocked through. */
function carve(): { openEast: Set<string>; openSouth: Set<string> } {
  const openEast = new Set<string>();
  const openSouth = new Set<string>();
  const visited = new Set(['0,0']);
  const stack: [number, number][] = [[0, 0]];
  while (stack.length > 0) {
    const current = stack[stack.length - 1];
    if (!current) break;
    const [column, row] = current;
    const next = ([[1, 0], [-1, 0], [0, 1], [0, -1]] as const)
      .map(([dx, dy]) => [column + dx, row + dy] as const)
      .filter(([c, r]) => c >= 0 && r >= 0 && c < size && r < size && !visited.has(`${c},${r}`));
    const pick = next[Math.floor(Math.random() * next.length)];
    if (!pick) {
      stack.pop();
      continue;
    }
    const [c, r] = pick;
    if (c !== column) openEast.add(`${Math.min(c, column)},${row}`);
    else openSouth.add(`${column},${Math.min(r, row)}`);
    visited.add(`${c},${r}`);
    stack.push([c, r]);
  }
  return { openEast, openSouth };
}

function addHazard(column: number, row: number, onCeiling: boolean): void {
  const mesh = new THREE.Mesh(new THREE.ConeGeometry(0.7, 1.1, 5), spikeMaterial);
  mesh.position.copy(cellCenter(column, row, onCeiling ? CEILING - 0.55 : 0.55));
  if (onCeiling) mesh.rotation.x = Math.PI;
  mesh.castShadow = true;
  maze.add(mesh);
  spikes.push({ position: mesh.position, mesh });
}

function buildLevel(): void {
  maze.remove(exit);
  // Free the per-wall geometries, but keep the shared materials.
  maze.traverse((part) => part instanceof THREE.Mesh && part.geometry.dispose());
  scene.remove(maze);
  maze = new THREE.Group();
  solids = [];
  spikes = [];
  orbs = [];
  size = Math.min(4 + level, 9);

  const { openEast, openSouth } = carve();
  const span = size * CELL + WALL;
  const edge = (size * CELL) / 2;
  addSolid(0, FLOOR_TOP - 0.5, 0, span, 1, span, floorMaterial);
  addSolid(0, CEILING + 0.5, 0, span, 1, span, null);
  for (const side of [-1, 1]) {
    addSolid(side * edge, CEILING / 2, 0, WALL, CEILING, span, wallMaterial);
    addSolid(0, CEILING / 2, side * edge, span, CEILING, WALL, wallMaterial);
  }
  for (let row = 0; row < size; row += 1) {
    for (let column = 0; column < size; column += 1) {
      const { x, z } = cellCenter(column, row, 0);
      if (column < size - 1 && !openEast.has(`${column},${row}`)) {
        addSolid(x + CELL / 2, CEILING / 2, z, WALL, CEILING, CELL + WALL, wallMaterial);
      }
      if (row < size - 1 && !openSouth.has(`${column},${row}`)) {
        addSolid(x, CEILING / 2, z + CELL / 2, CELL + WALL, CEILING, WALL, wallMaterial);
      }
      const isStart = column + row < 2;
      const isExit = column === size - 1 && row === size - 1;
      if (!isStart && !isExit && Math.random() < SPIKE_CHANCE) addHazard(column, row, Math.random() < 0.4);
    }
  }

  // One orb in each far corner, on the ceiling side, so every level needs at least one flip.
  for (const [column, row] of [[size - 1, 0], [0, size - 1]] as const) {
    spikes = spikes.filter((spike) => {
      const here = cellCenter(column, row, spike.position.y).distanceTo(spike.position) < 0.1;
      if (here) maze.remove(spike.mesh);
      return !here;
    });
    const mesh = new THREE.Mesh(new THREE.OctahedronGeometry(0.45), orbMaterial);
    mesh.position.copy(cellCenter(column, row, CEILING - 0.8));
    maze.add(mesh);
    orbs.push({ position: mesh.position, mesh });
  }
  orbsLeft = orbs.length;

  exit.position.copy(cellCenter(size - 1, size - 1, CEILING / 2));
  maze.add(exit);
  scene.add(maze);
  spawn.copy(cellCenter(0, 0, 1));
  respawn();
}

function respawn(): void {
  player.center.copy(spawn);
  velocity.set(0, 0, 0);
  gravitySign = 1;
  sinceFlip = Infinity;
}

function startLevel(): void {
  buildLevel();
  time = 0;
  playing = true;
  ui.hideOverlay();
  canvas?.focus();
}

function finishLevel(): void {
  playing = false;
  audio.playCollect();
  ui.showOverlay({
    title: `Level ${level} solved`,
    message: `${time.toFixed(1)} seconds, ${deaths} ${deaths === 1 ? 'crash' : 'crashes'} so far.`,
    buttonLabel: 'Next level',
    onAction: () => {
      level += 1;
      startLevel();
    },
  });
}

engine.onUpdate((dt, elapsed) => {
  for (const orb of orbs) orb.mesh.rotation.y = elapsed * 2;
  exitMaterial.opacity = orbsLeft === 0 ? 0.5 + Math.sin(elapsed * 5) * 0.25 : 0.12;
  if (!playing) return;
  time += dt;
  sinceFlip += dt;

  const move = input.axis();
  const response = 1 - Math.exp(-7 * dt);
  velocity.x += (move.x * TUNING.speed - velocity.x) * response;
  velocity.z += (-move.y * TUNING.speed - velocity.z) * response;
  if (input.wasPressed('jump') && sinceFlip > FLIP_COOLDOWN) {
    gravitySign *= -1;
    sinceFlip = 0;
    audio.playJump();
  }
  velocity.y += TUNING.gravity * gravitySign * dt;
  moveAndCollide(player, velocity, solids, dt);

  for (const orb of orbs) {
    if (!orb.mesh.visible || !sphereIntersectsAABB({ center: orb.position, radius: 0.55 }, player)) continue;
    orb.mesh.visible = false;
    orbsLeft -= 1;
    audio.playCollect();
  }
  if (spikes.some((spike) => sphereIntersectsAABB({ center: spike.position, radius: 0.35 }, player))) {
    deaths += 1;
    audio.playHit();
    respawn();
  }
  const atExit = Math.hypot(player.center.x - exit.position.x, player.center.z - exit.position.z) < 1;
  if (orbsLeft === 0 && atExit) finishLevel();

  ui.setScore(level, 'Level');
  ui.setStatus(orbsLeft > 0 ? `${orbsLeft} ${orbsLeft === 1 ? 'orb' : 'orbs'} left` : 'Exit open');
});

// An endless grid below the maze gives the camera's movement something to show against.
const grid = new THREE.GridHelper(180, 60, 0x5b4bb0, 0x2c2560);
grid.position.y = -9;
scene.add(grid);

const cameraTarget = new THREE.Vector3();
const cameraGoal = new THREE.Vector3();
engine.onRender((frameDelta) => {
  ball.position.copy(player.center);
  ball.rotation.x += velocity.z * frameDelta * gravitySign;
  ball.rotation.z -= velocity.x * frameDelta * gravitySign;
  glow.position.copy(player.center);
  // Lean towards the middle of the maze, so that less of the view is empty space.
  cameraTarget.lerp(cameraGoal.copy(player.center).multiplyScalar(0.72), 1 - Math.exp(-5 * frameDelta));
  // Pull back on narrow screens so the corridor ahead stays visible.
  const distance = camera.aspect < 1 ? 1.35 : 1;
  camera.position.set(cameraTarget.x, 19 * distance, cameraTarget.z + 9 * distance);
  camera.lookAt(cameraTarget.x, 0, cameraTarget.z);
  lighting.follow(cameraTarget);
});

buildLevel();
ui.showOverlay({
  title: 'Gravity Maze',
  message: 'Collect both orbs, then reach the violet exit.\nWASD or arrows to roll, Space to flip gravity between floor and ceiling.',
  buttonLabel: 'Start',
  onAction: startLevel,
});
engine.start();
