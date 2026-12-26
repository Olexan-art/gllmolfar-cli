import { siteHost } from "./lib/sameSite.js";
/**
 * The block of the live site map an address belongs to. A page inside a folder belongs to that folder ("/blog/a"
 * -> "/blog"), a language folder in front is stepped over ("/uk/blog/a" -> "/blog"), and a page at the top
 * ("/about", "/uk") belongs to "/", or a flat site would be a thousand blocks of one page.
 */
export function mapSection(url: string): string {
  const s = url.indexOf("//"), from = s < 0 ? 0 : s + 2;
  let end = url.length;
  for (const ch of ["?", "#"]) { const i = url.indexOf(ch, from); if (i >= 0 && i < end) end = i; }
  const a = url.indexOf("/", from);
  if (a < 0 || a >= end) return "/";
  const p = url.slice(a, end).split("/", 5).filter(Boolean);
  if (p.length > 1 && /^[a-z]{2}(?:[-_][a-z]{2})?$/i.test(p[0]!)) p.shift();
  return p.length > 1 ? "/" + p[0] : "/";
}

/** The same for a crawl of several hosts: a page of another host than the main one belongs to that host. */
export function hostSection(url: string, main: string): string {
  const h = main ? siteHost(url) : null;
  return h && h !== main ? h : mapSection(url);
}

/** How many addresses wait in each block, the largest first; past `max` blocks the rest is summed under "". */
export function sectionCounts(urls: Iterable<{ url: string }>, max = 40, main = ""): Array<[string, number]> {
  const m = new Map<string, number>();
  for (const { url } of urls) { const k = hostSection(url, main); m.set(k, (m.get(k) ?? 0) + 1); }
  const all = [...m].sort((x, y) => y[1] - x[1]), rest = all.slice(max).reduce((t, x) => t + x[1], 0);
  return rest ? [...all.slice(0, max), ["", rest]] : all;
}
