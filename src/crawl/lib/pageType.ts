/**
 * What kind of page this is. The action plan matches a prompt group to whichever page scores highest on BM25, and
 * a keyword match knows nothing about a page's role. That is why it proposes adding a pricing comparison to a
 * feature page: nothing told it that a feature page is the wrong shape for that answer. This is the missing
 * dimension. Deliberately rules over a classifier. Every verdict here can be checked by eye from the URL and the
 * markup, which matters because the recommendation it produces is "create a page of this type" — advice that is
 * expensive to follow and infuriating to follow wrongly. When the rules do not fire, the answer is `unknown`, not
 * a guess: an unclassified page is simply left out of the type matrix rather than being counted as the wrong
 * thing.
 */

/*
 * Imported, not restated. A URL this file labels `machine` and a URL the crawler refuses to fetch must be the same
 * set; two copies of the list is how they come to disagree.
 */
import { MACHINE_SUFFIX } from "./nonPageUrl.js";

export type PageType =
  | "home"
  | "landing"
  | "hub"
  | "feature"
  | "pricing"
  | "comparison"
  | "alternative"
  | "integration"
  | "glossary"
  | "guide"
  | "blog"
  | "legal"
  | "unknown";

/**
 * Classification is not the same thing as eligibility for an opportunity. A crawler sees redirects, XML, account
 * screens and legal documents too; they are real crawl results but they must not dilute the marketing-page census
 * or become rewrite targets.
 */
export type PageScope = "marketing" | "utility" | "machine" | "error";

export interface PageTypeVerdict {
  type: PageType;
  /** Other real roles a single page performs, ordered by confidence. */
  secondaryTypes: PageType[];
  /** 0..1. A landing fallback is honest but lower-confidence than a URL/schema match. */
  confidence: number;
  scope: PageScope;
  /** What decided it, so a wrong answer can be argued with. */
  reason: string;
  /** Bounded, inspectable evidence for the verdict. */
  signals: string[];
}

export interface TypeInput {
  url: string;
  title?: string | null;
  h1?: string | string[] | null;
  metaDescription?: string | null;
  schemaTypes?: string[];
  statusCode?: number | null;
  contentType?: string | null;
  isIndexable?: boolean | null;
  /** The project's own host, so a blog subdomain can be told from a rival's. */
  siteHost?: string | null;
}

/**
 * Whether a URL is a customer-facing page that may receive a content opportunity. This is deliberately stricter
 * than "can be crawled": legal, account and machine-readable endpoints still matter to diagnostics, but they are
 * never candidates for a marketing rewrite or a visibility-lift claim.
 */
export function isOpportunityEligibleUrl(url: string): boolean {
  const { segments, path, valid } = parse(url);
  if (!valid) return false;

  const lower = path.toLowerCase();
  // XML feeds, robots and other machine-readable assets are crawl inputs, not landing pages. A malformed sitemap
  // remains visible in crawl diagnostics.
  if (/\.(?:xml|xsl|txt|json|rss|atom|gz)$/i.test(lower)) return false;

  const blocked = new Set([
    "about", "about-us", "company", "our-story", "team", "careers",
    "contact", "contact-us", "support", "help", "status",
    "legal", "privacy", "privacy-policy", "terms", "terms-of-service", "tos",
    "dmca", "gdpr", "cookie", "cookies", "accessibility", "security", "compliance",
    "login", "log-in", "logout", "sign-in", "signup", "sign-up", "register",
    "account", "dashboard", "admin", "checkout", "cart", "search", "404",
    "wp-json", ".well-known",
  ]);

  // `/features/api` can be a valuable product page; only an API endpoint at the root is a utility surface.
  return segments[0] !== "api" && !segments.some((segment) => blocked.has(segment));
}

function parse(url: string): { host: string; segments: string[]; path: string; valid: boolean } {
  try {
    const parsed = new URL(url);
    const path = parsed.pathname.replace(/\/+$/, "").toLowerCase();
    return {
      host: parsed.hostname.replace(/^www\./, "").toLowerCase(),
      segments: path.split("/").filter(Boolean),
      path,
      valid: true,
    };
  } catch {
    /*
     * Corpus rows are stored without a scheme often enough to be worth handling, but "valid" here means "looks
     * like an address" — a host with a dot in it. Without that check a string that is not a URL at all parses to
     * an empty path and gets classified as the home page.
     */
    const cleaned = String(url || "").trim().toLowerCase().replace(/^https?:\/\//, "");
    const [host, ...rest] = cleaned.split("/");
    const clean = host.replace(/^www\./, "");
    return {
      host: clean,
      segments: rest.filter(Boolean),
      path: "/" + rest.join("/"),
      valid: clean.includes(".") && !clean.includes(" "),
    };
  }
}

/**
 * Is this a blog page? One rule, and it lives in the address: `blog.` as a subdomain, or `blog` as a path segment.
 */
export function isBlogUrl(url: string): boolean {
  const { host, segments, valid } = parse(url);
  if (!valid) return false;
  if (host.startsWith("blog.")) return true;
  return segments.includes("blog");
}

/** Path segments that name a type outright. First match wins, in this order. */
const BY_SEGMENT: Array<[PageType, string[]]> = [
  ["pricing", ["pricing", "price", "plans", "тарифи", "precios"]],
  ["comparison", ["compare", "comparison", "vs", "versus"]],
  ["alternative", ["alternative", "alternatives", "competitors"]],
  ["integration", ["integration", "integrations", "connect", "apps"]],
  ["glossary", ["glossary", "terms", "dictionary", "definitions"]],
  ["guide", ["guide", "guides", "tutorial", "tutorials", "how-to", "howto", "docs", "documentation", "resources", "resource", "learn", "academy", "whitepapers", "webinars"]],
  ["feature", ["feature", "features", "product", "products", "solutions", "solution", "capabilities", "capability", "use-case", "use-cases", "industries", "industry", "templates", "template", "tools", "tool", "forms"]],
  ["legal", ["legal", "privacy", "terms-of-service", "tos", "dmca", "gdpr", "security", "compliance"]],
];

/** Slug shapes that name a type even when the folder does not. */
const BY_SLUG: Array<[PageType, RegExp]> = [
  ["comparison", /(^|-)(vs|versus)(-|$)/],
  ["alternative", /alternativ/],
  ["comparison", /^best-.+-(20\d\d|tools|software|platforms)/],
  ["comparison", /(?:compare|comparison|versus|\bvs\b)/],
  ["pricing", /(?:pricing|prices|plans|cost)/],
  ["integration", /(?:integration|connect|plugin|extension)/],
  ["guide", /(?:how-to|tutorial|guide|explained|what-is|learn)/],
  ["feature", /(?:template|tool|calculator|generator|use-case|solution)/],
];

/** Exported for service.ts, which gives each of these a service class (a test holds the two together). */
export const UTILITY_SEGMENTS = new Set([
  "about", "about-us", "company", "our-story", "team", "careers",
  "contact", "contact-us", "support", "help", "status",
  "legal", "privacy", "privacy-policy", "terms", "terms-of-service", "tos",
  "dmca", "gdpr", "cookie", "cookies", "accessibility", "security", "compliance",
  "login", "log-in", "logout", "sign-in", "signup", "sign-up", "register",
  "account", "dashboard", "admin", "checkout", "cart", "search", "404",
  "wp-json", ".well-known",
]);

const MARKETING_TEXT: Array<[PageType, RegExp]> = [
  ["comparison", /\b(compare|comparison|versus|\bvs\.?|alternatives? to|competitors? to)\b/i],
  ["alternative", /\b(alternatives?|competitors?)\b/i],
  ["pricing", /\b(pricing|prices?|plans?|costs?|billing|subscription)\b/i],
  ["integration", /\b(integrations?|connect(?:ed|ing)?|works with|compatible with|plugin|extension)\b/i],
  ["glossary", /\b(glossary|definition|dictionary|terms? and definitions?)\b/i],
  ["guide", /\b(how to|tutorial|guide|learn how|step by step|what is)\b/i],
  ["feature", /\b(features?|capabilities|product|software|solution|use cases?|templates?|tools?|for \w+ teams?)\b/i],
  ["hub", /\b(all resources|browse resources|explore (our )?(resources|guides|topics)|collection)\b/i],
];

function textOf(input: TypeInput): string {
  const h1 = Array.isArray(input.h1) ? input.h1.join(" ") : input.h1 ?? "";
  return [input.title, h1, input.metaDescription].filter(Boolean).join(" ").replace(/\s+/g, " ").trim();
}

function scopeOf(input: TypeInput, segments: string[], path: string): PageScope {
  if (input.statusCode != null && input.statusCode >= 400) return "error";
  if (MACHINE_SUFFIX.test(path) || (input.contentType && !/text\/html|application\/xhtml\+xml/i.test(input.contentType))) return "machine";
  if (segments.some((segment) => UTILITY_SEGMENTS.has(segment))) return "utility";
  return "marketing";
}

function scopedUnknown(scope: PageScope, reason: string): PageTypeVerdict {
  return { type: "unknown", secondaryTypes: [], confidence: 1, scope, reason, signals: [reason] };
}

function verdict(
  type: PageType,
  confidence: number,
  scope: PageScope,
  signals: string[],
  secondaryTypes: PageType[] = []
): PageTypeVerdict {
  return {
    type,
    secondaryTypes: secondaryTypes.filter((other, index, all) => other !== type && all.indexOf(other) === index).slice(0, 3),
    confidence: Math.max(0, Math.min(1, confidence)),
    scope,
    reason: signals[0] ?? "no rule matched",
    signals: signals.slice(0, 6),
  };
}

function textSecondaryTypes(input: TypeInput, primary: PageType): PageType[] {
  const text = textOf(input);
  return MARKETING_TEXT
    .filter(([type, pattern]) => type !== primary && pattern.test(text))
    .map(([type]) => type)
    .filter((type, index, all) => all.indexOf(type) === index)
    .slice(0, 3);
}

export function classifyPage(input: TypeInput): PageTypeVerdict {
  const { host, segments, path, valid } = parse(input.url);
  const schema = (input.schemaTypes ?? []).map((type) => type.toLowerCase());
  const scope = scopeOf(input, segments, path);

  if (!valid) return scopedUnknown(scope, "not an address");
  if (scope !== "marketing") {
    if (scope === "utility" && segments.some((segment) => ["legal", "privacy", "terms-of-service", "tos", "dmca", "gdpr", "security", "compliance"].includes(segment))) {
      return verdict("legal", 1, scope, ["legal or compliance path"]);
    }
    return scopedUnknown(scope, `${scope} resource`);
  }
  if (segments.length === 0) return verdict("home", 1, scope, ["site root"]);

  // The blog rule runs first and beats everything else: a comparison article living under /blog/ is an article,
  // and the work it needs is an article's.
  if (host.startsWith("blog.")) return verdict("blog", 1, scope, ["blog subdomain"]);
  if (segments.includes("blog")) return verdict("blog", 1, scope, ["/blog/ path segment"]);

  if (schema.some((type) => /faqpage|qapage/.test(type)) && segments.length === 1) {
    return verdict("hub", 0.9, scope, ["FAQ markup at the top level"], ["guide"]);
  }

  const last = segments[segments.length - 1];
  for (const [type, pattern] of BY_SLUG) {
    if (pattern.test(last)) return verdict(type, 0.96, scope, [`slug matches ${pattern.source}`], textSecondaryTypes(input, type));
  }

  for (const [type, names] of BY_SEGMENT) {
    const hit = segments.find((segment) => names.includes(segment));
    if (!hit) continue;
    /*
     * A section root is a hub, not an instance: /features lists features, /features/api is one. The distinction
     * matters because a hub is where an answer can be added cheaply and an instance is where it usually cannot.
     */
    if (segments.length === 1) return verdict("hub", 0.98, scope, [`section root /${hit}`], type === "hub" ? [] : [type]);
    return verdict(type, 0.98, scope, [`/${hit}/ path segment`], textSecondaryTypes(input, type));
  }

  if (schema.some((type) => /collectionpage|itemlist/.test(type))) {
    return verdict("hub", 0.9, scope, ["CollectionPage or ItemList markup"]);
  }
  if (schema.some((type) => /howto|article|newsarticle|techarticle|blogposting/.test(type))) {
    return verdict("guide", 0.88, scope, ["article or HowTo markup"]);
  }
  if (schema.some((type) => /product|softwareapplication|service/.test(type))) {
    return verdict("feature", 0.88, scope, ["Product, SoftwareApplication or Service markup"]);
  }

  const text = textOf(input);
  const candidates: Array<{ type: PageType; weight: number; signal: string }> = [];
  for (const [type, pattern] of MARKETING_TEXT) {
    if (pattern.test(text)) candidates.push({ type, weight: 1, signal: `${type} language in title, H1 or description` });
  }
  if (candidates.length) {
    const primary = candidates[0];
    return verdict(primary.type, candidates.length > 1 ? 0.82 : 0.76, scope, [primary.signal], candidates.slice(1).map((candidate) => candidate.type));
  }

  // A reachable HTML page with editorial metadata is a real marketing landing page even when its CMS chose a flat,
  // opaque slug. Keeping it as "landing" makes the census complete without falsely claiming it is a pricing or
  // comparison page; it is deliberately not a matrix column.
  if (text.length >= 12) return verdict("landing", 0.58, scope, ["indexable HTML landing page with editorial metadata"]);

  return scopedUnknown(scope, "no URL, schema or editorial signal matched");
}

/** Types that answer a buying question rather than an informational one. */
export const COMMERCIAL_TYPES: PageType[] = [
  "pricing",
  "comparison",
  "alternative",
  "integration",
  "feature",
];

/**
 * Which page types can carry an answer to a prompt of each intent. This is the table that stops the plan proposing
 * a pricing comparison on a feature page. Order matters: the first type a site actually has is the one a task is
 * aimed at.
 */
export const INTENT_TO_TYPES: Record<string, PageType[]> = {
  discovery: ["hub", "feature", "blog", "guide", "glossary"],
  how_to: ["guide", "blog", "glossary", "feature", "integration"],
  comparison: ["comparison", "alternative", "blog", "pricing", "hub"],
  alternative: ["alternative", "comparison", "blog"],
  pricing: ["pricing", "comparison", "blog"],
  integration: ["integration", "hub", "feature", "blog"],
  compliance: ["legal", "guide", "blog", "glossary", "feature"],
  general: ["hub", "feature", "blog", "guide"],
};

/** The intents the matrix has rows for, in reading order. */
export const MATRIX_INTENTS = Object.keys(INTENT_TO_TYPES).filter((key) => key !== "general");

/** The types the matrix has columns for, in reading order. */
export const MATRIX_TYPES: PageType[] = [
  "hub",
  "feature",
  "pricing",
  "comparison",
  "alternative",
  "integration",
  "glossary",
  "guide",
  "blog",
];
