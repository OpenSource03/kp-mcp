import type { GroupFacet, SearchRequest, SearchResultSet } from "../types.js";

export async function searchListings(_req: SearchRequest): Promise<SearchResultSet> {
  throw new Error("not implemented");
}

export async function getKeywordFacets(_query: string): Promise<GroupFacet[]> {
  throw new Error("not implemented");
}
