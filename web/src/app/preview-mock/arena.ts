import * as THREE from 'three';

export interface ArenaState {
  phase: 'ready' | 'playing' | 'over';
  score: number;
  best: number;
  time: number;
}

const ARENA_RADIUS = 9;
const ROUND_SECONDS = 45;
const STEP = 1 / 60;
const CRYSTALS = 6;
const SPARKS = 90;
const KEYS: Record<string, readonly [number, number]> = {
  KeyW: [0, -1],
  ArrowUp: [0, -1],
  KeyS: [0, 1],
  ArrowDown: [0, 1],
  KeyA: [-1, 0],
  ArrowLeft: [-1, 0],
  KeyD: [1, 0],
  ArrowRight: [1, 0],
};

/**
 * Crystal Rush: a complete small game that needs nothing but Three.js. It plays when
 * /preview-mock is opened without a sandbox. Returns `start` and `dispose`.
 */
export function createArena(canvas: HTMLCanvasElement, onChange: (state: ArenaState) => void) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.NeutralToneMapping;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x15123a);
  scene.fog = new THREE.Fog(0x15123a, 20, 46);
  const camera = new THREE.PerspectiveCamera(48, 1, 0.1, 100);

  scene.add(new THREE.HemisphereLight(0xb7d4ff, 0x39435c, 1.6));
  const sun = new THREE.DirectionalLight(0xffffff, 2.4);
  sun.position.set(6, 14, 8);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  sun.shadow.camera.left = sun.shadow.camera.bottom = -12;
  sun.shadow.camera.right = sun.shadow.camera.top = 12;
  scene.add(sun);

  const add = <T extends THREE.BufferGeometry, M extends THREE.Material>(geometry: T, material: M, shadow = true): THREE.Mesh<T, M> => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.castShadow = mesh.receiveShadow = shadow;
    scene.add(mesh);
    return mesh;
  };

  add(new THREE.CylinderGeometry(ARENA_RADIUS, ARENA_RADIUS * 0.94, 0.8, 40), new THREE.MeshStandardMaterial({ color: 0x31416a, flatShading: true })).position.y = -0.4;
  const rock = add(new THREE.ConeGeometry(ARENA_RADIUS * 0.92, 8, 11, 3), new THREE.MeshStandardMaterial({ color: 0x141a23, flatShading: true }));
  rock.rotation.x = Math.PI;
  rock.position.y = -4.8;
  for (const radius of [3, 5, 7]) {
    const ring = add(new THREE.TorusGeometry(radius, 0.02, 6, 80), new THREE.MeshBasicMaterial({ color: 0x8b5cf6 }), false);
    ring.rotation.x = Math.PI / 2;
  }
  const rim = add(new THREE.TorusGeometry(ARENA_RADIUS, 0.06, 8, 96), new THREE.MeshBasicMaterial({ color: 0x22e3ff }), false);
  rim.rotation.x = Math.PI / 2;

  const player = add(
    new THREE.BoxGeometry(0.9, 0.9, 0.9),
    new THREE.MeshStandardMaterial({ color: 0x22e3ff, emissive: 0x0d93a8, emissiveIntensity: 0.9, roughness: 0.3 }),
  );
  const velocity = new THREE.Vector3();
  let squash = 0;

  const crystalGeometry = new THREE.OctahedronGeometry(0.42);
  const crystalMaterial = new THREE.MeshStandardMaterial({ color: 0x34f5a4, emissive: 0x34f5a4, emissiveIntensity: 1.1, flatShading: true });
  const crystals = Array.from({ length: CRYSTALS }, () => add(crystalGeometry, crystalMaterial));

  // Two bars sweep around the center. Jump over them.
  const barMaterial = new THREE.MeshStandardMaterial({ color: 0xff4d6d, emissive: 0xff2d55, emissiveIntensity: 1.2 });
  const bars = [0, Math.PI].map((angle) => {
    const bar = add(new THREE.BoxGeometry(ARENA_RADIUS - 0.8, 0.45, 0.35), barMaterial);
    bar.geometry.translate((ARENA_RADIUS - 0.8) / 2 + 0.5, 0, 0);
    bar.position.y = 0.3;
    bar.rotation.y = angle;
    return bar;
  });
  const hub = add(new THREE.CylinderGeometry(0.5, 0.65, 1.1, 8), new THREE.MeshStandardMaterial({ color: 0x3a2230, flatShading: true }));
  hub.position.y = 0.55;

  const sparkPositions = new Float32Array(SPARKS * 3).fill(-50);
  const sparkVelocities = Array.from({ length: SPARKS }, () => new THREE.Vector3());
  const sparkGeometry = new THREE.BufferGeometry();
  sparkGeometry.setAttribute('position', new THREE.BufferAttribute(sparkPositions, 3));
  const sparks = new THREE.Points(sparkGeometry, new THREE.PointsMaterial({ color: 0x9dffd6, size: 0.14 }));
  sparks.frustumCulled = false;
  scene.add(sparks);
  let nextSpark = 0;

  const state: ArenaState = { phase: 'ready', score: 0, best: 0, time: ROUND_SECONDS };
  const held = new Set<string>();
  let jumpBuffer = 0;
  let stunned = 0;
  let shake = 0;
  let elapsed = 0;
  let touchOrigin: { id: number; x: number; y: number; moved: boolean } | null = null;
  const touch = new THREE.Vector2();
  const wish = new THREE.Vector3();
  const cameraGoal = new THREE.Vector3();
  let audio: AudioContext | null = null;

  const beep = (from: number, to: number, length: number, type: OscillatorType): void => {
    if (!audio) return;
    const oscillator = audio.createOscillator();
    const gain = audio.createGain();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(from, audio.currentTime);
    oscillator.frequency.exponentialRampToValueAtTime(to, audio.currentTime + length);
    gain.gain.setValueAtTime(0.12, audio.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + length);
    oscillator.connect(gain).connect(audio.destination);
    oscillator.start();
    oscillator.stop(audio.currentTime + length);
  };
  const burst = (origin: THREE.Vector3, count: number): void => {
    for (let i = 0; i < count; i += 1) {
      const index = (nextSpark = (nextSpark + 1) % SPARKS);
      origin.toArray(sparkPositions, index * 3);
      sparkVelocities[index]?.set((Math.random() - 0.5) * 9, 2 + Math.random() * 6, (Math.random() - 0.5) * 9);
    }
  };
  const placeCrystal = (crystal: THREE.Mesh): void => {
    const angle = Math.random() * Math.PI * 2;
    const distance = 2 + Math.random() * (ARENA_RADIUS - 3);
    crystal.position.set(Math.cos(angle) * distance, 0.8, Math.sin(angle) * distance);
    crystal.scale.setScalar(0.01);
  };
  const notify = (): void => onChange({ ...state });

  const update = (): void => {
    elapsed += STEP;
    for (const crystal of crystals) {
      crystal.rotation.y += STEP * 2;
      crystal.scale.setScalar(Math.min(1, crystal.scale.x + STEP * 4));
    }
    for (let i = 0; i < SPARKS; i += 1) {
      const spark = sparkVelocities[i]!;
      if ((sparkPositions[i * 3 + 1] ?? -50) < -20) continue;
      spark.y -= 18 * STEP;
      sparkPositions[i * 3]! += spark.x * STEP;
      sparkPositions[i * 3 + 1]! += spark.y * STEP;
      sparkPositions[i * 3 + 2]! += spark.z * STEP;
    }
    sparkGeometry.getAttribute('position').needsUpdate = true;
    shake *= Math.exp(-7 * STEP);
    squash *= Math.exp(-10 * STEP);
    player.scale.set(1 + squash * 0.35, 1 - squash * 0.4, 1 + squash * 0.35);
    if (state.phase !== 'playing') return;

    const before = Math.ceil(state.time);
    state.time = Math.max(0, state.time - STEP);
    stunned = Math.max(0, stunned - STEP);
    jumpBuffer = Math.max(0, jumpBuffer - STEP);

    wish.set(touch.x, 0, touch.y);
    for (const key of held) {
      const direction = KEYS[key];
      if (direction) wish.set(wish.x + direction[0], 0, wish.z + direction[1]);
    }
    if (wish.lengthSq() > 1) wish.normalize();
    const control = stunned > 0 ? 1.5 : 11;
    velocity.x += (wish.x * 8.5 - velocity.x) * (1 - Math.exp(-control * STEP));
    velocity.z += (wish.z * 8.5 - velocity.z) * (1 - Math.exp(-control * STEP));
    velocity.y -= 30 * STEP;
    player.position.addScaledVector(velocity, STEP);

    const overFloor = Math.hypot(player.position.x, player.position.z) < ARENA_RADIUS;
    if (overFloor && player.position.y <= 0.45 && player.position.y > -0.4) {
      if (velocity.y < -6) squash = 1;
      player.position.y = 0.45;
      velocity.y = 0;
      if (jumpBuffer > 0) {
        velocity.y = 11.5;
        jumpBuffer = 0;
        beep(260, 540, 0.14, 'triangle');
      }
    }
    if (player.position.y < -9) {
      state.time = Math.max(0, state.time - 5);
      player.position.set(0, 5, 3);
      velocity.set(0, 0, 0);
      beep(200, 60, 0.35, 'sawtooth');
    }
    player.rotation.y += velocity.x * STEP * 0.35;

    const barSpeed = 0.9 + (1 - state.time / ROUND_SECONDS) * 1.5;
    for (const bar of bars) {
      bar.rotation.y += barSpeed * STEP;
      // Distance from the player to the bar's center line, in the bar's own space.
      const cos = Math.cos(bar.rotation.y);
      const sin = Math.sin(bar.rotation.y);
      const along = player.position.x * cos - player.position.z * sin;
      const across = player.position.x * sin + player.position.z * cos;
      if (stunned === 0 && along > 0.4 && along < ARENA_RADIUS && Math.abs(across) < 0.62 && player.position.y < 0.95) {
        stunned = 0.8;
        shake = 1;
        const side = 9 * Math.sign(across || 1);
        velocity.set(sin * side, 6, cos * side);
        state.score = Math.max(0, state.score - 1);
        beep(180, 50, 0.28, 'sawtooth');
        notify();
      }
    }
    for (const crystal of crystals) {
      if (crystal.position.distanceToSquared(player.position) > 1.05) continue;
      state.score += 1;
      burst(crystal.position, 14);
      placeCrystal(crystal);
      beep(620 + (state.score % 6) * 90, 1240, 0.16, 'sine');
      notify();
    }
    if (state.time === 0) {
      state.phase = 'over';
      state.best = Math.max(state.best, state.score);
      beep(420, 90, 0.7, 'triangle');
      notify();
    } else if (Math.ceil(state.time) !== before) {
      notify();
    }
  };

  let accumulator = 0;
  let previous = performance.now();
  const frame = (now: number): void => {
    const delta = Math.min((now - previous) / 1000, 0.1);
    accumulator += delta;
    previous = now;
    while (accumulator >= STEP) {
      update();
      accumulator -= STEP;
    }
    const portrait = camera.aspect < 1 ? 1.5 : 1;
    cameraGoal.set(player.position.x * 0.35, 10.5 * portrait, 11.5 * portrait + player.position.z * 0.3);
    camera.position.lerp(cameraGoal, 1 - Math.exp(-5 * delta));
    camera.position.x += (Math.random() - 0.5) * shake * 0.35;
    camera.lookAt(player.position.x * 0.3, 0, player.position.z * 0.3);
    rim.material.color.setHSL(0.52 + Math.sin(elapsed * 0.4) * 0.08, 1, 0.56);
    renderer.render(scene, camera);
  };

  const resize = (): void => {
    const { clientWidth, clientHeight } = canvas;
    if (clientWidth === 0 || clientHeight === 0) return;
    renderer.setSize(clientWidth, clientHeight, false);
    camera.aspect = clientWidth / clientHeight;
    camera.updateProjectionMatrix();
  };

  const start = (): void => {
    audio ??= new AudioContext();
    void audio.resume();
    Object.assign(state, { phase: 'playing', score: 0, time: ROUND_SECONDS });
    player.position.set(0, 3, 4);
    velocity.set(0, 0, 0);
    stunned = 0;
    jumpBuffer = 0;
    bars.forEach((bar, index) => (bar.rotation.y = index * Math.PI));
    crystals.forEach(placeCrystal);
    canvas.focus();
    notify();
  };

  const listeners = new AbortController();
  const { signal } = listeners;
  window.addEventListener(
    'keydown',
    (event) => {
      if (state.phase !== 'playing') return;
      if (event.code in KEYS || event.code === 'Space') event.preventDefault();
      if (event.code === 'Space' && !event.repeat) jumpBuffer = 0.14;
      held.add(event.code);
    },
    { signal },
  );
  window.addEventListener('keyup', (event) => held.delete(event.code), { signal });
  window.addEventListener('blur', () => held.clear(), { signal });
  canvas.addEventListener(
    'pointerdown',
    (event) => {
      canvas.setPointerCapture(event.pointerId);
      touchOrigin = { id: event.pointerId, x: event.clientX, y: event.clientY, moved: false };
    },
    { signal },
  );
  canvas.addEventListener(
    'pointermove',
    (event) => {
      if (touchOrigin?.id !== event.pointerId) return;
      touch.set((event.clientX - touchOrigin.x) / 60, (event.clientY - touchOrigin.y) / 60).clampLength(0, 1);
      touchOrigin.moved ||= touch.length() > 0.2;
    },
    { signal },
  );
  const release = (event: PointerEvent): void => {
    if (touchOrigin?.id !== event.pointerId) return;
    if (!touchOrigin.moved) jumpBuffer = 0.14;
    touchOrigin = null;
    touch.set(0, 0);
  };
  canvas.addEventListener('pointerup', release, { signal });
  canvas.addEventListener('pointercancel', release, { signal });

  const observer = new ResizeObserver(resize);
  observer.observe(canvas);
  resize();
  player.position.set(0, 0.45, 4);
  camera.position.set(0, 10.5, 11.5);
  crystals.forEach(placeCrystal);
  renderer.setAnimationLoop(frame);

  return {
    start,
    dispose: (): void => {
      renderer.setAnimationLoop(null);
      observer.disconnect();
      listeners.abort();
      void audio?.close();
      scene.traverse((object) => {
        if (!(object instanceof THREE.Mesh || object instanceof THREE.Points)) return;
        object.geometry.dispose();
        for (const material of [object.material].flat()) material.dispose();
      });
      renderer.dispose();
    },
  };
}
