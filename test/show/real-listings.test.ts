import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { eurRate } from "../../src/kp/currency.js";
import { loadImages } from "../../src/kp/images.js";
import { getListings } from "../../src/kp/listing-service.js";
import { buildShowResult, PREVIEWS_META_KEY } from "../../src/tools/show.js";
import type { ShowPayload } from "../../src/types.js";
import { resetKpState, stubKpFetch } from "../kp/fixture-fetch.js";

function isPayload(value: unknown): value is ShowPayload {
  return typeof value === "object" && value !== null && "v" in value && value.v === 2 && "items" in value && Array.isArray(value.items);
}

// End to end with the real KP parser: captured listing pages in, ShowPayload out.
describe("show_kp_listings on real listing pages", () => {
  beforeEach(() => {
    stubKpFetch((url) => {
      if (url.hostname === "images.kupujemprodajem.com") return { html: "x".repeat(2000), status: 200 };
      if (url.pathname.endsWith("/oglas/194881944")) return "listing-car";
      if (url.pathname.endsWith("/oglas/197386995")) return "listing-basic";
      return undefined;
    });
  });
  afterEach(() => resetKpState());

  it("compacts every captured photo and stays free of image bytes for the model", async () => {
    const res = await buildShowResult(
      { listings: [{ id: 194881944, pick: true }, { id: "https://www.kupujemprodajem.com/x/y/z/oglas/197386995" }] },
      { getListings, loadImages, eurRate, rendersApps: true },
    );
    expect(res.isError).toBeFalsy();
    const payload = res.structuredContent;
    if (!isPayload(payload)) throw new Error("structuredContent is not a ShowPayload");
    expect(payload.layout).toBe("compare");
    const [car, gpu] = payload.items;
    if (car?.status !== "ok" || gpu?.status !== "ok") throw new Error("both listings should load");
    expect(car.listing.photoFiles).toHaveLength(car.listing.photoCount);
    expect(gpu.listing.photoFiles).toHaveLength(gpu.listing.photoCount);
    expect(car.listing.photoDir).toMatch(/^https:\/\/images\.kupujemprodajem\.com\/photos\//);
    expect(car.annotation?.pick).toBe(true);
    expect(JSON.stringify(res.structuredContent)).not.toContain("data:");
    // The stub answers images as text/html, so the allowlisted loader must refuse them.
    expect(Object.keys(Object(res._meta?.[PREVIEWS_META_KEY]))).toHaveLength(0);
  });
});
