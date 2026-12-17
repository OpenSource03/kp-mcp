/** Sliding-window counters for the public server: a global budget and per-key limits. */

const MINUTE_MS = 60_000;

/** Positive integer from the environment, else the fallback. */
export function envPositiveInt(name: string, fallback: number): number {
  const value = Number(process.env[name]);
  return Number.isInteger(value) && value > 0 ? value : fallback;
}

/** At most `limit()` takes in any window. The limit is read per use so tests and env changes apply. */
export class WindowBudget {
  private readonly stamps: number[] = [];

  constructor(
    private readonly limit: () => number,
    private readonly windowMs: number = MINUTE_MS,
    private readonly now: () => number = Date.now,
  ) {}

  tryTake(): boolean {
    const t = this.now();
    this.prune(t);
    if (this.stamps.length >= this.limit()) return false;
    this.stamps.push(t);
    return true;
  }

  /** Whole seconds until the next take can succeed (at least 1). */
  retryAfterSeconds(): number {
    const t = this.now();
    this.prune(t);
    const oldest = this.stamps[0];
    return oldest === undefined ? 1 : Math.max(1, Math.ceil((oldest + this.windowMs - t) / 1000));
  }

  get used(): number {
    this.prune(this.now());
    return this.stamps.length;
  }

  reset(): void {
    this.stamps.length = 0;
  }

  private prune(t: number): void {
    while (this.stamps.length > 0 && (this.stamps[0] ?? t) <= t - this.windowMs) this.stamps.shift();
  }
}

export type TakeResult = { ok: true } | { ok: false; retryAfterSeconds: number };

/** One WindowBudget per key (a client address). Empty windows are dropped by `sweep`. */
export class KeyedRateLimiter {
  private readonly windows = new Map<string, WindowBudget>();

  constructor(
    private readonly limit: number,
    private readonly windowMs: number = MINUTE_MS,
    private readonly now: () => number = Date.now,
    private readonly maxKeys: number = 50_000,
  ) {}

  take(key: string): TakeResult {
    let window = this.windows.get(key);
    if (!window) {
      if (this.windows.size >= this.maxKeys) this.sweep();
      window = new WindowBudget(() => this.limit, this.windowMs, this.now);
      this.windows.set(key, window);
    }
    return window.tryTake() ? { ok: true } : { ok: false, retryAfterSeconds: window.retryAfterSeconds() };
  }

  get size(): number {
    return this.windows.size;
  }

  sweep(): void {
    for (const [key, window] of this.windows) {
      if (window.used === 0) this.windows.delete(key);
    }
  }
}
