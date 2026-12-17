// English names and synonyms for every category and group. The first alias is the English name.
// Group aliases come from compact tables (group-alias-table-N.ts), keyed by Serbian name.
import { CATEGORY_DATA } from "./categories-data.js";
import { GROUP_ALIAS_TABLE_1 } from "./group-alias-table-1.js";
import { GROUP_ALIAS_TABLE_2 } from "./group-alias-table-2.js";
import { GROUP_ALIAS_TABLE_3 } from "./group-alias-table-3.js";
import { fold } from "../fold.js";

export const CATEGORY_ALIASES: Record<number, string[]> = {
  1: ["audio", "hi-fi", "sound equipment", "speakers and amplifiers"],
  7: ["construction", "building materials", "construction materials", "gradjevinarstvo"],
  8: ["books", "book", "novels", "knjiga"],
  9: ["business equipment", "office equipment", "commercial equipment", "shop equipment"],
  10: ["desktop computers and parts", "computer hardware", "pc components", "pc parts", "computers", "kompjuteri", "racunari"],
  14: ["pets", "pet", "animals", "dogs", "dog", "puppies", "puppy", "cats", "kittens", "ljubimci", "zivotinje"],
  15: ["home appliances", "white goods", "appliances", "kitchen appliances", "household appliances", "bela tehnika"],
  16: ["cameras and photography", "camera", "photo equipment", "cameras", "foto aparati"],
  17: ["home decor", "home furnishing", "household items", "home decoration", "house decoration"],
  18: ["baby and mom", "baby products", "baby gear", "maternity and baby", "baby"],
  20: ["beauty and personal care", "personal care", "cosmetics", "health and beauty", "hygiene"],
  21: ["motorcycles", "motorbikes", "motorcycle", "scooters", "moto", "motori"],
  22: ["musical instruments", "instruments", "music gear", "guitars and drums", "guitar", "guitars", "drums", "gitara", "gitare", "bubnjevi"],
  23: ["mobile phones", "mobile phone", "phones", "phone", "smartphones", "smartphone", "cell phones", "cell phone", "mobile", "telefon", "telefoni", "mobilni telefon", "mobilni telefoni", "mobilni"],
  29: ["men's clothing", "mens clothes", "men's fashion", "muska odeca"],
  31: ["boats and watercraft", "boats", "vessels", "watercraft", "plovila"],
  34: ["sports and recreation", "sports", "sport equipment", "recreation", "leisure"],
  37: ["industrial equipment", "industrial machinery", "industrial machines", "factory equipment"],
  186: ["antiques", "antique", "old items", "vintage antiques"],
  213: ["jewelry and valuables", "jewelry", "jewellery", "gold", "precious items"],
  501: ["agriculture", "farming", "farm equipment", "agricultural machinery", "tractors"],
  539: ["medical equipment", "medical supplies", "healthcare equipment", "medical devices"],
  584: ["collectibles", "collecting", "collection items", "coins and stamps", "coins", "coin", "stamps", "stamp", "kolekcionarstvo"],
  591: ["car parts and tools", "car parts", "auto parts", "spare parts", "auto delovi", "cars spare parts"],
  620: ["yard and garden", "garden", "backyard", "outdoor", "lawn"],
  743: ["women's clothing", "womens clothes", "women's fashion", "zenska odeca", "ladies clothing"],
  821: ["electronics and components", "electronic components", "electronics", "components"],
  863: ["accessories", "fashion accessories", "bags and accessories", "asesoari"],
  912: ["bicycles", "bikes", "bike", "bicycle", "cycling", "bicikl"],
  946: ["motorcycle gear and parts", "motorcycle parts", "motorcycle accessories", "moto parts", "moto oprema"],
  969: ["tools", "power tools", "hand tools", "tools and equipment", "alat"],
  1017: ["phone accessories and parts", "phone accessories", "mobile accessories", "phone parts", "phone cases", "oprema za telefone"],
  1036: ["consoles and games", "video games", "game consoles", "gaming", "playstation", "xbox", "igrice", "konzola", "konzole"],
  1054: ["tv and video", "tv", "television", "tvs", "video equipment", "televizori"],
  1077: ["women's footwear", "women's shoes", "ladies shoes", "zenska obuca"],
  1078: ["men's footwear", "men's shoes", "muska obuca"],
  1157: ["toys and games", "toys", "toy", "games for kids", "igracke"],
  1176: ["vinyl, cds and cassettes", "vinyl records", "records", "cds", "music media", "ploce", "vinil", "vinili"],
  1221: ["laptops and tablets", "laptops", "tablets", "notebooks", "laptop", "tablet"],
  1251: ["car accessories", "car equipment", "auto accessories", "auto oprema"],
  1268: ["furniture", "home furniture", "sofa", "sofas", "beds", "tables", "namestaj"],
  1284: ["hunting and fishing", "fishing", "hunting", "angling", "pecanje"],
  1296: ["magazines and comics", "comics", "strip", "stripovi", "magazines", "comic books"],
  1318: ["hospitality equipment", "restaurant equipment", "cafe equipment", "catering equipment", "horeca"],
  1383: ["kids' clothing", "children's clothes", "kids clothes", "baby clothes", "decija odeca"],
  1384: ["kids' footwear", "children's shoes", "kids shoes", "decija obuca"],
  1410: ["car and motorcycle services", "auto services", "car repair services", "mechanic services"],
  1411: ["home and garden services", "house services", "garden services", "cleaning services"],
  1412: ["tutoring", "lessons", "private lessons", "teaching", "casovi", "instrukcije"],
  1413: ["business services", "office services", "business support", "accounting and consulting"],
  1414: ["construction services", "building services", "contractors", "gradjevinski radovi"],
  1415: ["machinery services", "equipment rental", "machinery hire", "mehanizacija"],
  1416: ["beauty services", "salon services", "hair and beauty services"],
  1418: ["childcare and elderly care services", "babysitting", "elder care", "care services"],
  1419: ["transport services", "transport", "moving and delivery", "freight", "prevoz"],
  1420: ["appliance and electronics services", "appliance repair", "electronics services"],
  1421: ["computer and console services", "it services", "computer repair services"],
  1422: ["music services", "music and instrument services", "musicians"],
  1423: ["crafts services", "trades", "craftsmen", "artisan services", "zanati"],
  1424: ["pet services", "pet care services", "pet sitter", "dog walking"],
  1425: ["holiday and travel services", "travel", "vacation services"],
  1647: ["repair services", "repairs", "service and repair", "servis"],
  1648: ["art services", "artists", "art commissions"],
  1649: ["event services", "party services", "events and celebrations", "weddings"],
  1650: ["sports and recreation services", "fitness services", "sports services"],
  1651: ["audio, tv and video services", "av services", "av repair"],
  1652: ["handymen", "tradesmen", "craftsmen services", "majstori"],
  1653: ["miscellaneous services", "other services", "misc services"],
  2237: ["livestock", "farm animals", "domestic animals", "cattle and poultry"],
  2253: ["bicycle parts and accessories", "bike parts", "bike accessories", "cycling gear", "bicycle parts"],
  2293: ["school supplies", "everything for school", "school items", "back to school", "skola"],
  2329: ["commercial vehicles", "trucks and buses", "transport vehicles", "vans", "lorries"],
  2392: ["holidays in serbia", "accommodation in serbia", "vacation serbia", "tourism serbia", "smestaj"],
  2446: ["bathroom and fixtures", "bathroom", "bathroom equipment", "sanitary equipment", "kupatilo"],
  2475: ["pet supplies", "pet accessories", "pet equipment", "dog supplies", "cat supplies"],
  2492: ["commercial vehicle parts", "truck parts", "bus parts", "van parts"],
  2536: ["electrical and lighting", "electrical supplies", "lighting", "electro materijal"],
  2546: ["jobs", "job", "employment", "job offers", "work", "career", "vacancies", "posao"],
  2576: ["ethnic items", "folk items", "traditional items", "ethnographic", "etno"],
  2590: ["handmade crafts", "handmade", "crafts", "handicrafts", "hand crafted"],
  2628: ["fitness and exercise", "fitness equipment", "gym equipment", "workout", "exercise equipment", "teretana"],
  2695: ["art and art supplies", "artworks", "art", "paintings", "art materials"],
  2755: ["watches", "watch", "wristwatches", "pocket watches", "wrist watch", "sat", "satovi"],
  2821: ["real estate for sale", "property for sale", "houses and apartments for sale", "real estate", "nekretnine", "prodaja nekretnina"],
  2836: ["construction machinery", "heavy machinery", "construction equipment", "excavators", "gradjevinske masine"],
  2850: ["real estate for rent", "property for rent", "rentals", "apartments for rent", "rental", "izdavanje nekretnina"],
  2897: ["tires", "tyres", "car tires", "wheels and tires", "gume"],
  2919: ["cars", "car", "automobile", "automobiles", "vehicles", "passenger cars", "sedan", "auto", "kola", "automobili"],
  3046: ["buyout", "buying", "wanted ads", "purchase offers", "buy-back", "otkup"],
};

// Extra names for brand-only groups (car makes, phone brands). Format as in the group tables.
const BRAND_TABLE = String.raw`
@75 = samsung; galaxy; samsung galaxy
@2198 = xiaomi; redmi; poco; mi phone
@902 = sony; xperia; sony xperia
@2309 = google pixel; pixel
@1993 = microsoft lumia; lumia; nokia lumia
@2306 = oneplus; one plus
@2959 = mercedes; mercedes-benz; mercedes benz; benz
@2985 = volkswagen; vw; wv
@2974 = skoda
@2988 = zastava; yugo; stojadin; fica
@2970 = renault; reno
@2967 = peugeot; pezo
@2933 = dacia; dacija
@2951 = lada; niva
@2960 = mg; morris garages
@2961 = mini; mini cooper
@2973 = seat; sijat
@3005 = ds; ds automobiles
@3042 = xiaomi car; xiaomi su7
@2944 = hyundai; hjundai
@2932 = citroen; citroën
`;

/** Phone brand groups (category 23) that need no aliases. */
const PHONE_BRAND_IDS = [
  74, 75, 76, 77, 78, 463, 489, 565, 793, 794, 861, 902, 1074, 1202, 1989, 1993, 2159, 2198, 2199,
  2221, 2227, 2306, 2309, 2665, 2666, 2682, 2729, 2752,
];

/** Groups that are only a brand name: they match by name and need no alias entry. */
export const BRAND_GROUP_IDS: ReadonlySet<number> = new Set([
  ...Object.keys(CATEGORY_DATA[2919]?.groups ?? {}).map(Number),
  ...PHONE_BRAND_IDS,
]);

const norm = (s: string): string => s.trim().replace(/\s+/g, " ");

interface ParsedTable {
  byName: Map<string, string[]>;
  byId: Map<number, string[]>;
  patterns: Map<string, string[]>;
  duplicates: string[];
}

export function parseAliasTable(texts: readonly string[]): ParsedTable {
  const table: ParsedTable = { byName: new Map(), byId: new Map(), patterns: new Map(), duplicates: [] };
  for (const text of texts) {
    for (const raw of text.split("\n")) {
      const line = raw.trim();
      if (!line || line.startsWith("--")) continue;
      const sep = line.indexOf(" = ");
      if (sep < 0) throw new Error("bad alias line: " + line);
      const key = norm(line.slice(0, sep));
      const aliases = line.slice(sep + 3).split(";").map(norm).filter(Boolean);
      let target: Map<string | number, string[]>;
      let mapKey: string | number = key;
      if (key.startsWith("@")) {
        target = table.byId;
        mapKey = Number(key.slice(1));
      } else if (key.startsWith("* | ")) {
        target = table.patterns;
        mapKey = key.slice(4);
      } else target = table.byName;
      if (target.has(mapKey)) table.duplicates.push(key);
      target.set(mapKey, aliases);
    }
  }
  return table;
}

export const ALIAS_TABLE = parseAliasTable([
  GROUP_ALIAS_TABLE_1, GROUP_ALIAS_TABLE_2, GROUP_ALIAS_TABLE_3, BRAND_TABLE,
]);

function dedupe(list: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const a of list) {
    const f = fold(a);
    if (f && !seen.has(f)) {
      seen.add(f);
      out.push(a);
    }
  }
  return out;
}

function aliasesForGroup(id: number, name: string): string[] | undefined {
  const clean = norm(name);
  const sep = clean.indexOf(" | ");
  const head = sep < 0 ? clean : clean.slice(0, sep);
  const headEn = ALIAS_TABLE.byName.get(head)?.[0] ?? head;
  const raw =
    ALIAS_TABLE.byId.get(id) ??
    ALIAS_TABLE.byName.get(clean) ??
    (sep < 0 ? undefined : ALIAS_TABLE.patterns.get(clean.slice(sep + 3)));
  if (!raw) return undefined;
  return dedupe(raw.map((a) => a.replace(/~/g, headEn)));
}

function buildGroupAliases(): Record<number, string[]> {
  const out: Record<number, string[]> = {};
  for (const category of Object.values(CATEGORY_DATA)) {
    for (const [id, name] of Object.entries(category.groups)) {
      const aliases = aliasesForGroup(Number(id), name);
      if (aliases) out[Number(id)] = aliases;
    }
  }
  return out;
}

export const GROUP_ALIASES: Record<number, string[]> = buildGroupAliases();
