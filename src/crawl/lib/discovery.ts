/**
 * Sitemap discovery, extracted so it can run as its own worker. Phase 1 of splitting discovery out of the crawler:
 * the same BFS over sitemap documents and robots.txt parsing the crawl used to do inline, now reachable without
 * importing the crawler module — which opens a database connection on load and would pull Postgres into a
 * discovery job that never touches it.
 */
import * as cheerio from "../vendor/cheerio.js";
import { CRAWLER_UA, CRAWLER_UA_TOKEN } from "../ua.js";
import { gunzipSync } from "node:zlib";
import { fetchFromSite } from "./resolveOrigin.js";
import { guardedFetch, readCapped } from "../privateHost.js";
import { isSitemapResourceUrl } from "./sitemap.js";
import { isCorpusCandidateUrl } from "./nonPageUrl.js";

export interface RobotsData {
  raw: string;
  allowedPaths: string[];
  disallowedPaths: string[];
  sitemaps: string[];
  crawlDelayMs: number;
}

export interface DiscoveryResult {
  /** Page URLs discovered, in discovery order. */
  urls: string[];
  /** Sitemap documents attempted (successes and failures). */
  filesScanned: number;
  /** Number of page URLs found. */
  urlsFound: number;
  /** Sitemap document URLs that were actually read. */
  sources: string[];
  /** Per-file failure messages, bounded to ~20. */
  errors: string[];
  /** True when discovery tried but produced nothing usable. */
  failed: boolean;
  /** One line per sitemap document tried, at most MAX_FILE_INFO, in the order read. */
  files?: SitemapFileInfo[];
}

/** How a sitemap document was reached, what it was and what it held. */
export interface SitemapFileInfo {
  url: string;
  /**
   * Robots: named in robots.txt; default: /sitemap.xml tried because robots.txt names none; given: the start URL;
   * index: listed by the parent
   */
  via: "robots" | "default" | "given" | "index";
  parent?: string;
  kind: "index" | "urlset" | "error";
  /** Page URLs listed (urlset) or child sitemaps listed (index) */
  count: number;
  gz?: boolean;
  /** The newest <lastmod> in the document, as written */
  lastmod?: string;
  /** HTTP status or a short reason, when it could not be read */
  error?: string;
}
const MAX_FILE_INFO = 300;

const DEFAULT_UA = CRAWLER_UA;
const GZIP_MAGIC_0 = 0x1f;
const GZIP_MAGIC_1 = 0x8b;
const MAX_ERRORS = 20;
const MAX_CRAWL_DELAY_MS = 10_000;

/**
 * A robots.txt body, reduced to the fields discovery and crawling need. Mirrors the parsing in the crawler's
 * fetchRobotsTxt: rules are only read under a User-agent block that names `*` or the crawler's own agent, and the
 * Crawl-delay the site asks for is the site's business, capped so one hostile value cannot stall a run.
 */
export function parseRobotsText(text: string): RobotsData {
  const lines = text.split("\n");
  const allowedPaths: string[] = [];
  const disallowedPaths: string[] = [];
  const sitemaps: string[] = [];
  let crawlDelayMs = 0;
  let appliesToUs = false;

  for (const rawLine of lines) {
    const line = rawLine.split("#")[0].trim();
    if (line.toLowerCase().startsWith("user-agent:")) {
      const agent = line.split(":").slice(1).join(":").trim();
      appliesToUs = agent === "*" || agent.toLowerCase().includes(CRAWLER_UA_TOKEN);
    }
    // Sitemap lines belong to no group (RFC 9309, 2.3.5). Read only inside our group, a robots.txt that ends with
    // "User-agent: GPTBot / Disallow: / / Sitemap:..." lost its sitemap, and the crawl fell back to /sitemap.xml.
    if (line.toLowerCase().startsWith("sitemap:")) {
      const sitemapUrl = line.split(":").slice(1).join(":").trim();
      if (sitemapUrl) sitemaps.push(sitemapUrl);
      continue;
    }
    if (!appliesToUs) continue;

    if (line.toLowerCase().startsWith("disallow:")) {
      const path = line.split(":").slice(1).join(":").trim();
      if (path) disallowedPaths.push(path);
    }
    if (line.toLowerCase().startsWith("allow:")) {
      const path = line.split(":").slice(1).join(":").trim();
      if (path) allowedPaths.push(path);
    }
    if (line.toLowerCase().startsWith("crawl-delay:")) {
      const seconds = Number(line.split(":").slice(1).join(":").trim());
      if (Number.isFinite(seconds) && seconds > 0) {
        crawlDelayMs = Math.min(seconds * 1000, MAX_CRAWL_DELAY_MS);
      }
    }
  }

  return { raw: text, allowedPaths, disallowedPaths, sitemaps, crawlDelayMs };
}

/**
 * Content sniffing: a sitemap is XML. An HTML error page or a plain-text 404 served at the sitemap URL must be
 * rejected here, before cheerio ever sees it, or its "body" would parse into an empty urlset and read as a site
 * with no pages.
 */
export function looksLikeSitemapXml(text: string): boolean {
  const trimmed = text.replace(/^\s+/, "");
  return (
    trimmed.startsWith("<?xml") ||
    trimmed.includes("<urlset") ||
    trimmed.includes("<sitemapindex")
  );
}

export async function fetchRobotsFromSite(
  origin: string,
  opts?: { abortSignal?: AbortSignal; timeoutMs?: number }
): Promise<RobotsData | null> {
  const fetched = await fetchFromSite(origin, "/robots.txt", { timeoutMs: opts?.timeoutMs });
  if (!fetched) return null;
  return parseRobotsText(fetched.text);
}

function normalizeUrl(url: string): string {
  try {
    const u = new URL(url);
    u.hash = "";
    let normalized = u.href;
    if (normalized.endsWith("/") && u.pathname !== "/") {
      normalized = normalized.slice(0, -1);
    }
    return normalized.toLowerCase();
  } catch {
    return url.toLowerCase();
  }
}

function resolveUrl(href: string, base: string): string {
  try {
    return new URL(href, base).href;
  } catch {
    return href;
  }
}

/** Same site as the target origin, www prefix ignored. */
function sameSite(url: string, origin: string): boolean {
  try {
    const a = new URL(url).hostname.toLowerCase().replace(/^www\./, "");
    const b = new URL(origin).hostname.toLowerCase().replace(/^www\./, "");
    return a === b;
  } catch {
    return false;
  }
}

/**
 * Breadth-first walk of the sitemap documents for a site. Never throws: every per-file failure is recorded and the
 * run continues, and the whole pass is wrapped so even a coding error resolves to a DiscoveryResult instead of
 * killing the worker.
 */
export async function discoverSitemapUrls(opts: {
  /** Canonical origin, e.g. `https://www.example.com`. */
  origin: string;
  robots: RobotsData | null;
  abortSignal?: AbortSignal;
  onProgress?: (counts: { filesScanned: number; urlsFound: number }) => void;
  /**
   * Called synchronously for each newly parsed batch, so HTML workers can begin consuming sitemap URLs before the
   * whole sitemap tree has finished.
   */
  /** FileUrl: the sitemap document these URLs were listed in. */
  onUrls?: (urls: string[], fileUrl: string) => void;
  /** Sitemap documents fetched in parallel. Default 4. */
  concurrency?: number;
  /** Cap on sitemap documents read. Default 50. */
  maxFiles?: number;
  /** Per-file fetch timeout. Default 5000. */
  fileTimeoutMs?: number;
  /** Cap on a (possibly decompressed) document. Default 20_000_000. */
  maxDocBytes?: number;
  /**
   * Keep every URL in the result (default). False: URLs only go to onUrls, without de-duplication, so a site with
   * millions of sitemap URLs costs no memory here.
   */
  keepUrls?: boolean;
  /** Read these sitemap files instead of robots.txt's list (a sitemap URL given as the start URL). */
  sitemaps?: string[];
}): Promise<DiscoveryResult & { filesSkipped: number }> {
  const concurrency = opts.concurrency ?? 4;
  const maxFiles = opts.maxFiles ?? 50;
  const fileTimeoutMs = opts.fileTimeoutMs ?? 5000;
  const maxDocBytes = opts.maxDocBytes ?? 20_000_000;

  const urls: string[] = [];
  const sources: string[] = [];
  const errors: string[] = [];
  let filesScanned = 0;

  const recordError = (message: string) => {
    if (errors.length < MAX_ERRORS) errors.push(message);
  };

  const keep = opts.keepUrls !== false;
  let counted = 0;
  const seenUrls = new Set<string>();
  const addUrl = (url: string) => {
    if (!keep) { counted++; return true; }
    const key = normalizeUrl(url);
    if (seenUrls.has(key)) return false;
    seenUrls.add(key);
    urls.push(url);
    return true;
  };

  const targets = opts.sitemaps?.length
    ? opts.sitemaps
    : opts.robots && opts.robots.sitemaps.length > 0
      ? opts.robots.sitemaps
      : [`${opts.origin}/sitemap.xml`];
  const pending = [...targets];
  const visited = new Set<string>();
  const files: SitemapFileInfo[] = [];
  const firstVia: SitemapFileInfo["via"] = opts.sitemaps?.length ? "given" : opts.robots && opts.robots.sitemaps.length > 0 ? "robots" : "default";
  const parentOf = new Map<string, string>();
  const info = (docUrl: string, rest: Omit<SitemapFileInfo, "url" | "via" | "parent">) => {
    if (files.length >= MAX_FILE_INFO) return;
    const parent = parentOf.get(normalizeUrl(docUrl));
    files.push({ url: docUrl, via: parent ? "index" : firstVia, ...(parent ? { parent } : {}), ...rest });
  };

  const readDocument = async (docUrl: string): Promise<void> => {
    filesScanned += 1;
    try {
      const signal = AbortSignal.any([
        AbortSignal.timeout(fileTimeoutMs),
        ...(opts.abortSignal ? [opts.abortSignal] : []),
      ]);
      const { res: response } = await guardedFetch(docUrl, {
        headers: { "User-Agent": DEFAULT_UA },
        signal,
        trustFrom: opts.origin,
      });
      if (!response.ok) {
        recordError(`${docUrl} HTTP ${response.status}`);
        info(docUrl, { kind: "error", count: 0, error: `HTTP ${response.status}` });
        return;
      }
      const capped = await readCapped(response, maxDocBytes);
      const rawBytes = capped ?? new Uint8Array(0);
      if (!capped) {
        recordError(`${docUrl} exceeds ${maxDocBytes} bytes`);
        return;
      }

      /*
       * The gzip trio. A server offering sitemap.xml.gz as a file rarely sets Content-Encoding — it is serving a
       * file, not compressing a response — so undici leaves the bytes raw and the gzip magic is the only signal.
       * When the header is present undici has already decompressed, and gunzipping again would corrupt the text.
       * Checking magic first also keeps a mislabeled raw.gz from being read as plain text.
       */
      let text: string;
      const isRawGzip =
        rawBytes.length >= 2 && rawBytes[0] === GZIP_MAGIC_0 && rawBytes[1] === GZIP_MAGIC_1;
      if (isRawGzip) {
        let decompressed: Buffer;
        try {
          // Inflated only up to the cap: a small.gz that inflates to gigabytes stops here, not in the memory
          decompressed = gunzipSync(rawBytes, { maxOutputLength: maxDocBytes + 1 });
        } catch (err) {
          if (err instanceof RangeError || (err as { code?: string })?.code === "ERR_BUFFER_TOO_LARGE") { recordError(`${docUrl} decompresses to more than ${maxDocBytes} bytes`); return; }
          recordError(`${docUrl} gzip decompression failed`);
          return;
        }
        if (decompressed.length > maxDocBytes) {
          recordError(`${docUrl} decompresses to more than ${maxDocBytes} bytes`);
          return;
        }
        text = decompressed.toString("utf-8");
      } else {
        // Content-Encoding: gzip was already handled by the fetch layer, if it was present at all; either way the
        // bytes are plain text here.
        text = Buffer.from(rawBytes).toString("utf-8");
      }

      sources.push(docUrl);

      if (!looksLikeSitemapXml(text)) {
        recordError(`${docUrl} not a sitemap (content sniff failed)`);
        info(docUrl, { kind: "error", count: 0, error: "not a sitemap" });
        return;
      }

      const $ = cheerio.load(text, { xmlMode: true });
      const discoveredInDocument: string[] = [];
      let listed = 0, children = 0, newest = "";
      $("lastmod").each((_, el) => { const v = $(el).text().trim(); if (v > newest) newest = v; });
      $("url loc").each((_, el) => {
        const loc = $(el).text().trim();
        if (!loc) return;
        listed++;
        const pageUrl = resolveUrl(loc, docUrl);
        // A sitemap lists whatever the site wants indexed, PDFs and feeds included. Discovery is an ingress like
        // any other.
        if (!isCorpusCandidateUrl(pageUrl)) return;
        const before = urls.length;
        const added = addUrl(pageUrl);
        if (keep ? urls.length > before : added) discoveredInDocument.push(pageUrl);
      });
      if (discoveredInDocument.length > 0) opts.onUrls?.(discoveredInDocument, docUrl);
      $("sitemap loc").each((_, el) => {
        const loc = $(el).text().trim();
        if (!loc) return;
        const childSitemap = resolveUrl(loc, docUrl);
        // Same site only: a sitemap may legitimately list another property, and reading it would crawl a site
        // nobody asked about.
        children++;
        if (sameSite(childSitemap, opts.origin)) { pending.push(childSitemap); const k = normalizeUrl(childSitemap); if (!parentOf.has(k)) parentOf.set(k, docUrl); }
      });
      info(docUrl, { kind: children > 0 && listed === 0 ? "index" : "urlset", count: children > 0 && listed === 0 ? children : listed, ...(isRawGzip ? { gz: true } : {}), ...(newest ? { lastmod: newest.slice(0, 25) } : {}) });
    } catch (error) {
      recordError(`${docUrl} ${error instanceof Error ? error.message : String(error)}`);
      info(docUrl, { kind: "error", count: 0, error: (error instanceof Error ? error.message : String(error)).slice(0, 80) });
    } finally {
      opts.onProgress?.({ filesScanned, urlsFound: keep ? urls.length : counted });
    }
  };

  try {
    while (pending.length > 0 && visited.size < maxFiles && !opts.abortSignal?.aborted) {
      const batch: string[] = [];
      while (
        pending.length > 0 &&
        batch.length < concurrency &&
        visited.size < maxFiles &&
        !opts.abortSignal?.aborted
      ) {
        const candidate = pending.shift()!;
        const normalized = normalizeUrl(candidate);
        if (visited.has(normalized)) continue;
        visited.add(normalized);
        batch.push(candidate);
      }
      if (batch.length === 0) break;
      await Promise.all(batch.map(readDocument));
    }
  } catch (error) {
    recordError(error instanceof Error ? error.message : String(error));
  }

  const found = keep ? urls.length : counted;
  return {
    urls,
    filesScanned,
    urlsFound: found,
    sources,
    errors,
    failed: found === 0 && errors.length > 0,
    files,
    // Sitemap files left unread because of maxFiles: the scan is then incomplete.
    filesSkipped: pending.filter((p) => !visited.has(normalizeUrl(p))).length,
  };
}
