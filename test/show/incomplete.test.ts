import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { INCOMPLETE_MESSAGE, isCompleteListing, renderShowMarkdown } from "../../src/format/show-text.js";
import { loadImages, resetImageCache } from "../../src/kp/images.js";
import { buildPayload, buildShowResult, sanitizeResults, type ShowArgs } from "../../src/tools/show.js";
import type { ListingDetail, ListingResult } from "../../src/types.js";
import { HARNESS_LISTINGS } from "../harness/scenarios.js";
import { kpSizedImages, stubImageFetch } from "./image-stub.js";

// What a degraded KP page parsed into in production: "ok" with no title, no price, seller 0 and /oglas/0.
const GOOD_A = 194759807;
const GOOD_B = 194548202;
const BLANK_REF = "197240625";
const ZERO_REF = "196555848";

function fixture(id: number): ListingDetail {
  const l = HARNESS_LISTINGS.find((x) => x.id === id);
  if (!l) throw new Error("no fixture " + id);
  return structuredClone(l);
}

function emptyTitle(): ListingDetail {
  return { ...fixture(Number(BLANK_REF)), title: "  ", price: null, priceText: "" };
}

function zeroUrl(): ListingDetail {
  const l = fixture(Number(ZERO_REF));
  return { ...l, id: 0, title: "", url: "https://www.kupujemprodajem.com/a/b/c/oglas/0", sellerId: 0, seller: { ...l.seller, id: 0 } };
}

function getListingsWith(bad: Record<string, ListingDetail>) {
  return async (refs: (number | string)[]): Promise<ListingResult[]> =>
    refs.map((ref) => {
      const key = String(ref);
      const listing = bad[key] ?? fixture(Number(ref));
      return { ok: true, ref: key, listing };
    });
}

function deps(bad: Record<string, ListingDetail>, rendersApps = true) {
  return { getListings: getListingsWith(bad), loadImages, eurRate: () => 117.78, rendersApps };
}

function textOf(r: { content: unknown[] }): string {
  const c = r.content[0];
  return c && typeof c === "object" && "text" in c ? String(c.text) : "";
}

describe("isCompleteListing", () => {
  it("accepts a real listing and rejects degraded ones", () => {
    expect(isCompleteListing(fixture(GOOD_A))).toBe(true);
    expect(isCompleteListing(emptyTitle())).toBe(false);
    expect(isCompleteListing(zeroUrl())).toBe(false);
    const other = fixture(GOOD_A);
    expect(isCompleteListing({ ...other, url: "https://evil.example/oglas/" + other.id })).toBe(false);
    expect(isCompleteListing({ ...other, url: "https://www.kupujemprodajem.com/x/oglas/" + other.id + "9" })).toBe(false);
    expect(isCompleteListing({ ...other, url: "https://www.kupujemprodajem.com/a/b/c/oglas/" + other.id })).toBe(true);
  });
});

describe("incomplete listings never reach the view", () => {
  beforeEach(() => {
    resetImageCache();
    stubImageFetch(kpSizedImages);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    resetImageCache();
  });

  it("turns an empty-title listing into fetch_failed with the incomplete message", () => {
    const [r] = sanitizeResults([{ ok: true, ref: BLANK_REF, listing: emptyTitle() }]);
    expect(r).toEqual({ ok: false, ref: BLANK_REF, id: Number(BLANK_REF), reason: "fetch_failed", message: INCOMPLETE_MESSAGE });
  });

  it("turns a /oglas/0 listing into fetch_failed and keeps the id Claude asked for", () => {
    const [r] = sanitizeResults([{ ok: true, ref: ZERO_REF, listing: zeroUrl() }]);
    expect(r).toMatchObject({ ok: false, id: Number(ZERO_REF), reason: "fetch_failed" });
  });

  it("buildPayload alone already marks them unavailable", async () => {
    const args: ShowArgs = { listings: [{ id: GOOD_A }, { id: BLANK_REF }] };
    const p = buildPayload(args, await getListingsWith({ [BLANK_REF]: emptyTitle() })(args.listings.map((l) => l.id)), 117);
    expect(p.items.map((i) => i.status)).toEqual(["ok", "unavailable"]);
    expect(p.layout).toBe("detail");
  });

  it("all incomplete: isError with one line per id", async () => {
    const args: ShowArgs = { listings: [{ id: BLANK_REF }, { id: ZERO_REF }] };
    const res = await buildShowResult(args, deps({ [BLANK_REF]: emptyTitle(), [ZERO_REF]: zeroUrl() }));
    expect(res.isError).toBe(true);
    expect(textOf(res)).toBe(
      "None of the listings could be shown:\n#" + BLANK_REF + ": " + INCOMPLETE_MESSAGE + "\n#" + ZERO_REF + ": " + INCOMPLETE_MESSAGE,
    );
    expect(res.structuredContent).toBeUndefined();
  });

  it("mixed: the view gets only complete listings and the model is told which ids were not shown", async () => {
    const args: ShowArgs = { listings: [{ id: GOOD_A, pick: true }, { id: BLANK_REF }, { id: GOOD_B }, { id: ZERO_REF }] };
    const res = await buildShowResult(args, deps({ [BLANK_REF]: emptyTitle(), [ZERO_REF]: zeroUrl() }));
    expect(res.isError).toBeFalsy();
    const text = textOf(res);
    expect(text).toContain("#" + GOOD_A + " ");
    expect(text).toContain("#" + GOOD_B + " ");
    expect(text).toContain("NOT shown to the user: #" + BLANK_REF + " (" + INCOMPLETE_MESSAGE + "); #" + ZERO_REF + " (" + INCOMPLETE_MESSAGE + ")");
    expect(text).toContain("Do not describe these as shown");
    const json = JSON.stringify(res.structuredContent);
    expect(json).not.toContain("/oglas/0");
    expect(json).not.toContain("\"title\":\"  \"");
  });

  it("Markdown fallback skips incomplete listings and links only canonical URLs", async () => {
    const args: ShowArgs = { language: "en", listings: [{ id: GOOD_A }, { id: ZERO_REF }] };
    const res = await buildShowResult(args, deps({ [ZERO_REF]: zeroUrl() }, false));
    const text = textOf(res);
    expect(text).toContain("Unavailable: #" + ZERO_REF + " (KP returned incomplete data)");
    expect(text).not.toContain("/oglas/0");
    const links = [...text.matchAll(/\]\((https:[^)]+)\)/g)].map((m) => m[1]);
    expect(links).toEqual([fixture(GOOD_A).url]);
  });

  it("Markdown renderer guards on its own when handed an incomplete ok item", () => {
    const md = renderShowMarkdown({
      v: 2, language: "en", layout: "cards", eurRate: 117,
      items: [{ status: "ok", listing: { ...zeroUrl(), photoCount: 0, photoDir: "", photoFiles: [] } }],
    });
    expect(md).toContain("KP returned incomplete data");
    expect(md).not.toContain("](");
  });
});
