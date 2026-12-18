import type { AttributePostFilter, GroupFacet, PriceStats, SearchListing, SearchRequest, SearchResultSet } from "../types.js";
import { TtlCache } from "./cache.js";
import { ingestDefinitions } from "./filters-service.js";
import { fetchKpState, startFreshSession } from "./http.js";
import { parseSearchState, searchPageProblem, type ParsedSearchPage } from "./parse-search.js";
import { fold, foldedTokens, parseSrNumber } from "./text.js";
import { buildSearchUrl } from "./urls.js";

export type { AttributePostFilter, SearchRequest } from "../types.js";

const MINUTE_MS = 60 * 1000;
const pageCache = new TtlCache<ParsedSearchPage>(MINUTE_MS, 200);
const facetCache = new TtlCache<GroupFacet[]>(15 * MINUTE_MS, 300);
// Page-1 URLs whose zero was already confirmed with a fresh session, so a repeat does not re-verify.
const verifiedZeros = new TtlCache<true>(MINUTE_MS, 200);

/** One KP search page, parsed. Side data and filter definitions are captured on the way. */
export async function fetchSearchPage(url: string): Promise<ParsedSearchPage> {
  return pageCache.getOrLoad(url, () => loadSearchPage(url));
}

async function loadSearchPage(url: string): Promise<ParsedSearchPage> {
  const page = await fetchKpState(url, (state) => searchPageProblem(state, requestedPage(url)));
  ingestDefinitions(page.state);
  return parseSearchState(page.state);
}

function requestedPage(url: string): number {
  const page = Number(new URL(url).searchParams.get("page") ?? "1");
  return Number.isInteger(page) && page > 0 ? page : 1;
}

/**
 * A zero on page 1 is double-checked with a fresh session and no cache, because KP's
 * degraded pages can look like a genuine empty result. The verified page replaces the cached one.
 */
async function verifyZero(url: string): Promise<ParsedSearchPage> {
  const cached = pageCache.get(url);
  if (cached && verifiedZeros.get(url)) return cached;
  await startFreshSession();
  const page = await loadSearchPage(url);
  pageCache.set(url, page);
  verifiedZeros.set(url, true);
  return page;
}

/**
 * Hint for a zero-result search, from the groups KP reports for the bare keywords: either the
 * filters excluded every match in the requested scope, or the matches live in other groups.
 */
async function zeroResultHint(req: SearchRequest): Promise<string | null> {
  if (!req.query?.trim()) return null;
  const facets = await getKeywordFacets(req.query).catch((): GroupFacet[] => []);
  const query = req.query;
  const elsewhere = (): string | null => {
    if (facets.length === 0) return null;
    const top = [...facets].sort((x, y) => y.adCount - x.adCount).slice(0, 4)
      .map((f) => `${f.groupName} ${f.adCount} (groupId ${f.groupId})`);
    return `No ads for "${query}" in the requested scope, but KP finds them in: ${top.join(", ")}. Search again with one of those groupIds.`;
  };
  const excluded = (count: number, where: string): string =>
    `KP has ${count} ads for "${query}"${where} without filters; the added filters exclude them all.`;
  if (req.groupId !== undefined) {
    const facet = facets.find((f) => f.groupId === req.groupId);
    return facet ? excluded(facet.adCount, ` in group ${facet.groupName} (${facet.groupId})`) : elsewhere();
  }
  const scoped = req.categoryId === undefined ? facets : facets.filter((f) => f.categoryId === req.categoryId);
  const count = scoped.reduce((sum, f) => sum + f.adCount, 0);
  const where = req.categoryId === undefined ? "" : ` in category ${scoped[0]?.categoryName ?? req.categoryId} (${req.categoryId})`;
  if (count > 0) return excluded(count, where);
  return req.categoryId === undefined ? null : elsewhere();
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
  const warnings: string[] = [];
  if (first === 1 && firstResult.value.listings.length === 0) {
    const verified = await verifyZero(buildSearchUrl(req, 1));
    settled[0] = { status: "fulfilled", value: verified };
    if (verified.listings.length === 0) {
      const hint = await zeroResultHint(req);
      if (hint) warnings.push(hint);
    }
  }
  const firstPage = settled[0];
  if (firstPage?.status !== "fulfilled") throw new Error("KP search failed");
  const meta = firstPage.value.meta;
  const kpPages = meta.pages;

  // Keep pages in order up to the first failure or the end; a page past the end comes back clamped and empty.
  const pagesFetched: number[] = [];
  const merged: SearchListing[] = [];
  const seen = new Set<number>();
  let incomplete = 0;
  for (let i = 0; i < settled.length; i += 1) {
    const result = settled[i];
    const requested = pageNumbers[i] ?? first;
    if (!result || result.status === "rejected") break;   // nextPage then points at the failed page
    if (requested > Math.max(kpPages, 1) || result.value.listings.length === 0) break;
    pagesFetched.push(requested);
    incomplete += result.value.incomplete;
    for (const listing of result.value.listings) {
      if (seen.has(listing.id)) continue;   // promoted ads repeat across pages
      seen.add(listing.id);
      merged.push(listing);
    }
  }
  const lastFetched = pagesFetched[pagesFetched.length - 1];
  const nextPage = lastFetched !== undefined && lastFetched < kpPages ? lastFetched + 1 : null;

  const dropped = { promoted: 0, excluded: 0, duplicates: 0, attributeMismatch: 0, incomplete };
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
    ...(warnings.length > 0 ? { warnings } : {}),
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
