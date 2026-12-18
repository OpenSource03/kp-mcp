import { beforeEach, describe, expect, it, vi } from "vitest";

import { getFilterDefinitions, getRealEstateCities, resolveAttributes } from "../../src/kp/filters-service.js";
import { getKeywordFacets, searchListings } from "../../src/kp/search-service.js";
import { KP_BUSY_MESSAGE, KpBusyError } from "../../src/kp/http.js";
import { z } from "zod";

import { handleSearch, SEARCH_DESCRIPTION, SearchInput, type SearchArgs } from "../../src/tools/search.js";
import type { SearchRequest } from "../../src/types.js";
import { FUEL_DEF, resultSet, searchListing } from "./samples.js";

vi.mock("../../src/kp/search-service.js", () => ({ searchListings: vi.fn(), getKeywordFacets: vi.fn() }));
vi.mock("../../src/kp/filters-service.js", () => ({
  getFilterDefinitions: vi.fn(), resolveAttributes: vi.fn(), getRealEstateCities: vi.fn(),
  sampleLabels: (d: { options: { label: string }[] }, max: number) => d.options.slice(0, max).map((o) => o.label),
}));
vi.mock("../../src/kp/currency.js", () => ({ eurRate: () => 117.78 }));
vi.mock("../../src/kp/urls.js", async () => ({ snapRadiusKm: (await import("./mocks.js")).snapRadiusMock }));
vi.mock("../../src/taxonomy/categories.js", async () => (await import("./mocks.js")).taxonomyMock);
vi.mock("../../src/taxonomy/locations.js", async () => ({ resolveLocation: (await import("./mocks.js")).resolveLocationMock }));

const search = vi.mocked(searchListings);
const facets = vi.mocked(getKeywordFacets);
const defs = vi.mocked(getFilterDefinitions);
const resolve = vi.mocked(resolveAttributes);
const cities = vi.mocked(getRealEstateCities);

function text(r: Awaited<ReturnType<typeof handleSearch>>): string {
  const first = r.content[0];
  return first?.type === "text" ? first.text : "";
}

function lastRequest(): SearchRequest {
  const call = search.mock.calls.at(-1);
  if (!call) throw new Error("searchListings was not called");
  return call[0];
}

beforeEach(() => {
  vi.clearAllMocks();
  search.mockImplementation(async (req) => resultSet({ query: req.query ?? null }));
  facets.mockResolvedValue([
    { categoryId: 10, categoryName: "Kompjuteri | Desktop", groupId: 102, groupName: "Grafičke kartice", adCount: 31 },
    { categoryId: 10, categoryName: "Kompjuteri | Desktop", groupId: 767, groupName: "Kuleri", adCount: 30 },
  ]);
  defs.mockResolvedValue([]);
});

describe("search_kp validation", () => {
  const cases: [SearchArgs, RegExp][] = [
    [{ query: "a", queries: ["b", "c"] }, /not both/],
    [{ exclude: ["kuler"] }, /Give query/],
    [{ queries: ["a", "b", "c"], pages: 3 }, /at most 8 \(got 3 × 3\)/],
    [{ query: "golf", attributes: { carKm: { to: 1 } } }, /need groupId or categoryId/],
    [{ categoryId: 2919, attributes: { carModel: "Golf" } }, /carModel needs the make's groupId/],
    [{ categoryId: 2013 }, /cars are 2919/],
    [{ query: "a", priceFrom: 500, priceTo: 100 }, /swap/],
    [{ query: "a", radiusKm: 25 }, /radiusKm needs location/],
    [{ query: "a", location: "Atlantis" }, /Unknown location "Atlantis". Closest: Beograd, Novi Sad/],
  ];
  it.each(cases)("rejects %j", async (args, message) => {
    const r = await handleSearch(args);
    expect(r.isError).toBe(true);
    expect(text(r)).toMatch(message);
    expect(text(r).split("\n")).toHaveLength(1);
    expect(search).not.toHaveBeenCalled();
  });

  it("rejects an oversized location in the schema, before the fuzzy matcher runs", () => {
    const schema = z.object(SearchInput);
    expect(schema.safeParse({ query: "a", location: "Novi Sad" }).success).toBe(true);
    expect(schema.safeParse({ query: "a", location: "q".repeat(81) }).success).toBe(false);
  });

  it("caps attribute count, attribute codes and attribute strings in the schema", () => {
    const schema = z.object(SearchInput);
    const many = Object.fromEntries(Array.from({ length: 21 }, (_, i) => [`code${i}`, "x"]));
    expect(schema.safeParse({ groupId: 2985, attributes: { carFuelType: "dizel" } }).success).toBe(true);
    expect(schema.safeParse({ groupId: 2985, attributes: many }).success).toBe(false);
    expect(schema.safeParse({ groupId: 2985, attributes: { ["c".repeat(61)]: "x" } }).success).toBe(false);
    expect(schema.safeParse({ groupId: 2985, attributes: { carFuelType: "d".repeat(101) } }).success).toBe(false);
  });

  it("answers with the plain busy message when the KP budget is spent", async () => {
    search.mockRejectedValue(new KpBusyError());
    const r = await handleSearch({ queries: ["rtx 3090", "rtx 3080"] });
    expect(r.isError).toBe(true);
    expect(text(r)).toBe(KP_BUSY_MESSAGE);
  });
});

describe("search_kp defaults and mapping", () => {
  it("defaults to sell ads, relevance, one page of 25 and asks for facets", async () => {
    await handleSearch({ query: "rtx 3090" });
    expect(lastRequest()).toMatchObject({ query: "rtx 3090", adType: "sell", sort: "relevance", page: 1, pages: 1, limit: 25 });
    expect(lastRequest().currency).toBeUndefined();
    expect(facets).toHaveBeenCalledWith("rtx 3090", { categoryId: undefined });
  });

  it("defaults the currency to eur when a price bound is set", async () => {
    await handleSearch({ query: "rtx 3090", priceTo: 900 });
    expect(lastRequest()).toMatchObject({ priceTo: 900, currency: "eur" });
  });

  it("adds the parent category for a group, sorts by newest without keywords and skips facets", async () => {
    const r = await handleSearch({ groupId: 102 });
    expect(lastRequest()).toMatchObject({ categoryId: 10, groupId: 102, sort: "newest" });
    expect(facets).not.toHaveBeenCalled();
    expect(text(r)).toContain("KP browse | group Grafičke kartice (102) | sell ads | sort newest");
    expect(text(r)).toContain("Filters for this group: none.");
  });

  it("uses relevance only with keywords", async () => {
    const r = await handleSearch({ sellerId: 5, sort: "relevance" });
    expect(lastRequest().sort).toBe("newest");
    expect(text(r)).toContain("Note: relevance needs keywords");
  });

  it("shows buy and sell ads in a buy-only category", async () => {
    await handleSearch({ categoryId: 3046 });
    expect(lastRequest().adType).toBe("any");
  });

  it("maps period, sort and the remaining flags", async () => {
    await handleSearch({ query: "x", postedWithin: "3days", sort: "price_desc", only: ["with_price"], searchDescriptions: true, excludePromoted: true, exclude: ["kuler"] });
    expect(lastRequest()).toMatchObject({ period: "3day", sort: "price_desc", only: ["with_price"], searchDescriptions: true, excludePromoted: true, exclude: ["kuler"] });
  });

  it("splits the limit across queries with a floor of 5 and merges facets", async () => {
    const r = await handleSearch({ queries: ["rtx 3090", "rtx 3080", "rtx 4070"] });
    expect(search).toHaveBeenCalledTimes(3);
    expect(lastRequest().limit).toBe(9);
    await handleSearch({ queries: ["a", "b"], limit: 6 });
    expect(lastRequest().limit).toBe(5);
    const sc = r.structuredContent;
    expect(sc?.facets).toEqual([
      { categoryId: 10, categoryName: "Kompjuteri | Desktop", groupId: 102, groupName: "Grafičke kartice", adCount: 93 },
      { categoryId: 10, categoryName: "Kompjuteri | Desktop", groupId: 767, groupName: "Kuleri", adCount: 90 },
    ]);
    expect(text(r)).toContain('Groups for "rtx 3090", "rtx 3080", "rtx 4070" (all ads, no filters): Grafičke kartice 93 (groupId 102) | Kuleri 90 (767)');
    expect(text(r)).toContain('On KP "rtx 3080": ');
  });

  it("resolves a location and snaps the radius", async () => {
    const r = await handleSearch({ query: "x", location: "beograd", radiusKm: 30 });
    expect(lastRequest()).toMatchObject({ locationId: 1, radiusKm: 50 });
    expect(r.structuredContent?.appliedFilters).toContain("location Beograd (1) +50 km");
  });

  it("resolves real-estate locations against the real-estate cities and ignores the radius", async () => {
    cities.mockResolvedValue([{ id: 548, name: "Beograd" }]);
    const r = await handleSearch({ groupId: 2822, location: "Beograd", radiusKm: 10 });
    expect(lastRequest()).toMatchObject({ categoryId: 2821, extraParams: [["realEstateLocation", "548"]] });
    expect(lastRequest().locationId).toBeUndefined();
    expect(text(r)).toContain("Note: radiusKm is ignored in real-estate categories.");
  });

  it("passes resolved attributes and post-filters", async () => {
    defs.mockResolvedValue([FUEL_DEF]);
    resolve.mockReturnValue({ params: [["carFuelType", "2909"], ["carKmTo", "3010"]], postFilters: [{ code: "carKm", max: 120000 }], applied: ["Gorivo: Dizel", "Kilometraža to 120.000 km"], errors: [] });
    const r = await handleSearch({ groupId: 2985, attributes: { carFuelType: "diesel", carKm: { to: 120000 } } });
    expect(defs).toHaveBeenCalledWith({ categoryId: 2919, groupId: 2985 });
    expect(lastRequest()).toMatchObject({ extraParams: [["carFuelType", "2909"], ["carKmTo", "3010"]], postFilters: [{ code: "carKm", max: 120000 }] });
    expect(text(r)).toContain("Filters: Gorivo: Dizel | Kilometraža to 120.000 km");
    expect(text(r)).toContain("Filters for this group: carFuelType (Gorivo): Dizel, Benzin. All options: get_kp_filters.");
  });

  it("names bare numeric attribute values with the filter label", async () => {
    defs.mockResolvedValue([{ code: "realEstateApartmentNumberOfRooms", label: "Broj soba", kind: "multiselect", rangeUsesOptions: false, unit: null, options: [] }]);
    search.mockResolvedValue(resultSet({ listings: [searchListing({ attributes: { realEstateArea: "59 m²", realEstateApartmentNumberOfRooms: "3.0", realEstateFloorInfo: "1/2" } })] }));
    const r = await handleSearch({ groupId: 2822 });
    expect(text(r)).toContain("| 59 m² | Broj soba 3.0 | Sprat 1/2");
  });

  it("never prints a raw attribute code", async () => {
    search.mockResolvedValue(resultSet({ listings: [searchListing({ attributes: { carManufactureYear: "2015", realEstateHeatingType: "2" } })] }));
    const r = await handleSearch({ query: "x" });
    expect(text(r)).toContain("| Godište 2015 | heating type 2");
  });

  it("labels price statistics that cover only part of the result set", async () => {
    const priceSorted = await handleSearch({ query: "rtx 3080", sort: "price_asc" });
    expect(text(priceSorted)).toContain("Prices in EUR of the 27 fetched ads (cheapest first, not the whole market): min 130,");
    const descending = await handleSearch({ query: "x", sort: "price_desc" });
    expect(text(descending)).toContain("(most expensive first, not the whole market)");
    search.mockResolvedValue(resultSet({ kpPages: 1, nextPage: null }));
    const complete = await handleSearch({ query: "x" });
    expect(text(complete)).toContain("Prices in EUR (n=27): min 130,");
  });

  it("fails with the resolver's error list", async () => {
    defs.mockResolvedValue([FUEL_DEF]);
    resolve.mockReturnValue({ params: [], postFilters: [], applied: [], errors: ["carFuelType: no option \"plin\"; valid: Dizel, Benzin."] });
    const r = await handleSearch({ groupId: 2985, attributes: { carFuelType: "plin" } });
    expect(r.isError).toBe(true);
    expect(text(r)).toContain("valid: Dizel, Benzin");
  });

  it("fails when the scope has no attribute filters", async () => {
    const r = await handleSearch({ groupId: 102, attributes: { x: 1 } });
    expect(r.isError).toBe(true);
    expect(text(r)).toMatch(/no attribute filters/);
  });

  it("reports a failed search as an error and a partial failure as a note", async () => {
    search.mockRejectedValueOnce(new Error("timeout"));
    expect((await handleSearch({ query: "x" })).isError).toBe(true);
    search.mockRejectedValueOnce(new Error("timeout"));
    const r = await handleSearch({ queries: ["a", "b"] });
    expect(r.isError).toBeUndefined();
    expect(text(r)).toContain('Note: search "a" failed: timeout');
  });
});

describe("search_kp output", () => {
  it("renders the documented layout", async () => {
    search.mockResolvedValue(resultSet({
      listings: [
        searchListing(),
        searchListing({ id: 156148311, promoted: true, shop: true, exchange: true, priceFixed: false, price: 470, priceEur: 470, title: "RTX 3060-3070", location: "Kovin", posted: "2026-12-17T08:00:00", renewed: true, views: 146660, favorites: 937, sellerId: 348661, duplicates: 3, snippet: "" }),
        searchListing({ id: 3, price: 1900, currency: "rsd", priceEur: 16.13, priceFixed: false, attributes: { carManufactureYear: "2015", carKm: "220.000 km" }, lowPrice: true, snippet: "" }),
      ],
      returned: 3,
    }));
    const r = await handleSearch({ query: "rtx 3090" });
    expect(text(r)).toBe([
      'KP search "rtx 3090" | sell ads | sort relevance',
      "31 total | KP page 1 of 2 | showing 3 | dropped: 2 duplicates, 1 excluded | next page: 2",
      "Prices in EUR of the 27 fetched ads (KP page 1 of 2, a sample, not the whole market): min 130, p25 870, median 990, p75 1.200, max 3.200 | 1 EUR = 117.78 RSD",
      "",
      "1. #197386995 Rtx 3090 24gb Evga Ftw3 Ultra",
      "   1.200 EUR fixed | used | Beograd, Voždovac | 2026-12-03 | 586 views, 16 saved | seller 2798666",
      '   "Na prodaju neotvorena u foliji"',
      "   https://www.kupujemprodajem.com/kompjuteri-desktop/graficke-kartice/rtx-3090/oglas/197386995",
      "2. #156148311 [PROMOTED] RTX 3060-3070",
      "   470 EUR, swap possible | used | Kovin | renewed 2026-12-17 | 146.660 views, 937 saved | seller 348661 | shop | +3 similar from this seller",
      "   https://www.kupujemprodajem.com/kompjuteri-desktop/graficke-kartice/rtx-3090/oglas/197386995",
      "3. #3 Rtx 3090 24gb Evga Ftw3 Ultra",
      "   1.900 RSD (≈16 EUR) | used | Beograd, Voždovac | 2026-12-03 | 586 views, 16 saved | seller 2798666 | Godište 2015 | 220.000 km | [LOW PRICE]",
      "   https://www.kupujemprodajem.com/kompjuteri-desktop/graficke-kartice/rtx-3090/oglas/197386995",
      "",
      'Groups for "rtx 3090" (all ads, no filters): Grafičke kartice 31 (groupId 102) | Kuleri 30 (767)',
      "On KP: https://www.kupujemprodajem.com/pretraga?keywords=rtx%203090",
    ].join("\n"));
  });

  it("prints a recovery hint for zero results", async () => {
    search.mockResolvedValue(resultSet({ total: 0, kpPages: 0, returned: 0, nextPage: null, priceStats: null, listings: [] }));
    facets.mockResolvedValue([]);
    const r = await handleSearch({ query: "qqqzzz", condition: ["new"] });
    expect(text(r)).toContain("Filters: condition new\n0 results.\nTry: remove a word, set searchDescriptions, or drop groupId.");
  });

  it("returns lean structured content without data URLs", async () => {
    const r = await handleSearch({ query: "rtx 3090" });
    const json = JSON.stringify(r);
    expect(json).not.toContain("data:");
    expect(json).not.toMatch(/:null|:false|:""|:\[\]|:\{\}/);
    expect(r.structuredContent).toMatchObject({ eurRate: 117.78, appliedFilters: ["sell ads", "sort relevance"] });
    expect(json).not.toContain("thumbUrl");
  });

  it("keeps the description under 1.200 characters", () => {
    expect(SEARCH_DESCRIPTION.length).toBeLessThan(1200);
  });
});

describe("search_kp degraded-page reporting", () => {
  it("prints incomplete entries in the dropped list and lifts service warnings into the notes", async () => {
    const warning = 'KP has 31 ads for "rtx 3090" in group Grafičke kartice (102) without filters; the added filters exclude them all.';
    search.mockResolvedValue(resultSet({
      dropped: { promoted: 0, excluded: 1, duplicates: 2, attributeMismatch: 0, incomplete: 2 },
      warnings: [warning],
    }));
    const r = await handleSearch({ query: "rtx 3090" });
    expect(text(r)).toContain("dropped: 2 duplicates, 1 excluded, 2 incomplete");
    expect(text(r)).toContain(`Note: ${warning}`);
    expect(r.structuredContent?.warnings).toContain(warning);
    expect(JSON.stringify(r.structuredContent?.results)).not.toContain("the added filters exclude");
  });
});

