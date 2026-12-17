import { describe, expect, it } from "vitest";
import { isRecord } from "../../src/kp/nextdata.js";
import { isListingComplete, parseListingState } from "../../src/kp/parse-listing.js";
import type { ListingDetail } from "../../src/types.js";
import { fixtureState, loadFixture } from "./fixture-fetch.js";

function listing(name: string, id: number): ListingDetail {
  const result = parseListingState(fixtureState(name), loadFixture(name).status, id);
  if (result.kind !== "ok") throw new Error(`${name} did not parse: ${result.message}`);
  return result.listing;
}

describe("parseListingState", () => {
  it("car listing: specs from highlight, grid and custom sections, features from list sections", () => {
    const car = listing("listing-car", 194881944);
    expect(car.specs.slice(0, 7)).toEqual([
      { code: "carManufactureYear", label: "Godište", value: "2015" },
      { code: "carKm", label: "Kilometraža", value: "220.000 km" },
      { code: "carFuelType", label: "Gorivo", value: "Dizel" },
      { code: "carModel", label: "Model", value: "Golf 7" },
      { code: "carBodyType", label: "Karoserija", value: "Karavan" },
      { code: "carCc", label: "Kubikaža", value: "1.600 cm³" },
      { code: "carPowerInfo", label: "Snaga", value: "110 KS (81 kW)" },
    ]);
    expect(new Set(car.specs.map((s) => s.code)).size).toBe(car.specs.length);
    expect(car.specs.some((s) => s.value.startsWith("https://"))).toBe(false);
    expect(car.features).toHaveLength(1);
    expect(car.features[0]?.label).toBe("Oprema");
    expect(car.features[0]?.items).toContain("ABS");
    expect(car.attributes.carKm).toBe("220.000 km");
    expect(car).toMatchObject({ price: 7400, currency: "eur", validUntil: "2027-01-03", delivery: { localPickup: false, courier: false } });
  });

  it("GPU listing: seller block, delivery flags, photo variants", () => {
    const gpu = listing("listing-basic", 197386995);
    expect(gpu.seller).toEqual({
      id: 2798666, username: "prodavac1", location: "Beograd | Voždovac", memberSince: "2021-08-15",
      reviewsPositive: expect.any(Number), reviewsNegative: expect.any(Number),
      phoneVerified: true, bankVerified: true, business: false, companyPib: null,
      responseInfo: expect.stringContaining("Odgovara"), about: "Opis prodavca.",
      adsUrl: "https://www.kupujemprodajem.com/pretraga?userId=2798666",
    });
    expect(gpu.delivery).toEqual({ localPickup: true, courier: true });
    expect(gpu.specs).toEqual([]);
    expect(gpu.description).toBe("Opis oglasa, prvi red.\nDrugi red & detalji.\n\nNovi pasus.");
    const photo = gpu.photos[0];
    expect(photo?.thumb).toContain("/tmb-300x300-197386995_");
    expect(photo?.big).toContain("/big-197386995_");
    expect(photo?.full).toMatch(/\/197386995_[^/]+\.webp$/);
  });

  it("ignores the malformed listing-page image and never exposes phone numbers", () => {
    const gpu = listing("listing-basic", 197386995);
    const json = JSON.stringify(gpu);
    expect(json).not.toContain("comundefined");
    expect(json).not.toMatch(/"(phone|ownerPhone|otherPhones)"/);
  });

  it("an id without a listing is not_found with KP's reason", () => {
    const record = fixtureState("listing-404");
    expect(isListingComplete(record)).toBe(true);
    expect(parseListingState(record, loadFixture("listing-404").status, 1).kind).toBe("not_found");
    expect(parseListingState(record, 404, 1).kind).toBe("not_found");
    const removed = parseListingState({ ad: { byId: {}, deletedAdInfo: { categoryName: "Odeća | Muška", groupName: "Majice" } } }, 200, 5);
    expect(removed).toEqual({ kind: "not_found", message: "The listing was removed or expired (it was in Odeća | Muška > Majice)." });
  });

  it("a deleted flag is not_found", () => {
    const state = fixtureState("listing-basic");
    const ad = state.ad;
    if (!isRecord(ad) || !isRecord(ad.byId) || !isRecord(ad.byId["197386995"])) throw new Error("fixture shape");
    ad.byId["197386995"].isAdDeleted = true;
    expect(parseListingState(state, 200, 197386995).kind).toBe("not_found");
  });
});
