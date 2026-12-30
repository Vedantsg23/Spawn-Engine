import * as THREE from 'three';

export interface LightingOptions {
  /** Background and fog color. */
  sky?: THREE.ColorRepresentation;
  ground?: THREE.ColorRepresentation;
  sunColor?: THREE.ColorRepresentation;
  sunIntensity?: number;
  sunOffset?: THREE.Vector3;
  rimColor?: THREE.ColorRepresentation;
  rimIntensity?: number;
  fogNear?: number;
  fogFar?: number;
  /** Half width of the square that receives sun shadows, centered on the followed point. */
  shadowRange?: number;
}

export interface LightingRig {
  hemisphere: THREE.HemisphereLight;
  sun: THREE.DirectionalLight;
  rim: THREE.DirectionalLight;
  fog: THREE.Fog;
  /** Keeps the shadow area centered on a moving target. Call it every update in large levels. */
  follow: (target: THREE.Vector3) => void;
}

/** Hemisphere fill, a shadow-casting sun, a violet rim light from behind, and matching fog. */
export function setupLighting(scene: THREE.Scene, options: LightingOptions = {}): LightingRig {
  const sky = new THREE.Color(options.sky ?? 0x0b0d10);
  const offset = options.sunOffset ?? new THREE.Vector3(14, 24, 10);
  const range = options.shadowRange ?? 26;

  const hemisphere = new THREE.HemisphereLight(0xbfe9ff, options.ground ?? 0x39435c, 1.7);

  const sun = new THREE.DirectionalLight(options.sunColor ?? 0xfff1dc, options.sunIntensity ?? 2.4);
  sun.position.copy(offset);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.03;
  sun.shadow.camera.left = -range;
  sun.shadow.camera.right = range;
  sun.shadow.camera.top = range;
  sun.shadow.camera.bottom = -range;
  sun.shadow.camera.near = 1;
  sun.shadow.camera.far = offset.length() + range * 2;

  const rim = new THREE.DirectionalLight(options.rimColor ?? 0x8b5cf6, options.rimIntensity ?? 1.8);
  rim.position.set(-offset.x, offset.y * 0.4, -offset.z);

  const fog = new THREE.Fog(sky, options.fogNear ?? 30, options.fogFar ?? 95);
  scene.background = sky;
  scene.fog = fog;
  scene.add(hemisphere, sun, sun.target, rim, rim.target);

  const rimOffset = rim.position.clone();
  const follow = (target: THREE.Vector3): void => {
    sun.target.position.copy(target);
    sun.position.copy(target).add(offset);
    rim.target.position.copy(target);
    rim.position.copy(target).add(rimOffset);
  };

  return { hemisphere, sun, rim, fog, follow };
}

export interface SkyOptions {
  /** Color overhead. */
  top: THREE.ColorRepresentation;
  /** Color at eye level. Match `sky` in setupLighting so fog blends into it. */
  horizon: THREE.ColorRepresentation;
  /** How many stars to scatter, from 0 to 1. */
  stars?: number;
}

const skyVertex = /* glsl */ `
  varying vec3 vDirection;
  void main() {
    vDirection = position;
    vec4 clip = projectionMatrix * mat4(mat3(modelViewMatrix)) * vec4(position, 1.0);
    gl_Position = clip.xyww;
  }
`;

const skyFragment = /* glsl */ `
  uniform vec3 uTop, uHorizon;
  uniform float uStars;
  varying vec3 vDirection;
  float hash(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
  void main() {
    vec3 direction = normalize(vDirection);
    vec3 color = mix(uHorizon, uTop, smoothstep(0.0, 0.55, direction.y));
    vec3 cell = floor(direction * 90.0);
    float star = step(1.0 - uStars * 0.012, hash(cell)) * smoothstep(0.45, 0.05, length(fract(direction * 90.0) - 0.5));
    color += star * hash(cell + 4.0) * smoothstep(0.02, 0.3, direction.y);
    gl_FragColor = vec4(color, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

/** A gradient sky with optional stars. It stays behind everything, wherever the camera goes. */
export function addSky(scene: THREE.Scene, { top, horizon, stars = 0 }: SkyOptions): THREE.Mesh {
  const dome = new THREE.Mesh(
    new THREE.IcosahedronGeometry(10, 5),
    new THREE.ShaderMaterial({
      vertexShader: skyVertex,
      fragmentShader: skyFragment,
      uniforms: { uTop: { value: new THREE.Color(top) }, uHorizon: { value: new THREE.Color(horizon) }, uStars: { value: stars } },
      side: THREE.BackSide,
      depthWrite: false,
    }),
  );
  dome.frustumCulled = false;
  dome.renderOrder = -1;
  scene.add(dome);
  return dome;
}
