/** Text helpers shared by the KP parsers and matchers. */

/** Lower-case and strip Serbian diacritics so "Frižider" and "frizider" compare equal. */
export function fold(input: string): string {
  return input
    .toLowerCase()
    .replace(/đ/g, "dj")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim();
}

/** Folded word tokens: letters and digits only. */
export function foldedTokens(input: string): string[] {
  return fold(input).split(/[^a-z0-9]+/).filter((t) => t.length > 0);
}

export function collapseWhitespace(input: string): string {
  return input.replace(/\s+/g, " ").trim();
}

/**
 * First number in a KP display value: "220.000 km" -> 220000, "1.598 cm³" -> 1598,
 * "2015." -> 2015, "4,66 x 1,80" -> 4.66, "2.0" -> 2. Dots group thousands only
 * when followed by exactly three digits.
 */
export function parseSrNumber(input: string): number | null {
  const match = input.match(/\d{1,3}(?:\.\d{3})+(?!\d)(?:,\d+)?|\d+(?:[.,]\d+)?/);
  if (!match) return null;
  const token = match[0];
  const normalised = /\d\.\d{3}(?!\d)/.test(token) && !/^\d+\.\d{1,2}$/.test(token)
    ? token.replace(/\./g, "").replace(",", ".")
    : token.replace(",", ".");
  const value = Number(normalised);
  return Number.isFinite(value) ? value : null;
}

/** KP prints years as "2015."; drop the ordinal dot. */
export function stripYearDot(value: string): string {
  const match = value.match(/^(\d{4})\.$/);
  return match?.[1] ?? value;
}

const ENTITIES: Record<string, string> = { nbsp: " ", amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'", apos: "'" };

/** The character for a numeric entity, or "" for anything that is not a valid Unicode scalar value. */
function codePointText(code: number): string {
  const valid = Number.isInteger(code) && code > 0 && code <= 0x10ffff && (code < 0xd800 || code > 0xdfff);
  return valid ? String.fromCodePoint(code) : "";
}

/** KP descriptions are fragmentary HTML; keep paragraphs and line breaks, drop every tag. */
export function htmlToText(html: string): string {
  if (!html) return "";
  let s = html;
  s = s.replace(/<\/(p|div|li|h[1-6])>/gi, "\n\n");
  s = s.replace(/<(p|div|h[1-6])[^>]*>/gi, "");
  s = s.replace(/<br\s*\/?\s*>/gi, "\n");
  s = s.replace(/<li[^>]*>/gi, "• ");
  s = s.replace(/<\/?[a-zA-Z][^>]*>/g, "");
  s = s.replace(/&(nbsp|amp|lt|gt|quot|#39|apos);/g, (_, name: string) => ENTITIES[name] ?? "");
  s = s.replace(/&#(\d+);/g, (_, code: string) => codePointText(Number(code)));
  s = s.replace(/&#x([0-9a-fA-F]+);/g, (_, code: string) => codePointText(parseInt(code, 16)));
  s = s.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  return s;
}

