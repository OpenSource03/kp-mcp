import type { FeatureList, FilterDefinition, FilterOption, SpecRow } from "../types.js";
import { arr, bool, num, rec, str } from "./nextdata.js";
import { collapseWhitespace, stripYearDot } from "./text.js";

// Attributes that carry pictures or headings, not values.
const SKIPPED_CONTROLS = new Set(["image", "subtitle"]);
const SPEC_LAYOUTS = new Set(["highlights", "grid", "custom"]);

interface RawAttribute {
  code: string;
  displayName: string;
  uiControl: string;
  values: string[];
}

interface RawSection {
  code: string;
  layout: string;
  displayName: string;
  attributes: RawAttribute[];
}

function readSections(value: unknown): RawSection[] {
  return arr(value).map((rawSection) => {
    const section = rec(rawSection);
    return {
      code: str(section.code),
      layout: str(section.layout),
      displayName: collapseWhitespace(str(section.displayName)),
      attributes: arr(section.attributes).map((rawAttr) => {
        const attr = rec(rawAttr);
        return {
          code: str(attr.code),
          displayName: collapseWhitespace(str(attr.displayName)),
          uiControl: str(attr.uiControl),
          values: arr(attr.values).map((v) => collapseWhitespace(str(v))).filter((v) => v.length > 0),
        };
      }),
    };
  });
}

function joinValues(values: string[]): string {
  return values.map(stripYearDot).join(", ");
}

/** adAttributes of a search result -> { code: "values, joined" }, first non-empty list per code. */
export function flattenAttributes(adAttributes: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  for (const section of readSections(adAttributes)) {
    for (const attr of section.attributes) {
      if (!attr.code || SKIPPED_CONTROLS.has(attr.uiControl) || attr.values.length === 0) continue;
      if (!(attr.code in out)) out[attr.code] = joinValues(attr.values);
    }
  }
  return out;
}

/** Listing-page specs: labelled values from highlight, grid and custom sections, first occurrence per code. */
export function parseSpecs(adAttributes: unknown): SpecRow[] {
  const seen = new Set<string>();
  const specs: SpecRow[] = [];
  for (const section of readSections(adAttributes)) {
    if (!SPEC_LAYOUTS.has(section.layout)) continue;
    for (const attr of section.attributes) {
      if (attr.uiControl !== "label" || !attr.displayName || !attr.code || attr.values.length === 0) continue;
      if (seen.has(attr.code)) continue;
      seen.add(attr.code);
      specs.push({ code: attr.code, label: attr.displayName, value: joinValues(attr.values) });
    }
  }
  return specs;
}

/** Listing-page feature lists (car equipment and the like): sections with layout "list". */
export function parseFeatures(adAttributes: unknown): FeatureList[] {
  const features: FeatureList[] = [];
  for (const section of readSections(adAttributes)) {
    if (section.layout !== "list") continue;
    const items = section.attributes
      .filter((a) => !SKIPPED_CONTROLS.has(a.uiControl))
      .flatMap((a) => a.values);
    if (items.length > 0) features.push({ label: section.displayName, items });
  }
  return features;
}

export interface RealEstateCity {
  id: number;
  name: string;
}

/** realEstateLocationOptions["<key>"] -> [{ id, name }]. */
export function parseRealEstateCities(options: unknown): RealEstateCity[] {
  return arr(options)
    .map((raw) => ({ id: num(rec(raw).id), name: collapseWhitespace(str(rec(raw).name)) }))
    .filter((c) => c.id > 0 && c.name.length > 0);
}

/** attributeDefinitionsSearch[key] -> FilterDefinition[]. Real-estate location takes its options from `cities`. */
export function parseDefinitions(sections: unknown, cities: RealEstateCity[]): FilterDefinition[] {
  const defs: FilterDefinition[] = [];
  const seen = new Set<string>();
  for (const rawSection of arr(sections)) {
    for (const rawAttr of arr(rec(rawSection).attributes)) {
      const attr = rec(rawAttr);
      const code = str(attr.code);
      if (!code || seen.has(code)) continue;
      seen.add(code);
      const uiControl = str(attr.uiControl);
      let options: FilterOption[] = arr(attr.options).flatMap((rawOption) => {
        const o = rec(rawOption);
        const id = num(o.optionId);
        if (id <= 0) return [];
        const option: FilterOption = { id, label: collapseWhitespace(str(o.displayName)) };
        if (typeof o.intValue === "number" && Number.isFinite(o.intValue)) option.value = o.intValue;
        return [option];
      });
      if (str(attr.dataType) === "refRealEstateLocation" && options.length === 0) {
        options = cities.map((c) => ({ id: c.id, label: c.name }));
      }
      const range = uiControl === "fromToDropdown" || uiControl === "fromTo";
      const postfix = collapseWhitespace(str(attr.postfix));
      defs.push({
        code,
        label: collapseWhitespace(str(attr.displayName)) || code,
        kind: range ? "range" : bool(attr.isMultiSelect) ? "multiselect" : "select",
        rangeUsesOptions: range && options.length > 0,
        unit: postfix || null,
        options,
      });
    }
  }
  return defs;
}
