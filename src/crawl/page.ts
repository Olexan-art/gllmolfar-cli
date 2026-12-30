import { trustSignals } from "./trust.js";
import { hasTracking, withoutTracking } from "./tracking.js";
import { a11yOf } from "./a11y.js";
import { isDecorativeImage } from "./alt.js";
import { CHROME, chromeOf, firstDescendant, under } from "./dom.js";
import * as cheerio from "./vendor/cheerio.js";
import { createHash } from "node:crypto";
import { extractVisiblePageText, inlineStreamedSegments, resolveUrl } from "./lib/extract.js";
import { checkJsonLd } from "./schema.js";
import { markupVsVisible } from "./markupVisible.js";
import { textSignature } from "./neardup.js";
import { itemTypes, markupBlocks, microdataItems, rdfaItems } from "./structured.js";
import { classifyPage } from "./lib/pageType.js";
import { classifyService } from "./service.js";
import { isSameSite } from "./lib/sameSite.js";
import { hreflangProblem } from "./langcode.js";
import { metaNoindex, xRobotsNoindex } from "./robotsMeta.js";
import { countWords } from "./words.js";
import type { Hreflang, ImageRef, LinkOut, PageRecord } from "./record.js";

const MAX_LINKS = 1500;
const MAX_IMAGES = 400;
const MAX_JSONLD_CHARS = 60_000;

const STATUS_TEXT: Record<number, string> = {
  0: "No Response", 200: "OK", 201: "Created", 204: "No Content", 301: "Moved Permanently", 302: "Found",
  303: "See Other", 307: "Temporary Redirect", 308: "Permanent Redirect", 400: "Bad Request", 401: "Unauthorized",
  403: "Forbidden", 404: "Not Found", 410: "Gone", 429: "Too Many Requests", 500: "Internal Server Error",
  502: "Bad Gateway", 503: "Service Unavailable", 504: "Gateway Timeout",
};
export const statusText = (s: number) => STATUS_TEXT[s] ?? "";

function clean(s: string | undefined | null): string {
  return (s ?? "").replace(/\s+/g, " ").trim();
}

function schemaTypesOf($: cheerio.CheerioAPI): string[] {
  const types = new Set<string>();
  $('script[type="application/ld+json"]').each((_, el) => {
    try {
      const walk = (v: unknown): void => {
        if (Array.isArray(v)) return v.forEach(walk);
        if (v && typeof v === "object") {
          const t = (v as Record<string, unknown>)["@type"];
          if (typeof t === "string") types.add(t);
          if (Array.isArray(t)) t.forEach((x) => typeof x === "string" && types.add(x));
          const g = (v as Record<string, unknown>)["@graph"];
          if (g) walk(g);
        }
      };
      walk(JSON.parse($(el).text()));
    } catch {
      /* Invalid JSON-LD is a finding for later, not a crash now */
    }
  });
  $("[itemtype]").each((_, el) => {
    const t = $(el).attr("itemtype")?.split("/").pop();
    if (t) types.add(t);
  });
  return [...types];
}

export interface ParseInput {
  url: string;
  finalUrl: string;
  status: number;
  contentType: string;
  html: string;
  headers: Headers;
  siteOrigin: string;
  /** Which links count as internal; same site (www-insensitive) when not given. */
  isInternal?: (url: string) => boolean;
  /**
   * Links inside elements matching this selector are marked skip (not followed). An invalid selector marks none.
   */
  skipSelector?: string;
}

export { metaNoindex, xRobotsNoindex } from "./robotsMeta.js";
/** Two addresses are one URL once parsed, the fragment aside. */
function sameHref(a: string, b: string): boolean {
  try { const x = new URL(a), y = new URL(b); x.hash = ""; y.hash = ""; return x.href === y.href; } catch { return a === b; }
}

/** Everything a page says about itself. Link targets are absolute, fragment-free. */
export function parsePage(input: ParseInput): Omit<
  PageRecord,
  "redirectChain" | "inSitemap" | "rawWordCount" | "rendered" | "responseMs" | "sizeBytes" | "depth" | "source" | "inlinks" | "uniqueInlinks" | "linkScore" | "crawledAt" | "headers"
> {
  const { finalUrl, status, contentType, html, headers } = input;
  const $ = cheerio.load(html);
  // React's streamed segments in place first, so the text, headings, links and passages read the page as a browser
  // shows it.
  inlineStreamedSegments($);
  const text = extractVisiblePageText($);

  const title = clean($("head > title").first().text() || $("title").first().text());
  const metaDescription = clean($('meta[name="description" i]').attr("content"));
  const canonicalRaw = $('link[rel="canonical" i]').attr("href");
  const canonical = canonicalRaw ? resolveUrl(canonicalRaw, finalUrl) : "";
  // Pagination hints (Google no longer uses them for indexing, but Bing and crawlers do, and broken ones show
  // wiring mistakes).
  const relOf = (r: string) => { const h = $(`link[rel="${r}" i]`).attr("href"); return h ? resolveUrl(h, finalUrl) || "" : ""; };
  const relNext = relOf("next"), relPrev = relOf("prev");
  const metaRobots = clean($('meta[name="robots" i]').attr("content")).toLowerCase();
  const xRobotsTag = clean(headers.get("x-robots-tag")).toLowerCase();
  // "none" is noindex plus nofollow, a googlebot meta speaks to Google as robots does, and an X-Robots-Tag line
  // scoped to another crawler ("bingbot: noindex") does not close the page to Google. Matching /noindex/ alone
  // missed the first two and wrongly closed pages on the third.
  const metaGooglebot = clean($('meta[name="googlebot" i]').attr("content")).toLowerCase();
  const noindex = metaNoindex(metaRobots) || metaNoindex(metaGooglebot) || xRobotsNoindex(xRobotsTag);

  const hreflang: Hreflang[] = [];
  $('link[rel="alternate" i][hreflang]').each((_, el) => {
    const href = $(el).attr("href");
    if (href) hreflang.push({ lang: $(el).attr("hreflang") || "", href: resolveUrl(href, finalUrl) });
  });

  // X falls back to og:* when its own tags are absent.
  const metaOf = (sel: string) => clean($(sel).first().attr("content"));
  const ogImageRaw = metaOf('meta[property="og:image" i], meta[name="og:image" i]');
  const social = {
    ogTitle: metaOf('meta[property="og:title" i], meta[name="og:title" i]'),
    ogDescription: metaOf('meta[property="og:description" i], meta[name="og:description" i]'),
    ogImage: ogImageRaw ? resolveUrl(ogImageRaw, finalUrl) || ogImageRaw : "", ogImageRaw,
    ogUrl: metaOf('meta[property="og:url" i], meta[name="og:url" i]'),
    ogType: metaOf('meta[property="og:type" i], meta[name="og:type" i]'),
    twCard: metaOf('meta[name="twitter:card" i], meta[property="twitter:card" i]'),
    twImage: metaOf('meta[name="twitter:image" i], meta[property="twitter:image" i]'),
  };
  const vp = $('meta[name="viewport" i]').first();
  const viewport = vp.length ? clean(vp.attr("content")) || "(empty)" : "";
  const refresh = $('meta[http-equiv="refresh" i]').first();
  const metaRefresh = refresh.length ? clean(refresh.attr("content")) || "(empty)" : undefined;

  // Links a search engine does not follow — Google follows only <a> elements with an href it can resolve. A
  // javascript: href, and an <a> that has text (or an onclick) but no href at all. Named anchors and role=button
  // are not links.
  const badLinks = { js: 0, noHref: 0, ex: [] as string[] };
  $("a").each((_, el) => {
    const $el = $(el);
    const href = $el.attr("href");
    let kind = "";
    if (href !== undefined && /^\s*javascript:/i.test(href)) kind = "js";
    else if (href === undefined && ($el.attr("role") || "").toLowerCase() !== "button" && (clean($el.text()) || $el.attr("onclick") !== undefined)) kind = "noHref";
    if (!kind) return;
    badLinks[kind as "js" | "noHref"]++;
    if (badLinks.ex.length < 5) badLinks.ex.push(`${kind === "js" ? "javascript:" : "no href"} · ${(clean($el.text()) || clean($el.attr("aria-label")) || "—").slice(0, 60)}`);
  });

  const internal = new Set<string>();
  const external = new Set<string>();
  const links: LinkOut[] = [];
  // The elements whose links are not followed, found once; each link then walks up its parents.
  let skipInside: Set<unknown> | null = null;
  if (input.skipSelector) { try { skipInside = new Set($(input.skipSelector).get()); } catch { skipInside = null; } }
  const insideSkip = (el: unknown): boolean => {
    if (!skipInside || !skipInside.size) return false;
    for (let n = el as { parent?: unknown } | null | undefined; n; n = n.parent as typeof n) if (skipInside.has(n)) return true;
    return false;
  };
  let nofollowOutlinks = 0;
  let insecureOutlinks = 0;
  const pageHttps = finalUrl.startsWith("https:");
  $("a[href]").each((_, el) => {
    const href = ($(el).attr("href") || "").trim();
    if (!href || /^(mailto:|tel:|javascript:|#)/i.test(href)) return;
    let abs: string;
    try {
      const u = new URL(href, finalUrl);
      if (u.protocol !== "http:" && u.protocol !== "https:") return;
      u.hash = "";
      abs = u.href;
    } catch {
      return;
    }
    const isInternal = input.isInternal ? input.isInternal(abs) : isSameSite(abs, input.siteOrigin);
    // 44 tagged addresses for 8 pages, 37 of them /sign-up).
    if (isInternal && abs.includes("?") && hasTracking(abs)) abs = withoutTracking(abs);
    if (isInternal) internal.add(abs);
    else external.add(abs);
    const rel = (($(el).attr("rel") || "").toLowerCase().match(/\b(nofollow|sponsored|ugc)\b/g) || []).join(" ");
    if (isInternal && rel.includes("nofollow")) nofollowOutlinks++;
    if (pageHttps && abs.startsWith("http:")) insecureOutlinks++;
    if (links.length < MAX_LINKS) {
      const $el = $(el);
      const img = firstDescendant(el, "img");
      const text = clean($el.text());
      const pos: LinkOut["pos"] = chromeOf(el);
      links.push({ url: abs, anchor: (text || clean(img?.attribs?.alt) || clean($el.attr("aria-label")) || clean($el.attr("title"))).slice(0, 200), rel, pos, internal: isInternal, kind: !text && img ? "img" : "a", ...(insideSkip(el) ? { skip: true as const } : {}) });
    }
  });

  const images: ImageRef[] = [];
  const seenImg = new Set<string>();
  $("img").each((_, el) => {
    if (images.length >= MAX_IMAGES) return;
    const raw = ($(el).attr("src") || $(el).attr("data-src") || "").trim();
    if (!raw || raw.startsWith("data:")) return;
    let src: string;
    try { src = new URL(raw, finalUrl).href; } catch { return; }
    if (seenImg.has(src)) return;
    seenImg.add(src);
    const alt = $(el).attr("alt");
    const place = alt !== undefined && !clean(alt) ? chromeOf(el) : "content";
    const decorative = alt !== undefined && !clean(alt) && isDecorativeImage({
      src, ariaHidden: $(el).attr("aria-hidden"), role: $(el).attr("role"), className: $(el).attr("class"), id: $(el).attr("id"),
      inChrome: place === "nav" || place === "header" || place === "footer" || $(el).closest('[role="banner"],[role="navigation"],[role="contentinfo"]').length > 0,
    });
    images.push({ src, alt: alt === undefined ? null : clean(alt), ...(decorative ? { decorative: true as const } : {}) });
  });

  const jsonLd: string[] = [];
  let jsonChars = 0;
  // An empty block and a block past the cap were dropped without a word; both are counted now, and said.
  const ldSkipped = { empty: 0, oversized: 0, chars: 0 };
  $('script[type="application/ld+json" i]').each((_, el) => {
    const t = $(el).text().trim();
    if (!t) { ldSkipped.empty++; return; }
    if (jsonChars + t.length > MAX_JSONLD_CHARS) { ldSkipped.oversized++; ldSkipped.chars += t.length; return; }
    jsonChars += t.length;
    jsonLd.push(t);
  });

  // Words.ts, so a Chinese or Thai page is not one "word" per paragraph (same count for spaced scripts).
  const words = (t: string) => countWords(t, "letters");
  // Text without script, style, noscript, template and svg, read off the same tree. it was a second cheerio.load
  // of the whole body for this alone, the largest single cost in parsing a page.
  const SKIP_TEXT = new Set(["script", "style", "noscript", "template", "svg"]);
  const textOf = (node: unknown): string => {
    const n = node as { type?: string; name?: string; data?: string; children?: unknown[] };
    if (n.type === "text") return n.data ?? "";
    if (n.name && SKIP_TEXT.has(n.name.toLowerCase())) return "";
    let t = ""; for (const c of n.children ?? []) t += textOf(c); return t;
  };
  const body = $("body").get(0);
  const pageText = body ? textOf(body) : "", allWords = words(pageText);
  let chromeWords = 0;
  $("body").find("nav, header, footer, aside, [role=navigation], [role=banner], [role=contentinfo], [id*=cookie i], [class*=cookie i], [id*=consent i], [class*=consent i]").each((_, el) => {
    if ($(el).parents("nav, header, footer, aside").length) return;
    if ($(el).closest("script, style, noscript, template, svg").length) return;
    chromeWords += words(textOf(el));
  });
  // an app's container with nothing in it, and a script to fill it; a short page a server built has its words there
  const shell = text.wordCount < 50 && $("script[src], script[type=module]").length > 0 && (() => {
    const box = $("#root, #app, #__next, #__nuxt, #svelte, #___gatsby, app-root").get(0); return !!box && words(textOf(box)) < 10;
  })();
  let headingSkips = 0, prevLevel = 0, questionHeadings = 0;
  $("h1, h2, h3, h4, h5, h6").each((_, el) => {
    const lvl = Number((el as { tagName?: string }).tagName?.slice(1)) || 0;
    if (prevLevel && lvl > prevLevel + 1) headingSkips++;
    prevLevel = lvl;
    if (lvl >= 2 && lvl <= 3 && /\?\s*$/.test(clean($(el).text()))) questionHeadings++;
  });
  const outsideChrome = (el: Parameters<typeof $>[0]) => !under(el, CHROME);
  const lists = $("ul, ol").filter((_, el) => outsideChrome(el) && $(el).children("li").length >= 2).length;
  const tables = $("table").filter((_, el) => outsideChrome(el) && $(el).find("tr").length >= 2).length;
  // The main landmark an AI reader or a screen reader starts from (<main>, role=main, else an <article>), and the
  // share of the page's main text inside it: a <main> that wraps only a banner tells a reader the wrong place to
  // start.
  const mainEl = $("main, [role=main i]").first().get(0) ?? null, artEl = mainEl ? null : $("article").first().get(0) ?? null;
  const landEl = mainEl ?? artEl;
  const landmark = { kind: (mainEl ? "main" : artEl ? "article" : "") as "main" | "article" | "", share: landEl && text.wordCount ? Math.min(100, Math.round((words(textOf(landEl)) / text.wordCount) * 100)) : 0 };
  // A Markdown version the page announces for agents (<link rel="alternate" type="text/markdown" href>).
  let mdAlternate = "";
  $("link[href][type]").each((_, el) => {
    if (mdAlternate) return;
    const rel = ($(el).attr("rel") || "").toLowerCase().split(/\s+/), type = ($(el).attr("type") || "").toLowerCase().split(";")[0].trim();
    if (rel.includes("alternate") && (type === "text/markdown" || type === "text/x-markdown")) mdAlternate = resolveUrl($(el).attr("href") || "", finalUrl) || "";
  });

  // Exact addresses (URL parsing already folds host case and default ports): /a declaring /a/ canonical points at
  // another URL, and search engines treat it so. Stripping the trailing slash on both sides called it
  // self-canonical.
  const canonicalised = !!canonical && !sameHref(canonical, finalUrl);
  const indexabilityStatus = noindex ? "noindex" : canonicalised ? "Canonicalised" : "";
  // Microdata and RDFa read whole (structured.ts), checked as JSON-LD is; RDFa's types join the list.
  const mdItems = microdataItems($, finalUrl), rdfa = rdfaItems($, finalUrl);
  const schemaTypes = [...new Set([...schemaTypesOf($), ...itemTypes(rdfa)])];
  const h1 = text.h1.map(clean).filter(Boolean);
  const sd = checkJsonLd(jsonLd, [...mdItems, ...rdfa], { emptyBlocks: ldSkipped.empty, oversizedBlocks: ldSkipped.oversized, base: finalUrl });
  const verdict = classifyPage({
    url: finalUrl, title, h1, metaDescription, schemaTypes, statusCode: status, contentType,
    isIndexable: !indexabilityStatus, siteHost: new URL(input.siteOrigin).hostname,
  });
  // A service page (privacy, login, HTML sitemap…), which some content checks leave out (service.ts). what the
  // markup says that the page does not show (markupVisible.ts); only pages with typed markup are read.
  const schemaMismatch = sd.nodes.length ? markupVsVisible({ nodes: sd.nodes, bodyText: text.bodyText, pageText, title, h1, links: [...internal, ...external],
    times: $("time[datetime]").map((_, el) => $(el).attr("datetime") || "").get().slice(0, 20) }) : [];
  const service = classifyService({ url: finalUrl, title, h1, hasPassword: $("input[type=password i]").length > 0, links: internal.size + external.size, words: text.wordCount });

  return {
    url: input.url,
    finalUrl,
    status,
    statusText: statusText(status),
    contentType,
    isHtml: true,
    title,
    titleLength: title.length,
    metaDescription,
    metaDescriptionLength: metaDescription.length,
    h1,
    h2: text.h2.map(clean).filter(Boolean),
    canonical,
    relNext, relPrev,
    metaRobots,
    xRobotsTag,
    indexable: !indexabilityStatus,
    indexabilityStatus,
    hreflang,
    schemaTypes,
    lang: clean($("html").attr("lang")),
    wordCount: text.wordCount,
    ...(shell ? { jsShell: true as const } : {}),
    textRatioPct: text.textRatioPct,
    // Sha1, not the 32-bit simpleHash: at 10,000 pages a 32-bit hash collides often enough to invent duplicates.
    contentHash: text.bodyText ? createHash("sha1").update(text.bodyText).digest("hex").slice(0, 16) : "",
    bodyText: text.bodyText,
    ...(() => { const sig = text.bodyText ? textSignature(text.bodyText) : undefined; return sig ? { textSig: sig } : {}; })(),
    internalOutlinks: [...internal],
    externalOutlinks: [...external],
    links,
    nofollowOutlinks,
    insecureOutlinks,
    images,
    jsonLd,
    schemaErrors: sd.errors, schemaWarnings: sd.warnings,
    ...(sd.errorsTotal ? { schemaErrorsTotal: sd.errorsTotal } : {}), ...(sd.warningsTotal ? { schemaWarningsTotal: sd.warningsTotal } : {}),
    ...(sd.parse ? { schemaParse: sd.parse } : {}),
    ...(ldSkipped.empty || ldSkipped.oversized ? { jsonLdSkipped: ldSkipped } : {}),
    ...(mdItems.length || rdfa.length ? { markup: markupBlocks(mdItems, rdfa) } : {}),
    schemaSources: [jsonLd.length ? "jsonld" : "", mdItems.length ? "microdata" : "", rdfa.length ? "rdfa" : ""].filter(Boolean),
    pageType: verdict.type,
    serviceClass: service.cls, serviceKind: service.kind, serviceReason: service.cls ? `${service.via}:${service.hit}` : "",
    allWords, chromeWords: Math.min(chromeWords, allWords), headingSkips, questionHeadings, lists, tables,
    trust: trustSignals($, text.bodyText, finalUrl),
    a11y: a11yOf($),
    hreflangBad: hreflang.map((h) => [h.lang, hreflangProblem(h.lang)] as [string, string]).filter((x) => x[1]),
    social, viewport, badLinks, ...(metaRefresh !== undefined ? { metaRefresh } : {}),
    ...(schemaMismatch.length ? { schemaMismatch } : {}), ...(mdAlternate ? { mdAlternate } : {}), landmark,
  };
}
