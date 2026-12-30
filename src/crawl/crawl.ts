import { CrawlFrontier } from "./lib/frontier.js";
import { sectionCounts } from "./mapSection.js";
import { problemOf, type ArmEstimate } from "./sample.js";
import { bodyFailed, shouldRereadSitemap } from "./rules.js";
import { HostGate, type ThrottleState } from "./lib/rateLimiter.js";
import { resolveSiteOrigin } from "./lib/resolveOrigin.js";
import { mayFetch, guardedFetch, webFetch } from "./privateHost.js";
import { fetchRobotsFromSite, discoverSitemapUrls, parseRobotsText, type SitemapFileInfo, type RobotsData } from "./lib/discovery.js";
import { blockingRule, parseRobotsTxt, PERMISSIVE_RULES, type RobotsRules } from "./lib/robotsRules.js";
import { siteHost } from "./lib/sameSite.js";
import { isHtmlContentType } from "./lib/nonPageUrl.js";
import { normalizeUrl, resolveUrl, calculatePageRank } from "./lib/extract.js";
import { parsePage, statusText } from "./page.js";
import { robotsDirective } from "./robotsMeta.js";
import { pageRankSteps } from "./pagerank.js";
import { LinkGraph } from "./graph.js";
import { effectiveLimit } from "./limits.js";
import { SitemapIndex } from "./sitemapIndex.js";
import { captchaUrl, CheckWatch, detectChallenge } from "./challenge.js";
import { isVariant, landVariants, namesClean, VariantGate, withoutQuery, type VariantCount } from "./variants.js";
import { AI_BOTS, robotsDecision } from "./ai.js";
import { aiViewRecord } from "./aiview.js";
import { extract, type ExtractRule } from "./custom.js";
import { CRAWLER_UA } from "./ua.js";
import { isRefusedUrl, RefusedSiteError, REFUSED_CODE } from "./zone.js";
import { isCdnServiceUrl } from "./serviceUrl.js";
import { LangScope, urlLang } from "./locales.js";
import type { PageRecord, RedirectStep } from "./record.js";
import { RenderGate, renderGained } from "./renderGate.js";
import { hasTracking, withoutTracking } from "./tracking.js";
import { lazyImagesOf, renderHtml, renderLazy, type LazyScan, type RenderResult } from "./lazy.js";

export type CrawlMode = "both" | "spider" | "sitemap" | "list";

/** Which URLs the crawl may visit and how it asks for them (Screaming Frog's Spider configuration). */
export interface CrawlConfig {
  /** Regular expressions; when any are given, a URL must match one. */
  include?: string[];
  /** Regular expressions; a URL matching any is skipped. */
  exclude?: string[];
  /** Clicks from the start URL to follow; 0 for no limit. */
  maxDepth?: number;
  /** URLs with a query string: crawl as found, crawl without the query, or skip. */
  query?: "keep" | "strip" | "skip";
  /** Treat subdomains of the start host (blog.example.com) as part of the site. */
  subdomains?: boolean;
  /** Follow internal links marked rel="nofollow". */
  followNofollow?: boolean;
  /** Extra request headers, e.g. Accept-Language or a Cookie; also Authorization for basic auth. */
  extraHeaders?: Record<string, string>;
  /** Request every external link once and record its status. */
  checkExternal?: boolean;
  /** At most this many external URLs are checked. */
  externalLimit?: number;
  /** Custom extraction and source search rules (custom.ts). */
  extractors?: ExtractRule[];
  /** A robots.txt to use instead of the site's (to test changes before they go live). */
  customRobots?: string;
  /**
   * At most this many URLs queued per host (with subdomains on, each subdomain is a host); 0 or absent for no cap.
   */
  maxPerHost?: number;
  /** Links found only in these parts of a page are not followed (menus and footers repeat on every page). */
  skipLinkPos?: Array<"nav" | "header" | "footer" | "aside">;
  /** Links inside elements matching this CSS selector (filters, facets) are not followed. */
  skipLinkSelector?: string;
  /**
   * "main" leaves out the site's other language versions (locales.ts): the start page's language and pages filed
   * under no code are crawled, the rest are not asked for. Their hreflang targets get a status request each, up to
   * ALT_CHECK_LIMIT. "all" or absent: every language, as before. Ignored in list mode.
   */
  languages?: "all" | "main";
  /**
   * Stay inside the start URL's folder (startFolder below). Links, redirects and sitemap URLs outside it are left
   * out and counted as excluded; the start URL, list mode, seed URLs and URLs added by hand stay exempt.
   */
  startFolder?: boolean;
  /**
   * Query parameters removed from every URL found (names, case-insensitive) while the others are kept. Only with
   * query "keep": "strip" already removes them all. Tracking parameters are judged by tracking.ts as before.
   */
  stripParams?: string[];
}

/** The URL without the named query parameters (case-insensitive); the input as it was when it does not parse. */
export function withoutParams(url: string, names: string[]): string {
  if (!names.length || !url.includes("?")) return url;
  try {
    const u = new URL(url), drop = new Set(names.map((n) => n.toLowerCase()));
    let changed = false;
    for (const k of [...u.searchParams.keys()]) if (drop.has(k.toLowerCase())) { u.searchParams.delete(k); changed = true; }
    return changed ? u.href.replace(/\?(?=#|$)/, "") : url;
  } catch { return url; }
}

/**
 * A start URL that is a sitemap file (…/sitemap.xml, …/post-sitemap.xml.gz): the crawl reads that file and the
 * sitemaps it lists, and nothing else, instead of fetching the XML as a page and walking from it.
 */
export function isSitemapFile(url: string): boolean {
  try { return /\.xml(\.gz)?$/i.test(new URL(url.includes("://") ? url : `https://${url}`).pathname); } catch { return false; }
}

/**
 * The folder a crawl stays in. The path up to its last "/": /blog/post.html → /blog/. A last segment without a dot
 * reads as a folder named without its slash, so /blog stays in /blog/ (and /blog itself).
 */
export function startFolder(startUrl: string): string {
  let p: string;
  try { p = new URL(startUrl).pathname; } catch { return "/"; }
  if (p.endsWith("/")) return p;
  const last = p.slice(p.lastIndexOf("/") + 1);
  return last.includes(".") ? p.slice(0, p.lastIndexOf("/") + 1) : p + "/";
}

/** True when the URL's path is inside the folder (or is the folder named without its slash). */
export function inFolder(url: string, folder: string): boolean {
  if (folder === "/") return true;
  let p: string;
  try { p = new URL(url).pathname; } catch { return false; }
  return p.startsWith(folder) || p === folder.slice(0, -1);
}

/** Hreflang targets in languages left out that are asked for their status, spread over the languages. */
export const ALT_CHECK_LIMIT = 300;

/** What "main language only" left out, and the status of the language versions the crawled pages name. */
export interface LangSummary {
  main: string;
  /** URLs left out, by language, most first. */
  skipped: Array<{ lang: string; urls: number }>;
  /** Hreflang targets in those languages that the crawled pages name. */
  alternates: number;
  /**
   * The ones asked for their status (HEAD, else GET, the body not read); the first answer, so a redirect is a 3xx.
   */
  checks: Array<{ url: string; lang: string; status: number }>;
}

/** Pause, resume and add URLs while a crawl runs. */
/** What a running crawl can say about itself. */
export interface CrawlBridge {
  /** How many URLs wait in each section, for the live site map. */
  waiting(): Array<[string, number]>;
}

export class CrawlControl {
  paused = false;
  private added: string[] = [];
  /** Set by crawlSite while it runs (CrawlBridge). */
  bridge: CrawlBridge | null = null;
  pause() { this.paused = true; }
  resume() { this.paused = false; }
  add(urls: string[]) { this.added.push(...urls); }
  take(): string[] { const a = this.added; this.added = []; return a; }
}

export interface CrawlOptions {
  startUrl: string;
  maxPages?: number;
  mode?: CrawlMode;
  /** List mode: crawl exactly these URLs, follow no links. */
  listUrls?: string[];
  /**
   * Re-crawl + find new: URLs queued right after the start URL, before any link is followed — the previous crawl's
   * URLs, so every one of them is asked for again and a missing page is a 404 that was seen, not a page the crawl
   * did not reach. Links are still followed (spider, both, sitemap modes), and the URL limit left after them goes
   * to pages the last crawl did not have.
   */
  seedUrls?: string[];
  /** Pages an interrupted crawl of the same site already read: they are not asked for again, and their links are followed. */
  resume?: PageRecord[];
  /** Parallel requests to the site. */
  concurrency?: number;
  /** Requests per second ceiling for the host; robots Crawl-delay wins when slower. */
  maxRps?: number;
  respectRobots?: boolean;
  /** The robots.txt token to obey when crawling as another bot (GPTBot, ClaudeBot…). */
  robotsToken?: string;
  timeoutMs?: number;
  /** User-Agent header for page requests. Robots rules are still read for GLLmolfar's own token. */
  userAgent?: string;
  /**
   * JavaScript rendering. "auto" renders only pages whose served HTML has little text (the pages a crawler without
   * a browser reads as empty); "all" renders every HTML page. The caller supplies the browser: crawl-core stays
   * free of one.
   */
  renderMode?: "off" | "auto" | "all";
  render?: (url: string) => Promise<RenderResult | null>;
  /** Below this many words, "auto" renders the page. */
  renderBelowWords?: number;
  config?: CrawlConfig;
  control?: CrawlControl;
  /** The HTML as served, and after JavaScript when the page was rendered, for the source pane. */
  onHtml?: (url: string, raw: string, rendered: string | null) => void;
  /** Reads a page off this thread; without it pages are read in-process. */
  parse?: (job: ParseJob) => Promise<Parsed>;
  /** The graph the crawl's links go into (graph.ts), so the caller holds the same one; a new one when absent. */
  graph?: LinkGraph;
  signal?: AbortSignal;
  onEvent?: (event: CrawlEvent) => void;
  /**
   * A page answered with a CAPTCHA or a bot check. The caller may stop the crawl, let a person pass the check, and
   * answer "retry": the page is asked again (at most twice), with the cookies the check left (cookiesFor). "skip"
   * records it as a bot check, as without this hook. The worker that met it waits for the answer; the caller
   * pauses the others through the control.
   */
  onChallenge?: (url: string, challenge: string) => Promise<"retry" | "skip">;
  /** A Cookie header for a page request, e.g. the cookies a passed check set. "" for none. */
  cookiesFor?: (url: string) => Promise<string>;
  /**
   * "smart" reads a sample of a large site where its problems are (sample.ts): maxPages is the budget, the URLs
   * found wait by pattern, and the summary says how many problem pages each pattern is expected to hold. Absent or
   * "bfs": first found first, as always. List mode ignores it.
   */
  order?: "bfs" | "smart";
}

export interface ExternalCheck { url: string; status: number; statusText: string; ms: number; error?: string }

export type CrawlEvent =
  | { type: "info"; message: string }
  /** The start address is served from another origin, and that one is crawled. */
  /** Retry: a page that got no answer, asked again at the end of the crawl; it replaces its earlier record. */
  | { type: "page"; page: PageRecord; crawled: number; queued: number; limit: number; retry?: boolean }
  | { type: "sitemap"; filesScanned: number; urlsFound: number }
  | { type: "external"; check: ExternalCheck; checked: number; queued: number }
  | { type: "excluded"; count: number }
  /** Addresses with parameters left out because their pages name the page without them (variants.ts), so far. */
  | { type: "variants"; count: number; patterns: VariantCount[] }
  /** Pages "auto" did not render because renders in their section added nothing (renderGate.ts). */
  /**
   * The smart sample as it goes, at most every 1.5 s: the patterns most expected to hold problem pages
   * (SAMPLE_LIVE), the pages read since the last one with their pattern and verdict, and the pool's totals.
   */
  | { type: "sample"; sample: ArmEstimate[]; picks: { pattern: string; bad: boolean }[]; found: number; read: number; bad: number }
  | { type: "renderSkipped"; count: number; sections: { section: string; rendered: number; skipped: number }[] }
  /** The pages are crawled; the rest of the sitemap files are still being read for membership. */
  | { type: "stage"; stage: "sitemaps" | "alternates" | "retry" }
  /** "main language only": what was left out so far, and at the end the alternates' statuses. */
  | { type: "languages"; languages: LangSummary }
  /** The rules the crawl runs under, once robots.txt is read: what it allows and the pace it sets. */
  | { type: "robots"; robots: RobotsSummary; intervalMs: number; concurrency: number; delayFromRobots: boolean }
  /** The site's pace changed — slowed by 429/503, paused after dropped connections, or back up. */
  | ({ type: "throttle" } & ThrottleState)
  | { type: "done"; summary: CrawlSummary };

/** What robots.txt said, kept with the crawl for the project cards. */
export interface RobotsSummary {
  /** "unreachable" — robots.txt answered 5xx/429 or not at all (`status`), not "there is none". */
  source: "site" | "custom" | "none" | "unreachable";
  status?: number;
  respected: boolean;
  sitemaps: string[];
  disallow: string[];
  disallowCount: number;
  crawlDelayMs: number;
  /** Size of the site's own robots.txt, 0 when it has none. */
  bytes: number;
  /**
   * Robots.txt closes the start address to the agent in use, and robots.txt is respected. The crawl then requests
   * nothing from the site — no page, no sitemap file — and says so: the address, the Disallow line that closed it,
   * and the agent's token (GLLmolfar, or the bot preset in use).
   */
  closed?: { url: string; rule: string; agent: string };
  /** The AI bots the site's own robots.txt closes the home page to, by id (AI_BOTS). */
  aiBlocked?: string[];
  /** A hash of the site's own robots.txt, so a later crawl can tell it changed. "" when none. */
  hash?: string;
}

export function robotsSummaryOf(o: { live: RobotsData | null; custom: RobotsData | null; unreachable: boolean; status: number; forUs: RobotsRules | null; respected: boolean }): RobotsSummary {
  const { live, custom, forUs } = o, robots = custom ?? live;
  return {
    source: custom ? "custom" : live ? "site" : o.unreachable ? "unreachable" : "none", ...(o.unreachable ? { status: o.status } : {}), respected: o.respected,
    sitemaps: (robots?.sitemaps ?? []).slice(0, 20), disallow: (forUs?.disallowedPaths ?? []).slice(0, 40), disallowCount: forUs?.disallowedPaths.length ?? 0,
    crawlDelayMs: forUs?.crawlDelayMs ?? 0, bytes: live ? live.raw.length : 0,
    aiBlocked: live ? AI_BOTS.filter((bot) => !robotsDecision(live.raw, bot.token, "/").allowed).map((bot) => bot.id) : [],
    hash: live ? textHash(live.raw) : "",
  };
}

/*
 * Each reads the site as the crawl does (the same parsers, the same guards), so a refreshed block and a crawled
 * one agree.
 */
/**
 * Robots.txt as it is now. One probe when it is missing, to tell "none" (404) from "could not be read" (5xx, 429,
 * no answer).
 */
export async function readRobotsNow(origin: string, o: { userAgent?: string; robotsToken?: string; respect: boolean }): Promise<{ summary: RobotsSummary; robots: RobotsData | null }> {
  const live = await fetchRobotsFromSite(origin).catch(() => null);
  let status = 0;
  if (!live) { try { const { res } = await guardedFetch(new URL("/robots.txt", origin).toString(), { headers: { "user-agent": o.userAgent || CRAWLER_UA }, signal: AbortSignal.timeout(8000) }); void res.body?.cancel().catch(() => undefined); status = res.status; } catch { status = 0; } }
  const unreachable = !live && (status === 0 || status === 429 || status >= 500);
  const { forUs } = robotsRulesOf(live?.raw ?? null, o.robotsToken, o.respect);
  return { summary: robotsSummaryOf({ live, custom: null, unreachable, status, forUs, respected: o.respect }), robots: live };
}
/**
 * The sitemap files as they are now: how each was found, what it is, how many URLs it lists. The URLs themselves
 * are not kept.
 */
export async function readSitemapsNow(origin: string, robots: RobotsData | null, o: { signal?: AbortSignal; onProgress?: (files: number, urls: number) => void } = {}): Promise<{ files: SitemapFileInfo[]; urls: number; skipped: number; errors: number }> {
  let urls = 0;
  const d = await discoverSitemapUrls({
    origin, robots, abortSignal: o.signal, keepUrls: false, maxFiles: 500, fileTimeoutMs: 30_000, maxDocBytes: 100_000_000, concurrency: 6,
    onUrls: (u) => { urls += u.length; }, onProgress: (c) => o.onProgress?.(c.filesScanned, c.urlsFound),
  });
  return { files: d.files ?? [], urls, skipped: d.filesSkipped, errors: d.errors.length };
}
export async function readStartNow(url: string, o: { userAgent?: string; timeoutMs?: number } = {}): Promise<NonNullable<SiteFacts["start"]> | null> {
  const r = await fetchFollowing(url, o.timeoutMs ?? 15_000, undefined, o.userAgent || CRAWLER_UA);
  if (!r.res) return null;
  const headers: Record<string, string> = {};
  r.res.headers.forEach((v, k) => { headers[k.toLowerCase()] = v; });
  await r.res.body?.cancel().catch(() => undefined);
  return { url, finalUrl: r.finalUrl, status: r.res.status, chain: r.chain.map((c) => ({ url: c.url, status: c.status })), headers: factHeaders(headers) };
}

/** FNV-1a over the text: enough to tell two robots.txt files apart, not a security hash. */
function textHash(t: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < t.length; i++) { h ^= t.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(16).padStart(8, "0");
}

const FACT_HEADERS = ["server", "x-powered-by", "strict-transport-security", "content-encoding", "cache-control", "cf-cache-status", "cf-ray", "x-vercel-cache", "x-vercel-id", "x-cache", "via", "x-served-by", "x-amz-cf-id", "x-nf-request-id", "x-github-request-id", "x-shopify-stage", "x-wix-request-id", "x-generator", "age", "alt-svc", "content-signal"];
export interface SiteFacts {
  /** Median response time of HTML pages, ms; slow: HTML pages over a second */
  medianMs: number;
  slow: number;
  html: number;
  /** Indexable HTML pages (200) no sitemap lists; meaningful only when a sitemap was found */
  notInSitemap: number;
  /** URLs a sitemap lists that answered and cannot be indexed (noindex, canonical elsewhere, redirect, error) */
  listedNoIndex: number;
  /** The page languages (<html lang>, first subtag) by how many HTML pages carry them, top 6 */
  langs: Array<[string, number]>;
  /** HTML pages with hreflang annotations */
  hreflang: number;
  /** The start page as fetched: where it ended, its redirect steps and the headers in FACT_HEADERS */
  start?: { url: string; finalUrl: string; status: number; chain: Array<{ url: string; status: number }>; headers: Record<string, string> };
}
export function factHeaders(h: Record<string, string> | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (h) for (const k of FACT_HEADERS) { const v = h[k]; if (v) out[k] = String(v).slice(0, 200); }
  return out;
}
export function siteFacts(pages: PageRecord[], startUrl: string, startHeaders?: Record<string, string>): SiteFacts {
  const html = pages.filter((p) => p.isHtml && p.status > 0);
  const ms = html.map((p) => p.responseMs).filter((n) => n > 0).sort((a, b) => a - b);
  const langs = new Map<string, number>();
  for (const p of html) { const l = (p.lang || "").toLowerCase().split(/[-_]/)[0]; if (l) langs.set(l, (langs.get(l) ?? 0) + 1); }
  const sp = pages.find((p) => p.source === "start") ?? pages.find((p) => p.url === startUrl) ?? pages[0];
  const headers = startHeaders ?? factHeaders(sp?.headers);
  return {
    // A true median, the mean of the two middle values when the count is even
    medianMs: !ms.length ? 0 : ms.length % 2 ? ms[ms.length >> 1] : Math.round((ms[(ms.length >> 1) - 1] + ms[ms.length >> 1]) / 2),
    slow: ms.filter((n) => n > 1000).length,
    html: html.length,
    notInSitemap: html.filter((p) => p.status === 200 && p.indexable && !p.inSitemap).length,
    // A PDF or other file that answers 200 can be indexed (Google does) unless its X-Robots-Tag says noindex; only
    // HTML pages carry the indexable verdict
    listedNoIndex: pages.filter((p) => p.inSitemap && p.status > 0 && !(p.status === 200 && (p.isHtml ? p.indexable : !robotsDirective(p, "noindex")))).length,
    langs: [...langs.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6),
    hreflang: html.filter((p) => p.hreflang && p.hreflang.length > 0).length,
    ...(sp ? { start: { url: sp.url, finalUrl: sp.finalUrl || sp.url, status: sp.status, chain: (sp.redirectChain || []).slice(0, 6).map((s) => ({ url: s.url, status: s.status })), headers } } : {}),
  };
}

/** The smart crawl's patterns kept with the summary, the most expected problem pages first. */
export const SAMPLE_MAX = 200;
/** Patterns in each live sample event. */
export const SAMPLE_LIVE = 12;

export interface CrawlSummary {
  origin: string;
  /**
   * Sections where "auto" rendering was switched off because renders there added nothing, and the pages left
   * unrendered.
   */
  renderSkipped?: { section: string; rendered: number; skipped: number }[];
  /**
   * When the sitemap reading that "in sitemap" is judged by started (ISO); a second reading at the end moves it.
   */
  sitemapReadAt?: string;
  /** The request timeout this crawl ran with, so "did not answer" can say how long it waited. */
  timeoutMs?: number;
  /**
   * Pages that got no answer during the crawl and were asked once more at its end, and how many then answered.
   */
  /** Skipped: pages with no answer the second pass did not reach before its time cap. */
  retried?: { asked: number; answered: number; skipped?: number };
  requested: string;
  mode: CrawlMode;
  /** "smart" when the crawl read a sample by pattern (CrawlOptions.order). */
  order?: "smart";
  /**
   * The smart crawl's patterns, most expected problem pages first (at most SAMPLE_MAX): URLs found, read, read
   * with a problem, the rate with its 90% range, and the problem pages expected among the URLs found.
   */
  sample?: import("./sample.js").ArmEstimate[];
  /** The whole pool's counts (the list above is cut to SAMPLE_MAX and holds only patterns read). */
  sampleTotals?: { found: number; read: number; bad: number };
  limit: number;
  crawled: number;
  /** URLs seen but not fetched because the limit was reached. */
  leftInQueue: number;
  blockedByRobots: number;
  /** URLs skipped by include, exclude, query or depth settings. */
  excluded: number;
  /** Addresses with parameters not asked for, by pattern: the ones read named the page without them. */
  variants?: VariantCount[];
  /** All of them; variants lists the 30 largest patterns. */
  variantsLeftOut?: number;
  externalChecked: number;
  /** URLs listed in the site's XML sitemaps (with repeats across files). */
  sitemapUrls: number;
  sitemapFiles: number;
  /** A sitemap was found and read. */
  sitemapFound: boolean;
  /** Every sitemap file was read, so "not in sitemap" can be trusted. */
  sitemapComplete: boolean;
  /**
   * The per-file counts are kept while the sitemaps list at most SITEMAP_FILE_MAP_MAX URLs; past that they are
   * left out, not guessed.
   */
  sitemapTree?: Array<SitemapFileInfo & { crawled?: number; broken?: number }>;
  siteFacts?: SiteFacts;
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  urlsPerSecond: number;
  aborted: boolean;
  robots?: RobotsSummary;
  /** Pages that answered with a CAPTCHA or bot check. */
  challenged?: number;
  /** Present when the crawl ran in "main language only". */
  languages?: LangSummary;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export { isPrivateHost } from "./privateHost.js";
const hostKey = (u: string) => { try { return new URL(u).hostname.toLowerCase().replace(/^www\./, ""); } catch { return ""; } };
/** The end-of-crawl second try of pages that got no answer stops after this long, whatever is left. */
const RETRY_PASS_MS = 120_000;
const SITEMAP_FILE_MAP_MAX = 200_000;

async function fetchFollowing(
  url: string,
  timeoutMs: number,
  signal?: AbortSignal,
  userAgent: string = CRAWLER_UA,
  extraHeaders: Record<string, string> = {},
  method: "GET" | "HEAD" = "GET",
  /** The site this request belongs to: only one of the local network may lead into it. */
  site: string = url,
  /** Pages: a redirect to another host is noted and not requested. `left` is the answer that pointed there. */
  stay = false
): Promise<{ chain: RedirectStep[]; res: Response | null; finalUrl: string; error?: string; firstAt?: number; left?: Response }> {
  const chain: RedirectStep[] = [];
  let current = url;
  // When the URL's own answer (the first hop) arrived, so a redirect is timed by its own answer, not the chain
  let firstAt: number | undefined;
  // The person's headers (Basic auth, cookies) go only to the host they were set for, as a browser does; a
  // redirect from a public site to a private address is not followed (a URL from a file, or a site's open
  // redirect, must not make this computer call its own network)
  const home = hostKey(url);
  // ten redirects and the page they lead to, as Googlebot does
  for (let hop = 0; hop <= 10; hop++) {
    let res: Response;
    if (!(await mayFetch(site, current))) return { chain, res: null, finalUrl: current, error: hop ? "Redirect to a private address" : "The name now leads to a private address" };
    // A refused host (./zone.ts) is never requested, the first hop or a redirect target
    if (isRefusedUrl(current)) return { chain, res: null, finalUrl: current, error: REFUSED_CODE };
    const headers = hostKey(current) === home ? extraHeaders : {};
    try {
      res = await webFetch(site, current, {
        method,
        headers: { "User-Agent": userAgent, Accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.5", ...headers },
        signal: AbortSignal.any([AbortSignal.timeout(timeoutMs), ...(signal ? [signal] : [])]),
      });
    } catch (err) {
      return { chain, res: null, finalUrl: current, error: err instanceof Error ? err.message : String(err) };
    }
    if (hop === 0) firstAt = Date.now();
    const loc = res.headers.get("location");
    if (res.status >= 300 && res.status < 400 && loc) {
      chain.push({ url: current, status: res.status, type: String(res.status) });
      await res.body?.cancel().catch(() => undefined);
      const to = resolveUrl(loc, current);
      if (stay && siteHost(to) !== siteHost(url)) return { chain, res: null, finalUrl: to, firstAt, left: res };
      // an address it has been at already: no visitor ever arrives, and the site is not asked again
      if (chain.some((s) => s.url === to)) return { chain, res: null, finalUrl: to, error: "Redirect loop", firstAt };
      current = to;
      continue;
    }
    return { chain, res, finalUrl: current, firstAt };
  }
  return { chain, res: null, finalUrl: current, error: "Too many redirects (more than 10)", firstAt };
}

function blankRecord(url: string): PageRecord {
  return {
    url, finalUrl: url, status: 0, statusText: statusText(0), contentType: "", redirectChain: [], responseMs: 0,
    sizeBytes: 0, depth: null, source: "link", isHtml: false, title: "", titleLength: 0, metaDescription: "",
    metaDescriptionLength: 0, h1: [], h2: [], canonical: "", metaRobots: "", xRobotsTag: "", indexable: false,
    indexabilityStatus: "", hreflang: [], schemaTypes: [], lang: "", wordCount: 0, textRatioPct: 0, contentHash: "",
    bodyText: "", inSitemap: false, rawWordCount: 0, rendered: false, internalOutlinks: [], externalOutlinks: [],
    links: [], nofollowOutlinks: 0, insecureOutlinks: 0, images: [], headers: {}, jsonLd: [],
    inlinks: 0, uniqueInlinks: 0, linkScore: 0, pageType: "", crawledAt: new Date().toISOString(),
  };
}

const PEER_STRING_ARRAYS = new Set(["h1", "h2", "schemaTypes", "internalOutlinks", "externalOutlinks"]);
const PEER_MAX_LIST = 20_000, PEER_MAX_TEXT = 500_000;

/** Retry-After as milliseconds: seconds or an HTTP date; null when absent or unreadable. */
function retryAfterMs(v: string | undefined): number | null {
  if (!v) return null;
  const s = Number(v.trim());
  if (Number.isFinite(s)) return Math.max(0, s * 1000);
  const at = Date.parse(v);
  return Number.isFinite(at) ? Math.max(0, at - Date.now()) : null;
}

/** HTML is read up to this many bytes: a runaway page is cut, not held whole in memory. */
const MAX_HTML_BYTES = 10 * 1024 * 1024;
/**
 * The body, read only when it can be HTML. It used to be read whole before the type was looked at, so an
 * extensionless video or archive went entirely into memory. Anything else is cancelled and its size taken from
 * Content-Length.
 */
async function readBody(res: Response, maybeHtml: boolean): Promise<{ buf: Uint8Array; size: number }> {
  const declared = Number(res.headers.get("content-length")) || 0;
  if (!maybeHtml || !res.body) { await res.body?.cancel().catch(() => undefined); return { buf: new Uint8Array(0), size: declared }; }
  const reader = res.body.getReader(), parts: Uint8Array[] = [];
  let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value); n += value.byteLength;
    if (n > MAX_HTML_BYTES) { await reader.cancel().catch(() => undefined); break; }
  }
  const buf = new Uint8Array(Math.min(n, MAX_HTML_BYTES));
  let o = 0;
  for (const p of parts) { const take = Math.min(p.byteLength, buf.length - o); buf.set(p.subarray(0, take), o); o += take; if (o >= buf.length) break; }
  return { buf, size: Math.max(n, declared) };
}

const headerRecord = (h: Headers): Record<string, string> => {
  const out: Record<string, string> = {};
  h.forEach((v, k) => { out[k.toLowerCase()] = v.length > 2000 ? v.slice(0, 2000) + "…" : v; });
  // Only what the reports read (how many, Secure, HttpOnly) is kept, from every Set-Cookie the answer had (forEach
  // gave only the last of several).
  const all = typeof h.getSetCookie === "function" ? h.getSetCookie() : [];
  if (all.length || out["set-cookie"] !== undefined) out["set-cookie"] = redactCookies(all.length ? all : [out["set-cookie"] ?? ""]);
  return out;
};

/**
 * Set-Cookie headers without their names and values: "c1=; Secure; HttpOnly, c2=; SameSite=Lax". The attributes
 * stay (the cookie report counts Secure and HttpOnly); Domain and Path go too, they say nothing a report reads.
 */
export function redactCookies(list: string[]): string {
  const one = list.flatMap((s) => s.split(/,(?=\s*[^;,=\s]+=)/)).map((s) => s.trim()).filter(Boolean);
  return one.map((c, i) => {
    const attrs = c.split(";").slice(1).map((a) => a.trim()).filter((a) => /^(secure|httponly|samesite=(lax|strict|none)|partitioned)$/i.test(a));
    return [`c${i + 1}=`, ...attrs].join("; ");
  }).join(", ");
}

/** A record's headers with any cookie redacted (records from another computer, made by an older version). */
export function redactRecordCookies<T extends { headers?: Record<string, string> }>(rec: T): T {
  const h = rec?.headers;
  if (h && typeof h["set-cookie"] === "string" && !/^(c\d+=(; [A-Za-z=]+)*(, )?)*$/.test(h["set-cookie"])) h["set-cookie"] = redactCookies([h["set-cookie"]]);
  return rec;
}

/** Hosts that count as the site: the start host without www, plus its subdomains when asked. */
export function scopeTest(origin: string, subdomains: boolean): (url: string) => boolean {
  const base = siteHost(origin) ?? "";
  return (u: string) => {
    const h = siteHost(u);
    if (h === null) return false;
    return h === base || (subdomains && h.endsWith("." + base));
  };
}

/**
 * One page to read, in a form that crosses to a worker thread: plain headers, and the site's scope as data instead
 * of a function.
 */
export interface ParseJob {
  url: string; finalUrl: string; status: number; contentType: string; html: string;
  headers: Array<[string, string]>; siteOrigin: string; subdomains: boolean;
  /** CrawlConfig.skipLinkSelector, passed to the reading so it can mark the links inside. */
  skipSelector?: string;
}
export type Parsed = ReturnType<typeof parsePage>;
/** Reads a page from a job: what a parse thread runs, and the same reading the crawl does in-process. */
export function parseJob(j: ParseJob): Parsed {
  return parsePage({ url: j.url, finalUrl: j.finalUrl, status: j.status, contentType: j.contentType, html: j.html, headers: new Headers(j.headers), siteOrigin: j.siteOrigin, isInternal: scopeTest(j.siteOrigin, j.subdomains), skipSelector: j.skipSelector });
}

export interface PageEnv {
  origin: string;
  isInternal: (u: string) => boolean;
  subdomains: boolean;
  skipSelector?: string;
  parse?: (job: ParseJob) => Promise<Parsed>;
  timeoutMs: number;
  signal?: AbortSignal;
  userAgent: string;
  extraHeaders: Record<string, string>;
  cookiesFor?: (url: string) => Promise<string>;
  renderMode: "off" | "auto" | "all";
  render?: (url: string) => Promise<RenderResult | null>;
  renderBelowWords: number;
  extractors: ExtractRule[];
  /** "auto" rendering learnt per section (renderGate.ts); absent for a single page. */
  renderGate?: RenderGate;
}

/** Fetch and read one URL. Does not queue anything. */
async function loadPage(url: string, env: PageEnv): Promise<{ rec: PageRecord; raw: string | null; rendered: string | null }> {
  const rec = blankRecord(url);
  let raw: string | null = null, renderedHtml: string | null = null;
  // The response time is the answer that was kept. It used to start before a first try that failed and include the
  // crawler's own pause before the second, so a page that answered in 300 ms on the retry read as "slow" (2.3 s
  // and up).
  let t0 = Date.now();
  try {
    // The cookies a passed check left go with the site's own Cookie header, if the settings have one.
    const jar = env.cookiesFor ? await env.cookiesFor(url).catch(() => "") : "";
    const headers = jar ? { ...env.extraHeaders, Cookie: [env.extraHeaders.Cookie ?? env.extraHeaders.cookie, jar].filter(Boolean).join("; ") } : env.extraHeaders;
    let got = await fetchFollowing(url, env.timeoutMs, env.signal, env.userAgent, headers, "GET", env.origin, true);
    // One more try, with twice the time, for a page that did not answer at all.
    if (!got.res && !got.chain.length && !env.signal?.aborted) {
      await sleep(2000);
      t0 = Date.now();
      if (!env.signal?.aborted) got = await fetchFollowing(url, env.timeoutMs * 2, env.signal, env.userAgent, headers, "GET", env.origin, true);
    }
    const { chain, finalUrl, error } = got;
    let res = got.res;
    rec.redirectChain = chain;
    rec.finalUrl = finalUrl;
    if (got.left) {
      // It leads to another host. A crawl never goes where the site sends it: the redirect is the whole answer.
      // A subdomain that is part of this crawl is queued as an address of its own, under its own robots.txt.
      rec.status = chain[0].status; rec.statusText = statusText(rec.status); rec.indexabilityStatus = "Redirected";
      rec.responseMs = (got.firstAt ?? Date.now()) - t0; rec.headers = headerRecord(got.left.headers);
      const ch = captchaUrl(finalUrl);
      if (ch) { rec.challenge = ch.vendor ? `${ch.kind}:${ch.vendor}` : ch.kind; rec.indexabilityStatus = "Bot check"; }
      return { rec, raw, rendered: renderedHtml };
    }
    if (!res) {
      rec.error = error;
      // A redirect whose destination failed still reports the redirect.
      if (chain.length) { rec.status = chain[0].status; rec.statusText = statusText(rec.status); rec.redirectFinalStatus = 0; rec.indexabilityStatus = "Redirected"; rec.responseMs = (got.firstAt ?? Date.now()) - t0; }
      return { rec, raw, rendered: renderedHtml };
    }
    if (chain.length) {
      // The URL itself is a redirect: record it as such; the destination is its own URL.
      rec.status = chain[0].status;
      rec.statusText = statusText(rec.status);
      rec.indexabilityStatus = "Redirected";
      rec.redirectFinalStatus = res.status;
      // The redirect's own answer (first hop), not the whole chain: a fast 301 to a slow page was "slow"
      rec.responseMs = (got.firstAt ?? Date.now()) - t0;
      rec.headers = headerRecord(res.headers);
      // A redirect that lands on a CAPTCHA is a bot check, not a redirect: by the address, or by the page there.
      let ch = captchaUrl(finalUrl);
      if (!ch && isHtmlContentType(res.headers.get("content-type") ?? "") && [200, 403, 429, 503].includes(res.status)) {
        const { buf } = await readBody(res, true);
        const html = new TextDecoder().decode(buf);
        ch = detectChallenge(html, res.headers, html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<[^>]+>/gi, " ").split(/\s+/).filter(Boolean).length);
      } else await res.body?.cancel().catch(() => undefined);
      if (ch) { rec.challenge = ch.vendor ? `${ch.kind}:${ch.vendor}` : ch.kind; rec.indexable = false; rec.indexabilityStatus = "Bot check"; }
      return { rec, raw, rendered: renderedHtml };
    }
    rec.status = res.status;
    rec.statusText = statusText(res.status);
    rec.contentType = res.headers.get("content-type") ?? "";
    rec.headers = headerRecord(res.headers);
    /*
     * A 200 HTML answer whose body did not arrive (the timeout reached while it was being read, or an empty body)
     * is asked once more with twice the time. If it fails again it is a fetch failure (status 0), never a page
     * without a title.
     */
    let body: { buf: Uint8Array; size: number } = { buf: new Uint8Array(0), size: 0 }, bodyErr: string | undefined;
    const readOnce = async (r: Response) => {
      try { body = await readBody(r, !rec.contentType || isHtmlContentType(rec.contentType)); bodyErr = undefined; }
      catch (err) { body = { buf: new Uint8Array(0), size: 0 }; bodyErr = err instanceof Error ? err.message : String(err); }
    };
    await readOnce(res);
    if (bodyFailed(res.status, rec.contentType, body.buf.length, bodyErr) && !env.signal?.aborted) {
      await sleep(1500);
      t0 = Date.now();
      const again = env.signal?.aborted ? null : await fetchFollowing(url, env.timeoutMs * 2, env.signal, env.userAgent, headers, "GET", env.origin, true);
      if (again && again.res && !again.chain.length) {
        res = again.res;
        rec.status = res.status; rec.statusText = statusText(res.status);
        rec.contentType = res.headers.get("content-type") ?? ""; rec.headers = headerRecord(res.headers);
        await readOnce(res);
      } else bodyErr = bodyErr || again?.error || "no answer on the second try";
      if (bodyFailed(res.status, rec.contentType, body.buf.length, bodyErr)) {
        rec.status = 0; rec.statusText = statusText(0); rec.indexabilityStatus = "";
        rec.error = bodyErr ? `Body not read: ${bodyErr}` : "Empty HTML body";
        rec.responseMs = Date.now() - t0;
        return { rec, raw, rendered: renderedHtml };
      }
    }
    const { buf, size } = body;
    rec.responseMs = Date.now() - t0;
    rec.sizeBytes = size;
    if (res.status >= 400) rec.indexabilityStatus = res.status >= 500 ? "Server Error" : "Client Error";
    // A refusal page (403, 429, 503) that is really a bot check: say so instead of "client error".
    if ([403, 429, 503].includes(res.status) && isHtmlContentType(rec.contentType)) {
      const ch = detectChallenge(new TextDecoder().decode(buf), res.headers, 0);
      if (ch) rec.challenge = ch.vendor ? `${ch.kind}:${ch.vendor}` : ch.kind;
    }
    if (res.status === 200 && isHtmlContentType(rec.contentType)) {
      raw = new TextDecoder().decode(buf);
      const base = { url, finalUrl, status: res.status, contentType: rec.contentType, headers: res.headers, siteOrigin: env.origin, isInternal: env.isInternal, skipSelector: env.skipSelector };
      const headers = [...res.headers];
      // On a parse thread when the caller has them: a page of a few megabytes takes about a second to read.
      const read = (html: string): Promise<Parsed> => env.parse
        ? env.parse({ url, finalUrl, status: res.status, contentType: rec.contentType, html, headers, siteOrigin: env.origin, subdomains: env.subdomains, skipSelector: env.skipSelector })
        : Promise.resolve(parsePage({ ...base, html }));
      let parsed = await read(raw);
      const rawWords = parsed.wordCount;
      const mode = env.render ? env.renderMode : "off";
      // What scrolling the rendered page found (lazy.ts), from whichever render ran last.
      let lazy: LazyScan | null = null;
      if (mode === "all" || (mode === "auto" && rawWords < env.renderBelowWords && !(isVariant(url) && namesClean(url, parsed.canonical)) && (!env.renderGate || env.renderGate.shouldRender(finalUrl)))) {
        const got = await env.render!(finalUrl).catch(() => null);
        const html = renderHtml(got);
        lazy = renderLazy(got) ?? lazy;
        if (html) {
          rec.jsRun = true; // JavaScript ran, kept or not
          const r = await read(html);
          if (mode === "auto" && env.renderGate) {
            const served = new Set(parsed.internalOutlinks);
            env.renderGate.learn(finalUrl, renderGained(rawWords, r.wordCount, r.internalOutlinks.filter((u) => !served.has(u)).length));
          }
          // Links found only after JavaScript count too; the served HTML's links stay.
          r.internalOutlinks = [...new Set([...parsed.internalOutlinks, ...r.internalOutlinks])];
          r.externalOutlinks = [...new Set([...parsed.externalOutlinks, ...r.externalOutlinks])];
          const seen = new Set(r.links.map((l) => l.url + "|" + l.anchor));
          for (const l of parsed.links) if (!seen.has(l.url + "|" + l.anchor)) r.links.push(l);
          if (r.wordCount >= rawWords) { rec.jsDiff = jsDiffOf(parsed, r); rec.aiView = aiViewRecord(parsed, r); parsed = r; rec.rendered = true; renderedHtml = html; }
        }
      }
      // A CAPTCHA or bot check served with 200. A real browser often gets through a JavaScript challenge, so it is
      // tried once when rendering is available; otherwise the page is marked.
      let ch = detectChallenge(renderedHtml ?? raw, rec.rendered ? null : res.headers, parsed.wordCount);
      if (ch && env.render && !rec.rendered) {
        const got = await env.render(finalUrl).catch(() => null);
        const html = renderHtml(got);
        lazy = renderLazy(got) ?? lazy;
        if (html) {
          rec.jsRun = true;
          const r = await read(html);
          const again = detectChallenge(html, null, r.wordCount);
          if (!again) { rec.jsDiff = jsDiffOf(parsed, r); rec.aiView = aiViewRecord(parsed, r); r.internalOutlinks = [...new Set([...parsed.internalOutlinks, ...r.internalOutlinks])]; parsed = r; rec.rendered = true; renderedHtml = html; ch = null; }
        }
      }
      Object.assign(rec, parsed, { rawWordCount: rawWords });
      { const li = lazyImagesOf(lazy, raw, finalUrl); if (li) rec.lazyImages = li; }
      if (ch) { rec.challenge = ch.vendor ? `${ch.kind}:${ch.vendor}` : ch.kind; rec.indexable = false; rec.indexabilityStatus = "Bot check"; }
      if (env.extractors.length) rec.custom = extract(renderedHtml ?? raw, env.extractors);
    }
  } catch (err) {
    rec.error = err instanceof Error ? err.message : String(err);
  }
  rec.crawledAt = new Date().toISOString();
  return { rec, raw, rendered: renderedHtml };
}

/**
 * What JavaScript changed on a rendered page: fields Google may read from either version. Only differences are
 * kept; `links` counts internal links that exist only after rendering.
 */
export function jsDiffOf(raw: ReturnType<typeof parsePage>, ren: ReturnType<typeof parsePage>): NonNullable<PageRecord["jsDiff"]> | undefined {
  const d: NonNullable<PageRecord["jsDiff"]> = {};
  const norm = (s: string) => (s || "").replace(/\s+/g, " ").trim();
  if (norm(raw.canonical) !== norm(ren.canonical)) d.canonical = [raw.canonical || "", ren.canonical || ""];
  const rob = (x: ReturnType<typeof parsePage>) => norm(x.metaRobots).toLowerCase();
  if (rob(raw) !== rob(ren)) d.robots = [raw.metaRobots || "", ren.metaRobots || ""];
  if (norm(raw.title) !== norm(ren.title)) d.title = [raw.title || "", ren.title || ""];
  if (norm(raw.h1[0] || "") !== norm(ren.h1[0] || "")) d.h1 = [raw.h1[0] || "", ren.h1[0] || ""];
  if (norm(raw.metaDescription) !== norm(ren.metaDescription)) d.description = [raw.metaDescription || "", ren.metaDescription || ""];
  const had = new Set(raw.internalOutlinks);
  const only = ren.internalOutlinks.filter((u) => !had.has(u)).length;
  if (only) d.links = only;
  return Object.keys(d).length ? d : undefined;
}

/** Crawl one URL again (right-click, Re-crawl). Same reading as during a crawl; nothing is queued. */
export async function crawlUrl(url: string, opts: Omit<CrawlOptions, "startUrl"> & { origin: string }): Promise<{ rec: PageRecord; raw: string | null; rendered: string | null }> {
  const cfg = opts.config ?? {};
  return loadPage(url, {
    origin: opts.origin, isInternal: scopeTest(opts.origin, !!cfg.subdomains), subdomains: !!cfg.subdomains, skipSelector: cfg.skipLinkSelector || undefined, parse: opts.parse, timeoutMs: opts.timeoutMs ?? 15_000, signal: opts.signal,
    userAgent: opts.userAgent || CRAWLER_UA, extraHeaders: cfg.extraHeaders ?? {}, renderMode: opts.renderMode ?? "off",
    render: opts.render, renderBelowWords: opts.renderBelowWords ?? 100, extractors: cfg.extractors ?? [],
  });
}

/**
 * HEAD, then GET on any error, the body left unread. GET only followed 403/405/501, but support.google.com and
 * thenextweb.com answer HEAD with 404 and GET with 200, and 10 of 15 "broken" links on one site were live pages.
 * One function for the crawl's external check and checkUrl.
 */
async function headThenGet(url: string, timeoutMs: number, signal: AbortSignal | undefined, ua: string, headers: Record<string, string> = {}) {
  let r = await fetchFollowing(url, timeoutMs, signal, ua, headers, "HEAD");
  if (!r.res || r.res.status >= 400) { await r.res?.body?.cancel().catch(() => undefined); r = await fetchFollowing(url, timeoutMs, signal, ua, headers, "GET"); }
  await r.res?.body?.cancel().catch(() => undefined);
  return r;
}

/** Status of one URL without reading it: HEAD, then GET when HEAD fails. */
export async function checkUrl(url: string, opts: { userAgent?: string; timeoutMs?: number; signal?: AbortSignal } = {}): Promise<{ status: number; finalUrl: string; error?: string }> {
  const r = await headThenGet(url, opts.timeoutMs ?? 10_000, opts.signal, opts.userAgent || CRAWLER_UA);
  return { status: r.chain.length ? r.chain[0].status : r.res?.status ?? 0, finalUrl: r.finalUrl, error: r.res ? undefined : r.error };
}

function compile(list: string[] | undefined): RegExp[] {
  const out: RegExp[] = [];
  for (const s of list ?? []) { const t = s.trim(); if (!t) continue; try { out.push(new RegExp(t, "i")); } catch { } }
  return out;
}

/**
 * The query, parameter, tracking, start-folder, include and exclude settings applied to one found URL: the URL to
 * queue, or null to leave it out. One function for crawlSite and crawlTask, so both queue the same URLs.
 */
export function urlShaper(cfg: CrawlConfig, folder = "/"): (u: string) => string | null {
  const include = compile(cfg.include), exclude = compile(cfg.exclude);
  const queryMode = cfg.query ?? "keep";
  const dropParams = queryMode === "keep" ? (cfg.stripParams ?? []).map((p) => p.trim()).filter(Boolean) : [];
  return (u: string): string | null => {
    let url = u;
    if (queryMode !== "keep" && url.includes("?")) {
      if (queryMode === "skip") return null;
      try { const x = new URL(url); x.search = ""; url = x.href; } catch { return null; }
    }
    if (dropParams.length) url = withoutParams(url, dropParams);
    // Tracking parameters never make a page of their own (sitemaps, redirects; links are cleaned in page.ts).
    if (url.includes("?") && hasTracking(url)) url = withoutTracking(url);
    if (folder !== "/" && !inFolder(url, folder)) return null;
    if (include.length && !include.some((r) => r.test(url))) return null;
    if (exclude.some((r) => r.test(url))) return null;
    return url;
  };
}

/**
 * The robots rules a crawl obeys: its own user-agent group of the given robots.txt, or none when not respected.
 */
export function robotsRulesOf(raw: string | null | undefined, token: string | undefined, respect: boolean): { forUs: RobotsRules | null; rules: RobotsRules } {
  const forUs = raw != null ? parseRobotsTxt(raw, token) : null;
  return { forUs, rules: forUs && respect ? forUs : PERMISSIVE_RULES };
}

/** The pause between requests to one host: the requests-per-second ceiling, or robots Crawl-delay when slower. */
export function paceOf(crawlDelayMs: number, maxRps = 5): { intervalMs: number; delayFromRobots: boolean } {
  const rpsInterval = Math.floor(1000 / Math.max(0.1, maxRps));
  return { intervalMs: Math.max(crawlDelayMs, rpsInterval), delayFromRobots: crawlDelayMs > rpsInterval };
}

/** How pages are read, from the crawl's options: one builder for crawlSite and crawlTask. */
export function pageEnvOf(origin: string, o: Pick<CrawlOptions, "config" | "parse" | "timeoutMs" | "signal" | "userAgent" | "cookiesFor" | "renderMode" | "render" | "renderBelowWords">): PageEnv {
  const cfg = o.config ?? {};
  return {
    origin, isInternal: scopeTest(origin, !!cfg.subdomains), subdomains: !!cfg.subdomains, skipSelector: cfg.skipLinkSelector || undefined, parse: o.parse, timeoutMs: o.timeoutMs ?? 15_000, signal: o.signal, userAgent: o.userAgent || CRAWLER_UA,
    extraHeaders: cfg.extraHeaders ?? {}, cookiesFor: o.cookiesFor, renderMode: o.renderMode ?? "off", render: o.render, renderBelowWords: o.renderBelowWords ?? 100,
    renderGate: o.renderMode === "auto" ? new RenderGate() : undefined,
    extractors: cfg.extractors ?? [],
  };
}

/** What one page step needs: how to read pages, the host's gate, and the link settings. */
export interface PageStep {
  env: PageEnv;
  gate: HostGate;
  config: CrawlConfig;
  onChallenge?: CrawlOptions["onChallenge"];
  /** Tells a CAPTCHA in a page's own form from a wall in front of the site. */
  checks?: CheckWatch;
}

export interface LoadedPage { rec: PageRecord; raw: string | null; rendered: string | null }

export interface CrawledPage extends LoadedPage {
  /** Where a redirect inside the site lands (not a bot check's page); null otherwise. Not shaped. */
  redirect: string | null;
  /**
   * The internal links to follow: nofollow and skipped page parts taken out, not shaped. Empty for a non-HTML
   * page.
   */
  links: string[];
}

export interface PageHooks {
  /** Runs while the host slot is still held: crawlSite queues the page's links here. */
  held?: (page: CrawledPage) => void;
  /** Runs right after the slot is released, also when the step threw: the page is recorded here. */
  released?: (page: CrawledPage) => void;
}

/** Redirects that never arrive: the address where the crawler gave up is no page to read, only one more turn of the circle. */
export const endless = (rec: Pick<PageRecord, "redirectChain" | "error">) => rec.redirectChain.length > 0 && /^(Redirect loop|Too many redirects)/.test(rec.error ?? "");
/** Where a read page leads: its redirect inside the site, and the links to follow. Not shaped. */
export function pageTargets(rec: PageRecord, cfg: CrawlConfig, isInternal: (u: string) => boolean): Pick<CrawledPage, "redirect" | "links"> {
  // A redirect to a check page is not a link to follow: the check page is not the site's.
  const redirect = rec.redirectChain.length && !rec.challenge && !endless(rec) && isInternal(rec.finalUrl) ? rec.finalUrl : null;
  return { redirect, links: rec.isHtml ? followTargets(rec, cfg) : [] };
}

/** The links a page's record says to follow, under followNofollow, skipLinkPos and skipLinkSelector. */
function followTargets(rec: PageRecord, cfg: CrawlConfig): string[] {
  let targets = rec.internalOutlinks;
  if (cfg.followNofollow === false) {
    const followed = new Set(rec.links.filter((l) => l.internal && !l.rel.includes("nofollow")).map((l) => l.url));
    const nofollowOnly = new Set(rec.links.filter((l) => l.internal && l.rel.includes("nofollow") && !followed.has(l.url)).map((l) => l.url));
    targets = targets.filter((u) => !nofollowOnly.has(u));
  }
  // A target linked only from the skipped parts of the page is not followed; one linked from the content as well
  // still is. Links past the per-page cap carry no position and are followed as before.
  if (cfg.skipLinkPos?.length || cfg.skipLinkSelector) {
    const skip = new Set<string>(cfg.skipLinkPos ?? []);
    const skipped = (l: (typeof rec.links)[number]) => skip.has(l.pos) || !!l.skip;
    const elsewhere = new Set(rec.links.filter((l) => l.internal && !skipped(l)).map((l) => l.url));
    const onlySkipped = new Set(rec.links.filter((l) => l.internal && skipped(l) && !elsewhere.has(l.url)).map((l) => l.url));
    if (onlySkipped.size) targets = targets.filter((u) => !onlySkipped.has(u));
  }
  return targets;
}

/**
 * One page of a crawl: wait for the host's gate, fetch and read it (429/503 and bot checks asked again), and say
 * which links and redirect it leads to. crawlSite and crawlTask both run this, so their records are the same. Null
 * when stopped while waiting for the gate: the page is neither fetched nor recorded. null too when Stop came while
 * the page was being read - an aborted fetch is "no answer" and an aborted body a 200 with no title, no h1 and no
 * words; both were saved into the stopped crawl as findings.
 */
export async function crawlPage(url: string, step: PageStep, hooks: PageHooks = {}): Promise<CrawledPage | null> {
  const { env, gate } = step, signal = env.signal;
  await gate.acquire(signal);
  // Stop pressed while this page waited for the site's pace: it is neither fetched nor recorded.
  if (signal?.aborted) { gate.release(); return null; }
  let out: CrawledPage = { rec: blankRecord(url), raw: null, rendered: null, redirect: null, links: [] };
  let cut = false, wall = true;
  try {
    let got = await loadPage(url, env);
    /*
     * "too many requests" and "unavailable" are asked again, at most twice, after the pause the site names in
     * Retry-After (or 5 s, then 10 s; never more than two minutes). They used to be recorded as the page's status
     * and never re-fetched. A bot check is not retried.
     */
    for (let attempt = 1; attempt <= 2 && (got.rec.status === 429 || got.rec.status === 503) && !got.rec.challenge && !signal?.aborted; attempt++) {
      const wait = retryAfterMs(got.rec.headers["retry-after"]) ?? 5000 * attempt;
      gate.release(got.rec.status);
      // The whole host waits only when the site asks (429) or is busy (a run of 503s); a lone 503 waits for this
      // page alone — before, each such page paused every worker 5-10 s, about 25 idle minutes on 5,000 pages.
      if (got.rec.status === 429 || gate.serverBusy) gate.pause(Math.min(120_000, wait));
      else await sleep(Math.min(30_000, wait));
      await gate.acquire(signal);
      if (signal?.aborted) break;
      got = await loadPage(url, env);
    }
    if (step.checks && !signal?.aborted) wall = step.checks.wall(got.rec);
    // A bot check, and a caller that can have a person pass it: wait for them, then ask again.
    for (let attempt = 1; wall && attempt <= 2 && got.rec.challenge && step.onChallenge && !signal?.aborted; attempt++) {
      if ((await step.onChallenge(url, got.rec.challenge).catch(() => "skip" as const)) !== "retry") break;
      got = await loadPage(url, env);
    }
    if (signal?.aborted) { cut = true; return null; }
    out = { ...got, ...pageTargets(got.rec, step.config, env.isInternal) };
    hooks.held?.(out);
  } finally {
    // A bot check slows the crawl down like a 429; a page's own CAPTCHA says nothing about the pace (CheckWatch)
    gate.release(!out.rec.challenge ? out.rec.status : wall ? 429 : undefined);
    if (!cut) hooks.released?.(out);
  }
  return out;
}

/**
 * Pages that got no answer, asked once more after the rest of the crawl, with the same reading as before (loadPage
 * gives it twice the time on its own second try), through the same gate so the site's pace holds. these pages
 * already failed once, so another failure is expected and says nothing new about the site: it is not reported to
 * the gate as a dropped connection (that paused the host 15, 30, 60, 120 s while the counter stood at 100%), and
 * the whole pass ends after RETRY_PASS_MS.
 */
export async function retryUnanswered(noAnswer: PageRecord[], env: PageEnv, gate: HostGate, concurrency: number, onAnswer: (old: PageRecord, got: LoadedPage) => void): Promise<{ asked: number; answered: number; skipped?: number }> {
  const retried: { asked: number; answered: number; skipped?: number } = { asked: 0, answered: 0 };
  const signal = env.signal;
  let next = 0;
  const until = Date.now() + RETRY_PASS_MS;
  await Promise.all(Array.from({ length: Math.max(1, Math.min(2, concurrency)) }, async () => {
    while (next < noAnswer.length && !signal?.aborted && Date.now() < until) {
      const old = noAnswer[next++];
      retried.asked++;
      await gate.acquire(signal);
      let got: LoadedPage | null = null;
      try { got = await loadPage(old.url, env); } finally { const st = got?.rec.status ?? 0; gate.release(signal?.aborted || st === 0 ? undefined : st); }
      if (!got || got.rec.status === 0) continue;
      retried.answered++;
      got.rec.source = old.source;
      onAnswer(old, got);
    }
  }));
  if (noAnswer.length > retried.asked) retried.skipped = noAnswer.length - retried.asked;
  return retried;
}

/**
 * Crawl one site. Returns every record with inlinks, depth and link score filled in from the final link graph.
 */
export async function crawlSite(opts: CrawlOptions): Promise<{ pages: PageRecord[]; summary: CrawlSummary; graph: LinkGraph }> {
  const started = Date.now();
  const emit = opts.onEvent ?? (() => undefined);
  // Sites under the refused domains (./zone.ts) are not crawled. In list mode those addresses are dropped; a start
  // address under them, or a list of nothing else, ends here before any request.
  const given = opts.listUrls?.map((u) => u.trim()).filter(Boolean) ?? [];
  const list = given.filter((u) => !isRefusedUrl(u));
  if (given.length ? !list.length : isRefusedUrl(opts.startUrl)) throw new RefusedSiteError(given[0] ?? opts.startUrl);
  // A sitemap file as the start URL is a sitemap crawl of that file, whatever the mode said.
  const givenSitemap = !list.length && isSitemapFile(opts.startUrl) ? (opts.startUrl.includes("://") ? opts.startUrl : `https://${opts.startUrl}`) : null;
  const mode: CrawlMode = list.length ? "list" : givenSitemap ? "sitemap" : opts.mode === "list" ? "spider" : opts.mode ?? "both";
  const limit = Math.min(effectiveLimit(opts.maxPages), mode === "list" ? list.length : Infinity);
  const timeoutMs = opts.timeoutMs ?? 15_000;
  const cfg = opts.config ?? {};
  const control = opts.control ?? new CrawlControl();

  const firstUrl = mode === "list" ? list[0] : opts.startUrl;
  /*
   * Robots.txt first. Finding where a site lives requests its home page (resolveSiteOrigin), which is a page
   * request made before robots.txt is read. So robots.txt at the address as given is read first; when it closes
   * the start address to the agent in use, the home page is never requested and the crawl ends below with the
   * reason. An open site goes on exactly as before. (A site whose robots.txt only answers on another spelling —
   * the apex redirecting its home page to www — is found the old way: one home-page request, then the same stop.)
   */
  let preClosed: string | null = null;
  if (mode !== "list" && opts.respectRobots !== false) {
    try {
      const given = new URL(opts.startUrl.includes("://") ? opts.startUrl : `https://${opts.startUrl}`);
      const ownRobots = cfg.customRobots && cfg.customRobots.trim() ? cfg.customRobots : (await fetchRobotsFromSite(given.origin).catch(() => null))?.raw ?? null;
      if (ownRobots != null && blockingRule(parseRobotsTxt(ownRobots, opts.robotsToken), given.href)) preClosed = given.origin;
    } catch { /* Not a URL: resolveSiteOrigin says so as before */ }
  }
  const resolved = mode === "list"
    ? { origin: new URL(firstUrl).origin, requested: firstUrl, redirected: false }
    : preClosed ? { origin: preClosed, requested: preClosed, redirected: false }
    : await resolveSiteOrigin(opts.startUrl);
  const origin = resolved.origin;
  if (resolved.redirected) emit({ type: "info", message: `${resolved.requested} serves from ${origin}; crawling that` });
  const startUrl = mode === "list" ? firstUrl : givenSitemap ? new URL("/", origin).href : new URL(new URL(opts.startUrl.includes("://") ? opts.startUrl : `https://${opts.startUrl}`).pathname, origin).href;

  const live = await fetchRobotsFromSite(origin).catch(() => null);
  // Why there is no robots.txt: a 404/410 means none (everything allowed); a 5xx, a 429 or no answer means it
  // could not be read — asked again once, and said as such, never shown as "no robots.txt".
  let robotsStatus = 0;
  if (!live && !(cfg.customRobots && cfg.customRobots.trim())) {
    const probe = async () => { try { const { res: r } = await guardedFetch(new URL("/robots.txt", origin).toString(), { headers: { "user-agent": opts.userAgent || "GLLmolfar" }, signal: AbortSignal.timeout(8000) }); void r.body?.cancel().catch(() => undefined); return r.status; } catch { return 0; } };
    robotsStatus = await probe();
    if (robotsStatus === 0 || robotsStatus === 429 || robotsStatus >= 500) { await sleep(3000); robotsStatus = await probe(); }
  }
  const robotsUnreachable = !live && (robotsStatus === 0 || robotsStatus === 429 || robotsStatus >= 500);
  if (robotsUnreachable && !(cfg.customRobots && cfg.customRobots.trim())) emit({ type: "info", message: `robots.txt could not be read (${robotsStatus || "no answer"}); its rules are unknown for this crawl` });
  // A custom robots.txt replaces the site's one for rules and for sitemap discovery.
  const custom = cfg.customRobots && cfg.customRobots.trim() ? parseRobotsText(cfg.customRobots) : null;
  const robots = custom ?? live;
  // The summary shows the rules for this crawler's own user-agent group, the ones it obeys. It showed the other
  // parser's reading (every group's Disallow lines, another group's Crawl-delay), so the screen and the crawl
  // disagreed.
  const { forUs, rules } = robotsRulesOf(robots?.raw ?? null, opts.robotsToken, opts.respectRobots !== false);
  const robotsInfo = robotsSummaryOf({ live, custom, unreachable: robotsUnreachable, status: robotsStatus, forUs, respected: opts.respectRobots !== false });
  // The start address closed to us → nothing is requested, and the reason is stated (RobotsSummary.closed).
  const closedBy = mode !== "list" && forUs && opts.respectRobots !== false ? blockingRule(forUs, startUrl) : null;
  if (closedBy) {
    robotsInfo.closed = { url: startUrl, rule: `Disallow: ${closedBy.disallow}`, agent: opts.robotsToken || "GLLmolfar" };
    emit({ type: "info", message: `robots.txt closes ${startUrl} to ${robotsInfo.closed.agent} (${robotsInfo.closed.rule}); nothing was requested` });
  }
  const pace = paceOf(rules.crawlDelayMs, opts.maxRps ?? 5);
  const gate = new HostGate({
    maxConcurrency: opts.concurrency ?? 4,
    minIntervalMs: pace.intervalMs,
    onChange: (s) => emit({ type: "throttle", ...s }),
  });
  emit({ type: "robots", robots: robotsInfo, intervalMs: pace.intervalMs, concurrency: opts.concurrency ?? 4, delayFromRobots: pace.delayFromRobots });

  const env = pageEnvOf(origin, opts);
  const inScope = env.isInternal;
  const step: PageStep = { env, gate, config: cfg, onChallenge: opts.onChallenge, checks: new CheckWatch() };
  const smart = opts.order === "smart" && mode !== "list";
  /*
   * A subdomain has a robots.txt of its own. It is read before the first address of
   * that host is queued, and a longer Crawl-delay there slows the whole crawl, which keeps one pace.
   */
  const mainHost = siteHost(origin) ?? "", hostRules = new Map<string, RobotsRules>([[mainHost, rules]]), asking = new Map<string, Promise<void>>();
  const rulesOf = (u: string) => hostRules.get(siteHost(u) ?? "") ?? PERMISSIVE_RULES;
  const learnHost = (u: string): Promise<void> | null => {
    const h = siteHost(u) ?? ""; if (mode === "list" || hostRules.has(h) || !inScope(u) || isRefusedUrl(u)) return null;
    let p = asking.get(h);
    if (!p) asking.set(h, (p = (async () => {
      const at = new URL(u).origin, own = (await mayFetch(origin, at)) ? await fetchRobotsFromSite(at).catch(() => null) : null;
      const r = robotsRulesOf(own?.raw ?? null, opts.robotsToken, opts.respectRobots !== false).rules;
      gate.atLeast(paceOf(r.crawlDelayMs, opts.maxRps ?? 5).intervalMs); hostRules.set(h, r); asking.delete(h);
    })()));
    return p;
  };
  const titles = new Map<string, string>(); // The smart crawl's problem test: a title already seen under another canonical is a duplicate
  let picks: { pattern: string; bad: boolean }[] = [], sampleAt = 0;
  const smartLearn = (rec: PageRecord) => {
    const bad = problemOf(rec, titles);
    frontier.feedback(rec.url, bad);
    rec.problem = bad;
    if (picks.length < 300) picks.push({ pattern: frontier.armKey(rec.url), bad });
    const now = Date.now();
    if (now - sampleAt < 1500) return;
    sampleAt = now;
    emit({ type: "sample", sample: frontier.estimates(SAMPLE_LIVE), picks, ...frontier.sampleTotals() });
    picks = [];
  };
  const frontier = new CrawlFrontier({
    startUrl,
    maxPages: limit,
    order: smart ? "smart" : "bfs",
    mode: mode === "list" ? "spider" : mode,
    // In list mode the user chose every URL: robots rules apply to the start site only.
    isUrlAllowed: (u) => !isRefusedUrl(u) && (mode === "list" ? (!inScope(u) || rules.isUrlAllowed(u)) : !closedBy && inScope(u) && rulesOf(u).isUrlAllowed(u)),
  });

  let inFlight = 0;
  // Include, exclude, query and depth settings. The start URL and URLs the user adds are exempt.
  const folder = cfg.startFolder && mode !== "list" ? startFolder(startUrl) : "/";
  let excluded = 0;
  const shape = urlShaper(cfg, folder);
  // URLs taken per host, for maxPerHost; one that would pass the cap counts as excluded, like a scope rule.
  const perHostCap = cfg.maxPerHost && cfg.maxPerHost > 0 ? cfg.maxPerHost : 0;
  const perHost = new Map<string, number>();
  const hostOf = (u: string) => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch { return ""; } };
  /*
   * "main language only". A URL is left out once its code is a confirmed language version; one queued before the
   * site confirmed its code is taken back out then (dropForeign). The start URL and URLs the user adds stay.
   */
  const langs = cfg.languages === "main" && mode !== "list" ? new LangScope() : null;
  const keepLang = new Set<string>([normalizeUrl(startUrl)]);
  /** Hreflang targets the crawled pages name, by URL: checked at the end if their language was left out. */
  const altTargets = new Map<string, string>();
  const ALT_TARGETS_MAX = 20_000;
  let langsSent = -1, langsAt = 0, renderSent = 0;
  const langSummary = (checks: LangSummary["checks"] = []): LangSummary => {
    let alternates = 0;
    if (langs) for (const u of altTargets.values()) if (langs.foreign(u)) alternates++;
    return {
      main: langs?.main ?? "", alternates, checks,
      skipped: [...(langs?.skipped ?? new Map<string, Set<string>>())].map(([lang, s]) => ({ lang, urls: s.size })).sort((a, b) => b.urls - a.urls),
    };
  };
  const leaveOut = (u: string): boolean => {
    if (!langs || keepLang.has(normalizeUrl(u))) return false;
    const l = langs.foreign(u);
    if (l) langs.skip(normalizeUrl(u), l);
    return !!l;
  };
  const dropForeign = () => {
    frontier.drop(leaveOut);
    // Compacted in place (a splice per URL moved a 500,000-entry buffer half a million times)
    let w = 0; for (let i = 0; i < sitemapBuffer.length; i++) if (!leaveOut(sitemapBuffer[i])) sitemapBuffer[w++] = sitemapBuffer[i];
    sitemapBuffer.length = w;
  };
  /*
   * Addresses with parameters whose pages are the page without them (variants.ts). A list is read as given, and so
   * are the start address and what the person added.
   */
  const variants = mode === "list" ? null : new VariantGate();
  const leaveVariant = (u: string): boolean => !!variants?.any && !keepLang.has(normalizeUrl(u)) && variants.leaveOut(u);
  /** Takes the closed patterns out of the queue; the page without parameters goes in instead. */
  const dropVariants = () => {
    if (!variants?.any) return;
    const clean = new Map<number, Set<string>>();
    frontier.drop((u, depth) => {
      if (!leaveVariant(u)) return false;
      const at = clean.get(depth); if (at) at.add(withoutQuery(u)!); else clean.set(depth, new Set([withoutQuery(u)!]));
      if (perHostCap) { const h = hostOf(u); perHost.set(h, Math.max(0, (perHost.get(h) ?? 0) - 1)); }
      return true;
    });
    if (mode !== "sitemap") for (const [depth, urls] of [...clean].sort((a, b) => a[0] - b[0])) enqueueShaped([...urls], depth, depth === 99 ? "sitemap" : "link");
  };
  /** A pattern opened again: its addresses go back, within the per-host cap. */
  const reopenVariants = (urls: string[], depth: number) => {
    for (const u of urls) {
      const h = perHostCap ? hostOf(u) : "";
      if (perHostCap && (perHost.get(h) ?? 0) >= perHostCap) { if (!skipped.has(u)) { skipped.add(u); excluded++; } continue; }
      if (!frontier.requeue(u, depth)) continue;
      if (perHostCap) perHost.set(h, (perHost.get(h) ?? 0) + 1);
      const k = normalizeUrl(u); if (!sourceOf.has(k)) sourceOf.set(k, mode === "sitemap" ? "sitemap" : "link");
    }
  };
  let variantsSent = 0, variantsAt = 0;
  const sayVariants = (last = false) => {
    // the last one always goes: pages in flight when a pattern closed are counted as read after it
    if (!variants || (last ? !variants.skipped && !variantsSent : variants.skipped === variantsSent || Date.now() - variantsAt < 1000)) return;
    variantsSent = variants.skipped; variantsAt = Date.now();
    emit({ type: "variants", count: variantsSent, patterns: variants.summary().slice(0, 30) });
  };
  const learnVariant = (rec: PageRecord, depth: number) => {
    const r = variants?.learn(rec);
    if (r === "closed") dropVariants();
    else if (r) reopenVariants(r, depth);
    sayVariants();
  };
  /*
   * Links a full queue refused. Variants taken out of it free their room, and without these a site whose first page
   * links to many variants ended under its limit with ordinary pages never asked for. Read when the queue runs dry.
   */
  const TURNED_AWAY_MAX = Math.min(limit, 20_000), turnedAway = new Map<string, number>();
  const takeTurnedAway = () => {
    const by = new Map<number, string[]>();
    let n = 0;
    for (const [u, depth] of turnedAway) { if (++n > 500) break; turnedAway.delete(u); const at = by.get(depth); if (at) at.push(u); else by.set(depth, [u]); }
    for (const [depth, urls] of [...by].sort((a, b) => a[0] - b[0])) enqueueShaped(urls, depth, depth === 99 ? "sitemap" : "link");
  };
  const enqueueShaped = (all: string[], depth: number, source: PageRecord["source"]) => {
    const urls: string[] = [], later = new Map<Promise<void>, string[]>();
    for (const u of all) { const w = learnHost(u); if (!w) urls.push(u); else { const l = later.get(w); if (l) l.push(u); else later.set(w, [u]); } }
    // counted as work in progress, or the crawl would end while a robots.txt is still being read
    for (const [w, l] of later) { inFlight++; void w.then(() => enqueueShaped(l, depth, source)).finally(() => { inFlight--; }); }
    const ok: string[] = [], batch = new Map<string, number>();
    for (const u of urls) {
      let s = shape(u);
      if (s === null) { if (!skipped.has(u)) { skipped.add(u); excluded++; } continue; }
      if (!frontier.known(s) && leaveVariant(s)) { if (mode === "sitemap") continue; s = shape(withoutQuery(s)!); if (s === null) continue; }
      if (leaveOut(s)) continue;
      if (perHostCap && !frontier.known(s)) {
        const h = hostOf(s), n = (perHost.get(h) ?? 0) + (batch.get(h) ?? 0);
        if (n >= perHostCap) { if (!skipped.has(u)) { skipped.add(u); excluded++; } continue; }
        batch.set(h, (batch.get(h) ?? 0) + 1); // The share of this batch, so one page of links cannot pass the cap
      }
      ok.push(s);
    }
    // Only for what went in: a URL the full queue turned away is never fetched, and on a big site remembering
    // where each came from was another copy of every link found. the per-host count too - it counted every
    // sighting of a PDF link, and URLs the queue refused, so a footer link to /terms.pdf filled a host's 2,000 by
    // itself and real pages were left out.
    frontier.enqueue(ok, depth, (s) => {
      const k = normalizeUrl(s); if (!sourceOf.has(k)) sourceOf.set(k, source);
      if (perHostCap) { const h = hostOf(s); perHost.set(h, (perHost.get(h) ?? 0) + 1); }
    });
    if (variants && !smart && frontier.full) for (const s of ok) {
      if (turnedAway.size >= TURNED_AWAY_MAX) break;
      if (!frontier.known(s) && (turnedAway.size < TURNED_AWAY_MAX / 2 || !isVariant(s))) turnedAway.set(s, Math.min(depth, turnedAway.get(s) ?? depth));
    }
  };
  const skipped = new Set<string>();

  const sourceOf = new Map<string, PageRecord["source"]>();
  if (mode === "list") {
    for (const u of list) sourceOf.set(normalizeUrl(u), "list");
    frontier.enqueue(list, 0);
  } else if (mode === "sitemap") {
    // "Sitemap only" crawls the sitemap's URLs and nothing else: the start page is fetched only when the sitemap
    // lists it.
  } else {
    frontier.enqueue([startUrl], 0);
    sourceOf.set(normalizeUrl(startUrl), "start");
    // The previous crawl's URLs next, ahead of every link; scope and robots rules apply as to any URL.
    if (opts.seedUrls?.length) enqueueShaped(opts.seedUrls, 1, "list");
  }

  /*
   * Sitemap URLs wait in their own buffer. In "both" mode links go first and the sitemap only fills the queue when
   * links run dry, so the crawl still walks the site the way a visitor does.
   */
  let sitemapUrls = 0, sitemapFiles = 0;
  const sitemapBuffer: string[] = [];
  const fileOfUrl = new Map<string, string>();
  let startHeaders: Record<string, string> | undefined;
  let fileMapFull = false;
  const index = new SitemapIndex();
  const discoveryAbort = new AbortController();
  opts.signal?.addEventListener("abort", () => discoveryAbort.abort());
  /*
   * Sitemaps play two parts. As a source of URLs (both and sitemap modes) they fill a buffer capped at the crawl
   * limit; links go first and the buffer feeds the queue when links run dry. As a reference, every sitemap file is
   * read to the end in every mode except list, so "in sitemap" is true or false for real, not "not read yet". The
   * reference keeps hashes only (sitemapIndex.ts), so a site with millions of sitemap URLs stays cheap.
   */
  const useAsSource = mode === "both" || mode === "sitemap";
  let discovering = mode !== "list" && !closedBy;
  let sitemapReadAt = Date.now();
  const discovery = discovering
    ? discoverSitemapUrls({
        origin,
        robots,
        sitemaps: givenSitemap ? [givenSitemap] : undefined,
        abortSignal: discoveryAbort.signal,
        keepUrls: false, maxFiles: 5000, fileTimeoutMs: 30_000, maxDocBytes: 100_000_000, concurrency: 6,
        onUrls: (urls, fileUrl) => {
          sitemapUrls += urls.length;
          for (const u of urls) {
            index.add(normalizeUrl(u));
            if (!fileMapFull) { const k = normalizeUrl(u); if (!fileOfUrl.has(k)) { if (fileOfUrl.size >= SITEMAP_FILE_MAP_MAX) fileMapFull = true; else fileOfUrl.set(k, fileUrl); } }
            if (useAsSource && sitemapBuffer.length < (smart ? Math.max(limit, frontier.room) : limit)) {
              const k = normalizeUrl(u);
              if (!sourceOf.has(k)) sourceOf.set(k, "sitemap");
              sitemapBuffer.push(u);
            }
          }
        },
        onProgress: (c) => { sitemapFiles = c.filesScanned; emit({ type: "sitemap", ...c }); },
      }).finally(() => {
        discovering = false;
      })
    : Promise.resolve(null);

  /*
   * External links: each one requested once, alongside the crawl. up to eight at a time across hosts, at most
   * three at once to one host and 100 ms apart. Two workers for every host together made the end of a crawl wait
   * minutes on links to different sites. One-at-a-time per host was tried and was worse: a blog links 350 times to
   * translate.google.com, and those queued for nine minutes. Three to a host is still gentle for the hosts that
   * collect that many.
   */
  const EXT_WORKERS = 8, EXT_PER_HOST = 3, EXT_HOST_GAP_MS = 100;
  const extHostBusy = new Map<string, number>(), extHostNext = new Map<string, number>();
  const extHost = (u: string) => { try { return new URL(u).host; } catch { return u; } };
  /** The first queued link whose host is free; looks only near the head so the queue stays in order. */
  const takeExternal = (): string | null => {
    const now = Date.now();
    for (let i = 0; i < extQueue.length && i < 500; i++) {
      const h = extHost(extQueue[i]);
      if ((extHostBusy.get(h) ?? 0) >= EXT_PER_HOST || (extHostNext.get(h) ?? 0) > now) continue;
      extHostBusy.set(h, (extHostBusy.get(h) ?? 0) + 1); extHostNext.set(h, now + EXT_HOST_GAP_MS);
      return extQueue.splice(i, 1)[0];
    }
    return null;
  };
  const extLimit = cfg.checkExternal ? Math.max(0, cfg.externalLimit ?? 1000) : 0;
  const extQueue: string[] = [];
  const extSeen = new Set<string>();
  let extChecked = 0;
  let crawling = true;
  const queueExternal = (urls: string[]) => {
    // Links to the refused domains (./zone.ts) are not checked: no request, no row
    for (const u of urls) { if (extSeen.size >= extLimit) return; if (!extSeen.has(u) && !isRefusedUrl(u) && !isCdnServiceUrl(u)) { extSeen.add(u); extQueue.push(u); } }
  };
  const extWorkers = extLimit ? Array.from({ length: EXT_WORKERS }, async () => {
    for (;;) {
      if (opts.signal?.aborted) return;
      const u = takeExternal();
      if (!u) { if (!crawling && !extQueue.length) return; await sleep(100); continue; }
      const host = extHost(u);
      const t0 = Date.now();
      const r = await headThenGet(u, Math.min(timeoutMs, 10_000), opts.signal, env.userAgent);
      extHostBusy.set(host, Math.max(0, (extHostBusy.get(host) ?? 1) - 1));
      const status = r.chain.length ? r.chain[0].status : r.res?.status ?? 0;
      extChecked++;
      emit({ type: "external", check: { url: u, status, statusText: statusText(status), ms: Date.now() - t0, error: r.res ? undefined : r.error }, checked: extChecked, queued: extQueue.length });
    }
  }) : [];

  const pages: PageRecord[] = [];
  /*
   * The internal links as numbers (graph.ts), page i at graph.outs[i]. Taken before the page is announced, so
   * whoever receives the page may drop its link lists, images and the rest once it has saved them: the graph at
   * the end reads only this and the record's URL fields.
   */
  const graph = opts.graph ?? new LinkGraph();
  const maxDepth = cfg.maxDepth && cfg.maxDepth > 0 ? cfg.maxDepth : Infinity;

  async function crawlOne(item: { url: string; depth: number }): Promise<void> {
    const source = sourceOf.get(normalizeUrl(item.url)) ?? "link";
    await crawlPage(item.url, step, {
      held: (got) => {
        const rec = got.rec;
        if (got.raw !== null) opts.onHtml?.(rec.url, got.raw, got.rendered);
        if (langs) {
          // A sitemap crawl has no start page: the first page read sets the main language.
          if (langs.learn(rec, source === "start" || (mode === "sitemap" && langs.main === null)).length) dropForeign();
          for (const h of rec.hreflang) {
            if (altTargets.size >= ALT_TARGETS_MAX) break;
            const k = normalizeUrl(h.href);
            if (urlLang(h.href) && inScope(h.href) && !altTargets.has(k)) altTargets.set(k, h.href);
          }
        }
        if (got.redirect !== null && mode !== "sitemap" && mode !== "list" && item.depth + 1 <= maxDepth) {
          // `/blog/` → `/blog` is the same key to the queue; enqueueRedirect lets the respelling through once.
          const to = shape(got.redirect);
          if (to !== null && normalizeUrl(to) === normalizeUrl(item.url)) {
            frontier.enqueueRedirect(item.url, to, item.depth + 1, (s) => { const k = normalizeUrl(s); if (!sourceOf.has(k)) sourceOf.set(k, "link"); });
          } else enqueueShaped([got.redirect], item.depth + 1, "link");
        }
        if (rec.isHtml && mode !== "sitemap" && mode !== "list" && item.depth + 1 <= maxDepth) {
          enqueueShaped(got.links, item.depth + 1, "link");
          /*
           * Once the queue is full no new address will ever be taken, so a link to one it has not seen can never
           * become a page of this crawl. a smart crawl is never "full" until its last page, on exactly the sites
           * far larger than its budget: it keeps the links to addresses it knows (queued, read, or remembered),
           * which is bounded.
           */
          if (frontier.full || smart) {
            const all = rec.internalOutlinks;
            const kept = all.filter((u) => { const s = shape(u); return s !== null && frontier.known(s); });
            if (kept.length < all.length) { rec.internalOutlinkCount = all.length; rec.internalOutlinks = kept; }
          }
        }
        if (extLimit) queueExternal(rec.externalOutlinks);
      },
      released: ({ rec }) => {
        rec.source = source;
        graph.push(rec.internalOutlinks);
        if (!startHeaders && source === "start") startHeaders = factHeaders(rec.headers);
        pages.push(rec);
        if (smart) smartLearn(rec); // What the page taught its pattern, and the live picture
        learnVariant(rec, item.depth);
        emit({ type: "page", page: rec, crawled: pages.length, queued: frontier.queued, limit });
        if (excluded) emit({ type: "excluded", count: excluded });
        if (env.renderGate && env.renderGate.skipped !== renderSent) { renderSent = env.renderGate.skipped; emit({ type: "renderSkipped", count: renderSent, sections: env.renderGate.summary().slice(0, 30) }); }
        // At most every 1.5 s (each summary reads up to 20,000 alternates; a multilingual site changed the count
        // on nearly every page). The summary at the end is made afresh.
        if (langs && langs.skippedCount !== langsSent && Date.now() - langsAt > 1500) { langsSent = langs.skippedCount; langsAt = Date.now(); emit({ type: "languages", languages: langSummary() }); }
      },
    });
  }

  if (opts.control) opts.control.bridge = { waiting: () => sectionCounts([...frontier.snapshot(Infinity), ...sitemapBuffer.filter((u) => !frontier.known(u)).map((url) => ({ url }))], 200, mainHost) };

  // An interrupted crawl goes on: its pages are taken as read, and what they link to is queued as it was the first time.
  if (opts.resume?.length && mode !== "list") {
    const queued = frontier.claim(new Set(opts.resume.map((r) => normalizeUrl(r.url))));
    // all of them are known before any link is queued, or a link to a page further down the list would have it read again
    const read = opts.resume.filter((rec) => queued.delete(normalizeUrl(rec.url)) || frontier.adopt(rec.url));
    // what they say of their parameters first, or links to variants left out before would be queued again
    for (const rec of read) learnVariant(rec, rec.source === "sitemap" ? 99 : rec.depth ?? 1);
    for (const rec of read) {
      const k = normalizeUrl(rec.url);
      const depth = rec.source === "sitemap" ? 99 : rec.depth ?? 1;
      sourceOf.set(k, rec.source);
      if (rec.isHtml && mode !== "sitemap" && depth + 1 <= maxDepth) enqueueShaped(rec.internalOutlinks, depth + 1, "link");
      if (rec.redirectChain.length && rec.finalUrl !== rec.url && !endless(rec)) enqueueShaped([rec.finalUrl], depth + 1, "link");
      if (!startHeaders && rec.source === "start") startHeaders = factHeaders(rec.headers);
      graph.push(rec.internalOutlinks);
      pages.push(rec);
      if (smart) smartLearn(rec);
    }
  }

  const workers = Array.from({ length: Math.max(1, opts.concurrency ?? 4) }, async () => {
    for (;;) {
      if (opts.signal?.aborted) return;
      const added = control.take();
      if (added.length) {
        for (const u of added) { const k = normalizeUrl(u); sourceOf.set(k, "added"); keepLang.add(k); }
        frontier.addByHand(added);
      }
      if (control.paused) { await sleep(150); continue; }
      if (frontier.queued === 0 && turnedAway.size && !frontier.full) takeTurnedAway();
      else if (frontier.queued === 0 && sitemapBuffer.length) {
        enqueueShaped(sitemapBuffer.splice(0, 500), 99, "sitemap");
      } else if (smart && sitemapBuffer.length && frontier.room > 0) {
        // The smart crawl chooses among all it knows, so the sitemap's URLs join the links at once
        enqueueShaped(sitemapBuffer.splice(0, Math.min(2000, frontier.room)), 99, "sitemap");
      }
      const item = frontier.next();
      if (item) {
        inFlight++;
        try { await crawlOne(item); } finally { inFlight--; }
        continue;
      }
      if (frontier.granted >= limit) return;
      // Link-only modes do not wait for the sitemap reference scan to supply URLs.
      if ((!discovering || !useAsSource) && inFlight === 0 && frontier.queued === 0 && sitemapBuffer.length === 0 && turnedAway.size === 0) return;
      await sleep(25);
    }
  });
  await Promise.all(workers);
  if (opts.control) opts.control.bridge = null;

  /* A page that got no answer is asked once more now, after the rest of the crawl (retryUnanswered). */
  let retried: { asked: number; answered: number; skipped?: number } = { asked: 0, answered: 0 };
  const noAnswer = pages.filter((p) => p.status === 0 && !p.challenge && !p.redirectChain.length);
  if (noAnswer.length && !opts.signal?.aborted) {
    emit({ type: "stage", stage: "retry" });
    retried = await retryUnanswered(noAnswer, env, gate, opts.concurrency ?? 4, (old, got) => {
      const rec = got.rec;
      const at = pages.indexOf(old);
      pages[at] = rec; graph.set(at, rec.internalOutlinks);
      if (got.raw !== null) opts.onHtml?.(rec.url, got.raw, got.rendered);
      emit({ type: "page", page: rec, crawled: pages.length, queued: 0, limit, retry: true });
    });
  }

  /*
   * The language versions left out, as the crawled pages name them in hreflang: a status each, through the same
   * gate as the pages, so the site's pace holds. Up to ALT_CHECK_LIMIT, taken in turn from each language so one
   * big language does not use up the sample; robots-disallowed targets are not asked for.
   */
  let altChecks: LangSummary["checks"] = [];
  if (langs && !opts.signal?.aborted) {
    const byLang = new Map<string, string[]>();
    for (const u of altTargets.values()) {
      const l = langs.foreign(u);
      if (!l || !rules.isUrlAllowed(u)) continue;
      if (!byLang.has(l)) byLang.set(l, []);
      byLang.get(l)!.push(u);
    }
    const todo: Array<{ url: string; lang: string }> = [];
    for (let i = 0; todo.length < ALT_CHECK_LIMIT; i++) {
      let any = false;
      for (const [lang, list] of byLang) if (i < list.length && todo.length < ALT_CHECK_LIMIT) { todo.push({ url: list[i], lang }); any = true; }
      if (!any) break;
    }
    if (todo.length) {
      emit({ type: "stage", stage: "alternates" });
      let next = 0;
      await Promise.all(Array.from({ length: Math.max(1, opts.concurrency ?? 4) }, async () => {
        while (next < todo.length && !opts.signal?.aborted) {
          const t = todo[next++];
          await gate.acquire(opts.signal);
          let status = 0;
          try {
            // An external link is another site: the person's headers (Basic auth, cookies) are for their own site
            // only
            const r = await headThenGet(t.url, Math.min(timeoutMs, 10_000), opts.signal, env.userAgent, {});
            status = r.chain.length ? r.chain[0].status : r.res?.status ?? 0;
          } finally { gate.release(opts.signal?.aborted ? undefined : status); }
          altChecks.push({ url: t.url, lang: t.lang, status });
        }
      }));
      altChecks = altChecks.sort((a, b) => a.url.localeCompare(b.url));
    }
    emit({ type: "languages", languages: langSummary(altChecks) });
  }
  crawling = false;
  if (discovering && !opts.signal?.aborted) emit({ type: "stage", stage: "sitemaps" });
  // The pages are done; finish reading the sitemaps (Stop cuts it short and marks it incomplete).
  const disc = await discovery.catch(() => null);
  await Promise.all(extWorkers);

  await finalizeGraphAsync(pages, startUrl, graph);
  /*
   * A page is in the sitemap by its own address. A redirect is a page of its own, and the page it lands on is
   * another, crawled as itself with its own entry. (A page with no redirect steps has its own URL as its final
   * URL.)
   */
  const inIndex = (p: PageRecord) => index.has(normalizeUrl(p.url));
  const sitemapFound = sitemapUrls > 0;
  const sitemapComplete = sitemapFound && !!disc && !opts.signal?.aborted && disc.filesSkipped === 0 && index.overflow === 0 && disc.errors.length === 0;
  /* Only new URLs are added to the reference; a site with millions of sitemap URLs is not read twice. */
  const notListed = mode === "list" ? 0 : pages.filter((p) => p.status === 200 && p.isHtml && p.indexable && !inIndex(p)).length;
  if (shouldRereadSitemap({ candidates: notListed, sitemapUrls, complete: sitemapComplete, readStartedAt: sitemapReadAt, now: Date.now() }) && !opts.signal?.aborted) {
    emit({ type: "stage", stage: "sitemaps" });
    const again = Date.now();
    const reread = await discoverSitemapUrls({
      origin, robots, abortSignal: discoveryAbort.signal, sitemaps: givenSitemap ? [givenSitemap] : undefined,
      keepUrls: false, maxFiles: 5000, fileTimeoutMs: 30_000, maxDocBytes: 100_000_000, concurrency: 6,
      onUrls: (urls) => { for (const u of urls) { const k = normalizeUrl(u); if (!index.has(k)) index.add(k); } },
    }).catch(() => null);
    if (reread && !opts.signal?.aborted && reread.errors.length === 0) sitemapReadAt = again;
  }
  for (const p of pages) p.inSitemap = inIndex(p);
  let sitemapTree: CrawlSummary["sitemapTree"];
  if (disc?.files?.length) {
    const per = new Map<string, { crawled: number; broken: number }>();
    if (!fileMapFull) for (const p of pages) {
      const f = fileOfUrl.get(normalizeUrl(p.url)); // By its own address, as inIndex above
      if (!f) continue;
      const e = per.get(f) ?? { crawled: 0, broken: 0 }; e.crawled++; if (p.status === 0 || p.status >= 400) e.broken++; per.set(f, e);
    }
    sitemapTree = disc.files.map((f) => (fileMapFull || f.kind !== "urlset" ? f : { ...f, crawled: per.get(f.url)?.crawled ?? 0, broken: per.get(f.url)?.broken ?? 0 }));
  }

  const finished = Date.now();
  sayVariants(true);
  const summary: CrawlSummary = {
    origin, requested: resolved.requested, mode, limit, crawled: pages.length, timeoutMs, ...(retried.asked ? { retried } : {}),
    leftInQueue: frontier.queued + sitemapBuffer.length, blockedByRobots: frontier.blockedCount, excluded, ...(variants?.skipped ? { variants: variants.summary().slice(0, 30), variantsLeftOut: variants.skipped } : {}), externalChecked: extChecked, sitemapUrls: sitemapUrls ? index.distinct() : 0, sitemapFiles: disc ? disc.filesScanned : sitemapFiles, sitemapFound, sitemapComplete, ...(sitemapFound ? { sitemapReadAt: new Date(sitemapReadAt).toISOString() } : {}), ...(sitemapTree ? { sitemapTree } : {}), siteFacts: siteFacts(pages, startUrl, startHeaders),
    startedAt: new Date(started).toISOString(), finishedAt: new Date(finished).toISOString(),
    durationMs: finished - started, urlsPerSecond: pages.length / Math.max(0.001, (finished - started) / 1000),
    aborted: !!opts.signal?.aborted,
    robots: robotsInfo, challenged: pages.filter((p) => p.challenge).length, ...(env.renderGate && env.renderGate.skipped ? { renderSkipped: env.renderGate.summary().slice(0, 30) } : {}),
    ...(langs ? { languages: langSummary(altChecks) } : {}),
    ...(smart ? { order: "smart" as const, sample: frontier.estimates(SAMPLE_MAX).slice(0, SAMPLE_MAX), sampleTotals: frontier.sampleTotals() } : {}),
  };
  if (smart) for (const p of pages) p.arm = frontier.armKey(p.url);
  emit({ type: "done", summary });
  return { pages, summary, graph };
}

/**
 * Inlinks, click depth from the start URL and link score, from the final link graph. every link is read once. Now
 * the same address is normalised once for all pages (navigation links repeat on every page), edges are kept as
 * page numbers, and the three passes read the same arrays. The numbers are the ones the old passes gave: duplicate
 * links count for inlinks and PageRank, a redirect's final URL stands in only for a target that was not crawled,
 * and PageRank indexes pages by their own URL only (calculatePageRank).
 */
export function finalizeGraph(pages: GraphRecord[], startUrl: string, graph?: LinkGraph): void {
  for (const _ of graphSteps(pages, startUrl, graph)) { /* Run to the end */ }
}

export async function finalizeGraphAsync(pages: GraphRecord[], startUrl: string, graph?: LinkGraph): Promise<void> {
  let last = Date.now();
  for (const _ of graphSteps(pages, startUrl, graph)) {
    if (Date.now() - last > 30) { await new Promise((r) => setImmediate(r)); last = Date.now(); }
  }
}

/** What the graph reads of a page, and the fields it sets. */
export type GraphRecord = Pick<PageRecord, "url" | "finalUrl" | "redirectChain" | "inlinks" | "uniqueInlinks" | "depth" | "linkScore" | "pagerank"> & { internalOutlinks?: readonly string[]; canonical?: string; status?: number };

/**
 * The graph's passes, pausing (yield) every 256 pages of links, 4,096 of the rest and every PageRank round. the
 * links come from `graph` (graph.ts), page i's at graph.outs[i], as numbers; without a graph of the same size,
 * from the records' internalOutlinks. Same numbers either way (crawl-core tests).
 */
function* graphSteps(pages: GraphRecord[], startUrl: string, given?: LinkGraph): Generator<void> {
  const n = pages.length;
  const graph = given && given.size === n ? given : LinkGraph.fromPages(pages);
  // Where a link lands: a page's own URL wins, a redirect's final URL only stands in when the target itself was
  // not crawled.
  const selfKey = new Int32Array(n), finalKey = new Int32Array(n).fill(-1);
  for (let i = 0; i < n; i++) {
    if ((i & 4095) === 0) yield;
    selfKey[i] = graph.key(pages[i].url);
    if (pages[i].finalUrl) finalKey[i] = graph.key(pages[i].finalUrl);
  }
  const startKey = graph.key(startUrl);
  const own = new Int32Array(graph.keys).fill(-1);
  for (let i = 0; i < n; i++) own[selfKey[i]] = i;
  const byKey = own.slice();
  for (let i = 0; i < n; i++) { const k = finalKey[i]; if (k >= 0 && byKey[k] === -1) byKey[k] = i; }
  // A link to a variant left out of the crawl lands on the page without its parameters, its canonical
  landVariants(pages, graph, byKey, (k, i) => { byKey[k] = i; own[k] = i; });

  const edges: Int32Array[] = new Array(n), prEdges: Int32Array[] = new Array(n);
  const inCount = new Int32Array(n), uniqueIn = new Int32Array(n), seen = new Int32Array(n).fill(-1);
  const none = new Int32Array(0);
  for (let i = 0; i < n; i++) {
    if ((i & 255) === 0) yield;
    const outs = graph.outs[i] ?? none;
    const e: number[] = [], pe: number[] = [];
    for (let j = 0; j < outs.length; j++) {
      const k = outs[j];
      const t = byKey[k];
      if (t !== -1 && t !== i) {
        e.push(t); inCount[t]++;
        if (seen[t] !== i) { seen[t] = i; uniqueIn[t]++; }
      }
      const pt = own[k];
      if (pt !== -1 && pt !== i) pe.push(pt);
    }
    edges[i] = Int32Array.from(e); prEdges[i] = Int32Array.from(pe);
  }
  // Links that reach a page through a redirect (http→https, www, an old path) count for it too: navigation that
  // links to http://site/x points at /x. Before, the redirect's record kept them and the page read "no internal
  // links in". The redirect keeps its own count as well (it says which links to update).
  const viaRedirect = new Int32Array(n), viaRedirectUnique = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    if (!pages[i].redirectChain.length || finalKey[i] < 0 || !inCount[i]) continue;
    const t = own[finalKey[i]];
    if (t !== -1 && t !== i && !pages[t].redirectChain.length) { viaRedirect[t] += inCount[i]; viaRedirectUnique[t] += uniqueIn[i]; }
  }
  for (let i = 0; i < n; i++) { pages[i].inlinks = inCount[i] + viaRedirect[i]; pages[i].uniqueInlinks = uniqueIn[i] + viaRedirectUnique[i]; pages[i].depth = null; }

  // BFS over links, so a URL first seen in the sitemap still gets its real click depth.
  const start = byKey[startKey];
  if (start !== -1) {
    pages[start].depth = 0;
    const queue = new Int32Array(n); let head = 0, tail = 0;
    queue[tail++] = start;
    while (head < tail) {
      if ((head & 4095) === 0) yield;
      const c = queue[head++], d = (pages[c].depth ?? 0) + 1;
      for (const t of edges[c]) if (pages[t].depth === null) { pages[t].depth = d; queue[tail++] = t; }
      // A redirect leads one click further to where it lands.
      const cur = pages[c];
      if (cur.redirectChain.length) {
        const t = finalKey[c] >= 0 ? byKey[finalKey[c]] : -1;
        if (t !== -1 && t !== c && pages[t].depth === null) { pages[t].depth = d; queue[tail++] = t; }
      }
    }
  }

  // PageRank as calculatePageRank computes it: 0.85, 20 rounds, duplicate links counted. in pagerank.ts, shared
  // with the linking plan's simulation, so "now" there is this number.
  yield;
  const ranks: Float64Array = yield* pageRankSteps(n, prEdges);
  // A page listed twice under one address takes the rank of the last, as the old Map did.
  const byUrl = new Map<number, number>();
  for (let i = 0; i < n; i++) byUrl.set(selfKey[i], ranks[i]);
  let max = 0, sum = 0;
  for (const v of byUrl.values()) { max = Math.max(max, v); sum += v; }
  // Beside the 0-100 score, the raw rank as a share of the site's internal weight (the shares sum to 1). the 0-100
  // score on a log scale between the weakest and the strongest page (as Screaming Frog's Link Score). The order is
  // the same; the raw share is in `pagerank`.
  let min = Infinity;
  for (const v of byUrl.values()) if (v > 0 && v < min) min = v;
  const lo = Math.log(min), span = Math.log(max) - lo;
  const score = (r: number) => (!max || r <= 0 ? 0 : span > 1e-9 ? Math.round(((Math.log(r) - lo) / span) * 100) : 100);
  for (let i = 0; i < n; i++) { const p = pages[i], r = byUrl.get(selfKey[i]) ?? 0; p.linkScore = score(r); p.pagerank = sum ? +(r / sum).toPrecision(5) : 0; }
}
