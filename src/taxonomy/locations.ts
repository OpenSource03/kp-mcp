import { LOCATION_DATA } from "./data/locations-data.js";
import { fold } from "./fold.js";

export interface Place { id: number; name: string }
export type LocationResult = { id: number; name: string } | { error: string; suggestions: string[] };

// Short names people use, folded. Targets are looked up in the place list.
const ALIASES: Record<string, string> = {
  belgrade: "Beograd",
  bg: "Beograd",
  ns: "Novi Sad",
  nis: "Niš",
  nish: "Niš",
  kg: "Kragujevac",
};

interface Entry { place: Place; full: string; part: string }

function entriesOf(places: readonly Place[]): Entry[] {
  return places.map((place) => {
    const sep = place.name.indexOf(" | ");
    const part = sep < 0 ? place.name : place.name.slice(sep + 3);
    return { place, full: fold(place.name), part: fold(part) };
  });
}

function distance(a: string, b: string): number {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = row[0] ?? 0;
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = row[j] ?? 0;
      row[j] = Math.min(tmp + 1, (row[j - 1] ?? 0) + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return row[b.length] ?? 0;
}

function nearest(q: string, entries: Entry[]): string[] {
  return entries
    .map((e) => ({ name: e.place.name, d: Math.min(distance(q, e.full), distance(q, e.part)) }))
    .sort((a, b) => a.d - b.d)
    .slice(0, 5)
    .map((x) => x.name);
}

/** Resolves a place name, alias or id against a place list (default: KP's general locations). */
export function resolveLocation(input: string | number, places: readonly Place[] = LOCATION_DATA): LocationResult {
  const entries = entriesOf(places);
  const text = String(input).trim();
  if (/^\d+$/.test(text)) {
    const hit = places.find((p) => p.id === Number(text));
    return hit ? { id: hit.id, name: hit.name } : { error: "unknown location id " + text, suggestions: [] };
  }
  const folded = fold(text);
  if (!folded) return { error: "empty location", suggestions: [] };
  const aliased = ALIASES[folded];
  const queries = aliased ? [fold(aliased), folded] : [folded];
  const tiers: ((e: Entry, q: string) => boolean)[] = [
    (e, q) => e.full === q,
    (e, q) => e.part === q,
    (e, q) => e.full.startsWith(q) || e.part.startsWith(q),
    (e, q) => e.full.includes(q),
  ];
  for (const q of queries) {
    for (const tier of tiers) {
      const found = entries.filter((e) => tier(e, q));
      if (found.length === 1 && found[0]) return { id: found[0].place.id, name: found[0].place.name };
      if (found.length > 1) {
        return {
          error: "\"" + text + "\" matches several places; use the full name",
          suggestions: found.slice(0, 5).map((e) => e.place.name),
        };
      }
    }
  }
  return { error: "no place matches \"" + text + "\"", suggestions: nearest(folded, entries) };
}
