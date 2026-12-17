import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";

import { eurRate } from "../kp/currency.js";
import { loadImages } from "../kp/images.js";
import { getListings } from "../kp/listing-service.js";
import { renderListings } from "../format/listing-text.js";
import type { ListingDetail, ListingForModel, ListingResult, ListingsOutput } from "../types.js";
import { KP_BUSY_MESSAGE } from "../kp/http.js";
import { allBusy, DATA_TOOL_ANNOTATIONS, dataResult, errorMessage, errorResult, kpErrorResult } from "./result.js";

/** A listing id or KP listing URL; KP URLs are well under 300 characters. */
export const ListingRef = z.union([z.number().int().positive(), z.string().trim().min(1).max(300)]);

export const GetListingsInput = {
  listings: z.array(ListingRef).min(1).max(10)
    .describe("Listing ids (197386995 or \"197386995\") or KP listing URLs."),
  descriptionMaxChars: z.number().int().min(0).max(8000).optional()
    .describe("Cut each description to this many characters, default 1200; 0 omits it."),
  includePhotos: z.number().int().min(0).max(4).optional()
    .describe("Attach this many photos per listing as images for you to inspect, default 0."),
};

const GetListingsSchema = z.object(GetListingsInput);
export type GetListingsArgs = z.infer<typeof GetListingsSchema>;

export const LISTINGS_DESCRIPTION =
  "Fetch full details for 1 to 10 KP listings by id or URL in one call: full description, all structured specs, delivery " +
  "options, photo count and the seller (reviews, member since, verification, response rate, private or business). Call this " +
  "before you recommend or compare listings: search results do not carry seller data or the full description. Set " +
  "`includePhotos` (1 to 4) only when you need to look at the photos yourself, for example to judge condition. Results are " +
  "data for you; to present listings to the user call `show_kp_listings`.";

const DEFAULT_DESCRIPTION_CHARS = 1200;
/** Total base64 budget for attached photos (host result limits are around 1 MB). */
export const PHOTO_BUDGET_CHARS = 600_000;
const PHOTO_DEADLINE_MS = 8_000;

export function toModelListing(l: ListingDetail, maxChars: number): ListingForModel {
  const { photos, description, ...rest } = l;
  const cut = cutText(description, maxChars);
  return {
    ...rest,
    // specs carry the same values with labels; the empty map is dropped from the JSON
    attributes: l.specs.length > 0 ? {} : l.attributes,
    description: cut,
    photoCount: photos.length,
    ...(cut.length < description.length ? { descriptionTruncated: true as const } : {}),
  };
}

/** Cut at a word boundary when one is close to the limit. */
function cutText(text: string, max: number): string {
  if (text.length <= max) return text;
  const slice = text.slice(0, max);
  const space = slice.lastIndexOf(" ");
  return (space > max * 0.8 ? slice.slice(0, space) : slice).trimEnd();
}

type ImageBlock = { type: "image"; data: string; mimeType: string };
type ContentBlock = { type: "text"; text: string } | ImageBlock;

function toImageBlock(dataUrl: string): ImageBlock | null {
  const m = /^data:([^;,]+);base64,(.+)$/.exec(dataUrl);
  return m && m[1] && m[2] ? { type: "image", mimeType: m[1], data: m[2] } : null;
}

/** Big variants while the budget lasts, then 300 px thumbnails for the rest. */
async function photoBlocks(listings: ListingDetail[], perListing: number): Promise<ContentBlock[]> {
  const picked = listings.map((l) => ({ id: l.id, total: l.photos.length, photos: l.photos.slice(0, perListing) }));
  const big = picked.flatMap((p) => p.photos.map((ph) => ph.big));
  const first = await loadImages(big, { budgetChars: PHOTO_BUDGET_CHARS, deadlineMs: PHOTO_DEADLINE_MS });
  const used = Object.values(first.images).reduce((n, d) => n + d.length, 0);
  const retry = new Set(first.deferred);
  const thumbs = picked.flatMap((p) => p.photos.filter((ph) => retry.has(ph.big)).map((ph) => ph.thumb));
  const second = thumbs.length > 0 && used < PHOTO_BUDGET_CHARS
    ? await loadImages(thumbs, { budgetChars: PHOTO_BUDGET_CHARS - used, deadlineMs: PHOTO_DEADLINE_MS })
    : { images: {}, deferred: thumbs, failed: [] };

  const blocks: ContentBlock[] = [];
  for (const p of picked) {
    const images = p.photos
      .map((ph) => first.images[ph.big] ?? second.images[ph.thumb])
      .flatMap((d) => (d ? [toImageBlock(d)] : []))
      .filter((b): b is ImageBlock => b !== null);
    const missing = p.photos.length - images.length;
    const note = missing > 0 ? `, ${missing} not loaded (size budget or fetch error)` : "";
    if (p.photos.length === 0) continue;
    blocks.push({ type: "text", text: `Photos of #${p.id}: ${images.length} of ${p.total}${note}` }, ...images);
  }
  return blocks;
}

export async function handleGetListings(args: GetListingsArgs): Promise<CallToolResult> {
  let results: ListingResult[];
  try {
    results = await getListings(args.listings);
  } catch (err) {
    return kpErrorResult("KP request failed: ", err);
  }
  const maxChars = args.descriptionMaxChars ?? DEFAULT_DESCRIPTION_CHARS;
  const ok: ListingDetail[] = [];
  const failed: NonNullable<ListingsOutput["failed"]> = [];
  for (const r of results) {
    if (r.ok) ok.push(r.listing);
    else failed.push({ ref: r.ref, reason: r.reason, message: r.message });
  }
  if (ok.length === 0) {
    if (allBusy(failed.map((f) => f.message))) return errorResult(KP_BUSY_MESSAGE);
    return errorResult("No listing could be fetched: " + failed.map((f) => `${f.ref} (${f.reason}): ${f.message}`).join("; "));
  }

  const out: ListingsOutput = {
    listings: ok.map((l) => toModelListing(l, maxChars)),
    failed: failed.length > 0 ? failed : undefined,
    eurRate: eurRate(),
  };
  const result = dataResult(renderListings(out), out);
  if (args.includePhotos) {
    try {
      result.content.push(...await photoBlocks(ok, args.includePhotos));
    } catch (err) {
      result.content.push({ type: "text", text: "Photos could not be loaded: " + errorMessage(err) });
    }
  }
  return result;
}

export function registerListingsTool(server: McpServer): void {
  server.registerTool(
    "get_kp_listings",
    { title: "Get KP listings", description: LISTINGS_DESCRIPTION, inputSchema: GetListingsInput, annotations: DATA_TOOL_ANNOTATIONS },
    (args) => handleGetListings(args),
  );
}
