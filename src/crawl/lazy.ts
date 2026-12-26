/**
 * Images that appear only after scrolling. A rendered page is scrolled to the bottom in steps after its DOM has
 * been read (the reading itself is unchanged: Googlebot renders with a tall viewport and does not scroll), and the
 * <img> addresses that exist only after the scroll are recorded. - Native lazy loading (<img loading="lazy"
 * src=…>) is fine: the element and its address are in the HTML from the start, so it is never in `added`. It is
 * counted (`native`) and not flagged. - An image whose address JavaScript writes in only when it scrolls into view
 * (data-src swapped by a script, an IntersectionObserver that creates the element) is invisible to a crawler that
 * does not scroll. It is flagged unless the served HTML carries a fallback: the address in the HTML as served (a
 * <noscript><img>, a src or srcset). - The crawl pool does not download images (render.ts blocks them): DOM
 * presence is what is measured, not pixels. The scroll is bounded: at most LAZY_MAX_STEPS screens and LAZY_MAX_MS,
 * so an endless feed cannot hold a crawl.
 */
import * as cheerio from "./vendor/cheerio.js";

export const LAZY_MAX_STEPS = 30;
export const LAZY_MAX_MS = 3000;
export const LAZY_STEP_WAIT_MS = 120;
/** After the last step, for the page's own handlers to write their addresses. */
export const LAZY_SETTLE_MS = 250;
/** Examples kept per page. */
export const LAZY_EXAMPLES = 5;

/** What the scroll found, as the render pool reports it. */
export interface LazyScan {
  /** <img loading="lazy"> elements before the scroll. */
  native: number;
  /** Image addresses present only after the scroll (absolute, up to 200). */
  added: string[];
  /** Screens scrolled. */
  steps: number;
}

/** On the page record: images that appear only after scrolling and have no fallback in the served HTML. */
export interface LazyImages {
  /** How many. */
  scroll: number;
  /** Native loading="lazy" images (not a problem; for the record). */
  native: number;
  /** The first few addresses. */
  ex: string[];
}

export type RenderResult = string | { html: string; lazy?: LazyScan | null };

/* The three scripts the render pool runs in the page, after the DOM has been read. */
const PICK_JS = `() => {
    const s = new Set();
    for (const i of document.images) {
      let u = i.currentSrc || i.src || "";
      if (!u) { const ss = (i.getAttribute("srcset") || "").trim().split(/\\s+/)[0]; if (ss) { try { u = new URL(ss, location.href).href; } catch (e) { u = ""; } } }
      if (u && !/^(data|blob|about):/i.test(u)) s.add(u);
    }
    return s;
  }`;
/** Before the scroll: the image addresses there are, and the native lazy images. Returns true. */
export const LAZY_BEFORE_JS = `(() => {
  const pick = ${PICK_JS};
  let native = 0;
  for (const i of document.images) if ((i.getAttribute("loading") || "").toLowerCase() === "lazy") native++;
  window.__gllLazy = { before: [...pick()], native };
  return true;
})()`;
/** One screen down; true when the page was already at its bottom (nothing scrolled). */
export const LAZY_STEP_JS = `(() => {
  const root = document.scrollingElement || document.documentElement, vh = Math.max(200, window.innerHeight || 900);
  if (root.scrollTop + vh >= root.scrollHeight - 2) return true;
  window.scrollBy(0, vh);
  return false;
})()`;
/** After the scroll: what is new, and back to the top. Returns { native, added }. */
export const LAZY_AFTER_JS = `(() => {
  const pick = ${PICK_JS};
  const st = window.__gllLazy || { before: [], native: 0 }, before = new Set(st.before);
  const added = [...pick()].filter((u) => !before.has(u));
  window.scrollTo(0, 0);
  return { native: st.native, added: added.slice(0, 200) };
})()`;

/**
 * Image addresses a crawler that does not run scripts can read in the served HTML: src and srcset of <img> and
 * <source>, and the same inside <noscript> (parsed as text when scripting is on, so read by pattern). data-src and
 * other script-only attributes do not count: a crawler does not read them.
 */
export function servedImageUrls(html: string, pageUrl: string): Set<string> {
  const out = new Set<string>();
  const add = (v: string | undefined) => { const t = (v || "").trim(); if (!t || /^data:/i.test(t)) return; try { out.add(new URL(t, pageUrl).href); } catch { } };
  const addSet = (v: string | undefined) => { for (const part of (v || "").split(",")) add(part.trim().split(/\s+/)[0]); };
  const $ = cheerio.load(html);
  $("img[src]").each((_, el) => add($(el).attr("src")));
  $("img[srcset], source[srcset]").each((_, el) => addSet($(el).attr("srcset")));
  $("noscript").each((_, el) => {
    const inner = $(el).text() || $(el).html() || "";
    for (const m of inner.matchAll(/\s(src|srcset)\s*=\s*("([^"]*)"|'([^']*)')/gi)) {
      const v = (m[3] ?? m[4] ?? "").replace(/&amp;/g, "&");
      if (m[1].toLowerCase() === "srcset") addSet(v); else add(v);
    }
  });
  return out;
}

/** The scroll's findings as a record field: added images without a fallback in the served HTML. */
export function lazyImagesOf(scan: LazyScan | null | undefined, servedHtml: string | null, pageUrl: string): LazyImages | undefined {
  if (!scan || !Array.isArray(scan.added)) return undefined;
  const served = servedHtml ? servedImageUrls(servedHtml, pageUrl) : new Set<string>();
  const hidden = scan.added.filter((u) => typeof u === "string" && !served.has(u));
  return { scroll: hidden.length, native: Math.max(0, Number(scan.native) || 0), ex: hidden.slice(0, LAZY_EXAMPLES) };
}

/** The HTML of a render result, whichever form it came in. */
export const renderHtml = (r: RenderResult | null | undefined): string | null => (r == null ? null : typeof r === "string" ? r : r.html || null);
/** The scroll's findings of a render result, when it carries them. */
export const renderLazy = (r: RenderResult | null | undefined): LazyScan | null => (r && typeof r === "object" && r.lazy ? r.lazy : null);
