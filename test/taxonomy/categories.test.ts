import { describe, expect, it } from "vitest";
import {
  categoryIdForGroup, getCategory, getGroup, listCategories, searchTaxonomy, validateScope,
} from "../../src/taxonomy/categories.js";
import { CATEGORY_DATA } from "../../src/taxonomy/data/categories-data.js";

describe("baked tree", () => {
  it("has the 89 categories KP serves, with cars under 2919 and no 2013", () => {
    expect(listCategories()).toHaveLength(89);
    expect(getCategory(2013)).toBeUndefined();
    const cars = getCategory(2919);
    expect(cars?.name).toBe("Automobili");
    expect(Object.keys(cars?.groups ?? {})).toHaveLength(123);
    expect(cars?.groups[2985]).toBe("Volkswagen");
  });

  it("carries the renamed categories", () => {
    expect(getCategory(9)?.name).toBe("Poslovna oprema");
    expect(getCategory(539)?.name).toBe("Medicinska oprema");
    expect(getCategory(1318)?.name).toBe("Ugostiteljska oprema");
  });

  it("marks only Otkup as a buy-only category", () => {
    const buyOnly = listCategories().filter((c) => c.buyType).map((c) => c.id);
    expect(buyOnly).toEqual([3046]);
    expect(getCategory(3046)?.name).toBe("Otkup");
  });

  it("gives every category kind, adClass and an English name", () => {
    for (const c of listCategories()) {
      expect(["goods", "service", "job"]).toContain(c.kind);
      expect(c.adClass).not.toBe("");
      expect(c.en).not.toBe("");
    }
    expect(getCategory(2821)?.adClass).toBe("real_estate");
    expect(getCategory(2546)?.kind).toBe("job");
  });

  it("maps every group to exactly one category", () => {
    const seen = new Set<number>();
    for (const [categoryId, data] of Object.entries(CATEGORY_DATA)) {
      for (const groupId of Object.keys(data.groups).map(Number)) {
        expect(seen.has(groupId)).toBe(false);
        seen.add(groupId);
        expect(categoryIdForGroup(groupId)).toBe(Number(categoryId));
      }
    }
    expect(seen.size).toBe(2096);
  });

  it("returns undefined for an unknown group instead of throwing", () => {
    expect(categoryIdForGroup(999999)).toBeUndefined();
    expect(getGroup(999999)).toBeUndefined();
    expect(getGroup(102)).toMatchObject({ categoryId: 10, name: "Grafičke kartice", en: "graphics cards" });
  });
});

const top = (q: string) => {
  const hit = searchTaxonomy(q)[0];
  return hit ? (hit.groupId ?? hit.categoryId) : undefined;
};

describe("searchTaxonomy", () => {
  it.each([
    ["graphics card", 102],
    ["gpu", 102],
    ["video card", 102],
    ["fridge", 190],
    ["washing machine", 188],
    ["iphone", 489],
    ["car", 2919],
    ["volkswagen", 2985],
    ["apartment", 2822],
    ["headphones", 616],
    ["laptop", 101],
    ["bike", 912],
    ["sofa", 394],
    ["winter tires", 2909],
    ["dishwasher", 193],
    ["microwave", 194],
    ["air conditioner", 201],
    ["playstation", 1037],
    ["dress", 253],
    ["tablet", 766],
    ["camera", 16],
    ["wedding dress", 255],
    ["apartment for rent", 2851],
  ])("finds %s first as %i", (query, id) => {
    expect(top(query)).toBe(id);
  });

  it("finds the same results in Serbian, with or without diacritics, plurals and Cyrillic", () => {
    expect(top("frižider")).toBe(190);
    expect(top("frizider")).toBe(190);
    expect(top("frizideri")).toBe(190);
    expect(top("фрижидер")).toBe(190);
    expect(top("veš mašina")).toBe(188);
    expect(top("stan")).toBe(2822);
    expect(top("slušalice")).toBe(616);
    expect(top("grafička")).toBe(102);
    expect(top("polovan auto")).toBe(2919);
  });

  it("ranks an exact name above a phrase inside a longer name", () => {
    const hits = searchTaxonomy("graphics card");
    expect(hits[0]?.score).toBe(100);
    expect(hits[1]?.groupId).toBe(1226);
    expect(hits[1]?.score).toBeLessThan(100);
  });

  it("returns hit fields and respects the limit", () => {
    const hits = searchTaxonomy("laptop", 3);
    expect(hits).toHaveLength(3);
    expect(hits[0]).toMatchObject({ categoryId: 1221, groupId: 101, groupName: "Laptopovi", en: "laptops" });
    expect(searchTaxonomy("laptop")).toHaveLength(12);
    const cat = searchTaxonomy("car")[0];
    expect(cat).toMatchObject({ categoryId: 2919, categoryName: "Automobili", en: "cars" });
    expect(cat?.groupId).toBeUndefined();
  });

  it("matches a car make by its own name", () => {
    expect(top("skoda")).toBe(2974);
    expect(top("škoda")).toBe(2974);
    expect(top("alfa romeo")).toBe(2920);
    expect(top("bmw")).toBe(2925);
    expect(top("land rover")).toBe(2954);
  });

  it("uses the parent category when the group name alone does not match", () => {
    const hits = searchTaxonomy("car parts engine");
    expect(hits.some((h) => h.groupId === 592)).toBe(true);
  });

  it("ranks parts, equipment and other groups lower unless the query asks for them", () => {
    const plain = searchTaxonomy("iphone");
    expect(plain[0]?.groupId).toBe(489);
    const parts = searchTaxonomy("iphone parts");
    expect(parts[0]?.groupId).toBe(802);
  });

  it("returns nothing for an empty or unknown query", () => {
    expect(searchTaxonomy("")).toEqual([]);
    expect(searchTaxonomy("   ")).toEqual([]);
    expect(searchTaxonomy("qzxwvk")).toEqual([]);
  });
});

describe("validateScope", () => {
  it("accepts known ids and no ids", () => {
    expect(validateScope()).toEqual({ ok: true });
    expect(validateScope(2919)).toEqual({ ok: true });
    expect(validateScope(2919, 2985)).toEqual({ ok: true });
    expect(validateScope(undefined, 102)).toEqual({ ok: true });
  });

  it("names the replacement for the retired car category", () => {
    const result = validateScope(2013);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.message).toContain("2919");
      expect(result.message).toContain("Automobili");
    }
  });

  it("names the replacement for a retired group", () => {
    const result = validateScope(undefined, 2100);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.message).toContain("2985");
      expect(result.message).toContain("Volkswagen");
    }
  });

  it("rejects unknown ids with a pointer to list_kp_categories", () => {
    for (const result of [validateScope(123456), validateScope(undefined, 123456)]) {
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.message).toContain("list_kp_categories");
    }
  });

  it("rejects a group that belongs to another category", () => {
    const result = validateScope(10, 2985);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.message).toContain("2919");
      expect(result.message).toContain("Volkswagen");
    }
  });

  it("checks the live category list when one is given", () => {
    const live = [10, 2919];
    expect(validateScope(10, undefined, live)).toEqual({ ok: true });
    const gone = validateScope(15, undefined, live);
    expect(gone.ok).toBe(false);
    if (!gone.ok) expect(gone.message).toContain("Bela tehnika");
    expect(validateScope(15, undefined, live.map((id) => ({ id }))).ok).toBe(false);
    expect(validateScope(15, undefined, new Set([15]))).toEqual({ ok: true });
  });

  it("accepts a category that only the live list knows", () => {
    expect(validateScope(99999, undefined, [{ id: 99999 }, { id: 10 }])).toEqual({ ok: true });
  });

  it("ignores a null or empty live list", () => {
    expect(validateScope(15, undefined, null)).toEqual({ ok: true });
    expect(validateScope(15, undefined, [])).toEqual({ ok: true });
  });

  it("still names the replacement for 2013 when the live list is given", () => {
    const result = validateScope(2013, undefined, [2919]);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toContain("2919");
  });
});
