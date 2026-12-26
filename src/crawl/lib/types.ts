// Origin: Modified: interfaces exported, imports added.
import { isCorpusCandidateUrl, isHtmlContentType } from "./nonPageUrl.js";
export type CrawlMode = "both" | "spider" | "sitemap";

export interface CrawlResult {
  url: string;
  statusCode: number;
  contentType: string;
  responseSize: number;
  loadTimeMs: number;
  title: string;
  metaDescription: string;
  h1: string[];
  h2: string[];
  h3: string[];
  images: ImageInfo[];
  links: LinkInfo[];
  canonical: string;
  canonicalAnalysis: CanonicalAnalysis;
  hreflang: HreflangInfo[];
  robotsDirectives: RobotsDirectives;
  ogTags: Record<string, string>;
  schemaMarkup: string[];
  /**
   * Visible prose of the page. Kept out of the stored crawl JSON blob — it is used to feed the page corpus / AI
   * memory right after the crawl completes.
   */
  bodyText: string;
  wordCount: number;
  readabilityScore: number;
  topKeywords: { word: string; count: number; density: number }[];
  /** Bytes of full HTML response (same as responseSize when HTML) */
  htmlBytes: number;
  /** Visible text length (LM / search-bot readable content, no script/style/nav chrome) */
  textBytes: number;
  /** Estimated markup+code bytes (HTML − visible text) */
  codeBytes: number;
  /** Visible useful text as % of full HTML */
  textRatioPct: number;
  /** Markup/code as % of full HTML */
  codeRatioPct: number;
  contentHash: string;
  redirectChain: RedirectHop[];
  protocol: string;
  mixedContent: MixedContentInfo;
  securityHeaders: SecurityHeaders;
  viewport: string;
  charset: string;
  hasFavicon: boolean;
  deprecatedElements: string[];
  internalInlinks: string[];
  internalOutlinks: string[];
  externalOutlinks: string[];
  inlinksCount: number;
  outlinksCount: number;
  externalLinksCount: number;
  pageDepth: number;
  isOrphan: boolean;
  isIndexable: boolean;
  indexabilityReason: string;
  score: number;
  issues: CrawlIssue[];
}

/**
 * Whether a fetched result belongs in the corpus. One predicate, two callers — the mid-crawl checkpoint and the
 * final publish. They had a copy of this condition each, and the copies agreed only on status code and non-empty
 * text, which is how RSS feeds and PDFs became corpus pages. The content type is the check the URL cannot make: a
 * whitepaper served from a path with no extension passes every test in `nonPageUrl` and is still a PDF. `unknown`
 * is allowed through — some servers send no type at all, and refusing those would drop real pages — but the body
 * still has to survive `isIndexableText` before anything is embedded.
 */
export function isCorpusPage(page: CrawlResult): boolean {
  if (page.statusCode < 200 || page.statusCode >= 400) return false;
  if (!page.bodyText.trim()) return false;
  if (!isCorpusCandidateUrl(page.url)) return false;
  if (page.contentType && page.contentType !== "unknown" && !isHtmlContentType(page.contentType)) {
    return false;
  }
  return true;
}

export interface ImageInfo {
  src: string;
  alt: string;
  hasAlt: boolean;
  width?: string;
  height?: string;
  loading?: string;
  isWebP: boolean;
  isLazy: boolean;
  naturalWidth?: number;
  naturalHeight?: number;
}

export interface LinkInfo {
  href: string;
  resolvedUrl: string;
  text: string;
  isInternal: boolean;
  rel?: string;
}

export interface CanonicalAnalysis {
  tag: string;
  isSelfReferencing: boolean;
  pointsToDifferentUrl: boolean;
  isAccessible: boolean;
  chainLength: number;
}

export interface HreflangInfo {
  hreflang: string;
  href: string;
  hasReturnTag: boolean;
  isValid: boolean;
}

export interface RobotsDirectives {
  metaRobots: string;
  xRobotsTag: string;
  isNoindex: boolean;
  isNofollow: boolean;
  directives: string[];
}

export interface RedirectHop {
  url: string;
  statusCode: number;
  redirectType?: string;
}

export interface MixedContentInfo {
  hasMixedContent: boolean;
  httpResources: string[];
}

export interface SecurityHeaders {
  xFrameOptions: string | null;
  contentSecurityPolicy: string | null;
  strictTransportSecurity: string | null;
  xContentTypeOptions: string | null;
  xXssProtection: string | null;
  referrerPolicy: string | null;
  permissionsPolicy: string | null;
  allPresent: boolean;
}

export interface RobotsTxtInfo {
  raw: string;
  allowedPaths: string[];
  disallowedPaths: string[];
  sitemaps: string[];
  /** Crawl-delay the site asked for, in ms. 0 when it did not ask. */
  crawlDelayMs: number;
  isUrlAllowed: (url: string) => boolean;
}

export interface SitemapInfo {
  urls: string[];
  fetchedAt: string;
}

export interface SiteAnalysis {
  pageRank: Map<string, number>;
  orphanPages: string[];
  brokenInternalLinks: { source: string; target: string }[];
  redirectLoops: string[];
  duplicateContentGroups: string[][];
  /** Keyed by depth as a string, plus an "unreachable" bucket. */
  crawlDepthDistribution: Record<string, number>;
  responseTimeDistribution: { avg: number; p50: number; p90: number; p99: number };
  contentTypeBreakdown: Record<string, number>;
  indexabilityBreakdown: { indexable: number; noindex: number; blockedByRobots: number; error: number };
}

export interface CrawlIssue {
  type: string;
  severity: "CRITICAL" | "HIGH" | "MEDIUM" | "LOW" | "INFO";
  title: string;
  description: string;
  url?: string;
  issueClass?: string;
  metadata?: Record<string, unknown>;
}

/*
 * The stored crawl JSON. Built by buildCrawlData and frozen by contract test buildCrawlData.contract.test.ts: the
 * shape is a public API for every consumer (dashboard, opportunities, technical health, AI memory), so later
 * phases may only add optional fields to it.
 */
