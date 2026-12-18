import { afterEach, describe, expect, it, vi } from "vitest";
import { beforeEach } from "vitest";
import { fetchKpState, fetchPage, KP_BUSY_MESSAGE, KpBusyError, KpDegradedError, KpFetchError, Limiter } from "../../src/kp/http.js";
import { searchPageProblem } from "../../src/kp/parse-search.js";
import { fixtureHtml, resetKpState, stubKpFetch } from "./fixture-fetch.js";

const logged: string[] = [];

beforeEach(() => {
  logged.length = 0;
  vi.spyOn(console, "error").mockImplementation((line: unknown) => {
    logged.push(String(line));
  });
});

afterEach(() => {
  delete process.env.KP_MAX_PAGES_PER_MINUTE;
  delete process.env.KP_SESSION_MAX_AGE_MINUTES;
  vi.restoreAllMocks();
  resetKpState();
});


const URL_A = "https://www.kupujemprodajem.com/pretraga?keywords=rtx+3090";

describe("fetchKpState", () => {
  it("retries a stripped page and succeeds with the session cookie", async () => {
    let n = 0;
    const calls = stubKpFetch(() => (n++ === 0 ? "stripped.html" : "search-keyword"));
    const page = await fetchKpState(URL_A, searchPageProblem);
    expect(page.status).toBe(200);
    expect(searchPageProblem(page.state)).toBeNull();
    expect(calls).toHaveLength(2);
  });

  it("walks the whole ladder (jar, retry, refreshed session, cookieless), then throws KpDegradedError", async () => {
    const calls = stubKpFetch(() => "stripped.html");
    const failure = fetchKpState(URL_A, searchPageProblem);
    await expect(failure).rejects.toThrow(KpDegradedError);
    await expect(failure).rejects.toThrow(KpFetchError);
    expect(calls).toHaveLength(4);
    expect(logged).toHaveLength(4);
  });

  it("returns a 404 page as a value", async () => {
    stubKpFetch(() => ({ html: "<html>not here</html>", status: 404 }));
    const page = await fetchKpState("https://www.kupujemprodajem.com/a/b/c/oglas/1", searchPageProblem);
    expect(page.status).toBe(404);
    expect(page.state).toEqual({});
  });
});

interface SeenRequest {
  url: URL;
  cookie: string | null;
}

/** A fetch stub that records the Cookie header of every request, home page included. */
function recordingFetch(answer: (url: URL, cookie: string | null) => Response): SeenRequest[] {
  process.env.KP_MIN_INTERVAL_MS = "0";
  const seen: SeenRequest[] = [];
  vi.stubGlobal("fetch", async (input: string, init?: RequestInit): Promise<Response> => {
    const url = new URL(input);
    const cookie = new Headers(init?.headers).get("cookie");
    seen.push({ url, cookie });
    return answer(url, cookie);
  });
  return seen;
}

let homeVisits = 0;
function home(): Response {
  homeVisits += 1;
  return new Response("", { headers: { "set-cookie": `KUPUJEMPRODAJEM=secret${homeVisits}; Path=/` } });
}

describe("fetchKpState recovery", () => {
  beforeEach(() => {
    homeVisits = 0;
  });

  it("ends with one cookieless request that neither sends nor keeps cookies", async () => {
    const seen = recordingFetch((url, cookie) => {
      if (url.pathname === "/") return home();
      if (cookie) return new Response(fixtureHtml("stripped.html"));
      return new Response(fixtureHtml("search-keyword"), { headers: { "set-cookie": "ANON=fromcookieless; Path=/" } });
    });
    const page = await fetchKpState(URL_A, searchPageProblem);
    expect(searchPageProblem(page.state)).toBeNull();
    const searches = seen.filter((s) => s.url.pathname === "/pretraga");
    expect(searches.map((s) => s.cookie)).toEqual(["KUPUJEMPRODAJEM=secret1", "KUPUJEMPRODAJEM=secret1", "KUPUJEMPRODAJEM=secret2", null]);

    // The cookieless response's Set-Cookie was not ingested: the next request still uses the refreshed session.
    await fetchKpState(URL_A, searchPageProblem).catch(() => undefined);
    expect(seen.filter((s) => s.url.pathname === "/pretraga")[4]?.cookie).toBe("KUPUJEMPRODAJEM=secret2");
  });

  it("logs one stderr line per degraded page with cookie names but never values", async () => {
    recordingFetch((url) => (url.pathname === "/" ? home() : new Response(fixtureHtml("stripped.html"))));
    await fetchKpState(URL_A, searchPageProblem).catch(() => undefined);
    expect(logged).toHaveLength(4);
    expect(logged[0]).toBe(
      "[kp-mcp] degraded KP page /pretraga?keywords=rtx+3090 status 200: search.byId missing; cookies: KUPUJEMPRODAJEM (attempt 1/4, jar)",
    );
    expect(logged[3]).toContain("cookies: not sent (attempt 4/4, cookieless)");
    expect(logged.join("\n")).not.toContain("secret");
  });

  it("rotates a session older than KP_SESSION_MAX_AGE_MINUTES", async () => {
    process.env.KP_SESSION_MAX_AGE_MINUTES = "30";
    const seen = recordingFetch((url) => (url.pathname === "/" ? home() : new Response(fixtureHtml("search-keyword"))));
    // The clock only moves back in time, so the shared limiter never waits for a future timestamp.
    const start = Date.now() - 60 * 60_000;
    const clock = vi.spyOn(Date, "now").mockReturnValue(start);
    await fetchKpState(URL_A, searchPageProblem);
    clock.mockReturnValue(start + 29 * 60_000);
    await fetchKpState(URL_A, searchPageProblem);
    expect(homeVisits).toBe(1);
    clock.mockRestore();
    await fetchKpState(URL_A, searchPageProblem);
    expect(homeVisits).toBe(2);
    expect(seen.filter((s) => s.url.pathname === "/pretraga").map((s) => s.cookie)).toEqual([
      "KUPUJEMPRODAJEM=secret1", "KUPUJEMPRODAJEM=secret1", "KUPUJEMPRODAJEM=secret2",
    ]);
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
    await fetchKpState(URL_A, searchPageProblem);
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
