import type { Currency } from "../types.js";
import { onKpReset } from "./cache.js";

const DEFAULT_EUR_RATE = 117.5;
let rate = DEFAULT_EUR_RATE;

onKpReset(() => {
  rate = DEFAULT_EUR_RATE;
});

/** RSD per 1 EUR: the last rate seen on a KP page, 117.5 until the first page is parsed. */
export function eurRate(): number {
  return rate;
}

/** Accept KP's middle rate; the bounds reject a malformed value without pinning a real one. */
export function setEurRate(value: number): void {
  if (Number.isFinite(value) && value > 50 && value < 500) rate = value;
}

export function toEur(amount: number, currency: Currency): number {
  const eur = currency === "eur" ? amount : amount / rate;
  return Math.round(eur * 100) / 100;
}
