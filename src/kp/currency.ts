import type { Currency } from "../types.js";

/** RSD per 1 EUR: the last rate seen on a KP page, 117.5 until the first page is parsed. */
export function eurRate(): number {
  throw new Error("not implemented");
}

export function toEur(_amount: number, _currency: Currency): number {
  throw new Error("not implemented");
}
