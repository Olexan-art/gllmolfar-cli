/** What is wrong with a site, page by page. One list for the screen, --json, --fail-on, the agent and the comparison. */
import type { PageRecord } from "../crawl/record.js";
import { endless } from "../crawl/crawl.js";
import { bodyUnread, isGone, langTextKey } from "../crawl/rules.js";
import { isCdnServiceUrl } from "../crawl/serviceUrl.js";
import { urlLang } from "../crawl/locales.js";
import { withoutTracking } from "../crawl/tracking.js";
import { samePageSeries } from "../crawl/pagination.js";
import { hostSection } from "../crawl/mapSection.js";
import { siteHost } from "../crawl/lib/sameSite.js";
import type { Analysis, CannibalPair } from "../topics/analyze.js";
import type { Meta } from "./store.js";

export interface Check { key: string; what: string; first: boolean; note?: string }
export const BROKEN: Check = { key: "broken", what: "broken (4xx, 5xx, no answer, loops)", first: true };
/** In the order they are shown: what to fix first, then the rest. */
export const CHECKS: Check[] = [
  { key: "captcha", what: "a bot check instead of the page", first: true },
  { key: "js", what: "empty until JavaScript runs", first: true },
  { key: "notitle", what: "no title", first: true },
  { key: "sametitle", what: "same title as another page", first: true },
  { key: "copies", what: "same text as another page", first: true },
  { key: "noh1", what: "no main heading (H1)", first: true },
  { key: "slow", what: "answered slower than 1 s", first: true },
  { key: "twins", what: "say the same as another page", first: true, note: "needs embeddings" },
  { key: "redirects", what: "redirects the site links to", first: false },
  { key: "gone", what: "links to removed pages (410)", first: false },
  { key: "insecure", what: "link to http:// pages", first: false },
  { key: "closed", what: "left out of search (noindex, canonical)", first: false },
  { key: "nofollow", what: "internal links with nofollow", first: false },
  { key: "orphans", what: "no internal links lead here", first: false },
  { key: "sitemap", what: "not in the sitemap", first: false },
  { key: "schema", what: "required schema properties missing", first: false },
  { key: "nodesc", what: "no description", first: false },
  { key: "samedesc", what: "same description as another page", first: false },
  { key: "thin", what: "fewer than 50 words", first: false },
  { key: "deep", what: "4 clicks or more from home", first: false },
  { key: "limited", what: "the site asked to slow down (429)", first: false },
];
export const checkOf = (key: string) => (key === "broken" ? BROKEN : CHECKS.find((c) => c.key === key));

/** Redirects that never end in a page: a browser says ERR_TOO_MANY_REDIRECTS. Crawls saved before 0.2.2 say it in the first words too. */
export const isLoop = (p: PageRecord) => endless(p);
export const isBroken = (p: PageRecord) => !p.challenge && (p.status === 0 || isLoop(p) || bodyUnread(p) || (p.status >= 400 && p.status !== 429 && !isGone(p)));
const ok = (p: PageRecord) => p.status === 200 && p.isHtml && !p.challenge && !bodyUnread(p);
const lang = (p: PageRecord) => urlLang(p.url) || (p.lang || "").slice(0, 2).toLowerCase();

/** The host a crawl is about: where its start page is. */
export const mainHost = (pages: PageRecord[]) => siteHost((pages.find((p) => p.source === "start") ?? pages[0])?.url ?? "") ?? "";
/** The section of an address: its first folder, the folder's own page included; a page beside the home page is "/". */
export function sectioner(pages: PageRecord[]): (url: string) => string {
  const main = mainHost(pages), mapSection = (u: string) => hostSection(u, main), known = new Set(pages.map((p) => mapSection(p.url)));
  return (url) => {
    const s = mapSection(url); if (s !== "/") return s;
    let seg: string[]; try { seg = new URL(url).pathname.split("/").filter(Boolean); } catch { return s; }
    const own = "/" + (seg.at(-1) ?? ""); return seg.length && seg.length <= 2 && known.has(own) ? own : s;
  };
}

/** Pairs a person would call twins: not one page under two campaign tags, not page 2 of a list, not a translation. */
export function realPairs(a: Analysis | null, pages: PageRecord[]): CannibalPair[] {
  if (!a) return [];
  const by = new Map(pages.map((p) => [p.url, p]));
  const rest = (u: string) => { try { const x = new URL(u), s = x.pathname.split("/").filter(Boolean); if (urlLang(u) && /^[a-z]{2}([-_][a-z]{2})?$/i.test(s[0] ?? "")) s.shift(); return s.join("/"); } catch { return u; } };
  return a.pairs.filter(({ a: x, b: y }) => {
    const p = by.get(x), q = by.get(y);
    return p && q && !p.serviceClass && !q.serviceClass && withoutTracking(x) !== withoutTracking(y) && !samePageSeries(x, y) && !(urlLang(x) !== urlLang(y) && rest(x) === rest(y));
  });
}

/** A crawl that ended at its limit. The queue may be empty then: past the limit nothing is put in it. */
export const atLimit = (s: Meta["summary"]) => !!s && (!!s.leftInQueue || (s.limit > 0 && s.crawled >= s.limit));
const whole = (m: Pick<Meta, "summary" | "state">) => m.state === "done" && !atLimit(m.summary) && m.summary?.order !== "smart", byLinks = (m: Pick<Meta, "summary" | "state">) => whole(m) && m.summary?.mode !== "sitemap" && m.summary?.mode !== "list";
/** Why a check has no answer for this crawl; null when it has one. Zero pages found is then not good news. */
export function unchecked(key: string, m: Pick<Meta, "summary" | "state">): string | null {
  if (key === "orphans" || key === "deep") return byLinks(m) ? null : "it needs a crawl of the whole site by links";
  if (key === "sitemap") return !whole(m) ? "it needs a crawl of the whole site" : m.summary?.sitemapComplete ? null : "the sitemap was not read whole";
  return null;
}

export type Found = Map<string, PageRecord[]>;
export function findAll(all: PageRecord[], meta: Pick<Meta, "summary" | "state">, analysis: Analysis | null): Found {
  const pages = all.filter((p) => !isCdnServiceUrl(p.url)), main = mainHost(all), good = pages.filter(ok), open = good.filter((p) => p.indexable);
  const groups = (key: (p: PageRecord) => string) => { const m = new Map<string, PageRecord[]>(); for (const p of open) { const k = key(p); if (k) { const g = m.get(k); if (g) g.push(p); else m.set(k, [p]); } } return [...m.values()].filter((g) => g.length > 1).flat(); };
  const has = (k: string) => !unchecked(k, meta);
  const twin = new Set(realPairs(analysis, pages).flatMap((x) => [x.a, x.b]));
  // a redirect nothing links to does its work; a crawl cut off before its links were counted cannot tell
  const linked = (p: PageRecord) => p.inlinks > 0 || !counted, counted = all.some((p) => p.inlinks > 0);
  const upgrade = (p: PageRecord) => p.url.replace(/^http:/, "https:") === p.finalUrl;
  const f: Record<string, PageRecord[]> = {
    broken: pages.filter(isBroken),
    captcha: pages.filter((p) => !!p.challenge),
    js: open.filter((p) => p.jsShell),
    notitle: open.filter((p) => !p.title),
    sametitle: groups((p) => (p.title ? langTextKey(lang(p), p.title.trim().toLowerCase()) : "")),
    copies: groups((p) => (p.wordCount >= 20 ? p.contentHash : "")),
    // on an empty app page a missing heading and few words are the same fault, said once under js
    noh1: open.filter((p) => !p.h1.length && !p.jsShell),
    slow: pages.filter((p) => p.responseMs > 1000),
    twins: pages.filter((p) => twin.has(p.url)),
    redirects: pages.filter((p) => (p.redirectChain.length > 0 || (p.status >= 300 && p.status < 400)) && !upgrade(p) && !isLoop(p) && linked(p)),
    gone: pages.filter((p) => isGone(p) && p.inlinks > 0),
    insecure: good.filter((p) => p.insecureOutlinks > 0),
    closed: good.filter((p) => !p.indexable),
    nofollow: good.filter((p) => p.nofollowOutlinks > 0),
    // these three need the whole site: over a part of it they would accuse pages the crawl simply had not reached
    orphans: has("orphans") ? open.filter((p) => p.inlinks === 0 && p.depth !== 0) : [],
    sitemap: has("sitemap") ? open.filter((p) => !p.inSitemap && siteHost(p.url) === main) : [],
    deep: has("deep") ? good.filter((p) => p.depth !== null && p.depth >= 4) : [],
    schema: good.filter((p) => (p.schemaErrors?.length ?? 0) > 0),
    nodesc: open.filter((p) => !p.metaDescription),
    samedesc: groups((p) => (p.metaDescription ? langTextKey(lang(p), p.metaDescription.trim().toLowerCase()) : "")),
    thin: open.filter((p) => p.wordCount < 50 && !p.jsShell),
    limited: pages.filter((p) => p.status === 429 && !p.challenge),
  };
  return new Map(Object.entries(f));
}

/** How the score is counted: what each group may take from 100, the share of pages at which it takes all of that, and
 * its checks. A page counts once in a group. 0.5 stands beside what is often done on purpose. */
export const SCORE = {
  critical: { max: 35, full: 0.2, checks: { broken: 1, captcha: 1, js: 1 } },
  speed: { max: 20, full: 0.5, checks: { slow: 1 } },
  content: { max: 25, full: 0.5, checks: { notitle: 1, sametitle: 1, copies: 1, noh1: 1, twins: 1 } },
  technical: { max: 20, full: 0.5, checks: { insecure: 1, orphans: 1, thin: 1, nodesc: 1, redirects: 0.5, closed: 0.5, deep: 0.5 } },
} as const satisfies Record<string, { max: number; full: number; checks: Record<string, number> }>;
export type ScoreGroup = keyof typeof SCORE;
/** What each group takes, and the ceiling: a site is not worth more than the share of its pages that could be read. */
export function scoreParts(found: Found, totalPages: number, partial: boolean): { score: number; taken: Record<ScoreGroup, number>; ceiling: number } {
  const taken = {} as Record<ScoreGroup, number>, total = Math.max(1, totalPages);
  for (const [name, g] of Object.entries(SCORE)) {
    const page = new Map<PageRecord, number>();
    for (const [key, w] of Object.entries(g.checks)) if (!(partial && (key === "orphans" || key === "deep"))) for (const p of found.get(key) ?? []) page.set(p, Math.max(page.get(p) ?? 0, w));
    let sum = 0; for (const w of page.values()) sum += w;
    taken[name as ScoreGroup] = g.max * Math.min(1, sum / total / g.full);
  }
  const unread = new Set([...(found.get("broken") ?? []), ...(found.get("captcha") ?? [])]).size, ceiling = totalPages > 0 ? 100 * Math.max(0, 1 - unread / total) : 0;
  return { score: Math.round(Math.max(0, Math.min(ceiling, 100 - Object.values(taken).reduce((a, b) => a + b, 0)))), taken, ceiling };
}
/** The health of a crawl, 0 to 100. `partial`: links were not followed over the whole site, so orphans and depth are not known. */
export const siteScore = (found: Found, totalPages: number, partial = false): number => scoreParts(found, totalPages, partial).score;

/** What a page shows under a check: the fact that put it there. */
export function detail(key: string, p: PageRecord): string {
  switch (key) {
    case "broken": return isLoop(p) ? (p.error === "Redirect loop" ? "redirect loop" : "too many redirects") : p.status ? `${p.status}` : "no answer";
    case "captcha": return p.challenge ?? "";
    case "slow": return `${(p.responseMs / 1000).toFixed(1)} s`;
    case "sametitle": return p.title;
    case "samedesc": return p.metaDescription;
    case "redirects": return `${p.redirectChain[0]?.status ?? p.status}, goes to ${p.finalUrl}`;
    case "gone": return `${p.inlinks} ${p.inlinks === 1 ? "link" : "links"}`;
    case "closed": return p.indexabilityStatus;
    case "insecure": return `${p.insecureOutlinks} links`;
    case "nofollow": return `${p.nofollowOutlinks} links`;
    case "schema": return [...new Set(p.schemaErrors)].join(", ");
    case "js": case "thin": return `${p.wordCount} words`;
    case "deep": return `${p.depth} clicks`;
    default: return "";
  }
}
