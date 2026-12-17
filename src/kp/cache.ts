/** Small in-memory caches with TTL, a size cap and in-flight de-duplication. */

const resetHooks = new Set<() => void>();

/** Register state that `resetKpCaches` must clear (tests call it between cases). */
export function onKpReset(hook: () => void): void {
  resetHooks.add(hook);
}

/** Clear every KP cache, the cookie jar and captured side data. */
export function resetKpCaches(): void {
  for (const hook of resetHooks) hook();
}

interface Entry<V> {
  value: V;
  expiresAt: number;
}

export class TtlCache<V> {
  private readonly entries = new Map<string, Entry<V>>();
  private readonly inFlight = new Map<string, Promise<V>>();

  constructor(private readonly ttlMs: number, private readonly maxEntries: number) {
    onKpReset(() => this.clear());
  }

  get(key: string): V | undefined {
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    if (entry.expiresAt <= Date.now()) {
      this.entries.delete(key);
      return undefined;
    }
    return entry.value;
  }

  set(key: string, value: V, ttlMs: number = this.ttlMs): void {
    const now = Date.now();
    this.entries.delete(key);
    if (this.entries.size >= this.maxEntries) {
      for (const [k, entry] of this.entries) {
        if (entry.expiresAt <= now) this.entries.delete(k);
      }
    }
    while (this.entries.size >= this.maxEntries) {
      const oldest = this.entries.keys().next();
      if (oldest.done) break;
      this.entries.delete(oldest.value);
    }
    this.entries.set(key, { value, expiresAt: now + ttlMs });
  }

  /**
   * Cached value, or run `load` once even when several callers ask at the same time.
   * `ttlFor` may shorten the TTL per value or return null to skip caching it.
   */
  async getOrLoad(key: string, load: () => Promise<V>, ttlFor?: (value: V) => number | null): Promise<V> {
    const cached = this.get(key);
    if (cached !== undefined) return cached;
    const pending = this.inFlight.get(key);
    if (pending) return pending;
    const request = load()
      .then((value) => {
        const ttl = ttlFor ? ttlFor(value) : this.ttlMs;
        if (ttl !== null) this.set(key, value, ttl);
        return value;
      })
      .finally(() => {
        this.inFlight.delete(key);
      });
    this.inFlight.set(key, request);
    return request;
  }

  get size(): number {
    return this.entries.size;
  }

  clear(): void {
    this.entries.clear();
    this.inFlight.clear();
  }
}

