import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";

import { KP_BUSY_MESSAGE, KpBusyError } from "../kp/http.js";

/** Read-only, open-world annotations shared by every data tool. */
export const DATA_TOOL_ANNOTATIONS = { readOnlyHint: true, openWorldHint: true } as const;

/** A one-line, fix-it error the model can act on. */
export function errorResult(message: string): CallToolResult {
  return { isError: true, content: [{ type: "text", text: message }] };
}

/** Text for the model plus the same data as lean JSON. */
export function dataResult(text: string, data: object): CallToolResult {
  return { content: [{ type: "text", text }], structuredContent: lean(data) };
}

export function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** Error for a failed KP request: the plain busy message when the server's KP budget is spent. */
export function kpErrorResult(prefix: string, err: unknown): CallToolResult {
  return errorResult(err instanceof KpBusyError ? KP_BUSY_MESSAGE : prefix + errorMessage(err));
}

/** True when every message is the busy message (per-item failures carry messages, not errors). */
export function allBusy(messages: string[]): boolean {
  return messages.length > 0 && messages.every((m) => m === KP_BUSY_MESSAGE);
}

/** Drops null, undefined, false, empty strings, empty arrays and empty objects, recursively. */
export function lean(value: object): Record<string, unknown> {
  const out = leanValue(value);
  return isPlainObject(out) ? out : {};
}

function leanValue(value: unknown): unknown {
  if (value === null || value === undefined || value === false || value === "") return undefined;
  if (Array.isArray(value)) {
    const items = value.map(leanValue).filter((v) => v !== undefined);
    return items.length > 0 ? items : undefined;
  }
  if (typeof value === "object") {
    const entries: [string, unknown][] = Object.entries(value);
    const out: Record<string, unknown> = {};
    for (const [key, v] of entries) {
      const kept = leanValue(v);
      if (kept !== undefined) out[key] = kept;
    }
    return Object.keys(out).length > 0 ? out : undefined;
  }
  return value;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
