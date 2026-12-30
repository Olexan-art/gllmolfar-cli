/** Pure functions only. */

/**
 * Two pages that mean the same (cannibalization) from this cosine up, and a near copy (merge them) from the
 * second. One source for the analysis, the draft lab and every screen: the 0.94 had been typed in six places.
 */
export const CANNIBAL_AT = 0.94;
export const NEAR_COPY_AT = 0.97;

export interface RowLike {
  status: number;
  contentType?: string;
  title?: string;
  wordCount?: number;
  responseMs?: number;
}

const isHtml = (ct: string | undefined) => /^\s*(text\/html|application\/xhtml\+xml)/i.test(ct || "");

/**
 * The crawler: a 200 HTML answer whose body could not be read (an error while reading, usually the timeout reached
 * mid-body) or arrived empty. Such a page was not read: it is asked again, and if it fails again it is a fetch
 * failure, never a page "without a title".
 */
export function bodyFailed(status: number, contentType: string, bytes: number, error?: string | null): boolean {
  return status === 200 && isHtml(contentType) && (!!error || bytes === 0);
}

/** It counts as "no response". */
export function bodyUnread(r: RowLike | null | undefined): boolean {
  return !!r && r.status === 200 && isHtml(r.contentType) && !r.title && !r.wordCount && !r.responseMs;
}

/** A page that was read: it answered, and a 200 HTML answer came with its body. */
export function wasRead(r: RowLike | null | undefined): boolean {
  return !!r && r.status > 0 && !bodyUnread(r);
}

/**
 * What an hreflang target is, for the nonOk and noReturn checks: - "ok": read, 200 — its own hreflang can be
 * checked for the way back; - "nonOk": read, and answered with another status (a redirect, a 404, a 5xx); -
 * "notRead": asked for and not read (no answer, a cut-off body). Not the target's fault as far as the crawl knows,
 * so it is neither "non-200" nor "no return"; - "notCrawled": not part of this crawl and no status check either.
 * `altStatus` is the status from the "main language only" check, for a target the crawl left out.
 */
export type HreflangTargetState = "ok" | "nonOk" | "notRead" | "notCrawled";
export function hreflangTarget(t: RowLike | null | undefined, altStatus?: number): HreflangTargetState {
  if (t) return !wasRead(t) ? "notRead" : t.status !== 200 ? "nonOk" : "ok";
  if (altStatus === undefined || altStatus === null) return "notCrawled";
  return altStatus === 0 ? "notRead" : altStatus !== 200 ? "nonOk" : "ok";
}

/** The key under which titles (and descriptions) are compared: the page's language, then the text. */
export function langTextKey(lang: string | null | undefined, text: string): string {
  return `${(lang || "").slice(0, 2).toLowerCase()}\u0001${text}`;
}

/**
 * Whether the sitemaps are read again at the end of a crawl before "not in sitemap" is reported: when some pages
 * would be reported, the first reading is old enough for pages to have been published since, and a second reading
 * stays cheap (a site with millions of sitemap URLs is not read twice).
 */
export const SITEMAP_REREAD = { minAgeMs: 2 * 60_000, maxUrls: 500_000 };
export function shouldRereadSitemap(o: { candidates: number; sitemapUrls: number; complete: boolean; readStartedAt: number; now: number }): boolean {
  return o.candidates > 0 && o.complete && o.sitemapUrls > 0 && o.sitemapUrls <= SITEMAP_REREAD.maxUrls && o.now - o.readStartedAt >= SITEMAP_REREAD.minAgeMs;
}

export { textNearPairs, closestOf, TEXT_DUP_MIN } from "./neardup.js";
import { isCdnServiceUrl } from "./serviceUrl.js";
export { isCdnServiceUrl };
export { mapSection } from "./mapSection.js";

export { metaHas, metaNoindex, xRobotsHas, xRobotsNoindex, robotsDirective } from "./robotsMeta.js";

export function isCrawlError(r: (RowLike & { challenge?: string | null; url?: string }) | null | undefined): boolean {
  if (!r || isCdnServiceUrl(r.url)) return false; // Cloudflare's own address: not a page of the site
  if (r.status === 0 || bodyUnread(r)) return true;
  return r.status >= 400 && r.status !== 429 && !isGone(r) && !r.challenge;
}
/** 410 Gone: the page was removed on purpose, and the site says so. No error; links that still lead to it are the finding. */
export const isGone = (r: { status?: number | null; challenge?: string | null } | null | undefined): boolean => !!r && r.status === 410 && !r.challenge;

export interface CrawlScope {
  /** URLs the crawl saved. */
  pages: number;
  /** The URL limit it ran with; 0 when unknown. */
  limit: number;
  /**
   * It stopped before the site ran out of URLs: at its limit, stopped by a person, or with URLs left in the queue.
   */
  capped: boolean;
  /** The address it started from, as saved; absent when the caller does not know it. */
  start?: string;
  /** Its mode (spider, sitemap, both, list, recrawl), as saved; absent when the caller does not know it. */
  mode?: string;
  /**
   * A fingerprint of the settings that decide which URLs it may take (include, exclude, depth…); absent on crawls
   * saved before it was kept.
   */
  filters?: string;
}
/**
 * The start address as far as coverage goes: no scheme, no "www.", no fragment, no trailing slash, host in lower
 * case.
 */
function startKey(u: string): string {
  const s = u.trim().replace(/#.*$/, "").replace(/^[a-z][a-z0-9+.-]*:\/\//i, "");
  const cut = s.search(/[/?]/), host = (cut < 0 ? s : s.slice(0, cut)).toLowerCase().replace(/^www\./, ""), rest = cut < 0 ? "" : s.slice(cut);
  return host + rest.replace(/\/+(\?|$)/, "$1");
}
/**
 * Two crawls that stopped early covered the same part of the site only when they set out alike: the same start,
 * the same mode, the same filters. Each is compared only when both crawls carry it, so a crawl saved before it was
 * kept is compared as before. The URL limit is not compared: for crawls that stopped early it is what their size
 * already says.
 */
export function sameCoverage(a: CrawlScope, b: CrawlScope): boolean {
  if (a.start && b.start && startKey(a.start) !== startKey(b.start)) return false;
  if (a.mode && b.mode && a.mode !== b.mode) return false;
  if (a.filters && b.filters && a.filters !== b.filters) return false;
  return true;
}
/**
 * Sizes this close are the same crawl of a site, whatever stopped them (the alerts' floor for a page drop, 0.9).
 */
export const SAME_SIZE = 0.9;
/**
 * Two crawls compare by their counts when both covered the whole site they could reach, or when they are near
 * enough the same size. One that stopped early, at a clearly different size, does not. Two that both stopped early
 * must also have set out alike (sameCoverage): the same size reached from another start, in another mode or under
 * other filters is another part of the site.
 */
export function comparable(a: CrawlScope, b: CrawlScope): boolean {
  if (!a.capped && !b.capped) return true;
  if (a.capped && b.capped && !sameCoverage(a, b)) return false;
  const lo = Math.min(a.pages, b.pages), hi = Math.max(a.pages, b.pages);
  return hi === 0 || lo / hi >= SAME_SIZE;
}

export interface RatedStats { rv?: number; ov?: string; focus?: string }
/**
 * Two scores (health, the number of fixes) compare only when made with the same ratings table (rv), the same
 * ratings of the person's own (ov) and the same focus mode.
 */
export function sameRatings(a: RatedStats | null | undefined, b: RatedStats | null | undefined): boolean {
  return a?.rv === b?.rv && (a?.ov ?? "") === (b?.ov ?? "") && a?.focus === b?.focus;
}
/**
 * May a change between two saved crawls be drawn as a change of the site? Counts (pages, errors, non-indexable)
 * need comparable scopes; scores (health, fixes) need the same ratings too. A crawl without a scope (a caller that
 * does not know it) is taken at its word, as alerts.ts does.
 */
export interface SavedCrawlLike { scope?: CrawlScope | null; stats?: RatedStats | null }
export function countsComparable(a: SavedCrawlLike | null | undefined, b: SavedCrawlLike | null | undefined): boolean {
  if (!a || !b) return false;
  return !a.scope || !b.scope || comparable(a.scope, b.scope);
}
export function scoresComparable(a: SavedCrawlLike | null | undefined, b: SavedCrawlLike | null | undefined): boolean {
  return countsComparable(a, b) && sameRatings(a!.stats, b!.stats);
}
