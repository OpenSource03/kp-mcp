import type { AttributePostFilter, FilterDefinition, FilterOption } from "../types.js";
import { onKpReset, TtlCache } from "./cache.js";
import { fetchKpState } from "./http.js";
import { rec, type UnknownRecord } from "./nextdata.js";
import { parseDefinitions, parseRealEstateCities, type RealEstateCity } from "./parse-attributes.js";
import { searchPageProblem } from "./parse-search.js";
import { fold, parseSrNumber, stripYearDot } from "./text.js";
import { buildSearchUrl } from "./urls.js";

export interface ResolvedAttributes {
  params: [string, string][];
  postFilters: AttributePostFilter[];
  applied: string[];
  errors: string[];
}

const DAY_MS = 24 * 60 * 60 * 1000;
const definitionCache = new TtlCache<FilterDefinition[]>(DAY_MS, 100);

// Real-estate cities (179) ship on every real-estate page under realEstateLocationOptions["1"].
const REAL_ESTATE_CATEGORY = 2821;
const REAL_ESTATE_APARTMENTS = 2822;
let realEstateCities: RealEstateCity[] | null = null;

onKpReset(() => {
  realEstateCities = null;
});

/**
 * Store every filter definition and the real-estate city list found on a page.
 * Search pages carry them for free, so this fills the cache without extra requests.
 */
export function ingestDefinitions(state: UnknownRecord): void {
  const adAttribute = rec(state.adAttribute);
  const cities = parseRealEstateCities(rec(adAttribute.realEstateLocationOptions)["1"]);
  if (cities.length > 0) realEstateCities = cities;
  for (const [key, sections] of Object.entries(rec(adAttribute.attributeDefinitionsSearch))) {
    if (!Array.isArray(sections)) continue;
    definitionCache.set(key, parseDefinitions(sections, realEstateCities ?? []));
  }
}

/** Definitions for a group (or a category without a group). An empty list means the scope has no attribute filters. */
export async function getFilterDefinitions(scope: { categoryId?: number; groupId?: number }): Promise<FilterDefinition[]> {
  const key = scope.groupId ?? scope.categoryId;
  if (key === undefined) return [];
  const cacheKey = String(key);
  const cached = definitionCache.get(cacheKey);
  if (cached) return cached;
  const url = buildSearchUrl({ categoryId: scope.categoryId, groupId: scope.groupId });
  const page = await fetchKpState(url, searchPageProblem);
  ingestDefinitions(page.state);
  const stored = definitionCache.get(cacheKey);
  if (stored) return stored;
  // KP answered without definitions for this key: the scope has none. Cache that too.
  const definitions = rec(rec(page.state.adAttribute).attributeDefinitionsSearch);
  const only = Object.values(definitions).filter(Array.isArray);
  const defs = only.length === 1 ? parseDefinitions(only[0], realEstateCities ?? []) : [];
  definitionCache.set(cacheKey, defs);
  return defs;
}

export async function getRealEstateCities(): Promise<{ id: number; name: string }[]> {
  if (realEstateCities) return realEstateCities;
  const url = buildSearchUrl({ categoryId: REAL_ESTATE_CATEGORY, groupId: REAL_ESTATE_APARTMENTS });
  const page = await fetchKpState(url, searchPageProblem);
  ingestDefinitions(page.state);
  return realEstateCities ?? [];
}

// English (and common) words for option labels KP writes in Serbian. Keys and values are folded.
const SYNONYMS: [RegExp, string][] = [
  [/^diesel$/, "dizel"],
  [/^(petrol|gasoline|gas petrol)$/, "benzin"],
  [/^(electric|ev)$/, "elektri"],
  [/^hybrid$/, "hibrid"],
  [/^(automatic|auto)$/, "automatski"],
  [/^manual$/, "manuelni"],
  [/^sedan$/, "limuzina"],
  [/^hatchback$/, "hecbek"],
  [/^(wagon|estate|station wagon)$/, "karavan"],
  [/^suv$/, "dzip"],
  [/^coupe$/, "kupe"],
  [/^(convertible|cabrio|cabriolet)$/, "kabriolet"],
];

function foldLabel(label: string): string {
  return fold(stripYearDot(label)).replace(/\s+/g, " ");
}

type Scalar = string | number;

function isScalar(value: unknown): value is Scalar {
  return (typeof value === "string" && value.trim().length > 0) || (typeof value === "number" && Number.isFinite(value));
}

interface RangeInput {
  from?: Scalar;
  to?: Scalar;
}

function asRange(value: unknown): RangeInput | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const obj = rec(value);
  const from = obj.from;
  const to = obj.to;
  if (from !== undefined && !isScalar(from)) return null;
  if (to !== undefined && !isScalar(to)) return null;
  if (from === undefined && to === undefined) return null;
  const range: RangeInput = {};
  if (from !== undefined) range.from = from;
  if (to !== undefined) range.to = to;
  return range;
}

/** Match a label or option id: number as option id, then folded equal, starts-with, contains. */
export function matchOption(options: FilterOption[], input: Scalar): FilterOption | null {
  const asNumber = typeof input === "number" ? input : /^\d+$/.test(input.trim()) ? Number(input) : null;
  if (asNumber !== null) {
    const byId = options.find((o) => o.id === asNumber);
    if (byId) return byId;
    const byValue = options.find((o) => o.value === asNumber);
    if (byValue) return byValue;
  }
  let needle = foldLabel(String(input));
  for (const [pattern, replacement] of SYNONYMS) {
    if (pattern.test(needle)) {
      needle = replacement;
      break;
    }
  }
  if (!needle) return null;
  const labels = options.map((o) => ({ option: o, label: foldLabel(o.label) }));
  return labels.find((l) => l.label === needle)?.option
    ?? labels.find((l) => l.label.startsWith(needle))?.option
    ?? labels.find((l) => l.label.includes(needle))?.option
    ?? null;
}

function optionValue(option: FilterOption): number | null {
  return option.value ?? parseSrNumber(option.label);
}

/**
 * A range bound as a number. Numbers are values (km, year); one that lies outside every
 * option value but equals an option id is read as that id. Strings may be labels ("100.000 km").
 */
function boundValue(def: FilterDefinition, input: Scalar): number | null {
  const parsed = typeof input === "number" ? input : parseSrNumber(input);
  if (parsed !== null) {
    const values = def.options.map(optionValue).filter((v): v is number => v !== null);
    const outside = values.length > 0 && (parsed < Math.min(...values) || parsed > Math.max(...values));
    const byId = def.options.find((o) => o.id === parsed);
    if (outside && byId) return optionValue(byId);
    return parsed;
  }
  const option = matchOption(def.options, input);
  return option ? optionValue(option) : null;
}

function labelList(def: FilterDefinition): string {
  const labels = def.options.slice(0, 30).map((o) => o.label);
  const more = def.options.length > 30 ? ` (and ${def.options.length - 30} more; see get_kp_filters)` : "";
  return labels.join(", ") + more;
}

/** KP style thousand dots ("120.000"), but not on years or small values ("2015", "1600"). */
function formatNumber(n: number): string {
  return Math.abs(n) >= 10_000 ? n.toLocaleString("de-DE") : String(n);
}

function findDefinition(defs: FilterDefinition[], key: string): FilterDefinition | undefined {
  const folded = fold(key);
  return defs.find((d) => d.code === key)
    ?? defs.find((d) => fold(d.code) === folded)
    ?? defs.find((d) => fold(d.label) === folded);
}

/**
 * Turn search_kp `attributes` into KP parameters. Option ids always come from the live
 * definitions; range bounds snap to KP's options and add an exact post-filter when they had to move.
 */
export function resolveAttributes(defs: FilterDefinition[], input: Record<string, unknown>): ResolvedAttributes {
  const out: ResolvedAttributes = { params: [], postFilters: [], applied: [], errors: [] };
  for (const [key, value] of Object.entries(input)) {
    const def = findDefinition(defs, key);
    if (!def) {
      const codes = defs.map((d) => d.code).join(", ");
      out.errors.push(defs.length === 0
        ? `Attribute "${key}" cannot be used: this category or group has no attribute filters.`
        : `Unknown attribute "${key}". Valid codes: ${codes}.`);
      continue;
    }
    if (def.kind === "range") resolveRange(def, value, out);
    else resolveSelect(def, value, out);
  }
  return out;
}

function resolveSelect(def: FilterDefinition, value: unknown, out: ResolvedAttributes): void {
  if (def.options.length === 0) {
    out.errors.push(def.code === "carModel"
      ? "carModel needs the car make's groupId (for example 2985 for Volkswagen); model options exist only per make."
      : `${def.code} (${def.label}) has no options in this scope.`);
    return;
  }
  const values = Array.isArray(value) ? value : [value];
  if (values.length === 0 || !values.every(isScalar)) {
    out.errors.push(`${def.code} (${def.label}) takes a label or option id, or a list of them. Valid: ${labelList(def)}.`);
    return;
  }
  const matched: FilterOption[] = [];
  for (const v of values) {
    const option = matchOption(def.options, v);
    if (!option) {
      out.errors.push(`No option "${v}" for ${def.code} (${def.label}). Valid: ${labelList(def)}.`);
      return;
    }
    if (!matched.some((m) => m.id === option.id)) matched.push(option);
  }
  for (const option of matched) out.params.push([def.code, String(option.id)]);
  out.applied.push(`${def.label}: ${matched.map((o) => `${o.label} (${o.id})`).join(", ")}`);
}

function resolveRange(def: FilterDefinition, value: unknown, out: ResolvedAttributes): void {
  const range = asRange(value) ?? (isScalar(value) ? { from: value, to: value } : null);
  if (!range) {
    out.errors.push(`${def.code} (${def.label}) is a range: pass {from, to} with numbers${def.unit ? ` in ${def.unit}` : ""}.`);
    return;
  }
  const from = range.from === undefined ? null : boundValue(def, range.from);
  const to = range.to === undefined ? null : boundValue(def, range.to);
  if ((range.from !== undefined && from === null) || (range.to !== undefined && to === null)) {
    out.errors.push(`${def.code} (${def.label}) bounds must be numbers${def.unit ? ` in ${def.unit}` : ""}.`);
    return;
  }
  const unit = def.unit ? ` ${def.unit}` : "";
  const parts: string[] = [];
  const post: AttributePostFilter = { code: def.code };
  if (!def.rangeUsesOptions) {
    if (from !== null) {
      out.params.push([`${def.code}From`, String(from)]);
      parts.push(`from ${formatNumber(from)}${unit}`);
    }
    if (to !== null) {
      out.params.push([`${def.code}To`, String(to)]);
      parts.push(`to ${formatNumber(to)}${unit}`);
    }
    out.applied.push(`${def.label}: ${parts.join(" ")}`);
    return;
  }
  const valued = def.options
    .map((o) => ({ option: o, value: optionValue(o) }))
    .filter((o): o is { option: FilterOption; value: number } => o.value !== null);
  if (from !== null) {
    // Largest option not above the bound: KP returns a superset, the post-filter trims it.
    const pick = valued.filter((o) => o.value <= from).sort((a, b) => b.value - a.value)[0];
    if (pick) out.params.push([`${def.code}From`, String(pick.option.id)]);
    if (!pick || pick.value !== from) post.min = from;
    parts.push(`from ${formatNumber(from)}${unit}`);
  }
  if (to !== null) {
    const pick = valued.filter((o) => o.value >= to).sort((a, b) => a.value - b.value)[0];
    if (pick) out.params.push([`${def.code}To`, String(pick.option.id)]);
    if (!pick || pick.value !== to) post.max = to;
    parts.push(`to ${formatNumber(to)}${unit}`);
  }
  if (post.min !== undefined || post.max !== undefined) out.postFilters.push(post);
  out.applied.push(`${def.label}: ${parts.join(" ")}`);
}

/** Option labels of a definition for compact listings (search text "Filters" line). */
export function sampleLabels(def: FilterDefinition, max = 6): string[] {
  return def.options.slice(0, max).map((o) => o.label);
}
