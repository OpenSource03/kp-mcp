import type { SearchRequest, SortOrder } from "../types.js";
import { categoryIdForGroup } from "../taxonomy/categories.js";

export const KP_ORIGIN = "https://www.kupujemprodajem.com";

/** Radii KP accepts for `locationRadius`, in km. */
export const RADIUS_STEPS = [10, 25, 50, 75, 100, 150, 200, 250] as const;

/** Snap up to the next radius KP accepts; anything above the largest becomes 250. */
export function snapRadiusKm(km: number): number {
  for (const step of RADIUS_STEPS) {
    if (km <= step) return step;
  }
  return RADIUS_STEPS[RADIUS_STEPS.length - 1] ?? 250;
}

export function absoluteUrl(pathOrUrl: string): string {
  if (!pathOrUrl) return "";
  if (/^https?:\/\//.test(pathOrUrl)) return pathOrUrl;
  return new URL(pathOrUrl, KP_ORIGIN).toString();
}

/** Any slug resolves by id: KP answers 301 to the canonical listing URL. */
export function listingUrl(id: number): string {
  return `${KP_ORIGIN}/a/b/c/oglas/${id}`;
}

export function sellerAdsUrl(sellerId: number): string {
  return `${KP_ORIGIN}/pretraga?userId=${sellerId}`;
}

/** `only` values of search_kp and the KP parameter each one sets. */
export const ONLY_PARAMS: Record<string, [string, string]> = {
  with_price: ["hasPrice", "yes"],
  with_photo: ["hasPhoto", "yes"],
  available_now: ["immediateAvailable", "yes"],
  courier_delivery: ["deliveryMethod", "courierDelivery"],
  exchange_possible: ["exchange", "yes"],
};

const ORDER_PARAM: Record<SortOrder, string | null> = {
  relevance: null,
  price_asc: "price",
  price_desc: "price desc",
  newest: "posted desc",
  most_viewed: "view_count desc",
};

/** `keywords` value: the query plus a minus-prefixed word per exclusion (KP excludes those). */
export function keywordsParam(query: string, exclude: string[] = []): string {
  const parts = [query.trim()];
  const present = new Set(query.toLowerCase().split(/\s+/));
  for (const word of exclude) {
    const clean = word.trim().replace(/^-+/, "").replace(/\s+/g, " ");
    if (!clean || clean.includes(" ")) continue;
    const token = `-${clean}`;
    if (!present.has(token.toLowerCase())) parts.push(token);
  }
  return parts.join(" ");
}

export type SearchUrlParams = Partial<Omit<SearchRequest, "postFilters" | "limit" | "pages" | "excludePromoted">>;

/**
 * KP search URL. Parameter order is fixed so equal searches share cache keys, and
 * page 1 is omitted so a bare keyword search is exactly `/pretraga?keywords=...`.
 */
export function buildSearchUrl(params: SearchUrlParams, page: number = params.page ?? 1): string {
  const url = new URL("/pretraga", KP_ORIGIN);
  const q = url.searchParams;
  const query = params.query?.trim();
  if (query) {
    q.set("keywords", keywordsParam(query, params.exclude));
    if (params.searchDescriptions) q.set("keywordsScope", "description");
  }
  let categoryId = params.categoryId;
  if (params.groupId !== undefined && categoryId === undefined) {
    categoryId = categoryIdForGroup(params.groupId);
  }
  if (categoryId !== undefined) q.set("categoryId", String(categoryId));
  if (params.groupId !== undefined) q.set("groupId", String(params.groupId));
  if (params.priceFrom !== undefined) q.set("priceFrom", String(params.priceFrom));
  if (params.priceTo !== undefined) q.set("priceTo", String(params.priceTo));
  if (params.priceFrom !== undefined || params.priceTo !== undefined) q.set("currency", params.currency ?? "eur");
  if (params.condition && params.condition.length > 0) q.set("condition", params.condition.join(","));
  if (params.locationId !== undefined) {
    q.set("locationId", String(params.locationId));
    if (params.radiusKm !== undefined) q.set("locationRadius", String(snapRadiusKm(params.radiusKm)));
  }
  for (const [key, value] of params.extraParams ?? []) q.append(key, value);
  if (params.sellerId !== undefined) q.set("userId", String(params.sellerId));
  if (params.adType === "sell" || params.adType === "buy") q.set("type", params.adType);
  if (params.period) q.set("period", params.period);
  for (const flag of params.only ?? []) {
    const pair = ONLY_PARAMS[flag];
    if (pair) q.set(pair[0], pair[1]);
  }
  const order = params.sort ? ORDER_PARAM[params.sort] : null;
  if (order) q.set("order", order);
  if (page > 1) q.set("page", String(page));
  return url.toString();
}
