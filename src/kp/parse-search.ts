import type { ConditionId, Currency, GroupFacet, ListingCore, SearchListing } from "../types.js";
import { toEur } from "./currency.js";
import { arr, bool, isRecord, num, rec, str, toAdKind, type UnknownRecord } from "./nextdata.js";
import { flattenAttributes } from "./parse-attributes.js";
import { collapseWhitespace, parseSrNumber } from "./text.js";
import { absoluteUrl, listingUrl } from "./urls.js";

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
 * Fields shared by search results and listing pages. `row` is the raw search row
 * (lastSearchResult.ads[i]) when available: it has the exact numeric view count.
 * Dead fields (carMakeYear, carKm, userActiveAdCount, image on listing pages) are never read.
 */
export function parseCore(ad: UnknownRecord, row: UnknownRecord = {}): ListingCore {
  const id = num(ad.id) || num(row.ad_id);
  const priceText = collapseWhitespace(str(ad.priceText));
  const currency = toCurrency(ad.currencyAcronym);
  const priceNumber = num(ad.priceNumber);
  const price = priceNumber > 0 && /\d/.test(priceText) && currency ? priceNumber : null;
  const rowViews = row.view_count;
  const views = typeof rowViews === "number" && Number.isFinite(rowViews)
    ? rowViews
    : parseSrNumber(str(ad.viewCount)) ?? 0;
  const adUrl = absoluteUrl(str(ad.adUrl));
  const postfix = collapseWhitespace(str(ad.pricePostfix));
  return {
    id,
    url: adUrl || listingUrl(id),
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
  facets: GroupFacet[] | null;   // null when KP sent none (any filter besides keywords)
}

/** Present-but-empty `search.byId` is a real zero-result search; a missing one is KP's stripped shell. */
export function isSearchComplete(state: UnknownRecord): boolean {
  return isRecord(rec(state.search).byId);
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
  for (const key of ids) {
    const ad = byId[key];
    if (!isRecord(ad)) continue;
    const core = parseCore(ad, rows.get(num(key)));
    if (core.id <= 0) continue;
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
    facets: parseFacets(search.groupAdCountByKeywords),
  };
}
