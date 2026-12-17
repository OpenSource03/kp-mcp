import { readFileSync } from "node:fs";
import { join } from "node:path";

import { RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { resetImageCache } from "../../src/kp/images.js";
import { PREVIEWS_META_KEY, registerShowTools } from "../../src/tools/show.js";
import { getWidgets, WIDGET_URIS, WIDGETS_DIR } from "../../src/widgets.js";
import { SCENARIOS } from "../harness/scenarios.js";
import { kpSizedImages, stubImageFetch } from "./image-stub.js";

vi.mock("../../src/kp/listing-service.js", async () => {
  const harness = await import("../harness/scenarios.js");
  return { getListings: harness.fixtureGetListings, parseListingRef: () => ({ error: "unused" }) };
});

const APPS_CAPS = { extensions: { "io.modelcontextprotocol/ui": { mimeTypes: [RESOURCE_MIME_TYPE] } } };

async function connect(appsHost: boolean): Promise<Client> {
  const server = new McpServer({ name: "kp-test", version: "0" });
  registerShowTools(server);
  const client = new Client({ name: "test-host", version: "0" }, { capabilities: appsHost ? APPS_CAPS : {} });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  return client;
}

function textOf(content: unknown): string {
  return Array.isArray(content) && content[0] && typeof content[0] === "object" && "text" in content[0] ? String(content[0].text) : "";
}

describe("show tools over MCP", () => {
  beforeEach(() => {
    resetImageCache();
    stubImageFetch(kpSizedImages);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    resetImageCache();
  });

  it("lists show_kp_listings for the model and kp_load_images for the app only", async () => {
    const client = await connect(true);
    const { tools } = await client.listTools();
    const show = tools.find((t) => t.name === "show_kp_listings");
    const load = tools.find((t) => t.name === "kp_load_images");
    expect(show?._meta?.ui).toMatchObject({ resourceUri: WIDGET_URIS.showcase });
    expect(load?._meta?.ui).toMatchObject({ resourceUri: WIDGET_URIS.showcase, visibility: ["app"] });
    expect(show?.annotations).toMatchObject({ readOnlyHint: true, openWorldHint: true });
    expect((show?.description ?? "").length).toBeLessThan(1200);
  });

  it("serves the showcase and two placeholder resources", async () => {
    const client = await connect(true);
    const { resources } = await client.listResources();
    expect(resources.map((r) => r.uri).sort()).toEqual([WIDGET_URIS.legacyListing, WIDGET_URIS.legacySearch, WIDGET_URIS.showcase].sort());
    const read = await client.readResource({ uri: WIDGET_URIS.showcase });
    const item = read.contents[0];
    expect(item?.mimeType).toBe(RESOURCE_MIME_TYPE);
    expect(item?._meta?.ui).toMatchObject({ csp: { resourceDomains: ["https://images.kupujemprodajem.com"] }, prefersBorder: false });
  });

  it("an apps host gets previews in _meta and a short confirmation", async () => {
    const client = await connect(true);
    const res = await client.callTool({ name: "show_kp_listings", arguments: SCENARIOS.eight?.args });
    expect(res.isError).toBeFalsy();
    expect(textOf(res.content)).toMatch(/^Shown to the user in the KP view \(cards\)/);
    expect(JSON.stringify(res.structuredContent)).not.toContain("data:");
    expect(Object.keys(Object(res._meta?.[PREVIEWS_META_KEY])).length).toBe(8);
  });

  it("a host without MCP Apps gets the Markdown rendering", async () => {
    const client = await connect(false);
    const res = await client.callTool({ name: "show_kp_listings", arguments: SCENARIOS.one?.args });
    expect(textOf(res.content)).toContain("[Otvori na KP](https://www.kupujemprodajem.com/");
    expect(res._meta?.[PREVIEWS_META_KEY]).toBeUndefined();
  });

  it("kp_load_images serves allowlisted URLs and never fetches others", async () => {
    vi.unstubAllGlobals();
    const calls = stubImageFetch(kpSizedImages);
    const client = await connect(true);
    const good = "https://images.kupujemprodajem.com/photos/oglasi/1/2/3/tmb-300x300-x.webp";
    const res = await client.callTool({ name: "kp_load_images", arguments: { urls: [good, "http://169.254.169.254/latest/meta-data/"] } });
    expect(calls).toEqual([good]);
    expect(res.structuredContent).toMatchObject({ failed: ["http://169.254.169.254/latest/meta-data/"] });
    expect(Object.keys(Object(Object(res.structuredContent).images))).toEqual([good]);
    expect(textOf(res.content)).toBe("ok");
  });
});

describe("widget HTML", () => {
  it("inlines the ext-apps bundle and the view script, with no placeholder left", () => {
    const { showcase, legacy } = getWidgets();
    expect(showcase).not.toContain("/*__EXT_APPS_BUNDLE__*/");
    expect(showcase).not.toContain("/*__SHOWCASE_JS__*/");
    expect(showcase).toContain("globalThis.ExtApps={");
    expect(showcase).toContain("kp-showcase");
    expect(legacy).toContain("older version");
  });

  it("builds the DOM without HTML string sinks", () => {
    const js = readFileSync(join(WIDGETS_DIR, "showcase.js"), "utf8");
    for (const sink of ["innerHTML", "outerHTML", "insertAdjacentHTML", "document.write", "eval(", "new Function"]) {
      expect(js).not.toContain(sink);
    }
  });

  it("sends only ids and fixed wording to the chat and the model context", () => {
    const js = readFileSync(join(WIDGETS_DIR, "showcase.js"), "utf8");
    const outbound = js.split("\n").filter((line) => /\bsay\(|updateModelContext\(\{/.test(line));
    expect(outbound.length).toBeGreaterThanOrEqual(3);
    for (const line of outbound) expect(line).not.toMatch(/title|username|priceText|description|note|verdict/);
  });
});
