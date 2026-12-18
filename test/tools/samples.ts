import type { CategoryEntry, FilterDefinition, ListingCore, ListingDetail, SearchListing, SearchResultSet } from "../../src/types.js";

export function core(over: Partial<ListingCore> = {}): ListingCore {
  return {
    id: 197386995,
    url: "https://www.kupujemprodajem.com/kompjuteri-desktop/graficke-kartice/rtx-3090/oglas/197386995",
    title: "Rtx 3090 24gb Evga Ftw3 Ultra",
    price: 1200, currency: "eur", priceText: "1.200 €", priceEur: 1200,
    priceFixed: true, exchange: false, type: "sell", kind: "goods", condition: "used",
    location: "Beograd | Voždovac", posted: "2026-12-03T10:00:00", renewed: false,
    views: 586, favorites: 16, categoryId: 10, categoryName: "Kompjuteri | Desktop", groupId: 102, groupName: "Grafičke kartice",
    sellerId: 2798666, promoted: false, shop: false, immediate: false, pricePerUnit: null, attributes: {},
    ...over,
  };
}

export function searchListing(over: Partial<SearchListing> = {}): SearchListing {
  return { ...core(), snippet: "Na prodaju neotvorena u foliji", thumbUrl: "https://images.kupujemprodajem.com/photos/a/tmb-300x300-x.webp", ...over };
}

export function resultSet(over: Partial<SearchResultSet> = {}): SearchResultSet {
  return {
    query: "rtx 3090",
    searchUrl: "https://www.kupujemprodajem.com/pretraga?keywords=rtx%203090",
    total: 31, totalCapped: false, kpPages: 2, pagesFetched: [1], nextPage: 2, returned: 1,
    dropped: { promoted: 0, excluded: 1, duplicates: 2, attributeMismatch: 0, incomplete: 0 },
    priceStats: { count: 27, min: 130, p25: 870, median: 990, p75: 1200, max: 3200 },
    listings: [searchListing()],
    ...over,
  };
}

export function detail(over: Partial<ListingDetail> = {}): ListingDetail {
  return {
    ...core({
      id: 194881944, title: "Volkswagen Golf 7 Golf 7", price: 7400, priceEur: 7400, priceFixed: false,
      location: "Mladenovac", posted: "2026-11-04T08:00:00", renewed: true, views: 531, favorites: 12,
      categoryId: 2919, categoryName: "Automobili", groupId: 2985, groupName: "Volkswagen", sellerId: 1416955, immediate: true,
      url: "https://www.kupujemprodajem.com/automobili/volkswagen/volkswagen-golf-7-golf-7/oglas/194881944",
    }),
    description: "Golf 7, 2015 god. Vlasnik.",
    validUntil: "2027-01-03T00:00:00",
    specs: [{ code: "carModel", label: "Model", value: "Golf 7" }, { code: "carManufactureYear", label: "Godište", value: "2015" }],
    features: [{ label: "Oprema", items: ["ABS", "Airbagovi"] }],
    delivery: { localPickup: true, courier: false },
    photos: [
      { thumb: "https://images.kupujemprodajem.com/photos/d/tmb-300x300-1.webp", big: "https://images.kupujemprodajem.com/photos/d/big-1.webp", full: "https://images.kupujemprodajem.com/photos/d/1.webp" },
      { thumb: "https://images.kupujemprodajem.com/photos/d/tmb-300x300-2.webp", big: "https://images.kupujemprodajem.com/photos/d/big-2.webp", full: "https://images.kupujemprodajem.com/photos/d/2.webp" },
    ],
    seller: {
      id: 1416955, username: "Darko", location: "Mladenovac", memberSince: "2017-07-07", reviewsPositive: 8, reviewsNegative: 0,
      phoneVerified: true, bankVerified: true, business: false, companyPib: null, responseInfo: "", about: "",
      adsUrl: "https://www.kupujemprodajem.com/pretraga?userId=1416955",
    },
    ...over,
  };
}

export const GPU_CATEGORY: CategoryEntry = {
  id: 10, name: "Kompjuteri | Desktop", en: "Desktop computers", kind: "goods", adClass: "goods", buyType: false,
  groups: { 102: "Grafičke kartice", 767: "Kuleri" },
};
export const CAR_CATEGORY: CategoryEntry = {
  id: 2919, name: "Automobili", en: "Cars", kind: "goods", adClass: "car", buyType: false, groups: { 2985: "Volkswagen" },
};
export const FLAT_CATEGORY: CategoryEntry = {
  id: 2821, name: "Nekretnine", en: "Real estate", kind: "goods", adClass: "real_estate", buyType: false, groups: { 2822: "Stanovi" },
};
export const BUYBACK_CATEGORY: CategoryEntry = {
  id: 3046, name: "Otkup", en: "Buy-back", kind: "goods", adClass: "goods", buyType: true, groups: { 3052: "Otkup IT opreme" },
};
export const CATEGORIES = [GPU_CATEGORY, CAR_CATEGORY, FLAT_CATEGORY, BUYBACK_CATEGORY];

export const FUEL_DEF: FilterDefinition = {
  code: "carFuelType", label: "Gorivo", kind: "multiselect", rangeUsesOptions: false, unit: null,
  options: [{ id: 2909, label: "Dizel" }, { id: 2910, label: "Benzin" }],
};
