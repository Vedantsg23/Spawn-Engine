export type Action = 'left' | 'right' | 'up' | 'down' | 'jump' | 'fire';

const BINDINGS: Record<Action, readonly string[]> = {
  left: ['KeyA', 'ArrowLeft'],
  right: ['KeyD', 'ArrowRight'],
  up: ['KeyW', 'ArrowUp'],
  down: ['KeyS', 'ArrowDown'],
  jump: ['Space', 'TouchTap'],
  fire: ['Mouse0', 'KeyF', 'TouchTap'],
};

const SCROLL_KEYS = new Set(['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']);
const STICK_RADIUS = 60;
const TAP_DISTANCE = 12;

function isAction(name: string): name is Action {
  return Object.prototype.hasOwnProperty.call(BINDINGS, name);
}

function isInteractive(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && target.closest('button, input, textarea, select, a') !== null;
}

/**
 * Keyboard, mouse, touch and pointer lock in one place.
 *
 * Names are either an action ('left', 'right', 'up', 'down', 'jump', 'fire') or
 * a raw code: any KeyboardEvent.code ('KeyE', 'ShiftLeft') or 'Mouse0'..'Mouse2'.
 * On touch screens a drag drives `axis()` and a tap counts as 'jump' and 'fire'.
 */
export class Input {
  /** Pointer position in normalized device coordinates (-1..1, +y up), ready for a Raycaster. */
  readonly pointer = { x: 0, y: 0 };
  /** Mouse movement in pixels since the last fixed update. Use it for mouse look. */
  readonly mouseDelta = { x: 0, y: 0 };

  private readonly element: HTMLElement;
  private readonly held = new Set<string>();
  private readonly pressed = new Set<string>();
  private readonly listeners = new AbortController();
  private touch: { id: number; startX: number; startY: number; moved: boolean } | null = null;
  private readonly stick = { x: 0, y: 0 };

  constructor(element: HTMLElement) {
    this.element = element;
    const { signal } = this.listeners;

    window.addEventListener('keydown', this.onKeyDown, { signal });
    window.addEventListener('keyup', (event) => this.held.delete(event.code), { signal });
    window.addEventListener('blur', () => this.reset(), { signal });
    document.addEventListener('visibilitychange', () => document.hidden && this.reset(), { signal });

    element.addEventListener('pointerdown', this.onPointerDown, { signal });
    window.addEventListener('pointermove', this.onPointerMove, { signal });
    window.addEventListener('pointerup', this.onPointerUp, { signal });
    window.addEventListener('pointercancel', this.onPointerUp, { signal });
    element.addEventListener('contextmenu', (event) => event.preventDefault(), { signal });
  }

  /** True while the key, button or action is held. */
  isDown(name: Action | (string & {})): boolean {
    return isAction(name) ? BINDINGS[name].some((code) => this.held.has(code)) : this.held.has(name);
  }

  /** True during the one fixed update after the key, button or action went down. */
  wasPressed(name: Action | (string & {})): boolean {
    return isAction(name) ? BINDINGS[name].some((code) => this.pressed.has(code)) : this.pressed.has(name);
  }

  /** Movement on both axes, never longer than 1. +x is right and +y is up/forward. */
  axis(): { x: number; y: number } {
    const x = Number(this.isDown('right')) - Number(this.isDown('left')) + this.stick.x;
    const y = Number(this.isDown('up')) - Number(this.isDown('down')) + this.stick.y;
    const length = Math.hypot(x, y);
    return length > 1 ? { x: x / length, y: y / length } : { x, y };
  }

  get isPointerLocked(): boolean {
    return document.pointerLockElement === this.element;
  }

  /** Call from a click or key handler. Browsers refuse pointer lock without a user gesture. */
  async requestPointerLock(): Promise<boolean> {
    try {
      await this.element.requestPointerLock();
      return true;
    } catch {
      return false;
    }
  }

  exitPointerLock(): void {
    if (this.isPointerLocked) document.exitPointerLock();
  }

  /** Clears one-shot state. Engine calls this after each fixed update when it was given this input. */
  consumeFrame(): void {
    this.pressed.clear();
    this.mouseDelta.x = 0;
    this.mouseDelta.y = 0;
  }

  /** Releases everything, so keys never stick after the window loses focus. */
  reset(): void {
    this.held.clear();
    this.touch = null;
    this.stick.x = 0;
    this.stick.y = 0;
    this.consumeFrame();
  }

  dispose(): void {
    this.listeners.abort();
    this.exitPointerLock();
    this.reset();
  }

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    if (isInteractive(event.target)) return;
    if (SCROLL_KEYS.has(event.code)) event.preventDefault();
    if (!event.repeat) this.pressed.add(event.code);
    this.held.add(event.code);
  };

  private readonly onPointerDown = (event: PointerEvent): void => {
    this.element.focus({ preventScroll: true });
    this.updatePointer(event);
    if (event.pointerType === 'touch') {
      this.touch ??= { id: event.pointerId, startX: event.clientX, startY: event.clientY, moved: false };
      // A second finger is always a tap, so players can move and jump together.
      if (this.touch.id !== event.pointerId) this.pressed.add('TouchTap');
      return;
    }
    const code = `Mouse${event.button}`;
    this.held.add(code);
    this.pressed.add(code);
  };

  private readonly onPointerMove = (event: PointerEvent): void => {
    if (event.pointerType === 'touch') {
      if (this.touch?.id !== event.pointerId) return;
      const dx = event.clientX - this.touch.startX;
      const dy = event.clientY - this.touch.startY;
      if (Math.hypot(dx, dy) > TAP_DISTANCE) this.touch.moved = true;
      if (this.touch.moved) {
        this.stick.x = Math.max(-1, Math.min(1, dx / STICK_RADIUS));
        this.stick.y = Math.max(-1, Math.min(1, -dy / STICK_RADIUS));
      }
      this.updatePointer(event);
      return;
    }
    this.mouseDelta.x += event.movementX;
    this.mouseDelta.y += event.movementY;
    if (!this.isPointerLocked) this.updatePointer(event);
  };

  private readonly onPointerUp = (event: PointerEvent): void => {
    if (event.pointerType === 'touch') {
      if (this.touch?.id !== event.pointerId) return;
      if (!this.touch.moved && event.type === 'pointerup') this.pressed.add('TouchTap');
      this.touch = null;
      this.stick.x = 0;
      this.stick.y = 0;
      return;
    }
    this.held.delete(`Mouse${event.button}`);
  };

  private updatePointer(event: PointerEvent): void {
    const rect = this.element.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;
    this.pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    this.pointer.y = -(((event.clientY - rect.top) / rect.height) * 2 - 1);
  }
}
