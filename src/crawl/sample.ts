/**
 * The smart crawl. On a site of millions of pages a crawl of 10,000-30,000 cannot read everything, so it reads
 * where problems are: the URLs found so far are grouped by their pattern (armOf), every pattern is read once, and
 * then each next page comes from the pattern a Thompson draw expects the most problems in (Beta posterior on "this
 * page has a problem", with a prior from the whole crawl's rate). One page in EXPLORE goes to the shallowest URL
 * waiting, so the crawl keeps finding new patterns the way a visitor would. Thompson found 38% of the problem
 * pages against 21% in crawl order and 9% at random; it found no more kinds of problem, only more of them. A flat
 * prior overstated the totals by up to ninety times, so the prior is the crawl's own rate, strength PRIOR_N. Pure:
 * no I/O. The frontier holds a SmartPool instead of its FIFO; the crawl tells it each page's verdict (feedback).
 */
import type { PageRecord } from "./record.js";
import { langTextKey } from "./rules.js";
import { urlLang } from "./locales.js";

export type PoolItem = { url: string; depth: number };
export const EXPLORE = 8;
export const PRIOR_N = 10;
/**
 * A pattern is settled once its reads pin its rate down - SETTLE_N reads and a 90% range narrower than SETTLE_W
 * either side. A settled pattern is not drawn while an unsettled one waits.
 */
/**
 * A sample sees a duplicate only when it reads both pages, so it saw almost none. Once a page is read, the waiting
 * spellings of its address - another case, query or trailing slash - are read next: a canonical to the page
 * settles them as one page, and one without is a duplicate with its address. At most this share of the picks.
 */
export const TWIN_SHARE = 0.1;
/** An address's spelling key: host and path lowercased, no trailing slash, no query. */
function twinKey(url: string): string { try { const x = new URL(url); return (x.host + x.pathname).toLowerCase().replace(/\/$/, ""); } catch { return url; } }
export const SETTLE_N = 40;
export const SETTLE_W = 0.04;

/**
 * A URL's pattern: host, then each folder, with numbers and ids folded and the last part of a path two or more
 * deep taken as "*" (a product, an article); query keys sorted, values dropped. /blog/page/2 → /blog/page/:n.
 */
export function armOf(url: string): string { const p = partsOf(url); return p ? compose(p) : "?"; }

/**
 * A folder with more than WIDE different names under one parent is a template, not a section. On a site of
 * hundreds of thousands of pages (/en/catalog/<form>/<page>) every form was a pattern of its own: each was read
 * once and the whole budget went to reading each once. The pool counts the names under each parent and, past WIDE,
 * folds that place to "*" and merges the patterns it had (/en/catalog/* /*). Pages one level deep are counted
 * apart from folders.
 */
export const WIDE = 30;
type Parts = { host: string; seg: string[]; q: string };
function partsOf(url: string): Parts | null {
  let u: URL; try { u = new URL(url); } catch { return null; }
  const seg = u.pathname.split("/").filter(Boolean).map((s) => /^\d+$/.test(s) ? ":n"
    : /^[0-9a-f]{8,}$/i.test(s) || /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(s) ? ":id" : s.length > 40 ? "*" : s.toLowerCase());
  const keys = [...new Set([...u.searchParams.keys()])].sort();
  return { host: u.host, seg, q: keys.length ? "?" + keys.join("&") : "" };
}
function partsOfKey(k: string): Parts | null {
  const i = k.indexOf("/"); if (i < 0) return null;
  const j = k.indexOf("?", i);
  return { host: k.slice(0, i), seg: k.slice(i + 1, j < 0 ? undefined : j).split("/").filter(Boolean), q: j < 0 ? "" : k.slice(j) };
}
/**
 * The pattern of folded parts: the last part of a path two or more deep is "*"; `wide` says a place is a template.
 */
function compose(p: Parts, wide?: (prefix: string, kind: "D" | "L", s: string) => boolean): string {
  const out: string[] = [];
  for (let i = 0; i < p.seg.length; i++) {
    const last = i === p.seg.length - 1;
    if (last && p.seg.length >= 2) { out.push(p.seg[i] === ":n" || p.seg[i] === ":id" ? p.seg[i] : "*"); break; }
    const s = p.seg[i];
    out.push(wide && s !== "*" && wide(p.host + "/" + out.join("/"), last ? "L" : "D", s) ? "*" : s);
  }
  return p.host + "/" + out.join("/") + p.q;
}

/**
 * A page with a problem worth reading for: no answer or an error, a redirect, not indexable, a canonical to
 * another address, no title or a title another page already has, no h1, or thin text. Slow pages and accessibility
 * are left out (in the trial they were on nearly every page and taught the order nothing). `titles` is the crawl's
 * own: kept here (a title's key, and the page its first holder names as canonical).
 */
/** An address as a canonical target: host lowercased, no fragment, no trailing slash. */
function canonKey(u: string): string { try { const x = new URL(u); return (x.host.toLowerCase() + x.pathname).replace(/\/$/, "") + x.search; } catch { return u; } }
/** Two spellings of one address: the same host and path but for case and a trailing slash, any query. */
export function sameAddress(a: string, b: string): boolean {
  try { const x = new URL(a), y = new URL(b); const p = (u: URL) => (u.host + u.pathname).toLowerCase().replace(/\/$/, ""); return p(x) === p(y); } catch { return false; }
}
export function problemOf(rec: Pick<PageRecord, "url" | "finalUrl" | "status" | "redirectChain" | "isHtml" | "indexable" | "canonical" | "title" | "h1" | "wordCount" | "challenge"> & { lang?: string }, titles: Map<string, string>): boolean {
  if (rec.challenge) return false; // A bot check says nothing of the page
  if (rec.status === 0 || rec.status >= 400) return true;
  if (rec.redirectChain.length || (rec.status >= 300 && rec.status < 400)) return true;
  if (!rec.isHtml) return false;
  if (!rec.indexable) return true;
  const strip = (s: string) => s.replace(/#.*$/, "").replace(/\/$/, "");
  const self = rec.finalUrl || rec.url, target = rec.canonical ? strip(rec.canonical) : strip(self);
  // A variant of one address - another case, query or trailing slash - whose canonical names the address is how a
  // site says "this is that page", which Google takes as one page: not a problem. A canonical to another page is
  // still read for.
  if (target !== strip(self) && !sameAddress(target, self)) return true;
  const t = (rec.title || "").trim().toLowerCase();
  if (!t) return true;
  // A language version with the same title is an untranslated title, set out by hreflang - not a duplicate.
  const k = langTextKey(urlLang(rec.url) || rec.lang, t);
  const first = titles.get(k);
  if (first === undefined) titles.set(k, canonKey(target)); else if (first !== canonKey(target)) return true;
  if (!rec.h1 || !rec.h1.length) return true;
  return rec.wordCount < 50;
}

type Arm = { key: string; items: PoolItem[]; head: number; found: number; read: number; bad: number; taken: number; inFresh: boolean };
export type ArmEstimate = { pattern: string; found: number; read: number; bad: number; rate: number; lo: number; hi: number; estimate: number };

/** A seeded generator, so a crawl's order can be replayed in a test. */
function rng(seed: number) { let s = seed >>> 0 || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; }

/** The URLs waiting, by pattern, and the choice of the next one. Same surface as the frontier's FIFO. */
export class SmartPool {
  private readonly arms = new Map<string, Arm>();
  private readonly fresh: Arm[] = []; // Patterns not read yet, in the order they were found
  private n = 0; private picks = 0; private reads = 0; private bads = 0; private freshTaken = 0;
  private readonly kids = new Map<string, Set<string>>(); // Parent|kind → names seen under it, until WIDE
  private readonly wide = new Set<string>(); // Parent|kind folded to "*"
  private regroupDue = false;
  /** The URL the last push pushed out of a full pool (the frontier forgets its depth entry), or null. */
  evicted: PoolItem | null = null;
  private big: Arm | null = null; private bigAge = 0; // The largest pattern, for a full pool's evictions
  private readonly R: () => number;
  constructor(readonly cap: number, seed = 1, readonly settle = true, readonly twinShare = TWIN_SHARE) { this.R = rng(seed); }
  private readonly byTwin = new Map<string, PoolItem[]>(); // The waiting URLs by spelling key
  private twinQ: PoolItem[] = []; private twinPicks = 0;
  private index(it: PoolItem): void { if (!this.twinShare) return; const k = twinKey(it.url), l = this.byTwin.get(k); if (l) l.push(it); else this.byTwin.set(k, [it]); }
  private unindex(it: PoolItem): void {
    if (!this.twinShare) return;
    const k = twinKey(it.url), l = this.byTwin.get(k); if (!l) return;
    const i = l.indexOf(it); if (i >= 0) l.splice(i, 1); if (!l.length) this.byTwin.delete(k);
  }
  /** Twins of read pages, still waiting, while they are under their share of the picks. */
  private takeTwin(): PoolItem | undefined {
    while (this.twinQ.length && this.twinPicks < this.twinShare * this.picks) {
      const it = this.twinQ.shift()!, l = this.byTwin.get(twinKey(it.url));
      if (!l || !l.includes(it)) continue; // Read, lent or let go meanwhile
      const a = this.arms.get(this.keyOf(it.url)); if (!a) continue;
      const i = a.items.indexOf(it, a.head); if (i < 0) continue;
      a.items[i] = a.items[a.head]; a.items[a.head] = it;
      this.twinPicks++;
      return this.takeFrom(a, true);
    }
    return undefined;
  }
  get size(): number { return this.n; }
  get room(): number { return Math.max(0, this.cap - this.n); }

  private seeWide = (pre: string, kind: "D" | "L", s: string): boolean => {
    const k = pre + "|" + kind; if (this.wide.has(k)) return true;
    let set = this.kids.get(k); if (!set) this.kids.set(k, (set = new Set()));
    set.add(s); if (set.size <= WIDE) return false;
    this.wide.add(k); this.kids.delete(k); this.regroupDue = true; return true;
  };
  private isWide = (pre: string, kind: "D" | "L"): boolean => this.wide.has(pre + "|" + kind);
  /** The pattern this pool files the URL under (armOf, with the places it has found to be templates folded). */
  keyOf(url: string): string {
    const p = partsOf(url); if (!p) return "?";
    const k = compose(p, this.seeWide);
    if (this.regroupDue) this.regroup();
    return k;
  }
  /** A place was found to be a template: the patterns under it become one, with their URLs, counts and turn. */
  private regroup(): void {
    this.regroupDue = false; this.big = null;
    const groups = new Map<string, Arm[]>();
    for (const a of this.arms.values()) {
      const p = partsOfKey(a.key), k = p ? compose(p, this.isWide) : a.key;
      const g = groups.get(k); if (g) g.push(a); else groups.set(k, [a]);
    }
    const to = new Map<Arm, Arm>();
    this.arms.clear();
    for (const [k, g] of groups) {
      if (g.length === 1) { g[0].key = k; this.arms.set(k, g[0]); to.set(g[0], g[0]); continue; }
      const b: Arm = { key: k, items: [], head: 0, found: 0, read: 0, bad: 0, taken: 0, inFresh: false };
      for (const a of g) {
        for (let i = a.head; i < a.items.length; i++) b.items.push(a.items[i]);
        b.found += a.found; b.read += a.read; b.bad += a.bad; b.taken += a.taken; to.set(a, b);
      }
      this.arms.set(k, b);
    }
    const fresh = new Set<Arm>(); for (const a of this.fresh) { const b = to.get(a); if (b && !b.taken && this.len(b)) fresh.add(b); }
    for (const b of this.arms.values()) b.inFresh = fresh.has(b);
    this.fresh.length = 0; for (const b of fresh) this.fresh.push(b);
  }

  private arm(url: string): Arm {
    const k = this.keyOf(url); let a = this.arms.get(k);
    if (!a) { a = { key: k, items: [], head: 0, found: 0, read: 0, bad: 0, taken: 0, inFresh: false }; this.arms.set(k, a); }
    return a;
  }
  private len(a: Arm) { return a.items.length - a.head; }

  /**
   * One URL found. With the pool full, a pattern that holds few URLs still gets in (the largest pattern gives up
   * its newest); a large one does not. Either way the URL is counted as found, for the estimate. False when not
   * kept.
   */
  push(it: PoolItem): boolean {
    this.evicted = null;
    const a = this.arm(it.url); a.found++;
    if (this.n >= this.cap) {
      if (this.len(a) >= Math.max(20, this.cap / Math.max(1, this.arms.size) / 2)) return false;
      // The largest pattern is looked for again every 256 evictions, not on every push (a full pool on a faceted
      // site of thousands of patterns scanned them all for each of millions of links)
      if (!this.big || this.big === a || !this.len(this.big) || ++this.bigAge > 256) {
        this.big = null; this.bigAge = 0;
        for (const b of this.arms.values()) if (b !== a && (!this.big || this.len(b) > this.len(this.big))) this.big = b;
      }
      const big = this.big;
      if (!big || this.len(big) <= this.len(a) + 1) return false;
      this.evicted = big.items.pop() ?? null; this.n--;
      if (this.evicted) this.unindex(this.evicted);
    }
    a.items.push(it); this.n++; this.index(it);
    if (!a.taken && !a.inFresh) { a.inFresh = true; this.fresh.push(a); }
    return true;
  }
  /** Back to the front of its pattern (a URL lent out and returned). */
  unshift(it: PoolItem): void {
    const a = this.arm(it.url); if (a.head > 0) a.items[--a.head] = it; else a.items.unshift(it); this.n++; this.index(it);
  }
  /**
   * A pattern's pages are read in a random order (in the order found, its first-linked pages stood for the whole
   * pattern, and the estimate leaned on them). `first`: the head, for the shallowest-page pick.
   */
  private takeFrom(a: Arm, first = false): PoolItem {
    const l = this.len(a);
    if (!first && l > 1) { const j = a.head + Math.floor(this.R() * l), t = a.items[j]; a.items[j] = a.items[a.head]; a.items[a.head] = t; }
    const it = a.items[a.head++]; this.n--; a.taken++; this.unindex(it);
    if (a.head > 1024 && a.head * 2 > a.items.length) { a.items = a.items.slice(a.head); a.head = 0; }
    return it;
  }

  /**
   * The next URL: an unread pattern first (while they are under a third of the picks: on a site of thousands of
   * patterns reading each once would be the whole budget), every EXPLORE-th the shallowest waiting, else the
   * Thompson draw.
   */
  take(): PoolItem | undefined {
    if (!this.n) return undefined;
    this.picks++;
    { const tw = this.takeTwin(); if (tw) return tw; }
    // A pattern not taken from yet goes first (taken, not read: four workers must not take four of one new
    // pattern)
    if (this.freshTaken * 3 <= this.picks + 30)
      while (this.fresh.length) { const a = this.fresh.shift()!; a.inFresh = false; if (!a.taken && this.len(a)) { this.freshTaken++; return this.takeFrom(a); } }
    if (this.picks % EXPLORE === 0) {
      let best: Arm | null = null; for (const a of this.arms.values()) if (this.len(a) && (!best || a.items[a.head].depth < best.items[best.head].depth)) best = a;
      if (best) return this.takeFrom(best, true);
    }
    const m = this.reads ? (this.bads + 0.5) / (this.reads + 1) : 0.5, a0 = m * PRIOR_N, b0 = (1 - m) * PRIOR_N;
    let best: Arm | null = null, bv = -1, waiting = 0;
    for (const a of this.arms.values()) {
      const l = this.len(a); if (!l) continue; waiting += l * this.spread(a);
      if (this.settle && this.settled(a)) continue;
      const v = beta(a0 + a.bad, b0 + a.read - a.bad, this.R); if (v > bv) { bv = v; best = a; }
    }
    if (best) return this.takeFrom(best);
    // Every pattern waiting is settled: Neyman's share - what waits times how unsure its rate still is - so the
    // reads go where the estimate can still move (a rare problem in a large pattern), not to a template known to
    // fail everywhere
    let x = this.R() * waiting, last: Arm | null = null;
    for (const a of this.arms.values()) { const l = this.len(a); if (!l) continue; last = a; x -= l * this.spread(a); if (x < 0) return this.takeFrom(a); }
    return last ? this.takeFrom(last) : undefined;
  }


  /** The spread of the pattern's rate, sqrt(r(1-r)) with the reads' own rate. */
  private spread(a: Arm): number { const r = (0.5 + a.bad) / (1 + a.read); return Math.sqrt(r * (1 - r)); }
  private settled(a: Arm): boolean {
    if (a.read < SETTLE_N) return false;
    const r = (0.5 + a.bad) / (1 + a.read);
    return 1.645 * Math.sqrt(r * (1 - r) / (a.read + 1)) < SETTLE_W;
  }

  /** A page of the pattern was read: whether it had a problem. */
  feedback(url: string, bad: boolean): void {
    const a = this.arm(url); a.read++; this.reads++; if (bad) { a.bad++; this.bads++; }
    const twins = this.twinShare ? this.byTwin.get(twinKey(url)) : undefined;
    if (twins && this.twinQ.length < 1000) for (const it of twins) if (it.url !== url) this.twinQ.push(it);
  }

  items(): PoolItem[] { const out: PoolItem[] = []; for (const a of this.arms.values()) for (let i = a.head; i < a.items.length; i++) out.push(a.items[i]); return out; }
  /** Keeps only the URLs `keep` says yes to. */
  filter(keep: (it: PoolItem) => boolean): number {
    let gone = 0;
    for (const a of this.arms.values()) {
      const k: PoolItem[] = [];
      for (let i = a.head; i < a.items.length; i++) { const it = a.items[i]; if (keep(it)) k.push(it); else this.unindex(it); }
      gone += this.len(a) - k.length; a.items = k; a.head = 0;
    }
    this.n -= gone; return gone;
  }

  /** The whole pool: URLs found, read, and read with a problem. */
  totals(): { found: number; read: number; bad: number } {
    let found = 0; for (const a of this.arms.values()) found += Math.max(a.found, a.read);
    return { found, read: this.reads, bad: this.bads };
  }
  /**
   * Per pattern: URLs found, read, with a problem, the rate (the pattern's own reads, Jeffreys), its 90% range,
   * and the problem pages expected among the URLs found: what was seen plus the rate times what was not read.
   * `limit`: only the first patterns get their range drawn (a live picture asks every two seconds, over thousands
   * of patterns).
   */
  estimates(limit = Infinity): ArmEstimate[] {
    // What is reported leans on the pattern's own reads (Jeffreys, half a page each way), not on the crawl's mean
    // as the choosing does: borrowed strength steers the reading well and states a rare template's share badly (2%
    // read as 4%).
    const R = rng(7);
    const out: ArmEstimate[] = [];
    for (const a of this.arms.values()) {
      if (!a.read) continue;
      const rate = (0.5 + a.bad) / (1 + a.read);
      out.push({ pattern: a.key, found: Math.max(a.found, a.read), read: a.read, bad: a.bad, rate, lo: 0, hi: 0, estimate: Math.round(a.bad + rate * Math.max(0, a.found - a.read)) });
    }
    // Ranked by what the reads can vouch for (a one-sided 95% bound), so a pattern read once does not lead with a
    // guess
    const sure = new Map<ArmEstimate, number>();
    for (const e of out) sure.set(e, e.bad + Math.max(0, e.rate - 1.645 * Math.sqrt(e.rate * (1 - e.rate) / (e.read + 1))) * Math.max(0, e.found - e.read));
    out.sort((x, y) => sure.get(y)! - sure.get(x)! || y.estimate - x.estimate || y.found - x.found);
    const top = out.length > limit ? out.slice(0, limit) : out;
    for (const e of top) {
      const d = Array.from({ length: 400 }, () => beta(0.5 + e.bad, 0.5 + e.read - e.bad, R)).sort((x, y) => x - y);
      e.lo = d[20]; e.hi = d[379];
    }
    return top;
  }
}

/** Marsaglia–Tsang gamma, boosted for shape under 1. */
function gamma(k: number, R: () => number): number {
  if (k < 1) return gamma(k + 1, R) * Math.pow(R() || 1e-12, 1 / k);
  const d = k - 1 / 3, c = 1 / Math.sqrt(9 * d);
  for (;;) {
    let x: number, v: number;
    do { const u1 = R() || 1e-12, u2 = R(); x = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2); v = 1 + c * x; } while (v <= 0);
    v = v * v * v; const u = R() || 1e-12;
    if (u < 1 - 0.0331 * x ** 4 || Math.log(u) < 0.5 * x * x + d * (1 - v + Math.log(v))) return d * v;
  }
}
export function beta(a: number, b: number, R: () => number): number {
  const x = gamma(Math.max(1e-3, a), R), y = gamma(Math.max(1e-3, b), R); return x / (x + y || 1);
}
