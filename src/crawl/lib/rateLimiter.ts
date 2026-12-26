/**
 * Per-host politeness + retry for the concurrent crawl workers. Two layers, one file, because they are only useful
 * together: - `HostGate` serializes fetches to a single host. It enforces a concurrency cap (default 2), a minimum
 * interval between request *starts* (the RPS gate, also where robots `Crawl-delay` is applied), and step-down: on
 * a 429/503 the effective concurrency is halved so a throttling site is hit softer instead of harder. -
 * `fetchWithRetry` wraps undici's fetch and retries only what is actually transient — 429, 502, 503, 504, and
 * network-level failures — with exponential backoff. 4xx/5xx that reflect the target page's state (404/403/500)
 * are returned once, untouched, so the caller records a finding instead of hammering the server.
 */

const RETRYABLE_CODES = new Set([429, 502, 503, 504]);
const STEPDOWN_CODES = new Set([429, 503]);
/** How many 429/503 among the last twenty answers make a 503 a busy server rather than a broken page. */
const SERVER_BUSY_OF_20 = 4;

export interface HostGateOptions {
  /** The fetch's outcome: pass an HTTP status (or 0 for network error) so 429/503 trigger step-down. */
  onOutcome?: (status: number) => void;
  /** Per-host concurrency ceiling. Default 2. */
  maxConcurrency?: number;
  /** Minimum ms between request starts on this host. Default 0. */
  minIntervalMs?: number;
  /** Called when the pace changes — slowed by a 429/503, paused after dropped connections, or back up. */
  onChange?: (s: ThrottleState) => void;
}

export interface ThrottleState {
  reason: "429" | "503" | "drops" | "recovered";
  concurrency: number;
  maxConcurrency: number;
  intervalMs: number;
  pausedMs: number;
}

/** Answers in a row that never arrived (status 0) before the host is paused. */
export const DROPS_BEFORE_PAUSE = 5;

interface Waiter {
  resolve: () => void;
}

export class HostGate {
  private readonly maxConcurrency: number;
  private minIntervalMs: number;
  private readonly onOutcome?: (status: number) => void;
  private inFlight = 0;
  private effectiveConcurrency: number;
  private waiters: Waiter[] = [];
  private lastStartAt = 0;
  /**
   * A throttled site is also asked less often, not only by fewer connections, and the gate finds its way back. The
   * interval doubles on each 429/503 (to 30 s at most) and the host can be paused for its Retry-After; after 20
   * answers in a row that are not throttling, one connection comes back and the interval shrinks by a fifth, never
   * below the configured one.
   */
  private intervalMs: number;
  private pausedUntil = 0;
  private calm = 0;
  /**
   * A host that stops answering (connections dropped or timed out, status 0) is not a throttling host — it sends
   * no 429 — but hitting it on is what keeps it down. After DROPS_BEFORE_PAUSE in a row the gate drops to one
   * connection and pauses: 15 s, doubling on each further series, two minutes at most. One answer of any status
   * ends the series; the calm count then brings the connections back as before.
   */
  private drops = 0;
  private dropPauseMs = 0;
  /**
   * The last twenty answers, 1 for a 429 or 503. A 429 is the site asking us to slow down and steps down at once;
   * a 503 steps down only when it is a pattern (SERVER_BUSY_OF_20 of the last twenty). Before, every 503 did: a
   * site with a few pages that always answer 503 (one in fifty, each retried twice) halved the pace three times
   * per such page while twenty calm answers won back a fifth, and the crawl sank to one page every ten seconds for
   * good.
   */
  private recent: number[] = [];
  private recentThrottled(): number { return this.recent.reduce((a, b) => a + b, 0); }
  private readonly onChange?: (s: ThrottleState) => void;

  /** Another host of the crawl asked for a longer pause between pages; the slowest one sets the pace of all. */
  atLeast(ms: number) { this.minIntervalMs = Math.max(this.minIntervalMs, ms); this.intervalMs = Math.max(this.intervalMs, ms); }

  constructor(opts: HostGateOptions = {}) {
    this.maxConcurrency = Math.max(1, opts.maxConcurrency ?? 2);
    this.effectiveConcurrency = this.maxConcurrency;
    this.minIntervalMs = Math.max(0, opts.minIntervalMs ?? 0);
    this.intervalMs = this.minIntervalMs;
    this.onOutcome = opts.onOutcome;
    this.onChange = opts.onChange;
  }

  private changed(reason: ThrottleState["reason"], pausedMs = 0): void {
    this.onChange?.({ reason, concurrency: this.effectiveConcurrency, maxConcurrency: this.maxConcurrency, intervalMs: this.intervalMs, pausedMs });
  }

  /** Connections allowed now, for status and tests. */
  get concurrency(): number { return this.effectiveConcurrency; }

  /** Stop starting requests to this host for a while (a Retry-After, or a backoff). */
  pause(ms: number): void { this.pausedUntil = Math.max(this.pausedUntil, Date.now() + Math.max(0, ms)); }

  /** The server answers 429/503 often enough (SERVER_BUSY_OF_20 of the last twenty) to be called busy. */
  get serverBusy(): boolean { return this.recentThrottled() >= SERVER_BUSY_OF_20; }

  /** The interval now in force, for status and tests. */
  get interval(): number { return this.intervalMs; }

  /**
   * Wait until this host has room, then mark the slot as taken. with `signal`, Stop ends the wait at once — a
   * pause after 429s or bot checks lasts up to two minutes, and Stop used to wait it out. An aborted wait still
   * takes the slot, so the caller's release() stays paired; the caller checks the signal and does not fetch.
   */
  async acquire(signal?: AbortSignal): Promise<void> {
    for (;;) {
      if (signal?.aborted) { this.inFlight += 1; return; }
      if (this.inFlight < this.effectiveConcurrency) {
        const now = Date.now();
        if (this.pausedUntil > now) { await wait(this.pausedUntil - now, signal); continue; }
        const elapsed = now - this.lastStartAt;
        if (elapsed >= this.intervalMs) {
          this.inFlight += 1;
          this.lastStartAt = now;
          return;
        }
        await wait(this.intervalMs - elapsed, signal);
        continue;
      }
      await new Promise<void>((resolve) => {
        const w = { resolve };
        this.waiters.push(w);
        signal?.addEventListener("abort", () => { const i = this.waiters.indexOf(w); if (i >= 0) this.waiters.splice(i, 1); resolve(); }, { once: true });
      });
    }
  }

  /** Release the slot, optionally reporting the HTTP status that came back. */
  release(status?: number): void {
    if (status !== undefined) {
      this.onOutcome?.(status);
      if (status !== 0) { this.recent.push(STEPDOWN_CODES.has(status) ? 1 : 0); if (this.recent.length > 20) this.recent.shift(); }
      if (status === 0) {
        this.calm = 0;
        if (++this.drops >= DROPS_BEFORE_PAUSE) {
          this.drops = 0;
          this.effectiveConcurrency = 1;
          this.dropPauseMs = Math.min(120_000, this.dropPauseMs ? this.dropPauseMs * 2 : 15_000);
          this.pause(this.dropPauseMs);
          this.changed("drops", this.dropPauseMs);
        }
      } else if (STEPDOWN_CODES.has(status) && (status === 429 || this.recentThrottled() >= SERVER_BUSY_OF_20)) {
        this.drops = 0;
        this.effectiveConcurrency = Math.max(1, Math.floor(this.effectiveConcurrency / 2));
        this.intervalMs = Math.min(30_000, Math.max(this.intervalMs * 2, 500));
        this.calm = 0;
        this.changed(String(status) as "429" | "503");
      } else if (STEPDOWN_CODES.has(status)) {
        // A lone 503 (a broken page, not a busy server): no step down, and not a calm answer either.
        this.drops = 0;
      } else {
        this.drops = 0;
        if (++this.calm >= 20) {
          this.calm = 0;
          this.dropPauseMs = 0;
          const before = this.effectiveConcurrency + "/" + this.intervalMs;
          if (this.effectiveConcurrency < this.maxConcurrency) {
            this.effectiveConcurrency += 1;
            // The connection that just came back takes a waiter now, not at the next release.
            this.waiters.shift()?.resolve();
          }
          if (this.intervalMs > this.minIntervalMs) { const next = Math.floor(this.intervalMs * 0.8); this.intervalMs = next - this.minIntervalMs < 50 ? this.minIntervalMs : next; }
          if (before !== this.effectiveConcurrency + "/" + this.intervalMs) this.changed("recovered");
        }
      }
    }
    this.inFlight = Math.max(0, this.inFlight - 1);
    const next = this.waiters.shift();
    if (next) next.resolve();
  }

  /** Number of requests currently in flight on this host. */
  get current(): number {
    return this.inFlight;
  }
}

export interface FetchRetryOptions {
  headers?: Record<string, string>;
  /** Inject a fetch implementation for tests. Defaults to globalThis.fetch. */
  fetchImpl?: typeof fetch;
  /** Max attempts including the first. Default 3. */
  maxRetries?: number;
  /** Initial backoff ms. Default 250. */
  baseDelayMs?: number;
  /** Per-attempt timeout ms. Default 15000. */
  timeoutMs?: number;
  signal?: AbortSignal;
  /** Called before each retry attempt, for logging. */
  onRetry?: (attempt: number, reason: string) => void;
}

export interface FetchRetryResult {
  status: number;
  ok: boolean;
  headers: Headers;
  /** Raw bytes; the caller decides how to interpret them. */
  bytes: Uint8Array;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** A sleep that a signal ends early (HostGate.acquire). */
function wait(ms: number, signal?: AbortSignal): Promise<void> {
  if (!signal) return new Promise((r) => setTimeout(r, ms));
  return new Promise((r) => {
    if (signal.aborted) return r();
    const done = () => { clearTimeout(t); signal.removeEventListener("abort", done); r(); };
    const t = setTimeout(done, ms);
    signal.addEventListener("abort", done, { once: true });
  });
}

function isTransientError(status: number | undefined, error?: unknown): boolean {
  if (status !== undefined) return RETRYABLE_CODES.has(status);
  if (error instanceof Error) {
    const message = error.message;
    return (
      message.includes("ECONNRESET") ||
      message.includes("ETIMEDOUT") ||
      message.includes("fetch failed") ||
      message === "aborted"
    );
  }
  return false;
}

/**
 * Fetch a URL once, retrying transient failures with exponential backoff. Returns null when every attempt failed
 * or was aborted; otherwise the last response (a non-retryable status like 404 is returned after the first try).
 */
export async function fetchWithRetry(
  url: string,
  opts: FetchRetryOptions = {}
): Promise<FetchRetryResult | null> {
  const fetchImpl = opts.fetchImpl ?? globalThis.fetch;
  const maxRetries = Math.max(1, opts.maxRetries ?? 3);
  const baseDelayMs = opts.baseDelayMs ?? 250;
  const timeoutMs = opts.timeoutMs ?? 15_000;

  for (let attempt = 1; attempt <= maxRetries; attempt += 1) {
    let response: Response | undefined;
    let error: unknown;
    try {
      const signal = opts.signal
        ? AbortSignal.any([AbortSignal.timeout(timeoutMs), opts.signal])
        : AbortSignal.timeout(timeoutMs);
      response = await fetchImpl(url, { headers: opts.headers, signal });
    } catch (err) {
      error = err;
    }

    if (response) {
      if (!RETRYABLE_CODES.has(response.status)) {
        const bytes = new Uint8Array(await response.arrayBuffer());
        return { status: response.status, ok: response.ok, headers: response.headers, bytes };
      }
      if (attempt === maxRetries) {
        const bytes = new Uint8Array(await response.arrayBuffer());
        return { status: response.status, ok: response.ok, headers: response.headers, bytes };
      }
      opts.onRetry?.(attempt, `HTTP ${response.status}`);
      const bytes = new Uint8Array(await response.arrayBuffer());
      void bytes;
    } else if (isTransientError(undefined, error)) {
      if (attempt === maxRetries) return null;
      opts.onRetry?.(attempt, error instanceof Error ? error.message : String(error));
    } else {
      // Non-transient network error (e.g. invalid URL): give up immediately.
      return null;
    }

    const delay = baseDelayMs * 2 ** (attempt - 1) + Math.random() * baseDelayMs;
    await sleep(delay);
  }
  return null;
}
