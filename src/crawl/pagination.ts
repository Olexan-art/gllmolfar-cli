import { withoutTracking } from "./tracking.js";

/**
 * Pages of one paginated list (?page=2, /page/3) share most of their text by design. Google itself has changed its
 * advice on how to mark them up, so they are not cannibalization: they are left out of the pairs and shown as
 * information instead.
 */
export const PAGE_PARAM_RE = /[?&](?:page|p|pg|paged|pagina|strona|seite|sayfa|offset)=(\d{1,5})\b/i;
export const PAGE_PATH_RE = /\/(?:page|p|seite|pagina|strona|storinka)\/(\d{1,5})\/?(?:$|[?#])/i;

/** The page number a URL carries, or 0. */
export function pageNumber(url: string): number {
  const m = PAGE_PARAM_RE.exec(url) || PAGE_PATH_RE.exec(url);
  return m ? parseInt(m[1], 10) : 0;
}

/** The list a page belongs to: the URL without its page number or tracking parameters. */
export function pageSeries(url: string): string {
  const u = withoutTracking(url);
  try {
    const x = new URL(u);
    for (const k of [...x.searchParams.keys()]) if (/^(?:page|p|pg|paged|pagina|strona|seite|sayfa|offset)$/i.test(k) && /^\d{1,5}$/.test(x.searchParams.get(k) || "")) x.searchParams.delete(k);
    x.pathname = x.pathname.replace(/\/(?:page|p|seite|pagina|strona|storinka)\/\d{1,5}\/?$/i, "/");
    if (x.pathname.length > 1) x.pathname = x.pathname.replace(/\/$/, "");
    return x.href;
  } catch {
    return u;
  }
}

/** Two pages of the same paginated list (at least one of them past page 1). */
export function samePageSeries(a: string, b: string): boolean {
  return (pageNumber(a) > 0 || pageNumber(b) > 0) && pageSeries(a) === pageSeries(b);
}

/**
 * Page 2 or later of a list, read strictly — the embeddings skip these. Unlike `pageNumber`, a bare `p` (WordPress
 * uses ?p=123 for posts, shops use /p/123 for products) and `offset` do not count: a post or a product wrongly
 * skipped is lost from the topics, a list page wrongly kept only costs a few seconds of the model.
 */
const LATER_PARAM_RE = /[?&](?:page|pg|paged|pagina|strona|seite|sayfa)=(\d{1,5})(?:[&#]|$)/i;
const LATER_PATH_RE = /\/(?:page|seite|pagina|strona|storinka)\/(\d{1,5})\/?(?:$|[?#])/i;
export function isLaterPage(url: string): boolean {
  const m = LATER_PARAM_RE.exec(url) || LATER_PATH_RE.exec(url);
  return !!m && parseInt(m[1], 10) >= 2;
}
