import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { crawlSite } from "../../src/crawl/crawl.js";
import type { PageRecord } from "../../src/crawl/record.js";

/*
 * The redirect was marked as in the sitemap through its destination's entry (sitemaps.nonIndexableIn listed /geo);
 * it must be in the sitemap only when the sitemap lists its own address. The destination keeps its own inlinks,
 * depth and sitemap entry. Both orders of discovery: the redirect reached before the destination, and after it.
 */
const P = ["/p1", "/p2", "/p3", "/p4", "/p5"];
function site(order: "oldFirst" | "newFirst", listed: string[]) {
  let base = "";
  const page = (title: string, links: string[]) => `<html><head><title>${title}</title></head><body><p>${title} page with a few words of text.</p>${links.map((l) => `<a href="${l}">${l}</a>`).join(" ")}</body></html>`;
  const home = order === "oldFirst" ? ["/x", ...P] : [...P, "/x"];
  const s = http.createServer((req, res) => {
    const u = (req.url ?? "/").split("?")[0];
    if (u === "/robots.txt") { res.writeHead(200, { "content-type": "text/plain" }); res.end(`User-agent: *\nAllow: /\nSitemap: ${base}/sitemap.xml`); return; }
    if (u === "/sitemap.xml") { res.writeHead(200, { "content-type": "application/xml" }); res.end(`<?xml version="1.0"?><urlset>${listed.map((p) => `<url><loc>${base}${p}</loc></url>`).join("")}</urlset>`); return; }
    if (u === "/old") { res.writeHead(308, { location: "/new" }); res.end(); return; }
    const body = u === "/" ? page("Home", home) : u === "/x" ? page("X", ["/old"]) : P.includes(u) ? page(u, ["/new"]) : u === "/new" ? page("New", ["/"]) : null;
    if (body === null) { res.writeHead(404, { "content-type": "text/html" }); res.end("<html><body>404</body></html>"); return; }
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(req.method === "HEAD" ? undefined : body);
  });
  return {
    start: () => new Promise<string>((r) => s.listen(0, "127.0.0.1", () => { base = `http://127.0.0.1:${(s.address() as AddressInfo).port}`; r(base); })),
    close: () => s.close(),
  };
}
const byPath = (pages: PageRecord[]) => new Map(pages.map((p) => [new URL(p.url).pathname, p]));

for (const order of ["oldFirst", "newFirst"] as const) {
  test(`a redirect keeps its own inlinks and sitemap entry; its destination keeps its own (${order})`, async () => {
    const s = site(order, ["/", "/x", ...P, "/new"]);
    const base = await s.start();
    try {
      const { pages } = await crawlSite({ startUrl: base + "/", mode: "spider", maxPages: 50, maxRps: 100, concurrency: 1, timeoutMs: 3000 });
      const m = byPath(pages);
      const old = m.get("/old")!, neu = m.get("/new")!;
      assert.ok(old && neu, "both the redirect and its destination are pages of the crawl");
      assert.equal(pages.filter((p) => new URL(p.url).pathname === "/new").length, 1, "the destination is crawled once");
      assert.equal(old.status, 308);
      assert.equal(old.finalUrl, base + "/new");
      assert.equal(neu.status, 200);
      // The redirect: linked from /x only, not in the sitemap (the sitemap lists /new, not /old)
      assert.equal(old.inlinks, 1);
      assert.equal(old.uniqueInlinks, 1);
      assert.equal(old.inSitemap, false, "the redirect is not in the sitemap through its destination's entry");
      assert.equal(old.depth, 2);
      // The destination: five direct links and one through the redirect, in the sitemap, two clicks from home
      assert.equal(neu.inlinks, 6);
      assert.equal(neu.uniqueInlinks, 6);
      assert.equal(neu.inSitemap, true);
      assert.equal(neu.depth, 2);
      const nonIndexableIn = pages.filter((p) => p.inSitemap && p.status !== 0 && !(p.status === 200 && p.indexable)).map((p) => new URL(p.url).pathname);
      assert.deepEqual(nonIndexableIn, []);
    } finally { s.close(); }
  });
}

test("a redirect the sitemap lists by its own address is in the sitemap", async () => {
  const s = site("oldFirst", ["/", "/x", ...P, "/new", "/old"]);
  const base = await s.start();
  try {
    const { pages } = await crawlSite({ startUrl: base + "/", mode: "spider", maxPages: 50, maxRps: 100, concurrency: 1, timeoutMs: 3000 });
    const m = byPath(pages);
    assert.equal(m.get("/old")!.inSitemap, true);
    assert.equal(m.get("/new")!.inSitemap, true);
  } finally { s.close(); }
});
