import * as THREE from 'three';
import '../style.css';
import { AudioSynth } from '../engine/Audio';
import { Engine } from '../engine/Engine';
import { Input } from '../engine/Input';
import { addSky, setupLighting } from '../engine/Lighting';
import { applyGravity, createAABB, moveAndCollide, sphereIntersectsAABB, type AABB } from '../engine/Physics';
import { UI } from '../engine/UI';

const TUNING = {
  speed: 9,
  jump: 12.5,
  gravity: -30,
  sky: 0x0b0d10,
};

const ROUND_SECONDS = 60;
const ORB_COUNT = 12;
const ARENA = 30;
const PLAYER_SIZE = 1;
const COYOTE_SECONDS = 0.1;
const JUMP_BUFFER_SECONDS = 0.12;
const CAMERA_OFFSET = new THREE.Vector3(0, 11, 15);

const canvas = document.querySelector<HTMLCanvasElement>('#game');
if (!canvas) throw new Error('Missing #game canvas');

const input = new Input(canvas);
const engine = new Engine({ canvas, input, fov: 55, bloom: 0.45 });
const lighting = setupLighting(engine.scene, { sky: TUNING.sky, fogNear: 28, fogFar: 80 });
addSky(engine.scene, { top: 0x1a1440, horizon: TUNING.sky, stars: 0.7 });
const audio = new AudioSynth();
const ui = new UI();
const { scene, camera } = engine;

// --- Arena -------------------------------------------------------------------

const solids: AABB[] = [];

function addBlock(x: number, top: number, z: number, width: number, height: number, depth: number, color: number): void {
  const mesh = new THREE.Mesh(
    new THREE.BoxGeometry(width, height, depth),
    new THREE.MeshStandardMaterial({ color, roughness: 0.75, metalness: 0.1, flatShading: true }),
  );
  mesh.position.set(x, top - height / 2, z);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  scene.add(mesh);
  solids.push(createAABB(mesh.position, width, height, depth));
}

addBlock(0, 0, 0, ARENA, 2, ARENA, 0x222d3d);

const PLATFORMS: ReadonlyArray<readonly [x: number, top: number, z: number, size: number]> = [
  [-8, 1.6, -6, 5],
  [-3, 3.2, -10, 4],
  [4, 4.8, -9, 4],
  [9, 3, -4, 5],
  [8, 1.5, 5, 5],
  [-9, 2.2, 6, 5],
  [0, 2.4, 1, 3.5],
];
const trimMaterial = new THREE.MeshBasicMaterial({ color: new THREE.Color(0x8b5cf6).multiplyScalar(2.2) });
for (const [x, top, z, size] of PLATFORMS) {
  addBlock(x, top, z, size, 0.7, size, 0x46587c);
  const trim = new THREE.Mesh(new THREE.BoxGeometry(size + 0.06, 0.08, size + 0.06), trimMaterial);
  trim.position.set(x, top - 0.35, z);
  scene.add(trim);
}

const grid = new THREE.GridHelper(ARENA, ARENA / 2, 0x22e3ff, 0x263342);
grid.position.y = 0.01;
scene.add(grid);

// --- Player ------------------------------------------------------------------

const playerMesh = new THREE.Mesh(
  new THREE.BoxGeometry(PLAYER_SIZE, PLAYER_SIZE, PLAYER_SIZE),
  new THREE.MeshStandardMaterial({ color: 0x22e3ff, emissive: 0x0bb4d6, emissiveIntensity: 0.9, roughness: 0.3 }),
);
playerMesh.castShadow = true;
const playerGlow = new THREE.PointLight(0x22e3ff, 18, 9);
scene.add(playerMesh, playerGlow);

const player = createAABB(new THREE.Vector3(), PLAYER_SIZE, PLAYER_SIZE, PLAYER_SIZE);
const velocity = new THREE.Vector3();
let sinceGrounded = Infinity;
let sinceJumpPressed = Infinity;
let facing = 0;
let squash = 0;

// --- Orbs --------------------------------------------------------------------

interface Orb {
  mesh: THREE.Mesh;
  home: THREE.Vector3;
  phase: number;
  collected: boolean;
}

const orbGeometry = new THREE.IcosahedronGeometry(0.42, 1);
const orbMaterial = new THREE.MeshStandardMaterial({
  color: 0x34f5a4,
  emissive: 0x10b981,
  emissiveIntensity: 2.2,
  roughness: 0.25,
  flatShading: true,
});
const orbs: Orb[] = Array.from({ length: ORB_COUNT }, (_, index) => {
  const mesh = new THREE.Mesh(orbGeometry, orbMaterial);
  mesh.castShadow = true;
  scene.add(mesh);
  return { mesh, home: new THREE.Vector3(), phase: index * 1.7, collected: false };
});

/** The first orbs sit on platforms, and the rest are scattered on open floor. */
function placeOrbs(): void {
  orbs.forEach((orb, index) => {
    const platform = PLATFORMS[index];
    if (platform) {
      const [x, top, z] = platform;
      orb.home.set(x, top + 1.1, z);
    } else {
      do {
        orb.home.set(THREE.MathUtils.randFloatSpread(ARENA - 4), 1.1, THREE.MathUtils.randFloatSpread(ARENA - 4));
      } while (
        orb.home.length() < 4 ||
        PLATFORMS.some(([x, , z, size]) => Math.max(Math.abs(orb.home.x - x), Math.abs(orb.home.z - z)) < size / 2 + 1)
      );
    }
    orb.collected = false;
    orb.mesh.visible = true;
  });
}

// --- Particles ---------------------------------------------------------------

const PARTICLES = 80;
const particleMesh = new THREE.InstancedMesh(
  new THREE.TetrahedronGeometry(0.14),
  new THREE.MeshBasicMaterial({ color: new THREE.Color(0x7dffc8).multiplyScalar(2) }),
  PARTICLES,
);
particleMesh.frustumCulled = false;
scene.add(particleMesh);
const particles = Array.from({ length: PARTICLES }, () => ({
  position: new THREE.Vector3(),
  velocity: new THREE.Vector3(),
  life: 0,
}));
let nextParticle = 0;
const dummy = new THREE.Object3D();

function burst(position: THREE.Vector3, count: number): void {
  for (let i = 0; i < count; i += 1) {
    const particle = particles[nextParticle];
    nextParticle = (nextParticle + 1) % PARTICLES;
    if (!particle) continue;
    particle.position.copy(position);
    particle.velocity.randomDirection().multiplyScalar(3 + Math.random() * 4);
    particle.velocity.y += 3;
    particle.life = 1;
  }
}

function updateParticles(dt: number): void {
  particles.forEach((particle, index) => {
    if (particle.life > 0) {
      particle.life -= dt * 1.7;
      particle.velocity.y -= 14 * dt;
      particle.position.addScaledVector(particle.velocity, dt);
    }
    dummy.position.copy(particle.position);
    dummy.scale.setScalar(Math.max(particle.life, 0));
    dummy.updateMatrix();
    particleMesh.setMatrixAt(index, dummy.matrix);
  });
  particleMesh.instanceMatrix.needsUpdate = true;
}

// --- Game flow ---------------------------------------------------------------

let playing = false;
let score = 0;
let timeLeft = ROUND_SECONDS;

function respawn(): void {
  player.center.set(0, 4, 6);
  velocity.set(0, 0, 0);
  sinceGrounded = Infinity;
  sinceJumpPressed = Infinity;
}

function startRound(): void {
  score = 0;
  timeLeft = ROUND_SECONDS;
  placeOrbs();
  respawn();
  ui.setScore(`0/${ORB_COUNT}`, 'Orbs');
  ui.hideOverlay();
  playing = true;
  canvas?.focus();
}

function endRound(won: boolean): void {
  playing = false;
  if (won) audio.playCollect();
  else audio.playGameOver();
  ui.showOverlay({
    title: won ? 'Arena cleared' : 'Time is up',
    message: won
      ? `All ${ORB_COUNT} orbs with ${timeLeft.toFixed(1)} seconds left.`
      : `You collected ${score} of ${ORB_COUNT} orbs.`,
    buttonLabel: 'Play again',
    onAction: startRound,
  });
}

function updatePlayer(dt: number): void {
  const move = input.axis();
  const response = 1 - Math.exp(-14 * dt);
  velocity.x += (move.x * TUNING.speed - velocity.x) * response;
  velocity.z += (-move.y * TUNING.speed - velocity.z) * response;

  sinceGrounded += dt;
  sinceJumpPressed = input.wasPressed('jump') ? 0 : sinceJumpPressed + dt;
  if (sinceJumpPressed < JUMP_BUFFER_SECONDS && sinceGrounded < COYOTE_SECONDS) {
    velocity.y = TUNING.jump;
    sinceGrounded = Infinity;
    sinceJumpPressed = Infinity;
    squash = -0.3;
    audio.playJump();
  }

  applyGravity(velocity, dt, TUNING.gravity);
  const fallSpeed = -velocity.y;
  const { grounded } = moveAndCollide(player, velocity, solids, dt);
  if (grounded) {
    if (sinceGrounded > 0.15 && fallSpeed > 6) squash = 0.35;
    sinceGrounded = 0;
  }

  if (player.center.y < -12) {
    audio.playHit();
    timeLeft = Math.max(0, timeLeft - 5);
    respawn();
  }
}

function collectOrbs(): void {
  for (const orb of orbs) {
    if (orb.collected || !sphereIntersectsAABB({ center: orb.mesh.position, radius: 0.55 }, player)) continue;
    orb.collected = true;
    orb.mesh.visible = false;
    score += 1;
    burst(orb.mesh.position, 14);
    audio.playCollect();
    ui.setScore(`${score}/${ORB_COUNT}`, 'Orbs');
  }
}

engine.onUpdate((dt, elapsed) => {
  for (const orb of orbs) {
    orb.mesh.position.copy(orb.home);
    orb.mesh.position.y += Math.sin(elapsed * 2.2 + orb.phase) * 0.22;
    orb.mesh.rotation.y = elapsed * 1.4 + orb.phase;
  }
  updateParticles(dt);
  if (!playing) return;

  timeLeft -= dt;
  updatePlayer(dt);
  collectOrbs();
  ui.setStatus(`${Math.max(0, Math.ceil(timeLeft))}s`);
  if (score === ORB_COUNT) endRound(true);
  else if (timeLeft <= 0) endRound(false);
});

const cameraTarget = new THREE.Vector3();
engine.onRender((frameDelta) => {
  squash *= Math.exp(-10 * frameDelta);
  if (Math.hypot(velocity.x, velocity.z) > 1) facing = Math.atan2(velocity.x, velocity.z);
  const turn = Math.atan2(Math.sin(facing - playerMesh.rotation.y), Math.cos(facing - playerMesh.rotation.y));
  playerMesh.rotation.y += turn * (1 - Math.exp(-12 * frameDelta));
  playerMesh.position.copy(player.center);
  playerMesh.scale.set(1 + squash * 0.5, 1 - squash, 1 + squash * 0.5);
  playerGlow.position.copy(player.center);

  cameraTarget.lerp(player.center, 1 - Math.exp(-7 * frameDelta));
  camera.position.copy(cameraTarget).add(CAMERA_OFFSET);
  camera.lookAt(cameraTarget);
  lighting.follow(cameraTarget);
});

placeOrbs();
respawn();
ui.showOverlay({
  title: 'Neon Orb Arena',
  message: `Collect all ${ORB_COUNT} orbs in ${ROUND_SECONDS} seconds.\nWASD or arrows to move, Space to jump.`,
  buttonLabel: 'Play',
  onAction: startRound,
});
engine.start();
