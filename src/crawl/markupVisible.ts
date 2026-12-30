/**
 * Markup against the visible page. Google's structured data guidelines ask that markup describe what a reader of
 * the page can see; a price, an answer or a rating only in the markup is a mismatch that can cost the rich result
 * or bring a manual action. Each finding here is a possible problem a person must confirm — a price can be drawn
 * by a script, an author named in an image — so they are never errors.
 */
import { pricesIn } from "./aiview.js";

type Obj = Record<string, unknown>;
export interface VisibleInput {
  nodes: Obj[];
  bodyText: string;
  /** All the text of the body, header, footer and author boxes included; the author is looked for here. Default: bodyText. */
  pageText?: string;
  title: string;
  h1: string[];
  /** Absolute addresses the page links to. */
  links: string[];
  /** Datetime values of the page's <time> elements. */
  times: string[];
}

const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : v === undefined || v === null ? [] : [v]);
const isObj = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);
const typesOf = (o: Obj) => list(o["@type"]).filter((x): x is string => typeof x === "string").map((t) => t.replace(/^(?:https?:\/\/(?:www\.)?schema\.org\/|schema:)/i, ""));
const norm = (s: string) => s.toLowerCase().normalize("NFKC").replace(/<[^>]*>/g, " ").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const words = (s: string) => new Set(norm(s).split(" ").filter((w) => w.length > 2));
const textOf = (v: unknown): string => (typeof v === "string" ? v : isObj(v) ? String(v.text ?? v.name ?? "") : "");
const nameOf = (v: unknown): string => (typeof v === "string" ? v : isObj(v) ? String(v.name ?? "") : Array.isArray(v) ? nameOf(v[0]) : "");
const ARTICLE = /^(?:[A-Za-z]*Article|[A-Za-z]*Posting|Report)$/;
const RATING_WORDS = /★|☆|\b(?:ratings?|reviews?|stars?|rated|score|відгук\w*|оцінк\w*|рейтинг\w*|reseñ\w*|valoraci\w*|calificaci\w*|estrellas|avis|notes?|étoiles|opini\w*|ocen\w*|gwiazd\w*)\b/iu;
/** "1 299,00" "1,299.00" "19,99" "€19" → 1299, 1299, 19.99, 19. */
export function priceNumber(s: string): number {
  let t = s.replace(/[^\d.,\s  ]/g, "").replace(/[\s  ]/g, "");
  const lastSep = Math.max(t.lastIndexOf("."), t.lastIndexOf(","));
  if (lastSep >= 0 && t.length - lastSep - 1 <= 2) t = t.slice(0, lastSep).replace(/[.,]/g, "") + "." + t.slice(lastSep + 1);
  else t = t.replace(/[.,]/g, "");
  return t ? Number(t) : NaN;
}
const SYMBOL_CODE: Array<[RegExp, string]> = [[/€|\bEUR\b/i, "EUR"], [/£|\bGBP\b/i, "GBP"], [/₴|грн|\bUAH\b/i, "UAH"], [/zł|\bzl\b|\bPLN\b/i, "PLN"], [/\bUSD\b|US\$/i, "USD"], [/¥|\bJPY\b/i, "JPY"], [/₹|\bINR\b/i, "INR"], [/\bCHF\b/i, "CHF"]];
const sameUrl = (a: string, b: string) => a.replace(/[#?].*$/, "").replace(/\/$/, "") === b.replace(/[#?].*$/, "").replace(/\/$/, "");

export function markupVsVisible(p: VisibleInput): string[] {
  const out: string[] = [];
  if (!p.nodes.length) return out;
  const is = (o: Obj, re: RegExp) => typesOf(o).some((t) => re.test(t));
  let body: string | null = null;
  const nbody = () => (body ??= " " + norm(p.bodyText) + " ");

  // Prices and currency, from offers.
  const offers = p.nodes.filter((o) => is(o, /^(?:Offer|AggregateOffer)$/));
  const marked = offers.flatMap((o) => [o.price, o.lowPrice, o.highPrice]).map((v) => (typeof v === "number" ? v : typeof v === "string" ? Number(v.trim()) : NaN)).filter((n) => Number.isFinite(n) && n > 0);
  if (marked.length) {
    const shown = pricesIn(p.bodyText);
    const nums = shown.map(priceNumber).filter(Number.isFinite);
    if (!shown.length) out.push(`priceHidden:${marked[0]}`);
    else if (!marked.some((m) => nums.some((n) => Math.abs(n - m) < 0.005))) out.push(`price:${marked[0]}`);
    const cur = offers.map((o) => (typeof o.priceCurrency === "string" ? o.priceCurrency.trim().toUpperCase() : "")).find(Boolean);
    if (cur && shown.length) {
      const seen = new Set<string>(); for (const s of shown) for (const [re, c] of SYMBOL_CODE) if (re.test(s)) seen.add(c);
      if (seen.size && !seen.has(cur)) out.push(`currency:${cur}`);
    }
  }

  // FAQ and Q&A: each answer (and question) should be readable on the page; the first 80 characters, normalised.
  const qa = p.nodes.filter((o) => is(o, /^(?:FAQPage|QAPage)$/));
  if (qa.length) {
    let n = 0, miss = 0;
    for (const page of qa) for (const q of list(page.mainEntity).filter(isObj)) {
      for (const a of [q.name, ...list(q.acceptedAnswer), ...list(q.suggestedAnswer)]) {
        const full = norm(textOf(a)), t = full.length > 80 ? full.slice(0, 80).replace(/\s\S*$/, "") : full;
        if (t.length < 8) continue;
        n++; if (!nbody().includes(" " + t)) miss++;
      }
    }
    if (miss) out.push(`answers:${miss}/${n}`);
  }

  const rated = p.nodes.filter((o) => is(o, /^(?:AggregateRating|Review)$/));
  if (rated.length) {
    const values = rated.map((o) => (isObj(o.reviewRating) ? o.reviewRating.ratingValue : o.ratingValue)).map((v) => String(v ?? "").trim()).filter(Boolean);
    if (!RATING_WORDS.test(p.bodyText) && !values.some((v) => p.bodyText.includes(v) || p.bodyText.includes(v.replace(".", ",")))) out.push("rating");
  }

  // An article's headline against its H1 and title: half its words in either is the same headline.
  const art = p.nodes.find((o) => is(o, ARTICLE) && typeof o.headline === "string" && o.headline.trim());
  if (art) {
    const hw = words(String(art.headline));
    const overlap = (s: string) => { const w = words(s); if (!hw.size || !w.size) return 0; let k = 0; for (const x of hw) if (w.has(x)) k++; return k / Math.min(hw.size, w.size); };
    const against = [...p.h1, p.title].filter(Boolean);
    if (against.length && hw.size && against.every((s) => overlap(s) < 0.5)) out.push("headline");
  }

  // Breadcrumbs: each crumb that links somewhere (not the last, which is the page) should be a link on the page.
  for (const bc of p.nodes.filter((o) => is(o, /^BreadcrumbList$/))) {
    const items = list(bc.itemListElement).filter(isObj);
    const linked = items.slice(0, -1).map((li) => (typeof li.item === "string" ? li.item : isObj(li.item) ? String(li.item["@id"] ?? li.item.url ?? "") : "")).filter((u) => /^https?:/i.test(u));
    if (!linked.length) continue;
    const miss = linked.filter((u) => !p.links.some((l) => sameUrl(l, u))).length;
    if (miss) { out.push(`crumbs:${miss}/${linked.length}`); break; }
  }

  // Author and dates of the article.
  if (art) {
    const author = nameOf(art.author).trim();
    if (author.length >= 3 && !nbody().includes(" " + norm(author) + " ") && !(p.pageText && (" " + norm(p.pageText) + " ").includes(" " + norm(author) + " "))) out.push("author");
    const day = (s: unknown) => (typeof s === "string" ? s.trim().slice(0, 10) : "");
    const dates = [day(art.datePublished), day(art.dateModified)].filter(Boolean);
    const times = p.times.map(day).filter(Boolean);
    if (dates.length && times.length && !times.some((t) => dates.includes(t))) out.push("date");
  }
  return out;
}
