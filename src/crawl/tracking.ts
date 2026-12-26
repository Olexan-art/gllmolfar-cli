/** Query parameters that only say where a visitor came from (campaign tags, ad click ids). */
export const TRACKING_PREFIX = "utm_";
export const TRACKING_PARAMS = ["gclid", "gbraid", "wbraid", "dclid", "fbclid", "msclkid", "yclid", "twclid", "ttclid", "igshid", "li_fat_id", "mc_cid", "mc_eid", "_ga", "_gl", "_hsenc", "_hsmi", "mkt_tok", "ref_src"];

const isTracking = (key: string) => { const k = key.toLowerCase(); return k.startsWith(TRACKING_PREFIX) || TRACKING_PARAMS.includes(k); };

/** The URL without tracking parameters or a fragment; the input as it was when it does not parse. */
export function withoutTracking(url: string): string {
  try {
    const u = new URL(url);
    for (const k of [...u.searchParams.keys()]) if (isTracking(k)) u.searchParams.delete(k);
    u.hash = "";
    return u.href;
  } catch {
    return url;
  }
}

/** True when the URL carries at least one tracking parameter. */
export function hasTracking(url: string): boolean {
  try { return [...new URL(url).searchParams.keys()].some(isTracking); } catch { return false; }
}
