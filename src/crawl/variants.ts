/**
 * Addresses with parameters whose pages are the page without them. The canonical is inside the page, so the first few
 * addresses of a pattern (/shop/*?sort) are read. When each of them says "I am the page without the parameters", the
 * rest of the pattern is not asked for; the page without parameters is queued in their place. Now and then one is still
 * read: a page that turns out to be one of its own opens the pattern again, with everything left out of it. Pagination
 * is always read - it leads to pages nothing else links to. What was left out is counted by pattern and said.
 */
import { armOf } from "./sample.js";

export const VARIANT_LEARN = 5, VARIANT_PROBE = 50;
/** Addresses remembered per crawl, to count each once and to put it back if its pattern opens again; past it one linked
 *  twice is counted twice. */
const KEEP_MAX = 200_000;
/** A parameter that walks through a list: page, paged, sf_page, p, offset, cursor… Read too much rather than too little. */
const PAGING = /page|^(?:p|pg|pn|offset|start|from|skip|cursor|after|before)$/i;

const strip = (u: string) => u.replace(/#.*$/, "");
/** The address without its query, or null when it has none or does not parse. */
export function withoutQuery(url: string): string | null {
  if (!url.includes("?")) return null;
  try { const x = new URL(url); if (!x.search) return null; x.search = ""; x.hash = ""; return x.href; } catch { return null; }
}
/** An address with parameters, none of which walks through a list. */
export function isVariant(url: string): boolean {
  if (!url.includes("?")) return false;
  try { const k = [...new URL(url).searchParams.keys()]; return k.length > 0 && !k.some((x) => PAGING.test(x)); } catch { return false; }
}
/** The canonical names this very address without its parameters (a trailing slash aside). */
export function namesClean(url: string, canonical: string | undefined): boolean {
  const c = withoutQuery(url), end = (u: string) => strip(u).replace(/\/$/, "");
  return !!c && !!canonical && end(canonical) === end(c);
}

/**
 * Where a link to a left-out variant lands: the page without its parameters; null for any other address. Worked out from
 * the crawl's pages (VARIANT_LEARN read, all naming the clean page), so a saved crawl gives the same answer; null when no
 * pattern closed. Without it a page linked only as /signup?source=x read "no links in".
 */
export function variantLanding(pages: ReadonlyArray<{ url: string; canonical?: string; status?: number }>): ((url: string) => string | null) | null {
  const read = new Map<string, number>();
  for (const p of pages) {
    if (!isVariant(p.url) || (p.status ?? 200) !== 200) continue;
    const k = armOf(p.url), n = read.get(k) ?? 0;
    read.set(k, n < 0 || !namesClean(p.url, p.canonical) ? -1 : n + 1);
  }
  if (![...read.values()].some((n) => n >= VARIANT_LEARN)) return null;
  return (url) => (isVariant(url) && (read.get(armOf(url)) ?? 0) >= VARIANT_LEARN ? withoutQuery(url) : null);
}
/** The same over a link graph: `byKey` (a page per key, -1 for none) gets the clean page for each left-out variant. */
export function landVariants(pages: Parameters<typeof variantLanding>[0], graph: { names(): readonly string[]; key(url: string): number }, byKey: Int32Array, set: (key: number, page: number) => void): void {
  const land = variantLanding(pages); if (!land) return;
  const names = graph.names(), n = Math.min(names.length, byKey.length);
  for (let k = 0; k < n; k++) {
    const clean = byKey[k] === -1 ? land(names[k]) : null; if (!clean) continue;
    const c = graph.key(clean); if (c < byKey.length && byKey[c] >= 0) set(k, byKey[c]);
  }
}

export interface VariantCount { pattern: string; read: number; skipped: number }
type Pattern = { read: number; own: boolean; seen: number; probes: Set<string>; out: Set<string>; n: number };
type Read = { url: string; status: number; isHtml: boolean; canonical: string; challenge?: string; redirectChain: unknown[] };

export class VariantGate {
  private readonly patterns = new Map<string, Pattern>();
  private kept = 0;
  /** Addresses left out now, over all patterns. */
  skipped = 0;
  private closed(p: Pattern | undefined): p is Pattern { return !!p && !p.own && p.read >= VARIANT_LEARN; }
  /** Some pattern is closed: the queue is worth going over. */
  get any(): boolean { return this.closedN > 0; }
  private closedN = 0;

  /** A page was read. "closed": its pattern needs no more reading; an array: it opened again, and these go back. */
  learn(rec: Read): "closed" | string[] | null {
    if (rec.status !== 200 || !rec.isHtml || rec.challenge || rec.redirectChain.length || !isVariant(rec.url)) return null;
    const k = armOf(rec.url);
    let p = this.patterns.get(k); if (!p) { p = { read: 0, own: false, seen: 0, probes: new Set(), out: new Set(), n: 0 }; this.patterns.set(k, p); }
    if (p.own) return null;
    const was = this.closed(p); p.read++;
    if (!namesClean(rec.url, rec.canonical)) {
      p.own = true; if (!was) return null;
      const back = [...p.out]; this.closedN--; this.skipped -= p.n; this.kept -= back.length; p.out.clear(); p.n = 0;
      return back;
    }
    if (was || !this.closed(p)) return null;
    this.closedN++; return "closed";
  }
  /** This address is not to be read; it is counted once. */
  leaveOut(url: string): boolean {
    if (!this.closedN || !isVariant(url)) return false;
    const p = this.patterns.get(armOf(url)); if (!this.closed(p)) return false;
    if (p.out.has(url)) return true;
    if (p.probes.has(url)) return false;
    if (++p.seen % VARIANT_PROBE === 0) { p.probes.add(url); return false; }
    if (this.kept < KEEP_MAX) { p.out.add(url); this.kept++; }
    p.n++; this.skipped++;
    return true;
  }
  summary(): VariantCount[] {
    return [...this.patterns].filter(([, p]) => p.n > 0).map(([pattern, p]) => ({ pattern, read: p.read, skipped: p.n })).sort((a, b) => b.skipped - a.skipped);
  }
}
