/**
 * AI crawlers generally do not run JavaScript: they read the HTML as served. `aiView` counts, in one reading of a
 * page, the things an answer is built from — text, links, prices, tables, FAQ, structured data — and `aiViewDiff`
 * compares the served reading with the rendered one, element by element. Counts and short samples only; the text
 * itself stays where it already is.
 */

/** The parts of a parsed page this reads (crawl-core parsePage). */
export interface ViewInput {
  wordCount: number;
  internalOutlinks: string[];
  tables?: number;
  questionHeadings?: number;
  schemaTypes: string[];
  h2: string[];
  bodyText: string;
}

export interface AiView {
  words: number;
  links: number;
  /** Number + currency side by side, counted in the main text. */
  prices: number;
  /** The first three prices as written. */
  priceSamples: string[];
  tables: number;
  /** Question headings, plus one when FAQPage is in the structured data. */
  faq: number;
  schema: string[];
  h2: number;
  /** The first 300 characters of the main text. */
  start: string;
}

export type ElementState = "same" | "fewer" | "onlyJs";
export type Verdict = "ok" | "partial" | "empty";
export interface AiViewDiff {
  verdict: Verdict;
  /** Elements that differ, with the state of each. Key elements: prices, faq, schema. */
  elements: Partial<Record<"words" | "links" | "prices" | "tables" | "faq" | "schema" | "h2", ElementState>>;
  /** Structured data types present only after JavaScript. */
  schemaOnlyJs: string[];
}

/** Raw words at or above this share of rendered words read as the same page. */
export const AI_VIEW_OK = 0.8;
/** Below this share, the served page is empty for an AI bot. */
export const AI_VIEW_EMPTY = 0.3;

const SYM = "[$€£¥₴₽₹₺₩₪]";
const CODE = "(?:USD|EUR|GBP|UAH|PLN|CHF|CAD|AUD|JPY|грн|zł|zl)";
const NUM = "\\d{1,3}(?:[\\s.,\\u00a0\\u202f]\\d{3})*(?:[.,]\\d{1,2})?";
/** One pattern, used by the crawl and its tests: "$19", "19 €", "19,99 грн", "USD 1,200", "49 zł". */
export const PRICE_RE = new RegExp(`(?:${SYM}\\s?${NUM}|${NUM}\\s?${SYM}|${CODE}\\s?${NUM}|${NUM}\\s?${CODE}(?![\\p{L}]))`, "giu");

export function pricesIn(text: string): string[] {
  return (text || "").match(PRICE_RE) ?? [];
}

export function aiView(p: ViewInput): AiView {
  const prices = pricesIn(p.bodyText);
  const schema = [...new Set(p.schemaTypes ?? [])];
  return {
    words: p.wordCount || 0,
    links: (p.internalOutlinks ?? []).length,
    prices: prices.length,
    priceSamples: prices.slice(0, 3).map((x) => x.replace(/\s+/g, " ").trim()),
    tables: p.tables ?? 0,
    faq: (p.questionHeadings ?? 0) + (schema.includes("FAQPage") ? 1 : 0),
    schema,
    h2: (p.h2 ?? []).length,
    start: (p.bodyText || "").replace(/\s+/g, " ").trim().slice(0, 300),
  };
}

const KEY = ["prices", "faq", "schema"] as const;

export function aiViewDiff(raw: AiView, ren: AiView): AiViewDiff {
  const elements: AiViewDiff["elements"] = {};
  const cmp = (a: number, b: number): ElementState => (b <= a ? "same" : a === 0 ? "onlyJs" : "fewer");
  for (const k of ["words", "links", "prices", "tables", "faq", "h2"] as const) {
    const s = cmp(raw[k], ren[k]);
    if (s !== "same") elements[k] = s;
  }
  const schemaOnlyJs = ren.schema.filter((t) => !raw.schema.includes(t));
  if (schemaOnlyJs.length) elements.schema = raw.schema.length ? "fewer" : "onlyJs";
  const share = ren.words > 0 ? raw.words / ren.words : 1;
  // A few words either way is noise, not hidden content.
  const wordsLost = ren.words - raw.words >= 50;
  const keyHidden = KEY.some((k) => elements[k] === "onlyJs");
  const verdict: Verdict = wordsLost && share < AI_VIEW_EMPTY ? "empty"
    : (wordsLost && share < AI_VIEW_OK) || keyHidden || KEY.some((k) => elements[k] === "fewer") ? "partial" : "ok";
  return { verdict, elements, schemaOnlyJs };
}

/** What a rendered page keeps (PageRecord.aiView). */
export interface AiViewRecord extends AiViewDiff { raw: AiView; rendered: AiView }
export function aiViewRecord(raw: ViewInput, rendered: ViewInput): AiViewRecord {
  const a = aiView(raw), b = aiView(rendered);
  return { raw: a, rendered: b, ...aiViewDiff(a, b) };
}

/**
 * A page the JavaScript sample may pick: `ok` when it is an HTML 200 page that was not rendered and has no AI view
 * yet.
 */
export interface SampleCandidate { url: string; title: string; linkScore: number; depth: number | null; ok: boolean }
/**
 * Pages where a script most often adds what matters: prices, plans, FAQ, products, comparisons (en, uk, es, fr,
 * pl).
 */
export const KEY_PAGE = /(pric|plan|tarif|pricing|cost|buy|shop|product|faq|help|compare|-vs-|\bvs\b|ціни|ціна|тариф|товар|питання|precio|producto|preguntas|prix|produit|questions|cennik|cena|produkt|pytania)/i;
/**
 * Which pages the JavaScript sample renders, at most `n`: the start page, pages that look like pricing or FAQ, the
 * strongest pages by link score, and the strongest page of each of the 8 biggest first-level folders.
 */
export function aiSample(pages: SampleCandidate[], n: number): string[] {
  const ok = pages.filter((p) => p.ok);
  const out: string[] = [], seen = new Set<string>();
  const add = (u: string) => { if (out.length < n && !seen.has(u)) { seen.add(u); out.push(u); } };
  const byScore = [...ok].sort((a, b) => b.linkScore - a.linkScore);
  const pathOf = (u: string) => { try { return new URL(u).pathname; } catch { return ""; } };
  for (const p of ok) if (p.depth === 0) add(p.url);
  for (const p of byScore.filter((p) => KEY_PAGE.test(pathOf(p.url)) || KEY_PAGE.test(p.title)).slice(0, Math.ceil(n / 3))) add(p.url);
  for (const p of byScore.slice(0, 10)) add(p.url);
  const folders = new Map<string, SampleCandidate[]>();
  for (const p of byScore) { const f = pathOf(p.url).split("/").filter(Boolean)[0]; if (f) { const l = folders.get(f) ?? []; l.push(p); folders.set(f, l); } }
  for (const [, l] of [...folders].sort((a, b) => b[1].length - a[1].length).slice(0, 8)) add(l[0].url);
  for (const p of byScore) add(p.url);
  return out;
}
