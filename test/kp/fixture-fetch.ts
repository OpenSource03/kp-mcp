/**
 * Serve test/fixtures through a stubbed global fetch so KP code runs without network.
 * Usage: `const calls = stubKpFetch((url) => url.searchParams.get("groupId") ? "search-group" : "search-keyword")`
 * and `resetKpState()` in beforeEach/afterEach.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { vi } from "vitest";
import { resetKpCaches } from "../../src/kp/cache.js";
import { isRecord } from "../../src/kp/nextdata.js";

const FIXTURE_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "fixtures");

export interface Fixture {
  url: string;
  status: number;
  finalUrl: string;
  nextData: Record<string, unknown>;
}

function isFixture(value: unknown): value is Fixture {
  return isRecord(value)
    && typeof value.url === "string"
    && typeof value.status === "number"
    && typeof value.finalUrl === "string"
    && isRecord(value.nextData);
}

const fixtureCache = new Map<string, Fixture>();

/** A fixture file, parsed. Returns a fresh deep copy so tests may modify it. */
export function loadFixture(name: string): Fixture {
  let fixture = fixtureCache.get(name);
  if (!fixture) {
    const parsed: unknown = JSON.parse(readFileSync(join(FIXTURE_DIR, `${name}.json`), "utf8"));
    if (!isFixture(parsed)) throw new Error(`fixture ${name} has an unexpected shape`);
    fixture = parsed;
    fixtureCache.set(name, fixture);
  }
  return structuredClone(fixture);
}

/** The Redux state of a fixture (props.initialReduxState). */
export function fixtureState(name: string): Record<string, unknown> {
  const props = loadFixture(name).nextData.props;
  const state = isRecord(props) ? props.initialReduxState : undefined;
  if (!isRecord(state)) throw new Error(`fixture ${name} has no initialReduxState`);
  return state;
}

/** Wrap a __NEXT_DATA__ object in a minimal KP-like page. */
export function nextDataHtml(nextData: unknown): string {
  const json = JSON.stringify(nextData).replace(/<\/script/gi, "<\\/script");
  return `<!DOCTYPE html><html><head></head><body><div id="__next"></div><script id="__NEXT_DATA__" type="application/json" nonce="x">${json}</script></body></html>`;
}

export function fixtureHtml(name: string): string {
  if (name.endsWith(".html")) return readFileSync(join(FIXTURE_DIR, name), "utf8");
  return nextDataHtml(loadFixture(name).nextData);
}

/** What a route may answer: a fixture name ("search-group", "stripped.html") or a full response. */
export type RouteAnswer = string | { html: string; status?: number } | undefined;

/**
 * Install a fetch stub. The home page (session warm-up) answers 200 with a session cookie;
 * other URLs go to `route`; an unrouted URL answers HTTP 418 so a test fails loudly.
 * Returns the list of requested URLs (warm-up excluded) for assertions.
 */
export function stubKpFetch(route: (url: URL) => RouteAnswer): string[] {
  process.env.KP_MIN_INTERVAL_MS = "0";
  const calls: string[] = [];
  vi.stubGlobal("fetch", async (input: string | URL | Request): Promise<Response> => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    if (url.pathname === "/" && url.search === "") {
      return new Response("<html></html>", { status: 200, headers: { "set-cookie": "KUPUJEMPRODAJEM=test-session; Path=/" } });
    }
    calls.push(url.toString());
    const answer = route(url);
    if (answer === undefined) return new Response("unrouted in test", { status: 418 });
    if (typeof answer === "string") {
      const status = answer.endsWith(".html") ? 200 : loadFixture(answer).status;
      return new Response(fixtureHtml(answer), { status });
    }
    return new Response(answer.html, { status: answer.status ?? 200 });
  });
  return calls;
}

/** Clear KP caches, cookies and side data, and remove the fetch stub. */
export function resetKpState(): void {
  resetKpCaches();
  vi.unstubAllGlobals();
}
