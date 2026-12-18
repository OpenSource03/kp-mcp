/** Shared contract for kp-mcp v2. Every module codes against these types. */

export type Currency = "eur" | "rsd";
export type ConditionId = "new" | "as-new" | "used" | "damaged";
export type AdType = "sell" | "buy";
export type AdKind = "goods" | "service" | "job";
export type SortOrder = "relevance" | "price_asc" | "price_desc" | "newest" | "most_viewed";

export interface ListingCore {
  id: number;
  url: string;                  // absolute canonical URL
  title: string;
  price: number | null;         // amount in `currency`; null for Kontakt, Dogovor, Kupujem, Besplatno
  currency: Currency | null;
  priceText: string;            // KP's own text: "1.200 €", "Kontakt", "Kupujem"
  priceEur: number | null;      // price normalised with KP's middle rate, 2 decimals
  priceFixed: boolean;
  exchange: boolean;            // seller accepts a swap
  type: AdType;
  kind: AdKind;
  condition: ConditionId | null;
  location: string;             // "Beograd | Voždovac"
  posted: string;               // postedRaw as "YYYY-MM-DDTHH:mm:ss" (Europe/Belgrade wall time)
  renewed: boolean;             // isRenewed: `posted` is then the last renewal, not the first posting
  views: number;
  favorites: number;
  categoryId: number; categoryName: string;
  groupId: number; groupName: string;
  sellerId: number;
  promoted: boolean;            // isTop || isPriority || isTopSearch
  shop: boolean;                // kpizlog: seller has a KP storefront
  immediate: boolean;           // isImmediateAvailable
  pricePerUnit: string | null;  // pricePostfix, e.g. "2.095 €/m²"
  attributes: Record<string, string>;   // adAttributes flattened: code -> values joined with ", "
}

export interface SearchListing extends ListingCore {
  snippet: string;              // descriptionSnippetDecoded, whitespace collapsed
  thumbUrl: string | null;      // smallImage
  lowPrice?: true;              // priceEur < 0.4 * median, only when the set has 8+ priced ads
  duplicates?: number;          // further ads with the same seller, folded title and price
}

export interface PriceStats { count: number; min: number; p25: number; median: number; p75: number; max: number; } // EUR
export interface GroupFacet { categoryId: number; categoryName: string; groupId: number; groupName: string; adCount: number; }

export interface SearchResultSet {
  query: string | null;
  searchUrl: string;            // absolute, from lastSearchResult.searchUrl of the first fetched page
  total: number; totalCapped: boolean;      // search.total, search.hasReachedLimit
  kpPages: number; pagesFetched: number[]; nextPage: number | null;
  returned: number;
  dropped: { promoted: number; excluded: number; duplicates: number; attributeMismatch: number; incomplete: number };
  priceStats: PriceStats | null;
  listings: SearchListing[];
  warnings?: string[];          // e.g. a verified zero while the keyword facets show matches
}

export interface SearchOutput {
  results: SearchResultSet[];   // one per query; a single search has length 1
  facets?: GroupFacet[];        // unfiltered groups for the keywords; merged by group across queries
  availableFilters?: { code: string; label: string; sample: string[] }[];
  appliedFilters: string[];     // human-readable echo with resolved ids: "location: Beograd (1) +25 km"
  eurRate: number;              // RSD per 1 EUR
  warnings?: string[];
}

export interface SpecRow { code: string; label: string; value: string; }
export interface FeatureList { label: string; items: string[]; }
export interface Photo { thumb: string; big: string; full: string; }   // photos[].thumbnail / .original / .fullscreen

export interface Seller {
  id: number; username: string; location: string;
  memberSince: string | null;   // user.created "15.08.2021." -> "2021-08-15"
  reviewsPositive: number; reviewsNegative: number;
  phoneVerified: boolean;       // isPhoneVerified
  bankVerified: boolean;        // hasUserVerifiedBankAccount || hasCompanyVerifiedBankAccount
  business: boolean;            // declarationType !== "person" || companyPib !== ""
  companyPib: string | null;
  responseInfo: string;         // messageResponseInfo
  about: string;                // infoBox as plain text, max 500 chars
  adsUrl: string;               // https://www.kupujemprodajem.com/pretraga?userId=<id>
}

export interface ListingDetail extends ListingCore {
  description: string;          // plain text, full
  validUntil: string | null;    // adValidUntil
  specs: SpecRow[];
  features: FeatureList[];
  delivery: { localPickup: boolean; courier: boolean };
  photos: Photo[];
  seller: Seller;
}

export type ListingFailure = "not_found" | "invalid_ref" | "fetch_failed";
export type ListingResult =
  | { ok: true; ref: string; listing: ListingDetail }
  | { ok: false; ref: string; id: number | null; reason: ListingFailure; message: string };

// What get_kp_listings returns: no photo URLs (they only cost tokens), description cut to descriptionMaxChars.
export type ListingForModel = Omit<ListingDetail, "photos"> & { photoCount: number; descriptionTruncated?: true };
export interface ListingsOutput { listings: ListingForModel[]; failed?: { ref: string; reason: ListingFailure; message: string }[]; eurRate: number; }

// What the view receives: photo URLs in compact form. URL = photoDir + variant prefix + file.
// Variant prefixes: "tmb-300x300-" (thumbnail), "big-" (gallery). Description capped at 4000 chars.
export type ShowListing = Omit<ListingDetail, "photos"> & { photoCount: number; photoDir: string; photoFiles: string[] };

export interface FilterOption { id: number; label: string; value?: number; }   // value = intValue
export interface FilterDefinition {
  code: string; label: string;
  kind: "select" | "multiselect" | "range";
  rangeUsesOptions: boolean;    // true: From/To carry option ids; false: raw numbers
  unit: string | null;          // postfix
  options: FilterOption[];
}

export interface CategoryEntry { id: number; name: string; en: string; kind: AdKind; adClass: string; buyType: boolean; groups: Record<number, string>; }
export interface TaxonomyHit { categoryId: number; categoryName: string; groupId?: number; groupName?: string; en: string; score: number; }

export interface Annotation { verdict?: string; note?: string; pros?: string[]; cons?: string[]; label?: string; tone?: "positive" | "neutral" | "warning"; pick?: boolean; }
export type ShowItem =
  | { status: "ok"; listing: ShowListing; annotation?: Annotation }
  | { status: "unavailable"; ref: string; id: number | null; reason: ListingFailure; annotation?: Annotation };
export interface ShowPayload {
  v: 2;
  title?: string; summary?: string;
  language: "sr" | "en";
  layout: "detail" | "cards" | "compare";
  eurRate: number;
  items: ShowItem[];
}

export interface AttributePostFilter { code: string; min?: number; max?: number; }

/** Input to searchListings (src/kp/search-service.ts). */
export interface SearchRequest {
  query?: string; exclude?: string[]; categoryId?: number; groupId?: number;
  priceFrom?: number; priceTo?: number; currency?: Currency; condition?: ConditionId[];
  locationId?: number; radiusKm?: number;
  extraParams?: [string, string][];          // resolved attribute and real-estate location params
  postFilters?: AttributePostFilter[];       // exact range checks on parsed attribute values
  sellerId?: number; adType: "sell" | "buy" | "any"; period?: "today" | "3day" | "7day";
  only?: string[]; searchDescriptions?: boolean; excludePromoted?: boolean;
  sort: SortOrder; page: number; pages: number; limit: number;
}
