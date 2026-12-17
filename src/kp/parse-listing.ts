import type { ListingDetail, Photo, Seller } from "../types.js";
import { arr, bool, isRecord, num, rec, str, type UnknownRecord } from "./nextdata.js";
import { parseFeatures, parseSpecs } from "./parse-attributes.js";
import { cleanImageUrl, parseCore } from "./parse-search.js";
import { collapseWhitespace, htmlToText, parseSrNumber } from "./text.js";
import { sellerAdsUrl } from "./urls.js";

const ABOUT_MAX_CHARS = 500;

export type ParsedListing =
  | { kind: "ok"; listing: ListingDetail }
  | { kind: "not_found"; message: string };

/** A hydrated listing page has `ad.byId` (empty on 404); KP's stripped shell has none. */
export function isListingComplete(state: UnknownRecord): boolean {
  return isRecord(rec(state.ad).byId);
}

/** "15.08.2021." -> "2021-08-15". */
function toIsoDate(value: string): string | null {
  const match = value.trim().match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})\.?$/);
  if (!match) return null;
  const [, d = "", m = "", y = ""] = match;
  return `${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`;
}

function parsePhotos(value: unknown): Photo[] {
  return arr(value).flatMap((raw) => {
    const p = rec(raw);
    const full = cleanImageUrl(p.fullscreen);
    const big = cleanImageUrl(p.original);
    const thumb = cleanImageUrl(p.thumbnail);
    if (!full && !big && !thumb) return [];
    const any = full ?? big ?? thumb ?? "";
    return [{ thumb: thumb ?? any, big: big ?? any, full: full ?? any }];
  });
}

// Phone numbers (user.phone, otherPhones, ownerPhone) are never read.
function parseSeller(ad: UnknownRecord, sellerId: number): Seller {
  const user = rec(ad.user);
  const id = sellerId || num(user.userId);
  const companyPib = str(user.companyPib).trim();
  const declaration = str(ad.declarationType);
  return {
    id,
    username: str(user.username),
    location: collapseWhitespace(str(user.userLocation)),
    memberSince: toIsoDate(str(user.created)),
    reviewsPositive: parseSrNumber(str(user.reviewsPositive)) ?? 0,
    reviewsNegative: parseSrNumber(str(user.reviewsNegative)) ?? 0,
    phoneVerified: bool(user.isPhoneVerified),
    bankVerified: bool(user.hasUserVerifiedBankAccount) || bool(user.hasCompanyVerifiedBankAccount),
    business: (declaration !== "" && declaration !== "person") || companyPib !== "",
    companyPib: companyPib || null,
    responseInfo: collapseWhitespace(str(user.messageResponseInfo)),
    about: htmlToText(str(user.infoBox)).slice(0, ABOUT_MAX_CHARS),
    adsUrl: sellerAdsUrl(id),
  };
}

/** Removed listings come back as HTTP 200 with an empty ad.byId; deletedAdInfo then names the old group. */
function deletedMessage(state: UnknownRecord): string {
  const info = rec(rec(state.ad).deletedAdInfo);
  const category = str(info.categoryName);
  const group = str(info.groupName);
  if (category) return `The listing was removed or expired (it was in ${category}${group ? ` > ${group}` : ""}).`;
  const code = str(rec(arr(info.errors)[0]).error_code);
  return code ? `KP reports the listing as unavailable (${code}).` : "The listing does not exist or was removed.";
}

/** Listing page state + HTTP status -> ListingDetail, or not_found. */
export function parseListingState(state: UnknownRecord, status: number, id: number): ParsedListing {
  if (status === 404) return { kind: "not_found", message: deletedMessage(state) };
  const byId = rec(rec(state.ad).byId);
  let raw = byId[String(id)];
  if (!isRecord(raw)) {
    const entries = Object.values(byId).filter(isRecord);
    raw = entries.length === 1 ? entries[0] : undefined;
  }
  if (!isRecord(raw)) return { kind: "not_found", message: deletedMessage(state) };
  if (bool(raw.isAdDeleted)) return { kind: "not_found", message: "The listing was deleted by its seller." };

  const core = parseCore(raw);
  const specs = parseSpecs(raw.adAttributes);
  const attributes: Record<string, string> = {};
  for (const spec of specs) attributes[spec.code] = spec.value;
  const validUntil = str(raw.adValidUntil).trim();
  return {
    kind: "ok",
    listing: {
      ...core,
      id: core.id || id,
      attributes,
      description: htmlToText(str(raw.description)),
      validUntil: validUntil || null,
      specs,
      features: parseFeatures(raw.adAttributes),
      delivery: {
        localPickup: bool(raw.isLocalPickupAvailable),
        courier: bool(raw.isCourierDeliveryAvailable),
      },
      photos: parsePhotos(raw.photos),
      seller: parseSeller(raw, core.sellerId),
    },
  };
}
