/**
 * Membership of URLs in a site's XML sitemaps, for millions of URLs in little memory. Every sitemap URL is reduced
 * to a 53-bit hash (cyrb53) kept in a growing Float64Array: After the scan the array is sorted once and looked up
 * by binary search. With 53 bits a false "in sitemap" is about one in a billion lookups at this size.
 */
export function cyrb53(str: string, seed = 0): number {
  let h1 = 0xdeadbeef ^ seed, h2 = 0x41c6ce57 ^ seed;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return 4294967296 * (2097151 & h2) + (h1 >>> 0);
}

export class SitemapIndex {
  private buf = new Float64Array(1 << 16);
  private n = 0;
  private sorted = true;
  /** URLs beyond this are counted but not indexed (25 million ≈ 200 MB). */
  constructor(private readonly cap = 25_000_000) {}
  overflow = 0;

  add(key: string): void {
    if (this.n >= this.cap) { this.overflow++; return; }
    if (this.n === this.buf.length) { const b = new Float64Array(Math.min(this.cap, this.buf.length * 2)); b.set(this.buf); this.buf = b; }
    this.buf[this.n++] = cyrb53(key);
    this.sorted = false;
  }

  has(key: string): boolean {
    if (!this.sorted) { this.buf = this.buf.slice(0, this.n).sort(); this.sorted = true; }
    const h = cyrb53(key);
    let lo = 0, hi = this.n - 1;
    while (lo <= hi) { const m = (lo + hi) >> 1, v = this.buf[m]; if (v === h) return true; if (v < h) lo = m + 1; else hi = m - 1; }
    return false;
  }

  get size(): number { return this.n; }

  /**
   * Addresses counted once however many sitemaps list them (a URL in two files is one URL), plus those past the
   * cap.
   */
  distinct(): number {
    if (!this.sorted) { this.buf = this.buf.slice(0, this.n).sort(); this.sorted = true; }
    let d = 0; for (let i = 0; i < this.n; i++) if (i === 0 || this.buf[i] !== this.buf[i - 1]) d++;
    return d + this.overflow;
  }
}
