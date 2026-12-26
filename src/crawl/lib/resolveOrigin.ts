import { CRAWLER_UA } from "../ua.js";
import { siteHost } from "./sameSite.js";
import { guardedFetch, readCapped } from "../privateHost.js";
/**
 * Where a site actually lives: apex or www, http or https. So the crawl reported no robots.txt, no declared
 * sitemaps and no Crawl-delay for a site that publishes all three. Nothing was broken; we were asking the wrong
 * host. A person entering a domain is naming a site, not an origin. Which of the four spellings answers is the
 * site's business, and finding out is one request. The home page is the probe, because that is the URL every site
 * redirects correctly — it is the one they care about. Guessing from robots.txt would fail on exactly the case
 * this exists to solve.
 */

export interface ResolvedOrigin {
  /** The origin to use from here on, e.g. `https://www.example.com`. */
  origin: string;
  /** The URL as given, so a log can say what changed. */
  requested: string;
  /** True when the site sent us somewhere other than what was asked for. */
  redirected: boolean;
  /** Origins that answered at all, best first. Empty when nothing did. */
  reachable: string[];
}

function originOf(url: string): string | null {
  try {
    const parsed = new URL(url);
    return `${parsed.protocol}//${parsed.host}`;
  } catch {
    return null;
  }
}

/** The spellings of one site, in the order worth trying. */
function candidates(input: string): string[] {
  let parsed: URL;
  try {
    parsed = new URL(input.includes("://") ? input : `https://${input}`);
  } catch {
    return [];
  }
  // a port typed by the person names one server: what answers on the usual ports of that host is another site
  if (parsed.port) return [`${parsed.protocol}//${parsed.host}`];
  const host = parsed.hostname.replace(/^www\./i, "");
  const list = [
    `${parsed.protocol}//${parsed.host}`,
    `https://${host}`,
    `https://www.${host}`,
    // Http last, and only as a fallback: a site that still answers only on http is rare, and trying it first would
    // downgrade every other one.
    `http://${host}`,
    `http://www.${host}`,
  ];
  return [...new Set(list)];
}

async function probe(origin: string, timeoutMs: number): Promise<string | null> {
  try {
    const home = siteHost(origin);
    const { res: response, finalUrl, left } = await guardedFetch(`${origin}/`, {
      headers: { "User-Agent": CRAWLER_UA },
      signal: AbortSignal.timeout(timeoutMs),
      stay: (u) => siteHost(u) === home,
    });
    if (!response.ok && !left) return null;
    // The spelling it *landed* on (www, https). A home page that leads to another domain changes nothing: the
    // person named this one, and the other is not requested.
    return originOf(finalUrl) || origin;
  } catch {
    return null;
  }
}

export async function resolveSiteOrigin(
  input: string,
  opts?: { timeoutMs?: number }
): Promise<ResolvedOrigin> {
  const timeoutMs = opts?.timeoutMs ?? 8000;
  const requested = originOf(input.includes("://") ? input : `https://${input}`) || input;
  const reachable: string[] = [];

  for (const candidate of candidates(input)) {
    const landed = await probe(candidate, timeoutMs);
    if (!landed) continue;
    if (!reachable.includes(landed)) reachable.push(landed);
    return {
      origin: landed,
      requested,
      redirected: landed !== requested,
      reachable,
    };
  }

  /*
   * Nothing answered. Return the requested origin rather than throwing: the caller is a crawl, and a crawl that
   * refuses to start because a probe timed out is worse than one that tries and reports what it found.
   */
  return { origin: requested, requested, redirected: false, reachable };
}

/** Robots.txt and the like: Google reads 500 KiB of a robots.txt; 10 MB is far past any real one. */
const FROM_SITE_MAX_BYTES = 10 * 1024 * 1024;
/**
 * Fetch a path from a site, trying the other spelling of the host if the first one does not answer. One retry
 * against the sibling host costs a request and removes a whole class of false "not found".
 */
export async function fetchFromSite(
  origin: string,
  path: string,
  opts?: { timeoutMs?: number }
): Promise<{ response: Response; text: string; origin: string } | null> {
  const timeoutMs = opts?.timeoutMs ?? 5000;
  const attempts = [origin, siblingOrigin(origin)].filter(Boolean) as string[];

  for (const base of attempts) {
    try {
      const { res: response } = await guardedFetch(`${base}${path}`, {
        headers: { "User-Agent": CRAWLER_UA },
        signal: AbortSignal.timeout(timeoutMs),
        trustFrom: origin,
      });
      if (!response.ok) continue;
      const bytes = await readCapped(response, FROM_SITE_MAX_BYTES);
      if (!bytes) continue;
      return { response, text: Buffer.from(bytes).toString("utf8"), origin: base };
    } catch {
    }
  }
  return null;
}

/** `https://example.com` ↔ `https://www.example.com`. */
export function siblingOrigin(origin: string): string | null {
  try {
    const parsed = new URL(origin);
    const host = parsed.hostname.toLowerCase();
    parsed.hostname = host.startsWith("www.") ? host.slice(4) : `www.${host}`;
    return `${parsed.protocol}//${parsed.host}`;
  } catch {
    return null;
  }
}
