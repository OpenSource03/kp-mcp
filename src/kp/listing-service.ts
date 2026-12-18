import type { ListingDetail, ListingResult } from "../types.js";
import { TtlCache } from "./cache.js";
import { fetchKpState, KpDegradedError } from "./http.js";
import { listingPageProblem, parseListingState, type ParsedListing } from "./parse-listing.js";
import { listingUrl } from "./urls.js";

const MINUTE_MS = 60 * 1000;
const LISTING_TTL_MS = 10 * MINUTE_MS;
const NOT_FOUND_TTL_MS = 5 * MINUTE_MS;
const listingCache = new TtlCache<CachedListing>(LISTING_TTL_MS, 400);

const KP_HOST = "kupujemprodajem.com";
const LISTING_PATH_RE = /\/oglas\/(\d{5,})(?:[/?#]|$)/;

/**
 * Listing id from a number, a digit string or a KP listing URL. Only the id is used:
 * the server always builds the URL itself and never fetches a caller-supplied host.
 */
export function parseListingRef(ref: number | string): { id: number } | { error: string } {
  if (typeof ref === "number") {
    return Number.isSafeInteger(ref) && ref > 0 ? { id: ref } : { error: `"${ref}" is not a valid listing id.` };
  }
  const text = ref.trim();
  if (/^\d+$/.test(text)) {
    const id = Number(text);
    return Number.isSafeInteger(id) && id > 0 ? { id } : { error: `"${text}" is not a valid listing id.` };
  }
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return { error: `"${text}" is neither a listing id nor a KP listing URL.` };
  }
  const host = url.hostname.toLowerCase();
  if ((url.protocol !== "https:" && url.protocol !== "http:") || (host !== KP_HOST && !host.endsWith(`.${KP_HOST}`))) {
    return { error: `"${text}" is not a kupujemprodajem.com URL.` };
  }
  const match = url.pathname.match(LISTING_PATH_RE);
  const id = match?.[1] ? Number(match[1]) : NaN;
  if (!Number.isSafeInteger(id) || id <= 0) return { error: `"${text}" is not a KP listing URL (expected .../oglas/<id>).` };
  return { id };
}

/** Valid listings and explicit not-found pages are cached; a degraded page never is. */
type CachedListing = Exclude<ParsedListing, { kind: "degraded" }>;

function degradedMessage(id: number): string {
  return `KP returned an incomplete page for listing ${id}; this is usually temporary, try again in a minute.`;
}

async function loadListing(id: number): Promise<CachedListing> {
  return listingCache.getOrLoad(
    String(id),
    async () => {
      const page = await fetchKpState(listingUrl(id), listingPageProblem(id));
      const parsed = parseListingState(page.state, page.status, id);
      if (parsed.kind === "degraded") throw new KpDegradedError(degradedMessage(id), parsed.problem, page.status);
      return parsed;
    },
    (parsed) => (parsed.kind === "ok" ? LISTING_TTL_MS : NOT_FOUND_TTL_MS),
  );
}

/** A listing already in the cache, without a request (for callers that only want cached data). */
export function getCachedListing(id: number): ListingDetail | undefined {
  const parsed = listingCache.get(String(id));
  return parsed?.kind === "ok" ? parsed.listing : undefined;
}

/** Fetch listings by id or KP URL; result order matches `refs`. Failures are per item, never thrown. */
export async function getListings(refs: (number | string)[]): Promise<ListingResult[]> {
  return Promise.all(refs.map(async (rawRef): Promise<ListingResult> => {
    const ref = String(rawRef);
    const parsed = parseListingRef(rawRef);
    if ("error" in parsed) return { ok: false, ref, id: null, reason: "invalid_ref", message: parsed.error };
    try {
      const result = await loadListing(parsed.id);
      if (result.kind === "ok") return { ok: true, ref, listing: result.listing };
      return { ok: false, ref, id: parsed.id, reason: "not_found", message: result.message };
    } catch (error) {
      const message = error instanceof KpDegradedError
        ? degradedMessage(parsed.id)
        : error instanceof Error ? error.message : String(error);
      return { ok: false, ref, id: parsed.id, reason: "fetch_failed", message };
    }
  }));
}
