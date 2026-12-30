import 'server-only';
import { getPartSeconds } from './settings';

/**
 * Hosts such as Vercel end every request after a few minutes, and a build can take longer. So a build
 * runs in parts: when time gets short it saves its place, and the browser asks for the next part.
 */
export class Clock {
  private readonly startedAt = Date.now();
  private readonly limit = getPartSeconds();
  private readonly timer: ReturnType<typeof setTimeout>;
  private readonly controller = new AbortController();
  /** Aborts when this part has to end. */
  readonly timeUp = this.controller.signal;

  constructor() {
    this.timer = setTimeout(() => this.controller.abort(), this.limit * 1000);
  }

  secondsLeft(): number {
    return Math.max(0, this.limit - (Date.now() - this.startedAt) / 1000);
  }

  /** True while at least this share of the part is left. */
  hasShare(share: number): boolean {
    return this.secondsLeft() >= this.limit * share;
  }

  stop(): void {
    clearTimeout(this.timer);
  }
}
