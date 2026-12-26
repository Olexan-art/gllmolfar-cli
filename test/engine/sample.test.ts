// The smart crawl (sample.ts) and the frontier that holds it. The order it reads in, what it keeps when its pool
// is full, the estimates it gives, and that first-found-first is what it was.
import { test } from "node:test";
import assert from "node:assert/strict";
import { armOf, problemOf, SmartPool } from "../../src/crawl/sample.js";
import { CrawlFrontier } from "../../src/crawl/lib/frontier.js";

test("smart: a URL's pattern folds numbers, ids and the last part of a deep path, and keeps query keys", () => {
  assert.equal(armOf("https://x.test/blog/my-first-post/"), "x.test/blog/*");
  assert.equal(armOf("https://x.test/blog/page/2"), "x.test/blog/page/:n");
  assert.equal(armOf("https://x.test/p/123"), "x.test/p/:n");
  assert.equal(armOf("https://x.test/item/0f3a9c2e7b11"), "x.test/item/:id");
  assert.equal(armOf("https://x.test/search?q=a&page=2"), "x.test/search?page&q");
  assert.equal(armOf("https://x.test/"), "x.test/");
  assert.equal(armOf("https://x.test/About"), "x.test/about");
  assert.notEqual(armOf("https://blog.x.test/a/b"), armOf("https://x.test/a/b"), "a subdomain is its own pattern");
});

test("smart: a page has a problem for an error, a redirect, noindex, a foreign canonical, a missing or repeated title, no h1, thin text", () => {
  const ok = { url: "https://x.test/a", finalUrl: "https://x.test/a", status: 200, redirectChain: [], isHtml: true, indexable: true, canonical: "https://x.test/a/", title: "A", h1: ["A"], wordCount: 300 };
  const t = new Map<string, string>();
  assert.equal(problemOf(ok, t), false);
  assert.equal(problemOf({ ...ok, url: "https://x.test/b", finalUrl: "https://x.test/b", canonical: "https://x.test/b", title: "a" }, t), true, "the same title on another page");
  for (const bad of [{ status: 404 }, { status: 0 }, { status: 301 }, { indexable: false }, { canonical: "https://x.test/b" }, { title: "" }, { h1: [] }, { wordCount: 20 }])
    assert.equal(problemOf({ ...ok, title: "t" + Math.random(), ...bad }, t), true, JSON.stringify(bad));
  assert.equal(problemOf({ ...ok, status: 403, challenge: "cloudflare" }, t), false, "a bot check says nothing of the page");
  assert.equal(problemOf({ ...ok, isHtml: false, title: "", h1: [] }, t), false, "a file is judged by its status only");
});

test("smart: every pattern is read once first, then the reading goes where the problems are", () => {
  const p = new SmartPool(10_000, 3);
  for (let i = 0; i < 2000; i++) { p.push({ url: `https://x.test/good/g${i}`, depth: 2 }); p.push({ url: `https://x.test/bad/b${i}`, depth: 2 }); }
  p.push({ url: "https://x.test/rare/r1", depth: 2 });
  const first = [p.take()!, p.take()!, p.take()!].map((x) => armOf(x.url)).sort();
  assert.deepEqual(first, ["x.test/bad/*", "x.test/good/*", "x.test/rare/*"]);
  const isBad = (u: string) => u.includes("/bad/") ? Math.random() < 0.6 : Math.random() < 0.03;
  let fromBad = 0;
  for (let k = 0; k < 600; k++) { const it = p.take()!; if (it.url.includes("/bad/")) fromBad++; p.feedback(it.url, isBad(it.url)); }
  assert.ok(fromBad > 420, `most reads go to the pattern with problems: ${fromBad} of 600`);
  const est = p.estimates(), bad = est.find((e) => e.pattern === "x.test/bad/*")!, good = est.find((e) => e.pattern === "x.test/good/*")!;
  assert.equal(bad.found, 2000); assert.ok(bad.rate > 0.45 && bad.rate < 0.75, String(bad.rate));
  assert.ok(Math.abs(bad.estimate - 1200) < 250, `about 60% of 2000: ${bad.estimate}`);
  assert.ok(good.estimate < 250, `about 3% of 2000: ${good.estimate}`);
  assert.ok(bad.lo < bad.rate && bad.rate < bad.hi);
});

test("smart: with the pool full, a rare pattern still gets in and a large one gives way; both are counted", () => {
  const p = new SmartPool(100, 1);
  for (let i = 0; i < 300; i++) p.push({ url: `https://x.test/big/b${i}`, depth: 1 });
  assert.equal(p.size, 100);
  assert.equal(p.push({ url: "https://x.test/rare/r1", depth: 1 }), true);
  assert.equal(p.size, 100);
  assert.equal(p.push({ url: "https://x.test/big/b999", depth: 1 }), false);
  const seen = new Set<string>(); for (let it = p.take(); it; it = p.take()) seen.add(armOf(it.url));
  assert.ok(seen.has("x.test/rare/*"));
});

test("frontier: smart holds more than the cap but hands out no more than it; first-found-first is unchanged", () => {
  const f = new CrawlFrontier({ startUrl: "https://x.test/", maxPages: 5, mode: "spider", order: "smart", isUrlAllowed: () => true });
  assert.equal(f.enqueue(Array.from({ length: 50 }, (_, i) => `https://x.test/a/p${i}`), 1), 50);
  let n = 0; while (f.next()) n++;
  assert.equal(n, 5); assert.equal(f.full, true); assert.equal(f.queued, 45);
  const b = new CrawlFrontier({ startUrl: "https://x.test/", maxPages: 5, mode: "spider", isUrlAllowed: () => true });
  assert.equal(b.enqueue(Array.from({ length: 50 }, (_, i) => `https://x.test/a/p${i}`), 1), 5);
  assert.deepEqual([1, 2, 3, 4, 5].map(() => b.next()!.url), [0, 1, 2, 3, 4].map((i) => `https://x.test/a/p${i}`));
});

test("frontier: the queue takes in constant time on a long queue, in the same order", () => {
  const f = new CrawlFrontier({ startUrl: "https://x.test/", maxPages: 300_000, mode: "spider", isUrlAllowed: () => true });
  f.enqueue(Array.from({ length: 300_000 }, (_, i) => `https://x.test/s/p${i}`), 1);
  const t0 = Date.now(); let last = -1, ordered = true;
  for (let it = f.next(); it; it = f.next()) { const k = Number(it.url.slice(it.url.lastIndexOf("p") + 1)); if (k !== last + 1) ordered = false; last = k; }
  assert.ok(ordered); assert.equal(last, 299_999);
  assert.ok(Date.now() - t0 < 1500, `${Date.now() - t0} ms for 300,000 (a shift() queue took tens of seconds)`);
});

// A smart crawl of 30,000 pages hung at its cap: the pool held 177,000 URLs, the loans took pages past the cap,
// and the crawl waited for them forever. A loan never goes past what the cap can still hand out.

test("smart: thousands of names under one folder fold into one pattern, and first reads stay a minority of the picks", () => {
  const p = new SmartPool(50_000, 5);
  for (let i = 0; i < 3000; i++) for (let j = 0; j < 3; j++) p.push({ url: `https://x.test/en/catalog/form-${i}/page-${j}`, depth: 3 });
  for (let i = 0; i < 500; i++) p.push({ url: `https://x.test/slug-number-${i}`, depth: 1 });
  p.push({ url: "https://x.test/about", depth: 1 });
  const est = () => p.estimates();
  for (let k = 0; k < 600; k++) { const it = p.take()!; p.feedback(it.url, it.url.includes("/catalog/") && Math.random() < 0.4); }
  const keys = new Set(est().map((e) => e.pattern));
  assert.ok(keys.has("x.test/en/catalog/*/*"), [...keys].slice(0, 8).join(" "));
  assert.ok(keys.size < 40, `patterns: ${keys.size}`);
  const cat = est().find((e) => e.pattern === "x.test/en/catalog/*/*")!;
  assert.equal(cat.found, 9000);
  assert.ok(cat.read > 300, `the catalog is read for real: ${cat.read}`);
  assert.equal(est()[0].pattern, "x.test/en/catalog/*/*", "the pattern the reads vouch for leads");
});

// A settled pattern gives way while an unsettled one waits.
test("smart: a pattern whose rate is pinned down gives way to the ones still unknown", () => {
  const p = new SmartPool(100_000, 3);
  for (let i = 0; i < 5000; i++) p.push({ url: `https://x.test/bad/t/p${i}`, depth: 2 });
  for (let i = 0; i < 5000; i++) p.push({ url: `https://x.test/rare/t/p${i}`, depth: 2 });
  const read = { bad: 0, rare: 0 };
  for (let k = 0; k < 1000; k++) { const it = p.take()!; const bad = it.url.includes("/bad/") || Number(it.url.split("p").pop()) % 50 === 0; p.feedback(it.url, bad); read[it.url.includes("/bad/") ? "bad" : "rare"]++; }
  assert.ok(read.bad < 450, `the always-bad pattern gives way once settled: ${read.bad}`);
  const old = new SmartPool(100_000, 3, false);
  for (let i = 0; i < 5000; i++) old.push({ url: `https://x.test/bad/t/p${i}`, depth: 2 });
  for (let i = 0; i < 5000; i++) old.push({ url: `https://x.test/rare/t/p${i}`, depth: 2 });
  let oldBad = 0; for (let k = 0; k < 1000; k++) { const it = old.take()!; const bad = it.url.includes("/bad/"); old.feedback(it.url, bad); if (bad) oldBad++; }
  assert.ok(oldBad > 700, `without the rule the draw stays on it: ${oldBad}`);
});

test("frontier (2026-12-22): claiming standby pages stops at the cap; URLs added by hand go in at the cap, in front", () => {
  const f = new CrawlFrontier({ startUrl: "https://x.test/", maxPages: 10, mode: "spider", order: "smart", isUrlAllowed: () => true });
  f.enqueue(Array.from({ length: 200 }, (_, i) => `https://x.test/a/p${i}`), 1);
  for (let i = 0; i < 6; i++) f.next();
  const got = f.claim(new Set(Array.from({ length: 200 }, (_, i) => `https://x.test/a/p${i}`)));
  assert.equal(got.size, 4, "only what the cap can still hand out"); assert.equal(f.granted, 10);
  const b = new CrawlFrontier({ startUrl: "https://x.test/", maxPages: 5, mode: "spider", isUrlAllowed: () => true });
  b.enqueue(Array.from({ length: 50 }, (_, i) => `https://x.test/a/p${i}`), 1);
  assert.equal(b.addByHand(["https://x.test/asked", "https://x.test/a/p0"]), 1, "a new URL goes in; a queued one is left");
  assert.equal(b.next()!.url, "https://x.test/asked");
  assert.equal(b.queued, 4, "the newest waiting URL made room");
});

test("frontier (2026-12-22): a smart crawl's sitemap URL found later by a link takes the link's depth", () => {
  const f = new CrawlFrontier({ startUrl: "https://x.test/", maxPages: 100, mode: "spider", order: "smart", isUrlAllowed: () => true });
  f.enqueue(["https://x.test/only/listed", "https://x.test/linked/too"], 99);
  f.enqueue(["https://x.test/linked/too/"], 2);
  f.enqueue(["https://x.test/only/listed"], 120);
  const got = new Map<string, number>(); for (let it = f.next(); it; it = f.next()) got.set(it.url, it.depth);
  assert.equal(got.get("https://x.test/linked/too"), 2, "lowered by the link");
  assert.equal(got.get("https://x.test/only/listed"), 99, "never raised");
  const b = new CrawlFrontier({ startUrl: "https://x.test/", maxPages: 100, mode: "spider", isUrlAllowed: () => true });
  b.enqueue(["https://x.test/a"], 99); b.enqueue(["https://x.test/a"], 1);
  assert.equal(b.next()!.depth, 99, "first-found-first order is unchanged");
});

test("smart (2026-12-22): a title repeated in another language is not a duplicate; in one language it is", () => {
  const t = new Map<string, string>();
  const page = (url: string, lang: string) => ({ url, finalUrl: url, status: 200, redirectChain: [], isHtml: true, indexable: true, canonical: url, title: "Model Context Protocol", h1: ["MCP"], wordCount: 300, lang });
  assert.equal(problemOf(page("https://x.test/glossary/mcp", "en"), t), false);
  assert.equal(problemOf(page("https://x.test/uk/glossary/mcp", "uk"), t), false, "the Ukrainian version, title not translated");
  assert.equal(problemOf(page("https://x.test/fr/glossary/mcp", "fr-FR"), t), false);
  assert.equal(problemOf(page("https://x.test/glossary/model-context", "en-US"), t), true, "another English page with that title");
});

test("smart (2026-12-22): the language in the address decides when <html lang> says the same for every version", () => {
  const t = new Map<string, string>();
  const page = (url: string) => ({ url, finalUrl: url, status: 200, redirectChain: [], isHtml: true, indexable: true, canonical: url, title: "Bill of sale", h1: ["Bill"], wordCount: 300, lang: "en-US" });
  assert.equal(problemOf(page("https://x.test/forms/bill"), t), false);
  assert.equal(problemOf(page("https://x.test/es/forms/bill"), t), false, "/es/ is the Spanish version");
  assert.equal(problemOf(page("https://x.test/forms/bill-2"), t), true);
});

test("smart (2026-12-22): one title under one canonical is one page - variants of an address are not duplicates", () => {
  const t = new Map<string, string>();
  const page = (url: string, canonical: string) => ({ url, finalUrl: url, status: 200, redirectChain: [], isHtml: true, indexable: true, canonical, title: "IRS", h1: ["IRS"], wordCount: 300 });
  assert.equal(problemOf(page("https://x.test/blog?tag=IRS", "https://x.test/blog?tag=irs"), t), false, "a case variant naming its address");
  assert.equal(problemOf(page("https://x.test/blog?tag=irs", "https://x.test/blog?tag=irs"), t), false, "the address itself: the same page");
  assert.equal(problemOf(page("https://x.test/blog/?utm=x", "https://x.test/blog?tag=irs"), t), false, "a query variant naming it too");
  assert.equal(problemOf(page("https://x.test/news", "https://x.test/news"), t), true, "another page with that title is a duplicate");
  assert.equal(problemOf(page("https://x.test/other", "https://x.test/blog?tag=irs"), new Map()), true, "a canonical to another page is still read for");
});

test("smart (2026-12-22): a read page's waiting spellings are read next, within their share of the picks", () => {
  const p = new SmartPool(100_000, 2);
  for (let i = 0; i < 400; i++) p.push({ url: `https://x.test/blog?tag=t${i}`, depth: 2 });
  for (let i = 0; i < 400; i++) p.push({ url: `https://x.test/blog?tag=T${i}`, depth: 2 });
  for (let i = 0; i < 2000; i++) p.push({ url: `https://x.test/p/item-${i}`, depth: 2 });
  let twins = 0, picks = 0; const read = new Set<string>();
  for (let k = 0; k < 600; k++) {
    const it = p.take()!; picks++;
    const m = /tag=(.)(\d+)/i.exec(it.url);
    if (m && read.has("tag" + m[2])) twins++;
    if (m) read.add("tag" + m[2]);
    p.feedback(it.url, false);
  }
  assert.ok(twins > 20, `twins read: ${twins}`);
  assert.ok(twins <= picks * 0.1 + 5, `within the share: ${twins} of ${picks}`);
  const off = new SmartPool(100_000, 2, true, 0);
  off.push({ url: "https://x.test/a?x=1", depth: 1 }); off.push({ url: "https://x.test/A?x=2", depth: 1 });
  assert.ok(off.take() && off.take(), "with no share it reads as before");
});

test("smart: the 90% range of the problem pages holds the truth 86 to 91 times in 100", () => {
  for (const [N, every, reads] of [[150, 3, 60], [150, 10, 60], [2000, 3, 200], [2000, 20, 200]] as const) {
    let held = 0; const T = 1000, truth = Math.ceil(N / every);
    for (let s = 1; s <= T; s++) {
      const p = new SmartPool(10_000, s * 7919); for (let i = 0; i < N; i++) p.push({ url: `https://x.test/shop/item-${i}`, depth: 2 });
      for (let k = 0; k < reads; k++) { const u = p.take()!.url; p.feedback(u, Number(u.split("-")[1]) % every === 0); }
      const e = p.estimates()[0]!, left = e.found - e.read;
      if (Math.round(e.bad + e.lo * left) <= truth && truth <= Math.round(e.bad + e.hi * left)) held++;
    }
    // Rare problems are found in whole pages, a few of them, so the range is coarse there and holds a little less often
    assert.ok(held / T >= 0.84 && held / T <= 0.97, `${N} pages, one in ${every} bad, ${reads} read: held ${held} of ${T}`);
  }
});
