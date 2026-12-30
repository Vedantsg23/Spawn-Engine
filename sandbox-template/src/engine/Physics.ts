import * as THREE from 'three';

export const DEFAULT_GRAVITY = -28;
const TERMINAL_VELOCITY = -60;
const SKIN = 0.001;
const AXES = ['x', 'z', 'y'] as const;

/** Axis-aligned box described by its center and half extents. */
export interface AABB {
  center: THREE.Vector3;
  half: THREE.Vector3;
}

export interface Sphere {
  center: THREE.Vector3;
  radius: number;
}

export interface GroundHit {
  point: THREE.Vector3;
  normal: THREE.Vector3;
  distance: number;
  object: THREE.Object3D;
}

export interface MoveResult {
  /** Landed on, or still standing on, the top of a solid. */
  grounded: boolean;
  /** Blocked sideways by a solid. */
  hitWall: boolean;
  /** Bumped the underside of a solid. */
  hitCeiling: boolean;
}

/** Builds a box from a full size, matching THREE.BoxGeometry(width, height, depth). */
export function createAABB(center: THREE.Vector3, width: number, height: number, depth: number): AABB {
  return { center: center.clone(), half: new THREE.Vector3(width / 2, height / 2, depth / 2) };
}

export function aabbIntersectsAABB(a: AABB, b: AABB): boolean {
  return (
    Math.abs(a.center.x - b.center.x) < a.half.x + b.half.x &&
    Math.abs(a.center.y - b.center.y) < a.half.y + b.half.y &&
    Math.abs(a.center.z - b.center.z) < a.half.z + b.half.z
  );
}

export function sphereIntersectsSphere(a: Sphere, b: Sphere): boolean {
  const reach = a.radius + b.radius;
  return a.center.distanceToSquared(b.center) < reach * reach;
}

export function sphereIntersectsAABB(sphere: Sphere, box: AABB): boolean {
  const dx = Math.max(Math.abs(sphere.center.x - box.center.x) - box.half.x, 0);
  const dy = Math.max(Math.abs(sphere.center.y - box.center.y) - box.half.y, 0);
  const dz = Math.max(Math.abs(sphere.center.z - box.center.z) - box.half.z, 0);
  return dx * dx + dy * dy + dz * dz < sphere.radius * sphere.radius;
}

/** Accelerates `velocity` downwards in place, capped at terminal velocity. */
export function applyGravity(velocity: THREE.Vector3, dt: number, gravity = DEFAULT_GRAVITY): void {
  velocity.y = Math.max(velocity.y + gravity * dt, TERMINAL_VELOCITY);
}

function overlapsOnOtherAxes(a: AABB, b: AABB, skipped: (typeof AXES)[number]): boolean {
  for (const axis of AXES) {
    if (axis !== skipped && Math.abs(a.center[axis] - b.center[axis]) >= a.half[axis] + b.half[axis]) return false;
  }
  return true;
}

/**
 * Moves `body` by `velocity * dt` and slides it along `solids`, one axis at a
 * time. Changes `body.center`, and zeroes the velocity on each blocked axis.
 */
export function moveAndCollide(
  body: AABB,
  velocity: THREE.Vector3,
  solids: readonly AABB[],
  dt: number,
): MoveResult {
  const result: MoveResult = { grounded: false, hitWall: false, hitCeiling: false };

  for (const axis of AXES) {
    const step = velocity[axis] * dt;
    if (step === 0) continue;
    const before = body.center[axis];
    body.center[axis] += step;

    for (const solid of solids) {
      if (!overlapsOnOtherAxes(body, solid, axis)) continue;
      const reach = body.half[axis] + solid.half[axis];
      const from = before - solid.center[axis];
      const to = body.center[axis] - solid.center[axis];
      // Already inside on this axis: let the body leave instead of snapping it out.
      if (Math.abs(from) < reach - SKIN * 2) continue;
      // Compare both ends of the step, so fast bodies cannot tunnel through thin solids.
      const crossed = step > 0 ? from < 0 && to > -reach : from > 0 && to < reach;
      if (!crossed) continue;

      body.center[axis] = solid.center[axis] - Math.sign(step) * (reach + SKIN);
      velocity[axis] = 0;
      if (axis !== 'y') result.hitWall = true;
      else if (step < 0) result.grounded = true;
      else result.hitCeiling = true;
    }
  }
  return result;
}

const groundRaycaster = new THREE.Raycaster();
const DOWN = new THREE.Vector3(0, -1, 0);

/** Casts a ray straight down and returns the first surface it meets, or null. */
export function raycastGround(
  origin: THREE.Vector3,
  objects: THREE.Object3D[],
  maxDistance = 100,
): GroundHit | null {
  groundRaycaster.set(origin, DOWN);
  groundRaycaster.near = 0;
  groundRaycaster.far = maxDistance;
  const hit = groundRaycaster.intersectObjects(objects, true)[0];
  if (!hit) return null;
  const normal = hit.face
    ? hit.face.normal.clone().transformDirection(hit.object.matrixWorld)
    : new THREE.Vector3(0, 1, 0);
  return { point: hit.point, normal, distance: hit.distance, object: hit.object };
}
