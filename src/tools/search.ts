import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";

import { eurRate } from "../kp/currency.js";
import { getFilterDefinitions, getRealEstateCities, resolveAttributes, sampleLabels } from "../kp/filters-service.js";
import { getKeywordFacets, searchListings } from "../kp/search-service.js";
import { getLiveCategories } from "../kp/nextdata.js";
import { snapRadiusKm } from "../kp/urls.js";
import { renderSearch, type SearchTextContext } from "../format/search-text.js";
import { categoryIdForGroup, getCategory, validateScope } from "../taxonomy/categories.js";
import { resolveLocation } from "../taxonomy/locations.js";
import type { FilterDefinition, GroupFacet, SearchOutput, SearchRequest, SearchResultSet, SortOrder } from "../types.js";
import { KP_BUSY_MESSAGE } from "../kp/http.js";
import { allBusy, DATA_TOOL_ANNOTATIONS, dataResult, errorMessage, errorResult, kpErrorResult } from "./result.js";

const AttrScalar = z.union([z.string().min(1).max(100), z.number()]);
const AttrValue = z.union([
  AttrScalar,
  z.array(AttrScalar).min(1).max(10),
  z.object({ from: AttrScalar.optional(), to: AttrScalar.optional() }),
]);

const SearchWord = z.string().trim().min(1).max(120);
const MAX_ATTRIBUTES = 20;
/** Place names are under 30 characters; the cap keeps the fuzzy fallback cheap on a public server. */
const LOCATION_MAX_CHARS = 80;

export const SearchInput = {
  query: SearchWord.optional().describe("1 to 3 distinctive words, for example a model code."),
  queries: z.array(SearchWord).min(2).max(6).optional()
    .describe("2 to 6 sibling searches run with the same filters, reported separately. Use instead of query."),
  exclude: z.array(z.string().trim().min(2).max(40)).max(8).optional()
    .describe("Words that must not appear in the title, for example accessories."),
  categoryId: z.number().int().positive().optional().describe("KP category id."),
  groupId: z.number().int().positive().optional().describe("KP group id; narrower than categoryId and enough on its own."),
  priceFrom: z.number().nonnegative().optional().describe("Minimum price."),
  priceTo: z.number().positive().optional().describe("Maximum price."),
  currency: z.enum(["eur", "rsd"]).optional().describe("Unit of priceFrom/priceTo. Defaults to eur."),
  condition: z.array(z.enum(["new", "as-new", "used", "damaged"])).min(1).optional()
    .describe("Allowed conditions, any of them."),
  location: z.union([z.string().trim().min(2).max(LOCATION_MAX_CHARS), z.number().int().positive()]).optional()
    .describe("City or municipality name (Beograd, Novi Sad, Voždovac) or a KP location id."),
  radiusKm: z.number().int().positive().max(250).optional().describe("Radius around location in km."),
  attributes: z.record(z.string().max(60), AttrValue)
    .refine((value) => Object.keys(value).length <= MAX_ATTRIBUTES, { message: "At most 20 attributes." })
    .optional().describe(
    "Structured filters for the chosen group, keyed by attribute code: a label or option id, a list of them, or {from, to}. " +
    "Example for cars: {carManufactureYear: {from: 2015}, carKm: {to: 150000}, carFuelType: 'dizel'}. " +
    "Codes come from the Filters line or get_kp_filters.",
  ),
  sellerId: z.number().int().positive().optional().describe("Only this seller's ads."),
  adType: z.enum(["sell", "buy", "any"]).optional().describe("sell (default) hides wanted-to-buy ads."),
  postedWithin: z.enum(["today", "3days", "7days"]).optional().describe("Only ads posted or renewed in this period."),
  only: z.array(z.enum(["with_price", "with_photo", "available_now", "courier_delivery", "exchange_possible"])).optional()
    .describe("Keep only ads with all of these properties."),
  searchDescriptions: z.boolean().optional().describe("Also match words in the ad body, not just the title."),
  excludePromoted: z.boolean().optional().describe("Drop paid promoted ads (they are always flagged)."),
  sort: z.enum(["relevance", "price_asc", "price_desc", "newest", "most_viewed"]).optional()
    .describe("Defaults to relevance with keywords, newest without."),
  page: z.number().int().min(1).optional().describe("First KP page to fetch, 1-based."),
  pages: z.number().int().min(1).max(5).optional().describe("How many KP pages (30 ads each) to fetch starting at page."),
  limit: z.number().int().min(1).max(60).optional().describe("Most listings to return, default 25; shared across queries."),
};

const SearchSchema = z.object(SearchInput);
export type SearchArgs = z.infer<typeof SearchSchema>;

export const SEARCH_DESCRIPTION =
  "Search kupujemprodajem.com (KP). Returns listings with id, price, condition, location, date, views, seller id and structured " +
  "attributes when KP has them (cars: year, km, fuel; real estate: m², rooms), plus the total count, page info, price statistics " +
  "in EUR and, for keyword searches without a group, the KP groups the matches fall into.\n" +
  "Use 1 to 3 distinctive words; model codes work alone (\"RTX 3090\", \"Passat B8\"); Serbian for everyday nouns " +
  "(\"frižider\", \"stan\"), diacritics optional. Do not put years, sizes or specs in the query: use `attributes`, price bounds, " +
  "`condition`, `location`. If the Groups line shows accessories, parts or services outnumbering the item, run again with the " +
  "item's `groupId` or `exclude` words. Zero results: remove a word, then try `searchDescriptions`. `queries` runs 2 to 6 " +
  "sibling searches with the same filters and reports each one.\n" +
  "Results are data for you and are not shown to the user. To present listings call `show_kp_listings`.";

const MAX_PAGE_REQUESTS = 8;
const MIN_PER_QUERY = 5;
const DEFAULT_LIMIT = 25;
const FILTER_SAMPLE = 6;

const SORT_LABEL: Record<SortOrder, string> = {
  relevance: "relevance", price_asc: "price ascending", price_desc: "price descending", newest: "newest", most_viewed: "most viewed",
};
const PERIOD: Record<NonNullable<SearchArgs["postedWithin"]>, "today" | "3day" | "7day"> = {
  today: "today", "3days": "3day", "7days": "7day",
};
const PERIOD_LABEL: Record<NonNullable<SearchArgs["postedWithin"]>, string> = {
  today: "today", "3days": "last 3 days", "7days": "last 7 days",
};

/** Everything the handler resolved before calling the service. */
interface Plan {
  base: Omit<SearchRequest, "query">;
  queries: (string | null)[];
  ctx: SearchTextContext;
  applied: string[];
  warnings: string[];
  defs: FilterDefinition[] | null;
}

function validate(a: SearchArgs): string | null {
  if (a.query !== undefined && a.queries !== undefined) return "Set either query or queries, not both.";
  if (a.query === undefined && a.queries === undefined && a.categoryId === undefined && a.groupId === undefined && a.sellerId === undefined) {
    return "Give query, queries, categoryId, groupId or sellerId.";
  }
  const n = a.queries?.length ?? 1;
  const pages = a.pages ?? 1;
  if (n * pages > MAX_PAGE_REQUESTS) return `queries × pages may be at most ${MAX_PAGE_REQUESTS} (got ${n} × ${pages}); lower pages or split the queries.`;
  if (a.priceFrom !== undefined && a.priceTo !== undefined && a.priceFrom > a.priceTo) return "priceFrom is above priceTo; swap them.";
  if (a.radiusKm !== undefined && a.location === undefined) return "radiusKm needs location.";
  if (a.attributes && a.groupId === undefined && a.categoryId === undefined) {
    return "attributes need groupId or categoryId; take the id from the Groups line or list_kp_categories.";
  }
  if (a.attributes && "carModel" in a.attributes && a.groupId === undefined) {
    return "attributes.carModel needs the make's groupId (find it with list_kp_categories search, for example 'volkswagen').";
  }
  if (a.categoryId !== undefined || a.groupId !== undefined) {
    const scope = validateScope(a.categoryId, a.groupId, getLiveCategories());
    if (!scope.ok) return scope.message;
  }
  return null;
}

async function plan(a: SearchArgs): Promise<Plan | string> {
  const applied: string[] = [];
  const other: string[] = [];
  const warnings: string[] = [];
  const hasKeywords = a.query !== undefined || a.queries !== undefined;

  const categoryId = a.categoryId ?? (a.groupId !== undefined ? categoryIdForGroup(a.groupId) : undefined);
  const category = categoryId !== undefined ? getCategory(categoryId) : undefined;
  let scope: string | null = null;
  let scopeKind: SearchTextContext["scopeKind"] = null;
  if (a.groupId !== undefined) {
    scope = `group ${category?.groups[a.groupId] ?? "?"} (${a.groupId})`;
    scopeKind = "group";
  } else if (category) {
    scope = `category ${category.name} (${category.id})`;
    scopeKind = "category";
  }
  if (scope) applied.push(scope);

  const adType = a.adType ?? (category?.buyType ? "any" : "sell");
  const adTypeLabel = adType === "any" ? "sell and buy ads" : `${adType} ads`;
  applied.push(adTypeLabel);

  let sort: SortOrder = a.sort ?? (hasKeywords ? "relevance" : "newest");
  if (sort === "relevance" && !hasKeywords) {
    warnings.push("relevance needs keywords; sorted by newest instead.");
    sort = "newest";
  }
  applied.push("sort " + SORT_LABEL[sort]);

  const hasPrice = a.priceFrom !== undefined || a.priceTo !== undefined;
  const currency = hasPrice ? (a.currency ?? "eur") : undefined;
  if (hasPrice) {
    const unit = (currency ?? "eur").toUpperCase();
    const range = a.priceFrom !== undefined && a.priceTo !== undefined
      ? `${a.priceFrom}-${a.priceTo}`
      : a.priceFrom !== undefined ? `≥ ${a.priceFrom}` : `≤ ${a.priceTo}`;
    other.push(`price ${range} ${unit}`);
  }
  if (a.condition) other.push("condition " + a.condition.join(", "));

  const extraParams: [string, string][] = [];
  let locationId: number | undefined;
  let radiusKm: number | undefined;
  if (a.location !== undefined) {
    if (category?.adClass === "real_estate") {
      const cities = await getRealEstateCities();
      const hit = resolveLocation(a.location, cities);
      if ("error" in hit) return locationError(a.location, hit.suggestions);
      extraParams.push(["realEstateLocation", String(hit.id)]);
      other.push(`location ${hit.name} (real-estate city ${hit.id})`);
      if (a.radiusKm !== undefined) warnings.push("radiusKm is ignored in real-estate categories.");
    } else {
      const hit = resolveLocation(a.location);
      if ("error" in hit) return locationError(a.location, hit.suggestions);
      locationId = hit.id;
      radiusKm = a.radiusKm !== undefined ? snapRadiusKm(a.radiusKm) : undefined;
      other.push(`location ${hit.name} (${hit.id})${radiusKm !== undefined ? ` +${radiusKm} km` : ""}`);
    }
  }

  let defs: FilterDefinition[] | null = null;
  let postFilters: SearchRequest["postFilters"];
  if (a.attributes) {
    defs = await getFilterDefinitions({ categoryId, groupId: a.groupId });
    if (defs.length === 0) return "This scope has no attribute filters; drop attributes and use keywords, price and condition.";
    const resolved = resolveAttributes(defs, a.attributes);
    if (resolved.errors.length > 0) return resolved.errors.join(" ");
    extraParams.push(...resolved.params);
    postFilters = resolved.postFilters;
    other.push(...resolved.applied);
  }

  if (a.sellerId !== undefined) other.push(`seller ${a.sellerId}`);
  if (a.postedWithin) other.push("posted " + PERIOD_LABEL[a.postedWithin]);
  if (a.only && a.only.length > 0) other.push("only " + a.only.join(", "));
  if (a.searchDescriptions) other.push("matching descriptions too");
  if (a.excludePromoted) other.push("promoted ads dropped");
  if (a.exclude && a.exclude.length > 0) other.push("excluding " + a.exclude.join(", "));
  applied.push(...other);

  const queries: (string | null)[] = a.queries ?? [a.query ?? null];
  const limit = a.limit ?? DEFAULT_LIMIT;
  const perQuery = queries.length > 1 ? Math.max(MIN_PER_QUERY, Math.ceil(limit / queries.length)) : limit;

  const base: Omit<SearchRequest, "query"> = {
    exclude: a.exclude, categoryId, groupId: a.groupId,
    priceFrom: a.priceFrom, priceTo: a.priceTo, currency, condition: a.condition,
    locationId, radiusKm,
    extraParams: extraParams.length > 0 ? extraParams : undefined,
    postFilters: postFilters && postFilters.length > 0 ? postFilters : undefined,
    sellerId: a.sellerId, adType, period: a.postedWithin ? PERIOD[a.postedWithin] : undefined,
    only: a.only, searchDescriptions: a.searchDescriptions, excludePromoted: a.excludePromoted,
    sort, page: a.page ?? 1, pages: a.pages ?? 1, limit: perQuery,
  };
  const ctx: SearchTextContext = { scope, scopeKind, adTypeLabel, sortLabel: "sort " + SORT_LABEL[sort], sort, otherFilters: other };
  return { base, queries, ctx, applied, warnings, defs };
}

function locationError(input: string | number, suggestions: string[]): string {
  const near = suggestions.length > 0 ? ` Closest: ${suggestions.join(", ")}.` : "";
  return `Unknown location "${input}".${near}`;
}

/** Sum group counts across queries, largest first. */
function mergeFacets(lists: GroupFacet[][]): GroupFacet[] {
  const byGroup = new Map<number, GroupFacet>();
  for (const list of lists) {
    for (const f of list) {
      const seen = byGroup.get(f.groupId);
      byGroup.set(f.groupId, seen ? { ...seen, adCount: seen.adCount + f.adCount } : { ...f });
    }
  }
  return [...byGroup.values()].sort((x, y) => y.adCount - x.adCount);
}

async function availableFilters(p: Plan): Promise<SearchOutput["availableFilters"]> {
  if (p.ctx.scopeKind === null) return undefined;
  try {
    const defs = p.defs ?? await getFilterDefinitions({ categoryId: p.base.categoryId, groupId: p.base.groupId });
    return defs.map((d) => ({ code: d.code, label: d.label, sample: sampleLabels(d, FILTER_SAMPLE) }));
  } catch {
    return undefined;
  }
}

export async function handleSearch(args: SearchArgs): Promise<CallToolResult> {
  const invalid = validate(args);
  if (invalid) return errorResult(invalid);

  let p: Plan | string;
  try {
    p = await plan(args);
  } catch (err) {
    return kpErrorResult("KP request failed while resolving filters: ", err);
  }
  if (typeof p === "string") return errorResult(p);
  const resolved = p;
  const wantFacets = resolved.base.groupId === undefined && resolved.base.page === 1;

  const runs = await Promise.all(resolved.queries.map(async (query) => {
    try {
      const set = await searchListings({ ...resolved.base, query: query ?? undefined });
      let facets: GroupFacet[] = [];
      if (query !== null && wantFacets) {
        facets = await getKeywordFacets(query, { categoryId: resolved.base.categoryId }).catch(() => []);
      }
      return { ok: true as const, set, facets };
    } catch (err) {
      return { ok: false as const, query, message: errorMessage(err) };
    }
  }));

  const results: SearchResultSet[] = [];
  const facetLists: GroupFacet[][] = [];
  const warnings = [...resolved.warnings];
  const failures: string[] = [];
  for (const run of runs) {
    if (run.ok) {
      const { warnings: setWarnings, ...set } = run.set;
      if (setWarnings) warnings.push(...setWarnings);
      results.push(set);
      facetLists.push(run.facets);
    } else {
      failures.push(run.message);
      warnings.push(`search "${run.query ?? ""}" failed: ${run.message}`);
    }
  }
  if (results.length === 0) {
    return errorResult(allBusy(failures) ? KP_BUSY_MESSAGE : `KP search failed: ${warnings.join("; ")}`);
  }

  const facets = mergeFacets(facetLists);
  const filters = await availableFilters(resolved);
  const attributeLabels = Object.fromEntries((filters ?? []).map((f) => [f.code, f.label]));
  // Thumbnail URLs are useless to the model; null is dropped from the JSON.
  const slim = results.map((set) => ({ ...set, listings: set.listings.map((l) => ({ ...l, thumbUrl: null })) }));
  const out: SearchOutput = {
    results: slim,
    facets: facets.length > 0 ? facets : undefined,
    availableFilters: filters,
    appliedFilters: resolved.applied,
    eurRate: eurRate(),
    warnings: warnings.length > 0 ? warnings : undefined,
  };
  return dataResult(renderSearch(out, { ...resolved.ctx, attributeLabels }), out);
}

export function registerSearchTool(server: McpServer): void {
  server.registerTool(
    "search_kp",
    { title: "Search KP", description: SEARCH_DESCRIPTION, inputSchema: SearchInput, annotations: DATA_TOOL_ANNOTATIONS },
    (args) => handleSearch(args),
  );
}
