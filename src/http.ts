#!/usr/bin/env node
import type { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";

import { createHttpApp } from "./http-app.js";
import { SessionStore } from "./http-sessions.js";

function envInt(name: string, fallback: number): number {
  const value = Number(process.env[name]);
  return Number.isInteger(value) && value > 0 ? value : fallback;
}

const PORT = Number(process.env.PORT ?? 3000);
const MINUTE_MS = 60_000;

// About 50 KB per idle session, so the defaults cap session memory near 50 MB.
const sessions = new SessionStore<StreamableHTTPServerTransport>({
  maxSessions: envInt("KP_MAX_SESSIONS", 1000),
  idleMs: envInt("KP_SESSION_IDLE_MINUTES", 30) * MINUTE_MS,
});
setInterval(() => sessions.sweep(), MINUTE_MS).unref();

const app = createHttpApp({ sessions, corsOrigin: process.env.CORS_ORIGIN ?? "*" });
app.listen(PORT, () => {
  process.stderr.write(`kp-mcp: streamable-HTTP listening on :${PORT}/mcp\n`);
});
