import { describe, expect, it } from "vitest";

import { KeyedRateLimiter, WindowBudget } from "../src/rate-limit.js";

describe("WindowBudget", () => {
  it("allows the limit per window and frees units as they age out", () => {
    let now = 0;
    const budget = new WindowBudget(() => 2, 60_000, () => now);
    expect([budget.tryTake(), budget.tryTake(), budget.tryTake()]).toEqual([true, true, false]);
    now = 30_000;
    expect(budget.retryAfterSeconds()).toBe(30);
    now = 60_000;
    expect(budget.tryTake()).toBe(true);
    expect(budget.used).toBe(1);
  });
});

describe("KeyedRateLimiter", () => {
  it("limits each key separately, reports the wait and drops empty windows on sweep", () => {
    let now = 0;
    const limiter = new KeyedRateLimiter(1, 60_000, () => now);
    expect(limiter.take("a")).toEqual({ ok: true });
    expect(limiter.take("b")).toEqual({ ok: true });
    now = 15_000;
    expect(limiter.take("a")).toEqual({ ok: false, retryAfterSeconds: 45 });
    now = 61_000;
    limiter.sweep();
    expect(limiter.size).toBe(0);
  });

  it("sweeps before it grows past the key cap", () => {
    let now = 0;
    const limiter = new KeyedRateLimiter(1, 1000, () => now, 2);
    limiter.take("a");
    limiter.take("b");
    now = 5000;
    limiter.take("c");
    expect(limiter.size).toBe(1);
  });
});
