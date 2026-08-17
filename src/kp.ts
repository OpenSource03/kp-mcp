import {
  KpCondition,
  KpListing,
  KpProduct,
  KpSearchParams,
  KpUser,
} from "./types.js";
import { categoryIdForGroup } from "./categories.js";

const KP_ORIGIN = "https://www.kupujemprodajem.com";

const BROWSER_HEADERS: Record<string, string> = {
  "User-Agent":
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
  Accept:
    "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
  "Accept-Language": "en-US,en;q=0.7,sr;q=0.6",
  // Richer browser fingerprint — KP's anti-bot is more lenient on requests
  // that look like a real Chrome navigation.
  "Sec-Ch-Ua":
    '"Chromium";v="120", "Google Chrome";v="120", "Not?A_Brand";v="24"',
  "Sec-Ch-Ua-Mobile": "?0",
  "Sec-Ch-Ua-Platform": '"macOS"',
  "Sec-Fetch-Dest": "document",
  "Sec-Fetch-Mode": "navigate",
  "Sec-Fetch-Site": "none",
  "Sec-Fetch-User": "?1",
  "Upgrade-Insecure-Requests": "1",
};

/** Build a KP search URL from structured params. */
export function buildSearchUrl(params: KpSearchParams): string {
  const url = new URL("/pretraga", KP_ORIGIN);
  const q = url.searchParams;

  q.set("keywords", params.query);
  if (params.priceFrom !== undefined) q.set("priceFrom", String(params.priceFrom));
  if (params.priceTo !== undefined) q.set("priceTo", String(params.priceTo));
  if (params.currency) q.set("currency", params.currency);
  if (params.condition) {
    for (const c of params.condition) q.append("condition", c);
  }
  // KP's URL convention requires categoryId alongside groupId. If the caller
  // gave us a groupId without a categoryId, look up the parent and add it.
  let effectiveCategoryId = params.categoryId;
  if (params.groupId !== undefined && effectiveCategoryId === undefined) {
    effectiveCategoryId = categoryIdForGroup(params.groupId);
  }
  if (effectiveCategoryId !== undefined) q.set("categoryId", String(effectiveCategoryId));
  if (params.groupId !== undefined) q.set("groupId", String(params.groupId));
  if (params.orderBy) q.set("order", params.orderBy);
  if (params.page !== undefined) q.set("page", String(params.page));
  // KP defaults to title-only matching; "description" also searches body text.
  if (params.keywordsScope === "description") q.set("keywordsScope", "description");

  return url.toString();
}

/**
 * Process-wide cookie jar for kupujemprodajem.com.
 *
 * KP serves a *stripped* page (no `initialReduxState.search.byId`) on the very
 * first request from a fresh connection / datacenter IP, and only hydrates the
 * full server-rendered state once the request carries the `KUPUJEMPRODAJEM`
 * session cookie that the first response sets. From a residential IP this is
 * usually waived; from Railway's egress IP it bites every cold start.
 *
 * Keeping a shared jar across requests means:
 *   1. Once any user has triggered one search, every subsequent search reuses
 *      the warm cookie and gets full data on the first try.
 *   2. The retry below only kicks in for the very first cold call.
 */
const cookieJar = new Map<string, string>();
let cookieGeneration = 0;

function cookieHeader(): string {
  return Array.from(cookieJar.entries()).map(([k, v]) => `${k}=${v}`).join("; ");
}

function ingestSetCookie(headers: Headers): void {
  const getter = (headers as Headers & { getSetCookie?: () => string[] }).getSetCookie;
  const combined = headers.get("set-cookie");
  const all = typeof getter === "function"
    ? getter.call(headers)
    : combined
      ? combined.split(/,(?=\s*[^;,\s]+=)/)
      : [];
  for (const raw of all) {
    const [pair] = raw.split(";");
    if (!pair) continue;
    const eq = pair.indexOf("=");
    if (eq <= 0) continue;
    const name = pair.slice(0, eq).trim();
    const value = pair.slice(eq + 1).trim();
    if (value) cookieJar.set(name, value);
    else cookieJar.delete(name);
  }
}

/** Fetch HTML using browser-like headers + a shared KP cookie jar. */
export async function fetchHtml(url: string): Promise<string> {
  const generation = cookieGeneration;
  const headers: Record<string, string> = { ...BROWSER_HEADERS };
  const cookie = cookieHeader();
  if (cookie) headers["Cookie"] = cookie;
  const res = await fetch(url, { headers, redirect: "follow" });
  // Ignore cookies from requests that started before a session refresh.
  if (generation === cookieGeneration) ingestSetCookie(res.headers);
  if (!res.ok) {
    throw new Error(`KP fetch failed: ${res.status} ${res.statusText} for ${url}`);
  }
  return await res.text();
}

/**
 * The KP site is Next.js-rendered; the entire page state is embedded as JSON
 * inside `<script id="__NEXT_DATA__" type="application/json">…</script>`. A
 * regex match is used instead of JSDOM so this code stays runtime-agnostic
 * (Node, Workers, edge) and avoids a 3 MB DOM dependency.
 */
// Tolerant of extra attributes (KP injects a CSP `nonce` after `type`).
const NEXT_DATA_RE =
  /<script[^>]*\bid="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/;

interface UnknownRecord {
  [key: string]: unknown;
}

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseNextData(html: string): UnknownRecord {
  const match = html.match(NEXT_DATA_RE);
  if (!match || !match[1]) {
    throw new Error("__NEXT_DATA__ script not found in KP HTML response");
  }
  const parsed: unknown = JSON.parse(match[1]);
  if (!isRecord(parsed)) {
    throw new Error("__NEXT_DATA__ JSON is not an object");
  }
  return parsed;
}

function str(v: unknown): string {
  return typeof v === "string" ? v : "";
}

function num(v: unknown): number {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string") {
    const n = Number(v);
    if (Number.isFinite(n)) return n;
  }
  return 0;
}

function bool(v: unknown): boolean {
  return v === true;
}

/**
 * Listing photos come as `{ original, thumbnail }` objects on detail pages and
 * as raw URL strings on search pages. Normalize both to a plain string array
 * (preferring `original` > `thumbnail` > raw string).
 */
function photoArray(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  const out: string[] = [];
  for (const item of v) {
    if (typeof item === "string" && item) {
      out.push(item);
    } else if (isRecord(item)) {
      const original = typeof item.original === "string" ? item.original : "";
      const thumbnail = typeof item.thumbnail === "string" ? item.thumbnail : "";
      const url = original || thumbnail;
      if (url) out.push(url);
    }
  }
  return out;
}

/**
 * KP descriptions ship as fragmentary HTML (`<p>`, `<br>`, `<strong>`, …).
 * Render to clean plain text with paragraph/line breaks preserved — the live
 * site renders them this way too, and parsing arbitrary HTML inside the
 * widget iframe is a footgun. Drops everything else and decodes entities.
 */
function htmlToText(html: string): string {
  if (!html) return "";
  let s = html;
  // Block elements → double newline.
  s = s.replace(/<\/(p|div|li|h[1-6])>/gi, "\n\n");
  s = s.replace(/<(p|div|h[1-6])[^>]*>/gi, "");
  // Line breaks.
  s = s.replace(/<br\s*\/?\s*>/gi, "\n");
  // List items get a leading bullet before tags are stripped.
  s = s.replace(/<li[^>]*>/gi, "• ");
  // Strip every remaining tag.
  s = s.replace(/<\/?[a-zA-Z][^>]*>/g, "");
  // Decode common HTML entities.
  s = s
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, code) => String.fromCharCode(parseInt(code, 16)));
  // Collapse 3+ blank lines and trim.
  s = s.replace(/\n{3,}/g, "\n\n").trim();
  return s;
}

function pickUser(raw: unknown): KpUser {
  const u: UnknownRecord = isRecord(raw) ? raw : {};
  return {
    userId: str(u.userId),
    username: str(u.username),
    userLocation: str(u.userLocation),
    reviewsPositive: str(u.reviewsPositive),
    reviewsNegative: str(u.reviewsNegative),
    hasPhone: bool(u.hasPhone),
    phone: str(u.phone),
    userActiveAdCount: num(u.userActiveAdCount),
    hasUserVerifiedBankAccount: bool(u.hasUserVerifiedBankAccount),
    hasCompanyVerifiedBankAccount: bool(u.hasCompanyVerifiedBankAccount),
    companyPib: str(u.companyPib),
    companyMbr: str(u.companyMbr),
    created: str(u.created),
  };
}

function pickImage(raw: unknown): string {
  const url = str(raw);
  // Detail pages occasionally return a malformed concat (e.g.
  // "https://images.kupujemprodajem.comundefined"). Reject those.
  if (!url || url.endsWith("undefined") || url.endsWith("null")) return "";
  return url;
}

/**
 * Rewrite a full-size KP image URL to its 300×300 thumbnail variant.
 *
 *   .../oglasi/9/89/123993899/123993899_xyz.jpg
 *   →
 *   .../oglasi/9/89/123993899/tmb-300x300-123993899_xyz.jpg
 */
function thumbnailUrl(fullUrl: string): string {
  const slash = fullUrl.lastIndexOf("/");
  if (slash <= 0) return fullUrl;
  const dir = fullUrl.slice(0, slash + 1);
  const file = fullUrl.slice(slash + 1);
  if (file.startsWith("tmb-")) return fullUrl;
  return `${dir}tmb-300x300-${file}`;
}

/**
 * In-memory cache of image data URLs (per server lifetime). KP thumbnails are
 * 5–15 KB each, capped to ~200 KB total per typical search. Caching dedupes
 * repeated fetches when the same listing shows up across queries.
 */
const dataUrlCache = new Map<string, string>();
const MAX_DATA_URL_CACHE_ENTRIES = 600;
// Per-thumbnail cap. 25 KB raw → ~33 KB base64. With default limit=10 a search
// response stays under ~340 KB total; at limit=20 it stays under ~700 KB.
// claude.ai web's tool-result cap is ~1 MB-ish, so this leaves headroom.
const MAX_INLINE_BYTES = 25_000;
const INLINE_TIMEOUT_MS = 4_000;

function cacheDataUrl(url: string, value: string): void {
  if (!dataUrlCache.has(url) && dataUrlCache.size >= MAX_DATA_URL_CACHE_ENTRIES) {
    const oldest = dataUrlCache.keys().next().value;
    if (oldest !== undefined) dataUrlCache.delete(oldest);
  }
  dataUrlCache.set(url, value);
}

async function inlineImage(url: string): Promise<string> {
  if (!url) return "";
  const cached = dataUrlCache.get(url);
  if (cached !== undefined) return cached;

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), INLINE_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": BROWSER_HEADERS["User-Agent"] ?? "" },
      signal: ctrl.signal,
    });
    if (!res.ok) {
      cacheDataUrl(url, "");
      return "";
    }
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > MAX_INLINE_BYTES) {
      cacheDataUrl(url, "");
      return "";
    }
    const mime = res.headers.get("content-type") || "image/jpeg";
    const dataUrl = `data:${mime};base64,${buf.toString("base64")}`;
    cacheDataUrl(url, dataUrl);
    return dataUrl;
  } catch {
    return "";
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Rewrite every product/listing image URL to an inlined `data:` URL.
 *
 * claude.ai's web client enforces a strict iframe CSP (`img-src 'self' data:
 * blob:`) and ignores the MCP App spec's `csp.resourceDomains`. Inlining is
 * the only way images render there. Claude Desktop honors the allowlist and
 * doesn't strictly need this, but inlining everywhere keeps behavior uniform.
 */
export async function inlineProductImages<T extends { image: string }>(
  products: T[],
): Promise<void> {
  await Promise.all(
    products.map(async (p) => {
      if (!p.image) return;
      const dataUrl = await inlineImage(thumbnailUrl(p.image));
      if (dataUrl) p.image = dataUrl;
      else p.image = ""; // CSP would block the bare URL anyway — nuke it.
    }),
  );
}

async function inlineListingPhotos(listing: KpListing): Promise<void> {
  // Sample across the whole gallery so seller-taken photos at the end are not
  // hidden behind stock images, while keeping the MCP payload bounded.
  const maxPhotos = 10;
  const source = listing.photoUrls;
  const photoUrls = source.length <= maxPhotos
    ? source
    : Array.from({ length: maxPhotos }, (_, i) =>
      source[Math.round(i * (source.length - 1) / (maxPhotos - 1))]!,
    );
  const inlined = await Promise.all(photoUrls.map((url) => inlineImage(thumbnailUrl(url))));
  listing.photos = inlined.filter((u) => u.length > 0);
  if (listing.image) {
    const heroData = await inlineImage(thumbnailUrl(listing.image));
    listing.image = heroData;
  }
}

function pickProduct(raw: unknown, fallbackId?: string): KpProduct {
  const p: UnknownRecord = isRecord(raw) ? raw : {};
  const idValue = p.id !== undefined ? num(p.id) : num(fallbackId);
  return {
    id: idValue,
    name: str(p.name),
    adUrl: absUrl(str(p.adUrl)),
    priceText: str(p.priceText),
    priceNumber: num(p.priceNumber),
    currency: str(p.currency),
    location: str(p.location),
    image: pickImage(p.image),
    description: htmlToText(str(p.description)),
    categoryName: str(p.categoryName),
    categoryId: num(p.categoryId),
    groupName: str(p.groupName),
    groupId: num(p.groupId),
    posted: str(p.posted),
    postedDesc: str(p.postedDesc),
    viewCount: str(p.viewCount),
    favoriteCount: num(p.favoriteCount),
    condition: str(p.condition),
    isCar: bool(p.isCar),
    isJob: bool(p.isJob),
    isExchange: bool(p.isExchange),
    isPriceFixed: bool(p.isPriceFixed),
    user: pickUser(p.user),
  };
}

function pickListing(raw: unknown): KpListing {
  const base = pickProduct(raw);
  const p: UnknownRecord = isRecord(raw) ? raw : {};
  const photoUrls = photoArray(p.photos);
  return {
    ...base,
    photos: photoUrls,
    photoUrls,
    photoCount: photoUrls.length,
    carInformation: str(p.carInformation),
    carOptions: str(p.carOptions),
    carNotes: str(p.carNotes),
    carMakeYear: str(p.carMakeYear),
    carKm: str(p.carKm),
    carCc: str(p.carCc),
    carFuelType: str(p.carFuelType),
    carModelDesc: str(p.carModelDesc),
    isImmediateAvailable: bool(p.isImmediateAvailable),
    isLocalPickupAvailable: bool(p.isLocalPickupAvailable),
    isCourierDeliveryAvailable: bool(p.isCourierDeliveryAvailable),
    localPickupDetailedInfo: str(p.localPickupDetailedInfo),
    courierDeliveryDetailedInfo: str(p.courierDeliveryDetailedInfo),
    website: str(p.website),
    video: str(p.video),
  };
}

function absUrl(maybeRelative: string): string {
  if (!maybeRelative) return "";
  if (maybeRelative.startsWith("http://") || maybeRelative.startsWith("https://")) {
    return maybeRelative;
  }
  return new URL(maybeRelative, KP_ORIGIN).toString();
}

/**
 * Read the Redux store embedded in `__NEXT_DATA__`.
 *
 * KP renamed the slot from `initialState` to `initialReduxState` in a recent
 * site rev; both are checked so the parser keeps working if they roll it back.
 */
function getReduxState(nextData: UnknownRecord): UnknownRecord {
  const props = isRecord(nextData.props) ? nextData.props : {};
  for (const key of ["initialReduxState", "initialState"] as const) {
    const slot = props[key];
    if (isRecord(slot)) return slot;
  }
  return {};
}

/** Read search data while distinguishing a valid empty result from a stripped page. */
function getSearchPayload(nextData: UnknownRecord): {
  byId: UnknownRecord;
  adsIds: string[];
  complete: boolean;
} {
  const state = getReduxState(nextData);
  const search = isRecord(state.search) ? state.search : {};
  const byId = isRecord(search.byId) ? search.byId : {};
  const adsIds = Array.isArray(search.adsIds)
    ? search.adsIds.map((v) => String(v))
    : [];
  return {
    byId,
    adsIds,
    // Empty byId is a real zero-result search. Missing byId is KP's shell.
    complete: isRecord(search.byId),
  };
}

/** Single-ad pages put the ad in `state.ad.byId` keyed by its numeric id. */
function getAdDetail(nextData: UnknownRecord, url: string): unknown {
  const state = getReduxState(nextData);
  const ad = isRecord(state.ad) ? state.ad : {};
  const byId = isRecord(ad.byId) ? ad.byId : {};
  const entries = Object.entries(byId);

  // Prefer matching by the numeric id present in the URL (e.g. `/oglas/.../163873542`).
  const idFromUrl = url.match(/(\d{6,})(?:[\/?#]|$)/)?.[1];
  if (idFromUrl) {
    const direct = byId[idFromUrl];
    if (direct !== undefined) return direct;
  }
  if (entries.length === 1) return entries[0]?.[1];

  // Fallback: any other slice with a single byId entry (covers schema drift).
  for (const slice of Object.values(state)) {
    if (!isRecord(slice)) continue;
    const sliceById = isRecord(slice.byId) ? slice.byId : null;
    if (!sliceById) continue;
    const items = Object.values(sliceById);
    if (items.length === 1) return items[0];
  }
  return undefined;
}

async function fetchSearchOnce(searchUrl: string): Promise<{
  byId: UnknownRecord;
  adsIds: string[];
  complete: boolean;
}> {
  const html = await fetchHtml(searchUrl);
  const nextData = parseNextData(html);
  return getSearchPayload(nextData);
}

/**
 * On a cold container, KP often serves a stripped first page (no
 * `initialReduxState.search.byId`) until a session cookie is established.
 * Hit the homepage once to bootstrap that session before the first search.
 * Idempotent — does nothing once the jar has any cookie.
 */
let warmupPromise: Promise<void> | null = null;
async function ensureWarmedUp(): Promise<void> {
  if (cookieJar.size > 0) return;
  if (warmupPromise) return warmupPromise;
  warmupPromise = (async () => {
    try {
      await fetchHtml(KP_ORIGIN + "/");
    } catch {
      // best effort — if it fails, normal fetch path still tries
    } finally {
      // Allow re-warmup if jar was cleared (e.g. by retry path).
      warmupPromise = null;
    }
  })();
  return warmupPromise;
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

let refreshPromise: Promise<void> | null = null;
async function refreshSession(): Promise<void> {
  if (refreshPromise) return refreshPromise;
  refreshPromise = (async () => {
    cookieGeneration += 1;
    cookieJar.clear();
    await fetchHtml(KP_ORIGIN + "/");
  })().finally(() => {
    refreshPromise = null;
  });
  return refreshPromise;
}

type SearchPayload = Awaited<ReturnType<typeof fetchSearchOnce>>;
const SEARCH_CACHE_TTL_MS = 20_000;
const MAX_SEARCH_CACHE_ENTRIES = 100;
const searchCache = new Map<string, { expiresAt: number; payload: SearchPayload }>();
const searchInFlight = new Map<string, Promise<SearchPayload>>();

async function fetchSearch(searchUrl: string): Promise<SearchPayload> {
  const cached = searchCache.get(searchUrl);
  if (cached && cached.expiresAt > Date.now()) return cached.payload;
  if (cached) searchCache.delete(searchUrl);

  const existing = searchInFlight.get(searchUrl);
  if (existing) return existing;

  const request = (async () => {
    await ensureWarmedUp();
    let payload = await fetchSearchOnce(searchUrl);
    if (!payload.complete) {
      // A stripped response usually sets the cookie needed by the next call.
      await sleep(100);
      payload = await fetchSearchOnce(searchUrl);
    }
    if (!payload.complete) {
      // Refresh once, and only after two confirmed stripped responses.
      await refreshSession();
      payload = await fetchSearchOnce(searchUrl);
    }
    if (!payload.complete) {
      throw new Error("KP returned a stripped search page after session refresh");
    }
    const now = Date.now();
    for (const [url, entry] of searchCache) {
      if (entry.expiresAt <= now) searchCache.delete(url);
    }
    if (searchCache.size >= MAX_SEARCH_CACHE_ENTRIES) {
      const oldest = searchCache.keys().next().value;
      if (oldest !== undefined) searchCache.delete(oldest);
    }
    searchCache.set(searchUrl, {
      expiresAt: now + SEARCH_CACHE_TTL_MS,
      payload,
    });
    return payload;
  })().finally(() => {
    searchInFlight.delete(searchUrl);
  });
  searchInFlight.set(searchUrl, request);
  return request;
}

export interface SearchProductsOptions {
  limit?: number;
  inlineImages?: boolean;
}

export async function searchProducts(
  params: KpSearchParams,
  options: SearchProductsOptions = {},
): Promise<{
  products: KpProduct[];
  searchUrl: string;
  truncated: boolean;
}> {
  const searchUrl = buildSearchUrl(params);
  const { byId, adsIds } = await fetchSearch(searchUrl);

  // Walk adsIds for ordering; fall back to byId iteration only if KP omitted
  // the array (shouldn't happen but keep robust).
  const orderIds = adsIds.length > 0 ? adsIds : Object.keys(byId);
  const allProducts: KpProduct[] = [];
  for (const id of orderIds) {
    const raw = byId[id];
    if (raw !== undefined) allProducts.push(pickProduct(raw, id));
  }
  const products = options.limit === undefined
    ? allProducts
    : allProducts.slice(0, options.limit);
  if (options.inlineImages !== false) await inlineProductImages(products);
  return {
    products,
    searchUrl,
    truncated: products.length < allProducts.length,
  };
}

async function fetchAdNodeOnce(url: string): Promise<{
  adNode: unknown;
  complete: boolean;
}> {
  const html = await fetchHtml(url);
  const nextData = parseNextData(html);
  const state = getReduxState(nextData);
  const ad = isRecord(state.ad) ? state.ad : {};
  const adNode = getAdDetail(nextData, url);
  return {
    adNode,
    complete: adNode !== undefined || isRecord(ad.byId),
  };
}

export async function fetchListing(url: string): Promise<KpListing> {
  if (!url.includes("kupujemprodajem.com")) {
    throw new Error(
      `URL must be a kupujemprodajem.com listing; got: ${url}`,
    );
  }
  await ensureWarmedUp();
  let payload = await fetchAdNodeOnce(url);
  if (!payload.complete) {
    await sleep(100);
    payload = await fetchAdNodeOnce(url);
  }
  if (!payload.complete) {
    await refreshSession();
    payload = await fetchAdNodeOnce(url);
  }
  if (!payload.complete) {
    throw new Error("KP returned a stripped listing page after session refresh");
  }
  const { adNode } = payload;
  if (adNode === undefined) {
    throw new Error("Could not locate ad detail in __NEXT_DATA__");
  }
  const listing = pickListing(adNode);
  await inlineListingPhotos(listing);
  return listing;
}

/** Re-export for tool input validation. */
export const KP_CONDITIONS = ["new", "used", "as-new", "damaged"] as const satisfies readonly KpCondition[];
