import { domainToASCII } from "node:url";

/**
 * Sites this crawler does not work with: hosts under the country-code domains of Russia and Belarus, because of
 * Russia's war of aggression against Ukraine and the sanctions against both. Decided by the host's last label only,
 * after IDN normalisation: shop.example.ru is refused; example.run and example.ru.com are not. No lookups, no network.
 */
const REFUSED = new Set(["ru", "su", "by", "xn--p1ai", "xn--90ais"]);

export function lastLabel(host: string): string {
  let h = String(host || "").trim().replace(/^\[|\]$/g, "").replace(/\.+$/, "");
  if (!h) return "";
  h = (domainToASCII(h.toLowerCase()) || h).toLowerCase();
  return h.slice(h.lastIndexOf(".") + 1);
}
export const isRefusedHost = (host: string): boolean => REFUSED.has(lastLabel(host));

/** The same for a URL, or for an address typed without a scheme ("example.com/page"). */
export function isRefusedUrl(input: string | URL): boolean {
  const s = typeof input === "string" ? input.trim() : input.href;
  if (!s) return false;
  try { return isRefusedHost(new URL(/^[a-z][a-z0-9+.-]*:/i.test(s) ? s : `https://${s}`).hostname); } catch { return false; }
}

export const REFUSED_CODE = "sanctioned_domain";
export const REFUSED_TEXT = "GLLmolfar does not work with sites in the .ru and .by domains: Russia's war of aggression against Ukraine and the sanctions against Russia and Belarus.";
export class RefusedSiteError extends Error {
  readonly code = REFUSED_CODE;
  constructor(public readonly url: string) { super(REFUSED_TEXT); }
}
export function assertAllowedUrl(url: string | URL): void {
  if (isRefusedUrl(url)) throw new RefusedSiteError(typeof url === "string" ? url : url.href);
}
