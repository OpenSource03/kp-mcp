import type { GroupFacet, PriceStats, SearchListing, SearchOutput, SearchResultSet, SortOrder } from "../types.js";
import { eurRateLine, fmtLocation, fmtNum, postedLabel, priceSegment, titleTags } from "./listing-text.js";

/** What the handler resolved, for the header lines. */
export interface SearchTextContext {
  scope: string | null;          // "group Grafičke kartice (102)" or "category Automobili (2919)"
  scopeKind: "group" | "category" | null;
  adTypeLabel: string;           // "sell ads"
  sortLabel: string;             // "sort relevance"
  sort: SortOrder;
  otherFilters: string[];        // everything else from appliedFilters
  attributeLabels?: Record<string, string>;  // code -> filter label, to name bare numbers
}

const SNIPPET_MAX = 200;
const FILTER_LIST_MAX = 12;

export function renderSearch(out: SearchOutput, ctx: SearchTextContext): string {
  const sections: string[] = [];
  if (out.warnings && out.warnings.length > 0) sections.push(out.warnings.map((w) => "Note: " + w).join("\n"));
  for (const set of out.results) sections.push(renderResultSet(set, out.eurRate, ctx));

  const footer: string[] = [];
  const queries = out.results.map((r) => r.query).filter((q): q is string => q !== null);
  if (out.facets && out.facets.length > 0 && ctx.scopeKind !== "group") footer.push(facetsLine(out.facets, queries, ctx));
  if (ctx.scopeKind !== null && out.availableFilters) footer.push(filtersLine(out.availableFilters, ctx.scopeKind));
  for (const set of out.results) {
    footer.push(out.results.length > 1 ? `On KP "${set.query ?? ""}": ${set.searchUrl}` : `On KP: ${set.searchUrl}`);
  }
  sections.push(footer.join("\n"));
  return sections.join("\n\n");
}

function renderResultSet(set: SearchResultSet, rate: number, ctx: SearchTextContext): string {
  const head = [set.query === null ? "KP browse" : `KP search "${set.query}"`];
  if (ctx.scope) head.push(ctx.scope);
  head.push(ctx.adTypeLabel, ctx.sortLabel);
  const lines = [head.join(" | ")];
  if (ctx.otherFilters.length > 0) lines.push("Filters: " + ctx.otherFilters.join(" | "));

  if (set.total === 0) {
    lines.push("0 results.");
    lines.push("Try: remove a word, set searchDescriptions, or drop groupId.");
    return lines.join("\n");
  }

  const counts = [set.totalCapped ? `${fmtNum(set.total)}+ total (KP caps the count)` : `${fmtNum(set.total)} total`];
  counts.push(pagesLabel(set));
  counts.push(`showing ${set.returned}`);
  const dropped = droppedLabel(set.dropped);
  if (dropped) counts.push("dropped: " + dropped);
  counts.push(set.nextPage === null ? "last page" : `next page: ${set.nextPage}`);
  lines.push(counts.join(" | "));

  const stats = set.priceStats;
  const statsText = stats ? `${statsLabel(set, stats, ctx.sort)}: ${statsValues(stats)}` : "No priced sell ads to summarise";
  lines.push(`${statsText} | ${eurRateLine(rate)}`);

  if (set.listings.length > 0) lines.push("", set.listings.map((l, i) => renderListingLine(l, i + 1, ctx.attributeLabels ?? {})).join("\n"));
  return lines.join("\n");
}

function eur(n: number): string {
  return fmtNum(Math.round(n));
}

function statsValues(s: PriceStats): string {
  return `min ${eur(s.min)}, p25 ${eur(s.p25)}, median ${eur(s.median)}, p75 ${eur(s.p75)}, max ${eur(s.max)}`;
}

/** Stats cover only the fetched ads; say so when they are not the whole result set. */
function statsLabel(set: SearchResultSet, s: PriceStats, sort: SortOrder): string {
  if (sort === "price_asc" || sort === "price_desc") {
    const order = sort === "price_asc" ? "cheapest" : "most expensive";
    return `Prices in EUR of the ${s.count} fetched ads (${order} first, not the whole market)`;
  }
  if (set.pagesFetched.length < set.kpPages) {
    return `Prices in EUR of the ${s.count} fetched ads (${pagesLabel(set)}, a sample, not the whole market)`;
  }
  return `Prices in EUR (n=${s.count})`;
}

function pagesLabel(set: SearchResultSet): string {
  const first = set.pagesFetched[0];
  const last = set.pagesFetched[set.pagesFetched.length - 1];
  if (first === undefined || last === undefined) return `${set.kpPages} KP pages`;
  return first === last ? `KP page ${first} of ${set.kpPages}` : `KP pages ${first}-${last} of ${set.kpPages}`;
}

function droppedLabel(d: SearchResultSet["dropped"]): string {
  const parts: string[] = [];
  if (d.duplicates) parts.push(`${d.duplicates} duplicates`);
  if (d.excluded) parts.push(`${d.excluded} excluded`);
  if (d.promoted) parts.push(`${d.promoted} promoted`);
  if (d.attributeMismatch) parts.push(`${d.attributeMismatch} outside the attribute range`);
  if (d.incomplete) parts.push(`${d.incomplete} incomplete`);
  return parts.join(", ");
}

/** Labels for attribute codes KP puts on search results, used when the scope's filters do not name them. */
const ATTRIBUTE_LABELS: Record<string, string> = {
  carManufactureYear: "Godište", carKm: "Kilometraža", carPowerHp: "Snaga", carCc: "Kubikaža",
  carBodyType: "Karoserija", carFuelType: "Gorivo", carGearbox: "Menjač",
  realEstateArea: "Površina", realEstateApartmentNumberOfRooms: "Broj soba", realEstateFloorInfo: "Sprat",
};

/** Unknown code: drop the domain prefix and split camelCase ("realEstateHeatingType" -> "heating type"). */
function humanizeCode(code: string): string {
  return code.replace(/^(car|realEstate)(?=[A-Z])/, "").replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase();
}

/** "56.000 km" and "Dizel" explain themselves; "2021" or "3.0" get a label, never a raw code. */
function attributeText(code: string, value: string, labels: Record<string, string>): string {
  if (/\p{L}/u.test(value)) return value;
  return `${labels[code] ?? ATTRIBUTE_LABELS[code] ?? humanizeCode(code)} ${value}`;
}

function renderListingLine(l: SearchListing, n: number, labels: Record<string, string>): string {
  const lines = [`${n}. #${l.id} ${titleTags(l)}${l.title}`];
  const info = [priceSegment(l)];
  if (l.condition) info.push(l.condition);
  if (l.location) info.push(fmtLocation(l.location));
  info.push(l.renewed ? postedLabel(l) : postedLabel(l).replace(/^posted /, ""));
  info.push(`${fmtNum(l.views)} views, ${fmtNum(l.favorites)} saved`);
  info.push(`seller ${l.sellerId}`);
  if (l.shop) info.push("shop");
  info.push(...Object.entries(l.attributes).filter(([, v]) => v).map(([code, v]) => attributeText(code, v, labels)));
  if (l.lowPrice) info.push("[LOW PRICE]");
  if (l.duplicates) info.push(`+${l.duplicates} similar from this seller`);
  lines.push("   " + info.join(" | "));
  if (l.snippet) lines.push(`   "${l.snippet.length > SNIPPET_MAX ? l.snippet.slice(0, SNIPPET_MAX).trimEnd() + "..." : l.snippet}"`);
  lines.push("   " + l.url);
  return lines.join("\n");
}

function facetsLine(facets: GroupFacet[], queries: string[], ctx: SearchTextContext): string {
  const label = queries.map((q) => `"${q}"`).join(", ");
  const scope = ctx.scopeKind === "category" ? "all ads in this category, no other filters" : "all ads, no filters";
  const items = facets.map((f, i) => `${fmtLocation(f.groupName)} ${fmtNum(f.adCount)} (${i === 0 ? "groupId " : ""}${f.groupId})`);
  return `Groups for ${label} (${scope}): ${items.join(" | ")}`;
}

function filtersLine(filters: NonNullable<SearchOutput["availableFilters"]>, kind: "group" | "category"): string {
  if (filters.length === 0) return `Filters for this ${kind}: none.`;
  const shown = filters.slice(0, FILTER_LIST_MAX).map((f) => {
    const sample = f.sample.length > 0 ? ": " + f.sample.join(", ") : "";
    return `${f.code} (${f.label})${sample}`;
  });
  const more = filters.length > FILTER_LIST_MAX ? ` | +${filters.length - FILTER_LIST_MAX} more` : "";
  return `Filters for this ${kind}: ${shown.join(" | ")}${more}. All options: get_kp_filters.`;
}
