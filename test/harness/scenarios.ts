/** Fixture listings and show_kp_listings scenarios shared by scripts/widget-dev.ts and test/show. */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import type { ShowArgs } from "../../src/tools/show.js";
import type { ListingDetail, ListingResult } from "../../src/types.js";

interface HarnessFile { eurRate: number; listings: ListingDetail[] }

const here = dirname(fileURLToPath(import.meta.url));
// Built from captured KP pages; seller names and seller free text are placeholders.
const file: HarnessFile = JSON.parse(readFileSync(join(here, "listings.json"), "utf8"));

export const HARNESS_EUR_RATE = file.eurRate;
export const HARNESS_LISTINGS: ListingDetail[] = file.listings;
const byId = new Map(HARNESS_LISTINGS.map((l) => [l.id, l]));

/** Ids that resolve as removed listings. */
export const GONE_IDS = [199999999, 199999998];

export async function fixtureGetListings(refs: (number | string)[]): Promise<ListingResult[]> {
  return refs.map((ref) => {
    const id = Number(String(ref).match(/(\d{5,})/)?.[1] ?? NaN);
    const listing = byId.get(id);
    if (listing) return { ok: true, ref: String(ref), listing };
    if (!Number.isFinite(id)) return { ok: false, ref: String(ref), id: null, reason: "invalid_ref", message: "not a listing reference" };
    return { ok: false, ref: String(ref), id, reason: "not_found", message: "listing removed" };
  });
}

const CAR = HARNESS_LISTINGS.filter((l) => l.categoryId === 2919).map((l) => l.id);

export interface Scenario { label: string; args: ShowArgs }

export const SCENARIOS: Record<string, Scenario> = {
  one: {
    label: "1 listing, car detail (sr, pick)",
    args: {
      title: "Golf 7 karavan do 8.000 €",
      summary: "Od 31 oglasa ovaj ima najbolji odnos cene i opreme. Prodavac je vlasnik, a auto je registrovan do septembra 2027.",
      language: "sr",
      listings: [{
        id: 194881944,
        verdict: "Najbolja vrednost za novac u ovom budžetu",
        note: "Cena je oko 15% ispod medijane za Golf 7 karavan iz 2015. sa ovom kilometražom. Vlasnik ga vozi tri godine, kuka je upisana i dobijate dva seta guma.",
        pros: ["Registrovan do 09/2027", "Dva seta guma", "Prodavac je vlasnik, +8 / −0"],
        cons: ["220.000 km, tražite servisnu knjižicu", "Manuelna klima"],
        label: "Najbolja vrednost",
        tone: "positive",
        pick: true,
      }],
    },
  },
  "one-en": {
    label: "1 listing, GPU detail (en, 2 photos)",
    args: {
      title: "RTX 3090 under 1,300 EUR",
      language: "en",
      listings: [{
        id: 197386995,
        verdict: "Sealed card from a seller with 661 positive reviews",
        note: "This is the only sealed RTX 3090 on KP right now. Used cards start around 900 EUR, so you pay about 300 EUR for a card nobody has mined on.",
        pros: ["Still sealed, you open it", "Courier delivery or pickup in Belgrade", "Seller answers 96% of messages"],
        cons: ["Fixed price, no haggling", "About 300 EUR above good used cards"],
        label: "Safest buy",
        tone: "positive",
        pick: true,
      }],
    },
  },
  three: {
    label: "3 listings, compare (sr)",
    args: {
      title: "Tri najbolja Golfa 7 dizel do 12.500 €",
      summary: "Sva tri su hečbek sa manje od 200.000 km. Dva su dizel, treći ide na metan.",
      language: "sr",
      listings: [
        { id: 194759807, verdict: "Najmlađi i najmanje prešao", note: "Godište 2017, 155.000 km. Najskuplji je, ali je jedini sa servisnom istorijom u oglasu.", pros: ["155.000 km", "2017. godište", "Novi Beograd"], cons: ["Najskuplji od tri"], label: "Najbolje stanje", tone: "positive", pick: true },
        { id: 194548202, verdict: "Najjeftiniji solidan izbor", note: "3.250 € jeftiniji od prvog uz 36.000 km više. Dobar izbor ako vam je budžet tesan.", pros: ["9.000 €", "191.000 km za 2015."], cons: ["Starije godište", "Čačak, daleko od Beograda"], label: "Najjeftiniji", tone: "neutral" },
        { id: 197240625, verdict: "Jeftina vožnja na metan", note: "Fabrički TGI na metan troši najmanje, ali punionica ima malo van većih gradova.", pros: ["Najjeftinije gorivo", "2016. godište"], cons: ["Malo punionica metana", "Benzinski 1.4, ne dizel"], label: "Proverite gorivo", tone: "warning" },
      ],
    },
  },
  eight: {
    label: "8 listings, cards (sr)",
    args: {
      title: "Golf 7 dizel, 8 izdvojenih oglasa",
      summary: "Sortirano od najboljeg odnosa cene i kilometraže. Prvi je moj predlog.",
      language: "sr",
      listings: [
        { id: 194759807, verdict: "Najbolji odnos cene i stanja", note: "155.000 km za 2017, registrovan i uredno održavan prema opisu.", pros: ["Mala kilometraža", "2017. godište"], cons: ["Najskuplji u izboru"], label: "Najmanje km", tone: "positive", pick: true },
        { id: 198015622, verdict: "Golf 7.5 sa DSG menjačem", note: "Facelift i automatik, ali je cena za oko 1.500 € iznad sličnih oglasa.", pros: ["Facelift 7.5", "DSG automatik"], cons: ["Iznad prosečne cene"], label: "Najnoviji", tone: "neutral" },
        { id: 194548202, verdict: "Pristojan i pristupačan", note: "Za 9.000 € dobijate 2015. godište sa 191.000 km.", pros: ["Povoljna cena"], cons: ["Čačak"] },
        { id: 198105796, verdict: "Slab motor za tu cenu", note: "90 KS je najslabija verzija 1.6 TDI motora.", cons: ["Samo 90 KS", "225.000 km"], label: "Slabiji motor", tone: "warning" },
        { id: 197240625, verdict: "Metan za najjeftiniju vožnju", pros: ["Jeftino gorivo"], cons: ["Malo punionica"] },
        { id: 196555848, verdict: "R-Line sa DSG, karavan", note: "Lepo opremljen, ali sa 239.000 km.", pros: ["R-Line oprema", "Automatik"], cons: ["Visoka kilometraža"], label: "Visoka kilometraža", tone: "warning" },
        { id: 196976782, verdict: "GTE hibrid", note: "Plug-in hibrid, zanimljiv ako punite kod kuće.", pros: ["150 KS", "Hibrid"], cons: ["Skupa baterija ako zakaže"] },
        { id: 197384122, note: "Najjeftiniji automatik u izboru, ali 270.000 km." },
      ],
    },
  },
  twelve: {
    label: "12 listings, cards (en, no annotations)",
    args: { title: "All Golf 7 diesel listings under 15,000 EUR", language: "en", listings: CAR.slice(0, 12).map((id) => ({ id })) },
  },
  unavailable: {
    label: "4 listings, one removed (cards)",
    args: {
      title: "Golf 7 iz Čačka",
      language: "sr",
      layout: "cards",
      listings: [
        { id: 194548202, verdict: "Najbolji od tri", pick: true },
        { id: GONE_IDS[0] ?? 199999999, note: "Ovaj je bio najjeftiniji, ali je oglas u međuvremenu uklonjen." },
        { id: 194548127, verdict: "Isti prodavac, starije godište" },
        { id: 194548051 },
      ],
    },
  },
  "unavailable-compare": {
    label: "3 listings, one removed (compare)",
    args: {
      language: "sr",
      listings: [
        { id: 194759807, verdict: "Najbolje stanje", pick: true },
        { id: GONE_IDS[0] ?? 199999999, note: "Oglas je uklonjen." },
        { id: 194548202, verdict: "Najjeftiniji" },
      ],
    },
  },
  "all-gone": {
    label: "every listing removed (error)",
    args: { listings: [{ id: GONE_IDS[0] ?? 199999999 }, { id: GONE_IDS[1] ?? 199999998 }] },
  },
};
