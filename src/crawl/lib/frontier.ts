/**
 * With concurrent HTML workers, every URL must pass through exactly one place that decides "seen",
 * "robots-allowed" and "under the page cap" — otherwise two workers can fetch the same URL, the cap can be
 * overshot, and BFS order becomes whichever worker happened to grab first. All state here mutates synchronously
 * inside enqueue/next, so even N workers pulling concurrently can never double-hand-out a page: JS is
 * single-threaded, and there is no await between "check" and "commit" anywhere in this class.
 */
import { isCorpusCandidateUrl } from "./nonPageUrl.js";
import { SmartPool, type ArmEstimate, type PoolItem } from "../sample.js";

/**
 * The waiting URLs. A plain array's shift() moves every element: on a queue of 100,000 URLs it cost 4.3 s over a
 * crawl, and it grows with the square (a million did not finish in two minutes). The head index takes in constant
 * time, in the same order; the array is cut down now and then. The smart crawl holds a SmartPool instead.
 */
class Fifo {
  private a: (PoolItem | undefined)[] = [];
  private h = 0;
  get size(): number { return this.a.length - this.h; }
  push(it: PoolItem): boolean { this.a.push(it); return true; }
  unshift(it: PoolItem): void { if (this.h > 0) this.a[--this.h] = it; else this.a.unshift(it); }
  take(): PoolItem | undefined {
    if (this.h >= this.a.length) return undefined;
    const it = this.a[this.h]; this.a[this.h++] = undefined;
    if (this.h > 4096 && this.h * 2 > this.a.length) { this.a = this.a.slice(this.h); this.h = 0; }
    return it;
  }
  items(): PoolItem[] { return this.a.slice(this.h) as PoolItem[]; }
  /** The newest URL waiting, taken off the end. */
  pop(): PoolItem | undefined { return this.a.length > this.h ? this.a.pop() : undefined; }
  filter(keep: (it: PoolItem) => boolean): number { const k = (this.a.slice(this.h) as PoolItem[]).filter(keep), gone = this.size - k.length; this.a = k; this.h = 0; return gone; }
}

export interface FrontierOptions {
  startUrl: string;
  maxPages: number;
  mode: "both" | "spider" | "sitemap";
  isUrlAllowed: (url: string) => boolean;
  /** Called once per robots-disallowed URL, so the caller can record a finding. */
  onBlocked?: (url: string) => void;
  /**
   * "smart" reads by pattern where problems are (sample.ts) instead of first found first. Its queue may hold more
   * than the cap hands out (up to `pool` URLs), so there is a choice; maxPages still caps what is handed out.
   */
  order?: "bfs" | "smart";
  pool?: number;
}

const SEEN_MAX = 1_000_000;

function normalizeUrl(url: string): string {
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

export function sectionOf(url: string): string {
  try { const p = new URL(url).pathname.split("/").filter(Boolean); return "/" + (p[0] ?? ""); } catch { return "/"; }
}

export class CrawlFrontier {
  private readonly queue: Fifo | SmartPool;
  /** The smart crawl's pool, null in first-found-first order. */
  readonly smart: SmartPool | null;
  /** The smart pool's waiting URLs by key, so a link found later can lower one's depth. */
  private readonly waiting: Map<string, PoolItem> | null;
  private readonly seenUrls = new Set<string>();
  /**
   * Both ends of every redirect `enqueueRedirect` queued, exactly as written — the loop guard. Small on purpose:
   * only respelled redirects land here, never the crawl's whole URL list.
   */
  private readonly respelled = new Set<string>();
  private readonly opts: FrontierOptions;
  private grantedCount = 0;
  private blocked = 0;

  constructor(opts: FrontierOptions) {
    this.opts = {
      ...opts,
      maxPages: Math.max(1, opts.maxPages),
    };
    this.smart = opts.order === "smart" ? new SmartPool(Math.max(this.opts.maxPages, opts.pool ?? Math.min(300_000, Math.max(20_000, this.opts.maxPages * 10)))) : null;
    this.queue = this.smart ?? new Fifo();
    this.waiting = this.smart ? new Map() : null;
  }

  /**
   * No more URLs can be queued: in order, queued plus handed out at the cap; smart, the cap handed out (the pool
   * makes room).
   */
  private atCap(): boolean {
    return this.smart ? this.grantedCount >= this.opts.maxPages : this.queue.size + this.grantedCount >= this.opts.maxPages;
  }
  /**
   * URLs added by hand while the crawl runs. `enqueue` stopped at the cap, and in first-found-first order queued
   * plus handed out reaches it early on any large site: the Add button answered "added" and nothing went in. A new
   * URL goes to the front of the queue; at the cap the newest waiting URL makes room for it (it is forgotten, so a
   * later link may queue it again). URLs already queued or read are left as they are. Returns how many went in.
   */
  addByHand(urls: string[]): number {
    let n = 0;
    for (const raw of urls) {
      const k = normalizeUrl(raw);
      if (this.seenUrls.has(k)) continue;
      if (this.atCap()) {
        if (this.smart || !(this.queue instanceof Fifo)) break; // A smart crawl at its cap has handed out its last page
        const out = this.queue.pop(); if (!out) break;
        this.seenUrls.delete(normalizeUrl(out.url));
      }
      this.seenUrls.add(k);
      this.queue.unshift({ url: raw, depth: 0 });
      n++;
    }
    return n;
  }
  /** A page of the smart crawl was read, and whether it had a problem (sample.ts problemOf). */
  feedback(url: string, bad: boolean): void { this.smart?.feedback(url, bad); }
  /** The smart crawl's patterns, with the problem pages expected in each; [] in order. */
  estimates(limit?: number): ArmEstimate[] { return this.smart ? this.smart.estimates(limit) : []; }
  /** The pattern the smart pool files a URL under (its folded templates included). */
  armKey(url: string): string { return this.smart ? this.smart.keyOf(url) : ""; }
  sampleTotals(): { found: number; read: number; bad: number } { return this.smart ? this.smart.totals() : { found: 0, read: 0, bad: 0 }; }
  /** URLs the queue can still take before it has to choose (the smart pool's free room; in order, the cap's). */
  get room(): number { return this.smart ? this.smart.room : Math.max(0, this.opts.maxPages - this.queue.size - this.grantedCount); }

  /**
   * Normalize, dedupe, apply robots rules and queue the URLs at the given depth. Returns how many were actually
   * queued. Sitemaps and machine files never enter the page queue. Refusing them here is the cheapest refusal
   * there is — before the socket, so a PDF costs nothing at all rather than a fetch, a parse and a row. the queue
   * holds at most what the cap can still hand out. Queued plus granted never goes down, so a URL arriving when
   * they reach the cap could never be fetched; it is neither queued nor remembered. `onQueued` hears each URL that
   * did go in.
   */
  enqueue(urls: string[], depth: number, onQueued?: (url: string) => void): number {
    let added = 0;
    for (const rawUrl of urls) {
      // Full: nothing more can be fetched, so nothing more is checked (robots counts stop here too).
      if (this.atCap()) break;
      if (!isCorpusCandidateUrl(rawUrl)) continue;
      const normalized = normalizeUrl(rawUrl);
      if (this.seenUrls.has(normalized)) {
        // A smart crawl pours the sitemap in at depth 99, and a URL kept its first depth - so with a depth limit
        // the links of a page first met in the sitemap were never followed, and the shallowest-page pick never
        // chose it. A link found later lowers the depth of a waiting URL.
        const w = this.waiting?.get(normalized); if (w && w.depth > depth) w.depth = depth;
        continue;
      }
      // Bounded: the pool's cap plus the budget.
      const remember = !this.smart || this.seenUrls.size < SEEN_MAX;
      if (remember) this.seenUrls.add(normalized);
      if (!this.opts.isUrlAllowed(rawUrl)) {
        this.blocked += 1;
        this.opts.onBlocked?.(rawUrl);
        continue;
      }
      const item = { url: rawUrl, depth };
      if (!this.queue.push(item)) continue; // The smart pool full of this pattern: counted, not kept
      this.waiting?.set(normalized, item);
      if (this.smart?.evicted) this.waiting?.delete(normalizeUrl(this.smart.evicted.url));
      if (!remember) this.seenUrls.add(normalized);
      onQueued?.(rawUrl);
      added += 1;
    }
    return added;
  }

  /**
   * A redirect's destination. One that differs from a known URL only in spelling — `/blog/` → `/blog`, which
   * `normalizeUrl` folds into one key — used to be dropped by `enqueue` as already seen, so a crawl started at
   * `/blog/` on a site that strips the slash ended with one page, the redirect. It is queued once; `from` and the
   * destination are remembered, so `/a/` → `/a` → `/a/` stops after fetching `/a`. A destination that is genuinely
   * new goes through `enqueue` as before.
   */
  enqueueRedirect(from: string, url: string, depth: number, onQueued?: (url: string) => void): number {
    /* Another page (`/old` → `/home`), or a new one: the ordinary dedupe decides. */
    if (normalizeUrl(url) !== normalizeUrl(from)) return this.enqueue([url], depth, onQueued);
    if (url === from || this.respelled.has(url)) return 0;
    if (this.atCap()) return 0;
    if (!isCorpusCandidateUrl(url) || !this.opts.isUrlAllowed(url)) return 0;
    this.respelled.add(from);
    this.respelled.add(url);
    if (!this.queue.push({ url, depth })) return 0;
    onQueued?.(url);
    return 1;
  }

  /**
   * Record a URL as already handled without queueing it. Used when a page redirects to a second URL that is
   * fetched as part of the same request: the destination must not be fetched again if a later link points at it.
   */
  markHandled(url: string): void {
    this.seenUrls.add(normalizeUrl(url));
  }

  /**
   * Take queued URLs back out — a language version recognised after its URLs were queued. They stay seen, so a
   * later link to one is not queued again; the room they held is free.
   */
  drop(test: (url: string, depth: number) => boolean): number {
    return this.queue.filter((it) => { if (!test(it.url, it.depth)) return true; this.waiting?.delete(normalizeUrl(it.url)); return false; });
  }

  /** A URL left out before (seen, not waiting) goes into the queue after all, while the cap has room. */
  requeue(url: string, depth: number): boolean {
    if (this.atCap() || !this.opts.isUrlAllowed(url)) return false;
    const k = normalizeUrl(url), item = { url, depth };
    this.seenUrls.add(k);
    if (!this.queue.push(item)) return false;
    this.waiting?.set(k, item);
    if (this.smart?.evicted) this.waiting?.delete(normalizeUrl(this.smart.evicted.url));
    return true;
  }

  /** The queued URLs as they stand (up to max), without taking them. */
  snapshot(max: number): Array<{ url: string; depth: number }> {
    return this.queue.items().slice(0, Math.max(0, max)).map((it) => ({ url: it.url, depth: it.depth }));
  }

  /** A page read by an earlier part of this crawl and not queued now: counted as handed out while the cap has room. */
  adopt(url: string): boolean {
    if (this.known(url) || !this.opts.isUrlAllowed(url) || this.full) return false;
    this.markHandled(url);
    this.grantedCount++;
    return true;
  }

  /** Queued URLs that are already read: taken out of the queue and counted as handed out, with the depth each had. */
  claim(keys: Set<string>): Map<string, number> {
    const got = new Map<string, number>();
    const room = Math.max(0, this.opts.maxPages - this.grantedCount);
    if (!keys.size || !room) return got;
    this.queue.filter((it) => { if (got.size >= room) return true; const k = normalizeUrl(it.url); if (keys.has(k) && !got.has(k)) { got.set(k, it.depth); this.waiting?.delete(k); return false; } return true; });
    this.grantedCount += got.size;
    return got;
  }

  /** Queued plus handed out has reached the cap, so no new URL will ever be taken. */
  get full(): boolean {
    return this.atCap();
  }

  /** The URL has been through enqueue or markHandled: queued, fetched, refused by robots, or redirected to. */
  known(url: string): boolean {
    return this.seenUrls.has(normalizeUrl(url));
  }

  /** Next permitted URL in FIFO (BFS) order, or the smart crawl's choice; null when capped or empty. */
  next(): { url: string; depth: number } | null {
    if (this.grantedCount >= this.opts.maxPages) return null;
    const item = this.queue.take();
    if (!item) return null;
    this.grantedCount += 1;
    this.waiting?.delete(normalizeUrl(item.url));
    return item;
  }

  /** True when next() can no longer hand out pages. */
  isExhausted(): boolean {
    return this.grantedCount >= this.opts.maxPages || this.queue.size === 0;
  }

  /** Pages handed out via next(). */
  get granted(): number {
    return this.grantedCount;
  }

  /** Items waiting in the queue. */
  get queued(): number {
    return this.queue.size;
  }

  /** Distinct normalized URLs ever tracked (queued, blocked or seen). */
  get seenCount(): number {
    return this.seenUrls.size;
  }

  /** Robots-disallowed URLs encountered. */
  get blockedCount(): number {
    return this.blocked;
  }
}
