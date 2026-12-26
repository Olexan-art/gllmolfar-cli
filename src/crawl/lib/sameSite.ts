/**
 * Whether two URLs belong to the same site. Lives in its own module so it can be tested without importing the
 * crawler, which opens a database connection on load. It reported a one-page site rather than a mismatch, which is
 * a wrong answer delivered confidently.
 */

/** The hostname a URL belongs to, with the www prefix removed. */
export function siteHost(url: string): string | null {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return null;
  }
}

export function isSameSite(url1: string, url2: string): boolean {
  const a = siteHost(url1);
  const b = siteHost(url2);
  return a !== null && a === b;
}
