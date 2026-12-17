#!/usr/bin/env node
import type { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";

import { createHttpApp } from "./http-app.js";
import { SessionStore } from "./http-sessions.js";
import { envPositiveInt, KeyedRateLimiter } from "./rate-limit.js";

const PORT = Number(process.env.PORT ?? 3000);
const MINUTE_MS = 60_000;

// About 50 KB per idle session, so the defaults cap session memory near 50 MB. The long idle
// timeout spares clients that do not re-initialize after a 404; the cap evicts the least recently used.
const sessions = new SessionStore<StreamableHTTPServerTransport>({
  maxSessions: envPositiveInt("KP_MAX_SESSIONS", 1000),
  idleMs: envPositiveInt("KP_SESSION_IDLE_MINUTES", 12 * 60) * MINUTE_MS,
});
const toolCallLimiter = new KeyedRateLimiter(envPositiveInt("KP_MAX_REQUESTS_PER_MINUTE_PER_IP", 60));
setInterval(() => {
  sessions.sweep();
  toolCallLimiter.sweep();
}, MINUTE_MS).unref();

const app = createHttpApp({ sessions, corsOrigin: process.env.CORS_ORIGIN ?? "*", toolCallLimiter });
app.listen(PORT, () => {
  process.stderr.write(`kp-mcp: streamable-HTTP listening on :${PORT}/mcp\n`);
});
