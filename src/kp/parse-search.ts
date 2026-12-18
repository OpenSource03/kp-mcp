import type { ConditionId, Currency, GroupFacet, ListingCore, SearchListing } from "../types.js";
import { toEur } from "./currency.js";
import { arr, bool, isRecord, num, rec, str, toAdKind, type UnknownRecord } from "./nextdata.js";
import { flattenAttributes } from "./parse-attributes.js";
import { collapseWhitespace, parseSrNumber } from "./text.js";
import { absoluteUrl } from "./urls.js";

const CONDITIONS: readonly ConditionId[] = ["new", "as-new", "used", "damaged"];
const IMAGE_ORIGIN = "https://images.kupujemprodajem.com/";

function toCondition(value: unknown): ConditionId | null {
  return CONDITIONS.find((c) => c === value) ?? null;
}

function toCurrency(value: unknown): Currency | null {
  return value === "eur" || value === "rsd" ? value : null;
}

/** "2026-12-17 00:02:06" -> "2026-12-17T00:02:06" (Europe/Belgrade wall time, as KP prints it). */
function toIsoWallTime(value: string): string {
  return value.trim().replace(" ", "T");
}

/** A usable image URL, rejecting KP's malformed "https://images.kupujemprodajem.comundefined". */
export function cleanImageUrl(value: unknown): string | null {
  const url = str(value);
  return url.startsWith(IMAGE_ORIGIN) && !/(undefined|null)$/.test(url) ? url : null;
}

/**
 * Problem with an ad record, or null when it is a real listing: numeric id (equal to
 * `expectedId` when given), a non-empty name and an adUrl that ends in /oglas/<id>.
 * KP's degraded pages carry records that fail this.
 */
export function adRecordProblem(ad: unknown, expectedId?: number): string | null {
  if (!isRecord(ad)) return "record is not an object";
  const id = num(ad.id);
  if (id <= 0) return "record has no id";
  if (expectedId !== undefined && id !== expectedId) return `record id ${id} differs from the requested ${expectedId}`;
  if (!collapseWhitespace(str(ad.name))) return "record has no name";
  if (!new RegExp(`/oglas/${id}(?:[/?#]|$)`).test(str(ad.adUrl))) return "record has no adUrl for its id";
  return null;
}

/**
 * Fields shared by search results and listing pages. Call only on records that pass
 * `adRecordProblem`: the URL comes from KP's adUrl and is never invented. `row` is the raw search row
 * (lastSearchResult.ads[i]) when available: it has the exact numeric view count.
 * Dead fields (carMakeYear, carKm, userActiveAdCount, image on listing pages) are never read.
 */
export function parseCore(ad: UnknownRecord, row: UnknownRecord = {}): ListingCore {
  const id = num(ad.id);
  const priceText = collapseWhitespace(str(ad.priceText));
  const currency = toCurrency(ad.currencyAcronym);
  const priceNumber = num(ad.priceNumber);
  const price = priceNumber > 0 && /\d/.test(priceText) && currency ? priceNumber : null;
  const rowViews = row.view_count;
  const views = typeof rowViews === "number" && Number.isFinite(rowViews)
    ? rowViews
    : parseSrNumber(str(ad.viewCount)) ?? 0;
  const postfix = collapseWhitespace(str(ad.pricePostfix));
  return {
    id,
    url: absoluteUrl(str(ad.adUrl)),
    title: collapseWhitespace(str(ad.name)),
    price,
    currency: price === null ? null : currency,
    priceText,
    priceEur: price !== null && currency ? toEur(price, currency) : null,
    priceFixed: bool(ad.isPriceFixed),
    exchange: bool(ad.isExchange),
    type: ad.type === "buy" ? "buy" : "sell",
    kind: toAdKind(ad.adKind),
    condition: toCondition(ad.conditionId),
    location: collapseWhitespace(str(ad.location)),
    posted: toIsoWallTime(str(ad.postedRaw) || str(row.posted)),
    renewed: bool(ad.isRenewed) || bool(row.is_renewed),
    views,
    favorites: num(ad.favoriteCount),
    categoryId: num(ad.categoryId),
    categoryName: str(ad.categoryName),
    groupId: num(ad.groupId),
    groupName: str(ad.groupName),
    sellerId: num(ad.userId) || num(row.user_id),
    promoted: bool(ad.isTop) || bool(ad.isPriority) || bool(ad.isTopSearch),
    shop: bool(ad.kpizlog),
    immediate: bool(ad.isImmediateAvailable),
    pricePerUnit: postfix || null,
    attributes: flattenAttributes(ad.adAttributes),
  };
}

export interface SearchPageMeta {
  total: number;
  pages: number;
  page: number;
  capped: boolean;
  searchUrl: string | null;      // absolute, from lastSearchResult.searchUrl
}

export interface ParsedSearchPage {
  meta: SearchPageMeta;
  listings: SearchListing[];
  incomplete: number;            // entries skipped for a missing id, name or adUrl
  facets: GroupFacet[] | null;   // null when KP sent none (any filter besides keywords)
}

/**
 * Why a search page looks degraded, or null when it is usable. A missing `byId` is KP's
 * stripped shell; an empty `byId` is a real zero only when `total` agrees or the requested
 * page lies past the end; more than half the entries without id, name or adUrl means KP sent placeholders.
 */
export function searchPageProblem(state: UnknownRecord, requestedPage = 1): string | null {
  const search = rec(state.search);
  if (!isRecord(search.byId)) return "search.byId missing";
  const entries = Object.values(search.byId);
  const total = num(search.total);
  // KP sets isError on every zero-result search, so it only signals trouble when ads came with it.
  if (search.isError === true && (entries.length > 0 || total > 0)) return "search.isError is true on a non-empty page";
  const pastEnd = requestedPage > 1 && requestedPage > num(search.pages);
  if (entries.length === 0 && total > 0 && !pastEnd) return `search.byId empty while total is ${total}`;
  const incomplete = entries.filter((ad) => adRecordProblem(ad) !== null).length;
  if (incomplete * 2 > entries.length) return `${incomplete} of ${entries.length} entries lack id, name or adUrl`;
  return null;
}

export function isSearchComplete(state: UnknownRecord): boolean {
  return searchPageProblem(state) === null;
}

export function parseFacets(value: unknown): GroupFacet[] | null {
  if (!Array.isArray(value)) return null;
  return value.flatMap((raw) => {
    const f = rec(raw);
    const groupId = num(f.groupId);
    if (groupId <= 0) return [];
    return [{
      categoryId: num(f.categoryId),
      categoryName: str(f.categoryName),
      groupId,
      groupName: str(f.groupName),
      adCount: num(f.adCount),
    }];
  });
}

export function parseSearchState(state: UnknownRecord): ParsedSearchPage {
  const search = rec(state.search);
  const byId = rec(search.byId);
  const lastResult = rec(search.lastSearchResult);
  const rows = new Map<number, UnknownRecord>();
  for (const raw of arr(lastResult.ads)) {
    const row = rec(raw);
    const id = num(row.ad_id);
    if (id > 0) rows.set(id, row);
  }
  const order = arr(search.adsIds).map((v) => str(v)).filter((v) => v.length > 0);
  const ids = order.length > 0 ? order : Object.keys(byId);
  const listings: SearchListing[] = [];
  let incomplete = 0;
  for (const key of ids) {
    const ad = byId[key];
    if (!isRecord(ad) || adRecordProblem(ad) !== null) {
      incomplete += 1;
      continue;
    }
    const core = parseCore(ad, rows.get(num(key)));
    listings.push({
      ...core,
      snippet: collapseWhitespace(str(ad.descriptionSnippetDecoded)),
      thumbUrl: cleanImageUrl(ad.smallImage),
    });
  }
  const searchUrl = str(lastResult.searchUrl);
  return {
    meta: {
      total: num(search.total),
      pages: num(search.pages),
      page: num(search.page) || 1,
      capped: bool(search.hasReachedLimit),
      searchUrl: searchUrl ? absoluteUrl(searchUrl) : null,
    },
    listings,
    incomplete,
    facets: parseFacets(search.groupAdCountByKeywords),
  };
}
