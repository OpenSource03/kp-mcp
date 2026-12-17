/** Text side of show_kp_listings: a short confirmation for MCP Apps hosts, full Markdown for the rest. */
import type { Annotation, ListingFailure, ShowItem, ShowListing, ShowPayload } from "../types.js";

type Lang = ShowPayload["language"];

const LABELS = {
  sr: {
    pick: "Preporuka",
    open: "Otvori na KP",
    seller: "Prodavac",
    private: "privatno lice",
    business: "firma",
    since: "na KP od",
    phone: "verifikovan telefon",
    bank: "verifikovan račun",
    renewed: "obnovljen",
    posted: "postavljen",
    views: "pregleda",
    saved: "sačuvalo",
    photos: "fotografija",
    pickup: "lično preuzimanje",
    courier: "dostava",
    unavailable: "Nedostupno",
    pros: "Prednosti",
    cons: "Mane",
    conditions: { new: "novo", "as-new": "kao novo", used: "polovno", damaged: "oštećeno" },
    reasons: { not_found: "uklonjen ili ne postoji", invalid_ref: "neispravan ID ili link", fetch_failed: "nije moguće učitati" },
  },
  en: {
    pick: "Top pick",
    open: "Open on KP",
    seller: "Seller",
    private: "private seller",
    business: "business",
    since: "on KP since",
    phone: "phone verified",
    bank: "bank account verified",
    renewed: "renewed",
    posted: "posted",
    views: "views",
    saved: "saved",
    photos: "photos",
    pickup: "local pickup",
    courier: "courier delivery",
    unavailable: "Unavailable",
    pros: "Pros",
    cons: "Cons",
    conditions: { new: "new", "as-new": "as new", used: "used", damaged: "damaged" },
    reasons: { not_found: "removed or not found", invalid_ref: "not a KP listing id or URL", fetch_failed: "could not be loaded" },
  },
} as const;

const MODEL_REASONS: Record<ListingFailure, string> = {
  not_found: "removed or not found",
  invalid_ref: "not a KP listing id or URL",
  fetch_failed: "could not be loaded, try again later",
};

function itemTag(item: ShowItem): string {
  return item.status === "ok" ? "#" + item.listing.id : item.id !== null ? "#" + item.id : JSON.stringify(item.ref);
}

/** Reasons for every unavailable item, for the model. */
export function unavailableLine(items: ShowItem[]): string {
  const bad = items.filter((i) => i.status === "unavailable");
  if (bad.length === 0) return "";
  return "Unavailable: " + bad.map((i) => itemTag(i) + " (" + (i.status === "unavailable" ? MODEL_REASONS[i.reason] : "") + ")").join(", ") + ".";
}

/** What the model reads when the host renders the view: enough to refer to the items, nothing to repeat. */
export function renderShowConfirmation(payload: ShowPayload): string {
  const shown = payload.items.flatMap((item, n) =>
    item.status === "ok" ? [String(n + 1) + ") #" + item.listing.id + " " + item.listing.title + ", " + item.listing.priceText] : [],
  );
  const parts = ["Shown to the user in the KP view (" + payload.layout + "): " + shown.join("; ") + "."];
  const bad = unavailableLine(payload.items);
  if (bad) parts.push(bad);
  parts.push("The user can already see photos, specs, seller and your notes; do not repeat them.");
  return parts.join(" ");
}

function fmtInt(n: number, lang: Lang): string {
  return Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, lang === "sr" ? "." : ",");
}

function convertedPrice(l: ShowListing, eurRate: number, lang: Lang): string {
  if (l.price === null || l.currency === null) return "";
  if (l.currency === "eur") return "≈ " + fmtInt(l.price * eurRate, lang) + (lang === "sr" ? " din" : " RSD");
  const eur = l.priceEur ?? l.price / eurRate;
  return "≈ " + fmtInt(eur, lang) + (lang === "sr" ? " €" : " EUR");
}

// Listing and annotation text is untrusted; keep it from breaking out of the Markdown structure.
function md(text: string): string {
  return text.replace(/\s+/g, " ").replace(/([\\\x60*_[\]<>#|])/g, "\\$1").trim();
}

function annotationLines(a: Annotation | undefined, lang: Lang): string[] {
  if (!a) return [];
  const L = LABELS[lang];
  const out: string[] = [];
  const head = [a.verdict ? "**" + md(a.verdict) + "**" : "", a.label ? "[" + md(a.label) + "]" : ""].filter(Boolean).join(" ");
  if (head) out.push(head);
  if (a.note) out.push(md(a.note));
  if (a.pros?.length) out.push(L.pros + ": " + a.pros.map((p) => "✓ " + md(p)).join(" · "));
  if (a.cons?.length) out.push(L.cons + ": " + a.cons.map((c) => "✗ " + md(c)).join(" · "));
  return out;
}

function listingBlock(l: ShowListing, a: Annotation | undefined, n: number, payload: ShowPayload): string {
  const lang = payload.language;
  const L = LABELS[lang];
  const conv = convertedPrice(l, payload.eurRate, lang);
  const lines: string[] = [];
  lines.push("### " + n + ". " + (a?.pick ? "★ " + L.pick + ": " : "") + md(l.title));
  lines.push("**" + md(l.priceText) + "**" + (conv ? " (" + conv + ")" : "") + (l.pricePerUnit ? " · " + md(l.pricePerUnit) : ""));
  lines.push(...annotationLines(a, lang));
  const facts = [
    l.condition ? L.conditions[l.condition] : "",
    md(l.location.replace(" | ", ", ")),
    (l.renewed ? L.renewed : L.posted) + " " + l.posted.slice(0, 10),
    fmtInt(l.views, lang) + " " + L.views + ", " + fmtInt(l.favorites, lang) + " " + L.saved,
    l.photoCount > 0 ? l.photoCount + " " + L.photos : "",
  ].filter(Boolean);
  lines.push(facts.join(" · "));
  if (l.specs.length > 0) lines.push(l.specs.slice(0, 10).map((s) => md(s.label) + ": " + md(s.value)).join(" · "));
  const delivery = [l.delivery.localPickup ? L.pickup : "", l.delivery.courier ? L.courier : ""].filter(Boolean);
  const s = l.seller;
  const seller = [
    md(s.username),
    "+" + s.reviewsPositive + " / -" + s.reviewsNegative,
    s.business ? L.business : L.private,
    s.memberSince ? L.since + " " + s.memberSince.slice(0, 4) : "",
    s.phoneVerified ? L.phone : "",
    s.bankVerified ? L.bank : "",
  ].filter(Boolean);
  lines.push(L.seller + ": " + seller.join(", ") + (delivery.length ? " · " + delivery.join(", ") : ""));
  lines.push("[" + L.open + "](" + l.url + ")");
  return lines.join("  \n");
}

/** Full Markdown rendering for hosts without MCP Apps: the user sees this text instead of the view. */
export function renderShowMarkdown(payload: ShowPayload): string {
  const lang = payload.language;
  const L = LABELS[lang];
  const out: string[] = [];
  if (payload.title) out.push("## " + md(payload.title));
  if (payload.summary) out.push(md(payload.summary));
  payload.items.forEach((item, i) => {
    if (item.status === "ok") {
      out.push(listingBlock(item.listing, item.annotation, i + 1, payload));
    } else {
      const lines = ["### " + (i + 1) + ". " + L.unavailable + ": " + itemTag(item) + " (" + L.reasons[item.reason] + ")"];
      lines.push(...annotationLines(item.annotation, lang));
      out.push(lines.join("  \n"));
    }
  });
  out.push("_This client cannot render the KP view, so the user has not seen these listings yet: present them in your reply._");
  return out.join("\n\n");
}
