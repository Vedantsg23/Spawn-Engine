'use client';

import { useFrame } from '@react-three/fiber';
import { useMemo, useRef } from 'react';
import * as THREE from 'three';

function random(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 16807) % 2147483647;
    return state / 2147483647;
  };
}

/** Moves shared vertices together, so the low-poly surface stays closed. */
function roughen(geometry: THREE.BufferGeometry, amount: number, seed: number): THREE.BufferGeometry {
  const position = geometry.getAttribute('position');
  const next = random(seed);
  const offsets = new Map<string, THREE.Vector3>();
  for (let i = 0; i < position.count; i += 1) {
    const key = `${position.getX(i).toFixed(2)},${position.getY(i).toFixed(2)},${position.getZ(i).toFixed(2)}`;
    const offset = offsets.get(key) ?? new THREE.Vector3(next() - 0.5, (next() - 0.5) * 0.7, next() - 0.5).multiplyScalar(amount);
    offsets.set(key, offset);
    position.setXYZ(i, position.getX(i) + offset.x, position.getY(i) + offset.y, position.getZ(i) + offset.z);
  }
  geometry.computeVertexNormals();
  return geometry;
}

interface IslandProps {
  radius: number;
  depth: number;
  seed: number;
  crystalMaterial: THREE.Material;
  crystals: number;
  top?: string;
}

/** A flat-topped floating rock with crystals growing around its rim. Its top surface is at y = 0. */
export function Island({ radius, depth, seed, crystalMaterial, crystals, top = '#24313f' }: IslandProps) {
  const { cap, rock, shards } = useMemo(() => {
    const next = random(seed * 7919);
    const capGeometry = new THREE.CylinderGeometry(radius, radius * 0.93, radius * 0.13, 13);
    capGeometry.translate(0, -radius * 0.065, 0);
    const rockGeometry = new THREE.ConeGeometry(radius * 0.93, depth, 11, 5);
    rockGeometry.rotateX(Math.PI);
    rockGeometry.translate(0, -depth / 2 - radius * 0.12, 0);
    return {
      cap: capGeometry,
      rock: roughen(rockGeometry, radius * 0.24, seed * 31),
      shards: Array.from({ length: crystals }, (_, index) => {
        const angle = (index / crystals) * Math.PI * 2 + next() * 0.6;
        const distance = radius * (0.8 + next() * 0.12);
        const height = radius * (0.1 + next() * 0.17);
        return {
          position: [Math.cos(angle) * distance, height * 0.5, Math.sin(angle) * distance] as const,
          scale: [height * 0.34, height, height * 0.34] as const,
          rotation: [(next() - 0.5) * 0.7, next() * 3, (next() - 0.5) * 0.7] as const,
        };
      }),
    };
  }, [radius, depth, seed, crystals]);

  return (
    <group>
      <mesh geometry={cap} receiveShadow castShadow>
        <meshStandardMaterial color={top} flatShading roughness={0.85} />
      </mesh>
      <mesh geometry={rock} castShadow receiveShadow>
        <meshStandardMaterial color="#2b3345" flatShading roughness={0.95} />
      </mesh>
      {shards.map((shard, index) => (
        <mesh key={index} position={shard.position} scale={shard.scale} rotation={shard.rotation} material={crystalMaterial}>
          <octahedronGeometry args={[1, 0]} />
        </mesh>
      ))}
    </group>
  );
}

const SATELLITES = [
  { position: [-6.4, 0.7, -3.5], radius: 0.95, depth: 1.5, seed: 3, crystals: 4 },
  { position: [6.7, 1.5, -4.5], radius: 1.1, depth: 1.8, seed: 8, crystals: 5 },
  { position: [-4.3, -1.5, 0.8], radius: 0.5, depth: 0.9, seed: 13, crystals: 3 },
  { position: [4.5, -1.1, 1.1], radius: 0.42, depth: 0.7, seed: 21, crystals: 2 },
  { position: [-10, 3.6, -11], radius: 1.4, depth: 2.4, seed: 34, crystals: 4 },
  { position: [10.5, 4.6, -13], radius: 1.7, depth: 3, seed: 55, crystals: 5 },
] as const;

export function Satellites({ crystalMaterial, still }: { crystalMaterial: THREE.Material; still: boolean }) {
  const group = useRef<THREE.Group>(null);
  useFrame(({ clock }) => {
    if (still) return;
    group.current?.children.forEach((child, index) => {
      const home = SATELLITES[index];
      if (!home) return;
      child.position.y = home.position[1] + Math.sin(clock.elapsedTime * (0.45 + index * 0.06) + index * 1.9) * 0.16;
      child.rotation.y = clock.elapsedTime * 0.05 * (index % 2 ? 1 : -1) + index;
    });
  });
  return (
    <group ref={group}>
      {SATELLITES.map((item) => (
        <group key={item.seed} position={item.position}>
          <Island radius={item.radius} depth={item.depth} seed={item.seed} crystals={item.crystals} crystalMaterial={crystalMaterial} />
          <mesh position={[0, item.radius * 0.42, 0]} castShadow>
            <coneGeometry args={[item.radius * 0.26, item.radius * 0.85, 6]} />
            <meshStandardMaterial color="#1f5a55" flatShading />
          </mesh>
          <mesh position={[item.radius * 0.36, item.radius * 0.26, item.radius * 0.2]} castShadow>
            <coneGeometry args={[item.radius * 0.17, item.radius * 0.52, 6]} />
            <meshStandardMaterial color="#256b62" flatShading />
          </mesh>
        </group>
      ))}
    </group>
  );
}

const DUST_COUNT = 420;

const dustVertex = /* glsl */ `
  uniform float uTime, uPixelRatio, uPulse;
  attribute vec4 aSeed;
  varying float vAlpha;
  void main() {
    vec3 p = position;
    // A quarter of the dust is carried upward inside the beam.
    float inBeam = step(0.75, aSeed.w);
    float speed = mix(0.12, 0.75, inBeam) * (0.5 + aSeed.x);
    p.y = mod(p.y + uTime * speed, 13.0) - 4.5;
    p.x = mix(p.x, p.x * 0.05, inBeam) + sin(uTime * 0.3 + aSeed.y * 6.28) * mix(0.35, 0.08, inBeam);
    p.z = mix(p.z, p.z * 0.05, inBeam) + cos(uTime * 0.26 + aSeed.z * 6.28) * 0.2;
    vec4 view = modelViewMatrix * vec4(p, 1.0);
    gl_Position = projectionMatrix * view;
    gl_PointSize = (1.4 + aSeed.x * 3.2) * uPixelRatio * (12.0 / -view.z) * (1.0 + uPulse * 0.5);
    float edge = smoothstep(-4.5, -3.0, p.y) * smoothstep(8.5, 5.5, p.y);
    vAlpha = edge * (0.25 + 0.55 * abs(sin(uTime * (0.5 + aSeed.y) + aSeed.z * 9.0)));
  }
`;

const dustFragment = /* glsl */ `
  uniform vec3 uColor;
  varying float vAlpha;
  void main() {
    float d = length(gl_PointCoord - 0.5);
    gl_FragColor = vec4(mix(pow(uColor, vec3(1.0 / 2.2)), vec3(1.0), 0.3), smoothstep(0.5, 0.05, d) * vAlpha);
  }
`;

interface DustProps {
  time: THREE.IUniform<number>;
  color: THREE.IUniform<THREE.Color>;
  pulse: THREE.IUniform<number>;
}

export function Dust({ time, color, pulse }: DustProps) {
  const { geometry, material } = useMemo(() => {
    const next = random(424242);
    const positions = new Float32Array(DUST_COUNT * 3);
    const seeds = new Float32Array(DUST_COUNT * 4);
    for (let i = 0; i < DUST_COUNT; i += 1) {
      positions.set([(next() - 0.5) * 20, next() * 13, (next() - 0.5) * 12], i * 3);
      seeds.set([next(), next(), next(), next()], i * 4);
    }
    const dustGeometry = new THREE.BufferGeometry();
    dustGeometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    dustGeometry.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 4));
    const dustMaterial = new THREE.ShaderMaterial({
      vertexShader: dustVertex,
      fragmentShader: dustFragment,
      uniforms: { uTime: time, uColor: color, uPulse: pulse, uPixelRatio: { value: Math.min(window.devicePixelRatio, 1.75) } },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    return { geometry: dustGeometry, material: dustMaterial };
  }, [time, color, pulse]);
  return <points geometry={geometry} material={material} frustumCulled={false} />;
}
