import { describe, expect, it } from "vitest";
import { LOCATION_DATA } from "../../src/taxonomy/data/locations-data.js";
import { resolveLocation } from "../../src/taxonomy/locations.js";

const idOf = (input: string | number) => {
  const r = resolveLocation(input);
  return "id" in r ? r.id : undefined;
};

describe("location data", () => {
  it("has the 321 places KP serves with unique ids", () => {
    expect(LOCATION_DATA).toHaveLength(321);
    expect(new Set(LOCATION_DATA.map((l) => l.id)).size).toBe(321);
    expect(LOCATION_DATA.find((l) => l.id === 1)?.name).toBe("Beograd");
  });
});

describe("resolveLocation", () => {
  it("resolves a plain name, with or without diacritics", () => {
    expect(resolveLocation("Beograd")).toEqual({ id: 1, name: "Beograd" });
    expect(resolveLocation("Niš")).toEqual({ id: 2, name: "Niš" });
    expect(idOf("nis")).toBe(2);
    expect(idOf("Novi Sad")).toBe(16);
    expect(idOf("kragujevac")).toBe(11);
    expect(idOf("Kruševac")).toBe(17);
    expect(idOf("krusevac")).toBe(17);
    expect(idOf("Чачак")).toBe(18);
  });

  it("finds a Belgrade municipality by its short name", () => {
    expect(resolveLocation("Voždovac")).toMatchObject({ name: "Beograd | Voždovac" });
    expect(resolveLocation("vozdovac")).toMatchObject({ name: "Beograd | Voždovac" });
    expect(resolveLocation("Beograd | Voždovac")).toMatchObject({ name: "Beograd | Voždovac" });
    expect(resolveLocation("Beograd, Zemun")).toMatchObject({ name: "Beograd | Zemun" });
    expect(resolveLocation("Novi Beograd")).toMatchObject({ name: "Beograd | Novi Beograd" });
  });

  it("knows the common short names", () => {
    expect(idOf("belgrade")).toBe(1);
    expect(idOf("Belgrade")).toBe(1);
    expect(idOf("bg")).toBe(1);
    expect(idOf("NS")).toBe(16);
    expect(idOf("nis")).toBe(2);
    expect(idOf("kg")).toBe(11);
  });

  it("accepts a numeric id and checks it exists", () => {
    expect(resolveLocation(16)).toEqual({ id: 16, name: "Novi Sad" });
    expect(resolveLocation("16")).toEqual({ id: 16, name: "Novi Sad" });
    expect(resolveLocation(999999)).toMatchObject({ error: expect.stringContaining("999999") });
  });

  it("uses a starts-with match when it is unique", () => {
    expect(resolveLocation("Kragujev")).toMatchObject({ id: 11 });
    expect(resolveLocation("Smederevska")).toMatchObject({ name: "Smederevska Palanka" });
  });

  it("reports an ambiguous name with the candidates", () => {
    const r = resolveLocation("Novi");
    expect("error" in r).toBe(true);
    if ("error" in r) {
      expect(r.suggestions.length).toBeGreaterThan(1);
      expect(r.suggestions).toEqual(expect.arrayContaining(["Novi Sad"]));
    }
  });

  it("suggests the five nearest names for an unknown place", () => {
    const r = resolveLocation("Beogrd");
    expect("error" in r).toBe(true);
    if ("error" in r) {
      expect(r.suggestions).toHaveLength(5);
      expect(r.suggestions).toContain("Beograd");
    }
    const far = resolveLocation("Atlantis");
    expect("error" in far && far.suggestions.length).toBe(5);
  });

  it("rejects an empty input", () => {
    expect("error" in resolveLocation("   ")).toBe(true);
  });

  it("resolves against a custom place list such as the real-estate cities", () => {
    const cities = [{ id: 548, name: "Beograd" }, { id: 600, name: "Novi Sad" }, { id: 601, name: "Niš" }];
    expect(resolveLocation("novi sad", cities)).toEqual({ id: 600, name: "Novi Sad" });
    expect(resolveLocation("ns", cities)).toEqual({ id: 600, name: "Novi Sad" });
    expect(resolveLocation("belgrade", cities)).toEqual({ id: 548, name: "Beograd" });
    expect(resolveLocation(601, cities)).toEqual({ id: 601, name: "Niš" });
    expect("error" in resolveLocation(1, cities)).toBe(true);
    const missing = resolveLocation("Kragujevac", cities);
    expect("error" in missing && missing.suggestions).toHaveLength(3);
  });
});
