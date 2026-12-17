import { randomUUID } from "node:crypto";
import express, { type Express, type Request, type Response } from "express";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { isInitializeRequest } from "@modelcontextprotocol/sdk/types.js";

import type { SessionStore } from "./http-sessions.js";
import { createServer } from "./server.js";

export interface HttpAppOptions {
  sessions: SessionStore<StreamableHTTPServerTransport>;
  corsOrigin: string;
}

function rpcError(res: Response, status: number, code: number, message: string): void {
  res.status(status).json({ jsonrpc: "2.0", error: { code, message }, id: null });
}

/** Express app for the streamable-HTTP transport: one MCP server per session, sessions bounded by the store. */
export function createHttpApp({ sessions, corsOrigin }: HttpAppOptions): Express {
  const app = express();
  app.use(express.json({ limit: "4mb" }));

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
