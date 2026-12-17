import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

/** Placeholder; workstream C replaces this with the v2 tool registration. */
export function createServer(): McpServer {
  return new McpServer({ name: "kp-mcp", version: "2.0.0" });
}
