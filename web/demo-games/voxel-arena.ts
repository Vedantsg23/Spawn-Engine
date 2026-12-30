import * as THREE from 'three';
import '../style.css';
import { AudioSynth } from '../engine/Audio';
import { Engine } from '../engine/Engine';
import { Input } from '../engine/Input';
import { addSky, setupLighting } from '../engine/Lighting';
import { applyGravity, createAABB, moveAndCollide, sphereIntersectsAABB, type AABB } from '../engine/Physics';
import { UI } from '../engine/UI';

const TUNING = {
  speed: 8.5,
  jump: 12,
  gravity: -32,
  sky: 0x2a6f8f,
};

const SIZE = 25;
const HALF = (SIZE - 1) / 2;
const LIVES = 3;
const ORBS = 5;
const MAX_SEEKERS = 7;
const SEEKER_EVERY = 11;
const COYOTE_SECONDS = 0.1;
const JUMP_BUFFER_SECONDS = 0.12;

const canvas = document.querySelector<HTMLCanvasElement>('#game');
if (!canvas) throw new Error('Missing #game canvas');

const input = new Input(canvas);
const engine = new Engine({ canvas, input, fov: 50, bloom: 0.45 });
const lighting = setupLighting(engine.scene, { sky: TUNING.sky, fogNear: 40, fogFar: 110, sunIntensity: 3, rimColor: 0x34f5a4, rimIntensity: 0.8, shadowRange: 22 });
addSky(engine.scene, { top: 0x0b1633, horizon: TUNING.sky, stars: 0.5 });
const audio = new AudioSynth();
const ui = new UI();
const { scene, camera } = engine;

// --- Terrain -----------------------------------------------------------------

/** Column heights. 0 means there is no ground. One block is a step, two blocks need a jump. */
const heights = new Int8Array(SIZE * SIZE);
const columns: (AABB | null)[] = [];

function heightAt(column: number, row: number): number {
  if (column < 0 || row < 0 || column >= SIZE || row >= SIZE) return 0;
  return heights[row * SIZE + column] ?? 0;
}

const MESAS = [
  [6, 6, 3, 3],
  [18, 7, 3, 2],
  [7, 18, 2, 2],
  [18, 18, 4, 3],
  [12, 4, 2, 2],
] as const;

function buildTerrain(): void {
  const cubes: { x: number; y: number; z: number; color: number }[] = [];
  for (let row = 0; row < SIZE; row += 1) {
    for (let column = 0; column < SIZE; column += 1) {
      const x = column - HALF;
      const z = row - HALF;
      const edge = HALF + 0.4 - Math.hypot(x, z) + Math.sin(column * 1.7) * 0.6 + Math.cos(row * 1.3) * 0.6;
      let height = edge > 0 ? 1 : 0;
      for (const [cx, cz, radius, rise] of MESAS) {
        const distance = Math.max(Math.abs(column - cx), Math.abs(row - cz));
        // Every mesa is a stepped pyramid, so all of it can be reached on foot.
        if (height > 0 && distance <= radius) height = Math.max(height, 1 + Math.min(rise, radius - distance + 1));
      }
      heights[row * SIZE + column] = height;
      columns.push(height > 0 ? createAABB(new THREE.Vector3(x, height / 2 - 5, z), 1, height + 10, 1) : null);
      const depth = height > 0 ? Math.round(1 + Math.max(0, edge) * 0.7) : 0;
      for (let y = height; y > (height > 0 ? -depth : height); y -= 1) {
        const shade = (column + row) % 2 === 0 ? 0 : 1;
        const grass = [0x3fbf7f, 0x37ad73, 0x7fe0a6, 0x74d49b][(y > 2 ? 2 : 0) + shade] ?? 0x3fbf7f;
        const stone = y > 0 ? 0x8a6a4c : [0x5a6478, 0x515a6d][shade] ?? 0x5a6478;
        cubes.push({ x, y: y - 0.5, z, color: y === height ? grass : stone });
      }
    }
  }
  const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ roughness: 0.85 }), cubes.length);
  const matrix = new THREE.Matrix4();
  const color = new THREE.Color();
  cubes.forEach((cube, index) => {
    mesh.setMatrixAt(index, matrix.makeTranslation(cube.x, cube.y, cube.z));
    mesh.setColorAt(index, color.setHex(cube.color));
  });
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  scene.add(mesh);
}
buildTerrain();

const nearby: AABB[] = [];
/** The columns around a body. Checking 25 is enough, because nothing moves two blocks in a step. */
function solidsNear(position: THREE.Vector3): AABB[] {
  nearby.length = 0;
  const column = Math.round(position.x + HALF);
  const row = Math.round(position.z + HALF);
  for (let dz = -2; dz <= 2; dz += 1) {
    for (let dx = -2; dx <= 2; dx += 1) {
      if (heightAt(column + dx, row + dz) === 0) continue;
      const solid = columns[(row + dz) * SIZE + column + dx];
      if (solid) nearby.push(solid);
    }
  }
  return nearby;
}

/** A random spot on solid ground, away from the edge and from a given point. */
function openSpot(target: THREE.Vector3, lift: number, avoid: THREE.Vector3, distance: number): void {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const column = 2 + Math.floor(Math.random() * (SIZE - 4));
    const row = 2 + Math.floor(Math.random() * (SIZE - 4));
    const height = heightAt(column, row);
    target.set(column - HALF, height + lift, row - HALF);
    if (height > 0 && target.distanceTo(avoid) > distance) return;
  }
  target.set(0, heightAt(HALF, HALF) + lift, 0);
}

// --- Trees and clouds --------------------------------------------------------

const unitBox = new THREE.BoxGeometry(1, 1, 1);
function addBox(x: number, y: number, z: number, width: number, height: number, depth: number, material: THREE.Material): THREE.Mesh {
  const mesh = new THREE.Mesh(unitBox, material);
  mesh.position.set(x, y, z);
  mesh.scale.set(width, height, depth);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  scene.add(mesh);
  return mesh;
}
const trunk = new THREE.MeshStandardMaterial({ color: 0x7a5638 });
const leaves = new THREE.MeshStandardMaterial({ color: 0x1fa56a, emissive: 0x0b4d31, emissiveIntensity: 0.6 });
const cloud = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0x8fb7d9, emissiveIntensity: 0.4, fog: false });
for (const [column, row] of [[3, 12], [21, 13], [12, 21], [14, 9], [9, 13]] as const) {
  const base = heightAt(column, row);
  if (base === 0) continue;
  addBox(column - HALF, base + 0.9, row - HALF, 0.36, 1.8, 0.36, trunk);
  addBox(column - HALF, base + 2.4, row - HALF, 1.8, 1.4, 1.8, leaves);
  addBox(column - HALF, base + 3.4, row - HALF, 1, 0.8, 1, leaves);
}
const clouds = Array.from({ length: 9 }, (_, index) => {
  const angle = (index / 9) * Math.PI * 2;
  const mesh = addBox(Math.cos(angle) * (24 + (index % 3) * 9), -6 + (index % 4) * 3, Math.sin(angle) * (24 + (index % 3) * 9), 5 + (index % 3) * 2, 1.2, 3, cloud);
  mesh.castShadow = false;
  return mesh;
});

// --- Player, orbs and seekers --------------------------------------------------

const hero = new THREE.Group();
const suit = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.5 });
const glow = new THREE.MeshBasicMaterial({ color: new THREE.Color(0x22e3ff).multiplyScalar(2) });
function part(material: THREE.Material, x: number, y: number, z: number, width: number, height: number, depth: number): THREE.Mesh {
  const mesh = new THREE.Mesh(unitBox, material);
  mesh.position.set(x, y, z);
  mesh.scale.set(width, height, depth);
  mesh.castShadow = true;
  hero.add(mesh);
  return mesh;
}
part(suit, 0, 0.02, 0, 0.62, 0.5, 0.42);
part(suit, 0, 0.5, 0, 0.56, 0.44, 0.5);
part(glow, 0, 0.52, 0.26, 0.42, 0.14, 0.04);
part(glow, 0, 0.06, -0.26, 0.26, 0.26, 0.12);
const legs = [-0.17, 0.17].map((x) => part(suit, x, -0.42, 0, 0.22, 0.36, 0.26));
scene.add(hero);

const player = createAABB(new THREE.Vector3(), 0.62, 1.2, 0.62);
const velocity = new THREE.Vector3();
let sinceGrounded = Infinity;
let sinceJumpPressed = Infinity;
let facing = 0;
let hurt = 0;

const orbMaterial = new THREE.MeshStandardMaterial({ color: 0xffd84d, emissive: 0xffb020, emissiveIntensity: 2.2 });
const orbs = Array.from({ length: ORBS }, () => {
  const mesh = new THREE.Mesh(unitBox, orbMaterial);
  mesh.scale.setScalar(0.5);
  scene.add(mesh);
  return { mesh, home: new THREE.Vector3() };
});

interface Seeker {
  mesh: THREE.Group;
  box: AABB;
  velocity: THREE.Vector3;
  active: boolean;
}
const seekerMaterial = new THREE.MeshStandardMaterial({ color: 0xc4183f, emissive: 0xff2d55, emissiveIntensity: 0.7 });
const eyeMaterial = new THREE.MeshBasicMaterial({ color: new THREE.Color(0xfff2c0).multiplyScalar(2) });
const seekers: Seeker[] = Array.from({ length: MAX_SEEKERS }, () => {
  const mesh = new THREE.Group();
  const body = new THREE.Mesh(unitBox, seekerMaterial);
  body.scale.setScalar(0.9);
  body.castShadow = true;
  mesh.add(body);
  for (const x of [-0.2, 0.2]) {
    const eye = new THREE.Mesh(unitBox, eyeMaterial);
    eye.scale.set(0.15, 0.22, 0.05);
    eye.position.set(x, 0.12, 0.46);
    mesh.add(eye);
  }
  scene.add(mesh);
  return { mesh, box: createAABB(new THREE.Vector3(), 0.9, 0.9, 0.9), velocity: new THREE.Vector3(), active: false };
});

const PARTICLES = 90;
const particleMesh = new THREE.InstancedMesh(unitBox, new THREE.MeshBasicMaterial({ color: new THREE.Color(0xffd84d).multiplyScalar(1.8) }), PARTICLES);
particleMesh.frustumCulled = false;
scene.add(particleMesh);
const particles = Array.from({ length: PARTICLES }, () => ({ position: new THREE.Vector3(), velocity: new THREE.Vector3(), life: 0 }));
const dummy = new THREE.Object3D();
let nextParticle = 0;

function burst(position: THREE.Vector3, count: number): void {
  for (let i = 0; i < count; i += 1) {
    const particle = particles[nextParticle];
    nextParticle = (nextParticle + 1) % PARTICLES;
    if (!particle) continue;
    particle.position.copy(position);
    particle.velocity.randomDirection().multiplyScalar(2 + Math.random() * 5);
    particle.velocity.y += 4;
    particle.life = 1;
  }
}

// --- Game flow ---------------------------------------------------------------

let playing = false;
let score = 0;
let lives = LIVES;
let time = 0;
let best = 0;
let shake = 0;

function showStatus(): void {
  ui.setScore(score, 'Orbs');
  ui.setStatus(`${lives} ${lives === 1 ? 'life' : 'lives'}`);
}

function respawn(): void {
  player.center.set(0, 6, 0);
  velocity.set(0, 0, 0);
  sinceGrounded = Infinity;
  sinceJumpPressed = Infinity;
}

function startRound(): void {
  score = 0;
  lives = LIVES;
  time = 0;
  hurt = 1.5;
  respawn();
  for (const orb of orbs) openSpot(orb.home, 0.8, player.center, 3);
  for (const seeker of seekers) seeker.active = seeker.mesh.visible = false;
  showStatus();
  ui.hideOverlay();
  playing = true;
  canvas?.focus();
}

function loseLife(): void {
  lives -= 1;
  hurt = 1.8;
  shake = 1;
  audio.playHit();
  showStatus();
  if (lives > 0) return;
  playing = false;
  best = Math.max(best, score);
  audio.playGameOver();
  ui.showOverlay({
    title: 'The seekers got you',
    message: `${score} orbs in ${Math.floor(time)} seconds. Best this session: ${best}.`,
    buttonLabel: 'Play again',
    onAction: startRound,
  });
}

function updatePlayer(dt: number): void {
  const move = input.axis();
  const response = 1 - Math.exp(-13 * dt);
  velocity.x += (move.x * TUNING.speed - velocity.x) * response;
  velocity.z += (-move.y * TUNING.speed - velocity.z) * response;
  sinceGrounded += dt;
  sinceJumpPressed = input.wasPressed('jump') ? 0 : sinceJumpPressed + dt;
  if (sinceJumpPressed < JUMP_BUFFER_SECONDS && sinceGrounded < COYOTE_SECONDS) {
    velocity.y = TUNING.jump;
    sinceGrounded = Infinity;
    sinceJumpPressed = Infinity;
    audio.playJump();
  }
  applyGravity(velocity, dt, TUNING.gravity);
  const { grounded } = moveAndCollide(player, velocity, solidsNear(player.center), dt);
  if (grounded) sinceGrounded = 0;
  if (player.center.y > -14) return;
  loseLife();
  respawn();
}

const chase = new THREE.Vector3();
function updateSeekers(dt: number): void {
  const wanted = Math.min(MAX_SEEKERS, 1 + Math.floor(time / SEEKER_EVERY));
  const speed = Math.min(3.2 + time * 0.035, 6.8);
  seekers.forEach((seeker, index) => {
    const { center } = seeker.box;
    if (!seeker.active) {
      if (index >= wanted) return;
      openSpot(center, 5, player.center, 8);
      seeker.velocity.set(0, 0, 0);
      seeker.active = seeker.mesh.visible = true;
    }
    chase.subVectors(player.center, center).setY(0);
    if (chase.lengthSq() > 0.01) chase.normalize();
    // Keep the pack from merging into one cube.
    for (const other of seekers) {
      if (other === seeker || !other.active) continue;
      const dx = center.x - other.box.center.x;
      const dz = center.z - other.box.center.z;
      const gap = Math.hypot(dx, dz);
      if (gap > 0.01 && gap < 1.6) chase.set(chase.x + (dx / gap) * 0.8, 0, chase.z + (dz / gap) * 0.8);
    }
    const response = 1 - Math.exp(-4 * dt);
    seeker.velocity.x += (chase.x * speed - seeker.velocity.x) * response;
    seeker.velocity.z += (chase.z * speed - seeker.velocity.z) * response;
    applyGravity(seeker.velocity, dt, TUNING.gravity);
    const { grounded, hitWall } = moveAndCollide(seeker.box, seeker.velocity, solidsNear(center), dt);
    if (grounded && hitWall) seeker.velocity.y = 9;
    if (center.y < -14) seeker.active = seeker.mesh.visible = false;
    if (hurt === 0 && sphereIntersectsAABB({ center, radius: 0.5 }, player)) {
      velocity.set(chase.x * 14, 8, chase.z * 14);
      loseLife();
    }
  });
}

engine.onUpdate((dt, elapsed) => {
  shake *= Math.exp(-6 * dt);
  for (const [index, orb] of orbs.entries()) {
    orb.mesh.position.copy(orb.home);
    orb.mesh.position.y += Math.sin(elapsed * 2.4 + index * 1.7) * 0.18;
    orb.mesh.rotation.set(elapsed + index, elapsed * 1.6, 0);
  }
  for (const mesh of clouds) mesh.position.applyAxisAngle(THREE.Object3D.DEFAULT_UP, dt * 0.012);
  particles.forEach((particle, index) => {
    if (particle.life > 0) {
      particle.life -= dt * 1.6;
      particle.velocity.y -= 16 * dt;
      particle.position.addScaledVector(particle.velocity, dt);
    }
    dummy.position.copy(particle.position);
    dummy.scale.setScalar(Math.max(particle.life, 0) * 0.2);
    dummy.updateMatrix();
    particleMesh.setMatrixAt(index, dummy.matrix);
  });
  particleMesh.instanceMatrix.needsUpdate = true;
  if (!playing) return;

  time += dt;
  hurt = Math.max(0, hurt - dt);
  updatePlayer(dt);
  if (playing) updateSeekers(dt);
  for (const orb of orbs) {
    if (!sphereIntersectsAABB({ center: orb.mesh.position, radius: 0.5 }, player)) continue;
    burst(orb.mesh.position, 16);
    openSpot(orb.home, 0.8, player.center, 5);
    score += 1;
    audio.playCollect();
    showStatus();
  }
});

const cameraTarget = new THREE.Vector3(0, 1, 0);
engine.onRender((frameDelta) => {
  const pace = Math.hypot(velocity.x, velocity.z);
  if (pace > 1) facing = Math.atan2(velocity.x, velocity.z);
  const turn = Math.atan2(Math.sin(facing - hero.rotation.y), Math.cos(facing - hero.rotation.y));
  hero.rotation.y += turn * (1 - Math.exp(-14 * frameDelta));
  hero.position.copy(player.center);
  hero.visible = hurt === 0 || Math.floor(hurt * 12) % 2 === 0;
  legs.forEach((leg, index) => {
    leg.position.z = Math.sin(engine.elapsed * 16 + index * Math.PI) * 0.2 * Math.min(1, pace / 5);
  });
  for (const seeker of seekers) {
    if (!seeker.active) continue;
    seeker.mesh.position.copy(seeker.box.center);
    seeker.mesh.rotation.y = Math.atan2(player.center.x - seeker.box.center.x, player.center.z - seeker.box.center.z);
  }
  cameraTarget.lerp(player.center, 1 - Math.exp(-6 * frameDelta));
  const distance = camera.aspect < 1 ? 1.35 : 1;
  camera.position.set(
    cameraTarget.x + (Math.random() - 0.5) * shake * 0.6,
    Math.max(cameraTarget.y, 0) + 11 * distance,
    cameraTarget.z + 13.5 * distance,
  );
  camera.lookAt(cameraTarget.x, Math.max(cameraTarget.y, 0), cameraTarget.z);
  lighting.follow(cameraTarget);
});

respawn();
for (const orb of orbs) openSpot(orb.home, 0.8, player.center, 3);
for (const seeker of seekers) seeker.mesh.visible = false;
ui.showOverlay({
  title: 'Voxel Arena',
  message: 'Grab the golden cubes and stay away from the seekers.\nWASD or arrows to run, Space to jump. You have three lives.',
  buttonLabel: 'Play',
  onAction: startRound,
});
engine.start();
