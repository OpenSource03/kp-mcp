import type { CategoryEntry, TaxonomyHit } from "../types.js";

export function searchTaxonomy(_q: string, _limit?: number): TaxonomyHit[] {
  throw new Error("not implemented");
}

export function getCategory(_id: number): CategoryEntry | undefined {
  throw new Error("not implemented");
}

export function listCategories(): CategoryEntry[] {
  throw new Error("not implemented");
}

export function categoryIdForGroup(_groupId: number): number | undefined {
  throw new Error("not implemented");
}

export function validateScope(_categoryId?: number, _groupId?: number): { ok: true } | { ok: false; message: string } {
  throw new Error("not implemented");
}
