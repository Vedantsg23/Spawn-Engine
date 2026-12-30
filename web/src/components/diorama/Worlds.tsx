'use client';

import { useFrame } from '@react-three/fiber';
import { useRef, type ReactNode } from 'react';
import * as THREE from 'three';
import type { WorldId } from '@/lib/starters';

/**
 * Miniatures of the four starter games. The active one grows out of the central
 * island piece by piece, and the others sink away.
 */

interface SpawnProps {
  active: boolean;
  still: boolean;
  children: ReactNode;
}

const STAGGER = 0.035;
const RISE = 0.55;

function backOut(t: number): number {
  const c = 1.9;
  return 1 + (c + 1) * (t - 1) ** 3 + c * (t - 1) ** 2;
}

/** Scales its direct children from 0 to 1, one after another. */
function Spawn({ active, still, children }: SpawnProps) {
  const group = useRef<THREE.Group>(null);
  const time = useRef(0);
  useFrame((_, delta) => {
    if (!group.current) return;
    const pieces = group.current.children;
    const total = RISE + pieces.length * STAGGER;
    if (still) time.current = active ? total : 0;
    else time.current = THREE.MathUtils.clamp(time.current + Math.min(delta, 0.05) * (active ? 1 : -3.2), active ? -0.25 : 0, total);
    group.current.visible = time.current > 0;
    pieces.forEach((piece, index) => {
      const t = THREE.MathUtils.clamp((time.current - index * STAGGER) / RISE, 0, 1);
      piece.scale.setScalar(Math.max(active ? backOut(t) : t, 0.0001));
    });
  });
  return (
    <group ref={group} visible={false}>
      {children}
    </group>
  );
}

const TOWERS = [
  [-1.25, 0.7, 1.25],
  [-0.62, 1.11, 0.55],
  [0.05, 0.55, 1.0],
  [0.05, 1.44, -0.45],
  [0.75, 0.93, 0.45],
  [-0.75, 1.74, -0.85],
  [0.8, 2.0, -1.05],
  [1.4, 1.26, -0.3],
  [-1.5, 1.18, -0.1],
  [1.25, 0.52, 1.05],
] as const;
const HOPS = [0, 2, 9, 4, 3, 1] as const;

function RunnerWorld({ still }: { still: boolean }) {
  const hero = useRef<THREE.Mesh>(null);
  useFrame(({ clock }) => {
    if (!hero.current) return;
    const time = still ? 0.2 : clock.elapsedTime * 1.15;
    const step = Math.floor(time) % HOPS.length;
    const from = TOWERS[HOPS[step] ?? 0] ?? TOWERS[0];
    const to = TOWERS[HOPS[(step + 1) % HOPS.length] ?? 0] ?? TOWERS[0];
    const t = THREE.MathUtils.smoothstep(time % 1, 0.18, 0.9);
    hero.current.position.set(
      THREE.MathUtils.lerp(from[0], to[0], t),
      THREE.MathUtils.lerp(from[1], to[1], t) + Math.sin(t * Math.PI) * 0.75 + 0.14,
      THREE.MathUtils.lerp(from[2], to[2], t),
    );
    hero.current.rotation.x = t * Math.PI * 2;
  });
  return (
    <>
      {TOWERS.map(([x, height, z], index) => (
        <group key={index} position={[x, 0, z]}>
          <mesh position={[0, height / 2, 0]} castShadow receiveShadow>
            <boxGeometry args={[0.5, height, 0.5]} />
            <meshStandardMaterial color="#232c40" roughness={0.6} metalness={0.2} />
          </mesh>
          <mesh position={[0, height, 0]}>
            <boxGeometry args={[0.54, 0.035, 0.54]} />
            <meshBasicMaterial color={index % 3 === 0 ? '#ff4fd8' : '#22e3ff'} toneMapped={false} />
          </mesh>
          {Array.from({ length: Math.floor(height / 0.28) }, (_, row) => (
            <mesh key={row} position={[(row % 2) * 0.16 - 0.08, 0.18 + row * 0.26, 0.252]}>
              <planeGeometry args={[0.2, 0.05]} />
              <meshBasicMaterial color={(row + index) % 3 === 0 ? '#ffd38a' : '#4bd8f0'} toneMapped={false} />
            </mesh>
          ))}
        </group>
      ))}
      <group>
        <mesh ref={hero} castShadow>
          <boxGeometry args={[0.18, 0.26, 0.18]} />
          <meshStandardMaterial color="#ffffff" emissive="#9ff4ff" emissiveIntensity={1.4} />
        </mesh>
      </group>
    </>
  );
}

const ASTEROIDS = Array.from({ length: 11 }, (_, index) => ({
  angle: (index / 11) * Math.PI * 2,
  radius: 1.25 + ((index * 37) % 10) * 0.085,
  height: 0.75 + ((index * 53) % 10) * 0.17,
  size: 0.1 + ((index * 29) % 10) * 0.016,
}));

function ShooterWorld({ still }: { still: boolean }) {
  const ship = useRef<THREE.Group>(null);
  const belt = useRef<THREE.Group>(null);
  const bolts = useRef<THREE.Group>(null);
  useFrame(({ clock }) => {
    const time = still ? 1 : clock.elapsedTime;
    if (ship.current) {
      ship.current.position.set(Math.sin(time * 0.9) * 0.32, 1.5 + Math.sin(time * 1.6) * 0.08, 0);
      ship.current.rotation.set(0.1, 2.15 + Math.sin(time * 0.45) * 0.3, -Math.cos(time * 0.9) * 0.45);
    }
    if (belt.current) belt.current.rotation.y = time * 0.28;
    bolts.current?.children.forEach((bolt, index) => {
      bolt.position.z = -0.6 - ((time * 3.6 + index * 0.9) % 2.7);
    });
  });
  return (
    <>
      <group>
        <group ref={ship} scale={1.25}>
          <mesh rotation={[-Math.PI / 2, 0, 0]} castShadow>
            <coneGeometry args={[0.2, 1, 5]} />
            <meshStandardMaterial color="#e9f0ff" flatShading roughness={0.35} metalness={0.25} />
          </mesh>
          <mesh position={[0, -0.02, 0.26]} castShadow>
            <boxGeometry args={[1.15, 0.045, 0.3]} />
            <meshStandardMaterial color="#5b8cff" flatShading roughness={0.4} />
          </mesh>
          <mesh position={[0, 0.13, 0.05]}>
            <icosahedronGeometry args={[0.1, 0]} />
            <meshBasicMaterial color="#7fd6ff" toneMapped={false} />
          </mesh>
          {[-0.34, 0.34].map((x) => (
            <mesh key={x} position={[x, 0, 0.48]} rotation={[Math.PI / 2, 0, 0]}>
              <coneGeometry args={[0.055, 0.34, 6]} />
              <meshBasicMaterial color="#ffb066" toneMapped={false} />
            </mesh>
          ))}
          <group ref={bolts}>
            {[0, 1, 2].map((index) => (
              <mesh key={index} rotation={[Math.PI / 2, 0, 0]}>
                <capsuleGeometry args={[0.022, 0.24, 2, 6]} />
                <meshBasicMaterial color="#8fb0ff" toneMapped={false} />
              </mesh>
            ))}
          </group>
        </group>
      </group>
      <group>
        <group ref={belt}>
          {ASTEROIDS.map((rock, index) => (
            <mesh
              key={index}
              position={[Math.cos(rock.angle) * rock.radius, rock.height, Math.sin(rock.angle) * rock.radius]}
              rotation={[index, index * 2, 0]}
              scale={rock.size * 1.35}
              castShadow
            >
              <dodecahedronGeometry args={[1, 0]} />
              <meshStandardMaterial color="#8088a0" flatShading roughness={0.9} />
            </mesh>
          ))}
        </group>
      </group>
      <group>
        <mesh position={[0, 0.03, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <ringGeometry args={[0.72, 0.8, 40]} />
          <meshBasicMaterial color="#5b8cff" toneMapped={false} />
        </mesh>
      </group>
      <group>
        <mesh position={[0, 0.03, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <ringGeometry args={[1.08, 1.11, 48]} />
          <meshBasicMaterial color="#5b8cff" toneMapped={false} />
        </mesh>
      </group>
    </>
  );
}

const MAZE = ['#########', '#...#...#', '#.#.#.#.#', '#.#...#.#', '#.#####.#', '#.#...#.#', '#.#.#.#.#', '#...#...#', '#########'] as const;
const CELL = 0.36;
const PATH = [
  [1, 1],
  [3, 1],
  [3, 3],
  [5, 3],
  [5, 1],
  [7, 1],
  [7, 7],
  [5, 7],
  [5, 5],
  [3, 5],
  [3, 7],
  [1, 7],
] as const;

function MazeWorld({ still }: { still: boolean }) {
  const ball = useRef<THREE.Group>(null);
  useFrame(({ clock }) => {
    if (!ball.current) return;
    const time = still ? 0 : clock.elapsedTime * 1.3;
    const step = Math.floor(time) % PATH.length;
    const from = PATH[step] ?? PATH[0];
    const to = PATH[(step + 1) % PATH.length] ?? PATH[0];
    const t = THREE.MathUtils.smoothstep(time % 1, 0, 1);
    ball.current.position.set(
      (THREE.MathUtils.lerp(from[0], to[0], t) - 4) * CELL,
      0.16,
      (THREE.MathUtils.lerp(from[1], to[1], t) - 4) * CELL,
    );
  });
  return (
    <>
      {MAZE.map((line, row) => (
        <group key={row}>
          {[...line].map((cell, column) =>
            cell === '#' ? (
              <mesh key={column} position={[(column - 4) * CELL, 0.24, (row - 4) * CELL]} castShadow receiveShadow>
                <boxGeometry args={[CELL, 0.48, CELL]} />
                <meshStandardMaterial color={(row + column) % 2 ? '#54478f' : '#5f51a3'} roughness={0.55} />
              </mesh>
            ) : null,
          )}
        </group>
      ))}
      <group ref={ball}>
        <mesh castShadow>
          <icosahedronGeometry args={[0.15, 1]} />
          <meshStandardMaterial color="#22e3ff" emissive="#22e3ff" emissiveIntensity={1.6} flatShading />
        </mesh>
        <pointLight color="#22e3ff" intensity={3} distance={2.2} />
      </group>
    </>
  );
}

const VOXEL = 0.32;
const COLUMNS = Array.from({ length: 81 }, (_, index) => {
  const x = (index % 9) - 4;
  const z = Math.floor(index / 9) - 4;
  const ridge = Math.sin(x * 0.9 + 1) + Math.cos(z * 0.8) - Math.hypot(x - 1, z + 2) * 0.32;
  return { x, z, height: Math.max(1, Math.round(ridge + 2.2)) };
}).filter(({ x, z }) => Math.hypot(x, z) < 4.6);
const VOXEL_ROWS = Array.from({ length: 9 }, (_, row) => COLUMNS.filter(({ z }) => z === row - 4));
const heightAt = (x: number, z: number): number => COLUMNS.find((column) => column.x === x && column.z === z)?.height ?? 1;
const LAPS = [
  [3, 2],
  [2, 3],
  [0, 3],
  [-2, 2],
  [-3, 0],
  [-2, 1],
  [0, 2],
  [2, 1],
] as const;

function VoxelWorld({ still }: { still: boolean }) {
  const hero = useRef<THREE.Group>(null);
  useFrame(({ clock }) => {
    if (!hero.current) return;
    const time = still ? 0 : clock.elapsedTime * 1.6;
    const step = Math.floor(time) % LAPS.length;
    const from = LAPS[step] ?? LAPS[0];
    const to = LAPS[(step + 1) % LAPS.length] ?? LAPS[0];
    const t = THREE.MathUtils.smoothstep(time % 1, 0.1, 0.95);
    hero.current.position.set(
      THREE.MathUtils.lerp(from[0], to[0], t) * VOXEL,
      THREE.MathUtils.lerp(heightAt(from[0], from[1]), heightAt(to[0], to[1]), t) * VOXEL + Math.sin(t * Math.PI) * 0.28 + 0.15,
      THREE.MathUtils.lerp(from[1], to[1], t) * VOXEL,
    );
    hero.current.rotation.y = Math.atan2(to[0] - from[0], to[1] - from[1]);
  });
  return (
    <>
      {VOXEL_ROWS.map((columns, row) => (
        <group key={row}>
          {columns.map(({ x, z, height }) => (
            <mesh key={x} position={[x * VOXEL, (height * VOXEL) / 2, z * VOXEL]} castShadow receiveShadow>
              <boxGeometry args={[VOXEL * 0.97, height * VOXEL, VOXEL * 0.97]} />
              <meshStandardMaterial color={height > 3 ? '#d7f5e8' : height > 1 ? '#2fae7a' : '#24845f'} roughness={0.8} />
            </mesh>
          ))}
        </group>
      ))}
      <group position={[-2 * VOXEL, heightAt(-2, -2) * VOXEL, -2 * VOXEL]}>
        <mesh position={[0, 0.2, 0]} castShadow>
          <boxGeometry args={[0.13, 0.4, 0.13]} />
          <meshStandardMaterial color="#7a5638" />
        </mesh>
        <mesh position={[0, 0.58, 0]} castShadow>
          <boxGeometry args={[0.5, 0.42, 0.5]} />
          <meshStandardMaterial color="#34f5a4" emissive="#0e7a50" emissiveIntensity={0.5} />
        </mesh>
      </group>
      <group ref={hero}>
        <mesh castShadow>
          <boxGeometry args={[0.22, 0.28, 0.22]} />
          <meshStandardMaterial color="#ffffff" emissive="#d9fff0" emissiveIntensity={0.5} />
        </mesh>
        <mesh position={[0, 0.05, 0.115]}>
          <boxGeometry args={[0.15, 0.05, 0.02]} />
          <meshBasicMaterial color="#0b0d10" />
        </mesh>
      </group>
    </>
  );
}

export function Worlds({ active, still }: { active: WorldId; still: boolean }) {
  return (
    <>
      <Spawn active={active === 'runner'} still={still}>
        <RunnerWorld still={still} />
      </Spawn>
      <Spawn active={active === 'shooter'} still={still}>
        <ShooterWorld still={still} />
      </Spawn>
      <Spawn active={active === 'maze'} still={still}>
        <MazeWorld still={still} />
      </Spawn>
      <Spawn active={active === 'voxel'} still={still}>
        <VoxelWorld still={still} />
      </Spawn>
    </>
  );
}
