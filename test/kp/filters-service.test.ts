import { afterEach, describe, expect, it, vi } from "vitest";
import { isRecord } from "../../src/kp/nextdata.js";
import { parseDefinitions, parseRealEstateCities } from "../../src/kp/parse-attributes.js";
import type { FilterDefinition } from "../../src/types.js";
import { fixtureState, resetKpState, stubKpFetch } from "./fixture-fetch.js";

vi.mock("../../src/taxonomy/categories.js", () => ({
  categoryIdForGroup: (groupId: number) => new Map([[102, 10], [2985, 2919], [2822, 2821]]).get(groupId),
}));

const { getFilterDefinitions, getRealEstateCities, resolveAttributes } = await import("../../src/kp/filters-service.js");
const { fetchSearchPage } = await import("../../src/kp/search-service.js");

afterEach(resetKpState);

function definitions(name: string, key: string): FilterDefinition[] {
  const adAttribute = fixtureState(name).adAttribute;
  if (!isRecord(adAttribute) || !isRecord(adAttribute.attributeDefinitionsSearch) || !isRecord(adAttribute.realEstateLocationOptions)) {
    throw new Error("fixture shape");
  }
  const cities = parseRealEstateCities(adAttribute.realEstateLocationOptions["1"]);
  return parseDefinitions(adAttribute.attributeDefinitionsSearch[key], cities);
}

const cars = definitions("search-cars", "2985");
const apartments = definitions("search-realestate", "2822");

describe("parseDefinitions", () => {
  it("maps car filters", () => {
    expect(cars).toHaveLength(15);
    expect(cars.find((d) => d.code === "carManufactureYear")).toMatchObject({ kind: "range", rangeUsesOptions: true, label: "Godište" });
    expect(cars.find((d) => d.code === "carKm")).toMatchObject({ kind: "range", unit: "km" });
    expect(cars.find((d) => d.code === "carFuelType")).toMatchObject({ kind: "multiselect", unit: null });
    expect(cars.find((d) => d.code === "carGearbox")?.kind).toBe("select");
    expect(cars.find((d) => d.code === "carModel")?.options.length).toBeGreaterThan(40);
  });

  it("maps real-estate filters with city options and raw area ranges", () => {
    expect(apartments.find((d) => d.code === "realEstateArea")).toMatchObject({ kind: "range", rangeUsesOptions: false, unit: "m²" });
    const location = apartments.find((d) => d.code === "realEstateLocation");
    expect(location?.options.length).toBe(179);
    expect(location?.options.find((o) => o.label === "Beograd")?.id).toBe(548);
  });
});

describe("resolveAttributes", () => {
  it("resolves labels, ids, English synonyms and lists", () => {
    const r = resolveAttributes(cars, {
      carFuelType: ["Diesel", "benzin"],
      carBodyType: "wagon",
      carGearbox: 2940,
      carModel: "golf 7",
    });
    expect(r.errors).toEqual([]);
    expect(r.params).toEqual([
      ["carFuelType", "2909"], ["carFuelType", "2908"], ["carBodyType", "2919"], ["carGearbox", "2940"], ["carModel", "4498"],
    ]);
    expect(r.applied).toContain("Gorivo: Dizel (2909), Benzin (2908)");
  });

  it("matches suv to Džip/SUV and starts-with labels", () => {
    expect(resolveAttributes(cars, { carBodyType: "suv" }).params[0]?.[0]).toBe("carBodyType");
    expect(resolveAttributes(cars, { carBodyType: "suv" }).errors).toEqual([]);
  });

  it("snaps ranges to options without a post-filter when they match exactly", () => {
    const r = resolveAttributes(cars, { carManufactureYear: { from: 2015 }, carKm: { to: 100000 } });
    expect(r.params).toEqual([["carManufactureYearFrom", "2896"], ["carKmTo", "3010"]]);
    expect(r.postFilters).toEqual([]);
    expect(r.applied).toEqual(["Godište: from 2015", "Kilometraža: to 100.000 km"]);
  });

  it("snaps outward and adds an exact post-filter between options", () => {
    const r = resolveAttributes(cars, { carKm: { from: 30000, to: 120000 }, carPowerHp: { from: 140 } });
    expect(r.params).toEqual([["carKmFrom", "3007"], ["carKmTo", "3011"], ["carPowerHpFrom", "3032"]]);
    expect(r.postFilters).toEqual([{ code: "carKm", min: 30000, max: 120000 }, { code: "carPowerHp", min: 140 }]);
  });

  it("reads an option id given as a range bound", () => {
    expect(resolveAttributes(cars, { carManufactureYear: { from: 2896 } }).params).toEqual([["carManufactureYearFrom", "2896"]]);
    expect(resolveAttributes(cars, { carKm: { to: "100.000 km" } }).params).toEqual([["carKmTo", "3010"]]);
  });

  it("sends raw numbers for ranges without options", () => {
    const r = resolveAttributes(apartments, { realEstateArea: { from: 50, to: 60 }, realEstateLocation: "beograd" });
    expect(r.params).toEqual([["realEstateAreaFrom", "50"], ["realEstateAreaTo", "60"], ["realEstateLocation", "548"]]);
  });

  it("explains an unknown value with the valid labels", () => {
    const r = resolveAttributes(cars, { carFuelType: "nuclear" });
    expect(r.params).toEqual([]);
    expect(r.errors).toEqual([
      'No option "nuclear" for carFuelType (Gorivo). Valid: Benzin, Dizel, Gas, Benzin + Gas, Dizel + Gas, '
        + "Električni pogon, Hibridni pogon (dizel), Hibridni pogon (benzin), Plug-in hibrid, Metan.",
    ]);
    expect(resolveAttributes(cars, { carFuelType: "electric" }).params).toEqual([["carFuelType", expect.any(String)]]);
  });

  it("rejects unknown codes and a range given to a select", () => {
    expect(resolveAttributes(cars, { carColour: "red" }).errors[0]).toMatch(/^Unknown attribute "carColour"\. Valid codes: carModel, /);
    expect(resolveAttributes(cars, { carFuelType: { from: 1 } }).errors).toHaveLength(1);
    expect(resolveAttributes([], { carKm: 1 }).errors[0]).toContain("no attribute filters");
  });

  it("carModel without the make's group has no options and says so", () => {
    const noModels = cars.map((d) => (d.code === "carModel" ? { ...d, options: [] } : d));
    expect(resolveAttributes(noModels, { carModel: "Golf" }).errors[0]).toContain("groupId");
  });
});

describe("getFilterDefinitions", () => {
  it("requests the scope once and caches it", async () => {
    const calls = stubKpFetch(() => "search-cars");
    expect(await getFilterDefinitions({ groupId: 2985 })).toHaveLength(15);
    expect(await getFilterDefinitions({ groupId: 2985, categoryId: 2919 })).toHaveLength(15);
    expect(calls).toEqual(["https://www.kupujemprodajem.com/pretraga?categoryId=2919&groupId=2985"]);
  });

  it("is filled for free by a search page and returns [] for a scope without filters", async () => {
    const calls = stubKpFetch((url) => (url.searchParams.get("groupId") === "102" ? "search-group" : "search-realestate"));
    await fetchSearchPage("https://www.kupujemprodajem.com/pretraga?categoryId=2821&groupId=2822&realEstateLocation=548");
    expect(await getFilterDefinitions({ groupId: 2822 })).toHaveLength(10);
    expect((await getRealEstateCities()).length).toBe(179);
    expect(await getFilterDefinitions({ groupId: 102 })).toEqual([]);
    expect(calls).toHaveLength(2);
  });
});
