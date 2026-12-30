'use client';

import { useFrame } from '@react-three/fiber';
import { useMemo } from 'react';
import * as THREE from 'three';

export interface BeamUniforms {
  uTime: THREE.IUniform<number>;
  uAspect: THREE.IUniform<number>;
  /** Where the beam lands, in 0..1 screen space. */
  uImpact: THREE.IUniform<THREE.Vector2>;
  uColor: THREE.IUniform<THREE.Color>;
  uPulse: THREE.IUniform<number>;
  /** 0 before the beam appears, 1 once it has landed. */
  uIgnite: THREE.IUniform<number>;
}

const vertexShader = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.9999, 1.0);
  }
`;

const fragmentShader = /* glsl */ `
  uniform float uTime, uAspect, uPulse, uIgnite;
  uniform vec2 uImpact;
  uniform vec3 uColor;
  varying vec2 vUv;

  float hash(float n) { return fract(sin(n * 127.1) * 43758.5453); }
  float noise(float x) {
    float i = floor(x), f = fract(x);
    return mix(hash(i), hash(i + 1.0), f * f * (3.0 - 2.0 * f));
  }

  void main() {
    vec2 p = vUv - uImpact;
    p.x *= uAspect;
    float r = length(p);
    float angle = atan(p.x, p.y);
    float up = max(p.y, 0.0);
    float above = smoothstep(-0.004, 0.006, p.y);

    // The beam falls from the top of the screen, then everything else lights up.
    float front = (1.0 - uImpact.y) * (1.0 - smoothstep(0.0, 0.45, uIgnite));
    float fallen = smoothstep(front - 0.02, front + 0.02, p.y);
    float lit = smoothstep(0.4, 1.0, uIgnite);
    float power = 1.0 + uPulse * 0.9;

    float near = exp(-up * 2.1);
    float width = 0.0011 + 0.0028 * near * power;
    float core = pow(width / (abs(p.x) + width), 1.7) * (0.3 + near) * above * fallen;
    float halo = exp(-abs(p.x) * 17.0) * (0.08 + 0.42 * near) * above * fallen;

    float shafts = noise(angle * 7.0 + uTime * 0.09) * 0.6 + noise(angle * 19.0 - uTime * 0.13) * 0.4;
    shafts = pow(shafts, 2.2);
    float fan = shafts * exp(-r * 1.55) * smoothstep(1.62, 0.5, abs(angle)) * above;
    float bloom = exp(-r * 3.4) * 0.5 + 0.006 / (r * r + 0.012);
    float flare = exp(-abs(p.y) * 210.0) * exp(-abs(p.x) * 2.6);
    float under = exp(-length(p * vec2(1.0, 1.7)) * 2.6) * (1.0 - above) * 0.22;

    // three passes colors in linear space, and this backdrop is composed in sRGB.
    vec3 tint = pow(uColor, vec3(1.0 / 2.2));
    vec3 color = vec3(0.043, 0.051, 0.063);
    color += tint * (fan * 0.72 + bloom * 0.42 * above + under * 0.7) * lit * power;
    color += tint * halo * 0.8 * power;
    color += mix(tint, vec3(1.0), 0.72) * core * power;
    color += mix(tint, vec3(1.0), 0.45) * flare * 0.5 * lit * power;

    // Dither, so the long gradients do not band.
    color += (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) / 160.0;
    gl_FragColor = vec4(color, 1.0);
  }
`;

export function createBeamUniforms(): BeamUniforms {
  return {
    uTime: { value: 0 },
    uAspect: { value: 1 },
    uImpact: { value: new THREE.Vector2(0.5, 0.3) },
    uColor: { value: new THREE.Color('#22e3ff') },
    uPulse: { value: 0 },
    uIgnite: { value: 0 },
  };
}

/** Full-screen backdrop: the light that carries a prompt down to the island. */
export function SpawnBeam({ uniforms }: { uniforms: BeamUniforms }) {
  const material = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader,
        fragmentShader,
        uniforms: { ...uniforms },
        depthTest: false,
        depthWrite: false,
        toneMapped: false,
      }),
    [uniforms],
  );
  useFrame(({ size }) => {
    uniforms.uAspect.value = size.width / size.height;
  });
  return (
    <mesh frustumCulled={false} renderOrder={-10} material={material}>
      <planeGeometry args={[2, 2]} />
    </mesh>
  );
}
