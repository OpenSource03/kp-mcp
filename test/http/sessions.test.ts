import type { Server } from "node:http";

import type { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { afterEach, describe, expect, it } from "vitest";

import { createHttpApp } from "../../src/http-app.js";
import { SessionStore, type ClosableSession } from "../../src/http-sessions.js";
import { KeyedRateLimiter } from "../../src/rate-limit.js";

class FakeSession implements ClosableSession {
  closed = false;
  async close(): Promise<void> {
    this.closed = true;
  }
}

describe("SessionStore", () => {
  it("evicts the least recently used idle session when full", () => {
    const store = new SessionStore<FakeSession>({ maxSessions: 2, idleMs: 1000 });
    const a = new FakeSession();
    const b = new FakeSession();
    store.add("a", a);
    store.add("b", b);
    store.acquire("a");
    store.release("a");               // a is now the most recently used
    expect(store.makeRoom()).toBe(true);
    expect(b.closed).toBe(true);
    expect(a.closed).toBe(false);
    expect(store.acquire("b")).toBeUndefined();
  });

  it("never evicts a session with a request in flight and refuses room when all are busy", () => {
    const store = new SessionStore<FakeSession>({ maxSessions: 1, idleMs: 1000 });
    const a = new FakeSession();
    store.add("a", a);
    store.acquire("a");
    expect(store.makeRoom()).toBe(false);
    expect(a.closed).toBe(false);
    store.release("a");
    expect(store.makeRoom()).toBe(true);
    expect(a.closed).toBe(true);
  });

  it("trims back to the cap when concurrent adds overshoot it", () => {
    const store = new SessionStore<FakeSession>({ maxSessions: 2, idleMs: 1000 });
    const sessions = [new FakeSession(), new FakeSession(), new FakeSession()];
    sessions.forEach((s, i) => store.add(String(i), s));
    expect(store.size).toBe(2);
    expect(sessions.map((s) => s.closed)).toEqual([true, false, false]);
  });

  it("sweeps only sessions idle past the timeout", () => {
    let now = 0;
    const store = new SessionStore<FakeSession>({ maxSessions: 10, idleMs: 1000 }, () => now);
    const idle = new FakeSession();
    const busy = new FakeSession();
    const recent = new FakeSession();
    store.add("idle", idle);
    store.add("busy", busy);
    store.acquire("busy");
    now = 900;
    store.add("recent", recent);
    now = 1500;
    expect(store.sweep()).toBe(1);
    expect([idle.closed, busy.closed, recent.closed]).toEqual([true, false, false]);
    expect(store.size).toBe(2);
  });
});

describe("HTTP transport sessions", () => {
  let server: Server | undefined;

  afterEach(async () => {
    await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
    server = undefined;
  });

  async function start(
    sessions: SessionStore<StreamableHTTPServerTransport>,
    toolCallLimiter: KeyedRateLimiter = new KeyedRateLimiter(1000),
  ): Promise<string> {
    const app = createHttpApp({ sessions, corsOrigin: "*", toolCallLimiter });
    server = await new Promise<Server>((resolve) => {
      const s = app.listen(0, "127.0.0.1", () => resolve(s));
    });
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("expected a TCP address");
    return `http://127.0.0.1:${address.port}/mcp`;
  }

  const HEADERS = { "content-type": "application/json", accept: "application/json, text/event-stream" };
  const INIT = {
    jsonrpc: "2.0", id: 1, method: "initialize",
    params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } },
  };

  async function initialize(url: string): Promise<Response> {
    const res = await fetch(url, { method: "POST", headers: HEADERS, body: JSON.stringify(INIT) });
    await res.text();
    return res;
  }

  async function ping(url: string, sessionId: string): Promise<Response> {
    return post(url, sessionId, { jsonrpc: "2.0", id: 2, method: "ping" });
  }

  async function post(url: string, sessionId: string, body: unknown, extra: Record<string, string> = {}): Promise<Response> {
    const res = await fetch(url, {
      method: "POST",
      headers: { ...HEADERS, "mcp-session-id": sessionId, "mcp-protocol-version": "2025-06-18", ...extra },
      body: typeof body === "string" ? body : JSON.stringify(body),
    });
    await res.text();
    return res;
  }

  it("caps live sessions and answers 404 for an evicted one so the client re-initializes", async () => {
    const sessions = new SessionStore<StreamableHTTPServerTransport>({ maxSessions: 2, idleMs: 60_000 });
    const url = await start(sessions);
    const ids: string[] = [];
    for (let i = 0; i < 3; i += 1) {
      const res = await initialize(url);
      expect(res.status).toBe(200);
      const id = res.headers.get("mcp-session-id");
      expect(id).toBeTruthy();
      ids.push(id ?? "");
    }
    expect(sessions.size).toBe(2);
    expect((await ping(url, ids[0] ?? "")).status).toBe(404);
    expect((await ping(url, ids[2] ?? "")).status).toBe(200);
  });

  it("frees a session after an idle sweep and on DELETE", async () => {
    let now = 0;
    const sessions = new SessionStore<StreamableHTTPServerTransport>({ maxSessions: 10, idleMs: 1000 }, () => now);
    const url = await start(sessions);
    const first = (await initialize(url)).headers.get("mcp-session-id") ?? "";
    const second = (await initialize(url)).headers.get("mcp-session-id") ?? "";
    expect(sessions.size).toBe(2);

    const del = await fetch(url, { method: "DELETE", headers: { "mcp-session-id": second, "mcp-protocol-version": "2025-06-18" } });
    expect(del.status).toBe(200);
    expect(sessions.size).toBe(1);

    now = 5000;
    expect(sessions.sweep()).toBe(1);
    expect(sessions.size).toBe(0);
    expect((await ping(url, first)).status).toBe(404);
  });

  it("rejects a non-initialize request without a session id", async () => {
    const sessions = new SessionStore<StreamableHTTPServerTransport>({ maxSessions: 10, idleMs: 1000 });
    const url = await start(sessions);
    const res = await fetch(url, { method: "POST", headers: HEADERS, body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "ping" }) });
    expect(res.status).toBe(400);
    expect(sessions.size).toBe(0);
  });

  it("limits tool calls per client address with 429 and Retry-After, and does not count pings", async () => {
    const sessions = new SessionStore<StreamableHTTPServerTransport>({ maxSessions: 10, idleMs: 60_000 });
    const url = await start(sessions, new KeyedRateLimiter(1));
    const id = (await initialize(url)).headers.get("mcp-session-id") ?? "";
    const call = { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "list_kp_categories", arguments: { categoryId: 2919 } } };

    expect((await ping(url, id)).status).toBe(200);
    expect((await ping(url, id)).status).toBe(200);
    expect((await post(url, id, call, { "cf-connecting-ip": "203.0.113.1" })).status).toBe(200);
    const limited = await post(url, id, call, { "cf-connecting-ip": "203.0.113.1" });
    expect(limited.status).toBe(429);
    expect(Number(limited.headers.get("retry-after"))).toBeGreaterThan(0);
    expect((await post(url, id, call, { "cf-connecting-ip": "203.0.113.2" })).status).toBe(200);
  });

  it("refuses request bodies over 256 KB", async () => {
    const sessions = new SessionStore<StreamableHTTPServerTransport>({ maxSessions: 10, idleMs: 60_000 });
    const url = await start(sessions);
    const id = (await initialize(url)).headers.get("mcp-session-id") ?? "";
    const big = JSON.stringify({ jsonrpc: "2.0", id: 4, method: "ping", params: { pad: "x".repeat(300 * 1024) } });
    expect((await post(url, id, big)).status).toBe(413);
  });
});

describe("containsToolCall", () => {
  it("meters model tool calls but not the view's image loader", async () => {
    const { containsToolCall } = await import("../../src/http-app.js");
    expect(containsToolCall({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "search_kp", arguments: {} } })).toBe(true);
    expect(containsToolCall({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "kp_load_images", arguments: { urls: [] } } })).toBe(false);
    expect(containsToolCall({ jsonrpc: "2.0", id: 3, method: "ping" })).toBe(false);
  });
});
