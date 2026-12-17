import { beforeEach, describe, expect, it, vi } from "vitest";

import { getFilterDefinitions } from "../../src/kp/filters-service.js";
import { FILTERS_DESCRIPTION, handleFilters } from "../../src/tools/filters.js";
import type { FilterDefinition } from "../../src/types.js";
import { FUEL_DEF } from "./samples.js";

vi.mock("../../src/kp/filters-service.js", () => ({ getFilterDefinitions: vi.fn(), resolveAttributes: vi.fn(), getRealEstateCities: vi.fn() }));
vi.mock("../../src/taxonomy/categories.js", async () => (await import("./mocks.js")).taxonomyMock);

const defs = vi.mocked(getFilterDefinitions);

const YEAR_DEF: FilterDefinition = {
  code: "carManufactureYear", label: "Godište", kind: "range", rangeUsesOptions: true, unit: null,
  options: Array.from({ length: 20 }, (_, i) => ({ id: 2880 + i, label: `${2026 - i}.`, value: 2026 - i })),
};
const MODEL_DEF: FilterDefinition = { code: "carModel", label: "Model", kind: "multiselect", rangeUsesOptions: false, unit: null, options: [] };

function text(r: Awaited<ReturnType<typeof handleFilters>>): string {
  const first = r.content[0];
  return first?.type === "text" ? first.text : "";
}

beforeEach(() => {
  vi.clearAllMocks();
  defs.mockResolvedValue([FUEL_DEF, YEAR_DEF, MODEL_DEF]);
});

describe("get_kp_filters", () => {
  it("needs a scope", async () => {
    expect((await handleFilters({})).isError).toBe(true);
  });

  it("lists filters with at most 12 options each", async () => {
    const r = await handleFilters({ categoryId: 2919 });
    expect(defs).toHaveBeenCalledWith({ categoryId: 2919, groupId: undefined });
    expect(text(r)).toContain("carFuelType (Gorivo) | one or more options | Dizel, Benzin");
    expect(text(r)).toContain("carManufactureYear (Godište) | range {from, to}, snapped to KP's steps | 2026., ");
    expect(text(r)).toContain("2015., ... (20)");
    expect(text(r)).toContain("carModel (Model) | one or more options | options appear only with the make's groupId");
    const year = (r.structuredContent?.filters as Record<string, unknown>[])[1];
    expect(year).toMatchObject({ optionCount: 20 });
    expect((year?.options as unknown[]).length).toBe(12);
  });

  it("returns every option of one attribute", async () => {
    const r = await handleFilters({ groupId: 2985, attribute: "carManufactureYear" });
    expect(defs).toHaveBeenCalledWith({ categoryId: 2919, groupId: 2985 });
    expect(text(r)).toContain("Options (20): 2026., ");
    expect(text(r)).toContain("2007.");
  });

  it("lists the valid codes for an unknown attribute", async () => {
    const r = await handleFilters({ groupId: 2985, attribute: "color" });
    expect(r.isError).toBe(true);
    expect(text(r)).toBe('No attribute "color" in group Volkswagen (2985); codes: carFuelType, carManufactureYear, carModel.');
  });

  it("treats an empty list as a normal answer", async () => {
    defs.mockResolvedValue([]);
    const r = await handleFilters({ groupId: 102 });
    expect(r.isError).toBeUndefined();
    expect(text(r)).toBe("group Grafičke kartice (102) has no attribute filters; use keywords, price and condition.");
  });

  it("keeps the description under 1.200 characters", () => {
    expect(FILTERS_DESCRIPTION.length).toBeLessThan(1200);
  });
});
