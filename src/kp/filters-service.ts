import type { AttributePostFilter, FilterDefinition } from "../types.js";

export interface ResolvedAttributes {
  params: [string, string][];
  postFilters: AttributePostFilter[];
  applied: string[];
  errors: string[];
}

export async function getFilterDefinitions(_scope: { categoryId?: number; groupId?: number }): Promise<FilterDefinition[]> {
  throw new Error("not implemented");
}

export function resolveAttributes(_defs: FilterDefinition[], _input: Record<string, unknown>): ResolvedAttributes {
  throw new Error("not implemented");
}

export async function getRealEstateCities(): Promise<{ id: number; name: string }[]> {
  throw new Error("not implemented");
}
