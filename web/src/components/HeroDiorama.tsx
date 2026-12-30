'use client';

import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { Component, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import * as THREE from 'three';
import type { WorldId } from '@/lib/starters';
import { Dust, Island, Satellites } from './diorama/Islands';
import { createBeamUniforms, SpawnBeam } from './diorama/SpawnBeam';
import { Worlds } from './diorama/Worlds';

interface HeroDioramaProps {
  world: WorldId;
  accent: string;
  /** Raised by the page when the person types or submits. The scene lets it decay. */
  pulse: RefObject<number>;
  /** Empty part of the page that the central island should sit in. */
  anchor: RefObject<HTMLElement | null>;
  reducedMotion: boolean;
}

const STAGE_Y = -1.95;
const STAGE_SCALE = 0.82;
const CAMERA_HOME = new THREE.Vector3(0, 2.9, 15);

const LOOK_AT = new THREE.Vector3(0, 0.9, 0);
const FOV = 35;
/** How far down the anchor the island's surface sits, from 0 to 1. */
const ANCHOR_POINT = 0.76;

/** Where the island's surface lands on the screen from the home position, from 0 (top) to 1. */
function homeHeight(): number {
  const camera = new THREE.PerspectiveCamera(FOV, 1, 0.1, 60);
  camera.position.copy(CAMERA_HOME);
  camera.lookAt(LOOK_AT);
  camera.updateMatrixWorld();
  return 0.5 - new THREE.Vector3(0, STAGE_Y, 0).project(camera).y / 2;
}
const HOME_HEIGHT = homeHeight();

function Scene({ world, accent, pulse, anchor, reducedMotion }: HeroDioramaProps) {
  const uniforms = useMemo(createBeamUniforms, []);
  const target = useMemo(() => new THREE.Color(accent), [accent]);
  const crystals = useMemo(
    () => new THREE.MeshStandardMaterial({ color: accent, emissive: accent, emissiveIntensity: 1.5, flatShading: true, roughness: 0.2 }),
    // The material is recolored every frame below, so it is only created once.
    [],
  );
  const stage = useRef<THREE.Group>(null);
  const turntable = useRef<THREE.Group>(null);
  const strike = useRef<THREE.PointLight>(null);
  const rim = useRef<THREE.PointLight>(null);
  const mouse = useRef(new THREE.Vector2());
  const impact = useMemo(() => new THREE.Vector3(), []);
  const { width, height } = useThree((state) => state.size);

  // Listen on the window, because the page content covers the canvas.
  useEffect(() => {
    if (reducedMotion) return;
    const onMove = (event: PointerEvent): void => {
      mouse.current.set((event.clientX / window.innerWidth) * 2 - 1, (event.clientY / window.innerHeight) * 2 - 1);
    };
    window.addEventListener('pointermove', onMove, { passive: true });
    return () => window.removeEventListener('pointermove', onMove);
  }, [reducedMotion]);

  // Narrow screens see less of the width, so shrink the island to fit.
  const fit = THREE.MathUtils.clamp((width / height) * 0.95, 0.56, 1);

  useFrame(({ camera, clock }, frameDelta) => {
    const delta = Math.min(frameDelta, 0.05);
    const time = clock.elapsedTime;
    const ease = 1 - Math.exp(-2.6 * delta);

    camera.position.x += (CAMERA_HOME.x + mouse.current.x * 1.5 - camera.position.x) * ease;
    camera.position.y += (CAMERA_HOME.y - mouse.current.y * 0.8 - camera.position.y) * ease;
    camera.position.z = CAMERA_HOME.z;
    camera.lookAt(LOOK_AT);
    if (anchor.current && camera instanceof THREE.PerspectiveCamera) {
      const wanted = anchor.current.offsetTop + anchor.current.offsetHeight * ANCHOR_POINT;
      camera.setViewOffset(width, height, 0, HOME_HEIGHT * height - wanted, width, height);
    }

    if (stage.current && !reducedMotion) stage.current.position.y = STAGE_Y + Math.sin(time * 0.7) * 0.07;
    if (turntable.current && !reducedMotion) turntable.current.rotation.y = Math.sin(time * 0.16) * 0.5 - 0.35;

    pulse.current *= Math.exp(-3.4 * delta);
    uniforms.uTime.value = reducedMotion ? 4 : time;
    uniforms.uPulse.value += (Math.min(pulse.current, 2.4) - uniforms.uPulse.value) * (1 - Math.exp(-18 * delta));
    uniforms.uIgnite.value = reducedMotion ? 1 : Math.min(1, uniforms.uIgnite.value + delta / 1.5);
    uniforms.uColor.value.lerp(target, 1 - Math.exp(-3.5 * delta));
    crystals.color.copy(uniforms.uColor.value).multiplyScalar(0.35);
    crystals.emissive.copy(uniforms.uColor.value);

    const power = THREE.MathUtils.smoothstep(uniforms.uIgnite.value, 0.35, 1) * (1 + uniforms.uPulse.value * 0.8);
    crystals.emissiveIntensity = 0.75 * power;
    for (const light of [strike.current, rim.current]) light?.color.copy(uniforms.uColor.value);
    if (strike.current) strike.current.intensity = 42 * power;
    if (rim.current) rim.current.intensity = 90 * power;

    camera.updateMatrixWorld();
    if (stage.current) {
      stage.current.getWorldPosition(impact).project(camera);
      uniforms.uImpact.value.set(impact.x * 0.5 + 0.5, impact.y * 0.5 + 0.5);
    }
  });

  return (
    <>
      <fog attach="fog" args={['#0b0d10', 15, 36]} />
      <hemisphereLight args={['#b7d4ff', '#10141c', 1.5]} />
      <directionalLight
        position={[5, 9, 7]}
        intensity={2}
        castShadow
        shadow-mapSize={[1024, 1024]}
        shadow-radius={6}
        shadow-bias={-0.0006}
        shadow-camera-left={-6}
        shadow-camera-right={6}
        shadow-camera-top={6}
        shadow-camera-bottom={-6}
      />
      <SpawnBeam uniforms={uniforms} />
      <group ref={stage} position={[0, STAGE_Y, 0]} scale={fit * STAGE_SCALE}>
        <group ref={turntable} rotation={[0, -0.35, 0]}>
          <Island radius={2.45} depth={2.7} seed={5} crystals={13} crystalMaterial={crystals} />
          <Worlds active={world} still={reducedMotion} />
        </group>
        <pointLight ref={strike} position={[0, 3.6, 0.8]} distance={9} />
        <pointLight ref={rim} position={[0, 1.4, -4]} distance={12} />
      </group>
      <group scale={[fit, 1, 1]}>
        <Satellites crystalMaterial={crystals} still={reducedMotion} />
      </group>
      {!reducedMotion && <Dust time={uniforms.uTime} color={uniforms.uColor} pulse={uniforms.uPulse} />}
    </>
  );
}

function supportsWebGL(): boolean {
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
    return gl !== null;
  } catch {
    return false;
  }
}

/** If the scene fails, the CSS beam behind it stays and the page keeps working. */
class SceneBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }
  override render(): ReactNode {
    return this.state.failed ? null : this.props.children;
  }
}

export default function HeroDiorama(props: HeroDioramaProps) {
  const [canRender] = useState(supportsWebGL);
  if (!canRender) return null;
  return (
    <SceneBoundary>
      <Canvas
        shadows
        dpr={[1, 1.75]}
        camera={{ fov: FOV, near: 0.1, far: 60, position: CAMERA_HOME.toArray() }}
        gl={{ antialias: true, powerPreference: 'high-performance' }}
        aria-hidden="true"
      >
        <Scene {...props} />
      </Canvas>
    </SceneBoundary>
  );
}
