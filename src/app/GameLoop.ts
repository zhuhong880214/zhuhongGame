export type TickCallback = (dt: number, rawDt: number) => void;

/**
 * Fixed-ceiling requestAnimationFrame loop protecting against extreme tab-switch delta spikes.
 */
export class GameLoop {
  private rafId: number | null = null;
  private lastTime = 0;
  private readonly onTick: TickCallback;
  private running = false;

  private readonly tick = (now: number): void => {
    if (!this.running) return;
    const rawDt = (now - this.lastTime) / 1000;
    this.lastTime = now;
    // Clamp extreme frame delta per V3 §3.1
    const dt = Math.max(0, Math.min(rawDt, 0.05));
    this.onTick(dt, rawDt);
    this.rafId = requestAnimationFrame(this.tick);
  };

  constructor(onTick: TickCallback) {
    this.onTick = onTick;
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.lastTime = performance.now();
    this.rafId = requestAnimationFrame(this.tick);
  }

  stop(): void {
    this.running = false;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }
}
