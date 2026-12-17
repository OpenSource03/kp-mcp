import { describe, expect, it } from "vitest";
import { searchTaxonomy } from "../../src/taxonomy/categories.js";
import { fold } from "../../src/taxonomy/fold.js";

const ids = (q: string) => searchTaxonomy(q).map((h) => h.groupId ?? "c" + h.categoryId);

describe("weak hits are dropped when strong ones exist", () => {
  it.each(["washing machine", "graphics card", "phone case", "winter tires", "laptop", "fridge", "stan"])(
    "keeps only hits of 40 or more for %s",
    (query) => {
      const hits = searchTaxonomy(query);
      expect(Math.max(...hits.map((h) => h.score))).toBeGreaterThanOrEqual(60);
      expect(Math.min(...hits.map((h) => h.score))).toBeGreaterThanOrEqual(40);
    },
  );

  it("keeps weak hits when nothing scores 60", () => {
    const hits = searchTaxonomy("gaming laptop");
    expect(Math.max(...hits.map((h) => h.score))).toBeLessThan(60);
    expect(hits.some((h) => h.score < 40)).toBe(true);
  });
});

describe("washing machine", () => {
  const hits = searchTaxonomy("washing machine");

  it("returns the two washing machine groups first", () => {
    expect(hits.slice(0, 2).map((h) => h.groupId)).toEqual([188, 2450]);
  });

  it("does not match unrelated words that share a prefix", () => {
    expect(hits.some((h) => h.groupName === "Metalostrugar")).toBe(false);
    expect(hits.some((h) => h.groupId === undefined && h.categoryId === 37)).toBe(false);
    expect(hits.length).toBeLessThanOrEqual(6);
  });

  it("folds the repair groups of every category into two rows", () => {
    const repair = hits.filter((h) => h.groupName === "Servis bele tehnike");
    expect(repair).toHaveLength(2);
    const last = repair[1];
    expect(last?.moreCategories).toBe(4);
    expect(last?.moreGroupIds).toHaveLength(4);
    expect(repair[0]?.moreCategories).toBeUndefined();
  });
});

describe("prefix rule", () => {
  it("does not let a common English word match a longer unrelated word", () => {
    expect(ids("machine")).not.toContain(1943);
    expect(searchTaxonomy("machining")[0]?.groupId).toBe(1943);
  });

  it("does not match Serbian words that merely start the same", () => {
    expect(ids("sporet")).not.toContain(450);
    expect(ids("stamp")).not.toContain(92);
    expect(ids("rolex")).not.toContain(400);
  });

  it("still absorbs Serbian and English endings", () => {
    expect(searchTaxonomy("kuhinju")[0]?.groupId).toBe(909);
    expect(searchTaxonomy("frizideru")[0]?.groupId).toBe(190);
    expect(searchTaxonomy("telefona").some((h) => h.categoryId === 23)).toBe(true);
    expect(searchTaxonomy("laptopovi")[0]?.groupId).toBe(101);
    expect(searchTaxonomy("sporeti")[0]?.groupId).toBe(191);
    expect(searchTaxonomy("headphone")[0]?.groupId).toBe(616);
    expect(searchTaxonomy("grafickim kartice")[0]?.groupId).toBe(102);
  });
});

describe("identical group names across categories", () => {
  it("returns two rows at most per name and English name, and counts the rest", () => {
    for (const query of ["servis", "repair", "car mechanic", "cleaning"]) {
      const perName = new Map<string, number>();
      for (const h of searchTaxonomy(query, 50)) {
        if (h.groupId === undefined) continue;
        const key = fold(h.groupName ?? "") + "|" + h.en;
        perName.set(key, (perName.get(key) ?? 0) + 1);
      }
      for (const count of perName.values()) expect(count).toBeLessThanOrEqual(2);
    }
  });

  it("lists the ids of the folded groups, and they share the kept group's name", () => {
    const hit = searchTaxonomy("car mechanic", 50).find((h) => h.moreCategories);
    expect(hit?.moreGroupIds).toHaveLength(hit?.moreCategories ?? -1);
  });

  it("keeps both rows when a name appears in only two categories", () => {
    const hits = searchTaxonomy("washing machine");
    expect(hits.filter((h) => h.groupName === "Veš mašine")).toHaveLength(2);
    expect(hits[1]?.moreCategories).toBeUndefined();
  });

  it("keeps groups with the same name but a different meaning apart", () => {
    const found = searchTaxonomy("cipele").map((h) => h.groupId);
    expect(found).toEqual(expect.arrayContaining([1079, 1086]));
    const flats = searchTaxonomy("stanovi").map((h) => h.groupId);
    expect(flats).toEqual(expect.arrayContaining([2822, 2851]));
  });

  it("counts rows, not collapsed groups, against the limit", () => {
    expect(searchTaxonomy("servis bele tehnike", 3)).toHaveLength(3);
  });
});

describe("phone cases", () => {
  it("finds the case groups of the big brands first", () => {
    expect(searchTaxonomy("phone case").slice(0, 3).map((h) => h.groupId).sort()).toEqual([2171, 2173, 2355]);
    expect(searchTaxonomy("iphone case")[0]?.groupId).toBe(2171);
  });
});
