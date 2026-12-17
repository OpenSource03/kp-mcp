import type { AttributePostFilter, GroupFacet, PriceStats, SearchListing, SearchRequest, SearchResultSet } from "../types.js";
import { TtlCache } from "./cache.js";
import { ingestDefinitions } from "./filters-service.js";
import { fetchKpState } from "./http.js";
import { isSearchComplete, parseSearchState, type ParsedSearchPage } from "./parse-search.js";
import { fold, foldedTokens, parseSrNumber } from "./text.js";
import { buildSearchUrl } from "./urls.js";

export type { AttributePostFilter, SearchRequest } from "../types.js";

const MINUTE_MS = 60 * 1000;
const pageCache = new TtlCache<ParsedSearchPage>(MINUTE_MS, 200);
const facetCache = new TtlCache<GroupFacet[]>(15 * MINUTE_MS, 300);

/** One KP search page, parsed. Side data and filter definitions are captured on the way. */
export async function fetchSearchPage(url: string): Promise<ParsedSearchPage> {
  return pageCache.getOrLoad(url, async () => {
    const page = await fetchKpState(url, isSearchComplete);
    ingestDefinitions(page.state);
    return parseSearchState(page.state);
  });
}

/** Word-prefix match after folding: "kuler" excludes "Kuleri"; a phrase must appear as is. */
export function titleMatchesExclusion(title: string, word: string): boolean {
  const needle = fold(word).replace(/^-+/, "").trim();
  if (!needle) return false;
  if (/\s/.test(needle)) return fold(title).includes(needle);
  return foldedTokens(title).some((token) => token.startsWith(needle));
}

function passesPostFilters(listing: SearchListing, filters: AttributePostFilter[]): boolean {
  for (const filter of filters) {
    const raw = listing.attributes[filter.code];
    if (raw === undefined) continue;       // KP matched it; nothing local to check against
    const value = parseSrNumber(raw);
    if (value === null) continue;
    if (filter.min !== undefined && value < filter.min) return false;
    if (filter.max !== undefined && value > filter.max) return false;
  }
  return true;
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 1) return sorted[0] ?? 0;
  const pos = (sorted.length - 1) * p;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  const a = sorted[lo] ?? 0;
  const b = sorted[hi] ?? a;
  return Math.round((a + (b - a) * (pos - lo)) * 100) / 100;
}

export function computePriceStats(listings: SearchListing[]): PriceStats | null {
  const prices = listings
    .filter((l) => l.type === "sell" && l.priceEur !== null && l.priceEur > 0)
    .map((l) => l.priceEur ?? 0)
    .sort((a, b) => a - b);
  if (prices.length === 0) return null;
  return {
    count: prices.length,
    min: prices[0] ?? 0,
    p25: percentile(prices, 0.25),
    median: percentile(prices, 0.5),
    p75: percentile(prices, 0.75),
    max: prices[prices.length - 1] ?? 0,
  };
}

const LOW_PRICE_MIN_SET = 8;
const LOW_PRICE_FACTOR = 0.4;

function duplicateKey(l: SearchListing): string {
  return `${l.sellerId}|${foldedTokens(l.title).join(" ")}|${l.priceEur ?? l.priceText}`;
}

/** Run one search: fetch the KP pages, merge, filter locally, collapse duplicates, compute price statistics. */
export async function searchListings(req: SearchRequest): Promise<SearchResultSet> {
  const first = Math.max(1, req.page);
  const count = Math.max(1, req.pages);
  const pageNumbers = Array.from({ length: count }, (_, i) => first + i);
  const settled = await Promise.allSettled(pageNumbers.map((n) => fetchSearchPage(buildSearchUrl(req, n))));

  const firstResult = settled[0];
  if (!firstResult || firstResult.status === "rejected") {
    throw firstResult?.status === "rejected" ? firstResult.reason : new Error("KP search failed");
  }
  const meta = firstResult.value.meta;
  const kpPages = meta.pages;

  // Keep pages in order up to the first failure or the end; a page past the end comes back clamped and empty.
  const pagesFetched: number[] = [];
  const merged: SearchListing[] = [];
  const seen = new Set<number>();
  for (let i = 0; i < settled.length; i += 1) {
    const result = settled[i];
    const requested = pageNumbers[i] ?? first;
    if (!result || result.status === "rejected") break;   // nextPage then points at the failed page
    if (requested > Math.max(kpPages, 1) || result.value.listings.length === 0) break;
    pagesFetched.push(requested);
    for (const listing of result.value.listings) {
      if (seen.has(listing.id)) continue;   // promoted ads repeat across pages
      seen.add(listing.id);
      merged.push(listing);
    }
  }
  const lastFetched = pagesFetched[pagesFetched.length - 1];
  const nextPage = lastFetched !== undefined && lastFetched < kpPages ? lastFetched + 1 : null;

  const dropped = { promoted: 0, excluded: 0, duplicates: 0, attributeMismatch: 0 };
  const exclude = req.exclude ?? [];
  const postFilters = req.postFilters ?? [];
  const kept: SearchListing[] = [];
  for (const listing of merged) {
    if (req.adType !== "any" && listing.type !== req.adType) continue;
    if (exclude.some((word) => titleMatchesExclusion(listing.title, word))) {
      dropped.excluded += 1;
      continue;
    }
    if (req.excludePromoted && listing.promoted) {
      dropped.promoted += 1;
      continue;
    }
    if (!passesPostFilters(listing, postFilters)) {
      dropped.attributeMismatch += 1;
      continue;
    }
    kept.push(listing);
  }

  const byKey = new Map<string, SearchListing>();
  const collapsed: SearchListing[] = [];
  for (const listing of kept) {
    const key = duplicateKey(listing);
    const original = byKey.get(key);
    if (original) {
      original.duplicates = (original.duplicates ?? 0) + 1;
      dropped.duplicates += 1;
      continue;
    }
    const copy: SearchListing = { ...listing };
    delete copy.duplicates;
    delete copy.lowPrice;
    byKey.set(key, copy);
    collapsed.push(copy);
  }

  // KP pins promoted ads first under newest and most-viewed; put them where they belong.
  if (req.sort === "newest") collapsed.sort((a, b) => (a.posted < b.posted ? 1 : a.posted > b.posted ? -1 : 0));
  if (req.sort === "most_viewed") collapsed.sort((a, b) => b.views - a.views);

  const priceStats = computePriceStats(collapsed);
  if (priceStats && priceStats.count >= LOW_PRICE_MIN_SET) {
    const threshold = priceStats.median * LOW_PRICE_FACTOR;
    for (const listing of collapsed) {
      if (listing.type === "sell" && listing.priceEur !== null && listing.priceEur < threshold) listing.lowPrice = true;
    }
  }

  const listings = collapsed.slice(0, Math.max(1, req.limit));
  return {
    query: req.query ?? null,
    searchUrl: meta.searchUrl ?? buildSearchUrl(req, first),
    total: meta.total,
    totalCapped: meta.capped,
    kpPages,
    pagesFetched,
    nextPage,
    returned: listings.length,
    dropped,
    priceStats,
    listings,
  };
}

/**
 * Groups the ads matching `query` fall into, with counts. KP sends them only for a bare
 * keyword search, so this requests exactly that (or reuses it from the page cache).
 */
export async function getKeywordFacets(query: string, opts: { categoryId?: number } = {}): Promise<GroupFacet[]> {
  const trimmed = query.trim();
  if (!trimmed) return [];
  const url = buildSearchUrl({ query: trimmed });
  const facets = await facetCache.getOrLoad(url, async () => {
    const page = await fetchSearchPage(url);
    return page.facets ?? [];
  });
  return opts.categoryId === undefined ? facets : facets.filter((f) => f.categoryId === opts.categoryId);
}
