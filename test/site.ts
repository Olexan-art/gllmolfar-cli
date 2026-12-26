/** A small shop served on this computer, with known faults, for the tests to crawl. Nothing outside is asked. */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

export interface Site { url: string; hits: Map<string, number>; agents: Set<string>; close(): Promise<void> }
const words = (seed: string, n: number) => Array.from({ length: n }, (_, i) => `${seed}${i % 17} word${(i * 7) % 31}`).join(" ");

export async function site(o: { products?: number; robots?: string | null; delay?: number; badEvery?: number; sections?: boolean; found?: boolean; loops?: boolean } = {}): Promise<Site> {
  const N = o.products ?? 30, hits = new Map<string, number>(), agents = new Set<string>();
  const html = (title: string, body: string, head = "") => `<!doctype html><html lang="en"><head><title>${title}</title><meta name="description" content="About ${title}">${head}</head><body><nav><a href="/">Home</a><a href="/about">About</a><a href="/blog/">Blog</a><a href="/shop/">Shop</a></nav><main><h1>${title}</h1>${body}</main></body></html>`;
  const server: Server = createServer((q, r) => {
    const path = (q.url ?? "/").split("?")[0]!; hits.set(path, (hits.get(path) ?? 0) + 1); agents.add(String(q.headers["user-agent"]));
    const send = (s: number, b: string, h: Record<string, string> = {}) => setTimeout(() => { r.writeHead(s, { "content-type": "text/html; charset=utf-8", ...h }); r.end(b); }, o.delay ?? 0);
    const base = `http://${q.headers.host}`;
    if (path === "/robots.txt") return o.robots === null ? send(404, "") : send(200, o.robots ?? `User-agent: *\nDisallow: /private/\nSitemap: ${base}/sitemap.xml\n`, { "content-type": "text/plain" });
    if (path === "/sitemap.xml") return send(200, `<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${["/", "/about", "/blog/", "/shop/", ...Array.from({ length: 5 }, (_, i) => `/blog/post-${i}`), ...Array.from({ length: N }, (_, i) => `/shop/item-${i}`)].map((p) => `<url><loc>${base}${p}</loc></url>`).join("")}</urlset>`, { "content-type": "application/xml" });
    if (path === "/") return send(200, html("Small shop", `<p>${words("home", 80)}</p><a href="/old">Old</a><a href="/gone">Gone</a><a href="/hidden">Hidden</a><a href="/private/x">Private</a><a href="http://example.invalid/">Plain</a>${o.loops ? '<a href="/loop-1">Loop</a><a href="/two-1">Two</a><a href="/self">Self</a><a href="/hops-1">Hops</a>' : ""}`));
    // a circle of 12, a circle of 2, a page that sends to itself, and ten redirects that do arrive
    const loop = /^\/(loop|two|hops)-(\d+)$/.exec(path), last = { loop: 12, two: 2, hops: 11 }[loop?.[1] ?? ""];
    if (o.loops && loop && last) return loop[1] === "hops" && +loop[2]! === last ? send(200, html("Arrived", `<p>${words("arrived", 90)}</p>`)) : send(302, "", { location: `/${loop[1]}-${(+loop[2]! % last) + 1}` });
    if (o.loops && path === "/self") return send(302, "", { location: "/self" });
    if (path === "/about") return send(200, html("About us", `<p>${words("about", 90)}</p>`));
    if (path === "/gone" && o.found) return send(200, html("Found again", `<p>${words("found", 90)}</p>`));
    if (path === "/hidden") return send(200, html("Hidden", `<p>${words("hidden", 60)}</p>`, '<meta name="robots" content="noindex">'));
    if (path === "/old") return send(301, "", { location: "/about" });
    if (path === "/blog/") return send(200, html("Blog", `<p>${words("blog", 60)}</p>${Array.from({ length: 5 }, (_, i) => `<a href="/blog/post-${i}">Post ${i}</a>`).join("")}`));
    const post = /^\/blog\/post-(\d)$/.exec(path); if (post) return send(200, html(+post[1]! < 2 ? "Same post" : `Post ${post[1]}`, `<p>${words(`post${post[1]}x`, 120)}</p>`));
    if (path === "/shop/") return send(200, html("Shop", `<p>${words("shop", 60)}</p>${Array.from({ length: N }, (_, i) => `<a href="/shop/item-${i}">Item ${i}</a>`).join("")}`));
    const item = /^\/shop\/item-(\d+)$/.exec(path); if (item && +item[1]! < N) return o.badEvery && +item[1]! % o.badEvery === 0 ? send(500, "broken") : send(200, html(`Item ${item[1]}`, `<p>${words(`item${item[1]}x`, 90)}</p>${o.sections ? `<h2>Care of lamp${item[1]}y glass</h2><p>${`lamp${item[1]}y `.repeat(25)}${words("care", 30)}</p>` : ""}`));
    return send(404, html("Not found", "<p>Nothing here</p>"));
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  if (!process.argv[1]?.endsWith("site.ts")) server.unref(); // a failed test that never closes it must not keep the run waiting for ever
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, hits, agents, close: () => new Promise((ok) => { server.closeAllConnections(); server.close(() => ok()); }) };
}
if (process.argv[1]?.endsWith("site.ts")) { const s = await site({ products: Number(process.argv[2] ?? 30), delay: Number(process.argv[3] ?? 0), badEvery: Number(process.argv[4] ?? 0) }); console.log(s.url); }
