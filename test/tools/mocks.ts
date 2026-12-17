import { vi } from "vitest";

import type { CategoryEntry } from "../../src/types.js";
import { CATEGORIES } from "./samples.js";

/** Taxonomy stand-in built from the sample categories. */
export const taxonomyMock = {
  getCategory: (id: number): CategoryEntry | undefined => CATEGORIES.find((c) => c.id === id),
  listCategories: (): CategoryEntry[] => CATEGORIES,
  categoryIdForGroup: (groupId: number): number | undefined => CATEGORIES.find((c) => groupId in c.groups)?.id,
  validateScope: (categoryId?: number, groupId?: number): { ok: true } | { ok: false; message: string } => {
    if (categoryId === 2013) return { ok: false, message: "categoryId 2013 does not exist; cars are 2919." };
    if (categoryId !== undefined && !CATEGORIES.some((c) => c.id === categoryId)) return { ok: false, message: `categoryId ${categoryId} does not exist.` };
    if (groupId !== undefined && !CATEGORIES.some((c) => groupId in c.groups)) return { ok: false, message: `groupId ${groupId} does not exist.` };
    return { ok: true };
  },
  searchTaxonomy: vi.fn(),
};

const PLACES = [{ id: 1, name: "Beograd" }, { id: 2, name: "Novi Sad" }];

export function resolveLocationMock(input: string | number, places: readonly { id: number; name: string }[] = PLACES):
  { id: number; name: string } | { error: string; suggestions: string[] } {
  const hit = places.find((p) => p.id === input || p.name.toLowerCase() === String(input).toLowerCase());
  return hit ?? { error: "unknown", suggestions: places.slice(0, 2).map((p) => p.name) };
}

export function snapRadiusMock(km: number): number {
  return [10, 25, 50, 75, 100, 150, 200, 250].find((s) => s >= km) ?? 250;
}
