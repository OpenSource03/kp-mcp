/**
 * Live smoke test against kupujemprodajem.com. Not run in CI (KP strips pages for datacenter IPs).
 *   pnpm smoke                                  services directly, about 15 KP requests, one second apart
 *   pnpm smoke --url https://kp.osrc.io/mcp     a deployed server over Streamable HTTP
 * Exits non-zero when any check fails. "info" lines report KP behaviour without failing.
 */
process.env.KP_MIN_INTERVAL_MS ??= "1000";
process.env.KP_MAX_CONCURRENCY ??= "1";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { eurRate } from "../src/kp/currency.js";
import { getFilterDefinitions, getRealEstateCities, resolveAttributes } from "../src/kp/filters-service.js";
import { getListings } from "../src/kp/listing-service.js";
import { getLiveCategories, getLiveLocations, isRecord } from "../src/kp/nextdata.js";
import { getKeywordFacets, searchListings } from "../src/kp/search-service.js";
import { parseSrNumber } from "../src/kp/text.js";
import type { SearchRequest } from "../src/types.js";

let failures = 0;
function check(name: string, ok: boolean, detail = ""): void {
  if (!ok) failures += 1;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${detail ? ` (${detail})` : ""}`);
}
function info(name: string, detail: string): void {
  console.log(`info ${name}: ${detail}`);
}

function base(overrides: Partial<SearchRequest>): SearchRequest {
  return { adType: "sell", sort: "relevance", page: 1, pages: 1, limit: 30, ...overrides };
}

async function step<T>(name: string, run: () => Promise<T>): Promise<T | null> {
  try {
    return await run();
  } catch (error) {
    check(name, false, error instanceof Error ? error.message : String(error));
    return null;
  }
}

async function totalOf(req: SearchRequest): Promise<number | null> {
  const result = await step(`search ${JSON.stringify(req.only ?? req.period ?? req.extraParams)}`, () => searchListings(req));
  return result ? result.total : null;
}

async function localSmoke(): Promise<void> {
  const keyword = await step("keyword search", () => searchListings(base({ query: "rtx 3090" })));
  if (keyword) {
    const first = keyword.listings[0];
    check("keyword search has results", keyword.total > 0 && keyword.listings.length > 0, `total ${keyword.total}, page ${keyword.listings.length}`);
    check("listing fields populated", keyword.listings.every((l) => l.id > 0 && l.url.startsWith("https://www.kupujemprodajem.com/")
      && l.title.length > 0 && /^\d{4}-\d\d-\d\dT/.test(l.posted) && l.sellerId > 0 && l.categoryId > 0 && l.groupId > 0));
    check("only sell ads", keyword.listings.every((l) => l.type === "sell"));
    check("price statistics", keyword.priceStats !== null && keyword.priceStats.count > 5, JSON.stringify(keyword.priceStats));
    check("EUR rate read from the page", eurRate() !== 117.5 && eurRate() > 100, String(eurRate()));
    check("live categories captured", (getLiveCategories()?.length ?? 0) > 50, String(getLiveCategories()?.length));
    check("live locations captured", (getLiveLocations()?.length ?? 0) > 200, String(getLiveLocations()?.length));
    check("first listing has a thumbnail", first?.thumbUrl?.startsWith("https://images.kupujemprodajem.com/") ?? false);

    const facets = await step("facets", () => getKeywordFacets("rtx 3090"));
    if (facets) {
      const sum = facets.reduce((s, f) => s + f.adCount, 0);
      check("facets for bare keywords", facets.length > 0 && sum > 0, `${facets.length} groups, ${sum} ads`);
    }
  }

  const group = await step("group search with price range", () => searchListings(base({
    query: "rtx 3090", categoryId: 10, groupId: 102, priceFrom: 300, priceTo: 1500, currency: "eur",
  })));
  if (group) {
    const eur = group.listings.filter((l) => l.currency === "eur" && l.price !== null);
    check("group search stays in the group", group.listings.every((l) => l.groupId === 102), `total ${group.total}`);
    check("EUR prices inside the range", eur.every((l) => (l.price ?? 0) >= 300 && (l.price ?? 0) <= 1500), `${eur.length} EUR ads`);
  }

  const defs = await step("car filter definitions", () => getFilterDefinitions({ categoryId: 2919, groupId: 2985 }));
  if (defs) {
    check("car filters present", defs.length >= 10 && defs.some((d) => d.code === "carModel" && d.options.length > 20), `${defs.length} filters`);
    const resolved = resolveAttributes(defs, { carManufactureYear: { from: 2015 }, carFuelType: "diesel", carKm: { to: 120000 } });
    check("car attributes resolve", resolved.errors.length === 0, resolved.applied.join("; ") || resolved.errors.join("; "));
    const cars = await step("car attribute search", () => searchListings(base({
      categoryId: 2919, groupId: 2985, sort: "newest", extraParams: resolved.params, postFilters: resolved.postFilters,
    })));
    if (cars) {
      const ok = cars.listings.every((l) => {
        const year = parseSrNumber(l.attributes.carManufactureYear ?? "");
        const km = parseSrNumber(l.attributes.carKm ?? "");
        return (year === null || year >= 2015) && (km === null || km <= 120000) && (l.attributes.carFuelType ?? "Dizel") === "Dizel";
      });
      check("car results match year, fuel and km", cars.listings.length > 0 && ok, `total ${cars.total}, kept ${cars.returned}, post-filtered ${cars.dropped.attributeMismatch}`);
    }
  }

  const pickId = keyword?.listings.find((l) => !l.promoted)?.id;
  if (pickId) {
    const results = await step("listings by id", () => getListings([pickId, 1]));
    const [found, missing] = results ?? [];
    if (found?.ok) {
      const l = found.listing;
      check("listing detail", l.description.length > 0 && l.seller.id > 0 && l.photos.length > 0 && l.validUntil !== null,
        `${l.photos.length} photos, seller reviews +${l.seller.reviewsPositive}`);
      check("no phone number fields", !/"(phone|ownerPhone|otherPhones)"/.test(JSON.stringify(l)));
    } else {
      check("listing detail", false, found ? `${found.reason}: ${found.message}` : "no result");
    }
    check("nonexistent id is not_found", missing !== undefined && !missing.ok && missing.reason === "not_found",
      missing && !missing.ok ? missing.message : "");
  }

  const cities = await step("real-estate cities", () => getRealEstateCities());
  if (cities) check("real-estate cities", cities.length > 100 && cities.some((c) => c.name === "Beograd"), `${cities.length} cities`);

  // Plan items marked unverified: report how KP treats them.
  const browse = (o: Partial<SearchRequest>) => base({ categoryId: 10, groupId: 102, sort: "newest", ...o });
  const all = keyword?.total ?? null;
  const withPhoto = await totalOf(base({ query: "rtx 3090", only: ["with_photo"] }));
  info("hasPhoto=yes", `${withPhoto} of ${all} ads`);
  const today = await totalOf(browse({ period: "today" }));
  const threeDays = await totalOf(browse({ period: "3day" }));
  const week = await totalOf(browse({ period: "7day" }));
  info("period today / 3day / 7day (GPUs)", `${today} / ${threeDays} / ${week}`);
  check("period totals grow with the window", today !== null && threeDays !== null && week !== null && today <= threeDays && threeDays <= week);
  const pickup = await totalOf(base({ query: "rtx 3090", extraParams: [["deliveryMethod", "localPickup"]] }));
  info("deliveryMethod=localPickup", `${pickup} of ${all} ads`);
}

function textOf(result: unknown): string {
  if (!isRecord(result) || !Array.isArray(result.content)) return "";
  return result.content.map((c) => (isRecord(c) && typeof c.text === "string" ? c.text : "")).join("\n");
}

async function remoteSmoke(url: string): Promise<void> {
  const client = new Client({ name: "kp-mcp-smoke", version: "1.0.0" });
  await client.connect(new StreamableHTTPClientTransport(new URL(url)));
  const tools = await client.listTools();
  const names = tools.tools.map((t) => t.name).sort();
  check("tools/list", ["get_kp_filters", "get_kp_listings", "kp_load_images", "list_kp_categories", "search_kp", "show_kp_listings"]
    .every((n) => names.includes(n)), names.join(", "));
  const search = await client.callTool({ name: "search_kp", arguments: { query: "rtx 3090", limit: 5 } });
  const searchText = textOf(search);
  check("search_kp", search.isError !== true && /#\d{6,}/.test(searchText), `${searchText.length} chars`);
  check("search_kp carries no image data", !JSON.stringify(search).includes("data:image"));
  const id = searchText.match(/#(\d{6,})/)?.[1];
  if (id) {
    const show = await client.callTool({ name: "show_kp_listings", arguments: { listings: [{ id: Number(id) }] } });
    check("show_kp_listings", show.isError !== true, `${JSON.stringify(show).length} chars`);
  }
  await client.close();
}

async function main(): Promise<void> {
  const urlFlag = process.argv.indexOf("--url");
  const remote = urlFlag >= 0 ? process.argv[urlFlag + 1] : undefined;
  if (remote) await remoteSmoke(remote);
  else await localSmoke();
  console.log(failures === 0 ? "\nsmoke passed" : `\nsmoke FAILED: ${failures} check(s)`);
  process.exitCode = failures === 0 ? 0 : 1;
}

void main();
