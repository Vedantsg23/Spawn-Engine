import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import type { Input } from './Input';

export const FIXED_STEP = 1 / 60;
/** Longest slice of real time simulated in one frame, so a stall never causes a jump. */
const MAX_FRAME_DELTA = 0.1;
const MAX_PIXEL_RATIO = 2;
const MIN_PIXEL_RATIO = 0.75;
/** Frames averaged before the resolution is lowered, and the frame time that triggers it. */
const SAMPLE_FRAMES = 45;
const SLOW_FRAME_SECONDS = 1 / 48;

export interface EngineOptions {
  canvas: HTMLCanvasElement;
  /** When given, `consumeFrame` runs after every fixed update, so each press is seen exactly once. */
  input?: Input;
  background?: THREE.ColorRepresentation;
  fov?: number;
  near?: number;
  far?: number;
  exposure?: number;
  /**
   * Strength of the neon glow, usually 0.3 to 0.8. Off by default. Only light brighter than
   * white glows: use emissiveIntensity above 1, or `color.multiplyScalar(2)` on a basic material.
   */
  bloom?: number;
}

/** Runs at a fixed 60 Hz. `dt` is always FIXED_STEP. */
export type UpdateCallback = (dt: number, elapsed: number) => void;
/** Runs once per displayed frame, before drawing. `alpha` is progress (0..1) to the next fixed update. */
export type RenderCallback = (frameDelta: number, alpha: number) => void;

export class Engine {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;

  private readonly canvas: HTMLCanvasElement;
  private readonly input: Input | undefined;
  private readonly updates = new Set<UpdateCallback>();
  private readonly renders = new Set<RenderCallback>();
  private readonly resizeObserver: ResizeObserver;
  private frame = 0;
  private running = false;
  private lastTime = 0;
  private accumulator = 0;
  private elapsedTime = 0;
  private composer: EffectComposer | null = null;
  private maxPixelRatio = MAX_PIXEL_RATIO;
  private sampledFrames = 0;
  private sampledSeconds = 0;

  constructor(options: EngineOptions) {
    this.canvas = options.canvas;
    this.input = options.input;

    this.renderer = new THREE.WebGLRenderer({
      canvas: options.canvas,
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.NeutralToneMapping;
    this.renderer.toneMappingExposure = options.exposure ?? 1.15;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    this.scene.background = new THREE.Color(options.background ?? 0x0b0d10);
    this.camera = new THREE.PerspectiveCamera(
      options.fov ?? 60,
      1,
      options.near ?? 0.1,
      options.far ?? 500,
    );

    if (options.bloom) {
      const target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 });
      this.composer = new EffectComposer(this.renderer, target);
      this.composer.addPass(new RenderPass(this.scene, this.camera));
      this.composer.addPass(new UnrealBloomPass(new THREE.Vector2(1, 1), options.bloom, 0.55, 1));
      this.composer.addPass(new OutputPass());
    }

    this.resizeObserver = new ResizeObserver(this.resize);
    this.resizeObserver.observe(this.canvas);
    window.addEventListener('resize', this.resize);
    this.resize();
  }

  /** Seconds simulated so far. */
  get elapsed(): number {
    return this.elapsedTime;
  }

  /** Registers game logic. Returns a function that removes it. */
  onUpdate(callback: UpdateCallback): () => void {
    this.updates.add(callback);
    return () => this.updates.delete(callback);
  }

  /** Registers per-frame visuals such as camera smoothing. Returns a function that removes it. */
  onRender(callback: RenderCallback): () => void {
    this.renders.add(callback);
    return () => this.renders.delete(callback);
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.lastTime = performance.now();
    this.accumulator = 0;
    this.frame = requestAnimationFrame(this.tick);
  }

  stop(): void {
    this.running = false;
    cancelAnimationFrame(this.frame);
  }

  /** Removes an object from its parent and frees its geometries and materials. */
  destroy(object: THREE.Object3D): void {
    object.removeFromParent();
    object.traverse((child) => {
      if (!(child instanceof THREE.Mesh || child instanceof THREE.Points || child instanceof THREE.Line)) return;
      child.geometry.dispose();
      const materials: THREE.Material[] = Array.isArray(child.material) ? child.material : [child.material];
      for (const material of materials) material.dispose();
    });
  }

  dispose(): void {
    this.stop();
    this.resizeObserver.disconnect();
    window.removeEventListener('resize', this.resize);
    for (const child of [...this.scene.children]) this.destroy(child);
    this.updates.clear();
    this.renders.clear();
    for (const pass of this.composer?.passes ?? []) pass.dispose();
    this.composer?.dispose();
    this.renderer.dispose();
  }

  private readonly resize = (): void => {
    const width = Math.max(1, this.canvas.clientWidth);
    const height = Math.max(1, this.canvas.clientHeight);
    const pixelRatio = Math.min(window.devicePixelRatio, this.maxPixelRatio);
    this.renderer.setPixelRatio(pixelRatio);
    this.renderer.setSize(width, height, false);
    this.composer?.setPixelRatio(pixelRatio);
    this.composer?.setSize(width, height);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
  };

  /** Trades sharpness for smoothness on slow GPUs. */
  private adaptResolution(delta: number): void {
    // Long gaps come from a hidden tab or a breakpoint, not from the GPU.
    if (delta >= MAX_FRAME_DELTA) return;
    this.sampledFrames += 1;
    this.sampledSeconds += delta;
    if (this.sampledFrames < SAMPLE_FRAMES) return;
    const average = this.sampledSeconds / this.sampledFrames;
    this.sampledFrames = 0;
    this.sampledSeconds = 0;
    const current = this.renderer.getPixelRatio();
    if (average > SLOW_FRAME_SECONDS && current > MIN_PIXEL_RATIO) {
      this.maxPixelRatio = Math.max(MIN_PIXEL_RATIO, current - 0.25);
      this.resize();
    }
  }

  private readonly tick = (now: number): void => {
    if (!this.running) return;
    this.frame = requestAnimationFrame(this.tick);

    const delta = Math.min(Math.max((now - this.lastTime) / 1000, 0), MAX_FRAME_DELTA);
    this.lastTime = now;
    this.accumulator += delta;
    this.adaptResolution(delta);

    while (this.accumulator >= FIXED_STEP) {
      this.elapsedTime += FIXED_STEP;
      for (const update of this.updates) update(FIXED_STEP, this.elapsedTime);
      this.input?.consumeFrame();
      this.accumulator -= FIXED_STEP;
    }

    const alpha = this.accumulator / FIXED_STEP;
    for (const render of this.renders) render(delta, alpha);
    if (this.composer) this.composer.render(delta);
    else this.renderer.render(this.scene, this.camera);
  };
}
