/**
 * One crawled URL, as GLLmolfar stores it. Field names follow the SEO Spider columns users already know, so an
 * export reads the same as the table.
 */
export interface Hreflang {
  lang: string;
  href: string;
}

/** One link on a page, as found in the HTML. */
export interface LinkOut {
  /** Absolute target, fragment-free. */
  url: string;
  /** Visible text, or the alt of an image inside the link. */
  anchor: string;
  /** Rel values that matter for SEO: nofollow, sponsored, ugc (space separated, may be empty). */
  rel: string;
  /** Where on the page: nav, header, footer, aside or content. */
  pos: "nav" | "header" | "footer" | "aside" | "content";
  internal: boolean;
  /** "a" for text links, "img" when the link wraps an image. */
  kind: "a" | "img";
  /** Inside an element the crawl was told not to follow links from (CrawlConfig.skipLinkSelector). */
  skip?: true;
}

export interface ImageRef {
  src: string;
  /** Null when the alt attribute is missing altogether; "" when present but empty. */
  alt: string | null;
  decorative?: true;
}

export interface RedirectStep {
  url: string;
  status: number;
  type?: string;
}

export interface PageRecord {
  url: string;
  /** Where the request ended after redirects. */
  finalUrl: string;
  status: number;
  /** Set when the page was asked again after the crawl: the status the crawl saw, and when it was asked. */
  crawlStatus?: number;
  checkedAt?: number;
  /** 0 when the server never answered. */
  statusText: string;
  contentType: string;
  redirectChain: RedirectStep[];
  responseMs: number;
  sizeBytes: number;
  /** Clicks from the start URL over internal links; null when only the sitemap points to it. */
  depth: number | null;
  /** How the URL was found. */
  source: "start" | "link" | "sitemap" | "list" | "added";
  isHtml: boolean;

  title: string;
  titleLength: number;
  metaDescription: string;
  metaDescriptionLength: number;
  h1: string[];
  h2: string[];
  canonical: string;
  metaRobots: string;
  xRobotsTag: string;
  indexable: boolean;
  /** Why not, when not: "noindex", "Canonicalised", "Redirected", "Client Error",... */
  indexabilityStatus: string;
  hreflang: Hreflang[];
  schemaTypes: string[];
  lang: string;

  wordCount: number;
  /** Words in the HTML as served, before JavaScript ran. Equals wordCount when the page was not rendered. */
  rawWordCount: number;
  /** The served HTML is an empty app container (React, Vue, Angular, Svelte): the text comes only when JavaScript runs. */
  jsShell?: true;
  /** True when the record was read from the JavaScript-rendered page. */
  rendered: boolean;
  /**
   * JavaScript was run on the page (a render came back), whether or not the rendered version was kept (rendered:
   * kept only when it has at least the served text). The status line counted renders and AI readiness counted kept
   * versions, so "5 rendered" stood beside "this crawl did not run JavaScript". Both count this now.
   */
  jsRun?: true;
  textRatioPct: number;
  /** Hash of the visible text: equal hashes are exact duplicates. */
  contentHash: string;
  /** Visible prose, the input to embeddings. */
  bodyText: string;
  /**
   * MinHash signature of the text's 5-word shingles (neardup.ts), for near duplicates by text; absent on crawls
   * saved before and on pages too short to compare.
   */
  textSig?: string;
  /** AI mode: words in the whole body, and in menus, headers, footers and sidebars. */
  allWords?: number;
  chromeWords?: number;
  /** Headings that skip a level (h2 then h4), headings phrased as questions, lists and tables in the content. */
  headingSkips?: number;
  /** Accessibility checks the HTML answers by itself (a11y.ts). */
  a11y?: import("./a11y.js").A11y;
  questionHeadings?: number;
  lists?: number;
  tables?: number;
  /**
   * Sections of the text (cut at H2) that start by pointing back ("this", "it", "as mentioned above"), and long
   * walls of text.
   */
  aiSections?: { n: number; dangling: number; walls: number };
  /** AI mode: author, dates, sources and contact facts read from the page. */
  trust?: import("./trust.js").TrustSignals;
  /**
   * Set when the page is a CAPTCHA or bot check instead of content: "captcha:reCAPTCHA", "challenge:Cloudflare",
   * "blocked:Akamai".
   */
  challenge?: string;

  /** What JavaScript changed, as [served HTML, rendered] pairs; set only on rendered pages. */
  /**
   * What an AI bot sees (aiview.ts): the served and rendered readings and how they differ; set only on rendered
   * pages.
   */
  aiView?: import("./aiview.js").AiViewRecord;
  jsDiff?: { canonical?: [string, string]; robots?: [string, string]; title?: [string, string]; h1?: [string, string]; description?: [string, string]; links?: number };
  /**
   * Open Graph and X (Twitter) card tags, as written; absent on crawls saved before. og:image is resolved when it
   * parses.
   */
  social?: { ogTitle: string; ogDescription: string; ogImage: string; ogImageRaw: string; ogUrl: string; ogType: string; twCard: string; twImage: string };
  /** Hreflang values Google cannot read, with why (langcode.ts). Absent on crawls saved before. */
  hreflangBad?: Array<[string, string]>;
  /** <meta name="viewport"> content; "" when the tag is missing. Absent on crawls saved before. */
  viewport?: string;
  /**
   * Links search engines do not follow: javascript: hrefs, and <a> with text but no href (onclick links). First
   * examples kept.
   */
  badLinks?: { js: number; noHref: number; ex: string[] };
  /**
   * On a rendered page, images that appear only after scrolling with no fallback in the served HTML (lazy.ts);
   * absent when the page was not rendered and on crawls saved before.
   */
  lazyImages?: import("./lazy.js").LazyImages;
  /** <meta http-equiv="refresh"> content, when the page has one. */
  metaRefresh?: string;
  /** On a redirect, the status of where it ended (0 when nothing answered there). */
  redirectFinalStatus?: number;
  /** <link rel="next"> and <link rel="prev">, resolved; "" when absent. */
  relNext?: string;
  relPrev?: string;
  /** Listed in an XML sitemap the crawl read. */
  inSitemap: boolean;
  internalOutlinks: string[];
  /**
   * How many internal links the page had, set when `internalOutlinks` was cut to the ones the crawl can still
   * reach (see crawl.ts, after the links are queued).
   */
  internalOutlinkCount?: number;
  externalOutlinks: string[];
  externalOutlinkCount?: number;
  imageCount?: number;
  imagesNoAlt?: number;
  imagesEmptyAlt?: number;
  /** The record was made lean: its lists are empty in memory, not on the page. Never saved as such. */
  lean?: true;
  /** Every link with its anchor, rel and position (capped per page). Dropped from memory once saved. */
  links: LinkOut[];
  /** Internal links marked nofollow, and links to http:// from an https page. */
  nofollowOutlinks: number;
  insecureOutlinks: number;
  images: ImageRef[];
  /** Response headers, lower-case names. */
  headers: Record<string, string>;
  /**
   * JSON-LD problems: required properties missing ("Product.name"), "parse", "context"; and recommended ones
   * missing.
   */
  schemaErrors?: string[];
  schemaWarnings?: string[];
  /** The lists above are cut at 20 and 30 codes (schema.ts); these say how many there were, only when cut. */
  schemaErrorsTotal?: number;
  schemaWarningsTotal?: number;
  /**
   * Where each unreadable JSON-LD block breaks: its number among the blocks read, line, column, the parser's
   * reason.
   */
  schemaParse?: import("./schema.js").ParseError[];
  /**
   * JSON-LD blocks not read: empty ones, and ones past the 60,000-character cap (with their size). Absent when
   * none.
   */
  jsonLdSkipped?: { empty: number; oversized: number; chars: number };
  /**
   * Where the structured data says something the visible page does not (markupVisible.ts); codes, absent when
   * none.
   */
  schemaMismatch?: string[];
  /** The page's Markdown version, from <link rel="alternate" type="text/markdown" href>; absent when none. */
  mdAlternate?: string;
  /**
   * Main landmark: "main" (a <main> or role=main), "article" (an <article> only), "" (neither); share of the text
   * inside it, 0-100.
   */
  landmark?: { kind: "main" | "article" | ""; share: number };
  /** Raw JSON-LD blocks, for the structured data pane (capped). */
  jsonLd: string[];
  /**
   * Microdata and RDFa items read into JSON-LD's shape (structured.ts), one JSON text each; kept as a blob like
   * jsonLd. Absent on crawls saved before.
   */
  markup?: import("./structured.js").MarkupBlock[];
  /**
   * Where the page's structured data comes from: "jsonld", "microdata", "rdfa". Absent on crawls saved before.
   */
  schemaSources?: string[];
  /** Custom extraction and search results, by rule name. */
  custom?: Record<string, string | number | boolean>;
  /** Filled after the crawl from the link graph. */
  inlinks: number;
  uniqueInlinks: number;
  /** Internal PageRank, 0-100 against the strongest page of the crawl (crawl.ts, pagerank.ts). */
  linkScore: number;
  /**
   * The same PageRank as a share of the site's internal weight: the raw rank over the sum of all ranks, so the
   * crawl's pages sum to 1 and a page or a folder can say "holds 7.4% of the weight".
   */
  pagerank?: number;

  /** Smart scan: the address pattern the page was read under, and whether it had a problem. */
  arm?: string;
  problem?: boolean;

  pageType: string;
  /** Service page class (service.ts): legal, account, system, pricing, company, or "" for an ordinary page. */
  serviceClass?: string;
  /**
   * What exactly (privacy, login, sitemap…) and the signal that decided it, as "via:hit" ("url:/privacy",
   * "title:privacy policy").
   */
  serviceKind?: string;
  serviceReason?: string;
  crawledAt: string;
  error?: string;
}
