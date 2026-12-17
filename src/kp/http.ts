import { envPositiveInt, WindowBudget } from "../rate-limit.js";
import { onKpReset } from "./cache.js";
import { captureSideData, getReduxState, parseNextData, type UnknownRecord } from "./nextdata.js";
import { KP_ORIGIN } from "./urls.js";

export const BROWSER_HEADERS: Record<string, string> = {
  "User-Agent":
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
  Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
  "Accept-Language": "en-US,en;q=0.7,sr;q=0.6",
  // KP's anti-bot is more lenient on requests that look like a real Chrome navigation.
  "Sec-Ch-Ua": '"Chromium";v="120", "Google Chrome";v="120", "Not?A_Brand";v="24"',
  "Sec-Ch-Ua-Mobile": "?0",
  "Sec-Ch-Ua-Platform": '"macOS"',
  "Sec-Fetch-Dest": "document",
  "Sec-Fetch-Mode": "navigate",
  "Sec-Fetch-Site": "none",
  "Sec-Fetch-User": "?1",
  "Upgrade-Insecure-Requests": "1",
};

const REQUEST_TIMEOUT_MS = 12_000;
const RETRY_DELAY_MS = 400;

export class KpFetchError extends Error {
  constructor(message: string, readonly status: number | null) {
    super(message);
    this.name = "KpFetchError";
  }
}

export const KP_BUSY_MESSAGE = "The server is busy (its KP request budget is used up); try again in a minute.";

/** The global page budget or the request queue is full; the call fails now instead of waiting. */
export class KpBusyError extends KpFetchError {
  constructor() {
    super(KP_BUSY_MESSAGE, null);
    this.name = "KpBusyError";
  }
}

export const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

function envInt(name: string, fallback: number): number {
  const value = Number(process.env[name]);
  return Number.isInteger(value) && value >= 0 ? value : fallback;
}

/**
 * Caps requests in flight, spaces their starts and bounds the waiting queue (KpBusyError when full).
 * Limits are read per use so tests can change them.
 */
export class Limiter {
  private active = 0;
  private lastStart = 0;
  private readonly queue: (() => void)[] = [];
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly maxActive: () => number,
    private readonly minIntervalMs: () => number,
    private readonly maxQueued: number = Number.POSITIVE_INFINITY,
  ) {}

  async run<T>(task: () => Promise<T>): Promise<T> {
    if (this.queue.length >= this.maxQueued) throw new KpBusyError();
    await new Promise<void>((resolve) => {
      this.queue.push(resolve);
      this.pump();
    });
    try {
      return await task();
    } finally {
      this.active -= 1;
      this.pump();
    }
  }

  private pump(): void {
    if (this.timer) return;
    while (this.queue.length > 0 && this.active < Math.max(1, this.maxActive())) {
      const wait = this.lastStart + this.minIntervalMs() - Date.now();
      if (wait > 0) {
        this.timer = setTimeout(() => {
          this.timer = null;
          this.pump();
        }, wait);
        return;
      }
      const next = this.queue.shift();
      if (!next) return;
      this.active += 1;
      this.lastStart = Date.now();
      next();
    }
  }
}

const MAX_QUEUED_PAGES = 30;

export const pageLimiter = new Limiter(
  () => envInt("KP_MAX_CONCURRENCY", 3),
  () => envInt("KP_MIN_INTERVAL_MS", 150),
  MAX_QUEUED_PAGES,
);

/** Global cap on KP page requests per minute, shared by every client of a public server. */
export const pageBudget = new WindowBudget(() => envPositiveInt("KP_MAX_PAGES_PER_MINUTE", 60));

/** Separate limiter for image downloads (images.kupujemprodajem.com). */
export const imageLimiter = new Limiter(() => 8, () => 0);

/**
 * Process-wide cookie jar. KP serves a stripped page (no `search.byId` / `ad.byId`)
 * to a fresh session, mostly from datacenter IPs, and hydrates the state once the
 * request carries the session cookie the first response set.
 */
const cookieJar = new Map<string, string>();
let cookieGeneration = 0;
let warmupPromise: Promise<void> | null = null;
let refreshPromise: Promise<void> | null = null;

onKpReset(() => {
  cookieJar.clear();
  cookieGeneration = 0;
  warmupPromise = null;
  refreshPromise = null;
  pageBudget.reset();
});

function cookieHeader(): string {
  return Array.from(cookieJar.entries()).map(([k, v]) => `${k}=${v}`).join("; ");
}

function ingestSetCookie(headers: Headers): void {
  const all = typeof headers.getSetCookie === "function"
    ? headers.getSetCookie()
    : (headers.get("set-cookie") ?? "").split(/,(?=\s*[^;,\s]+=)/).filter((s) => s.length > 0);
  for (const raw of all) {
    const [pair] = raw.split(";");
    if (!pair) continue;
    const eq = pair.indexOf("=");
    if (eq <= 0) continue;
    const name = pair.slice(0, eq).trim();
    const value = pair.slice(eq + 1).trim();
    if (value) cookieJar.set(name, value);
    else cookieJar.delete(name);
  }
}

export interface FetchedPage {
  status: number;
  html: string;
  finalUrl: string;
}

async function fetchOnce(url: string): Promise<FetchedPage> {
  const generation = cookieGeneration;
  const headers: Record<string, string> = { ...BROWSER_HEADERS };
  const cookie = cookieHeader();
  if (cookie) headers["Cookie"] = cookie;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(url, { headers, redirect: "follow", signal: controller.signal });
    // Cookies from a request that started before a session refresh belong to the old session.
    if (generation === cookieGeneration) ingestSetCookie(res.headers);
    const html = await res.text();
    return { status: res.status, html, finalUrl: res.url || url };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * GET a KP page through the limiter. A 404 is returned as a value (removed listings);
 * a network error or 5xx is retried once after 400 ms; other statuses throw KpFetchError.
 * Every attempt spends the page budget; KpBusyError when it is spent or the queue is full.
 */
export async function fetchPage(url: string): Promise<FetchedPage> {
  let page: FetchedPage | null = null;
  let failure: unknown = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    if (attempt > 0) await sleep(RETRY_DELAY_MS);
    if (!pageBudget.tryTake()) throw new KpBusyError();
    try {
      page = await pageLimiter.run(() => fetchOnce(url));
      failure = null;
      if (page.status < 500) break;
    } catch (error) {
      if (error instanceof KpBusyError) throw error;
      failure = error;
      page = null;
    }
  }
  if (!page) {
    const reason = failure instanceof Error ? failure.message : String(failure);
    throw new KpFetchError(`KP request failed for ${url}: ${reason}`, null);
  }
  if ((page.status >= 200 && page.status < 300) || page.status === 404) return page;
  throw new KpFetchError(`KP answered HTTP ${page.status} for ${url}`, page.status);
}

/** Hit the home page once so the first real request carries a session cookie. */
async function ensureWarmedUp(): Promise<void> {
  if (cookieJar.size > 0) return;
  if (warmupPromise) return warmupPromise;
  warmupPromise = fetchPage(`${KP_ORIGIN}/`)
    .then(() => undefined, () => undefined)
    .finally(() => {
      warmupPromise = null;
    });
  return warmupPromise;
}

async function refreshSession(): Promise<void> {
  if (refreshPromise) return refreshPromise;
  refreshPromise = (async () => {
    cookieGeneration += 1;
    cookieJar.clear();
    await fetchPage(`${KP_ORIGIN}/`).catch(() => undefined);
  })().finally(() => {
    refreshPromise = null;
  });
  return refreshPromise;
}

export interface KpPageState {
  status: number;
  finalUrl: string;
  nextData: UnknownRecord | null;
  state: UnknownRecord;            // Redux state; {} when the page had none
}

async function loadState(url: string): Promise<KpPageState> {
  const page = await fetchPage(url);
  const nextData = parseNextData(page.html);
  const state = nextData ? getReduxState(nextData) : {};
  if (nextData) captureSideData(state);
  return { status: page.status, finalUrl: page.finalUrl, nextData, state };
}

/**
 * Fetch a KP page and return its Redux state. `isComplete` tells a hydrated page from
 * KP's stripped shell; a stripped page is retried, then retried after a session refresh.
 * 404 pages are returned as they are.
 */
export async function fetchKpState(url: string, isComplete: (state: UnknownRecord) => boolean): Promise<KpPageState> {
  await ensureWarmedUp();
  const done = (p: KpPageState): boolean => p.status === 404 || (p.nextData !== null && isComplete(p.state));
  let page = await loadState(url);
  if (done(page)) return page;
  // A stripped response usually sets the cookie the next call needs.
  await sleep(100);
  page = await loadState(url);
  if (done(page)) return page;
  await refreshSession();
  page = await loadState(url);
  if (done(page)) return page;
  throw new KpFetchError("KP returned a stripped page after a session refresh", page.status);
}
