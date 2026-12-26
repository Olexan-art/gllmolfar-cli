// Origin: Modified: imports added, robots.txt fetch removed (discovery.ts does it), helpers exported. normalizeUrl
// keeps path/query case (0.4).
import * as cheerio from "cheerio";
import { CRAWLER_UA } from "../ua.js";
import { assertAllowedUrl } from "../zone.js";
import { isSameSite } from "./sameSite.js";
import type { CrawlResult, RedirectHop } from "./types.js";
import { countWords } from "../words.js";

// ─── Helpers ────────────────────────────────────────────────────────────────

export function normalizeUrl(url: string): string {
  try {
    const u = new URL(url);
    u.hash = "";
    let normalized = u.href;
    if (normalized.endsWith("/") && u.pathname !== "/") {
      normalized = normalized.slice(0, -1);
    }
    // Scheme and host are already lower-case after URL parsing. Path and query keep their case: /Docs and /docs
    // are different pages on case-sensitive servers.
    return normalized;
  } catch {
    return url;
  }
}

export function resolveUrl(href: string, base: string): string {
  try {
    return new URL(href, base).href;
  } catch {
    return href;
  }
}

/*
 * Same-site comparison, defined in./sameSite so it can be tested without loading the crawler (which opens a
 * database connection on import). The www prefix is ignored; a subdomain is still a different site.
 */
export function isSameDomain(url1: string, url2: string): boolean {
  return isSameSite(url1, url2);
}

export function stripHtml(html: string): string {
  return html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
}

export function simpleHash(text: string): string {
  let hash = 0;
  for (let i = 0; i < text.length; i++) {
    const char = text.charCodeAt(i);
    hash = ((hash << 5) - hash) + char;
    hash |= 0;
  }
  return Math.abs(hash).toString(36);
}

export function computeFingerprint(text: string, windowSize: number = 5): string {
  const words = text.split(/\s+/).filter(w => w.length > 0);
  if (words.length <= windowSize) return simpleHash(text);
  const shingles: string[] = [];
  for (let i = 0; i <= words.length - windowSize; i++) {
    shingles.push(words.slice(i, i + windowSize).join(" "));
  }
  return simpleHash(shingles.join(" "));
}

export function calculateReadability(text: string): number {
  const sentences = text.split(/[.!?]+/).filter(s => s.trim().length > 0);
  const words = text.split(/\s+/).filter(w => w.length > 0);
  const syllableCount = words.reduce((sum, word) => {
    const w = word.toLowerCase().replace(/[^a-z]/g, "");
    let s = 0;
    const vowels = w.match(/[aeiouy]+/g);
    s = vowels ? vowels.length : 1;
    if (w.endsWith("e")) s--;
    return sum + Math.max(1, s);
  }, 0);

  if (sentences.length === 0 || words.length === 0) return 0;

  const score = 206.835 - 1.015 * (words.length / sentences.length) - 84.6 * (syllableCount / words.length);
  return Math.max(0, Math.min(100, Math.round(score)));
}

export function extractKeywords(text: string, topN: number = 10): { word: string; count: number; density: number }[] {
  const stopWords = new Set([
    "the", "a", "an", "and", "or", "but", "in", "on", "at", "to", "for", "of",
    "with", "by", "from", "is", "it", "that", "this", "was", "are", "be", "has",
    "had", "have", "will", "would", "can", "could", "should", "may", "might",
    "not", "no", "do", "does", "did", "as", "if", "then", "than", "too", "very",
    "just", "about", "up", "out", "so", "what", "which", "who", "whom", "how",
    "all", "each", "every", "both", "few", "more", "most", "other", "some",
    "such", "only", "own", "same", "its", "your", "my", "his", "her", "our",
    "their", "being", "been", "there", "here", "where", "when", "why", "into",
    "over", "also", "after", "before", "between", "through", "during", "under",
    "again", "further", "once", "because", "while", "until", "these", "those",
    "am", "im", "dont", "you", "we", "he", "she", "they", "me", "him", "us",
    "them", "get", "got", "make", "made", "go", "going", "see", "know", "take",
    // UA common function words
    "та", "і", "й", "або", "але", "що", "як", "на", "в", "у", "з", "із", "до",
    "для", "про", "від", "це", "не", "так", "ми", "ви", "вони", "він", "вона",
    "я", "ти", "наш", "ваш", "їх", "його", "її", "був", "була", "було", "були",
  ]);

  // Visible prose only — never raw markup / JS identifiers
  const words = text
    .toLowerCase()
    .replace(/https?:\/\/\S+/gi, " ")
    .replace(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi, " ")
    .replace(/[^a-zа-яёіїєґ0-9\s'-]/gi, " ")
    .split(/\s+/)
    .map((w) => w.replace(/^['-]+|['-]+$/g, ""))
    .filter((w) => {
      if (w.length < 3 || w.length > 32) return false;
      if (stopWords.has(w)) return false;
      if (/^\d+$/.test(w)) return false;
      if (/^[0-9a-f]{8,}$/i.test(w)) return false;
      if (/[_$]/.test(w)) return false;
      if (/(px|em|rem|vh|vw|rgba?|hsla?)$/i.test(w)) return false;
      if (
        /^(function|var|const|let|return|class|import|export|null|undefined|true|false|typeof|async|await|window|document|console)$/i.test(
          w
        )
      ) {
        return false;
      }
      return /[a-zа-яёіїєґ]/i.test(w);
    });

  const total = words.length;
  const freq = new Map<string, number>();
  for (const w of words) {
    freq.set(w, (freq.get(w) || 0) + 1);
  }
  return Array.from(freq.entries())
    .map(([word, count]) => ({
      word,
      count,
      density: total > 0 ? Math.round((count / total) * 10000) / 100 : 0,
    }))
    .sort((a, b) => b.count - a.count)
    .slice(0, topN);
}

/**
 * Elements nobody sees: not rendered, or rendered for no reader. Split from the furniture list below because
 * headings are read between the two passes. A heading nobody can see is not part of the outline — an `aria-hidden`
 * or `[hidden]` h2 still counted, and because the chunker splits the body at every h2 it finds, a hidden one cut
 * the page into a section that did not exist. A heading in the page's own banner, on the other hand, is seen by
 * everybody, so the h1 is read after this pass and before the next one. An inline `display:none` is deliberately
 * not on it, though it is the one piece of CSS readable without a stylesheet: Wikipedia hides the accessible
 * MathML of every formula that way, and dropping it turned "Let N be the number of parameters" into "Let be the
 * number of parameters".
 */
const NON_RENDERED = [
  "script",
  "style",
  "noscript",
  "template",
  "svg",
  "canvas",
  "iframe",
  "object",
  "embed",
  "link",
  "meta",
  "head",
  "[hidden]",
  "[aria-hidden='true']",
];

/**
 * The page's furniture: rendered, and not what the page is about. `header` is not on it. It was, and it removed
 * every `<header>` on the page — including the one an article opens with, which is where a page keeps its h1 and
 * its lede. Our own tool pages lost their first paragraph to it. Page-level headers are judged one by one below
 * instead.
 */
const CHROME = [
  "nav",
  "footer",
  "aside",
  "form",
  "button",
  "select",
  "textarea",
  "input",
  ".cookie",
  ".cookies",
  "#cookie",
  ".cookie-banner",
  ".cookie-consent",
  "[class*='cookie']",
  "[id*='cookie']",
  "[class*='newsletter']",
  "[class*='popup']",
  "[class*='modal']",
  "[role='navigation']",
  "[role='banner']",
  "[role='contentinfo']",
  "[role='complementary']",
];

/**
 * What a removed element leaves behind: a mark, resolved to a space or to nothing at the end. Removing an element
 * closed the gap it sat in. `volatility<span aria-hidden>·</span><a>Read` lost the dot and came out as
 * "volatilityRead" — the separator was the only thing between the two words, and it was the thing removed. A plain
 * space instead would put one before every full stop that follows an icon. The mark becomes a space between two
 * words and nothing beside whitespace or punctuation. A private-use character, so no page can contain it
 * legitimately.
 */
const BOUNDARY = "\uE000";

function resolveBoundaries(text: string): string {
  return text
    .replace(/\uE000+(?=[\s.,;:!?)\]}%»”’…]|$)/g, "")
    .replace(/(^|[\s(\[{«“‘])\uE000+/g, "$1")
    .replace(/\uE000+/g, " ");
}

/** A heading as one line: every boundary a space, every run of whitespace one. */
function headingText(raw: string): string {
  return resolveBoundaries(raw).replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim();
}

/** The nearest sibling that is not a comment. React writes `<!-- -->` between fragments. */
function siblingOf(node: any, side: "prev" | "next"): any {
  let current = node?.[side];
  while (current && current.type === "comment") current = current[side];
  return current ?? null;
}

/** Whether a text node ends (or starts) on something that could be half of a fused word. */
function opensGap(data: string, side: "start" | "end"): boolean {
  const char = side === "end" ? data.slice(-1) : data.charAt(0);
  return Boolean(char) && !/\s/.test(char) && char !== BOUNDARY;
}

/**
 * Whether a text node and an element meet in the middle of what a reader sees as two words. Only two shapes,
 * because the rule this has to keep — `Get<span>Loop</span>Loop` is one word, and a brand written that way is
 * common — means a boundary with letters on both sides cannot simply be called a space: - **punctuation that ends
 * a phrase** followed by a capital: "Why marked?Unchecked", "(optional)Before". A capital, because code writes the
 * same shapes in lower case — `<code>util.promisify()</code>ed`, `std::<b>vector</b>` — and those are one word. A
 * full stop counts only after a letter, so `3.<b>14</b>` stays as it is; - **a phrase meeting a capital**: one
 * side is the element and holds a phrase of its own (it has a space in it), the boundary runs from a letter into a
 * capital. That is "Vectorscope<span>Paste a URL…</span>" and "<span>AI answer volatility</span>Read" — two blocks
 * laid out by CSS. A single-word element is never split off this way, which is what keeps the brand whole.
 */
function gluedBoundary(left: string, right: string, elementText: string): boolean {
  const l = left.slice(-1);
  const r = right.charAt(0);
  if (!l || !r || /\s/.test(l) || /\s/.test(r) || l === BOUNDARY || r === BOUNDARY) return false;
  if (/[?!:;)\]»”]/.test(l) && /\p{Lu}/u.test(r)) return true;
  if (l === "." && /\p{L}/u.test(left.slice(-2, -1)) && /\p{Lu}/u.test(r)) return true;
  const phrase = /\S\s+\S/.test(resolveBoundaries(elementText).trim());
  return phrase && /\p{L}/u.test(l) && /\p{Lu}/u.test(r);
}

/**
 * Something that watches what the extractor removes, and only watches. The Vectorscope's loss measurement
 * (`publicLens/losses.ts`) runs the extractor a second time with one of these attached, to say where a page's text
 * went: which element the cleaner took, under which rule, and what was left outside the main region. Every hook is
 * guarded, so with no observer `extractVisiblePageText` does exactly what it did before — the same hooks the skill
 * added in 2.102 (`extract.mjs`), held to it by the parity test in `pageLosses.test.ts`. An observer must not
 * change the document: it may call `.text()`, read attributes and walk parents, and nothing else.
 */
export interface ExtractObserver {
  /** Called before a pass replaces `selection`; `step` is the pass, or the header's own rule. */
  removing(
    $: cheerio.CheerioAPI,
    selection: cheerio.Cheerio<any>,
    step: "non_rendered" | "chrome" | "banner_role" | "header_chrome"
  ): void;
  /** A kept header, before it is replaced by `keptHtml` (its headings and paragraphs). */
  headerTrimmed($: cheerio.CheerioAPI, header: cheerio.Cheerio<any>, keptHtml: string): void;
  /** The main region was chosen; everything in the body outside `best` is left out. */
  mainRegion($: cheerio.CheerioAPI, best: unknown): void;
}

/**
 * Extract text the way search bots / LMs primarily "see" content: strip scripts, styles, noscript, SVG, chrome
 * (nav/footer/aside, page banners), then take main/article body prose. Falls back to cleaned body. The h1 and h2
 * come back with it, read from the same cleaned document, because the chunker matches body lines against h2 text:
 * a heading read off the raw markup is a different string from the line it heads whenever the two passes disagree
 * — "VoicescopeFrom a keyword" against "Voicescope From a keyword" — and a hidden h2 matched a line nobody can
 * see. The h1 is read before the furniture goes, so a page that titles itself in its banner still has an h1; the
 * h2 after, so the count is the outline the split actually follows.
 */
/**
 * React's streamed HTML, put where the browser puts it. The text is in the response; a crawler that reads HTML has
 * it. Only this exact pattern is moved: a hidden div whose id is "S:" and a number. Any other [hidden] element is
 * still what nobody sees. Returns how many segments were moved.
 */
export function inlineStreamedSegments($: ReturnType<typeof cheerio.load>): number {
  let moved = 0;
  $('div[hidden][id^="S:"]').each((_, el) => {
    const id = String($(el).attr("id") || "").slice(2);
    if (!/^\d+$/.test(id)) return;
    const content = $(el).html() ?? "";
    const tpl = $(`template[id="B:${id}"]`).first();
    if (tpl.length) {
      // The fallback between the placeholder and its closing <!--/$--> is what the browser removes.
      let n = (tpl[0] as unknown as { next: any }).next;
      while (n && !(n.type === "comment" && String(n.data || "").trim().startsWith("/$"))) { const next = n.next; $(n).remove(); n = next; }
      tpl.replaceWith(content);
    } else $(el).before(content);
    $(el).remove();
    moved++;
  });
  return moved;
}

export function extractVisiblePageText(
  $: ReturnType<typeof cheerio.load>,
  observer: ExtractObserver | null = null
): {
  bodyText: string;
  wordCount: number;
  textBytes: number;
  codeBytes: number;
  htmlBytes: number;
  textRatioPct: number;
  codeRatioPct: number;
  h1: string[];
  h2: string[];
} {
  const htmlSource = $.root().html() || "";
  const htmlBytes = Buffer.byteLength(htmlSource, "utf-8");

  const $clone = cheerio.load(htmlSource);
  inlineStreamedSegments($clone); // A caller that did not already

  // What nobody sees goes first, leaving a boundary where it stood.
  if (observer) observer.removing($clone, $clone(NON_RENDERED.join(", ")), "non_rendered");
  $clone(NON_RENDERED.join(", ")).replaceWith(BOUNDARY);

  /*
   * Prefer a main content region — but only when it really is one. So: the largest matching region rather than the
   * first, and a share test under it. A "main region" holding two per cent of the page's words is not the main
   * region, whatever its tag says, and the body is the better answer.
   */
  /*
   * A block boundary is a word boundary, and cheerio does not think so. `.text()` concatenates descendant text
   * nodes with nothing between them, so `<h2>How it is used</h2><p>In AI search…` came out as "How it is usedIn AI
   * search" — one invented word at every heading and every paragraph, on every page this reads. A newline after
   * each block element costs nothing and is collapsed to a single space below with the rest of the whitespace.
   */
  const BLOCKS =
    "h1, h2, h3, h4, h5, h6, p, li, tr, td, th, div, section, article, blockquote, pre, figcaption, dd, dt, summary, details, br, hr";
  $clone(BLOCKS).after(String.fromCharCode(10));

  /*
   * And an element boundary with nothing at it is a word boundary too. The block pass above fixed headings and
   * paragraphs and left the other half of the same fault standing: two sibling elements with no whitespace between
   * them. Found by running our own note through the Vectorscope, where the bar chart beside its table is <span>W-9
   * guide, Tipalti</span><span class="bar"></span><span>23</span> and came out as "W-9 guide, Tipalti23" — six
   * invented words in one figure. The meta row of the same page produced "Notesproduct9 min19 August 2026". This
   * is not our markup being unusual: a row of chips, a stat strip, a chart, a breadcrumb and a div-built table are
   * all adjacent inline elements laid out by CSS, and every one of them fuses. Only where the neighbour is an
   * element: `GetLoop<span>Loop</span>` has a text node before the span and is left alone, which is what keeps a
   * name that is deliberately one word one word. A comment between two elements is not a neighbour — React writes
   * `<!-- -->` between fragments, and it hid the boundary from this rule. A text node meeting an element is the
   * case that rule could not see, and the one our own pages tripped: "VoicescopeFrom a keyword", "Why
   * marked?Unchecked claims". It is judged by `gluedBoundary`, narrowly, for the reason given there. The trade is
   * explicit. Two adjacent tags that a browser really would run together gain a space they should not have. That
   * costs a reader nothing and an embedder almost nothing, whereas a fused token is a word that exists in no
   * vocabulary and in no query. A space too many beats a word that never existed.
   */
  $clone("*").each((_, element) => {
    const node = element as unknown as { type?: string; data?: string };
    let text: string | null = null;
    const ownText = () => (text ??= $clone(element).text());
    const previous = siblingOf(node, "prev");
    if (previous && previous.type === "tag") {
      $clone(element).before(" ");
    } else if (previous && previous.type === "text" && opensGap(previous.data || "", "end")) {
      if (gluedBoundary(previous.data || "", ownText(), ownText())) $clone(element).before(" ");
    }
    const following = siblingOf(node, "next");
    if (following && following.type === "text" && opensGap(following.data || "", "start")) {
      if (gluedBoundary(ownText(), following.data || "", ownText())) $clone(element).after(" ");
    }
  });

  const h1 = $clone("h1")
    .map((_, el) => headingText($clone(el).text()))
    .get()
    .filter(Boolean);

  /*
   * A page-level `<header>` is the site's banner; a `<header>` inside the content is the content's own opening,
   * and it stays. Scoped is what the HTML spec means by it: inside main, article, section, aside or nav. One more
   * case is kept because our own Vectorscope page is built that way: a header outside any of those that holds the
   * page's h1 and no navigation is the page's title block, not the site's — a site banner carries the navigation,
   * and the h1 of a page that titles itself in the banner is still read above. A header that is neither goes. What
   * a kept header keeps is its headings and its paragraphs — the title and the lede, which is what was being lost.
   * The rest of a header is controls: Kept whole, those became passages; dropped whole, the lede went with them.
   */
  $clone("header").each((_, element) => {
    const header = $clone(element);
    if (!header.parent().length) return;
    const scoped =
      header.parents("main, article, section, aside, nav, [role='main'], [role='article'], [role='region']").length > 0;
    const titleBlock = header.find("h1").length > 0 && header.find("nav, [role='navigation']").length === 0;
    const banner = (header.attr("role") || "").trim().toLowerCase() === "banner";
    if (banner || (!scoped && !titleBlock)) {
      if (observer) observer.removing($clone, header, banner ? "banner_role" : "header_chrome");
      header.replaceWith(BOUNDARY);
      return;
    }
    const PROSE = "h1, h2, h3, h4, h5, h6, p";
    const kept = header
      .find(PROSE)
      .filter((_, node) => {
        const between = $clone(node).parentsUntil(header);
        return between.filter(PROSE).length === 0 && between.filter(CHROME.join(", ")).length === 0;
      })
      .toArray()
      .map((node) => `${$clone.html(node)}\n`)
      .join("");
    if (observer) observer.headerTrimmed($clone, header, kept);
    header.replaceWith(`${BOUNDARY}${kept}${BOUNDARY}`);
  });

  if (observer) observer.removing($clone, $clone(CHROME.join(", ")), "chrome");
  $clone(CHROME.join(", ")).replaceWith(BOUNDARY);

  const h2 = $clone("h2")
    .map((_, el) => headingText($clone(el).text()))
    .get()
    .filter(Boolean);

  const mainSel =
    "main, article, [role='main'], .content, .post, .entry-content, .article-body, #content, #main";
  const bodyRaw = $clone("body").text() || $clone.root().text() || "";

  let rawText = bodyRaw;
  const regions = $clone(mainSel).toArray();
  if (regions.length) {
    let best = "";
    let bestElement: unknown = null;
    for (const element of regions) {
      const text = $clone(element).text() || "";
      if (text.length > best.length) {
        best = text;
        bestElement = element;
      }
    }
    // A quarter: high enough to reject a teaser card, low enough to keep a genuine article on a page carrying a
    // large navigation and footer.
    if (best.length >= bodyRaw.length * 0.25) {
      rawText = best;
      if (observer) observer.mainRegion($clone, bestElement);
    }
  }

  const bodyText = resolveBoundaries(rawText)
    .replace(/\u00a0/g, " ")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n[ \t]+/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/[ \t]{2,}/g, " ")
    .trim();

  const textBytes = Buffer.byteLength(bodyText, "utf-8");
  // Code/markup = everything that is not visible prose (HTML tags, JS, CSS, chrome)
  const codeBytes = Math.max(0, htmlBytes - textBytes);
  const textRatioPct =
    htmlBytes > 0 ? Math.round((textBytes / htmlBytes) * 1000) / 10 : 0;
  const codeRatioPct =
    htmlBytes > 0 ? Math.round((codeBytes / htmlBytes) * 1000) / 10 : 0;
  // By whitespace, as before, except runs of CJK and Thai-family letters (words.ts).
  const wordCount = countWords(bodyText, "space");

  return {
    bodyText,
    wordCount,
    textBytes,
    codeBytes,
    htmlBytes,
    textRatioPct,
    codeRatioPct,
    h1,
    h2,
  };
}

// ─── Redirect Chain Following ───────────────────────────────────────────────

export async function followRedirects(
  url: string,
  maxHops: number = 10,
  abortSignal?: AbortSignal
): Promise<{ chain: RedirectHop[]; finalResponse: Response; finalHtml: string }> {
  const chain: RedirectHop[] = [];
  let currentUrl = url;
  let response: Response | null = null;

  for (let i = 0; i < maxHops; i++) {
    assertAllowedUrl(currentUrl); // ../zone.ts, every hop
    const res = await fetch(currentUrl, {
      headers: { "User-Agent": CRAWLER_UA },
      redirect: "manual",
      signal: AbortSignal.any([AbortSignal.timeout(10000), ...(abortSignal ? [abortSignal] : [])]),
    });

    const redirectType = res.status >= 300 && res.status < 400
      ? (res.headers.get("x-powered-by")?.includes("Express") ? "server" : "server")
      : undefined;

    let metaRefresh = false;
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get("location");
      if (!location) break;

      chain.push({
        url: currentUrl,
        statusCode: res.status,
        redirectType: res.status === 301 ? "301" : res.status === 302 ? "302" : res.status === 307 ? "307" : res.status === 308 ? "308" : String(res.status),
      });
      currentUrl = resolveUrl(location, currentUrl);
    } else {
      if (chain.length > 0) {
        chain.push({ url: currentUrl, statusCode: res.status });
      }
      response = res;
      break;
    }
  }

  if (!response) {
    assertAllowedUrl(currentUrl);
    response = await fetch(currentUrl, {
      headers: { "User-Agent": CRAWLER_UA },
      signal: AbortSignal.any([AbortSignal.timeout(10000), ...(abortSignal ? [abortSignal] : [])]),
    });
  }

  const html = await response!.text();

  // Check for meta refresh redirect in the final page
  const $ = cheerio.load(html);
  const metaRefresh = $('meta[http-equiv="refresh"]').attr("content") || "";
  if (metaRefresh) {
    const match = metaRefresh.match(/url\s*=\s*(.+)/i);
    if (match) {
      chain.push({ url: currentUrl, statusCode: response!.status, redirectType: "meta-refresh" });
    }
  }

  return { chain, finalResponse: response!, finalHtml: html };
}

// ─── PageRank ───────────────────────────────────────────────────────────────

export function calculatePageRank(
  pages: CrawlResult[],
  damping: number = 0.85,
  iterations: number = 20
): Map<string, number> {
  const n = pages.length;
  if (n === 0) return new Map();

  /*
   * Both sides of the lookup are normalised. The index was built from the raw URL and searched with a normalised
   * one, so any page whose stored address differed by a trailing slash or a capital letter never matched its own
   * inbound links: those edges were silently dropped and its PageRank came out at the floor. On a site with clean
   * lowercase URLs it happened to work, which is why it survived.
   */
  const urlIndex = new Map<string, number>();
  pages.forEach((page, i) => urlIndex.set(normalizeUrl(page.url), i));

  const ranks = new Array(n).fill(1 / n);
  const outDegree = new Array(n).fill(0);
  const inLinks: number[][] = Array.from({ length: n }, () => []);

  for (const page of pages) {
    const i = urlIndex.get(normalizeUrl(page.url))!;
    for (const outlink of page.internalOutlinks) {
      const j = urlIndex.get(normalizeUrl(outlink));
      if (j !== undefined && j !== i) {
        outDegree[i]++;
        inLinks[j].push(i);
      }
    }
  }

  for (let iter = 0; iter < iterations; iter++) {
    const newRanks = new Array(n).fill((1 - damping) / n);
    for (let j = 0; j < n; j++) {
      for (const i of inLinks[j]) {
        if (outDegree[i] > 0) {
          newRanks[j] += damping * (ranks[i] / outDegree[i]);
        }
      }
    }
    for (let i = 0; i < n; i++) {
      ranks[i] = newRanks[i];
    }
  }

  // Keyed the same way it was indexed, so a consumer normalising its lookup finds the value — the mismatch here is
  // what dropped ranks before.
  const result = new Map<string, number>();
  pages.forEach((page, i) => result.set(normalizeUrl(page.url), ranks[i]));
  return result;
}

// ─── Crawl Issue Helpers ────────────────────────────────────────────────────

