import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { crawlSite } from "../../src/crawl/crawl.js";
import { isCorpusCandidateUrl } from "../../src/crawl/lib/nonPageUrl.js";

test("a page whose address ends in /sitemap is a page; a sitemap file is not", () => {
  for (const u of ["/sitemap", "/glossary/sitemap", "/es/glossary/sitemap/", "/glossary/xml-sitemap"]) assert.equal(isCorpusCandidateUrl("https://a.test" + u), true, u);
  for (const u of ["/sitemap.xml", "/sitemap_index.xml", "/wp-sitemap.xml", "/sitemap-products-1.xml", "/sitemap.xml.gz", "/feed"]) assert.equal(isCorpusCandidateUrl("https://a.test" + u), false, u);
});

test("a crawl reads /glossary/sitemap from a link and from the sitemap", async () => {
  const srv = http.createServer((req, res) => {
    const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
    if (req.url === "/robots.txt") { res.end(`Sitemap: ${base}/sitemap.xml`); return; }
    if (req.url === "/sitemap.xml") { res.setHeader("content-type", "application/xml"); res.end(`<urlset><url><loc>${base}/</loc></url><url><loc>${base}/es/glossary/sitemap</loc></url></urlset>`); return; }
    if (req.url === "/" || req.url === "/glossary/sitemap" || req.url === "/es/glossary/sitemap") {
      res.setHeader("content-type", "text/html"); res.end(`<!doctype html><title>${req.url}</title><h1>x</h1><a href="/glossary/sitemap">s</a>`); return;
    }
    res.statusCode = 404; res.end("no");
  });
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
  try {
    const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
    const out = await crawlSite({ startUrl: base + "/", mode: "both", maxPages: 50, maxRps: 50, concurrency: 2, timeoutMs: 3000 });
    const urls = out.pages.map((p) => p.url.replace(base, "")).sort();
    assert.ok(urls.includes("/glossary/sitemap") && urls.includes("/es/glossary/sitemap"), urls.join());
    assert.ok(!urls.includes("/sitemap.xml"));
  } finally { srv.close(); }
});
