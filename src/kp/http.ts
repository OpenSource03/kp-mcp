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

/** KP kept sending a stripped or placeholder page through the whole recovery ladder. */
export class KpDegradedError extends KpFetchError {
  constructor(message: string, readonly problem: string, status: number) {
    super(message, status);
    this.name = "KpDegradedError";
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
      const interval = this.minIntervalMs();
      // Clamped so a clock that moves backwards cannot stall the queue for the size of the jump.
      const wait = Math.min(interval, this.lastStart + interval - Date.now());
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
  () => envInt("KP_MAX_CONCURRENCY", 2),
  () => envInt("KP_MIN_INTERVAL_MS", 250),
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
let sessionStartedAt: number | null = null;
let warmupPromise: Promise<void> | null = null;
let refreshPromise: Promise<void> | null = null;

onKpReset(() => {
  cookieJar.clear();
  cookieGeneration = 0;
  sessionStartedAt = null;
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
  if (cookieJar.size > 0 && sessionStartedAt === null) sessionStartedAt = Date.now();
}

function clearSession(): void {
  cookieGeneration += 1;
  cookieJar.clear();
  sessionStartedAt = null;
}

/** Cookie names only (never values), for logs. */
function cookieNames(): string {
  return cookieJar.size > 0 ? Array.from(cookieJar.keys()).join(",") : "none";
}

export interface FetchedPage {
  status: number;
  html: string;
  finalUrl: string;
}

export interface FetchOptions {
  /** false: send no Cookie header and ignore Set-Cookie (a fresh, anonymous request). */
  cookies?: boolean;
}

async function fetchOnce(url: string, withCookies: boolean): Promise<FetchedPage> {
  const generation = cookieGeneration;
  const headers: Record<string, string> = { ...BROWSER_HEADERS };
  const cookie = withCookies ? cookieHeader() : "";
  if (cookie) headers["Cookie"] = cookie;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(url, { headers, redirect: "follow", signal: controller.signal });
    // Cookies from a request that started before a session refresh belong to the old session.
    if (withCookies && generation === cookieGeneration) ingestSetCookie(res.headers);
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
export async function fetchPage(url: string, options: FetchOptions = {}): Promise<FetchedPage> {
  const withCookies = options.cookies !== false;
  let page: FetchedPage | null = null;
  let failure: unknown = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    if (attempt > 0) await sleep(RETRY_DELAY_MS);
    if (!pageBudget.tryTake()) throw new KpBusyError();
    try {
      page = await pageLimiter.run(() => fetchOnce(url, withCookies));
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

function sessionMaxAgeMs(): number {
  return envInt("KP_SESSION_MAX_AGE_MINUTES", 30) * 60_000;
}

/**
 * Hit the home page once so the first real request carries a session cookie. A session
 * older than KP_SESSION_MAX_AGE_MINUTES is dropped first: long-lived sessions drift into
 * KP's degraded pages on a server that runs for days.
 */
async function ensureWarmedUp(): Promise<void> {
  if (cookieJar.size > 0 && sessionStartedAt !== null && Date.now() - sessionStartedAt > sessionMaxAgeMs()) clearSession();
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
    clearSession();
    await fetchPage(`${KP_ORIGIN}/`).catch(() => undefined);
  })().finally(() => {
    refreshPromise = null;
  });
  return refreshPromise;
}

/** Drop the session and warm up a new one (used to double-check a zero-result search). */
export async function startFreshSession(): Promise<void> {
  await refreshSession();
}

export interface KpPageState {
  status: number;
  finalUrl: string;
  nextData: UnknownRecord | null;
  state: UnknownRecord;            // Redux state; {} when the page had none
}

async function loadState(url: string, options: FetchOptions = {}): Promise<KpPageState> {
  const page = await fetchPage(url, options);
  const nextData = parseNextData(page.html);
  const state = nextData ? getReduxState(nextData) : {};
  if (nextData) captureSideData(state);
  return { status: page.status, finalUrl: page.finalUrl, nextData, state };
}

/** What is wrong with a page, or null when it is usable (validity is decided by the caller's check). */
export type PageProblem = (state: UnknownRecord) => string | null;

function pathOf(url: string): string {
  try {
    const u = new URL(url);
    return u.pathname + u.search;
  } catch {
    return url;
  }
}

const LADDER = ["jar", "jar retry", "refreshed session", "cookieless"] as const;

/** One stderr line per degraded page, so intermittent KP behaviour leaves evidence in the logs. */
function logDegraded(url: string, page: KpPageState, problem: string, step: number): void {
  const cookies = LADDER[step] === "cookieless" ? "not sent" : cookieNames();
  console.error(
    `[kp-mcp] degraded KP page ${pathOf(url)} status ${page.status}: ${problem}; cookies: ${cookies} (attempt ${step + 1}/${LADDER.length}, ${LADDER[step]})`,
  );
}

/**
 * Fetch a KP page and return its Redux state. `problemOf` names what makes a page
 * degraded (stripped shell, placeholder records). Recovery ladder: current session, a retry
 * after 100 ms, a refreshed session, one cookieless request, then KpDegradedError.
 * 404 pages are returned as they are.
 */
export async function fetchKpState(url: string, problemOf: PageProblem): Promise<KpPageState> {
  await ensureWarmedUp();
  const problem = (p: KpPageState): string | null => {
    if (p.status === 404) return null;
    if (p.nextData === null) return "no __NEXT_DATA__";
    return problemOf(p.state);
  };
  let last: { page: KpPageState; problem: string } | null = null;
  for (let step = 0; step < LADDER.length; step += 1) {
    if (step === 1) await sleep(100);       // a stripped response usually sets the cookie the next call needs
    if (step === 2) await refreshSession();
    const page = await loadState(url, { cookies: LADDER[step] !== "cookieless" });
    const found = problem(page);
    if (found === null) return page;
    logDegraded(url, page, found, step);
    last = { page, problem: found };
  }
  const status = last?.page.status ?? 0;
  const reason = last?.problem ?? "unknown";
  throw new KpDegradedError(`KP returned an incomplete page for ${pathOf(url)} (${reason})`, reason, status);
}
