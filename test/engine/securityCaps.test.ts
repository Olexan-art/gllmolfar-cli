import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { gzipSync } from "node:zlib";
import { readCapped, textCapped } from "../../src/crawl/privateHost.js";
import { discoverSitemapUrls } from "../../src/crawl/lib/discovery.js";

const streamOf = (chunks: number, size: number) => new ReadableStream<Uint8Array>({
  start(c) { for (let i = 0; i < chunks; i++) c.enqueue(new Uint8Array(size).fill(65)); c.close(); },
});

test("readCapped: whole under the cap, null past it, truncated when asked", async () => {
  assert.equal((await readCapped(new Response(streamOf(3, 10)), 100))!.length, 30);
  assert.equal(await readCapped(new Response(streamOf(20, 10)), 100), null);
  assert.equal(await readCapped(new Response("x".repeat(50), { headers: { "content-length": "500" } }), 100), null, "a declared length past the cap is not read");
  const t = await readCapped(new Response(streamOf(20, 10)), 95, { truncate: true });
  assert.equal(t!.length, 95);
  assert.equal(await textCapped(new Response(streamOf(20, 10)), 15), "A".repeat(15));
});

test("discoverSitemapUrls: a .gz sitemap that inflates past the cap is refused, not inflated", async () => {
  const small = '<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>http://127.0.0.1/a</loc></url></urlset>';
  const bomb = gzipSync(Buffer.alloc(8 * 1024 * 1024, 32)); // 8 MB of spaces in a few kilobytes
  const server = createServer((req, res) => {
    if (req.url === "/ok.xml") { res.writeHead(200, { "content-type": "application/xml" }); res.end(small); return; }
    if (req.url === "/bomb.xml.gz") { res.writeHead(200, { "content-type": "application/octet-stream" }); res.end(bomb); return; }
    if (req.url === "/endless.xml") { res.writeHead(200, { "content-type": "application/xml" }); const chunk = Buffer.alloc(64 * 1024, 32); const pump = () => { while (res.write(chunk)) { } }; res.on("drain", pump); pump(); req.on("close", () => res.destroy()); return; }
    res.writeHead(404); res.end();
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    const r = await discoverSitemapUrls({ origin, robots: null, sitemaps: [`${origin}/ok.xml`, `${origin}/bomb.xml.gz`, `${origin}/endless.xml`], maxDocBytes: 1_000_000, fileTimeoutMs: 5000 });
    assert.deepEqual(r.urls, ["http://127.0.0.1/a"]);
    assert.ok(r.errors.some((e) => e.includes("bomb.xml.gz") && /decompresses to more than/.test(e)), r.errors.join("\n"));
    assert.ok(r.errors.some((e) => e.includes("endless.xml") && /exceeds/.test(e)), r.errors.join("\n"));
  } finally { server.closeAllConnections(); server.close(); }
});

