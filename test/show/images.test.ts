import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { isAllowedImageUrl, loadImages, resetImageCache } from "../../src/kp/images.js";
import { stubImageFetch } from "./image-stub.js";

const OK = "https://images.kupujemprodajem.com/photos/oglasi/4/94/194881944/tmb-300x300-194881944_abc.webp";

describe("isAllowedImageUrl", () => {
  it("accepts KP photo URLs", () => {
    expect(isAllowedImageUrl(OK)).toBe(true);
    expect(isAllowedImageUrl(OK.replace("tmb-300x300-", "big-"))).toBe(true);
  });

  it.each([
    ["plain http", OK.replace("https:", "http:")],
    ["another host", "https://evil.example/photos/x.webp"],
    ["lookalike host", "https://images.kupujemprodajem.com.evil.example/photos/x.webp"],
    ["subdomain", "https://x.images.kupujemprodajem.com/photos/x.webp"],
    ["main site", "https://www.kupujemprodajem.com/photos/x.webp"],
    ["credentials", "https://user:pw@images.kupujemprodajem.com/photos/x.webp"],
    ["custom port", "https://images.kupujemprodajem.com:8443/photos/x.webp"],
    ["outside /photos/", "https://images.kupujemprodajem.com/admin/x.webp"],
    ["traversal", "https://images.kupujemprodajem.com/photos/../admin/x.webp"],
    ["encoded traversal", "https://images.kupujemprodajem.com/photos/%2e%2e/admin"],
    ["upper-case host (not canonical)", "https://IMAGES.kupujemprodajem.com/photos/x.webp"],
    ["private IP", "https://192.168.1.1/photos/x.webp"],
    ["data URL", "data:image/webp;base64,AAAA"],
    ["garbage", "not a url"],
    ["too long", "https://images.kupujemprodajem.com/photos/" + "a".repeat(600)],
    ["query string (cache bypass)", OK + "?cb=1"],
    ["empty query", OK + "?"],
    ["fragment", OK + "#x"],
  ])("rejects %s", (_name, url) => {
    expect(isAllowedImageUrl(url)).toBe(false);
  });
});

describe("loadImages", () => {
  beforeEach(() => resetImageCache());
  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.KP_MAX_IMAGES_PER_MINUTE;
    resetImageCache();
  });

  it("stops downloading at the per-minute image budget without marking the rest as broken", async () => {
    process.env.KP_MAX_IMAGES_PER_MINUTE = "1";
    const second = OK.replace(".webp", "-b.webp");
    const calls = stubImageFetch(() => ({ bytes: 100 }));
    const first = await loadImages([OK, second], { budgetChars: 1e6, deadlineMs: 2000 });
    expect(calls).toEqual([OK]);
    expect(first.failed).toEqual([second]);

    const cached = await loadImages([OK], { budgetChars: 1e6, deadlineMs: 2000 });
    expect(cached.images[OK]).toBeDefined();          // cache hits cost no budget

    process.env.KP_MAX_IMAGES_PER_MINUTE = "5";
    const later = await loadImages([second], { budgetChars: 1e6, deadlineMs: 2000 });
    expect(later.images[second]).toBeDefined();
    expect(calls).toEqual([OK, second]);
  });

  it("never requests a disallowed URL and reports it as failed", async () => {
    const calls = stubImageFetch(() => ({ bytes: 1000 }));
    const res = await loadImages(["https://evil.example/photos/a.webp", OK], { budgetChars: 1e6, deadlineMs: 2000 });
    expect(calls).toEqual([OK]);
    expect(res.failed).toEqual(["https://evil.example/photos/a.webp"]);
    expect(res.images[OK]).toMatch(/^data:image\/webp;base64,/);
  });

  it("sends redirect: error so a redirect cannot leave the allowlisted host", async () => {
    const init: RequestInit[] = [];
    stubImageFetch(() => ({ bytes: 100 }), init);
    await loadImages([OK], { budgetChars: 1e6, deadlineMs: 2000 });
    expect(init[0]?.redirect).toBe("error");
  });

  it("rejects bodies over 300 KB, declared or streamed", async () => {
    const declared = OK.replace(".webp", "-1.webp");
    const streamed = OK.replace(".webp", "-2.webp");
    stubImageFetch((url) => (url === declared ? { bytes: 10, contentLength: 400_000 } : { bytes: 310 * 1024, contentLength: null }));
    const res = await loadImages([declared, streamed], { budgetChars: 1e7, deadlineMs: 2000 });
    expect(res.failed.sort()).toEqual([declared, streamed].sort());
    expect(Object.keys(res.images)).toHaveLength(0);
  });

  it("rejects non-image content types and HTTP errors", async () => {
    const html = OK.replace(".webp", "-html.webp");
    const missing = OK.replace(".webp", "-404.webp");
    stubImageFetch((url) => (url === html ? { bytes: 100, type: "text/html" } : url === missing ? { bytes: 10, status: 404 } : { bytes: 100 }));
    const res = await loadImages([html, missing, OK], { budgetChars: 1e6, deadlineMs: 2000 });
    expect(res.failed.sort()).toEqual([html, missing].sort());
    expect(Object.keys(res.images)).toEqual([OK]);
  });

  it("stops at the budget in input order and defers the rest", async () => {
    const urls = [1, 2, 3, 4].map((n) => OK.replace(".webp", "-" + n + ".webp"));
    stubImageFetch(() => ({ bytes: 30_000 })); // ~40.000 base64 chars each
    const res = await loadImages(urls, { budgetChars: 100_000, deadlineMs: 2000 });
    expect(Object.keys(res.images)).toEqual(urls.slice(0, 2));
    expect(res.deferred).toEqual(urls.slice(2));
    const total = Object.values(res.images).reduce((n, d) => n + d.length, 0);
    expect(total).toBeLessThanOrEqual(100_000);
  });

  it("defers images that miss the deadline and serves them from cache on the next call", async () => {
    const slow = OK.replace(".webp", "-slow.webp");
    stubImageFetch((url) => ({ bytes: 500, delayMs: url === slow ? 150 : 0 }));
    const first = await loadImages([OK, slow], { budgetChars: 1e6, deadlineMs: 50 });
    expect(Object.keys(first.images)).toEqual([OK]);
    expect(first.deferred).toEqual([slow]);
    await new Promise((r) => setTimeout(r, 200));
    const second = await loadImages([slow], { budgetChars: 1e6, deadlineMs: 10 });
    expect(Object.keys(second.images)).toEqual([slow]);
  });
});
