import { afterEach, describe, expect, it } from "vitest";
import { eurRate } from "../../src/kp/currency.js";
import { captureSideData, getLiveCategories } from "../../src/kp/nextdata.js";
import { isRecord } from "../../src/kp/nextdata.js";
import { isSearchComplete, parseSearchState, searchPageProblem } from "../../src/kp/parse-search.js";
import { fixtureState, resetKpState } from "./fixture-fetch.js";

function parsed(name: string) {
  const state = fixtureState(name);
  captureSideData(state);
  return parseSearchState(state);
}

afterEach(resetKpState);

describe("parseSearchState", () => {
  it("keyword search: counts, facets, a promoted ad", () => {
    const page = parsed("search-keyword");
    expect(page.meta).toEqual({
      total: 205, pages: 7, page: 1, capped: false,
      searchUrl: "https://www.kupujemprodajem.com/pretraga?keywords=rtx%203090",
    });
    expect(page.listings).toHaveLength(30);
    expect(page.facets).toHaveLength(6);
    expect(page.facets?.[0]).toEqual({
      categoryId: 10, categoryName: "Kompjuteri | Desktop", groupId: 91, groupName: "Kompjuteri", adCount: expect.any(Number),
    });
    const first = page.listings[0];
    expect(first).toMatchObject({
      id: 156148311, title: "RTX 3060-3070-3080-3090- AMD 6600-6700XT-6800XT-6900XT",
      url: "https://www.kupujemprodajem.com/kompjuteri-desktop/graficke-kartice/rtx-3060-3070-3080-3090-amd-6600-6700xt-6800xt-6900xt/oglas/156148311",
      price: 470, currency: "eur", priceText: "470 €", priceEur: 470, priceFixed: false, exchange: true,
      type: "sell", kind: "goods", condition: "used", location: "Kovin", posted: "2026-12-17T00:02:06", renewed: true,
      views: 146668, favorites: 937, categoryId: 10, groupId: 102, groupName: "Grafičke kartice", sellerId: 348661,
      promoted: true, shop: false, immediate: true, pricePerUnit: null, attributes: {},
    });
    expect(first?.thumbUrl).toMatch(/^https:\/\/images\.kupujemprodajem\.com\/photos\/.*tmb-300x300-/);
    expect(page.listings.find((l) => l.id === 198038291)?.shop).toBe(true);
  });

  it("converts RSD prices with the page's EUR rate", () => {
    const page = parsed("search-keyword");
    expect(eurRate()).toBeGreaterThan(100);
    const rsd = page.listings.find((l) => l.id === 154656776);
    expect(rsd).toMatchObject({ price: 5300, currency: "rsd" });
    expect(rsd?.priceEur).toBeCloseTo(5300 / eurRate(), 2);
  });

  it("buy ads have no price", () => {
    const page = parsed("search-buy");
    expect(page.facets).toBeNull();
    expect(page.listings.every((l) => l.type === "buy")).toBe(true);
    expect(page.listings[0]).toMatchObject({ price: null, currency: null, priceEur: null, priceText: "Kupujem" });
  });

  it("flattens car attributes and strips the year dot", () => {
    const page = parsed("search-cars");
    expect(page.meta.total).toBe(27);
    expect(page.listings.find((l) => l.id === 193306070)?.attributes).toEqual({
      carManufactureYear: "2023", carKm: "59.023 km", carPowerHp: "200 KS", carCc: "1.968 cm³",
      carBodyType: "Limuzina", carFuelType: "Dizel", carGearbox: "Automatski menjač",
    });
  });

  it("apartments carry area, rooms, floor and a price per m²", () => {
    const apartment = parsed("search-realestate").listings.find((l) => l.id === 198035433);
    expect(apartment).toMatchObject({
      condition: null, pricePerUnit: "4.314 €/m²", location: "Beograd | Opština Palilula | Profesorska kolonija",
      attributes: { realEstateArea: "51 m²", realEstateApartmentNumberOfRooms: "2.0", realEstateFloorInfo: "2/5" },
    });
  });

  it("capped totals, empty and past-end pages", () => {
    const capped = parsed("search-capped");
    expect(capped.meta).toMatchObject({ total: 20000, capped: true });
    expect(capped.facets).toHaveLength(15);
    const empty = parsed("search-empty");
    expect(empty.meta.total).toBe(0);
    expect(empty.listings).toEqual([]);
    const past = parsed("search-past-end");
    expect(past.meta.page).toBe(7);
    expect(past.listings).toEqual([]);
  });

  it("tells an empty result from KP's stripped page", () => {
    expect(isSearchComplete(fixtureState("search-empty"))).toBe(true);
    expect(isSearchComplete({ search: { total: 0, adsIds: [] } })).toBe(false);
  });

  it("ignores partial category lists from trimmed pages", () => {
    parsed("search-keyword");
    expect(getLiveCategories()).toBeNull();
  });
});

describe("degraded search pages", () => {
  /** search-keyword with its search slice edited in place. */
  function keywordState(edit: (search: Record<string, unknown>, byId: Record<string, unknown>) => void) {
    const state = fixtureState("search-keyword");
    const search = state.search;
    if (!isRecord(search) || !isRecord(search.byId)) throw new Error("fixture shape");
    edit(search, search.byId);
    return state;
  }

  function breakEntries(byId: Record<string, unknown>, count: number, field: "name" | "adUrl" | "id"): void {
    for (const key of Object.keys(byId).slice(0, count)) {
      const ad = byId[key];
      if (isRecord(ad)) byId[key] = { ...ad, [field]: field === "id" ? 0 : "" };
    }
  }

  it("an empty byId with a positive total is degraded on page 1, fine past the end", () => {
    const empty = keywordState((search) => {
      search.byId = {};
      search.adsIds = [];
    });
    expect(searchPageProblem(empty)).toBe("search.byId empty while total is 205");
    expect(searchPageProblem(fixtureState("search-past-end"), 99)).toBeNull();
    expect(searchPageProblem(fixtureState("search-past-end"))).toBe("search.byId empty while total is 205");
    expect(searchPageProblem(fixtureState("search-empty"))).toBeNull();
  });

  it("isError on a page with ads and a missing byId are degraded", () => {
    expect(searchPageProblem(keywordState((search) => { search.isError = true; }))).toBe("search.isError is true on a non-empty page");
    expect(searchPageProblem(keywordState((search) => { delete search.byId; }))).toBe("search.byId missing");
  });

  it("isError on an empty page is KP's normal zero-result answer", () => {
    expect(searchPageProblem(keywordState((search) => {
      search.isError = true;
      search.byId = {};
      search.adsIds = [];
      search.total = 0;
      search.pages = 0;
    }))).toBeNull();
  });

  it("more than half the entries without name or adUrl is degraded", () => {
    expect(searchPageProblem(keywordState((_s, byId) => breakEntries(byId, 16, "name")))).toBe("16 of 30 entries lack id, name or adUrl");
    expect(searchPageProblem(keywordState((_s, byId) => breakEntries(byId, 15, "adUrl")))).toBeNull();
  });

  it("skips and counts a minority of incomplete entries instead of inventing URLs", () => {
    const state = keywordState((_s, byId) => {
      breakEntries(byId, 1, "adUrl");
      const keys = Object.keys(byId);
      const second = keys[1] === undefined ? undefined : byId[keys[1]];
      if (keys[1] !== undefined && isRecord(second)) byId[keys[1]] = { ...second, id: 0 };
    });
    captureSideData(state);
    const page = parseSearchState(state);
    expect(page.incomplete).toBe(2);
    expect(page.listings).toHaveLength(28);
    expect(page.listings.every((l) => l.id > 0 && new RegExp(`/oglas/${l.id}$`).test(l.url))).toBe(true);
    expect(page.listings.some((l) => l.url.includes("/a/b/c/"))).toBe(false);
  });
});

