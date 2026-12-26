import { test } from "node:test";
import assert from "node:assert/strict";
import { finalizeGraph } from "../../src/crawl/crawl.js";
import { LinkGraph } from "../../src/crawl/graph.js";

// A site of 400 pages with navigation, random links, duplicates, fragments, redirects and links to pages never
// crawled.
function site(seed = 7) {
  let s = seed;
  const r = () => { s = (s * 1103515245 + 12345) % 2147483648; return s / 2147483648; };
  const url = (i: number) => (i === 0 ? "https://e.com/" : `https://e.com/p/${i}`);
  return Array.from({ length: 400 }, (_, i) => {
    const out: string[] = ["https://e.com/", "https://e.com/p/1", "https://e.com/p/2#top"];
    for (let k = 0; k < 25; k++) out.push(url(Math.floor(r() * 450))); // Some beyond 399: never crawled
    if (i % 9 === 0) out.push(url(i + 1), url(i + 1)); // A duplicate counts twice
    const redirect = i % 37 === 5;
    return { url: url(i), finalUrl: redirect ? url(i + 3) : url(i), redirectChain: redirect ? [{ url: url(i), status: 301 }] : [], internalOutlinks: out,
      inlinks: 0, uniqueInlinks: 0, depth: null as number | null, linkScore: 0, pagerank: 0 };
  });
}

test("the numeric graph gives the numbers the record links gave, after the records drop their links", () => {
  const a = site(), b = site();
  finalizeGraph(a, "https://e.com/");
  const g = new LinkGraph();
  for (const p of b) g.push(p.internalOutlinks);
  for (const p of b) p.internalOutlinks = [];
  finalizeGraph(b, "https://e.com/", g);
  const pick = (p: (typeof a)[number]) => [p.inlinks, p.uniqueInlinks, p.depth, p.linkScore, p.pagerank];
  assert.deepEqual(b.map(pick), a.map(pick));
  assert.ok(a.some((p) => p.depth === 2) && a.some((p) => p.inlinks > 10));
});

test("a graph that does not match the pages is not used", () => {
  const a = site(3), b = site(3);
  finalizeGraph(a, "https://e.com/");
  const g = new LinkGraph(); g.push(["https://e.com/"]); // One page, not 400
  finalizeGraph(b, "https://e.com/", g);
  assert.deepEqual(b.map((p) => p.inlinks), a.map((p) => p.inlinks));
});

test("replacing and removing pages keeps index i on page i", () => {
  const g = new LinkGraph();
  g.push(["https://e.com/a"]); g.push(["https://e.com/b"]); g.push(["https://e.com/c#x"]);
  g.set(1, ["https://e.com/z", "https://e.com/a"]);
  g.filter((i) => i !== 0);
  assert.equal(g.size, 2);
  assert.deepEqual(g.linksOf(0), ["https://e.com/z", "https://e.com/a"]);
  assert.deepEqual(g.linksOf(1), ["https://e.com/c"]);
});
