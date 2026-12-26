import { test } from "node:test";
import { isCdnServiceUrl } from "../../src/crawl/serviceUrl.js";
import assert from "node:assert/strict";
import { CrawlFrontier } from "../../src/crawl/lib/frontier.js";
import { parseJob, scopeTest, type ParseJob } from "../../src/crawl/crawl.js";
import { parsePage } from "../../src/crawl/page.js";

const frontier = (maxPages: number) => new CrawlFrontier({ startUrl: "https://x.test/", maxPages, mode: "spider", isUrlAllowed: (u) => !u.includes("/private") });
const urls = (from: number, n: number) => Array.from({ length: n }, (_, i) => `https://x.test/p${from + i}`);

test("the queue holds no more than the cap can still hand out", () => {
  const f = frontier(3), heard: string[] = [];
  assert.equal(f.enqueue(urls(0, 10), 1, (u) => heard.push(u)), 3);
  assert.deepEqual(heard, urls(0, 3));
  assert.equal(f.next()!.url, "https://x.test/p0");
  assert.equal(f.next()!.url, "https://x.test/p1");
  // Two granted and one queued: full, so later links add nothing
  assert.equal(f.enqueue(urls(10, 5), 2), 0);
  assert.equal(f.queued, 1);
  assert.equal(f.next()!.url, "https://x.test/p2");
  assert.equal(f.next(), null);
});

test("a URL turned away while full is not remembered, and order is still first found first", () => {
  const f = frontier(2);
  f.enqueue(["https://x.test/a", "https://x.test/b", "https://x.test/c"], 1);
  assert.equal(f.seenCount, 2);
  assert.deepEqual([f.next()!.url, f.next()!.url], ["https://x.test/a", "https://x.test/b"]);
});

test("robots-blocked URLs are counted while there is room", () => {
  const f = frontier(5);
  f.enqueue(["https://x.test/private/1", "https://x.test/ok"], 1);
  assert.equal(f.blockedCount, 1);
  assert.equal(f.queued, 1);
});

test("a parse job reads a page exactly as parsePage does", () => {
  const html = `<html><head><title>T</title><meta name="robots" content="index"></head><body><nav><a href="/n">Nav</a></nav><main><h1>H</h1><p>Words here for the page.</p><a href="https://sub.x.test/s"><img src="/i.png" alt="Pic"></a><a href="https://other.test/">Out</a></main><footer><a href="/f">F</a></footer></body></html>`;
  const job: ParseJob = { url: "https://x.test/p", finalUrl: "https://x.test/p", status: 200, contentType: "text/html", html, headers: [["x-robots-tag", "noarchive"]], siteOrigin: "https://x.test", subdomains: true };
  const direct = parsePage({ ...job, headers: new Headers(job.headers), isInternal: scopeTest(job.siteOrigin, true) });
  const viaJob = parseJob(structuredClone(job));
  assert.deepEqual(viaJob, direct);
  assert.deepEqual(structuredClone(viaJob), direct); // What crosses back from the thread
  assert.deepEqual(direct.links.map((l) => [l.pos, l.kind, l.anchor]), [["nav", "a", "Nav"], ["content", "img", "Pic"], ["content", "a", "Out"], ["footer", "a", "F"]]);
});

test("a full queue knows the URLs it took, so links it never will take can be dropped", () => {
  const f = frontier(3);
  assert.equal(f.full, false);
  f.enqueue(urls(0, 2), 1);
  assert.equal(f.full, false);
  f.enqueue(["https://x.test/p2/", "https://x.test/p9"], 1);
  assert.equal(f.full, true);
  // Known through normalisation (no trailing slash), never known when turned away while full
  assert.equal(f.known("https://x.test/p2"), true);
  assert.equal(f.known("https://x.test/p9"), false);
  f.next(); f.markHandled("https://x.test/redirected-to");
  assert.equal(f.known("https://x.test/redirected-to"), true);
});

test("0.9.83: the standby copy is a snapshot of the queue; URLs others crawled meanwhile are claimed out of it", () => {
  const f = frontier(100);
  f.enqueue(urls(0, 6), 1);
  const snap = f.snapshot(4).map((x) => x.url);
  assert.equal(snap.length, 4);
  assert.equal(f.queued, 6, "a snapshot takes nothing");
  const got = f.claim(new Set([snap[1], snap[3], "https://x.test/not-queued"]));
  assert.deepEqual([...got.keys()].sort(), [snap[1], snap[3]].sort());
  assert.equal(got.get(snap[1]), 1, "with the depth it was queued at");
  assert.equal(f.queued, 4);
  assert.ok(!f.snapshot(100).some((x) => x.url === snap[1]), "claimed URLs leave the queue");
});

test("2026-12-26: Cloudflare's own addresses never enter the queue; its image paths are not among them", () => {
  const f = frontier(100);
  assert.equal(f.enqueue(["https://x.test/cdn-cgi/l/email-protection", "https://x.test/cdn-cgi/l/email-protection#a1b2", "https://x.test/cdn-cgi/trace", "https://x.test/contact"], 1), 1);
  assert.equal(f.next()!.url, "https://x.test/contact");
  assert.equal(isCdnServiceUrl("https://x.test/cdn-cgi/image/width=80/photo"), false);
  assert.equal(isCdnServiceUrl("https://x.test/login?next=/cdn-cgi/l/x"), false);
  assert.equal(isCdnServiceUrl("https://x.test/blog/cdn-cgi/l/x"), false, "a page of the site that only names it");
  assert.equal(isCdnServiceUrl(undefined), false);
});
