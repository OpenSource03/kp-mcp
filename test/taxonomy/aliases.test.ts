import { describe, expect, it } from "vitest";
import { CATEGORY_DATA } from "../../src/taxonomy/data/categories-data.js";
import {
  ALIAS_TABLE, BRAND_GROUP_IDS, CATEGORY_ALIASES, GROUP_ALIASES, parseAliasTable,
} from "../../src/taxonomy/data/category-aliases.js";
import { fold } from "../../src/taxonomy/fold.js";

describe("alias data", () => {
  it("has an alias entry for every category, English name first", () => {
    for (const [id, c] of Object.entries(CATEGORY_DATA)) {
      const aliases = CATEGORY_ALIASES[Number(id)];
      expect(aliases, c.name).toBeDefined();
      expect(aliases?.length).toBeGreaterThanOrEqual(3);
    }
    expect(Object.keys(CATEGORY_ALIASES)).toHaveLength(89);
  });

  it("has an alias entry for every group that is not a brand name", () => {
    const missing: string[] = [];
    for (const c of Object.values(CATEGORY_DATA)) {
      for (const [id, name] of Object.entries(c.groups)) {
        if (!GROUP_ALIASES[Number(id)] && !BRAND_GROUP_IDS.has(Number(id))) missing.push(id + " " + name);
      }
    }
    expect(missing).toEqual([]);
  });

  it("treats the car makes and phone brands as the brand-only groups", () => {
    expect(BRAND_GROUP_IDS.has(2985)).toBe(true);
    expect(BRAND_GROUP_IDS.has(75)).toBe(true);
    expect(BRAND_GROUP_IDS.has(102)).toBe(false);
    expect(BRAND_GROUP_IDS.size).toBe(123 + 28);
  });

  it("starts every alias list with plain English, without duplicates", () => {
    const lists = [...Object.values(CATEGORY_ALIASES), ...Object.values(GROUP_ALIASES)];
    for (const list of lists) {
      expect(list[0]).toMatch(/^[\x20-\x7e]+$/);
      const folded = list.map(fold);
      expect(new Set(folded).size).toBe(folded.length);
      expect(folded.every((f) => f.length > 0)).toBe(true);
    }
  });

  it("has no duplicate keys in the alias tables", () => {
    expect(ALIAS_TABLE.duplicates).toEqual([]);
  });

  it("only gives aliases to groups that exist", () => {
    const ids = new Set(Object.values(CATEGORY_DATA).flatMap((c) => Object.keys(c.groups).map(Number)));
    for (const id of ALIAS_TABLE.byId.keys()) expect(ids.has(id), String(id)).toBe(true);
    for (const id of Object.keys(GROUP_ALIASES)) expect(ids.has(Number(id))).toBe(true);
  });

  it("gives the everyday English words of the plan their aliases", () => {
    expect(GROUP_ALIASES[102]).toEqual(expect.arrayContaining(["graphics cards", "gpu", "video card"]));
    expect(GROUP_ALIASES[190]).toContain("fridge");
    expect(GROUP_ALIASES[188]).toContain("washing machine");
    expect(GROUP_ALIASES[2822]).toContain("apartment");
    expect(GROUP_ALIASES[616]).toContain("headphones");
    expect(CATEGORY_ALIASES[2919]).toEqual(expect.arrayContaining(["cars", "car"]));
  });
});

describe("parseAliasTable", () => {
  const table = parseAliasTable([
    ["-- comment", "Zvučnici = speakers; zvucnik", "* | Oprema i delovi = ~ accessories; ~ parts", "@7 = by id; second", ""].join("\n"),
  ]);

  it("reads names, suffix patterns and ids", () => {
    expect(table.byName.get("Zvučnici")).toEqual(["speakers", "zvucnik"]);
    expect(table.patterns.get("Oprema i delovi")).toEqual(["~ accessories", "~ parts"]);
    expect(table.byId.get(7)).toEqual(["by id", "second"]);
  });

  it("reports a duplicate key and rejects a malformed line", () => {
    expect(parseAliasTable(["A = x", "A = y"]).duplicates).toEqual(["A"]);
    expect(() => parseAliasTable(["no separator"])).toThrow();
  });
});

describe("derived aliases", () => {
  it("expands the head's English name in suffix patterns", () => {
    expect(GROUP_ALIASES[638]).toEqual(expect.arrayContaining(["speakers accessories", "speakers parts"]));
    expect(GROUP_ALIASES[802]).toEqual(expect.arrayContaining(["iphone parts"]));
  });

  it("lets an id entry override the name entry", () => {
    expect(GROUP_ALIASES[2851]?.[0]).toBe("apartments for rent");
    expect(GROUP_ALIASES[2822]?.[0]).toBe("apartments");
    expect(GROUP_ALIASES[1164]?.[0]).toBe("motorcycle engines and units");
    expect(GROUP_ALIASES[1102]?.[0]).toBe("generators");
  });
});
