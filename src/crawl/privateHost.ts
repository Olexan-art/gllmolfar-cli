/**
 * Every IPv6 literal is now expanded to its eight groups, and the forms that carry an IPv4 address (mapped,
 * compatible, SIIT, NAT64) are decoded and judged by the same IPv4 rules.
 */

import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { Agent, fetch as undiciFetch } from "undici";
import { isRefusedUrl, RefusedSiteError } from "./zone.js";

function privateV4(a: number, b: number): boolean {
  return a === 127 || a === 10 || a === 0 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31)
    || (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127);
}

function parseV4(s: string): [number, number, number, number] | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(s);
  if (!m) return null;
  const p = [+m[1]!, +m[2]!, +m[3]!, +m[4]!] as [number, number, number, number];
  return p.every((n) => n <= 255) ? p : null;
}

/** An IPv6 literal (no brackets, no zone) as eight 16-bit groups; null when it is not one. */
export function expandIPv6(input: string): number[] | null {
  let s = input.toLowerCase();
  const zone = s.indexOf("%");
  if (zone >= 0) s = s.slice(0, zone);
  if (!s.includes(":")) return null;
  const tail = /^(.*:)(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/.exec(s);
  if (tail) {
    const v4 = parseV4(tail[2]!);
    if (!v4) return null;
    s = tail[1]! + ((v4[0] << 8) | v4[1]).toString(16) + ":" + ((v4[2] << 8) | v4[3]).toString(16);
  }
  const halves = s.split("::");
  if (halves.length > 2) return null;
  const part = (x: string) => (x === "" ? [] : x.split(":"));
  const head = part(halves[0]!), rest = halves.length === 2 ? part(halves[1]!) : [];
  const groups = [...head, ...(halves.length === 2 ? Array(8 - head.length - rest.length).fill("0") : []), ...rest];
  if (groups.length !== 8 || (halves.length === 2 && head.length + rest.length > 7)) return null;
  const out: number[] = [];
  for (const g of groups) {
    if (!/^[0-9a-f]{1,4}$/.test(g)) return null;
    out.push(parseInt(g, 16));
  }
  return out;
}

function privateV6(g: number[]): boolean {
  const zero = (from: number, to: number) => g.slice(from, to).every((x) => x === 0);
  const v4 = () => privateV4(g[6]! >> 8, g[6]! & 0xff);
  // ::/128,::1 and IPv4-compatible::a.b.c.d (also::XXXX:XXXX):
  if (zero(0, 6)) return v4();
  // IPv4-mapped::ffff:a.b.c.d /::ffff:XXXX:XXXX
  if (zero(0, 5) && g[5] === 0xffff) return v4();
  // SIIT::ffff:0:a.b.c.d
  if (zero(0, 4) && g[4] === 0xffff && g[5] === 0) return v4();
  // NAT64 well-known prefix 64:ff9b::/96 carries an IPv4 address in its last 32 bits
  if (g[0] === 0x64 && g[1] === 0xff9b && zero(2, 6)) return v4();
  // NAT64 local-use 64:ff9b:1::/48 is a local network by definition
  if (g[0] === 0x64 && g[1] === 0xff9b && g[2] === 1) return true;
  // Unique local fc00::/7, link-local fe80::/10, site-local fec0::/10 (deprecated, still routed locally)
  return (g[0]! & 0xfe00) === 0xfc00 || (g[0]! & 0xffc0) === 0xfe80 || (g[0]! & 0xffc0) === 0xfec0;
}

/**
 * A host written as a loopback, private, link-local or unspecified address (an IP literal or localhost; names are
 * not resolved).
 */
export function isPrivateHost(host: string): boolean {
  const h = host.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (h === "localhost" || h.endsWith(".localhost")) return true;
  const v4 = parseV4(h);
  if (v4) return privateV4(v4[0], v4[1]);
  const v6 = expandIPv6(h);
  return v6 ? privateV6(v6) : false;
}

/** Replaced in tests, where no name may be asked of the network. */
export const dns = { addresses: async (host: string): Promise<string[]> => (await lookup(host, { all: true })).map((a) => a.address) };
const asked = new Map<string, { at: number; private: Promise<boolean> }>();
/**
 * Does this address lead into a local network: written so, or a name that resolves there (169.254.169.254.nip.io)?
 * A name that does not resolve is not private; the request itself then says what is wrong. The answer is kept for
 * ten seconds. The request itself goes only to an address checked at the moment of connecting (webFetch).
 */
export async function leadsPrivate(url: string): Promise<boolean> {
  let host: string; try { host = new URL(url).hostname; } catch { return false; }
  if (isPrivateHost(host)) return true;
  if (parseV4(host) || host.startsWith("[")) return false;
  const now = Date.now(), had = asked.get(host); if (had && now - had.at < 10_000) return had.private;
  if (asked.size > 1000) asked.clear();
  const answer = dns.addresses(host).then((l) => l.some(isPrivateHost), () => false); asked.set(host, { at: now, private: answer });
  return answer;
}
const trusted = new Map<string, boolean>();
/**
 * May a request that began at `from` go to `to`? A site that was in the local network from the start may stay there
 * (the person typed it); a public one may not lead there, by a redirect or by a new answer for its own name.
 */
export async function mayFetch(from: string, to: string): Promise<boolean> {
  return (await startsLocal(from)) || !(await leadsPrivate(to));
}
async function startsLocal(from: string): Promise<boolean> {
  let host: string; try { host = new URL(from).hostname; } catch { return true; }
  let open = trusted.get(host); if (open === undefined) trusted.set(host, (open = await leadsPrivate(from)));
  return open;
}

/**
 * Connections of a public site. The name is resolved here, once, and the connection is made to the very addresses
 * that were checked: a name that says a public address to the check and a local one to the request gets nowhere.
 */
const publicOnly = new Agent({ connect: { lookup: (host, o, done) => {
  dns.addresses(host).then((l) => {
    const bad = l.find(isPrivateHost); if (bad !== undefined || !l.length) return done(new Error(l.length ? "The name leads to a private address" : "The name has no address"), "", 0);
    const all = l.map((address) => ({ address, family: isIP(address) })), fit = o.family === 4 || o.family === 6 ? all.filter((a) => a.family === o.family) : all;
    if (!fit.length) return done(new Error("The name has no address of this kind"), "", 0);
    if (o.all) (done as unknown as (e: null, l: typeof all) => void)(null, fit); else done(null, fit[0]!.address, fit[0]!.family);
  }, (e: NodeJS.ErrnoException) => done(e, "", 0));
} } }), anywhere = new Agent();
/** Replaced in tests. */
export const web = { fetch: undiciFetch as unknown as typeof fetch };
/** One request of the crawl, redirects not followed. `from` is the site it belongs to, as in mayFetch. */
export async function webFetch(from: string, url: string, init: RequestInit): Promise<Response> {
  // through a proxy the proxy resolves names, so there is no address to check
  if (process.env.NODE_USE_ENV_PROXY === "1") return fetch(url, { ...init, redirect: "manual" });
  return web.fetch(url, { ...init, redirect: "manual", dispatcher: (await startsLocal(from)) ? anywhere : publicOnly } as RequestInit);
}

export class PrivateRedirectError extends Error {
  constructor(public readonly url: string) { super("Redirect to a private address"); }
}

/** Fetch() that follows redirects itself and checks every hop. "follow", which no check could see. */
export async function guardedFetch(
  url: string,
  init: RequestInit & { trustFrom?: string; maxHops?: number; stay?: (url: string) => boolean } = {}
): Promise<{ res: Response; finalUrl: string; left?: string }> {
  const { trustFrom = url, maxHops = 10, stay, ...rest } = init;
  let current = url;
  for (let hop = 0; hop <= maxHops; hop++) {
    if (!(await mayFetch(trustFrom, current))) throw new PrivateRedirectError(current);
    // A refused host (./zone.ts) is not requested, also as a redirect target
    if (isRefusedUrl(current)) throw new RefusedSiteError(current);
    const res = await webFetch(trustFrom, current, rest);
    const loc = res.headers.get("location");
    if (res.status >= 300 && res.status < 400 && loc) {
      await res.body?.cancel().catch(() => undefined);
      const to = new URL(loc, current).href;
      // a target the caller does not want is named, not requested
      if (stay && !stay(to)) return { res, finalUrl: current, left: to };
      current = to;
      continue;
    }
    return { res, finalUrl: current };
  }
  throw new Error(`Redirect loop (${maxHops} hops)`);
}

/**
 * A site's robots.txt or sitemap is its own word: read with.text() or.arrayBuffer(), a body that never ends, or
 * one sent with Content-Encoding: gzip that inflates to gigabytes (fetch decompresses it on the fly), filled the
 * memory first.
 */
export async function readCapped(res: Response, max: number, o: { truncate?: boolean } = {}): Promise<Uint8Array | null> {
  const declared = Number(res.headers.get("content-length")) || 0;
  if (declared > max && !o.truncate) { await res.body?.cancel().catch(() => undefined); return null; }
  if (!res.body) return new Uint8Array(0);
  const reader = res.body.getReader(), parts: Uint8Array[] = [];
  let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (n + value.byteLength > max) {
      await reader.cancel().catch(() => undefined);
      if (!o.truncate) return null;
      parts.push(value.subarray(0, max - n)); n = max;
      break;
    }
    n += value.byteLength;
    parts.push(value);
  }
  const out = new Uint8Array(n);
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.byteLength; }
  return out;
}

/**
 * The body as UTF-8 text, at most `max` bytes of it (truncated, never refused): for pages and files read only in
 * part.
 */
export async function textCapped(res: Response, max: number): Promise<string> {
  const b = await readCapped(res, max, { truncate: true });
  return b ? Buffer.from(b).toString("utf8") : "";
}
