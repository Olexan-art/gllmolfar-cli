/**
 * JSON-LD, microdata and RDFa read three ways. 1. Google's rich results (RULES): which property a type's rich
 * result requires or recommends, from developers.google.com/search/docs/appearance/structured-data. Codes
 * "Type.prop" (errors: required; warnings: recommended), as before. 2. The Schema.org vocabulary (schemaVocab.ts,
 * generated from the official file): an unknown type or property, a name in the wrong case, a property the type
 * does not have (with inheritance), a value of a kind the property does not take, an enumeration value that is not
 * a member. Errors, as Screaming Frog has them; text where only a Thing is expected is a warning, because Google
 * reads text for many such properties. 3. Values Google checks: The vocabulary and value codes are
 * "kind:Type:prop:detail" — colon-separated, never a dot in the first three parts, so the reports, which read
 * "Type.prop", can tell them apart. "parse" (with a line and column in `parse`), "context", "blockEmpty" and
 * "blockOversized" stand alone. Lists are cut at 20 errors and 30 warnings; the totals say how many there were.
 */
import { allowedOn, ancestors, isA, isDataType, isProp, isType, memberOf, propCased, rangeOf, suggest, typeCased } from "./schemaVocab.js";

type Obj = Record<string, unknown>;
interface Rule { req: string[][]; rec: string[]; earned?: string[][] }
// Each `req` entry is a list of alternatives: one of them must be present.
const RULES: Record<string, Rule> = {
  // Both are recommended, as Google has them.
  Article: { req: [], rec: ["headline", "author", "datePublished", "image", "dateModified"] },
  NewsArticle: { req: [], rec: ["headline", "author", "datePublished", "image", "dateModified"] },
  BlogPosting: { req: [], rec: ["headline", "author", "datePublished", "image", "dateModified"] },
  Product: { req: [["name"], ["offers", "review", "aggregateRating"]], rec: ["image", "description", "brand", "sku"] },
  // Merchant listings: the return policy and shipping are recommended on the offer (Google's merchant listing
  // doc).
  Offer: { req: [["price", "priceSpecification"]], rec: ["priceCurrency", "availability", "url", "shippingDetails", "hasMerchantReturnPolicy"] },
  AggregateOffer: { req: [["lowPrice"]], rec: ["priceCurrency", "offerCount", "highPrice"] },
  AggregateRating: { req: [["ratingValue"], ["ratingCount", "reviewCount"]], rec: ["bestRating"] },
  Review: { req: [["author"], ["reviewRating"]], rec: ["itemReviewed", "datePublished"] },
  BreadcrumbList: { req: [["itemListElement"]], rec: [] },
  // Item is required on every crumb but the last, which this rule cannot see; the breadcrumb check says it.
  ListItem: { req: [["position"]], rec: ["name"] },
  FAQPage: { req: [["mainEntity"]], rec: [] },
  Question: { req: [["name"], ["acceptedAnswer", "suggestedAnswer"]], rec: [] },
  Answer: { req: [["text"]], rec: [] },
  Organization: { req: [], rec: ["name", "url", "logo", "sameAs"] },
  OnlineStore: { req: [], rec: ["name", "url", "logo", "hasMerchantReturnPolicy", "hasShippingService"] },
  LocalBusiness: { req: [["name"], ["address"]], rec: ["telephone", "openingHoursSpecification", "geo", "url"] },
  Event: { req: [["name"], ["startDate"], ["location"]], rec: ["endDate", "eventStatus", "image", "offers", "organizer"] },
  Recipe: { req: [["name"], ["image"]], rec: ["recipeIngredient", "recipeInstructions", "author", "totalTime"] },
  VideoObject: { req: [["name"], ["thumbnailUrl"], ["uploadDate"]], rec: ["description", "duration", "contentUrl", "embedUrl"] },
  JobPosting: { req: [["title"], ["description"], ["datePosted"], ["hiringOrganization"], ["jobLocation", "applicantLocationRequirements"]], rec: ["validThrough", "employmentType", "baseSalary"] },
  SoftwareApplication: { req: [["name"], ["offers"]], earned: [["aggregateRating", "review"]], rec: ["applicationCategory", "operatingSystem"] },
  WebSite: { req: [["name", "url"]], rec: [] },
  Person: { req: [["name"]], rec: [] },
  ImageObject: { req: [["contentUrl", "url"]], rec: [] },
  // Course info's page was removed in September 2025, but "Course list" is still in the gallery.
  Course: { req: [["name"], ["description"]], rec: ["provider", "offers", "hasCourseInstance"] },
  CourseInstance: { req: [], rec: ["courseMode", "courseSchedule", "courseWorkload"] },
  Dataset: { req: [["name"], ["description"]], rec: ["creator", "license", "url", "identifier", "keywords", "distribution"] },
  DataDownload: { req: [["contentUrl"]], rec: ["encodingFormat"] },
  DiscussionForumPosting: { req: [["author"], ["datePublished"], ["text", "image", "video"]], rec: ["headline", "url", "dateModified", "interactionStatistic"] },
  SocialMediaPosting: { req: [["author"], ["datePublished"], ["text", "image", "video"]], rec: ["headline", "url", "dateModified"] },
  // A comment of a forum thread needs its author and date as well; one of a Q&A page needs only its text: the
  // shared part.
  Comment: { req: [["text", "image", "video"]], rec: ["author", "datePublished"] },
  ProfilePage: { req: [["mainEntity"]], rec: ["dateCreated", "dateModified"] },
  QAPage: { req: [["mainEntity"]], rec: [] },
  ProductGroup: { req: [["name"]], rec: ["hasVariant", "variesBy", "productGroupID", "brand", "description"] },
  OfferShippingDetails: { req: [["shippingDestination"], ["shippingRate"], ["deliveryTime"]], rec: [] },
  ShippingDeliveryTime: { req: [], rec: ["handlingTime", "transitTime"] },
  DefinedRegion: { req: [["addressCountry"]], rec: [] },
  MerchantReturnPolicy: { req: [["applicableCountry", "merchantReturnLink"], ["returnPolicyCategory", "merchantReturnLink"]], rec: ["returnFees", "returnMethod"] },
  ShippingService: { req: [["shippingConditions"]], rec: ["name", "handlingTime"] },
  Movie: { req: [["name"], ["image"]], rec: ["aggregateRating", "dateCreated", "director", "review"] },
  EmployerAggregateRating: { req: [["itemReviewed"], ["ratingValue"], ["ratingCount", "reviewCount"]], rec: ["bestRating", "worstRating"] },
  VacationRental: { req: [["containsPlace"], ["identifier"], ["image"], ["name"], ["latitude", "geo"], ["longitude", "geo"]], rec: ["address", "aggregateRating", "checkinTime", "checkoutTime", "description", "review"] },
  MathSolver: { req: [["potentialAction"], ["url"], ["usageInfo"]], rec: ["inLanguage", "assesses"] },
  LearningResource: { req: [["learningResourceType"]], rec: [] },
};
/** Exported for the report and its test: the types RULES knows. */
export const RULE_TYPES = Object.keys(RULES);
const has = (o: Obj, k: string) => { const v = o[k]; return v !== undefined && v !== null && v !== "" && !(Array.isArray(v) && v.length === 0); };
const SCHEMA_IRI = /^(?:https?:\/\/(?:www\.)?schema\.org\/|schema:)/i;
const typesOf = (o: Obj) => (Array.isArray(o["@type"]) ? (o["@type"] as unknown[]) : [o["@type"]]).filter((x): x is string => typeof x === "string").map((t) => t.trim().replace(SCHEMA_IRI, ""));
/** A name from another vocabulary (og:title, https://example.org/Thing): not Schema.org's to judge. */
const foreign = (n: string) => n.includes(":") || n.includes("/") || n.includes("#");
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : v === undefined || v === null ? [] : [v]);
const isObj = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);
const short = (s: unknown) => String(s).replace(/\s+/g, " ").trim().slice(0, 60);
const isRef = (o: Obj) => "@id" in o && Object.keys(o).every((k) => k === "@id" || k === "@type");
/** A value that points somewhere rather than naming something: an absolute or root-relative URL, a fragment. */
const urlish = (s: string) => /^(?:https?:)?\/\//i.test(s) || s.startsWith("/") || s.startsWith("#");

export interface ParseError { block: number; line: number; col: number; msg: string }
export interface SchemaCheck {
  errors: string[];
  warnings: string[];
  /** How many there were when the list was cut (absent when nothing was cut). */
  errorsTotal?: number;
  warningsTotal?: number;
  /** Where each unreadable JSON-LD block breaks (block counted from 1 among the blocks read). */
  parse?: ParseError[];
  /** The typed nodes read, for the comparison with the visible page (markupVisible.ts). Not stored. */
  nodes: Obj[];
}
export interface CheckOptions {
  /** JSON-LD script elements with nothing in them, and blocks left unread past the size cap (page.ts). */
  emptyBlocks?: number;
  oversizedBlocks?: number;
  /** The page's address, to resolve relative @id references. */
  base?: string;
}
export const MAX_ERRORS = 20, MAX_WARNINGS = 30;

/** Where JSON.parse stopped, as block, line and column, with the engine's reason without its own position. */
export function parseErrorAt(raw: string, e: unknown, block: number): ParseError {
  const msg = e instanceof Error ? e.message : String(e);
  const m = /position (\d+)/.exec(msg);
  // Recent V8 names no position for some errors ("Unexpected token '}', … is not valid JSON"): found by a scan of
  // our own.
  const pos = m ? Number(m[1]) : jsonErrorAt(raw);
  let line = 0, col = 0;
  if (pos >= 0) { const before = raw.slice(0, pos).split(/\r\n|\r|\n/); line = before.length; col = before[before.length - 1].length + 1; }
  return { block, line, col, msg: msg.replace(/\s*\(line \d+ column \d+\)/, "").replace(/\s+in JSON at position \d+/, "").replace(/,\s*"[\s\S]*" is not valid JSON$/, "").replace(/^JSON\.parse:\s*/, "").slice(0, 160) };
}

/**
 * The index where a JSON text stops being JSON (RFC 8259), or -1 when it parses. Only run on a block JSON.parse
 * refused.
 */
export function jsonErrorAt(s: string): number {
  let i = 0;
  const ws = () => { while (i < s.length && (s[i] === " " || s[i] === "\t" || s[i] === "\n" || s[i] === "\r")) i++; };
  const fail = () => { throw i; };
  const str = () => {
    i++;
    while (i < s.length) {
      const c = s[i];
      if (c === '"') { i++; return; }
      if (c === "\\") { const n = s[i + 1]; if (n === "u") { if (!/^[0-9a-fA-F]{4}$/.test(s.slice(i + 2, i + 6))) { i++; fail(); } i += 6; } else if (n !== undefined && '"\\/bfnrt'.includes(n)) i += 2; else { i++; fail(); } continue; }
      if (c < " ") fail();
      i++;
    }
    fail();
  };
  const value = (depth: number): void => {
    ws();
    if (depth > 512) fail();
    const c = s[i];
    if (c === "{") {
      i++; ws();
      if (s[i] === "}") { i++; return; }
      for (;;) { ws(); if (s[i] !== '"') fail(); str(); ws(); if (s[i] !== ":") fail(); i++; value(depth + 1); ws(); if (s[i] === ",") { i++; continue; } if (s[i] === "}") { i++; return; } fail(); }
    }
    if (c === "[") {
      i++; ws();
      if (s[i] === "]") { i++; return; }
      for (;;) { value(depth + 1); ws(); if (s[i] === ",") { i++; continue; } if (s[i] === "]") { i++; return; } fail(); }
    }
    if (c === '"') return str();
    const m = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?|^true|^false|^null/.exec(s.slice(i, i + 400));
    if (!m) fail();
    i += m![0].length;
  };
  try { value(0); ws(); if (i < s.length) fail(); return -1; } catch (e) { return typeof e === "number" ? e : -1; }
}

const DATE_RE =/^\d{4}(?:-\d{2}(?:-\d{2})?)?(?:[T ]\d{2}:\d{2}(?::\d{2}(?:[.,]\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/;
const TIME_RE = /^\d{2}:\d{2}(?::\d{2}(?:[.,]\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?$/;
export function isIsoDate(s: string, timeOnly = false): boolean {
  const t = s.trim();
  if (timeOnly) return TIME_RE.test(t) || DATE_RE.test(t);
  if (!DATE_RE.test(t)) return false;
  const m = /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?/.exec(t)!;
  const mo = m[2] ? Number(m[2]) : 1, d = m[3] ? Number(m[3]) : 1;
  if (mo < 1 || mo > 12 || d < 1 || d > new Date(Date.UTC(Number(m[1]), mo, 0)).getUTCDate()) return false;
  const h = /[T ](\d{2}):(\d{2})/.exec(t);
  return !h || (Number(h[1]) <= 24 && Number(h[2]) <= 59);
}
/** ISO 8601 duration: P1Y2M3DT4H5M6S, PT30M, P2W. */
export const isIsoDuration = (s: string) => /^P(?!$)(?:\d+(?:[.,]\d+)?Y)?(?:\d+(?:[.,]\d+)?M)?(?:\d+(?:[.,]\d+)?W)?(?:\d+(?:[.,]\d+)?D)?(?:T(?=\d)(?:\d+(?:[.,]\d+)?H)?(?:\d+(?:[.,]\d+)?M)?(?:\d+(?:[.,]\d+)?S)?)?$/.test(s.trim());
let CURRENCIES: Set<string> | null = null;
/** ISO 4217, as the runtime's Intl knows it (no list kept here). */
export function isCurrency(s: string): boolean {
  if (!CURRENCIES) { try { CURRENCIES = new Set((Intl as unknown as { supportedValuesOf(k: string): string[] }).supportedValuesOf("currency")); } catch { CURRENCIES = new Set(); } }
  return CURRENCIES.size ? CURRENCIES.has(s) : /^[A-Z]{3}$/.test(s);
}
/** A price as Google wants it: digits, one dot for decimals, no currency sign, no thousands separator. */
export const isPlainPrice = (v: unknown) => typeof v === "number" ? Number.isFinite(v) && v >= 0 : typeof v === "string" && /^\d+(?:\.\d+)?$/.test(v.trim());
const num = (v: unknown): number => (typeof v === "number" ? v : typeof v === "string" && /^-?\d+(?:\.\d+)?$/.test(v.trim()) ? Number(v) : NaN);

const PRICE_PROPS = new Set(["price", "lowPrice", "highPrice", "minPrice", "maxPrice"]);
const CURRENCY_PROPS = new Set(["priceCurrency", "currency"]);
const URL_PROPS = new Set(["url", "image", "logo", "sameAs", "contentUrl", "thumbnailUrl", "embedUrl", "acquireLicensePage"]);
const REVIEWABLE = ["Book", "Course", "CreativeWorkSeason", "CreativeWorkSeries", "Episode", "Event", "Game", "HowTo", "LocalBusiness", "MediaObject", "Movie", "MusicPlaylist", "MusicRecording", "Organization", "Product", "Recipe", "SoftwareApplication"];
const reviewable = (types: string[]) => types.some((t) => isType(t) && REVIEWABLE.some((r) => isA(t, r)));
const IMAGE_LICENCE = ["license", "acquireLicensePage", "creditText", "creator", "copyrightNotice"];
/** References under these name the page itself or another page, not a node of this page's graph. */
interface Parent { types: string[]; prop: string }
/**
 * Shipping and returns are for goods that travel. An Offer of software, a course, an event ticket or a service has
 * neither, so those two recommendations are not asked of it (they lit up on a SoftwareApplication's free Offer).
 */
const PHYSICAL_OFFER = new Set(["shippingDetails", "hasMerchantReturnPolicy"]);
const NOT_SHIPPED = new Set(["SoftwareApplication", "WebApplication", "MobileApplication", "VideoGame", "Course", "CourseInstance", "Event", "Service"]);

/** Only JSON-LD is checked for "parse" and "context": the other two have no @context to get wrong. */
export function checkJsonLd(blocks: string[], items: unknown[] = [], opt: CheckOptions = {}): SchemaCheck {
  const errors = new Set<string>(), warnings = new Set<string>();
  const parse: ParseError[] = [];
  const datas: Array<{ data: unknown; vocab: boolean }> = [];
  blocks.forEach((raw, i) => {
    let data: unknown;
    try { data = JSON.parse(raw); } catch (e) { errors.add("parse"); if (parse.length < 5) parse.push(parseErrorAt(raw, e, i + 1)); return; }
    let schemaCtx = false;
    for (const top of list(data)) {
      if (!isObj(top)) continue;
      const ctx = JSON.stringify(top["@context"] ?? "");
      if (/schema\.org/i.test(ctx)) schemaCtx = true; else errors.add("context");
    }
    // A block in another vocabulary is not Schema.org's to judge by name; its rich-result rules still run, as
    // before.
    datas.push({ data, vocab: schemaCtx });
  });
  if (opt.emptyBlocks) warnings.add("blockEmpty");
  if (opt.oversizedBlocks) warnings.add("blockOversized");
  for (const it of items) datas.push({ data: it, vocab: true });

  const nodes: Obj[] = [];
  // No check of @id references that nothing on the page defines. Pointing at the Organization printed on the home
  // page is common practice, and the check flagged every other page of such sites.

  for (const { data, vocab } of datas) {
    const seen = new Set<unknown>();
    const walk = (v: unknown, depth: number, parent: Parent | null): void => {
      if (depth > 12 || !v || typeof v !== "object" || seen.has(v)) return;
      seen.add(v);
      if (Array.isArray(v)) { v.forEach((x) => walk(x, depth + 1, parent)); return; }
      const o = v as Obj;
      if ("@value" in o) return;
      const ts = typesOf(o);
      const ref = isRef(o);
      if (ts.length && !ref) nodes.push(o);
      // Types: a name Schema.org does not have is an error, with the right case or the nearest name when there is
      // one.
      const known: string[] = [];
      let unknownType = false;
      for (const t of ts) {
        if (!t || foreign(t) || !vocab) { unknownType = true; continue; }
        if (isType(t)) { known.push(t); continue; }
        unknownType = true;
        const cased = typeCased(t);
        errors.add(cased ? `case:${t}::${cased}` : `type:${t}::${suggest(t, "type")}`);
      }
      for (const a of list(o.additionalType)) if (typeof a === "string" && SCHEMA_IRI.test(a)) { const t = a.replace(SCHEMA_IRI, ""); if (isType(t)) known.push(t); }
      const T = known[0] || ts.find((t) => t && !foreign(t)) || "";

      // Google's rich results.
      if (!ref) for (const t of ts) {
        const rule = RULES[t]; if (!rule) continue;
        // A bare reference ({"@id":...}) points to a node described elsewhere: not checked here. It needs the @id:
        // {"@type": "Offer"} alone is an empty Offer, and skipping it hid a product's missing price.
        for (const alt of rule.req) if (!alt.some((k) => has(o, k))) errors.add(`${t}.${alt.join("|")}`);
        for (const alt of rule.earned ?? []) if (!alt.some((k) => has(o, k))) warnings.add(`${t}.${alt.join("|")}`);
        for (const k of rule.rec) if (!has(o, k) && !(t === "Offer" && PHYSICAL_OFFER.has(k) && parent && parent.types.some((p) => NOT_SHIPPED.has(p)))) warnings.add(`${t}.${k}`);
      }
      if (!ref) googleChecks(o, known, parent, errors, warnings);

      // Properties, against the vocabulary.
      if (vocab && !ref) for (const key of Object.keys(o)) {
        if (key.startsWith("@")) continue;
        const value = o[key];
        const p = key.replace(SCHEMA_IRI, "");
        if (foreign(p)) continue;
        // Actions name their inputs and outputs "<property>-input" (query-input on a SearchAction): Schema.org's
        // own convention.
        if (/-(?:input|output)$/.test(p) && isProp(p.replace(/-(?:input|output)$/, ""))) continue;
        if (!isProp(p)) {
          const cased = propCased(p);
          errors.add(cased ? `case:${T}:${p}:${cased}` : `prop:${T}:${p}:${suggest(p, "prop")}`);
          continue;
        }
        // A property the type does not have: its value is not checked on top (one finding, not two)
        if (known.length && !unknownType && !known.some((t) => allowedOn(p, t))) { errors.add(`domain:${T}:${p}:`); continue; }
        if (value === "" || (Array.isArray(value) && value.length === 0)) { warnings.add(`empty:${T}:${p}:`); continue; }
        for (const x of list(value)) checkValue(T, p, x, errors, warnings);
      }
      for (const k of Object.keys(o)) if (k !== "@context") walk(o[k], depth + 1, k.startsWith("@") ? parent : { types: known, prop: k });
    };
    walk(data, 0, null);
  }

  conflicts(nodes, warnings);

  const e = [...errors], w = [...warnings];
  return {
    errors: e.slice(0, MAX_ERRORS), warnings: w.slice(0, MAX_WARNINGS),
    ...(e.length > MAX_ERRORS ? { errorsTotal: e.length } : {}), ...(w.length > MAX_WARNINGS ? { warningsTotal: w.length } : {}),
    ...(parse.length ? { parse } : {}), nodes,
  };
}

/** One value of a property, against the kinds of value the property takes. */
function checkValue(T: string, p: string, v: unknown, errors: Set<string>, warnings: Set<string>) {
  const r = rangeOf(p); if (!r || !r.types.length) return;
  if (isObj(v) && "@value" in v) v = v["@value"];
  if (isObj(v)) {
    const given = typesOf(v).filter((t) => !foreign(t) && isType(t));
    if (!given.length) return; // A reference, an untyped node, or a type already reported as unknown
    if (given.some((g) => isDataType(g) || ancestors(g).has("Role") || r.types.some((x) => isA(g, x)))) return;
    errors.add(`range:${T}:${p}:${given[0]}`);
    return;
  }
  if (typeof v === "number") {
    if (PRICE_PROPS.has(p) && !isPlainPrice(v)) errors.add(`price:${T}:${p}:${v}`);
    return;
  }
  if (typeof v !== "string") return;
  const s = v.trim();
  if (!s) { warnings.add(`empty:${T}:${p}:`); return; }
  const d = r.data, text = d.has("Text");
  // Google's own value rules, by property.
  if (CURRENCY_PROPS.has(p) && !isCurrency(s)) { errors.add(`currency:${T}:${p}:${short(s)}`); return; }
  if (PRICE_PROPS.has(p) && !isPlainPrice(s)) { errors.add(`price:${T}:${p}:${short(s)}`); return; }
  if (URL_PROPS.has(p) && !/^https?:\/\//i.test(s) && (d.has("URL") || urlish(s))) { warnings.add(`url:${T}:${p}:${short(s)}`); return; }
  // An enumeration: a member, written as https://schema.org/InStock, http://… or InStock. A URL of another
  // vocabulary is its own.
  if (r.enums.length && !text && !d.has("URL")) {
    if (/^https?:\/\//i.test(s) && !SCHEMA_IRI.test(s)) return;
    const m = memberOf(s.replace(SCHEMA_IRI, ""));
    if (!m || !m.some((t) => r.enums.some((x) => isA(t, x)))) errors.add(`enum:${T}:${p}:${short(s)}`);
    return;
  }
  if (text) return;
  if ((d.has("Date") || d.has("DateTime")) && !isIsoDate(s)) { errors.add(`date:${T}:${p}:${short(s)}`); return; }
  if (d.has("Time") && !d.has("Date") && !d.has("DateTime") && !isIsoDate(s, true)) { errors.add(`date:${T}:${p}:${short(s)}`); return; }
  if (d.has("Duration") && !isIsoDuration(s)) { errors.add(`duration:${T}:${p}:${short(s)}`); return; }
  if (d.has("Number") && !d.has("URL") && !d.has("Quantity") && Number.isNaN(num(s))) { warnings.add(`num:${T}:${p}:${short(s)}`); return; }
  if (d.size === 1 && d.has("Boolean") && !/^(?:true|false)$/i.test(s.replace(SCHEMA_IRI, ""))) { warnings.add(`bool:${T}:${p}:${short(s)}`); return; }
  // Only things are expected (a Person, an Offer): text is read by Google for many of these, so a warning. A URL
  // names a thing.
  if (!d.size && r.classes.length && !r.enums.length && !urlish(s)) warnings.add(`text:${T}:${p}:`);
}

function googleChecks(o: Obj, known: string[], parent: Parent | null, errors: Set<string>, warnings: Set<string>) {
  const T = known[0] || "";
  const is = (x: string) => known.some((t) => isA(t, x));
  if (is("Rating")) {
    const rv = o.ratingValue;
    if (rv !== undefined && rv !== "") {
      const v = num(rv), best = o.bestRating !== undefined ? num(o.bestRating) : 5, worst = o.worstRating !== undefined ? num(o.worstRating) : 1;
      if (Number.isNaN(v) || (!Number.isNaN(best) && v > best) || (!Number.isNaN(worst) && v < worst)) errors.add(`rating:${T}:ratingValue:${short(rv)}`);
    }
  }
  if ((is("Review") || is("AggregateRating")) && !is("EmployerAggregateRating")) {
    // Nested under a type Google does not show stars for (an Article, a WebPage), the rating is read and never
    // shown.
    if (parent && parent.types.length && /^(?:review|reviews|aggregateRating)$/.test(parent.prop) && !reviewable(parent.types)) warnings.add(`parent:${T}::${parent.types[0]}`);
    else if (!parent && isObj(o.itemReviewed)) { const it = typesOf(o.itemReviewed).filter(isType); if (it.length && !reviewable(it)) warnings.add(`parent:${T}::${it[0]}`); }
  }
  if (is("BreadcrumbList")) {
    const els = list(o.itemListElement).filter(isObj);
    const pos = els.map((li) => num(li.position));
    if (pos.every((p) => !Number.isNaN(p)) && pos.some((p, i) => p !== i + 1)) warnings.add(`order:${T}:position:`);
    const last = els.length - 1;
    els.forEach((li, i) => {
      const item = li.item, at = Number.isNaN(pos[i]) ? i + 1 : pos[i];
      const hasItem = (typeof item === "string" && item.trim()) || (isObj(item) && (item["@id"] || item.url)) || (typeof li.url === "string" && li.url);
      if (i !== last && !hasItem) errors.add(`crumb:ListItem:item:${at}`);
      if (!has(li, "name") && !(isObj(item) && has(item, "name"))) errors.add(`crumb:ListItem:name:${at}`);
    });
  }
  if (is("MerchantReturnPolicy") && /MerchantReturnFiniteReturnWindow$/.test(String(o.returnPolicyCategory ?? "")) && !has(o, "merchantReturnDays")) errors.add("MerchantReturnPolicy.merchantReturnDays");
  if (is("ImageObject") && IMAGE_LICENCE.some((k) => has(o, k))) for (const k of IMAGE_LICENCE) if (!has(o, k)) warnings.add(`ImageObject.${k}`);
  // Paywalled content: a work marked not free says which part is closed, and each closed part says it is not free.
  if (is("CreativeWork") && /^false$/i.test(String(o.isAccessibleForFree ?? "").replace(SCHEMA_IRI, "")) && !list(o.hasPart).some((h) => isObj(h) && has(h, "cssSelector"))) warnings.add(`${T}.hasPart.cssSelector`);
  if (is("WebPageElement") && has(o, "cssSelector") && !has(o, "isAccessibleForFree")) errors.add("WebPageElement.isAccessibleForFree");
}

const FAMILIES = ["Product", "Organization"];
/**
 * Two copies of one Product or Organization (same @id, address or name) that disagree on its name, address or
 * price.
 */
function conflicts(nodes: Obj[], warnings: Set<string>) {
  const str = (v: unknown) => (typeof v === "string" ? v.trim().toLowerCase() : "");
  const urlOf = (o: Obj) => str(o.url).replace(/\/$/, "");
  const priceOf = (o: Obj) => { for (const of of list(o.offers)) if (isObj(of)) { const p = num(of.price ?? of.lowPrice); if (!Number.isNaN(p)) return p; } return NaN; };
  for (const fam of FAMILIES) {
    const mine = nodes.filter((o) => typesOf(o).some((t) => isType(t) && isA(t, fam)));
    // A listing page carries a Product per item: compared pairwise, so not past a few hundred.
    if (mine.length < 2 || mine.length > 200) continue;
    for (let i = 0; i < mine.length; i++) for (let j = i + 1; j < mine.length; j++) {
      const a = mine[i], b = mine[j];
      const same = (a["@id"] && a["@id"] === b["@id"]) || (urlOf(a) && urlOf(a) === urlOf(b)) || (str(a.name) && str(a.name) === str(b.name));
      if (!same) continue;
      if (str(a.name) && str(b.name) && str(a.name) !== str(b.name)) warnings.add(`dup:${fam}:name:`);
      if (urlOf(a) && urlOf(b) && urlOf(a) !== urlOf(b)) warnings.add(`dup:${fam}:url:`);
      const pa = priceOf(a), pb = priceOf(b);
      if (!Number.isNaN(pa) && !Number.isNaN(pb) && pa !== pb) warnings.add(`dup:${fam}:price:`);
    }
  }
}
