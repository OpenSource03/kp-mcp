/** Image fetching for the showcase view: allowlisted KP photo URLs in, data URLs out. */
import { envPositiveInt, WindowBudget } from "../rate-limit.js";
import { onKpReset } from "./cache.js";
import { BROWSER_HEADERS, imageLimiter } from "./http.js";

export interface LoadedImages {
  images: Record<string, string>;
  deferred: string[];
  failed: string[];
}

const IMAGE_HOST = "images.kupujemprodajem.com";
const MAX_URL_LENGTH = 512;
const MAX_BYTES = 300 * 1024;
const REQUEST_TIMEOUT_MS = 10_000;
const CACHE_MAX_BYTES = 48 * 1024 * 1024;
const FAILURE_TTL_MS = 5 * 60_000;
const ALLOWED_TYPES = new Set(["image/webp", "image/jpeg", "image/png", "image/gif", "image/avif"]);

/** Global cap on image downloads per minute; cache hits are free. */
const imageBudget = new WindowBudget(() => envPositiveInt("KP_MAX_IMAGES_PER_MINUTE", 240));

/**
 * True only for https://images.kupujemprodajem.com/photos/... with no credentials, port, traversal,
 * query or fragment (which would bypass the cache). This is what stops kp_load_images from being an open proxy.
 */
export function isAllowedImageUrl(url: string): boolean {
  if (typeof url !== "string" || url.length > MAX_URL_LENGTH || url.includes("?") || url.includes("#")) return false;
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  return (
    u.protocol === "https:" &&
    u.hostname === IMAGE_HOST &&
    u.port === "" &&
    u.username === "" &&
    u.password === "" &&
    u.pathname.startsWith("/photos/") &&
    !u.pathname.includes("..") &&
    !u.pathname.includes("%2e") &&
    !u.pathname.includes("%2E") &&
    // The raw input must already be canonical, so the URL we fetch is the URL we checked.
    u.href === url
  );
}

// `busy`: the image budget was spent; reported as failed but not remembered as a broken URL.
type FetchOutcome = { ok: true; dataUrl: string } | { ok: false; busy?: true };

// LRU by insertion order: a hit is re-inserted at the end.
const cache = new Map<string, string>();
let cacheBytes = 0;
const failures = new Map<string, number>();
const inFlight = new Map<string, Promise<FetchOutcome>>();

function cacheGet(url: string): string | undefined {
  const hit = cache.get(url);
  if (hit !== undefined) {
    cache.delete(url);
    cache.set(url, hit);
  }
  return hit;
}

function cachePut(url: string, dataUrl: string): void {
  if (cache.has(url)) return;
  cache.set(url, dataUrl);
  cacheBytes += dataUrl.length;
  for (const [key, value] of cache) {
    if (cacheBytes <= CACHE_MAX_BYTES) break;
    cache.delete(key);
    cacheBytes -= value.length;
  }
}

function recentlyFailed(url: string): boolean {
  const at = failures.get(url);
  if (at === undefined) return false;
  if (Date.now() - at < FAILURE_TTL_MS) return true;
  failures.delete(url);
  return false;
}

/** Clears the in-memory caches; for tests. */
export function resetImageCache(): void {
  cache.clear();
  cacheBytes = 0;
  failures.clear();
  inFlight.clear();
  imageBudget.reset();
}
onKpReset(resetImageCache);

async function readCapped(res: Response): Promise<Uint8Array | null> {
  const declared = Number(res.headers.get("content-length") ?? "0");
  if (declared > MAX_BYTES) return null;
  if (!res.body) return null;
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_BYTES) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

async function fetchImage(url: string): Promise<FetchOutcome> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      redirect: "error",
      headers: {
        accept: "image/webp,image/avif,image/jpeg,image/png,image/*;q=0.8",
        referer: "https://www.kupujemprodajem.com/",
        "user-agent": BROWSER_HEADERS["User-Agent"] ?? "Mozilla/5.0",
      },
    });
    if (!res.ok) return { ok: false };
    const type = (res.headers.get("content-type") ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
    if (!ALLOWED_TYPES.has(type)) return { ok: false };
    const bytes = await readCapped(res);
    if (!bytes || bytes.byteLength === 0) return { ok: false };
    return { ok: true, dataUrl: "data:" + type + ";base64," + Buffer.from(bytes).toString("base64") };
  } catch {
    return { ok: false };
  } finally {
    clearTimeout(timer);
  }
}

function getImage(url: string): Promise<FetchOutcome> {
  const cached = cacheGet(url);
  if (cached !== undefined) return Promise.resolve({ ok: true, dataUrl: cached });
  const pending = inFlight.get(url);
  if (pending) return pending;
  if (!imageBudget.tryTake()) return Promise.resolve({ ok: false, busy: true });
  const task = imageLimiter.run(() => fetchImage(url)).then((outcome) => {
    inFlight.delete(url);
    if (outcome.ok) cachePut(url, outcome.dataUrl);
    else failures.set(url, Date.now());
    return outcome;
  });
  inFlight.set(url, task);
  return task;
}

/**
 * Loads allowlisted images as data URLs, in input order, until the summed data URL length would
 * pass budgetChars. Images over budget or not ready by the deadline go to deferred (a later call
 * finds them cached); disallowed, broken, oversized or non-image URLs go to failed.
 */
export async function loadImages(
  urls: string[],
  opts: { budgetChars: number; deadlineMs: number },
): Promise<LoadedImages> {
  const result: LoadedImages = { images: {}, deferred: [], failed: [] };
  const unique = [...new Set(urls)];
  const tasks = new Map<string, Promise<FetchOutcome>>();
  for (const url of unique) {
    if (!isAllowedImageUrl(url) || recentlyFailed(url)) continue;
    tasks.set(url, getImage(url));
  }

  const settled = new Map<string, FetchOutcome>();
  for (const [url, task] of tasks) void task.then((outcome) => settled.set(url, outcome));
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, Math.max(0, opts.deadlineMs));
  });
  await Promise.race([Promise.allSettled(tasks.values()).then(() => undefined), deadline]);
  clearTimeout(timer);
  // Let resolved promises run their settle callbacks before reading the map.
  await Promise.resolve();

  let used = 0;
  let full = false;
  for (const url of unique) {
    const task = tasks.get(url);
    if (!task) {
      result.failed.push(url);
      continue;
    }
    const outcome = settled.get(url);
    if (!outcome) {
      result.deferred.push(url);
    } else if (!outcome.ok) {
      result.failed.push(url);
    } else if (full || used + outcome.dataUrl.length > opts.budgetChars) {
      // Keep priority order: once one image does not fit, later ones wait too.
      full = true;
      result.deferred.push(url);
    } else {
      used += outcome.dataUrl.length;
      result.images[url] = outcome.dataUrl;
    }
  }
  return result;
}
