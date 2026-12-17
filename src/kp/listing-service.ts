import type { ListingResult } from "../types.js";

export function parseListingRef(_ref: number | string): { id: number } | { error: string } {
  throw new Error("not implemented");
}

/** Fetch listings by id or KP URL; result order matches `refs`. */
export async function getListings(_refs: (number | string)[]): Promise<ListingResult[]> {
  throw new Error("not implemented");
}
