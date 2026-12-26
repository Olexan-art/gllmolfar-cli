/**
 * A site whose robots.txt closes the start address to the agent in use is not crawled at all — no page, no sitemap
 * file — and the crawl says so (RobotsSummary.closed: the address, the line, the agent).
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { crawlSite, type RobotsSummary } from "../../src/crawl/crawl.js";
import { blockingRule, parseRobotsTxt } from "../../src/crawl/lib/robotsRules.js";

let robots = "";
const asked: string[] = [];
let server: http.Server;
let base = "";

before(async () => {
  server = http.createServer((req, res) => {
    asked.push(req.url || "");
    if (req.url === "/robots.txt") { res.writeHead(200, { "content-type": "text/plain" }); res.end(robots); return; }
    if (req.url === "/sitemap.xml") { res.writeHead(200, { "content-type": "application/xml" }); res.end(`<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>${base}/a</loc></url></urlset>`); return; }
    res.writeHead(200, { "content-type": "text/html" });
    res.end(`<title>${req.url}</title><a href="/a">a</a><a href="/b">b</a>`);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => server.close());

async function crawlWith(text: string, o: Partial<Parameters<typeof crawlSite>[0]> = {}) {
  robots = text.replace("{base}", base);
  asked.length = 0;
  let summary: RobotsSummary | null = null;
  const r = await crawlSite({ startUrl: base + "/", mode: "both", maxPages: 10, maxRps: 50, concurrency: 2, timeoutMs: 3000,
    onEvent: (e) => { if (e.type === "robots") summary = e.robots; }, ...o });
  return { pages: r.pages, robots: summary as RobotsSummary | null, asked: asked.filter((u) => u !== "/robots.txt") };
}

test("a site closed by Disallow: / is not requested at all, and the crawl says why", async () => {
  const { pages, robots: r, asked: rest } = await crawlWith("User-agent: *\nDisallow: /\nSitemap: {base}/sitemap.xml\n");
  assert.equal(pages.length, 0);
  assert.deepEqual(rest, [], "no page and no sitemap file is requested");
  assert.deepEqual(r?.closed, { url: base + "/", rule: "Disallow: /", agent: "GLLmolfar" });
});

test("Disallow: / with Allow: / leaves the site open (a tie goes to Allow)", async () => {
  const { pages, robots: r } = await crawlWith("User-agent: *\nDisallow: /\nAllow: /\n");
  assert.ok(pages.length >= 3);
  assert.equal(r?.closed, undefined);
});

test("the agent in use decides: a group for Googlebot closes the site to the Googlebot preset only", async () => {
  const text = "User-agent: Googlebot\nDisallow: /\n\nUser-agent: *\nAllow: /\n";
  const g = await crawlWith(text, { robotsToken: "Googlebot" });
  assert.equal(g.pages.length, 0);
  assert.equal(g.robots?.closed?.agent, "Googlebot");
  const own = await crawlWith(text);
  assert.ok(own.pages.length >= 3);
  assert.equal(own.robots?.closed, undefined);
});

test("not respected: the crawl goes on, and nothing is reported as closed", async () => {
  const { pages, robots: r } = await crawlWith("User-agent: *\nDisallow: /\n", { respectRobots: false });
  assert.ok(pages.length >= 3);
  assert.equal(r?.closed, undefined);
});

test("blockingRule names the deciding line, or null when the URL is allowed", () => {
  const rules = parseRobotsTxt("User-agent: *\nDisallow: /private/\nDisallow: /\nAllow: /blog\n");
  assert.deepEqual(blockingRule(rules, "https://x.test/private/a"), { disallow: "/private/", allow: null });
  assert.deepEqual(blockingRule(rules, "https://x.test/shop"), { disallow: "/", allow: null });
  assert.equal(blockingRule(rules, "https://x.test/blog/post"), null);
  assert.equal(rules.isUrlAllowed("https://x.test/blog/post"), true);
});
