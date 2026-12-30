/**
 * A crawl's internal links as numbers, so a page's record need not keep its links once it is saved. A page held
 * its internal and external links as strings until the end of the crawl, for the link graph (inlinks, click depth,
 * PageRank). Here each address is normalised once and given a number; a page keeps its links as an Int32Array of
 * those numbers (640 bytes at 160 links), in the order the page listed them, duplicates kept, as the graph's
 * passes counted them. Index i is the crawl's page i (the order pages arrived, the order of the pages array).
 */
import { normalizeUrl } from "./lib/extract.js";

/** What the graph's passes read of a page besides its links. */
export interface GraphPage { url: string; finalUrl: string; redirectChain: unknown[] }

export class LinkGraph {
  private ids = new Map<string, number>();
  /** Raw address to its number: navigation links repeat on every page, so each is normalised once. Bounded. */
  private raw = new Map<string, number>();
  /** Each page's internal links as key numbers. */
  outs: Int32Array[] = [];

  /** The number of an address, by its normalised form. */
  key(url: string): number {
    let v = this.raw.get(url);
    if (v !== undefined) return v;
    const k = normalizeUrl(url);
    v = this.ids.get(k);
    if (v === undefined) { v = this.ids.size; this.ids.set(k, v); }
    if (this.raw.size >= 300_000) this.raw.clear();
    this.raw.set(url, v);
    return v;
  }
  /** Numbers given so far. */
  get keys(): number { return this.ids.size; }
  get size(): number { return this.outs.length; }

  private pack(links: readonly string[]): Int32Array {
    const a = new Int32Array(links.length);
    for (let i = 0; i < links.length; i++) a[i] = this.key(links[i]);
    return a;
  }
  /** Page i's internal links (a new page at the end, or a page replaced). */
  set(i: number, links: readonly string[]): void { this.outs[i] = this.pack(links); }
  push(links: readonly string[]): number { this.outs.push(this.pack(links)); return this.outs.length - 1; }
  pushKeys(keys: Int32Array): number { this.outs.push(keys); return this.outs.length - 1; }
  /** Keeps the pages whose `keep` is true, in order (pages removed from a crawl). */
  filter(keep: (i: number) => boolean): void { this.outs = this.outs.filter((_, i) => keep(i)); }
  /** Internal links of page i as addresses (normalised), for the few readers that want them. */
  linksOf(i: number): string[] {
    const names = this.names();
    return Array.from(this.outs[i] ?? [], (k) => names[k]);
  }
  private nameList: string[] | null = null;
  private nameCount = -1;
  snapshot(): { names: string[]; outs: number[][] } { return { names: [...this.names()], outs: this.outs.map((a) => Array.from(a)) }; }
  /** An empty graph made what `snapshot` described. */
  restore(s: { names: string[]; outs: number[][] }): void {
    if (this.outs.length || this.ids.size) throw new Error("restore into an empty graph");
    s.names.forEach((n, i) => this.ids.set(n, i));
    this.outs = s.outs.map((a) => Int32Array.from(a));
  }
  names(): readonly string[] {
    if (this.nameCount !== this.ids.size || !this.nameList) {
      const a = new Array<string>(this.ids.size);
      for (const [s, k] of this.ids) a[k] = s;
      this.nameList = a; this.nameCount = this.ids.size;
    }
    return this.nameList;
  }

  /** A graph from records that still carry their links (tests, a crawl loaded the old way). */
  static fromPages(pages: ReadonlyArray<{ internalOutlinks?: readonly string[] }>): LinkGraph {
    const g = new LinkGraph();
    for (const p of pages) g.push(p.internalOutlinks ?? []);
    return g;
  }
}
