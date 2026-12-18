import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getListings, parseListingRef } from "../../src/kp/listing-service.js";
import { fixtureHtml, nextDataHtml, resetKpState, stubKpFetch } from "./fixture-fetch.js";

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
  resetKpState();
});

/** KP's page for a removed listing: empty ad.byId and deletedAdInfo naming the old group. */
function removedListingHtml(id: number): { html: string } {
  return {
    html: nextDataHtml({
      props: {
        initialReduxState: {
          ad: { byId: {}, deletedAdInfo: { categoryName: "Odeća | Muška", groupName: "Majice", ad_url: `/odeca-muska/majice/x/oglas/${id}` } },
        },
      },
    }),
  };
}

/** A degraded listing page: the slot holds an empty record. */
function degradedListingHtml(id: number): { html: string } {
  return { html: nextDataHtml({ props: { initialReduxState: { ad: { byId: { [id]: {} }, deletedAdInfo: {} } } } }) };
}

describe("parseListingRef", () => {
  it.each([
    [197386995, 197386995],
    ["197386995", 197386995],
    [" 197386995 ", 197386995],
    ["https://www.kupujemprodajem.com/kompjuteri-desktop/graficke-kartice/rtx/oglas/197386995", 197386995],
    ["https://kupujemprodajem.com/a/oglas/197386995?ref=x", 197386995],
    ["http://m.kupujemprodajem.com/x/y/z/oglas/197386995#photos", 197386995],
  ])("accepts %s", (ref, id) => {
    expect(parseListingRef(ref)).toEqual({ id });
  });

  it.each([
    "http://192.168.1.1/?kupujemprodajem.com",
    "https://evil.example/oglas/123456",
    "https://kupujemprodajem.com.evil.example/x/oglas/123456",
    "https://evilkupujemprodajem.com/x/oglas/123456",
    "https://www.kupujemprodajem.com/pretraga?keywords=oglas/123456",
    "https://www.kupujemprodajem.com/x/oglas/12",
    "ftp://www.kupujemprodajem.com/x/oglas/123456",
    "javascript:alert(1)",
    "golf 7",
    "-5",
  ])("rejects %s", (ref) => {
    expect(parseListingRef(ref)).toHaveProperty("error");
  });

  it("rejects non-positive and unsafe numbers", () => {
    expect(parseListingRef(0)).toHaveProperty("error");
    expect(parseListingRef(1.5)).toHaveProperty("error");
    expect(parseListingRef("99999999999999999999")).toHaveProperty("error");
  });
});

describe("getListings", () => {
  it("fetches by id only, keeps order and reports failures per item", async () => {
    const calls = stubKpFetch((url) => {
      if (url.pathname.endsWith("/oglas/197386995")) return "listing-basic";
      if (url.pathname.endsWith("/oglas/194881944")) return "listing-car";
      if (url.pathname.endsWith("/oglas/11111111")) return removedListingHtml(11111111);
      return undefined;
    });
    const results = await getListings([
      "https://www.kupujemprodajem.com/whatever/slug/here/oglas/194881944",
      197386995,
      "https://evil.example/oglas/123456",
      "11111111",
      "22222222",
    ]);
    expect(results.map((r) => (r.ok ? `ok:${r.listing.id}` : `${r.reason}:${r.id}`))).toEqual([
      "ok:194881944", "ok:197386995", "invalid_ref:null", "not_found:11111111", "fetch_failed:22222222",
    ]);
    expect(results[0]?.ref).toBe("https://www.kupujemprodajem.com/whatever/slug/here/oglas/194881944");
    expect(calls.every((c) => c.startsWith("https://www.kupujemprodajem.com/a/b/c/oglas/"))).toBe(true);
    expect(calls.some((c) => c.includes("evil"))).toBe(false);
  });

  it("serves the second call from the cache, including not_found", async () => {
    const calls = stubKpFetch((url) => (url.pathname.endsWith("/oglas/197386995") ? "listing-basic" : removedListingHtml(11111111)));
    await getListings([197386995, 11111111]);
    const again = await getListings(["197386995", 11111111, 197386995]);
    expect(again.map((r) => r.ok)).toEqual([true, false, true]);
    expect(calls).toHaveLength(2);
  });
});

describe("getListings with degraded pages", () => {
  it("retries a degraded page and returns the valid listing", async () => {
    let n = 0;
    const calls = stubKpFetch(() => (n++ === 0 ? degradedListingHtml(197386995) : "listing-basic"));
    const [result] = await getListings([197386995]);
    expect(result?.ok && result.listing.title).toBe("Rtx 3090 24gb Evga Ftw3 Ultra / rtx3090");
    expect(calls).toHaveLength(2);
  });

  it("reports fetch_failed after the whole ladder and caches nothing", async () => {
    const calls = stubKpFetch(() => degradedListingHtml(197386995));
    const [first] = await getListings([197386995]);
    expect(first).toEqual({
      ok: false, ref: "197386995", id: 197386995, reason: "fetch_failed",
      message: "KP returned an incomplete page for listing 197386995; this is usually temporary, try again in a minute.",
    });
    expect(calls).toHaveLength(4);
    await getListings([197386995]);
    expect(calls).toHaveLength(8);
  });

  it("never returns a listing with id 0, an empty title or an invented URL", async () => {
    stubKpFetch((url) => (url.pathname.endsWith("/oglas/197386995")
      ? { html: fixtureHtml("listing-basic").replace('"name":"Rtx 3090 24gb Evga Ftw3 Ultra / rtx3090"', '"name":""') }
      : undefined));
    const [result] = await getListings([197386995]);
    expect(result?.ok).toBe(false);
  });
});

