/**
 * What is not a page a reader could open. `sitemap.ts` states the principle for one case — crawler metadata must
 * never become a result, a graph node or corpus content by accident — and the same test was missing for every
 * other kind of file a site serves. The crawler fetched whatever a link pointed at, ran it through cheerio, and
 * stored it if the bytes were non-empty: On production 760 of 10,429 crawled pages were sitemap or XML URLs, and
 * 636 of them filled every chunk slot a real page could have used. Three consequences, and only the first is
 * obvious. It costs embedding spend on bytes nobody wrote for a reader. It puts chunks into the index that match
 * weakly against everything — a sitemap is a bag of URLs, which is the worst possible neighbour in a similarity
 * search. And it hides real truncation: a page at the chunk cap looks the same whether it is a long article or a
 * feed. So one predicate, exported from one module, applied at every ingress: the frontier, link discovery,
 * sitemap discovery, the corpus write, and the indexer's own last check. A second copy of this list is how two of
 * those would come to disagree about what a page is.
 */

import { isSitemapResourceUrl } from "./sitemap.js";
import { isCdnServiceUrl } from "../serviceUrl.js";

/**
 * Extensions that are never a readable page. Grouped by what they are rather than alphabetically, because the next
 * person to extend this needs to see which group their case belongs to. `pageType.ts` reads the same constant for
 * its `machine` scope, so a URL labelled machine and a URL refused by the crawler can never be two different sets.
 */
export const MACHINE_SUFFIX = new RegExp(
  "\\.(?:" +
    [
      // Feeds and structured data
      "xml", "xsl", "xslt", "rss", "atom", "json", "jsonld", "csv", "tsv", "yaml", "yml",
      // Plain text and archives
      "txt", "md", "log", "gz", "zip", "tar", "rar", "7z", "bz2",
      // Documents — worth reading one day, worthless as raw bytes today
      "pdf", "docx?", "xlsx?", "pptx?", "rtf", "odt", "ods", "odp", "epub",
      // Code and build output
      "js", "mjs", "cjs", "css", "map", "wasm",
      // Images, fonts, media
      "svg", "ico", "png", "jpe?g", "gif", "webp", "avif", "bmp", "tiff?",
      "woff2?", "ttf", "otf", "eot",
      "mp4", "webm", "mov", "avi", "mp3", "wav", "ogg", "flac",
    ].join("|") +
    ")$",
  "i"
);

/**
 * Machine files served without an extension. The same hole `isSitemapResourceUrl` already covers for `/sitemap`:
 * plenty of CMSs serve a feed from a bare path. `atom` is deliberately absent — it is a product name often enough
 * that refusing `/atom` would cost a real page, and a genuine Atom feed almost always carries the extension.
 */
const MACHINE_BARE_NAMES = new Set(["rss", "feed", "feeds", "rss.xml", "atom.xml"]);

/** A URL whose extension — or bare name — says it is a file rather than a page. */
export function isMachineUrl(value: string): boolean {
  let path: string;
  try {
    path = new URL(value).pathname.toLowerCase().replace(/\/+$/, "");
  } catch {
    // An unparseable URL is judged on its path alone, minus any query string.
    path = String(value).split(/[?#]/)[0].toLowerCase().replace(/\/+$/, "");
  }
  if (MACHINE_SUFFIX.test(path)) return true;
  return MACHINE_BARE_NAMES.has(path.split("/").pop() || "");
}

/**
 * Whether a response announced itself as a page. The one check three surfaces already made by hand, each with its
 * own spelling. `application/xhtml+xml` counts: it is served by real sites and parses as HTML.
 */
export function isHtmlContentType(value: string | null | undefined): boolean {
  return /text\/html|application\/xhtml\+xml/i.test(String(value || ""));
}

/**
 * Whether a URL may enter the crawl at all. Sitemaps and machine files, in one test, so an ingress cannot
 * accidentally enforce half of the rule. Judged on the URL alone — no fetch has happened yet, which is the point:
 * the cheapest refusal is the one made before the socket.
 */
export function isCorpusCandidateUrl(value: string): boolean {
  return !isSitemapResourceUrl(value) && !isMachineUrl(value) && !isCdnServiceUrl(value);
}
