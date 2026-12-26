/** The most pages one crawl reads: a crawl is held in memory while it runs. */
export const HARD_URL_LIMIT = 1_000_000;

export function effectiveLimit(requested: number | undefined): number {
  if (!requested || !Number.isFinite(requested)) return HARD_URL_LIMIT;
  return Math.max(1, Math.min(HARD_URL_LIMIT, Math.floor(requested)));
}
