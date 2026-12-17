import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchKpState, fetchPage, KP_BUSY_MESSAGE, KpBusyError, KpFetchError, Limiter } from "../../src/kp/http.js";
import { isSearchComplete } from "../../src/kp/parse-search.js";
import { fixtureHtml, resetKpState, stubKpFetch } from "./fixture-fetch.js";

afterEach(() => {
  delete process.env.KP_MAX_PAGES_PER_MINUTE;
  resetKpState();
});

const URL_A = "https://www.kupujemprodajem.com/pretraga?keywords=rtx+3090";

describe("fetchKpState", () => {
  it("retries a stripped page and succeeds with the session cookie", async () => {
    let n = 0;
    const calls = stubKpFetch(() => (n++ === 0 ? "stripped.html" : "search-keyword"));
    const page = await fetchKpState(URL_A, isSearchComplete);
    expect(page.status).toBe(200);
    expect(isSearchComplete(page.state)).toBe(true);
    expect(calls).toHaveLength(2);
  });

  it("refreshes the session once, then gives up on a stripped page", async () => {
    const calls = stubKpFetch(() => "stripped.html");
    await expect(fetchKpState(URL_A, isSearchComplete)).rejects.toThrow(KpFetchError);
    expect(calls).toHaveLength(3);
  });

  it("returns a 404 page as a value", async () => {
    stubKpFetch(() => ({ html: "<html>not here</html>", status: 404 }));
    const page = await fetchKpState("https://www.kupujemprodajem.com/a/b/c/oglas/1", isSearchComplete);
    expect(page.status).toBe(404);
    expect(page.state).toEqual({});
  });
});

describe("fetchPage", () => {
  it("fails fast with the busy message once the per-minute page budget is spent", async () => {
    process.env.KP_MAX_PAGES_PER_MINUTE = "2";
    const calls = stubKpFetch(() => "search-keyword");
    await fetchPage(URL_A);
    await fetchPage(URL_A);
    await expect(fetchPage(URL_A)).rejects.toThrow(KpBusyError);
    await expect(fetchPage(URL_A)).rejects.toThrow(KP_BUSY_MESSAGE);
    expect(calls).toHaveLength(2);
  });

  it("does not retry a busy failure and spends budget on each 5xx attempt", async () => {
    process.env.KP_MAX_PAGES_PER_MINUTE = "1";
    const calls = stubKpFetch(() => ({ html: "busy", status: 503 }));
    await expect(fetchPage(URL_A)).rejects.toThrow(KpBusyError);
    expect(calls).toHaveLength(1);
  });

  it("retries a 5xx once", async () => {
    let n = 0;
    const calls = stubKpFetch(() => (n++ === 0 ? { html: "busy", status: 503 } : "search-keyword"));
    const page = await fetchPage(URL_A);
    expect(page.status).toBe(200);
    expect(calls).toHaveLength(2);
  });

  it("throws on other statuses without retrying", async () => {
    const calls = stubKpFetch(() => ({ html: "nope", status: 403 }));
    await expect(fetchPage(URL_A)).rejects.toMatchObject({ status: 403 });
    expect(calls).toHaveLength(1);
  });

  it("sends browser headers and the cookie the warm-up set", async () => {
    process.env.KP_MIN_INTERVAL_MS = "0";
    const seen: Headers[] = [];
    vi.stubGlobal("fetch", async (input: string, init?: RequestInit): Promise<Response> => {
      seen.push(new Headers(init?.headers));
      if (new URL(input).pathname === "/") {
        return new Response("", { headers: { "set-cookie": "KUPUJEMPRODAJEM=abc; Path=/; HttpOnly" } });
      }
      return new Response(fixtureHtml("search-keyword"));
    });
    await fetchKpState(URL_A, isSearchComplete);
    expect(seen).toHaveLength(2);
    expect(seen[1]?.get("cookie")).toBe("KUPUJEMPRODAJEM=abc");
    expect(seen[1]?.get("user-agent")).toContain("Chrome/");
    expect(seen[1]?.get("sec-fetch-mode")).toBe("navigate");
  });
});

describe("Limiter", () => {
  it("rejects new work at once when its queue is full", async () => {
    const limiter = new Limiter(() => 1, () => 0, 1);
    let release: () => void = () => undefined;
    const blocker = limiter.run(() => new Promise<void>((resolve) => { release = resolve; }));
    const queued = limiter.run(async () => "queued");
    await expect(limiter.run(async () => "third")).rejects.toThrow(KpBusyError);
    release();
    await blocker;
    await expect(queued).resolves.toBe("queued");
  });

  it("caps concurrency and spaces starts", async () => {
    const limiter = new Limiter(() => 2, () => 20);
    let active = 0;
    let peak = 0;
    const starts: number[] = [];
    const task = async (): Promise<void> => {
      starts.push(Date.now());
      active += 1;
      peak = Math.max(peak, active);
      await new Promise((r) => setTimeout(r, 30));
      active -= 1;
    };
    await Promise.all(Array.from({ length: 5 }, () => limiter.run(task)));
    expect(peak).toBeLessThanOrEqual(2);
    for (let i = 1; i < starts.length; i += 1) {
      expect((starts[i] ?? 0) - (starts[i - 1] ?? 0)).toBeGreaterThanOrEqual(18);
    }
  });
});
