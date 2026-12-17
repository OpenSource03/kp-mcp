import type { ListingCore, ListingForModel, ListingsOutput } from "../types.js";

/** 1200 -> "1.200", 12.5 -> "12,5" (Serbian grouping, as KP writes it). */
export function fmtNum(n: number): string {
  const rounded = Math.round(n * 100) / 100;
  const [int = "0", frac] = Math.abs(rounded).toString().split(".");
  const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return (rounded < 0 ? "-" : "") + grouped + (frac ? "," + frac : "");
}

/** "1.200 EUR", "1.900 RSD (≈16 EUR)", or KP's own text when there is no number. */
export function fmtPrice(l: Pick<ListingCore, "price" | "currency" | "priceText" | "priceEur">): string {
  if (l.price === null || l.currency === null) return l.priceText || "no price";
  if (l.currency === "eur") return fmtNum(l.price) + " EUR";
  const eur = l.priceEur === null ? "" : ` (≈${fmtNum(Math.round(l.priceEur))} EUR)`;
  return fmtNum(l.price) + " RSD" + eur;
}

/** Price plus fixed / swap / per-unit qualifiers. */
export function priceSegment(l: ListingCore): string {
  let s = fmtPrice(l);
  if (l.priceFixed && l.price !== null) s += " fixed";
  if (l.pricePerUnit) s += ` (${l.pricePerUnit})`;
  if (l.exchange) s += ", swap possible";
  return s;
}

/** Pipe is the field separator in text output, so "Beograd | Voždovac" becomes "Beograd, Voždovac". */
export function fmtLocation(location: string): string {
  return location.replace(/\s*\|\s*/g, ", ");
}

export function fmtDate(value: string): string {
  return /^\d{4}-\d{2}-\d{2}/.test(value) ? value.slice(0, 10) : value;
}

export function postedLabel(l: Pick<ListingCore, "posted" | "renewed">): string {
  return (l.renewed ? "renewed " : "posted ") + fmtDate(l.posted);
}

/** Tags shown before the title. */
export function titleTags(l: Pick<ListingCore, "promoted" | "type">): string {
  return (l.type === "buy" ? "[WANTED] " : "") + (l.promoted ? "[PROMOTED] " : "");
}

export function eurRateLine(rate: number): string {
  return `1 EUR = ${rate.toFixed(2)} RSD`;
}

const FEATURE_ITEMS_SHOWN = 25;
const ABOUT_MAX = 300;

function renderListing(l: ListingForModel): string {
  const lines: string[] = [`#${l.id} ${titleTags(l)}${l.title}`];

  const second = [priceSegment(l)];
  if (l.condition) second.push(l.condition);
  if (l.location) second.push(fmtLocation(l.location));
  second.push(postedLabel(l) + (l.validUntil ? `, valid until ${fmtDate(l.validUntil)}` : ""));
  second.push(`${fmtNum(l.views)} views, ${fmtNum(l.favorites)} saved`);
  lines.push(second.join(" | "));

  const third = [`${l.categoryName} > ${l.groupName}`, `${l.photoCount} photos`];
  third.push(`pickup: ${l.delivery.localPickup ? "yes" : "no"}, courier: ${l.delivery.courier ? "yes" : "no"}`);
  if (l.immediate) third.push("available now");
  if (l.shop) third.push("KP shop");
  lines.push(third.join(" | "));

  if (l.specs.length > 0) lines.push("Specs: " + l.specs.map((s) => `${s.label} ${s.value}`).join(" | "));
  for (const f of l.features) {
    if (f.items.length === 0) continue;
    const shown = f.items.slice(0, FEATURE_ITEMS_SHOWN).join(", ");
    const more = f.items.length > FEATURE_ITEMS_SHOWN ? ", ..." : "";
    lines.push(`${f.label}: ${shown}${more} (${f.items.length})`);
  }

  const s = l.seller;
  const seller = [`Seller: ${s.username} (id ${s.id})`];
  seller.push(s.business ? (s.companyPib ? `business, PIB ${s.companyPib}` : "business") : "private");
  seller.push(`+${fmtNum(s.reviewsPositive)} / -${fmtNum(s.reviewsNegative)} reviews`);
  if (s.memberSince) seller.push(`member since ${s.memberSince}`);
  const verified = [s.phoneVerified ? "phone verified" : "", s.bankVerified ? "bank verified" : ""].filter(Boolean);
  if (verified.length > 0) seller.push(verified.join(", "));
  if (s.location && s.location !== l.location) seller.push(fmtLocation(s.location));
  if (s.responseInfo) seller.push(s.responseInfo);
  lines.push(seller.join(" | "));
  const about = s.about.replace(/\s+/g, " ").trim();
  if (about) lines.push(`Seller about: ${truncate(about, ABOUT_MAX)}`);

  if (l.description) {
    const cut = l.descriptionTruncated ? " ... (cut; raise descriptionMaxChars for more)" : "";
    // Blank lines separate listings, so the description keeps single line breaks only.
    lines.push(`Description: ${l.description.replace(/\s*\n\s*/g, "\n").trim()}${cut}`);
  }
  lines.push(l.url);
  return lines.join("\n");
}

function truncate(text: string, max: number): string {
  return text.length > max ? text.slice(0, max).trimEnd() + "..." : text;
}

/** Text block for get_kp_listings: one block per listing, then failures and the rate. */
export function renderListings(out: ListingsOutput): string {
  const blocks = out.listings.map(renderListing);
  if (out.failed && out.failed.length > 0) {
    blocks.push(out.failed.map((f) => `Unavailable: ${f.ref} (${f.reason}): ${f.message}`).join("\n"));
  }
  blocks.push(eurRateLine(out.eurRate));
  return blocks.join("\n\n");
}
