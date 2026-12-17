/** Live sessions of the HTTP transport, bounded by count and idle time so an open endpoint cannot exhaust memory. */

export interface ClosableSession {
  close(): Promise<void>;
}

export interface SessionLimits {
  maxSessions: number;
  idleMs: number;
}

interface Slot<T> {
  session: T;
  lastSeen: number;
  active: number;
}

export class SessionStore<T extends ClosableSession> {
  // Map order is recency order: a used session moves to the end, eviction takes from the front.
  private readonly slots = new Map<string, Slot<T>>();

  constructor(private readonly limits: SessionLimits, private readonly now: () => number = Date.now) {}

  get size(): number {
    return this.slots.size;
  }

  /** The session for a request, marked busy until `release`. */
  acquire(id: string): T | undefined {
    const slot = this.slots.get(id);
    if (!slot) return undefined;
    this.slots.delete(id);
    this.slots.set(id, slot);
    slot.lastSeen = this.now();
    slot.active += 1;
    return slot.session;
  }

  release(id: string): void {
    const slot = this.slots.get(id);
    if (!slot) return;
    slot.active = Math.max(0, slot.active - 1);
    slot.lastSeen = this.now();
  }

  /** Room for one more session, closing the least recently used idle one when full. False when every session is busy. */
  makeRoom(): boolean {
    if (this.slots.size < this.limits.maxSessions) return true;
    return this.evictOldestIdle(null);
  }

  add(id: string, session: T): void {
    this.slots.set(id, { session, lastSeen: this.now(), active: 0 });
    // Concurrent initializes can each pass makeRoom; trim back to the cap.
    while (this.slots.size > this.limits.maxSessions) {
      if (!this.evictOldestIdle(id)) break;
    }
  }

  delete(id: string): void {
    this.slots.delete(id);
  }

  /** Close sessions without a request for longer than idleMs; returns how many were closed. */
  sweep(): number {
    const cutoff = this.now() - this.limits.idleMs;
    let closed = 0;
    for (const [id, slot] of this.slots) {
      if (slot.active === 0 && slot.lastSeen <= cutoff) {
        this.close(id, slot);
        closed += 1;
      }
    }
    return closed;
  }

  private evictOldestIdle(keep: string | null): boolean {
    for (const [id, slot] of this.slots) {
      if (id !== keep && slot.active === 0) {
        this.close(id, slot);
        return true;
      }
    }
    return false;
  }

  private close(id: string, slot: Slot<T>): void {
    this.slots.delete(id);
    slot.session.close().catch(() => undefined);
  }
}
