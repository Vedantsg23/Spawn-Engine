import * as THREE from 'three';
import '../style.css';
import { AudioSynth } from '../engine/Audio';
import { Engine } from '../engine/Engine';
import { Input } from '../engine/Input';
import { addSky, setupLighting } from '../engine/Lighting';
import { sphereIntersectsSphere } from '../engine/Physics';
import { UI } from '../engine/UI';

const TUNING = {
  speed: 17,
  fireRate: 7,
  asteroidSpeed: 20,
  sky: 0x1b2560,
};

const BOUNDS = { x: 11, y: 6 };
const BOLT_SPEED = 75;
const SPAWN_Z = -130;
const MAX_ASTEROIDS = 40;
const MAX_BOLTS = 40;

const canvas = document.querySelector<HTMLCanvasElement>('#game');
if (!canvas) throw new Error('Missing #game canvas');

const input = new Input(canvas);
const engine = new Engine({ canvas, input, fov: 62, bloom: 0.6 });
setupLighting(engine.scene, { sky: TUNING.sky, fogNear: 70, fogFar: 150, shadowRange: 16 });
addSky(engine.scene, { top: 0x05060f, horizon: TUNING.sky, stars: 1 });
const audio = new AudioSynth(0.3);
const ui = new UI();
const { scene, camera } = engine;

// --- Ship --------------------------------------------------------------------

const hull = new THREE.MeshStandardMaterial({ color: 0xd9e6f2, roughness: 0.45, metalness: 0.35, flatShading: true });
const accent = new THREE.MeshStandardMaterial({ color: 0x22e3ff, emissive: 0x0bb4d6, emissiveIntensity: 2, flatShading: true });
const ship = new THREE.Group();
const nose = new THREE.Mesh(new THREE.ConeGeometry(0.55, 2.6, 6), hull);
nose.rotation.x = -Math.PI / 2;
const wings = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.12, 0.9), hull);
wings.position.z = 0.6;
const cockpit = new THREE.Mesh(new THREE.OctahedronGeometry(0.36), accent);
cockpit.position.set(0, 0.36, 0.1);
const flame = new THREE.Mesh(new THREE.ConeGeometry(0.32, 1.5, 6), new THREE.MeshBasicMaterial({ color: new THREE.Color(0xff9a4d).multiplyScalar(2.4) }));
flame.rotation.x = Math.PI / 2;
flame.position.z = 1.9;
ship.add(nose, wings, cockpit, flame);
for (const side of [-1, 1]) {
  const tip = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.6, 1.1), accent);
  tip.position.set(side * 1.7, 0.1, 0.6);
  ship.add(tip);
}
ship.traverse((part) => (part.castShadow = true));
scene.add(ship);

// --- Backdrop ----------------------------------------------------------------

// Fog would hide something this far away, so the planet's materials skip it.
const planet = new THREE.Group();
const planetBody = new THREE.Mesh(
  new THREE.IcosahedronGeometry(30, 3),
  new THREE.MeshStandardMaterial({ color: 0xc06bd8, emissive: 0x3a1a6a, emissiveIntensity: 0.6, flatShading: true, fog: false }),
);
const planetRing = new THREE.Mesh(
  new THREE.RingGeometry(38, 52, 72),
  new THREE.MeshBasicMaterial({ color: 0x8fb8ff, side: THREE.DoubleSide, transparent: true, opacity: 0.32, fog: false }),
);
planetRing.rotation.set(-1.25, 0.3, 0);
planet.add(planetBody, planetRing);
planet.position.set(66, 34, -190);
scene.add(planet);

// --- Pools -------------------------------------------------------------------

interface Body {
  mesh: THREE.Mesh;
  velocity: THREE.Vector3;
  radius: number;
  hits: number;
  active: boolean;
}

function createPool(count: number, geometry: THREE.BufferGeometry, material: THREE.Material): Body[] {
  return Array.from({ length: count }, () => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.visible = false;
    scene.add(mesh);
    return { mesh, velocity: new THREE.Vector3(), radius: 0.3, hits: 1, active: false };
  });
}

function setActive(item: Body, active: boolean): void {
  item.active = active;
  item.mesh.visible = active;
}

const rock = new THREE.MeshStandardMaterial({ color: 0xb39ab8, roughness: 0.9, flatShading: true });
const asteroids = createPool(MAX_ASTEROIDS, new THREE.DodecahedronGeometry(1), rock);
const bolts = createPool(MAX_BOLTS, new THREE.BoxGeometry(0.14, 0.14, 1.7), new THREE.MeshBasicMaterial({ color: new THREE.Color(0x34f5a4).multiplyScalar(2.4) }));
const sparks = createPool(90, new THREE.TetrahedronGeometry(0.22), new THREE.MeshBasicMaterial({ color: new THREE.Color(0xffa24d).multiplyScalar(2) }));

const STARS = 500;
const starPositions = new Float32Array(STARS * 3);
for (let i = 0; i < STARS; i += 1) {
  const angle = Math.random() * Math.PI * 2;
  const radius = 18 + Math.random() * 60;
  starPositions.set([Math.cos(angle) * radius, Math.sin(angle) * radius, -Math.random() * 160 + 10], i * 3);
}
const starGeometry = new THREE.BufferGeometry();
starGeometry.setAttribute('position', new THREE.BufferAttribute(starPositions, 3));
const stars = new THREE.Points(starGeometry, new THREE.PointsMaterial({ color: 0xcfe9ff, size: 0.28, fog: false }));
stars.frustumCulled = false;
scene.add(stars);

// --- Game flow ---------------------------------------------------------------

const velocity = new THREE.Vector3();
let playing = false;
let score = 0;
let shields = 3;
let time = 0;
let spawnTimer = 0;
let fireTimer = 0;
let invulnerable = 0;
let shake = 0;

function startMission(): void {
  for (const item of [...asteroids, ...bolts, ...sparks]) setActive(item, false);
  ship.position.set(0, 0, 0);
  ship.visible = true;
  velocity.set(0, 0, 0);
  score = 0;
  shields = 3;
  time = 0;
  spawnTimer = 0.6;
  invulnerable = 1;
  playing = true;
  ui.setScore(0);
  ui.hideOverlay();
  canvas?.focus();
}

function explode(position: THREE.Vector3, amount: number): void {
  let left = amount;
  for (const spark of sparks) {
    if (left === 0) break;
    if (spark.active) continue;
    setActive(spark, true);
    spark.mesh.position.copy(position);
    spark.mesh.scale.setScalar(1);
    spark.velocity.randomDirection().multiplyScalar(5 + Math.random() * 11);
    left -= 1;
  }
}

function spawnAsteroid(): void {
  const asteroid = asteroids.find((item) => !item.active);
  if (!asteroid) return;
  const size = THREE.MathUtils.randFloat(0.9, 2.7);
  // A third of the rocks are aimed at the ship, so standing still is never safe.
  const aimed = Math.random() < 0.35;
  asteroid.mesh.position.set(
    aimed ? ship.position.x : THREE.MathUtils.randFloatSpread(BOUNDS.x * 2.3),
    aimed ? ship.position.y : THREE.MathUtils.randFloatSpread(BOUNDS.y * 2.3),
    SPAWN_Z,
  );
  asteroid.mesh.scale.setScalar(size);
  asteroid.radius = size;
  asteroid.hits = size > 1.8 ? 2 : 1;
  asteroid.velocity.set(0, 0, TUNING.asteroidSpeed + Math.min(time * 0.35, 24) + Math.random() * 8);
  setActive(asteroid, true);
}

function fire(): void {
  for (const side of [-1, 1]) {
    const bolt = bolts.find((item) => !item.active);
    if (!bolt) return;
    bolt.mesh.position.copy(ship.position).add(new THREE.Vector3(side * 1.1, 0, -1));
    setActive(bolt, true);
  }
  audio.playJump();
}

function takeHit(): void {
  shields -= 1;
  invulnerable = 1.5;
  shake = 1;
  explode(ship.position, 22);
  audio.playHit();
  if (shields > 0) return;
  playing = false;
  ship.visible = false;
  audio.playGameOver();
  ui.showOverlay({
    title: 'Ship destroyed',
    message: `Score ${score}. You lasted ${Math.floor(time)} seconds.`,
    buttonLabel: 'Launch again',
    onAction: startMission,
  });
}

function updateShip(dt: number): void {
  const move = input.axis();
  const response = 1 - Math.exp(-9 * dt);
  velocity.x += (move.x * TUNING.speed - velocity.x) * response;
  velocity.y += (move.y * TUNING.speed * 0.8 - velocity.y) * response;
  ship.position.addScaledVector(velocity, dt);
  ship.position.x = THREE.MathUtils.clamp(ship.position.x, -BOUNDS.x, BOUNDS.x);
  ship.position.y = THREE.MathUtils.clamp(ship.position.y, -BOUNDS.y, BOUNDS.y);

  fireTimer -= dt;
  const firing = input.isDown('jump') || input.isDown('fire') || input.wasPressed('fire');
  if (firing && fireTimer <= 0) {
    fireTimer = 1 / TUNING.fireRate;
    fire();
  }
}

function updateAsteroids(dt: number): void {
  for (const asteroid of asteroids) {
    if (!asteroid.active) continue;
    const { position, rotation } = asteroid.mesh;
    position.addScaledVector(asteroid.velocity, dt);
    rotation.x += dt * 1.2;
    rotation.y += dt * 0.8;
    if (position.z > 14) {
      setActive(asteroid, false);
      continue;
    }
    const rockSphere = { center: position, radius: asteroid.radius };
    for (const bolt of bolts) {
      if (!bolt.active || !sphereIntersectsSphere(rockSphere, { center: bolt.mesh.position, radius: 0.9 })) continue;
      setActive(bolt, false);
      asteroid.hits -= 1;
      if (asteroid.hits > 0) continue;
      setActive(asteroid, false);
      explode(position, 10);
      score += asteroid.radius > 1.8 ? 25 : 10;
      audio.playCollect();
      break;
    }
    if (!asteroid.active || !playing || invulnerable > 0) continue;
    if (sphereIntersectsSphere(rockSphere, { center: ship.position, radius: 0.75 })) {
      setActive(asteroid, false);
      takeHit();
    }
  }
}

engine.onUpdate((dt, elapsed) => {
  for (let i = 0; i < STARS; i += 1) {
    const z = (starPositions[i * 3 + 2] ?? 0) + 32 * dt;
    starPositions[i * 3 + 2] = z > 12 ? -150 : z;
  }
  starGeometry.attributes.position!.needsUpdate = true;

  for (const bolt of bolts) {
    if (!bolt.active) continue;
    bolt.mesh.position.z -= BOLT_SPEED * dt;
    if (bolt.mesh.position.z < SPAWN_Z) setActive(bolt, false);
  }
  for (const spark of sparks) {
    if (!spark.active) continue;
    spark.mesh.position.addScaledVector(spark.velocity, dt);
    spark.mesh.scale.multiplyScalar(Math.exp(-3.5 * dt));
    if (spark.mesh.scale.x < 0.06) setActive(spark, false);
  }

  if (playing) {
    time += dt;
    invulnerable = Math.max(0, invulnerable - dt);
    updateShip(dt);
    spawnTimer -= dt;
    if (spawnTimer <= 0) {
      spawnAsteroid();
      spawnTimer = Math.max(0.14, 0.5 - time * 0.006);
    }
  }
  updateAsteroids(dt);
  planetBody.rotation.y = elapsed * 0.03;
  flame.scale.y = 1 + Math.sin(elapsed * 45) * 0.2;
  if (playing) {
    ship.visible = invulnerable === 0 || Math.floor(elapsed * 14) % 2 === 0;
    ui.setScore(score);
    ui.setStatus(`Shields ${shields}`);
  }
});

const cameraTarget = new THREE.Vector3();
engine.onRender((frameDelta) => {
  ship.rotation.z = -velocity.x * 0.035;
  ship.rotation.x = velocity.y * 0.025;
  shake *= Math.exp(-6 * frameDelta);
  cameraTarget.lerp(ship.position, 1 - Math.exp(-5 * frameDelta));
  camera.position.set(
    cameraTarget.x * 0.7 + (Math.random() - 0.5) * shake,
    cameraTarget.y * 0.7 + 3.2 + (Math.random() - 0.5) * shake,
    11,
  );
  camera.lookAt(cameraTarget.x * 0.8, cameraTarget.y * 0.8, -14);
});

ui.showOverlay({
  title: 'Low-Poly Space Shooter',
  message: 'Break the asteroids before they break you.\nWASD or arrows to fly, hold Space or click to fire.',
  buttonLabel: 'Launch',
  onAction: startMission,
});
engine.start();
