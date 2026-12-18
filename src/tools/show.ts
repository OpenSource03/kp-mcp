import { getUiCapability, RESOURCE_MIME_TYPE, registerAppResource, registerAppTool } from "@modelcontextprotocol/ext-apps/server";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";

import {
  type FailureMessages, INCOMPLETE_MESSAGE, isCompleteListing, renderShowConfirmation, renderShowMarkdown, unavailableLines,
} from "../format/show-text.js";
import { eurRate } from "../kp/currency.js";
import { isAllowedImageUrl, loadImages, type LoadedImages } from "../kp/images.js";
import { getListings } from "../kp/listing-service.js";
import { ListingRef } from "./listings.js";
import type { Annotation, ListingDetail, ListingResult, ShowItem, ShowListing, ShowPayload } from "../types.js";
import { getWidgets, WIDGET_URIS } from "../widgets.js";

/** Where first-paint previews travel: result _meta (default) or structuredContent.previews. */
export const PREVIEW_CARRIER: "meta" | "structured" = "meta";
export const PREVIEWS_META_KEY = "io.osrc.kp/previews";
export const PREVIEW_BUDGET_CHARS = 420_000;
export const PREVIEW_DEADLINE_MS = 2_500;
/** Budget for one kp_load_images response; hosts cap results at roughly 1 MB. */
export const LOAD_BUDGET_CHARS = 590_000;
export const LOAD_DEADLINE_MS = 8_000;
const BIG_PREVIEW_MAX_CHARS = Math.ceil((160 * 1024 * 4) / 3) + 32;
const DESCRIPTION_MAX_CHARS = 4_000;
const MAX_PHOTOS = 30;
const THUMB = "tmb-300x300-";
const BIG = "big-";
const KP_IMAGE_ORIGIN = "https://images.kupujemprodajem.com";

const Annotated = z.object({
  id: ListingRef.describe("Listing id or KP listing URL."),
  verdict: z.string().trim().max(90).optional().describe("One-line headline of your opinion."),
  note: z.string().trim().max(500).optional().describe("1 to 3 sentences of commentary."),
  pros: z.array(z.string().trim().max(90)).max(5).optional(),
  cons: z.array(z.string().trim().max(90)).max(5).optional(),
  label: z.string().trim().max(28).optional().describe("Short chip, e.g. \"Najjeftiniji\" or \"Best value\"."),
  tone: z.enum(["positive", "neutral", "warning"]).optional().describe("Chip colour, default neutral."),
  pick: z.boolean().optional().describe("Your best pick; at most one is honoured (the first)."),
});
type AnnotatedArg = z.infer<typeof Annotated>;

export const ShowInput = {
  listings: z.array(Annotated).min(1).max(12).describe("Listings in display order, best first."),
  title: z.string().trim().max(120).optional(),
  summary: z.string().trim().max(600).optional(),
  layout: z.enum(["auto", "detail", "cards", "compare"]).optional()
    .describe("auto: detail for one, compare for 2 to 3, cards for 4 or more."),
  language: z.enum(["sr", "en"]).optional().describe("Language of the view's own labels; match your annotations."),
};
const ShowSchema = z.object(ShowInput);
export type ShowArgs = z.infer<typeof ShowSchema>;

export const LoadImagesInput = { urls: z.array(z.string().url()).min(1).max(12) };

export const SHOW_DESCRIPTION =
  "Show one or more KP listings to the user in an interactive view. One listing renders as a detail page with a photo " +
  "gallery; several render as cards or a side-by-side comparison. Call it when you present your pick or picks, or listings " +
  "the user asked to see. Do not call it for research. Order \x60listings\x60 best first, add your own \x60verdict\x60, \x60note\x60, " +
  "\x60pros\x60, \x60cons\x60 and a short \x60label\x60, and mark at most one \x60pick\x60. Write annotations in the user's language and " +
  "set \x60language\x60 to match. Afterwards do not repeat the listing details in text; add only what the view does not show.";

export type Layout = ShowPayload["layout"];

/** auto: detail for one available listing, compare for two or three, cards for four or more. */
export function resolveLayout(requested: ShowArgs["layout"], available: number): Layout {
  if (available <= 1) return requested === "cards" ? "cards" : "detail";
  if (requested && requested !== "auto") return requested;
  return available <= 3 ? "compare" : "cards";
}

/** Compact photo references: one directory plus file names; a photo is kept only when all three variants agree. */
export function toShowListing(d: ListingDetail): ShowListing {
  const { photos, description, ...rest } = d;
  let photoDir = "";
  const photoFiles: string[] = [];
  for (const p of photos) {
    if (photoFiles.length >= MAX_PHOTOS) break;
    const slash = p.full.lastIndexOf("/");
    const dir = p.full.slice(0, slash + 1);
    const file = p.full.slice(slash + 1);
    if (slash < 0 || !file || p.thumb !== dir + THUMB + file || p.big !== dir + BIG + file) continue;
    if (!isAllowedImageUrl(p.thumb) || !isAllowedImageUrl(p.big)) continue;
    if (photoDir && dir !== photoDir) continue;
    photoDir = dir;
    photoFiles.push(file);
  }
  const cut = description.length > DESCRIPTION_MAX_CHARS ? description.slice(0, DESCRIPTION_MAX_CHARS - 1).trimEnd() + "…" : description;
  return { ...rest, description: cut, photoCount: photos.length, photoDir, photoFiles };
}

function cleanAnnotation(a: AnnotatedArg, allowPick: boolean): Annotation | undefined {
  const out: Annotation = {};
  if (a.verdict) out.verdict = a.verdict;
  if (a.note) out.note = a.note;
  const pros = (a.pros ?? []).filter((s) => s.length > 0);
  const cons = (a.cons ?? []).filter((s) => s.length > 0);
  if (pros.length) out.pros = pros;
  if (cons.length) out.cons = cons;
  if (a.label) {
    out.label = a.label;
    if (a.tone) out.tone = a.tone;
  }
  if (a.pick && allowPick) out.pick = true;
  return Object.keys(out).length > 0 ? out : undefined;
}

const SR_HINT = /[čćžšđ]|\b(je|nije|za|ali|ili|samo|cena|cenu|dobar|dobra|odličan|odlično|preporuka|prodavac|oglas|stanje|kilometraža|jeftin\w*|skup\w*|vredi|bolji|najbolji)\b/giu;
const EN_HINT = /\b(the|and|is|for|with|but|only|price|good|great|seller|listing|condition|cheap\w*|best|worth|better|value)\b/giu;

/** Language of Claude's own text, or null when it gives no signal. */
export function detectLanguage(texts: string[]): "sr" | "en" | null {
  const text = texts.join(" ").toLowerCase();
  if (!text.trim()) return null;
  const sr = text.match(SR_HINT)?.length ?? 0;
  const en = text.match(EN_HINT)?.length ?? 0;
  if (sr === en) return null;
  return sr > en ? "sr" : "en";
}

function annotationTexts(args: ShowArgs): string[] {
  return [
    args.title ?? "",
    args.summary ?? "",
    ...args.listings.flatMap((l) => [l.verdict ?? "", l.note ?? "", l.label ?? "", ...(l.pros ?? []), ...(l.cons ?? [])]),
  ];
}

function idFromRef(ref: string): number | null {
  const id = Number(ref.match(/(\d{5,})/)?.[1] ?? NaN);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

/** Degraded KP pages can parse as "ok" with no title or a /oglas/0 URL; such a listing is never shown. */
export function sanitizeResults(results: ListingResult[]): ListingResult[] {
  return results.map((r) => {
    if (!r.ok || isCompleteListing(r.listing)) return r;
    const id = Number.isSafeInteger(r.listing.id) && r.listing.id > 0 ? r.listing.id : idFromRef(r.ref);
    return { ok: false, ref: r.ref, id, reason: "fetch_failed", message: INCOMPLETE_MESSAGE };
  });
}

/** Messages worth passing on: the incomplete-data case and the data layer's own fetch_failed text. */
export function failureMessages(results: ListingResult[]): FailureMessages {
  const out = new Map<string, string>();
  for (const r of results) if (!r.ok && r.reason === "fetch_failed" && r.message) out.set(r.ref, r.message);
  return out;
}

export function buildPayload(args: ShowArgs, rawResults: ListingResult[], rate: number): ShowPayload {
  const results = sanitizeResults(rawResults);
  const items: ShowItem[] = [];
  const seen = new Set<number>();
  let pickUsed = false;
  args.listings.forEach((arg, i) => {
    const res = results[i];
    const wantsPick = arg.pick === true && !pickUsed;
    if (!res) return;
    if (res.ok) {
      if (seen.has(res.listing.id)) return;
      seen.add(res.listing.id);
      const annotation = cleanAnnotation(arg, wantsPick);
      if (annotation?.pick) pickUsed = true;
      items.push(annotation ? { status: "ok", listing: toShowListing(res.listing), annotation } : { status: "ok", listing: toShowListing(res.listing) });
    } else {
      const annotation = cleanAnnotation(arg, false);
      const base = { status: "unavailable" as const, ref: res.ref, id: res.id, reason: res.reason };
      items.push(annotation ? { ...base, annotation } : base);
    }
  });
  const available = items.filter((i) => i.status === "ok").length;
  const payload: ShowPayload = {
    v: 2,
    language: args.language ?? detectLanguage(annotationTexts(args)) ?? "en",
    layout: resolveLayout(args.layout, available),
    eurRate: rate,
    items,
  };
  if (args.title) payload.title = args.title;
  if (args.summary) payload.summary = args.summary;
  return payload;
}

export function photoUrl(l: ShowListing, index: number, variant: "thumb" | "big"): string | null {
  const file = l.photoFiles[index];
  return file ? l.photoDir + (variant === "big" ? BIG : THUMB) + file : null;
}

/** First-paint preview URLs in priority order (plan section 6.1). */
export function previewUrls(payload: ShowPayload): string[] {
  const listings = payload.items.flatMap((i) => (i.status === "ok" ? [i.listing] : []));
  const urls: (string | null)[] = [];
  if (payload.layout === "detail") {
    const [first, ...others] = listings;
    if (first) {
      urls.push(photoUrl(first, 0, "big"));
      for (let i = 0; i < 8; i++) urls.push(photoUrl(first, i, "thumb"));
    }
    for (const l of others) urls.push(photoUrl(l, 0, "thumb"));
  } else if (payload.layout === "compare") {
    // Round-robin so every listing gets its first photo before anyone gets a third.
    for (let i = 0; i < 3; i++) for (const l of listings) urls.push(photoUrl(l, i, "thumb"));
  } else {
    for (const l of listings) urls.push(photoUrl(l, 0, "thumb"));
  }
  return [...new Set(urls.filter((u): u is string => u !== null))];
}

export async function loadPreviews(
  payload: ShowPayload,
  load: typeof loadImages,
): Promise<Record<string, string>> {
  const urls = previewUrls(payload);
  if (urls.length === 0) return {};
  // A heavy big- photo must not crowd out the thumbnails: it gets its own capped budget, in parallel.
  const big = urls.filter((u) => u.includes("/" + BIG));
  const rest = urls.filter((u) => !u.includes("/" + BIG));
  const bigBudget = big.length > 0 ? BIG_PREVIEW_MAX_CHARS : 0;
  const opts = { deadlineMs: PREVIEW_DEADLINE_MS };
  const empty: LoadedImages = { images: {}, deferred: [], failed: [] };
  const [bigLoaded, restLoaded] = await Promise.all([
    big.length > 0 ? load(big, { ...opts, budgetChars: bigBudget }) : empty,
    rest.length > 0 ? load(rest, { ...opts, budgetChars: PREVIEW_BUDGET_CHARS - bigBudget }) : empty,
  ]);
  const images = { ...bigLoaded.images, ...restLoaded.images };
  const previews: Record<string, string> = {};
  for (const url of urls) {
    const data = images[url];
    if (data) previews[url] = data;
  }
  return previews;
}

export interface ShowDeps {
  getListings: (refs: (number | string)[]) => Promise<ListingResult[]>;
  loadImages: typeof loadImages;
  eurRate: () => number;
  /** True when the client declared MCP Apps support and will render the view. */
  rendersApps: boolean;
}

export async function buildShowResult(args: ShowArgs, deps: ShowDeps): Promise<CallToolResult> {
  const results = sanitizeResults(await deps.getListings(args.listings.map((l) => l.id)));
  const messages = failureMessages(results);
  const payload = buildPayload(args, results, deps.eurRate());
  if (!payload.items.some((i) => i.status === "ok")) {
    const lines = unavailableLines(payload.items, messages);
    return { isError: true, content: [{ type: "text", text: "None of the listings could be shown:\n" + lines.join("\n") }] };
  }
  if (!deps.rendersApps) {
    return { content: [{ type: "text", text: renderShowMarkdown(payload, messages) }], structuredContent: { ...payload } };
  }
  const previews = await loadPreviews(payload, deps.loadImages);
  const content: CallToolResult["content"] = [{ type: "text", text: renderShowConfirmation(payload, messages) }];
  if (PREVIEW_CARRIER === "structured") return { content, structuredContent: { ...payload, previews } };
  return { content, structuredContent: { ...payload }, _meta: { [PREVIEWS_META_KEY]: previews } };
}

function clientRendersApps(server: McpServer): boolean {
  const ui = getUiCapability(server.server.getClientCapabilities());
  return ui !== undefined && (ui.mimeTypes === undefined || ui.mimeTypes.includes(RESOURCE_MIME_TYPE));
}

const RESOURCE_UI_META = { csp: { resourceDomains: [KP_IMAGE_ORIGIN] }, prefersBorder: false };

/** Registers show_kp_listings, the app-only kp_load_images tool and the ui:// resources. */
export function registerShowTools(server: McpServer): void {
  registerAppTool(
    server,
    "show_kp_listings",
    {
      title: "Show KP listings",
      description: SHOW_DESCRIPTION,
      inputSchema: ShowInput,
      annotations: { title: "Show KP listings", readOnlyHint: true, openWorldHint: true },
      _meta: { ui: { resourceUri: WIDGET_URIS.showcase } },
    },
    async (args) => {
      try {
        return await buildShowResult(args, { getListings, loadImages, eurRate, rendersApps: clientRendersApps(server) });
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return { isError: true, content: [{ type: "text", text: "Could not show the listings: " + message }] };
      }
    },
  );

  // App-only helper: no resourceUri, because it never renders a view of its own (hosts warn when it has one).
  server.registerTool(
    "kp_load_images",
    {
      title: "Load KP images",
      description: "Loads KP listing photos for the KP view. Called by the view, not by the model.",
      inputSchema: LoadImagesInput,
      annotations: { readOnlyHint: true, openWorldHint: true },
      _meta: { ui: { visibility: ["app"] } },
    },
    async ({ urls }) => {
      const loaded = await loadImages(urls, { budgetChars: LOAD_BUDGET_CHARS, deadlineMs: LOAD_DEADLINE_MS });
      return { content: [{ type: "text", text: "ok" }], structuredContent: { ...loaded } };
    },
  );

  registerAppResource(
    server,
    "KP listings view",
    WIDGET_URIS.showcase,
    { description: "Interactive view of KP listings: detail page, cards and comparison.", _meta: { ui: RESOURCE_UI_META } },
    async () => ({
      contents: [{ uri: WIDGET_URIS.showcase, mimeType: RESOURCE_MIME_TYPE, text: getWidgets().showcase, _meta: { ui: RESOURCE_UI_META } }],
    }),
  );

  for (const uri of [WIDGET_URIS.legacySearch, WIDGET_URIS.legacyListing]) {
    registerAppResource(
      server,
      uri === WIDGET_URIS.legacySearch ? "KP search (old view)" : "KP listing (old view)",
      uri,
      { description: "Placeholder for views created by an older version.", _meta: { ui: { prefersBorder: false } } },
      async () => ({ contents: [{ uri, mimeType: RESOURCE_MIME_TYPE, text: getWidgets().legacy }] }),
    );
  }
}
