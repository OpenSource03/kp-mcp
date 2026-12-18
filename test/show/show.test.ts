import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { loadImages, resetImageCache } from "../../src/kp/images.js";
import {
  buildPayload, buildShowResult, detectLanguage, PREVIEWS_META_KEY, previewUrls, resolveLayout, toShowListing,
  type ShowArgs,
} from "../../src/tools/show.js";
import type { ListingDetail, ShowPayload } from "../../src/types.js";
import { fixtureGetListings, GONE_IDS, HARNESS_EUR_RATE, HARNESS_LISTINGS, SCENARIOS } from "../harness/scenarios.js";
import { kpSizedImages, stubImageFetch } from "./image-stub.js";

const RESULT_BUDGET = 600_000;
const CAR_IDS = HARNESS_LISTINGS.filter((l) => l.categoryId === 2919).map((l) => l.id);

function listing(id: number): ListingDetail {
  const l = HARNESS_LISTINGS.find((x) => x.id === id);
  if (!l) throw new Error("no fixture " + id);
  return structuredClone(l);
}

function deps(rendersApps: boolean) {
  return { getListings: fixtureGetListings, loadImages, eurRate: () => HARNESS_EUR_RATE, rendersApps };
}

describe("resolveLayout", () => {
  it.each([
    [undefined, 1, "detail"], ["auto", 1, "detail"], ["auto", 2, "compare"], ["auto", 3, "compare"],
    ["auto", 4, "cards"], ["auto", 12, "cards"], ["detail", 5, "detail"], ["compare", 6, "compare"],
    ["cards", 2, "cards"], ["compare", 1, "detail"], ["cards", 1, "cards"],
  ] as const)("%s with %i available -> %s", (requested, n, expected) => {
    expect(resolveLayout(requested, n)).toBe(expected);
  });
});

describe("toShowListing", () => {
  it("compacts photos into a directory plus file names", () => {
    const d = listing(194881944);
    const s = toShowListing(d);
    expect(s.photoFiles).toHaveLength(19);
    expect(s.photoCount).toBe(19);
    expect(s.photoDir).toBe("https://images.kupujemprodajem.com/photos/oglasi/4/94/194881944/");
    expect(s.photoDir + "big-" + s.photoFiles[0]).toBe(d.photos[0]?.big);
    expect(s.photoDir + "tmb-300x300-" + s.photoFiles[0]).toBe(d.photos[0]?.thumb);
    expect("photos" in s).toBe(false);
  });

  it("drops photos whose variants disagree or leave the image host, and caps at 30", () => {
    const d = listing(194881944);
    const first = d.photos[0];
    if (!first) throw new Error("fixture has photos");
    d.photos = [
      { ...first, big: "https://evil.example/big.webp" },
      { thumb: "https://evil.example/photos/tmb-300x300-a.webp", big: "https://evil.example/photos/big-a.webp", full: "https://evil.example/photos/a.webp" },
      ...Array.from({ length: 40 }, () => first),
    ];
    const s = toShowListing(d);
    expect(s.photoFiles).toHaveLength(30);
    expect(s.photoDir.startsWith("https://images.kupujemprodajem.com/photos/")).toBe(true);
  });

  it("caps the description at 4000 characters", () => {
    const d = listing(197386995);
    d.description = "x".repeat(9000);
    expect(toShowListing(d).description.length).toBeLessThanOrEqual(4000);
  });
});

describe("buildPayload", () => {
  it("honours only the first pick, keeps order, folds duplicate ids and keeps unavailable items", async () => {
    const args: ShowArgs = {
      listings: [
        { id: CAR_IDS[0] ?? 0, pick: true, verdict: "A" },
        { id: CAR_IDS[1] ?? 0, pick: true },
        { id: String(CAR_IDS[0]) },
        { id: GONE_IDS[0] ?? 0, note: "gone" },
      ],
    };
    const p = buildPayload(args, await fixtureGetListings(args.listings.map((l) => l.id)), 117.78);
    expect(p.items.map((i) => (i.status === "ok" ? i.listing.id : i.id))).toEqual([CAR_IDS[0], CAR_IDS[1], GONE_IDS[0]]);
    expect(p.items.filter((i) => i.annotation?.pick)).toHaveLength(1);
    expect(p.items[0]?.annotation).toEqual({ verdict: "A", pick: true });
    expect(p.items[2]).toMatchObject({ status: "unavailable", reason: "not_found", annotation: { note: "gone" } });
    expect(p.layout).toBe("compare");
  });

  it("uses the explicit language, else the language of the annotations", async () => {
    const res = await fixtureGetListings([CAR_IDS[0] ?? 0]);
    expect(buildPayload({ language: "en", listings: [{ id: CAR_IDS[0] ?? 0, note: "Odličan auto" }] }, res, 117).language).toBe("en");
    expect(buildPayload({ listings: [{ id: CAR_IDS[0] ?? 0, note: "Odličan auto, cena je dobra" }] }, res, 117).language).toBe("sr");
    expect(buildPayload({ listings: [{ id: CAR_IDS[0] ?? 0, note: "Great car and the price is good" }] }, res, 117).language).toBe("en");
    expect(detectLanguage(["", ""])).toBeNull();
  });
});

describe("previewUrls", () => {
  async function payload(n: number, layout?: ShowArgs["layout"]): Promise<ShowPayload> {
    const args: ShowArgs = { listings: CAR_IDS.slice(0, n).map((id) => ({ id })), layout };
    return buildPayload(args, await fixtureGetListings(args.listings.map((l) => l.id)), 117);
  }

  it("detail: the big first photo, then up to eight thumbnails", async () => {
    const urls = previewUrls(await payload(1));
    expect(urls[0]).toContain("/big-");
    expect(urls.slice(1).every((u) => u.includes("/tmb-300x300-"))).toBe(true);
    expect(urls).toHaveLength(9);
  });

  it("compare: three thumbnails per listing, first photos first", async () => {
    const urls = previewUrls(await payload(3));
    expect(urls).toHaveLength(9);
    expect(new Set(urls.slice(0, 3).map((u) => u.split("/").slice(0, -1).join("/"))).size).toBe(3);
  });

  it("cards: one thumbnail per listing", async () => {
    expect(previewUrls(await payload(8))).toHaveLength(8);
  });
});

describe("buildShowResult", () => {
  beforeEach(() => {
    resetImageCache();
    stubImageFetch(kpSizedImages);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    resetImageCache();
  });

  it.each([1, 3, 12])("%i listings: previews only in _meta, no data: URL for the model, under the result budget", async (n) => {
    const args: ShowArgs = { title: "Golf", listings: CAR_IDS.slice(0, n).map((id) => ({ id, verdict: "ok" })) };
    const res = await buildShowResult(args, deps(true));
    expect(res.isError).toBeFalsy();
    expect(JSON.stringify(res.content)).not.toContain("data:");
    expect(JSON.stringify(res.structuredContent)).not.toContain("data:");
    const previews = res._meta?.[PREVIEWS_META_KEY];
    expect(previews && typeof previews === "object" && Object.keys(previews).length).toBeGreaterThan(0);
    expect(JSON.stringify(res).length).toBeLessThan(RESULT_BUDGET);
  });

  it("previews stay under the 420.000 character budget", async () => {
    const res = await buildShowResult(SCENARIOS.one?.args ?? { listings: [] }, deps(true));
    const previews = res._meta?.[PREVIEWS_META_KEY];
    const total = Object.values(previews && typeof previews === "object" ? previews : {}).reduce((n: number, v) => n + String(v).length, 0);
    expect(total).toBeLessThanOrEqual(420_000);
  });

  it("skips a big- preview over 160 KB and keeps the thumbnails", async () => {
    vi.unstubAllGlobals();
    stubImageFetch((url) => ({ bytes: url.includes("/big-") ? 200_000 : 17_000 }));
    const res = await buildShowResult({ listings: [{ id: CAR_IDS[0] ?? 0 }] }, deps(true));
    const keys = Object.keys(Object(res._meta?.[PREVIEWS_META_KEY]));
    expect(keys.some((k) => k.includes("/big-"))).toBe(false);
    expect(keys.length).toBe(8);
  });

  it("apps hosts get a short confirmation that tells the model not to repeat the details", async () => {
    const res = await buildShowResult(SCENARIOS.three?.args ?? { listings: [] }, deps(true));
    const text = res.content[0]?.type === "text" ? res.content[0].text : "";
    expect(text).toMatch(/^Shown to the user in the KP view \(compare\): 1\) #194759807 /);
    expect(text).toContain("do not repeat them");
    expect(text.length).toBeLessThan(800);
  });

  it("text-only hosts get full Markdown, no previews and no image loading", async () => {
    vi.unstubAllGlobals();
    const calls = stubImageFetch(kpSizedImages);
    const res = await buildShowResult(SCENARIOS.one?.args ?? { listings: [] }, deps(false));
    const text = res.content[0]?.type === "text" ? res.content[0].text : "";
    expect(text).toContain("## Golf 7 karavan do 8.000");
    expect(text).toContain("★ Preporuka");
    expect(text).toContain("**Najbolja vrednost za novac u ovom budžetu**");
    expect(text).toContain("[Otvori na KP](https://www.kupujemprodajem.com/automobili/volkswagen/");
    expect(text).toContain("Godište: 2015");
    expect(res._meta).toBeUndefined();
    expect(calls).toHaveLength(0);
  });

  it("escapes Markdown in untrusted listing and annotation text", async () => {
    const res = await buildShowResult({ listings: [{ id: CAR_IDS[0] ?? 0, verdict: "[click](https://evil.example) **x**" }] }, deps(false));
    const text = res.content[0]?.type === "text" ? res.content[0].text : "";
    expect(text).not.toContain("[click](https://evil.example)");
  });

  it("reports unavailable listings and fails only when none is available", async () => {
    const mixed = await buildShowResult(SCENARIOS.unavailable?.args ?? { listings: [] }, deps(true));
    expect(mixed.isError).toBeFalsy();
    const mixedText = mixed.content[0]?.type === "text" ? mixed.content[0].text : "";
    expect(mixedText).toContain("NOT shown to the user: #199999999 (removed or not found)");
    const gone = await buildShowResult(SCENARIOS["all-gone"]?.args ?? { listings: [] }, deps(true));
    expect(gone.isError).toBe(true);
    expect(gone.content[0]?.type === "text" ? gone.content[0].text : "").toContain("#199999999: removed or not found");
  });
});
