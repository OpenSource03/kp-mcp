import { describe, expect, it, vi } from "vitest";

vi.mock("../../src/taxonomy/categories.js", () => ({
  categoryIdForGroup: (groupId: number) => new Map([[102, 10], [2985, 2919], [2822, 2821]]).get(groupId),
}));

const { buildSearchUrl, keywordsParam, listingUrl, snapRadiusKm } = await import("../../src/kp/urls.js");

const P = "https://www.kupujemprodajem.com/pretraga?";

describe("buildSearchUrl", () => {
  it("bare keywords are exactly /pretraga?keywords=", () => {
    expect(buildSearchUrl({ query: "rtx 3090" })).toBe(`${P}keywords=rtx+3090`);
    expect(buildSearchUrl({ query: "rtx 3090", sort: "relevance", page: 1, adType: "any" })).toBe(`${P}keywords=rtx+3090`);
  });

  it("adds exclusions as minus words", () => {
    expect(buildSearchUrl({ query: "rtx 3090", exclude: ["kuler", "-box", "two words"] }))
      .toBe(`${P}keywords=rtx+3090+-kuler+-box`);
    expect(keywordsParam("rtx -kuler", ["kuler"])).toBe("rtx -kuler");
  });

  it("adds the parent category for a group", () => {
    expect(buildSearchUrl({ query: "rtx 3090", groupId: 102 })).toBe(`${P}keywords=rtx+3090&categoryId=10&groupId=102`);
    expect(buildSearchUrl({ groupId: 2985, categoryId: 2919 })).toBe(`${P}categoryId=2919&groupId=2985`);
  });

  it("price bounds default to EUR", () => {
    expect(buildSearchUrl({ query: "frizider", priceFrom: 100, priceTo: 300 }))
      .toBe(`${P}keywords=frizider&priceFrom=100&priceTo=300&currency=eur`);
    expect(buildSearchUrl({ query: "frizider", priceTo: 30000, currency: "rsd" }))
      .toBe(`${P}keywords=frizider&priceTo=30000&currency=rsd`);
  });

  it("condition is comma-separated", () => {
    expect(buildSearchUrl({ query: "x", condition: ["new", "as-new"] })).toBe(`${P}keywords=x&condition=new%2Cas-new`);
  });

  it("location with a snapped radius", () => {
    expect(buildSearchUrl({ query: "x", locationId: 1, radiusKm: 30 })).toBe(`${P}keywords=x&locationId=1&locationRadius=50`);
    expect(buildSearchUrl({ query: "x", radiusKm: 30 })).toBe(`${P}keywords=x`);
  });

  it("repeats attribute parameters", () => {
    expect(buildSearchUrl({
      groupId: 2985,
      extraParams: [["carFuelType", "2909"], ["carFuelType", "2908"], ["carManufactureYearFrom", "2896"]],
    })).toBe(`${P}categoryId=2919&groupId=2985&carFuelType=2909&carFuelType=2908&carManufactureYearFrom=2896`);
    expect(buildSearchUrl({ groupId: 2822, extraParams: [["realEstateLocation", "548"], ["realEstateAreaFrom", "50"]] }))
      .toBe(`${P}categoryId=2821&groupId=2822&realEstateLocation=548&realEstateAreaFrom=50`);
  });

  it("seller, ad type, period, flags, description scope", () => {
    expect(buildSearchUrl({ sellerId: 2798666 })).toBe(`${P}userId=2798666`);
    expect(buildSearchUrl({ query: "x", adType: "sell" })).toBe(`${P}keywords=x&type=sell`);
    expect(buildSearchUrl({ query: "x", adType: "buy" })).toBe(`${P}keywords=x&type=buy`);
    expect(buildSearchUrl({ query: "x", period: "7day" })).toBe(`${P}keywords=x&period=7day`);
    expect(buildSearchUrl({
      query: "x",
      only: ["with_price", "with_photo", "available_now", "courier_delivery", "exchange_possible", "bogus"],
    })).toBe(`${P}keywords=x&hasPrice=yes&hasPhoto=yes&immediateAvailable=yes&deliveryMethod=courierDelivery&exchange=yes`);
    expect(buildSearchUrl({ query: "x", searchDescriptions: true })).toBe(`${P}keywords=x&keywordsScope=description`);
  });

  it("sort orders and pages", () => {
    expect(buildSearchUrl({ query: "x", sort: "price_asc" })).toBe(`${P}keywords=x&order=price`);
    expect(buildSearchUrl({ query: "x", sort: "price_desc" })).toBe(`${P}keywords=x&order=price+desc`);
    expect(buildSearchUrl({ query: "x", sort: "newest" })).toBe(`${P}keywords=x&order=posted+desc`);
    expect(buildSearchUrl({ query: "x", sort: "most_viewed" })).toBe(`${P}keywords=x&order=view_count+desc`);
    expect(buildSearchUrl({ query: "x", page: 1 }, 3)).toBe(`${P}keywords=x&page=3`);
  });
});

describe("helpers", () => {
  it("snaps radius up to KP's steps", () => {
    expect([1, 10, 11, 60, 151, 250, 900].map(snapRadiusKm)).toEqual([10, 10, 25, 75, 200, 250, 250]);
  });

  it("builds listing URLs from the id only", () => {
    expect(listingUrl(197386995)).toBe("https://www.kupujemprodajem.com/a/b/c/oglas/197386995");
  });
});
