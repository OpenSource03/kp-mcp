import { randomUUID } from "node:crypto";
import express, { type Express, type Request, type Response } from "express";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { isInitializeRequest } from "@modelcontextprotocol/sdk/types.js";

import type { SessionStore } from "./http-sessions.js";
import type { KeyedRateLimiter } from "./rate-limit.js";
import { createServer } from "./server.js";

export interface HttpAppOptions {
  sessions: SessionStore<StreamableHTTPServerTransport>;
  corsOrigin: string;
  /** Per-client cap on tool calls; keyed by Cloudflare's client address, else the socket address. */
  toolCallLimiter: KeyedRateLimiter;
}

// Real tool calls are a few KB; show_kp_listings with 12 annotated listings stays under 50 KB.
const BODY_LIMIT = "256kb";

function rpcError(res: Response, status: number, code: number, message: string): void {
  res.status(status).json({ jsonrpc: "2.0", error: { code, message }, id: null });
}

/** The view's image loader has its own global image budget, so gallery browsing does not eat the client's tool-call quota. */
const UNMETERED_TOOLS = new Set(["kp_load_images"]);

function isToolCall(message: unknown): boolean {
  if (typeof message !== "object" || message === null || !("method" in message) || message.method !== "tools/call") {
    return false;
  }
  const params = "params" in message ? message.params : undefined;
  const name = typeof params === "object" && params !== null && "name" in params ? params.name : undefined;
  return !(typeof name === "string" && UNMETERED_TOOLS.has(name));
}

/** True when the POST body (one JSON-RPC message or a batch) contains a tool call. */
export function containsToolCall(body: unknown): boolean {
  return Array.isArray(body) ? body.some(isToolCall) : isToolCall(body);
}

export function clientKey(req: Request): string {
  return req.header("cf-connecting-ip") ?? req.ip ?? "unknown";
}

/** Express app for the streamable-HTTP transport: one MCP server per session, sessions bounded by the store. */
export function createHttpApp({ sessions, corsOrigin, toolCallLimiter }: HttpAppOptions): Express {
  const app = express();
  app.use(express.json({ limit: BODY_LIMIT }));

  // Minimal CORS: needed when Claude.ai (or another web host) calls this server.
  app.use((req, res, next) => {
    res.setHeader("Access-Control-Allow-Origin", corsOrigin);
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type, Mcp-Session-Id, Last-Event-ID, Authorization");
    res.setHeader("Access-Control-Expose-Headers", "Mcp-Session-Id");
    if (req.method === "OPTIONS") {
      res.sendStatus(204);
      return;
    }
    next();
  });

  app.get("/health", (_req, res) => {
    res.json({ ok: true, name: "kp-mcp", transport: "streamable-http" });
  });

  /** Runs a request on an existing session. The spec's 404 for an unknown id tells the client to initialize again. */
  async function onSession(req: Request, res: Response, sessionId: string, body?: unknown): Promise<void> {
    const transport = sessions.acquire(sessionId);
    if (!transport) {
      rpcError(res, 404, -32001, "Session not found; start a new session with initialize.");
      return;
    }
    try {
      await transport.handleRequest(req, res, body);
    } finally {
      sessions.release(sessionId);
    }
  }

  async function handlePost(req: Request, res: Response): Promise<void> {
    if (containsToolCall(req.body)) {
      const taken = toolCallLimiter.take(clientKey(req));
      if (!taken.ok) {
        res.setHeader("Retry-After", String(taken.retryAfterSeconds));
        rpcError(res, 429, -32000, `Too many tool calls from this address; try again in ${taken.retryAfterSeconds} s.`);
        return;
      }
    }
    const sessionId = req.header("mcp-session-id");
    if (sessionId) return onSession(req, res, sessionId, req.body);
    if (!isInitializeRequest(req.body)) {
      rpcError(res, 400, -32000, "Missing Mcp-Session-Id; the first call must be initialize.");
      return;
    }
    if (!sessions.makeRoom()) {
      rpcError(res, 503, -32000, "Server busy: too many active sessions. Try again shortly.");
      return;
    }
    const transport: StreamableHTTPServerTransport = new StreamableHTTPServerTransport({
      sessionIdGenerator: () => randomUUID(),
      onsessioninitialized: (id: string) => sessions.add(id, transport),
    });
    transport.onclose = () => {
      if (transport.sessionId) sessions.delete(transport.sessionId);
    };
    await createServer().connect(transport);
    await transport.handleRequest(req, res, req.body);
  }

  async function handleStream(req: Request, res: Response): Promise<void> {
    const sessionId = req.header("mcp-session-id");
    if (!sessionId) {
      res.status(400).send("Missing Mcp-Session-Id");
      return;
    }
    await onSession(req, res, sessionId);
  }

  const route = (handler: (req: Request, res: Response) => Promise<void>) => (req: Request, res: Response): void => {
    handler(req, res).catch((err: unknown) => {
      process.stderr.write(`kp-mcp: ${req.method} /mcp error: ${String(err)}\n`);
      if (!res.headersSent) res.status(500).json({ error: "internal error" });
    });
  };
  app.post("/mcp", route(handlePost));
  app.get("/mcp", route(handleStream));
  app.delete("/mcp", route(handleStream));
  return app;
}
