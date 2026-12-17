import { afterEach, describe, expect, it, vi } from "vitest";
import type { SearchRequest } from "../../src/types.js";
import { fixtureState, nextDataHtml, resetKpState, stubKpFetch } from "./fixture-fetch.js";

vi.mock("../../src/taxonomy/categories.js", () => ({
  categoryIdForGroup: (groupId: number) => new Map([[102, 10], [2985, 2919], [2822, 2821]]).get(groupId),
}));

const { getKeywordFacets, searchListings, titleMatchesExclusion } = await import("../../src/kp/search-service.js");

afterEach(resetKpState);

interface AdSpec {
  id: number;
  name?: string;
  price?: number;
  currency?: "eur" | "rsd";
  posted?: string;
  seller?: number;
  promoted?: boolean;
  type?: "sell" | "buy";
  views?: number;
  attributes?: Record<string, string>;
}

const RATE = 117.78;

/** A search page in KP's shape, built from the first ad of the keyword fixture. */
function page(ads: AdSpec[], meta: { total: number; pages: number; page: number }): string {
  const keyword = fixtureState("search-keyword");
  const search = keyword.search;
  if (typeof search !== "object" || search === null || !("byId" in search)) throw new Error("fixture shape");
  const byId = search.byId;
  if (typeof byId !== "object" || byId === null || !("156148311" in byId)) throw new Error("fixture shape");
  const template = byId["156148311"];
  const built: Record<string, unknown> = {};
  for (const ad of ads) {
    const price = ad.price ?? 100;
    const currency = ad.currency ?? "eur";
    built[String(ad.id)] = {
      ...(typeof template === "object" && template !== null ? template : {}),
      id: ad.id,
      name: ad.name ?? `Oglas ${ad.id}`,
      adUrl: `/x/y/oglas-${ad.id}/oglas/${ad.id}`,
      priceNumber: ad.type === "buy" ? 0 : price,
      priceText: ad.type === "buy" ? "Kupujem" : `${price} ${currency === "eur" ? "€" : "din"}`,
      currencyAcronym: currency,
      postedRaw: ad.posted ?? "2026-12-01 10:00:00",
      userId: ad.seller ?? ad.id,
      isTopSearch: ad.promoted ?? false,
      isTop: false,
      isPriority: false,
      type: ad.type ?? "sell",
      viewCount: String(ad.views ?? 10),
      adAttributes: ad.attributes
        ? [{ layout: "list", attributes: Object.entries(ad.attributes).map(([code, v]) => ({ code, uiControl: "label", values: [v] })) }]
        : [],
    };
  }
  return nextDataHtml({
    page: "/pretraga",
    props: {
      initialReduxState: {
        search: { ...meta, hasReachedLimit: false, adsIds: ads.map((a) => a.id), byId: built, lastSearchResult: { ads: [], searchUrl: "/pretraga?keywords=test" } },
        currencyConverter: { rates: { EUR: { middle: RATE } } },
      },
    },
  });
}

function request(overrides: Partial<SearchRequest> = {}): SearchRequest {
  return { query: "test", adType: "sell", sort: "relevance", page: 1, pages: 1, limit: 25, ...overrides };
}

describe("searchListings", () => {
  it("merges pages in order, drops repeated ids and reports the next page", async () => {
    const calls = stubKpFetch((url) => {
      const n = url.searchParams.get("page") ?? "1";
      if (n === "1") return { html: page([{ id: 1, promoted: true }, { id: 2 }, { id: 3 }], { total: 80, pages: 3, page: 1 }) };
      if (n === "2") return { html: page([{ id: 1, promoted: true }, { id: 4 }, { id: 5 }], { total: 80, pages: 3, page: 2 }) };
      return undefined;
    });
    const result = await searchListings(request({ pages: 2 }));
    expect(result.listings.map((l) => l.id)).toEqual([1, 2, 3, 4, 5]);
    expect(result.pagesFetched).toEqual([1, 2]);
    expect(result.nextPage).toBe(3);
    expect(result).toMatchObject({ total: 80, kpPages: 3, returned: 5, query: "test" });
    expect(result.searchUrl).toBe("https://www.kupujemprodajem.com/pretraga?keywords=test");
    expect(calls).toHaveLength(2);
  });

  it("stops at the end: a page past the end is clamped and empty", async () => {
    stubKpFetch((url) => (url.searchParams.get("page") === "2"
      ? { html: page([], { total: 2, pages: 1, page: 1 }) }
      : { html: page([{ id: 1 }, { id: 2 }], { total: 2, pages: 1, page: 1 }) }));
    const result = await searchListings(request({ pages: 2 }));
    expect(result.pagesFetched).toEqual([1]);
    expect(result.nextPage).toBeNull();
  });

  it("collapses duplicates by seller, folded title and price", async () => {
    stubKpFetch(() => ({ html: page([
      { id: 1, seller: 9, name: "iPhone 13 Pro", price: 500 },
      { id: 2, seller: 9, name: "IPHONE 13 pro!", price: 500 },
      { id: 3, seller: 9, name: "iPhone 13 Pro", price: 550 },
      { id: 4, seller: 8, name: "iPhone 13 Pro", price: 500 },
      { id: 5, seller: 9, name: "iphone 13 pro", price: 500 },
    ], { total: 5, pages: 1, page: 1 }) }));
    const result = await searchListings(request());
    expect(result.listings.map((l) => [l.id, l.duplicates])).toEqual([[1, 2], [3, undefined], [4, undefined]]);
    expect(result.dropped.duplicates).toBe(2);
  });

  it("re-sorts newest so pinned promoted ads fall into place; relevance keeps KP's order", async () => {
    const html = page([
      { id: 1, promoted: true, posted: "2026-12-01 00:02:00" },
      { id: 2, posted: "2026-12-17 19:46:00" },
      { id: 3, posted: "2026-12-10 08:00:00" },
    ], { total: 3, pages: 1, page: 1 });
    stubKpFetch(() => ({ html }));
    expect((await searchListings(request({ sort: "newest" }))).listings.map((l) => l.id)).toEqual([2, 3, 1]);
    expect((await searchListings(request({ sort: "relevance" }))).listings.map((l) => l.id)).toEqual([1, 2, 3]);
  });

  it("re-sorts most viewed", async () => {
    stubKpFetch(() => ({ html: page([{ id: 1, views: 5 }, { id: 2, views: 500 }, { id: 3, views: 50 }], { total: 3, pages: 1, page: 1 }) }));
    expect((await searchListings(request({ sort: "most_viewed" }))).listings.map((l) => l.id)).toEqual([2, 3, 1]);
  });

  it("price statistics in EUR across currencies, low-price flag with 8+ priced ads", async () => {
    const ads: AdSpec[] = [
      { id: 1, price: 1000 }, { id: 2, price: 1100 }, { id: 3, price: 1200 }, { id: 4, price: 1300 },
      { id: 5, price: 1400 }, { id: 6, price: 1500 }, { id: 7, price: Math.round(1000 * RATE), currency: "rsd" },
      { id: 8, price: 300 }, { id: 9, type: "buy" },
    ];
    stubKpFetch(() => ({ html: page(ads, { total: 9, pages: 1, page: 1 }) }));
    const result = await searchListings(request({ adType: "any" }));
    expect(result.priceStats).toEqual({ count: 8, min: 300, p25: 1000, median: 1150, p75: 1325, max: 1500 });
    expect(result.listings.find((l) => l.id === 7)?.priceEur).toBe(1000);
    expect(result.listings.filter((l) => l.lowPrice).map((l) => l.id)).toEqual([8]);
  });

  it("no low-price flag below 8 priced ads", async () => {
    stubKpFetch(() => ({ html: page([{ id: 1, price: 1000 }, { id: 2, price: 10 }], { total: 2, pages: 1, page: 1 }) }));
    const result = await searchListings(request());
    expect(result.listings.some((l) => l.lowPrice)).toBe(false);
  });

  it("drops by ad type, exclusion, promotion and attribute post-filters, then cuts to limit", async () => {
    stubKpFetch(() => ({ html: page([
      { id: 1, name: "RTX 3090 kartica" },
      { id: 2, name: "Kuleri za RTX 3090" },
      { id: 3, name: "Otkup", type: "buy" },
      { id: 4, name: "RTX 3090 promo", promoted: true },
      { id: 5, name: "Golf", attributes: { carKm: "130.000 km" } },
      { id: 6, name: "Golf", attributes: { carKm: "110.000 km" } },
      { id: 7, name: "RTX 3090 Ti" },
    ], { total: 7, pages: 1, page: 1 }) }));
    const result = await searchListings(request({
      exclude: ["kuler"], excludePromoted: true, postFilters: [{ code: "carKm", max: 120000 }], limit: 2,
    }));
    expect(result.dropped).toEqual({ promoted: 1, excluded: 1, duplicates: 0, attributeMismatch: 1 });
    expect(result.listings.map((l) => l.id)).toEqual([1, 6]);
    expect(result.returned).toBe(2);
  });

  it("parses a real keyword page end to end", async () => {
    stubKpFetch(() => "search-keyword");
    const result = await searchListings(request({ query: "rtx 3090" }));
    expect(result.total).toBe(205);
    expect(result.listings.every((l) => l.type === "sell")).toBe(true);
    expect(result.priceStats?.count).toBeGreaterThan(10);
    expect(result.nextPage).toBe(2);
  });
});

describe("exclusion matching", () => {
  it("matches word prefixes after folding", () => {
    expect(titleMatchesExclusion("Kuleri za grafičke", "kuler")).toBe(true);
    expect(titleMatchesExclusion("Hladnjak", "kuler")).toBe(false);
    expect(titleMatchesExclusion("Kućište ATX", "kuciste")).toBe(true);
    expect(titleMatchesExclusion("Akuler", "kuler")).toBe(false);
  });
});

describe("getKeywordFacets", () => {
  it("requests the bare keyword search once and caches it", async () => {
    const calls = stubKpFetch(() => "search-keyword");
    const facets = await getKeywordFacets("rtx 3090");
    expect(facets).toHaveLength(6);
    expect(await getKeywordFacets("rtx 3090", { categoryId: 3046 })).toEqual([
      expect.objectContaining({ groupId: 3052, groupName: "Otkup IT opreme" }),
    ]);
    expect(calls).toEqual(["https://www.kupujemprodajem.com/pretraga?keywords=rtx+3090"]);
  });

  it("reuses the main response when the search itself was bare", async () => {
    const calls = stubKpFetch(() => "search-keyword");
    await searchListings(request({ query: "rtx 3090", adType: "any" }));
    await getKeywordFacets("rtx 3090");
    expect(calls).toHaveLength(1);
  });
});
