import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

import { KP_BUSY_MESSAGE } from "../../src/kp/http.js";
import { loadImages } from "../../src/kp/images.js";
import { getListings } from "../../src/kp/listing-service.js";
import { GetListingsInput, handleGetListings, LISTINGS_DESCRIPTION, PHOTO_BUDGET_CHARS } from "../../src/tools/listings.js";
import { detail } from "./samples.js";

vi.mock("../../src/kp/listing-service.js", () => ({ getListings: vi.fn() }));
vi.mock("../../src/kp/images.js", () => ({ loadImages: vi.fn() }));
vi.mock("../../src/kp/currency.js", () => ({ eurRate: () => 117.78 }));

const listings = vi.mocked(getListings);
const images = vi.mocked(loadImages);

function text(r: Awaited<ReturnType<typeof handleGetListings>>): string {
  const first = r.content[0];
  return first?.type === "text" ? first.text : "";
}

beforeEach(() => {
  vi.clearAllMocks();
  listings.mockResolvedValue([{ ok: true, ref: "194881944", listing: detail() }]);
});

describe("get_kp_listings", () => {
  it("renders the documented layout", async () => {
    const r = await handleGetListings({ listings: [194881944] });
    expect(text(r)).toBe([
      "#194881944 Volkswagen Golf 7 Golf 7",
      "7.400 EUR | used | Mladenovac | renewed 2026-11-04, valid until 2027-01-03 | 531 views, 12 saved",
      "Automobili > Volkswagen | 2 photos | pickup: yes, courier: no | available now",
      "Specs: Model Golf 7 | Godište 2015",
      "Oprema: ABS, Airbagovi (2)",
      "Seller: Darko (id 1416955) | private | +8 / -0 reviews | member since 2017-07-07 | phone verified, bank verified",
      "Description: Golf 7, 2015 god. Vlasnik.",
      "https://www.kupujemprodajem.com/automobili/volkswagen/volkswagen-golf-7-golf-7/oglas/194881944",
      "",
      "1 EUR = 117.78 RSD",
    ].join("\n"));
  });

  it("drops photo URLs from the model output and keeps the count", async () => {
    const r = await handleGetListings({ listings: [194881944] });
    const first = (r.structuredContent?.listings as Record<string, unknown>[])[0];
    expect(first).toMatchObject({ id: 194881944, photoCount: 2 });
    expect(first).not.toHaveProperty("photos");
    expect(JSON.stringify(r)).not.toContain("images.kupujemprodajem.com");
    expect(JSON.stringify(r)).not.toContain("data:");
  });

  it("cuts the description at descriptionMaxChars and flags it", async () => {
    listings.mockResolvedValue([{ ok: true, ref: "1", listing: detail({ description: "word ".repeat(400) }) }]);
    const r = await handleGetListings({ listings: [1], descriptionMaxChars: 100 });
    const first = (r.structuredContent?.listings as Record<string, unknown>[])[0];
    expect(String(first?.description).length).toBeLessThanOrEqual(100);
    expect(first?.descriptionTruncated).toBe(true);
    expect(text(r)).toContain("(cut; raise descriptionMaxChars for more)");
  });

  it("keeps blank lines out of the description and drops attributes duplicated by specs", async () => {
    listings.mockResolvedValue([{ ok: true, ref: "1", listing: detail({ description: "a\n\n  b\n", attributes: { carModel: "Golf 7" } }) }]);
    const r = await handleGetListings({ listings: [1] });
    expect(text(r)).toContain("Description: a\nb\n");
    expect((r.structuredContent?.listings as Record<string, unknown>[])[0]).not.toHaveProperty("attributes");
  });

  it("puts the seller's about text on one line, capped at 300 characters", async () => {
    const base = detail();
    listings.mockResolvedValue([{ ok: true, ref: "1", listing: detail({ seller: { ...base.seller, about: "Prodavnica\n\n  delova   " + "x".repeat(400) } }) }]);
    const line = text(await handleGetListings({ listings: [1] })).split("\n").find((l) => l.startsWith("Seller about: "));
    expect(line?.startsWith("Seller about: Prodavnica delova xxx")).toBe(true);
    expect(line?.length).toBeLessThanOrEqual("Seller about: ".length + 303);
  });

  it("reports per-item failures and fails only when every item failed", async () => {
    listings.mockResolvedValue([
      { ok: true, ref: "194881944", listing: detail() },
      { ok: false, ref: "1", id: 1, reason: "not_found", message: "Listing was removed." },
    ]);
    const partial = await handleGetListings({ listings: [194881944, 1] });
    expect(partial.isError).toBeUndefined();
    expect(partial.structuredContent?.failed).toEqual([{ ref: "1", reason: "not_found", message: "Listing was removed." }]);
    expect(text(partial)).toContain("Unavailable: 1 (not_found): Listing was removed.");

    listings.mockResolvedValue([{ ok: false, ref: "x", id: null, reason: "invalid_ref", message: "Not a KP listing." }]);
    const all = await handleGetListings({ listings: ["x"] });
    expect(all.isError).toBe(true);
    expect(text(all)).toContain("x (invalid_ref)");
  });

  it("attaches big photos, then thumbnails for what did not fit", async () => {
    const d = detail();
    images
      .mockResolvedValueOnce({ images: { [d.photos[0]!.big]: "data:image/webp;base64,QUJD" }, deferred: [d.photos[1]!.big], failed: [] })
      .mockResolvedValueOnce({ images: { [d.photos[1]!.thumb]: "data:image/webp;base64,REVG" }, deferred: [], failed: [] });
    const r = await handleGetListings({ listings: [194881944], includePhotos: 2 });
    expect(images.mock.calls[0]?.[0]).toEqual([d.photos[0]!.big, d.photos[1]!.big]);
    expect(images.mock.calls[0]?.[1].budgetChars).toBe(PHOTO_BUDGET_CHARS);
    expect(images.mock.calls[1]?.[0]).toEqual([d.photos[1]!.thumb]);
    expect(r.content.slice(1)).toEqual([
      { type: "text", text: "Photos of #194881944: 2 of 2" },
      { type: "image", mimeType: "image/webp", data: "QUJD" },
      { type: "image", mimeType: "image/webp", data: "REVG" },
    ]);
  });

  it("does not load photos by default", async () => {
    await handleGetListings({ listings: [194881944] });
    expect(images).not.toHaveBeenCalled();
  });

  it("answers with the plain busy message when every listing hit the KP budget", async () => {
    listings.mockResolvedValue([
      { ok: false, ref: "1", id: 11111, reason: "fetch_failed", message: KP_BUSY_MESSAGE },
      { ok: false, ref: "2", id: 22222, reason: "fetch_failed", message: KP_BUSY_MESSAGE },
    ]);
    const r = await handleGetListings({ listings: [11111, 22222] });
    expect(r.isError).toBe(true);
    expect(text(r)).toBe(KP_BUSY_MESSAGE);
  });

  it("caps the length of a listing reference", () => {
    const schema = z.object(GetListingsInput);
    expect(schema.safeParse({ listings: ["https://www.kupujemprodajem.com/a/b/oglas/194881944"] }).success).toBe(true);
    expect(schema.safeParse({ listings: ["x".repeat(301)] }).success).toBe(false);
  });

  it("keeps the description under 1.200 characters", () => {
    expect(LISTINGS_DESCRIPTION.length).toBeLessThan(1200);
  });
});
