/**
 * Capture the JSON fixtures in test/fixtures from live kupujemprodajem.com.
 * Run by hand (`pnpm fixtures`), never in CI: about 14 requests, one second apart.
 * Each fixture keeps only the state slices the parsers read, with usernames and
 * seller free text replaced by placeholders.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { fetchKpState, sleep } from "../src/kp/http.js";
import { isRecord, rec, type UnknownRecord } from "../src/kp/nextdata.js";
import { listingPageProblem, parseListingState } from "../src/kp/parse-listing.js";
import { parseSearchState, searchPageProblem } from "../src/kp/parse-search.js";
import { KP_ORIGIN, listingUrl } from "../src/kp/urls.js";

const OUT_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "test", "fixtures");
const DELAY_MS = 1000;

const PLACEHOLDER_DESCRIPTION = "<p>Opis oglasa, prvi red.<br>Drugi red &amp; detalji.</p><p>Novi pasus.</p>";
const PLACEHOLDER_SNIPPET = "Opis oglasa ...";
const PLACEHOLDER_ABOUT = "<p>Opis prodavca.</p>";

const sellerNames = new Map<string, string>();
function placeholderName(original: string): string {
  if (!original) return "";
  let name = sellerNames.get(original);
  if (!name) {
    name = `prodavac${sellerNames.size + 1}`;
    sellerNames.set(original, name);
  }
  return name;
}

function pick(source: UnknownRecord, keys: string[]): UnknownRecord {
  const out: UnknownRecord = {};
  for (const key of keys) if (key in source) out[key] = source[key];
  return out;
}

function firstEntries(source: unknown, count: number): UnknownRecord {
  return Object.fromEntries(Object.entries(rec(source)).slice(0, count));
}

function scrubUser(value: unknown): UnknownRecord {
  const user = { ...rec(value) };
  user.username = placeholderName(String(user.username ?? ""));
  user.phone = "";
  user.otherPhones = [];
  user.kpizlogUrl = "";
  if (user.infoBox) user.infoBox = PLACEHOLDER_ABOUT;
  return user;
}

// Seller-written contact fields: websites and shop URLs often embed a phone number or a name.
const AD_CONTACT_FIELDS = ["ownerName", "ownerPhone", "kpizlogUrl", "website", "preparedWebsite", "video", "jobApplicationPhone", "jobApplicationEmail"];
const ROW_CONTACT_FIELDS = ["kpizlog_url", "website", "prepared_website", "video", "job_application_phone", "job_application_email"];

function clearFields(target: UnknownRecord, keys: string[]): void {
  for (const key of keys) if (key in target) target[key] = "";
}

function scrubAd(value: unknown, keepDescription: boolean): UnknownRecord {
  const ad = { ...rec(value) };
  ad.user = scrubUser(ad.user);
  clearFields(ad, AD_CONTACT_FIELDS);
  ad.latitude = null;
  ad.longitude = null;
  ad.contactForm = null;
  ad.bankInfo = {};
  if (ad.description) ad.description = keepDescription ? PLACEHOLDER_DESCRIPTION : "";
  if (ad.descriptionSnippetDecoded) ad.descriptionSnippetDecoded = PLACEHOLDER_SNIPPET;
  if (ad.descriptionSnippet) ad.descriptionSnippet = PLACEHOLDER_SNIPPET;
  return ad;
}

function scrubRow(value: unknown): UnknownRecord {
  const row = { ...rec(value) };
  for (const key of ["description_snippet", "description_snippet_decoded", "description_decoded"]) {
    if (row[key]) row[key] = PLACEHOLDER_SNIPPET;
  }
  clearFields(row, ROW_CONTACT_FIELDS);
  return row;
}

function trimSearch(value: unknown): UnknownRecord | undefined {
  if (!isRecord(value)) return undefined;
  const search = pick(value, [
    "total", "pages", "page", "filterId", "filterName", "adsIds", "byId", "hasReachedMax", "hasReachedLimit",
    "lastSearchResult", "lastSearchQuery", "groupAdCountByKeywords",
  ]);
  if (isRecord(search.byId)) {
    search.byId = Object.fromEntries(Object.entries(search.byId).map(([id, ad]) => [id, scrubAd(ad, false)]));
  }
  if (isRecord(search.lastSearchResult)) {
    const last = pick(search.lastSearchResult, [
      "hasReachedMax", "hasReachedLimit", "total", "pages", "page", "ads", "filterName", "url", "searchUrl", "canonicalUrl",
    ]);
    if (Array.isArray(last.ads)) last.ads = last.ads.map(scrubRow);
    search.lastSearchResult = last;
  }
  return search;
}

function trimState(state: UnknownRecord, extra: string[]): UnknownRecord {
  const out: UnknownRecord = {};
  const search = trimSearch(state.search);
  if (search) out.search = search;
  if (isRecord(state.ad)) {
    const ad = pick(state.ad, ["byId", "deletedAdInfo"]);
    if (isRecord(ad.byId)) {
      ad.byId = Object.fromEntries(Object.entries(ad.byId).map(([id, a]) => [id, scrubAd(a, true)]));
    }
    out.ad = ad;
  }
  if (isRecord(state.adAttribute)) {
    out.adAttribute = pick(state.adAttribute, [
      "attributeDefinitionsSearch", "attributeDefinitionsSearchRelations", "realEstateLocationOptions",
    ]);
  }
  if (state.currencyConverter !== undefined) out.currencyConverter = state.currencyConverter;
  out.category = { categories: firstEntries(rec(state.category).categories, 3) };
  out.location = { byId: firstEntries(rec(state.location).byId, 3) };
  if (extra.includes("group")) out.group = { groups: rec(rec(state.group).groups) };
  if (extra.includes("categoryBox")) {
    const box = rec(state.categoryBox);
    const byId = Array.isArray(box.byId) ? box.byId : [];
    out.categoryBox = { byId: byId.map((entry) => ({ ...rec(entry), ads: [] })) };
  }
  return out;
}

interface Target {
  name: string;
  url: string;
  kind: "search" | "listing" | "category";
  listingId?: number;
  extra?: string[];
}

async function capture(target: Target): Promise<UnknownRecord> {
  const problemOf = target.kind === "listing"
    ? listingPageProblem(target.listingId ?? 0)
    : target.kind === "search"
      ? (s: UnknownRecord) => searchPageProblem(s, Number(new URL(target.url).searchParams.get("page") ?? "1"))
      : (s: UnknownRecord) => (isRecord(rec(s.group).groups) ? null : "group.groups missing");
  const page = await fetchKpState(target.url, problemOf);
  const nextData = page.nextData ?? {};
  const fixture = {
    url: target.url,
    status: page.status,
    finalUrl: page.finalUrl,
    nextData: {
      page: nextData.page,
      query: nextData.query,
      props: { initialReduxState: trimState(page.state, target.extra ?? []) },
    },
  };
  const file = join(OUT_DIR, `${target.name}.json`);
  writeFileSync(file, JSON.stringify(fixture) + "\n");
  console.log(`${target.name}: HTTP ${page.status}, ${(JSON.stringify(fixture).length / 1024).toFixed(0)} KB`);
  await sleep(DELAY_MS);
  return page.state;
}

/** Prefer a known listing; fall back to the first unpromoted ad of a captured search when it is gone. */
async function captureListing(name: string, preferredId: number, fallbackFrom: UnknownRecord): Promise<void> {
  const probe = await fetchKpState(listingUrl(preferredId), listingPageProblem(preferredId));
  await sleep(DELAY_MS);
  let id = preferredId;
  if (parseListingState(probe.state, probe.status, preferredId).kind === "not_found") {
    const fallback = parseSearchState(fallbackFrom).listings.find((l) => !l.promoted);
    if (!fallback) throw new Error(`no fallback listing for ${name}`);
    id = fallback.id;
  }
  await capture({ name, url: listingUrl(id), kind: "listing", listingId: id });
}

const STRIPPED_HTML = `<!DOCTYPE html><html><head><title>KupujemProdajem</title></head><body><div id="__next"></div>
<script id="__NEXT_DATA__" type="application/json">{"props":{"initialReduxState":{"search":{"total":0,"adsIds":[]},"ad":{"deletedAdInfo":{}},"currencyConverter":{"rates":{"EUR":{"middle":117.78}}}}},"page":"/pretraga","query":{}}</script>
</body></html>
`;

async function main(): Promise<void> {
  mkdirSync(OUT_DIR, { recursive: true });
  const s = (query: string) => `${KP_ORIGIN}/pretraga?${query}`;
  await capture({ name: "search-keyword", url: s("keywords=rtx+3090"), kind: "search" });
  const group = await capture({ name: "search-group", url: s("keywords=rtx+3090&categoryId=10&groupId=102"), kind: "search" });
  await capture({ name: "search-buy", url: s("keywords=rtx+3090&type=buy"), kind: "search" });
  const cars = await capture({
    name: "search-cars",
    url: s("categoryId=2919&groupId=2985&carManufactureYearFrom=2896&carFuelType=2909&carKmTo=3010"),
    kind: "search",
  });
  await capture({
    name: "search-realestate",
    url: s("categoryId=2821&groupId=2822&realEstateLocation=548&realEstateAreaFrom=50&realEstateAreaTo=60"),
    kind: "search",
  });
  await capture({ name: "search-capped", url: s("keywords=iphone"), kind: "search" });
  await capture({ name: "search-empty", url: s("keywords=qxzvbnmplkjh"), kind: "search" });
  await capture({ name: "search-past-end", url: s("keywords=rtx+3090&page=99"), kind: "search" });
  await captureListing("listing-basic", 197386995, group);
  await captureListing("listing-car", 194881944, cars);
  await capture({ name: "listing-404", url: listingUrl(1), kind: "listing", listingId: 1 });
  await capture({ name: "category-page", url: `${KP_ORIGIN}/x/kategorija/10`, kind: "category", extra: ["group", "categoryBox"] });
  writeFileSync(join(OUT_DIR, "stripped.html"), STRIPPED_HTML);
  console.log("stripped.html: hand-made shell");
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
