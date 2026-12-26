import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import zlib from "node:zlib";
import { parseRobotsText, discoverSitemapUrls } from "../../src/crawl/lib/discovery.js";
import { siteFacts } from "../../src/crawl/crawl.js";
import type { PageRecord } from "../../src/crawl/record.js";

test("a Sitemap line after another bot's group still counts (RFC 9309: it belongs to no group)", () => {
  const r = parseRobotsText("User-agent: *\nDisallow: /cart/\n\nUser-agent: GPTBot\nDisallow: /\n\nSitemap: https://example.com/sitemap_index.xml\n");
  assert.deepEqual(r.sitemaps, ["https://example.com/sitemap_index.xml"]);
  assert.deepEqual(r.disallowedPaths, ["/cart/"]);
});

test("discovery records each sitemap file: how it was found, what it lists, its newest lastmod, its error", async () => {
  const srv = http.createServer((req, res) => {
    const base = `http://127.0.0.1:${(srv.address() as { port: number }).port}`;
    const set = (urls: string[], lastmod: string) => `<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls.map((u) => `<url><loc>${base}${u}</loc><lastmod>${lastmod}</lastmod></url>`).join("")}</urlset>`;
    if (req.url === "/index.xml") { res.writeHead(200, { "content-type": "application/xml" }); res.end(`<?xml version="1.0"?><sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><sitemap><loc>${base}/a.xml</loc></sitemap><sitemap><loc>${base}/b.xml.gz</loc></sitemap><sitemap><loc>${base}/gone.xml</loc></sitemap></sitemapindex>`); return; }
    if (req.url === "/a.xml") { res.writeHead(200, { "content-type": "application/xml" }); res.end(set(["/1", "/2", "/3"], "2026-11-20")); return; }
    if (req.url === "/b.xml.gz") { res.writeHead(200, { "content-type": "application/gzip" }); res.end(zlib.gzipSync(set(["/4", "/5"], "2025-03-09"))); return; }
    res.writeHead(404); res.end("no");
  });
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", () => r()));
  const origin = `http://127.0.0.1:${(srv.address() as { port: number }).port}`;
  try {
    const seen: Array<[number, string]> = [];
    const d = await discoverSitemapUrls({ origin, robots: parseRobotsText(`Sitemap: ${origin}/index.xml\n`), onUrls: (u, file) => seen.push([u.length, file]) });
    const by = new Map((d.files ?? []).map((f) => [f.url.replace(origin, ""), f]));
    assert.equal(by.get("/index.xml")?.via, "robots");
    assert.equal(by.get("/index.xml")?.kind, "index");
    assert.equal(by.get("/index.xml")?.count, 3);
    assert.deepEqual([by.get("/a.xml")?.via, by.get("/a.xml")?.kind, by.get("/a.xml")?.count, by.get("/a.xml")?.lastmod], ["index", "urlset", 3, "2026-11-20"]);
    assert.equal(by.get("/a.xml")?.parent, `${origin}/index.xml`);
    assert.deepEqual([by.get("/b.xml.gz")?.count, by.get("/b.xml.gz")?.gz], [2, true]);
    assert.deepEqual([by.get("/gone.xml")?.kind, by.get("/gone.xml")?.error, by.get("/gone.xml")?.via], ["error", "HTTP 404", "index"]);
    assert.ok(seen.some(([n, f]) => n === 3 && f.endsWith("/a.xml")));
  } finally { srv.close(); }
});

test("site facts: median response, pages missing from the sitemaps, languages, the start page's headers", () => {
  const pg = (url: string, o: Partial<PageRecord>): PageRecord => ({ url, finalUrl: url, status: 200, isHtml: true, indexable: true, inSitemap: true, responseMs: 100, lang: "en", hreflang: [], headers: {}, redirectChain: [], source: "link", ...o } as PageRecord);
  const f = siteFacts([
    pg("https://x.test/", { source: "start", responseMs: 300, headers: { server: "nginx", "cf-ray": "1", "set-cookie": "secret" }, redirectChain: [{ url: "http://x.test/", status: 301 }] }),
    pg("https://x.test/a", { responseMs: 1500, inSitemap: false, lang: "uk-UA" }),
    pg("https://x.test/b", { indexable: false }),
    pg("https://x.test/c.pdf", { isHtml: false }),
  ], "https://x.test/");
  assert.equal(f.html, 3);
  assert.equal(f.medianMs, 300);
  assert.equal(f.slow, 1);
  assert.equal(f.notInSitemap, 1);
  // /b only - a listed PDF that answers 200 can be indexed; a noindex header on it would count
  assert.equal(f.listedNoIndex, 1);
  assert.deepEqual(f.langs, [["en", 2], ["uk", 1]]);
  assert.deepEqual(f.start?.headers, { server: "nginx", "cf-ray": "1" });
  assert.deepEqual(f.start?.chain, [{ url: "http://x.test/", status: 301 }]);
});

test("site facts (0.9.121 review): redirects and errors in a sitemap are counted, no answer is not; the median is a true median", () => {
  const pg = (url: string, o: Partial<PageRecord>): PageRecord => ({ url, finalUrl: url, status: 200, isHtml: true, indexable: true, inSitemap: true, responseMs: 100, lang: "en", hreflang: [], headers: {}, redirectChain: [], source: "link", ...o } as PageRecord);
  const f = siteFacts([
    pg("https://x.test/", { source: "start", responseMs: 200 }),
    pg("https://x.test/old", { status: 301, isHtml: false, indexable: false, responseMs: 400 }),
    pg("https://x.test/gone", { status: 404, indexable: false, responseMs: 300 }),
    pg("https://x.test/dead", { status: 0, isHtml: false, indexable: false, responseMs: 0 }),
    pg("https://x.test/fine", { responseMs: 500 }),
  ], "https://x.test/");
  assert.equal(f.listedNoIndex, 2, "the redirect and the 404; the URL that never answered has its own finding");
  // HTML pages that answered: 200, 300 (the 404), 500 -> 300; with one more the two middle values are averaged
  assert.equal(f.medianMs, 300);
  assert.equal(siteFacts([pg("https://x.test/", { responseMs: 100 }), pg("https://x.test/a", { responseMs: 400 })], "https://x.test/").medianMs, 250);
});
