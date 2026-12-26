/**
 * Language versions by address, so a crawl can leave them out before asking for them. A site files its
 * translations under a code first in the path (/de/…, /pt-br/…) or the host (de.site.com). A code in an address is
 * only a guess — /it/ is a section of many English sites, /id/ a record — so a crawl treats one as a language
 * version only once the site confirms it: a page's hreflang names that address under that language, or a page
 * filed under the code says so in <html lang>.
 */
import { normalizeUrl } from "./lib/extract.js";

export const URL_LANGS = "ar bg bn ca cs cy da de el en es et eu fa fi fr ga gl he hi hr hu hy id is it ja ka kk ko lt lv mk ms mt nb nl nn no pl pt ro ru sk sl sq sr sv sw ta th tr ua uk ur uz vi zh".split(" ");
const CODES = new Set(URL_LANGS);

/** Codes that name one language in addresses and another in tags: sites file Ukrainian under /ua/. */
const SAME: Record<string, string> = { ua: "uk" };
const same = (c: string) => SAME[c] ?? c;

/** The language code a URL is filed under ("de" for /de-at/… or de.site.com), or "". */
export function urlLang(u: string): string {
  try {
    const x = new URL(u);
    const code = (s: string | undefined) => { const m = /^([a-z]{2})(?:[-_][a-z]{2,4})?$/i.exec(s || ""); return m && CODES.has(m[1].toLowerCase()) ? m[1].toLowerCase() : ""; };
    const p = code(x.pathname.split("/").filter(Boolean)[0]);
    if (p) return p;
    const labels = x.host.split(".");
    return labels.length > 2 ? code(labels[0]) : "";
  } catch { return ""; }
}

const primary = (tag: string) => same(String(tag || "").trim().toLowerCase().split(/[-_]/)[0]);

interface LangPage { url: string; finalUrl: string; isHtml: boolean; lang: string; hreflang: Array<{ lang: string; href: string }> }

/**
 * What a crawl in "main language only" has learnt: the start page's language, the codes the site confirmed, and
 * how many URLs of each other language it left out.
 */
export class LangScope {
  /** The start page's language; null until it is read. */
  main: string | null = null;
  private readonly confirmed = new Set<string>();
  /** URLs left out, by language. */
  readonly skipped = new Map<string, Set<string>>();

  /**
   * Read one page. The start page sets the main language: its address code, else its own hreflang entry, else
   * <html lang>. Returns the codes this page confirmed for the first time that are not the main language.
   */
  learn(p: LangPage, isStart: boolean): string[] {
    const at = p.finalUrl || p.url;
    if (isStart) {
      const self = p.hreflang.find((h) => normalizeUrl(h.href) === normalizeUrl(at) && h.lang.toLowerCase() !== "x-default");
      this.main = same(urlLang(at)) || (self ? primary(self.lang) : "") || primary(p.lang);
    }
    if (!p.isHtml) return [];
    const fresh: string[] = [];
    const add = (c: string) => { if (c && !this.confirmed.has(c)) { this.confirmed.add(c); if (c !== same(this.main ?? "")) fresh.push(c); } };
    for (const h of p.hreflang) { const c = urlLang(h.href); if (c && same(c) === primary(h.lang)) add(c); }
    const own = urlLang(at);
    if (own && same(own) === primary(p.lang)) add(own);
    return fresh;
  }

  /** The language a URL belongs to when it is a confirmed version other than the main one, else "". */
  foreign(u: string): string {
    if (this.main === null) return "";
    const c = urlLang(u);
    return c && this.confirmed.has(c) && same(c) !== this.main ? c : "";
  }

  /** Remember a URL left out. */
  skip(u: string, lang: string): void {
    let s = this.skipped.get(lang);
    if (!s) { s = new Set(); this.skipped.set(lang, s); }
    s.add(u);
  }

  get skippedCount(): number { let n = 0; for (const s of this.skipped.values()) n += s.size; return n; }
}
