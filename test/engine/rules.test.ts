import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { crawlUrl } from "../../src/crawl/crawl.js";
import { bodyFailed, bodyUnread, wasRead, hreflangTarget, langTextKey, shouldRereadSitemap, SITEMAP_REREAD, isCrawlError, robotsDirective, comparable, countsComparable, scoresComparable, sameRatings } from "../../src/crawl/rules.js";

// ---------- pure rules ----------

test("rules: a 200 HTML answer with an error while reading, or no bytes, is a failed body", () => {
  assert.equal(bodyFailed(200, "text/html; charset=utf-8", 0), true);
  assert.equal(bodyFailed(200, "text/html", 5000, "The operation was aborted due to timeout"), true);
  assert.equal(bodyFailed(200, "text/html", 5000), false);
  assert.equal(bodyFailed(200, "application/pdf", 0), false, "not HTML: an empty PDF is the server's business");
  assert.equal(bodyFailed(404, "text/html", 0), false, "a 404 with an empty body is still a 404");
});

test("rules: a saved 200 row with no title, no words and no time is a body that never arrived", () => {
  const lost = { status: 200, contentType: "text/html", title: "", wordCount: 0, responseMs: 0 };
  assert.equal(bodyUnread(lost), true);
  assert.equal(wasRead(lost), false);
  assert.equal(bodyUnread({ ...lost, responseMs: 812 }), false, "a timed empty page was read: it is really empty");
  assert.equal(bodyUnread({ ...lost, title: "T" }), false);
  assert.equal(wasRead({ status: 0 }), false);
  assert.equal(wasRead({ status: 404, contentType: "text/html" }), true);
});

test("rules: an hreflang target that was not read is neither non-200 nor missing its return", () => {
  assert.equal(hreflangTarget({ status: 0 }), "notRead");
  assert.equal(hreflangTarget({ status: 200, contentType: "text/html", title: "", wordCount: 0, responseMs: 0 }), "notRead");
  assert.equal(hreflangTarget({ status: 301 }), "nonOk");
  assert.equal(hreflangTarget({ status: 200, contentType: "text/html", title: "x", wordCount: 9, responseMs: 40 }), "ok");
  assert.equal(hreflangTarget(null), "notCrawled");
  assert.equal(hreflangTarget(undefined, 0), "notRead", "the main-language-only status check got no answer");
  assert.equal(hreflangTarget(undefined, 404), "nonOk");
});

test("rules: titles are compared within a language", () => {
  assert.notEqual(langTextKey("en", "Model Context Protocol"), langTextKey("fr", "Model Context Protocol"));
  assert.equal(langTextKey("en-GB", "X"), langTextKey("en", "X"));
  assert.equal(langTextKey("", "X"), langTextKey(undefined, "X"));
});

test("rules: the sitemap is read again only when it can have changed and stays cheap", () => {
  const o = { candidates: 3, sitemapUrls: 2000, complete: true, readStartedAt: 0, now: SITEMAP_REREAD.minAgeMs };
  assert.equal(shouldRereadSitemap(o), true);
  assert.equal(shouldRereadSitemap({ ...o, candidates: 0 }), false);
  assert.equal(shouldRereadSitemap({ ...o, now: SITEMAP_REREAD.minAgeMs - 1 }), false);
  assert.equal(shouldRereadSitemap({ ...o, sitemapUrls: SITEMAP_REREAD.maxUrls + 1 }), false);
  assert.equal(shouldRereadSitemap({ ...o, complete: false }), false);
});

// ---------- the crawler, against a local server ----------

let site: http.Server, base = "";
const hits = new Map<string, number>();
before(async () => {
  site = http.createServer((req, res) => {
    const path = (req.url ?? "/").split("?")[0];
    const n = (hits.get(path) ?? 0) + 1; hits.set(path, n);
    const html = (t: string) => `<html><head><title>${t}</title></head><body><p>${t} has enough words to be read as a page.</p></body></html>`;
    if (path === "/empty") { res.writeHead(200, { "content-type": "text/html" }); res.end(); return; }
    if (path === "/empty-once") { res.writeHead(200, { "content-type": "text/html" }); res.end(n === 1 ? "" : html("Second try")); return; }
    if (path === "/stall") { res.writeHead(200, { "content-type": "text/html" }); res.write("<html><head><title>Stall"); return; }
    res.writeHead(200, { "content-type": "text/html" }); res.end(html("Fine"));
  });
  await new Promise<void>((r) => site.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(site.address() as AddressInfo).port}`;
});
after(() => { site.closeAllConnections(); site.close(); });

const read = (path: string, timeoutMs = 3000) => crawlUrl(base + path, { origin: base, timeoutMs });

test("crawler: an HTML 200 that stays empty is a fetch failure, not a page without a title", async () => {
  const { rec } = await read("/empty");
  assert.equal(rec.status, 0);
  assert.equal(rec.error, "Empty HTML body");
  assert.equal(rec.title, "");
  assert.equal(hits.get("/empty"), 2, "asked once more");
});

test("crawler: an HTML 200 that is empty once is read on the second try", async () => {
  const { rec } = await read("/empty-once");
  assert.equal(rec.status, 200);
  assert.equal(rec.title, "Second try");
});

test("crawler: a body cut off by the timeout is a fetch failure with the reason", async () => {
  const { rec } = await read("/stall", 400);
  assert.equal(rec.status, 0);
  assert.match(rec.error ?? "", /^Body not read: /);
  assert.ok(rec.responseMs > 0, "the time it took is kept");
});

test("crawler: a page with no answer is asked once more at the end of the crawl", async () => {
  let slowHits = 0;
  const srv = http.createServer((req, res) => {
    const path = (req.url ?? "/").split("?")[0];
    if (path === "/robots.txt") { res.writeHead(404); res.end(); return; }
    if (path === "/slow") { slowHits++; if (slowHits < 3) return; } // No answer to the first two requests
    res.writeHead(200, { "content-type": "text/html" });
    res.end(path === "/" ? `<html><head><title>Home</title></head><body><a href="/slow">Slow</a> <a href="/gone">Gone</a></body></html>`
      : `<html><head><title>${path}</title></head><body><p>A page with a few words in it.</p></body></html>`);
  });
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
  const b = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  try {
    const events: string[] = [];
    const { crawlSite } = await import("../../src/crawl/crawl.js");
    const { pages, summary } = await crawlSite({ startUrl: b + "/", mode: "spider", maxPages: 20, maxRps: 50, concurrency: 2, timeoutMs: 300,
      onEvent: (e) => { if (e.type === "page" && e.retry) events.push(new URL(e.page.url).pathname); } });
    const slow = pages.find((p) => p.url.endsWith("/slow"))!;
    assert.equal(slow.status, 200, "answered on the end-of-crawl try");
    assert.equal(slow.title, "/slow");
    assert.equal(pages.filter((p) => p.url.endsWith("/slow")).length, 1, "the record is replaced, not added");
    assert.deepEqual(events, ["/slow"]);
    assert.deepEqual(summary.retried, { asked: 1, answered: 1 });
    assert.equal(summary.timeoutMs, 300);
  } finally { srv.closeAllConnections(); srv.close(); }
});

test("crawler: a page published during the crawl is found in the sitemap read again at its end", async () => {
  let sitemapReads = 0;
  const srv = http.createServer((req, res) => {
    const path = (req.url ?? "/").split("?")[0];
    if (path === "/robots.txt") { res.writeHead(200, { "content-type": "text/plain" }); res.end(`User-agent: *\nAllow: /\nSitemap: ${b}/sitemap.xml\n`); return; }
    if (path === "/sitemap.xml") {
      sitemapReads++;
      const urls = ["/", "/a", ...(sitemapReads > 1 ? ["/new"] : [])];
      res.writeHead(200, { "content-type": "application/xml" });
      res.end(`<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls.map((u) => `<url><loc>${b}${u}</loc></url>`).join("")}</urlset>`);
      return;
    }
    res.writeHead(200, { "content-type": "text/html" });
    res.end(path === "/" ? `<html><head><title>Home</title></head><body><a href="/a">A</a> <a href="/new">New</a> <a href="/hidden">Hidden</a></body></html>`
      : `<html><head><title>${path}</title></head><body><p>A page with a few words in it.</p></body></html>`);
  });
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
  const b = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  const saved = SITEMAP_REREAD.minAgeMs;
  SITEMAP_REREAD.minAgeMs = 0; // The crawl takes a moment here, not minutes
  try {
    const t0 = Date.now();
    const { crawlSite } = await import("../../src/crawl/crawl.js");
    const { pages, summary } = await crawlSite({ startUrl: b + "/", mode: "spider", maxPages: 20, maxRps: 50, concurrency: 2, timeoutMs: 3000 });
    const at = (p: string) => pages.find((x) => new URL(x.url).pathname === p)!;
    assert.equal(at("/new").inSitemap, true, "listed by the second reading");
    assert.equal(at("/a").inSitemap, true);
    assert.equal(at("/hidden").inSitemap, false, "still not in the sitemap");
    assert.ok(sitemapReads >= 2, "read again");
    assert.ok(summary.sitemapReadAt && Date.parse(summary.sitemapReadAt) >= t0);
  } finally { SITEMAP_REREAD.minAgeMs = saved; srv.closeAllConnections(); srv.close(); }
});

test("crawler: the response time is the answer kept, not the failed try and the pause before the next", async () => {
  let hits = 0;
  const srv = http.createServer((req, res) => {
    const path = (req.url ?? "/").split("?")[0];
    if (path === "/robots.txt") { res.writeHead(404); res.end(); return; }
    if (path === "/once" && ++hits === 1) return; // No answer to the first request only
    res.writeHead(200, { "content-type": "text/html" });
    res.end(path === "/" ? `<html><head><title>Home</title></head><body><a href="/once">Once</a></body></html>` : `<html><head><title>Once</title></head><body><p>Words.</p></body></html>`);
  });
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
  const b = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  try {
    const { crawlSite } = await import("../../src/crawl/crawl.js");
    const { pages } = await crawlSite({ startUrl: b + "/", mode: "spider", maxPages: 5, maxRps: 50, concurrency: 1, timeoutMs: 300 });
    const once = pages.find((p) => p.url.endsWith("/once"))!;
    assert.equal(once.status, 200, "answered on its own second try");
    assert.ok(once.responseMs < 1000, `kept answer took ${once.responseMs} ms (the 300 ms timeout and the 2 s pause are not in it)`);
  } finally { srv.closeAllConnections(); srv.close(); }
});

test("crawler: the robots summary is the group the crawler obeys, not every group's lines", async () => {
  const srv = http.createServer((req, res) => {
    const path = (req.url ?? "/").split("?")[0];
    if (path === "/robots.txt") { res.writeHead(200, { "content-type": "text/plain" }); res.end("User-agent: Googlebot\nDisallow: /only-google\nCrawl-delay: 9\n\nUser-agent: *\nDisallow: /private\n"); return; }
    res.writeHead(200, { "content-type": "text/html" }); res.end(`<html><head><title>Home</title></head><body>Hi</body></html>`);
  });
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
  const b = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  try {
    const { crawlSite } = await import("../../src/crawl/crawl.js");
    const got: { robots: { disallow: string[]; crawlDelayMs: number } | null } = { robots: null };
    await crawlSite({ startUrl: b + "/", mode: "spider", maxPages: 2, maxRps: 50, concurrency: 1, timeoutMs: 2000, onEvent: (e) => { if (e.type === "robots") got.robots = e.robots; } });
    const robots = got.robots;
    assert.ok(robots);
    assert.deepEqual(robots.disallow, ["/private"], "Googlebot's line is not this crawler's rule");
    assert.equal(robots.crawlDelayMs, 0, "nor is Googlebot's Crawl-delay");
  } finally { srv.closeAllConnections(); srv.close(); }
});

test("rules (0.9.121 review): an error is 4xx, 5xx or no answer, without 429 and bot checks", () => {
  assert.equal(isCrawlError({ status: 404 }), true);
  assert.equal(isCrawlError({ status: 503 }), true);
  assert.equal(isCrawlError({ status: 0 }), true);
  assert.equal(isCrawlError({ status: 200, contentType: "text/html", title: "", wordCount: 0, responseMs: 0 }), true, "a body that never arrived is no response");
  assert.equal(isCrawlError({ status: 429 }), false, "the site limiting the crawler: its own check");
  assert.equal(isCrawlError({ status: 403, challenge: "challenge:Cloudflare" }), false, "a bot check: its own check");
  assert.equal(isCrawlError({ status: 503, challenge: "captcha:reCAPTCHA" }), false);
  assert.equal(isCrawlError({ status: 410 }), false, "410 Gone: removed on purpose");
  assert.equal(isCrawlError({ status: 404, url: "https://x.test/cdn-cgi/l/email-protection" }), false, "Cloudflare's own address");
  assert.equal(isCrawlError({ status: 404, url: "https://x.test/gone" }), true);
  assert.equal(isCrawlError({ status: 301 }), false);
  assert.equal(isCrawlError({ status: 200, contentType: "text/html", title: "T", wordCount: 9, responseMs: 40 }), false);
});

test("rules (0.9.121 review): robots directives are exact tokens, and scoped X-Robots-Tag lines are other bots'", () => {
  const row = (metaRobots: string, xRobotsTag = "") => ({ metaRobots, xRobotsTag });
  assert.equal(robotsDirective(row("index, follow, max-image-preview:none"), "noindex"), false);
  assert.equal(robotsDirective(row("max-image-preview:none"), "nofollow"), false);
  assert.equal(robotsDirective(row("none"), "noindex"), true);
  assert.equal(robotsDirective(row("none"), "nofollow"), true);
  assert.equal(robotsDirective(row("NOINDEX, follow"), "noindex"), true);
  assert.equal(robotsDirective(row("noindex"), "nofollow"), false);
  assert.equal(robotsDirective(row("", "bingbot: noindex"), "noindex"), false);
  assert.equal(robotsDirective(row("", "bingbot: noindex, googlebot: nofollow"), "nofollow"), true);
  assert.equal(robotsDirective(row("", "noindex"), "noindex"), true);
  assert.equal(robotsDirective(row("", "max-snippet: -1, nofollow"), "nofollow"), true);
});

test("rules (0.9.121 review): changes between crawls compare as the alerts compare them", () => {
  const full = (pages: number) => ({ pages, limit: 0, capped: false });
  const capped = (pages: number) => ({ pages, limit: pages, capped: true });
  assert.equal(comparable(full(100), full(35000)), true, "two whole crawls");
  assert.equal(comparable(capped(100), full(35000)), false);
  assert.equal(comparable(capped(950), full(1000)), true, "near the same size");
  const a = { scope: full(500), stats: { rv: 5, ov: "", focus: "seo" } };
  assert.equal(countsComparable(a, { scope: capped(50), stats: a.stats }), false);
  assert.equal(scoresComparable(a, { scope: full(480), stats: { rv: 5, focus: "seo" } }), true, "no own ratings is the same as empty ones");
  assert.equal(scoresComparable(a, { scope: full(480), stats: { rv: 4, ov: "", focus: "seo" } }), false, "another ratings table");
  assert.equal(scoresComparable(a, { scope: full(480), stats: { rv: 5, ov: "", focus: "ai" } }), false, "another focus");
  assert.equal(countsComparable(a, { stats: a.stats }), true, "no scope known: taken at its word");
  assert.equal(sameRatings({ rv: 5 }, { rv: 5, focus: "seo" }), false, "a save before focus compares only with another such save");
});
