import { afterEach, describe, expect, it } from "vitest";
import { getListings, parseListingRef } from "../../src/kp/listing-service.js";
import { resetKpState, stubKpFetch } from "./fixture-fetch.js";

afterEach(resetKpState);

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
      if (url.pathname.endsWith("/oglas/11111111")) return "listing-404";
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
    const calls = stubKpFetch((url) => (url.pathname.endsWith("/oglas/197386995") ? "listing-basic" : "listing-404"));
    await getListings([197386995, 11111111]);
    const again = await getListings(["197386995", 11111111, 197386995]);
    expect(again.map((r) => r.ok)).toEqual([true, false, true]);
    expect(calls).toHaveLength(2);
  });
});
