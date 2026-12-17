import type { AdKind, CategoryEntry, TaxonomyHit } from "../types.js";
import { CATEGORY_DATA } from "./data/categories-data.js";
import { CATEGORY_ALIASES, GROUP_ALIASES } from "./data/category-aliases.js";
import { RETIRED_CATEGORIES, RETIRED_GROUPS } from "./data/retired-ids.js";
import { fold, tokenize } from "./fold.js";

export interface GroupEntry { id: number; name: string; en: string; categoryId: number; categoryName: string }

/** Live category list from KP pages: ids, or objects with an id. */
export type LiveCategories = Iterable<number> | Iterable<{ id: number }>;

interface Doc {
  categoryId: number;
  groupId?: number;
  en: string;
  strings: string[][];        // folded name and aliases, split into words
  parent: string[][];         // the category's strings, for groups
  penalized: boolean;         // "parts", "equipment", "other" groups rank lower
}

const STOPWORDS = new Set(["for", "the", "a", "an", "of", "and", "in", "with", "to", "on", "my", "i", "za", "na", "u", "sa", "used", "buy", "cheap", "polovan", "polovni", "polovna", "polovno", "rabljen"]);

/** Tokens without stopwords; if only stopwords remain, keep them all. */
function significant(text: string): string[] {
  const all = tokenize(text);
  const kept = all.filter((t) => !STOPWORDS.has(t));
  return kept.length > 0 ? kept : all;
}

const words = (text: string): string[][] => [significant(text)];

function buildIndex() {
  const categories: CategoryEntry[] = [];
  const groups = new Map<number, GroupEntry>();
  const docs: Doc[] = [];
  for (const [idText, data] of Object.entries(CATEGORY_DATA)) {
    const id = Number(idText);
    const aliases = CATEGORY_ALIASES[id] ?? [];
    const en = aliases[0] ?? data.name;
    const kind: AdKind = data.kind;
    categories.push({ id, name: data.name, en, kind, adClass: data.adClass, buyType: data.buyType, groups: data.groups });
    const strings = [data.name, ...aliases].flatMap(words);
    docs.push({ categoryId: id, en, strings, parent: [], penalized: false });
    for (const [groupText, rawName] of Object.entries(data.groups)) {
      const groupId = Number(groupText);
      const name = rawName.trim();
      const groupAliases = GROUP_ALIASES[groupId] ?? [];
      const groupEn = groupAliases[0] ?? name;
      groups.set(groupId, { id: groupId, name, en: groupEn, categoryId: id, categoryName: data.name });
      const foldedName = fold(name);
      docs.push({
        categoryId: id,
        groupId,
        en: groupEn,
        strings: [name, ...groupAliases].flatMap(words),
        parent: strings,
        penalized: /\b(delov|oprem|ostal)/.test(foldedName),
      });
    }
  }
  return { categories, groups, docs };
}

let cached: ReturnType<typeof buildIndex> | undefined;
const index = () => (cached ??= buildIndex());

const EXCUSE = /^(delov|oprem|ostal|part|accesor|equip|other|misc|spare|tool)/;

function wordMatch(token: string, word: string): boolean {
  if (token === word) return true;
  if (word === token + "s" || word === token + "es") return true;
  if (token.length <= 4) return false;
  if (token.endsWith("s") && word === token.slice(0, -1)) return true;
  // Same stem: at most 1 letter (2 for long words) differs; the word adds 1 (2 from 7 letters, 3 from 8).
  const long = token.length >= 8;
  const extra = long ? 3 : token.length === 7 ? 2 : 1;
  let common = 0;
  while (common < token.length && common < word.length && token[common] === word[common]) common++;
  if (common >= 4 && common >= token.length - (long ? 2 : 1) && word.length - common <= extra) return true;
  // Serbian endings: the query word is the alias word plus up to 3 letters.
  return word.length >= 4 && token.startsWith(word) && token.length - word.length <= 3;
}

function phraseAt(haystack: string[], needle: string[], match: (n: string, h: string) => boolean): boolean {
  for (let i = 0; i + needle.length <= haystack.length; i++) {
    if (needle.every((n, j) => match(n, haystack[i + j] ?? ""))) return true;
  }
  return false;
}

function scoreDoc(doc: Doc, tokens: string[], phrase: string): { score: number; length: number } {
  let best = 0;
  let length = 99;
  const matched = new Set<number>();
  for (const w of doc.strings) {
    const s = w.join(" ");
    let score = 0;
    if (s === phrase) score = 100;
    else if (phraseAt(w, tokens, wordMatch)) score = 60;
    else if (s.length >= 2 && phraseAt(tokens, w, (a, b) => wordMatch(b, a))) score = 45;
    else if (tokens.every((t) => w.some((x) => wordMatch(t, x)))) score = 40;
    tokens.forEach((t, i) => {
      if (w.some((x) => wordMatch(t, x))) matched.add(i);
    });
    if (score > best || (score === best && score > 0 && w.length < length)) {
      best = score;
      length = w.length;
    }
  }
  best = Math.max(best, matched.size === tokens.length ? 38 : matched.size * 15);
  if (best < 35 && doc.parent.length > 0 && matched.size > 0) {
    const inParent = (t: string) => doc.parent.some((w) => w.some((x) => wordMatch(t, x)));
    if (tokens.every((t, i) => matched.has(i) || inParent(t))) best = 35;
  }
  return { score: best, length };
}

/** A hit; identical group names in other categories are folded into "moreCategories". */
export interface TaxonomySearchHit extends TaxonomyHit {
  moreCategories?: number;
  moreGroupIds?: number[];
}

// With a strong hit (>= STRONG) weaker ones below WEAK_FLOOR are noise.
const STRONG = 60;
const WEAK_FLOOR = 40;
const MIN_SCORE = 15;
const ROWS_PER_NAME = 2;

export function searchTaxonomy(q: string, limit = 12): TaxonomySearchHit[] {
  const tokens = significant(q);
  if (tokens.length === 0) return [];
  const phrase = tokens.join(" ");
  const excused = tokens.some((t) => EXCUSE.test(t));
  const scored: { doc: Doc; score: number; length: number }[] = [];
  for (const doc of index().docs) {
    const result = scoreDoc(doc, tokens, phrase);
    const score = doc.penalized && !excused ? result.score - 25 : result.score;
    if (score >= MIN_SCORE) scored.push({ doc, score, length: result.length });
  }
  // Ties: the shorter matching name, then groups before categories, then the lower id.
  scored.sort((a, b) =>
    b.score - a.score ||
    a.length - b.length ||
    Number(b.doc.groupId !== undefined) - Number(a.doc.groupId !== undefined) ||
    (a.doc.groupId ?? a.doc.categoryId) - (b.doc.groupId ?? b.doc.categoryId));
  const floor = (scored[0]?.score ?? 0) >= STRONG ? WEAK_FLOOR : MIN_SCORE;
  const rows: TaxonomySearchHit[] = [];
  const perName = new Map<string, { count: number; last: TaxonomySearchHit }>();
  for (const { doc, score } of scored) {
    if (score < floor) break;
    const hit: TaxonomyHit = { categoryId: doc.categoryId, categoryName: CATEGORY_DATA[doc.categoryId]?.name ?? "", en: doc.en, score };
    if (doc.groupId !== undefined) {
      hit.groupId = doc.groupId;
      hit.groupName = index().groups.get(doc.groupId)?.name;
      // The same group name and English name in other categories is one answer, not many.
      const key = fold(hit.groupName ?? "") + "|" + doc.en;
      const seen = perName.get(key);
      if (seen && seen.count >= ROWS_PER_NAME) {
        seen.last.moreCategories = (seen.last.moreCategories ?? 0) + 1;
        (seen.last.moreGroupIds ??= []).push(doc.groupId);
        continue;
      }
      perName.set(key, { count: (seen?.count ?? 0) + 1, last: hit });
    }
    rows.push(hit);
  }
  return rows.slice(0, limit);
}

export function getCategory(id: number): CategoryEntry | undefined {
  return index().categories.find((c) => c.id === id);
}

export function listCategories(): CategoryEntry[] {
  return index().categories;
}

export function getGroup(groupId: number): GroupEntry | undefined {
  return index().groups.get(groupId);
}

export function categoryIdForGroup(groupId: number): number | undefined {
  return index().groups.get(groupId)?.categoryId;
}

function liveIds(live: LiveCategories): Set<number> {
  const ids = new Set<number>();
  for (const item of live) ids.add(typeof item === "number" ? item : item.id);
  return ids;
}

type ScopeResult = { ok: true } | { ok: false; message: string };

/**
 * Checks category and group ids against the baked tree and, when given, the live category list.
 * A retired id fails with the id that replaced it.
 */
export function validateScope(categoryId?: number, groupId?: number, live?: LiveCategories | null): ScopeResult {
  const liveSet = live ? liveIds(live) : undefined;
  if (categoryId !== undefined) {
    const known = CATEGORY_DATA[categoryId];
    const retired = RETIRED_CATEGORIES[categoryId];
    if (retired) {
      const name = CATEGORY_DATA[retired.replacementId]?.name ?? "";
      return { ok: false, message: "categoryId " + categoryId + " no longer exists; " + retired.note + ". Replacement: " + retired.replacementId + " (" + name + ")." };
    }
    if (known && liveSet && liveSet.size > 0 && !liveSet.has(categoryId)) {
      return { ok: false, message: "categoryId " + categoryId + " (" + known.name + ") is not in KP's current category list; it may have been retired. Use list_kp_categories to find the current id." };
    }
    if (!known && !(liveSet?.has(categoryId))) {
      return { ok: false, message: "categoryId " + categoryId + " does not exist. Use list_kp_categories to look up ids." };
    }
  }
  if (groupId !== undefined) {
    const group = index().groups.get(groupId);
    if (!group) {
      const newId = RETIRED_GROUPS[groupId];
      const replacement = newId === undefined ? undefined : index().groups.get(newId);
      if (replacement) {
        return { ok: false, message: "groupId " + groupId + " was retired; use groupId " + replacement.id + " (" + replacement.name + ", categoryId " + replacement.categoryId + ")." };
      }
      return { ok: false, message: "groupId " + groupId + " is not in the known category tree. Use list_kp_categories with categoryId to list valid groups." };
    }
    if (categoryId !== undefined && group.categoryId !== categoryId) {
      return { ok: false, message: "groupId " + groupId + " (" + group.name + ") belongs to categoryId " + group.categoryId + " (" + group.categoryName + "), not " + categoryId + "." };
    }
  }
  return { ok: true };
}
