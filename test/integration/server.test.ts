import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { CallToolResultSchema, type CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { resetImageCache } from "../../src/kp/images.js";
import { createServer, INSTRUCTIONS } from "../../src/server.js";
import { resetKpState, stubKpFetch, type RouteAnswer } from "../kp/fixture-fetch.js";

const GPU_ID = 197386995;
const CAR_ID = 194881944;

function route(url: URL): RouteAnswer {
  const listing = /\/oglas\/(\d+)/.exec(url.pathname);
  if (listing) return listing[1] === String(GPU_ID) ? "listing-basic" : listing[1] === String(CAR_ID) ? "listing-car" : "listing-404";
  if (!url.pathname.endsWith("/pretraga")) return undefined;
  const q = url.searchParams;
  if (q.get("categoryId") === "2919" || q.get("groupId") === "2985") return "search-cars";
  if (q.get("groupId") === "102") return "search-group";
  if (q.get("type") === "buy") return "search-buy";
  if (q.get("keywords") === "rtx 3090") return "search-keyword";
  return undefined;
}

/** KP fixtures for pages, a tiny fake WebP for every image URL. */
function stubFetch(): string[] {
  const calls = stubKpFetch(route);
  const kpFetch = globalThis.fetch;
  const fakeImage = new Uint8Array(2_000).fill(7);
  vi.stubGlobal("fetch", async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const href = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (new URL(href).hostname === "images.kupujemprodajem.com") {
      return new Response(fakeImage, { status: 200, headers: { "content-type": "image/webp" } });
    }
    return kpFetch(input, init);
  });
  return calls;
}

async function connect(withApps: boolean): Promise<Client> {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const extensions = withApps ? { "io.modelcontextprotocol/ui": { mimeTypes: [RESOURCE_MIME_TYPE] } } : undefined;
  const client = new Client({ name: "test", version: "1.0.0" }, { capabilities: extensions ? { extensions } : {} });
  await createServer().connect(serverSide);
  await client.connect(clientSide);
  return client;
}

async function call(client: Client, name: string, args: Record<string, unknown>): Promise<CallToolResult> {
  return CallToolResultSchema.parse(await client.callTool({ name, arguments: args }));
}

function textOf(r: CallToolResult): string {
  return r.content.map((c) => (c.type === "text" ? c.text : "")).join("\n");
}

beforeEach(() => {
  resetKpState();
  resetImageCache();
});
afterEach(() => resetKpState());

describe("MCP server over an in-memory transport", () => {
  it("lists exactly the six tools; only the show tools carry a UI", async () => {
    const client = await connect(true);
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(
      ["get_kp_filters", "get_kp_listings", "kp_load_images", "list_kp_categories", "search_kp", "show_kp_listings"],
    );
    for (const t of tools) {
      const ui = t._meta?.ui;
      expect(ui !== undefined, t.name).toBe(t.name === "show_kp_listings" || t.name === "kp_load_images");
      expect(t.annotations?.readOnlyHint, t.name).toBe(true);
      expect((t.description ?? "").length, t.name).toBeLessThan(1200);
    }
    expect(tools.find((t) => t.name === "kp_load_images")?._meta?.ui).toMatchObject({ visibility: ["app"] });
  });

  it("keeps the instructions under 1.500 characters", async () => {
    const client = await connect(false);
    expect(client.getInstructions()).toBe(INSTRUCTIONS);
    expect(INSTRUCTIONS.length).toBeLessThan(1500);
  });

  it("search_kp returns compact text and JSON without image data", async () => {
    stubFetch();
    const client = await connect(false);
    const r = await call(client, "search_kp", { query: "rtx 3090", limit: 25 });
    expect(r.isError).toBeFalsy();
    const text = textOf(r);
    const json = JSON.stringify(r.structuredContent);
    expect(text.length).toBeLessThan(9000);
    expect(json.length).toBeLessThan(30000);
    expect(text + json).not.toContain("data:");
    expect(text).toMatch(/^KP search "rtx 3090" \| sell ads \| sort relevance\n\d+ total \| KP page 1 of \d+ \| showing \d+/);
    expect(text).toMatch(/Groups for "rtx 3090" \(all ads, no filters\): .*\(groupId \d+\)/);
    expect(r.structuredContent).toMatchObject({ results: [{ query: "rtx 3090" }] });
  });

  it("search_kp resolves car attributes from the live definitions", async () => {
    const calls = stubFetch();
    const client = await connect(false);
    const r = await call(client, "search_kp", {
      groupId: 2985,
      attributes: { carManufactureYear: { from: 2015 }, carFuelType: "diesel", carKm: { to: 100000 } },
    });
    expect(r.isError, textOf(r)).toBeFalsy();
    const searched = calls.map((u) => new URL(u)).find((u) => u.searchParams.has("carFuelType"));
    expect(searched?.searchParams.get("carFuelType")).toBe("2909");
    expect(textOf(r)).toContain("Filters for this group: ");
    expect(textOf(r)).not.toContain("data:");
  });

  it("search_kp fails with a one-line fix for bad input", async () => {
    const client = await connect(false);
    const r = await call(client, "search_kp", { query: "a", queries: ["b", "c"] });
    expect(r.isError).toBe(true);
    expect(textOf(r)).toBe("Set either query or queries, not both.");
  });

  it("get_kp_listings returns details, reports a removed listing and carries no photo URLs", async () => {
    stubFetch();
    const client = await connect(false);
    const r = await call(client, "get_kp_listings", { listings: [CAR_ID, String(GPU_ID), 1] });
    expect(r.isError).toBeFalsy();
    const text = textOf(r);
    expect(text).toContain(`#${CAR_ID} `);
    expect(text).toContain(`#${GPU_ID} `);
    expect(text).toMatch(/Unavailable: 1 \(not_found\)/);
    expect(text).toMatch(/\nSeller: .+ \(id \d+\)/);
    const json = JSON.stringify(r.structuredContent);
    expect(json).not.toContain("images.kupujemprodajem.com");
    expect(text + json).not.toContain("data:");
  });

  it("get_kp_listings attaches photos only on request", async () => {
    stubFetch();
    const client = await connect(false);
    const r = await call(client, "get_kp_listings", { listings: [CAR_ID], includePhotos: 2 });
    const images = r.content.filter((c) => c.type === "image");
    expect(images).toHaveLength(2);
    expect(JSON.stringify(r.structuredContent)).not.toContain("data:");
  });

  it.each([1, 3, 12])("show_kp_listings with %i listings keeps image bytes out of model-visible fields", async (n) => {
    stubFetch();
    const client = await connect(true);
    const listings = Array.from({ length: n }, (_, i) => ({ id: i % 2 === 0 ? CAR_ID : GPU_ID, verdict: "Solid pick" }));
    const r = await call(client, "show_kp_listings", { listings, title: "Test" });
    expect(r.isError, textOf(r)).toBeFalsy();
    expect(JSON.stringify(r.content)).not.toContain("data:");
    expect(JSON.stringify(r.structuredContent)).not.toContain("data:");
    const previews = r._meta?.["io.osrc.kp/previews"];
    expect(previews && Object.keys(previews).length).toBeGreaterThan(0);
    expect(JSON.stringify(r).length).toBeLessThan(600_000);
  });
});
