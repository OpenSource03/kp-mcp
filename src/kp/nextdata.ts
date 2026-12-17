import type { AdKind } from "../types.js";
import { onKpReset } from "./cache.js";
import { setEurRate } from "./currency.js";

/** Untyped JSON object from KP's page state. Readers below narrow it field by field. */
export interface UnknownRecord {
  [key: string]: unknown;
}

export function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function rec(value: unknown): UnknownRecord {
  return isRecord(value) ? value : {};
}

export function arr(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

export function str(value: unknown): string {
  if (typeof value === "string") return value;
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return "";
}

/** Number or numeric string, else 0. */
export function num(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const n = Number(value);
    if (Number.isFinite(n)) return n;
  }
  return 0;
}

export function bool(value: unknown): boolean {
  return value === true;
}

export function toAdKind(value: unknown): AdKind {
  return value === "service" || value === "job" ? value : "goods";
}

// Tolerant of extra attributes (KP injects a CSP nonce after `type`).
const NEXT_DATA_RE = /<script[^>]*\bid="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/;

/** The __NEXT_DATA__ object of a KP page, or null when the page has none. */
export function parseNextData(html: string): UnknownRecord | null {
  const match = html.match(NEXT_DATA_RE);
  if (!match?.[1]) return null;
  try {
    const parsed: unknown = JSON.parse(match[1]);
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/** Redux state; KP renamed `initialState` to `initialReduxState` once, so accept both. */
export function getReduxState(nextData: UnknownRecord): UnknownRecord {
  const props = rec(nextData.props);
  for (const key of ["initialReduxState", "initialState"] as const) {
    const slot = props[key];
    if (isRecord(slot)) return slot;
  }
  return {};
}

/** A category as KP's live page state lists it (no groups there). */
export interface LiveCategory {
  id: number;
  name: string;
  kind: AdKind;
  adClass: string;
  showAdType: string;      // "buy" for buy-back categories such as Otkup
  buyType: boolean;        // isAdBuyTypeSupported
}

export interface LiveLocation {
  id: number;
  name: string;            // "Beograd | Voždovac" for municipalities
  big: boolean;
}

let liveCategories: LiveCategory[] | null = null;
let liveLocations: LiveLocation[] | null = null;

onKpReset(() => {
  liveCategories = null;
  liveLocations = null;
});

// Real pages carry 89 categories and 321 places; smaller lists are partial (404 pages, trimmed fixtures).
const MIN_LIVE_CATEGORIES = 20;
const MIN_LIVE_LOCATIONS = 50;

/** Record the EUR rate, category list and location list that every KP page carries. */
export function captureSideData(state: UnknownRecord): void {
  const middle = num(rec(rec(rec(state.currencyConverter).rates).EUR).middle);
  if (middle > 0) setEurRate(middle);

  const categories: LiveCategory[] = [];
  for (const raw of Object.values(rec(rec(state.category).categories))) {
    const c = rec(raw);
    const id = num(c.id);
    if (id <= 0) continue;
    categories.push({
      id,
      name: str(c.name),
      kind: toAdKind(c.kind),
      adClass: str(c.adClass),
      showAdType: str(c.showAdType),
      buyType: bool(c.isAdBuyTypeSupported),
    });
  }
  if (categories.length >= MIN_LIVE_CATEGORIES) liveCategories = categories;

  const locations: LiveLocation[] = [];
  for (const raw of Object.values(rec(rec(state.location).byId))) {
    const l = rec(raw);
    const id = num(l.id);
    if (id > 0) locations.push({ id, name: str(l.name), big: bool(l.big) });
  }
  if (locations.length >= MIN_LIVE_LOCATIONS) liveLocations = locations;
}

/** Categories from the most recent KP page, or null before any page was fetched. */
export function getLiveCategories(): LiveCategory[] | null {
  return liveCategories;
}

/** Places (cities and Belgrade municipalities) from the most recent KP page, or null. */
export function getLiveLocations(): LiveLocation[] | null {
  return liveLocations;
}
