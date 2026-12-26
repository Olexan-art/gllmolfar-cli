/**
 * Everything is read from the page itself: JSON-LD (Article, Person, Organization), meta tags, <time>, bylines,
 * tel: and mailto: links, and the visible text. Heuristics are named as such.
 */
import type * as cheerio from "./vendor/cheerio.js";
import { CHROME, under } from "./dom.js";

export interface TrustSignals {
  author: string;
  datePublished: string;
  dateModified: string;
  /** Links to other sites from the content (not menus or footers): sources a claim can point to. */
  extContentLinks: number;
  /** Sentences carrying a number, a percentage or "studies show": claims that want a source (heuristic). */
  statSentences: number;
  phones: string[];
  emails: string[];
  orgNames: string[];
  sameAs: string[];
  hasPerson: boolean;
}

const clean = (s: unknown) => String(s ?? "").replace(/\s+/g, " ").trim();
/*
 * The schema.org types whose author and dates are the page's. An Organization counts as an author as much as a
 * Person: nameOf reads either.
 */
const ARTICLE = /^(?:[A-Za-z]*Article|[A-Za-z]*Posting|[A-Za-z]*Page|Report|APIReference|CreativeWork|DefinedTerm|DefinedTermSet|HowTo|Recipe|Review|Course|Book|Dataset|Guide|SoftwareApplication|WebApplication|MobileApplication|SoftwareSourceCode|VideoObject|PodcastEpisode)$/;
/** Exported for its test. */
export const isAuthoredType = (t: string) => ARTICLE.test(t);
const ORG = /^(Organization|Corporation|LocalBusiness|OnlineBusiness|OnlineStore|NewsMediaOrganization|EducationalOrganization|Store|ProfessionalService)$/;

function nameOf(v: unknown): string {
  if (typeof v === "string") return clean(v);
  if (Array.isArray(v)) return v.map(nameOf).filter(Boolean).join(", ");
  if (v && typeof v === "object") return clean((v as Record<string, unknown>).name);
  return "";
}
const toList = (v: unknown): string[] => (Array.isArray(v) ? v : v ? [v] : []).map((x) => clean(typeof x === "object" && x ? (x as Record<string, unknown>)["@id"] ?? (x as Record<string, unknown>).url : x)).filter(Boolean);

export function trustSignals($: cheerio.CheerioAPI, bodyText: string, finalUrl: string): TrustSignals {
  let author = "", datePublished = "", dateModified = "", hasPerson = false;
  const orgNames = new Set<string>(), sameAs = new Set<string>(), phones = new Set<string>(), emails = new Set<string>();
  $('script[type="application/ld+json"]').each((_, el) => {
    try {
      const walk = (v: unknown): void => {
        if (Array.isArray(v)) return v.forEach(walk);
        if (!v || typeof v !== "object") return;
        const o = v as Record<string, unknown>;
        const types = (Array.isArray(o["@type"]) ? o["@type"] : [o["@type"]]).map(String);
        if (types.some((t) => ARTICLE.test(t))) {
          if (!author) author = nameOf(o.author);
          if (!datePublished && o.datePublished) datePublished = clean(o.datePublished);
          if (!dateModified && o.dateModified) dateModified = clean(o.dateModified);
          if (o.author && typeof o.author === "object") walk(o.author);
        }
        if (types.includes("Person")) { hasPerson = true; for (const s of toList(o.sameAs)) sameAs.add(s); }
        if (types.some((t) => ORG.test(t))) {
          if (o.name) orgNames.add(clean(o.name));
          for (const s of toList(o.sameAs)) sameAs.add(s);
          if (o.telephone) phones.add(normPhone(String(o.telephone)));
          if (o.email) emails.add(clean(o.email).replace(/^mailto:/i, "").toLowerCase());
        }
        for (const k of ["@graph", "publisher", "mainEntity", "isPartOf"]) if (o[k]) walk(o[k]);
      };
      walk(JSON.parse($(el).text()));
    } catch { /* Invalid JSON-LD: nothing to read */ }
  });
  if (!author) author = clean($('meta[name="author" i]').attr("content")) || clean($('[rel="author"]').first().text()) || clean($('[itemprop="author"]').first().text()) || clean($('[class*="byline" i], [class*="author" i]').filter((_, e) => $(e).text().length < 80).first().text());
  if (!datePublished) datePublished = clean($('meta[property="article:published_time" i]').attr("content")) || clean($('[itemprop="datePublished"]').attr("content") || $('[itemprop="datePublished"]').attr("datetime"));
  if (!dateModified) dateModified = clean($('meta[property="article:modified_time" i]').attr("content")) || clean($('[itemprop="dateModified"]').attr("content") || $('[itemprop="dateModified"]').attr("datetime"));
  if (!datePublished) { const t = $("main time[datetime], article time[datetime]").first().attr("datetime"); if (t) datePublished = clean(t); }
  $('a[href^="tel:" i]').each((_, e) => { const p = normPhone(($(e).attr("href") || "").slice(4)); if (p.length >= 7) phones.add(p); });
  $('a[href^="mailto:" i]').each((_, e) => { const m = ($(e).attr("href") || "").slice(7).split("?")[0].trim().toLowerCase(); if (/@/.test(m)) emails.add(m); });
  let host = ""; try { host = new URL(finalUrl).hostname.replace(/^www\./, ""); } catch { }
  let extContentLinks = 0;
  $("a[href]").each((_, e) => {
    if (under(e, CHROME)) return;
    const h = $(e).attr("href") || ""; if (!/^https?:\/\//i.test(h)) return;
    try { const x = new URL(h).hostname.replace(/^www\./, ""); if (x && host && x !== host && !x.endsWith("." + host)) extContentLinks++; } catch { }
  });
  const sentences = bodyText.split(/(?<=[.!?])\s+/);
  const statSentences = sentences.filter((s) => /\d+(?:[.,]\d+)?\s?%|\b\d{1,3}(?:[ ,.]\d{3})+\b|\b\d+(?:[.,]\d+)?\s?(?:million|billion|trillion|млн|млрд|тис\.?|mln|mld|millones|milliards?)\b|\b(?:studies|research|survey|according to|дослідження|за даними|según|selon|według)\b/i.test(s)).length;
  return { author: author.slice(0, 120), datePublished: datePublished.slice(0, 40), dateModified: dateModified.slice(0, 40), extContentLinks, statSentences,
    phones: [...phones].slice(0, 10), emails: [...emails].slice(0, 10), orgNames: [...orgNames].slice(0, 5), sameAs: [...sameAs].slice(0, 20), hasPerson };
}
function normPhone(p: string): string { const d = p.replace(/[^\d+]/g, ""); return d.startsWith("00") ? "+" + d.slice(2) : d; }
