import { test } from "node:test";
import assert from "node:assert/strict";
import { mapSection, sectionCounts } from "../../src/crawl/mapSection.js";

test("the live map's block: the folder, past a language folder; a page at the top belongs to /", () => {
  const S = "https://example.com";
  for (const [u, k] of [["", "/"], ["/", "/"], ["/about", "/"], ["/blog/", "/"], ["/blog/a", "/blog"], ["/blog/2026/a/b/c", "/blog"], ["/uk", "/"], ["/uk/blog/a", "/blog"], ["/pt-br/shop/x?p=/a/b", "/shop"],
    ["/uk/about", "/"], ["/a?next=/x/y", "/"], ["?q=/x/y", "/"], ["/blog/a#/z", "/blog"]] as const) assert.equal(mapSection(S + u), k, u);
});

test("what waits is counted by block, the largest first, the tail summed", () => {
  const u = (p: string, n: number) => Array.from({ length: n }, (_, i) => ({ url: `https://example.com/${p}/${i}` }));
  assert.deepEqual(sectionCounts([...u("b", 2), ...u("a", 5), ...u("c", 1)]), [["/a", 5], ["/b", 2], ["/c", 1]]);
  assert.deepEqual(sectionCounts([...u("b", 2), ...u("a", 5), ...u("c", 1)], 1), [["/a", 5], ["", 3]]);
  assert.deepEqual(sectionCounts([]), []);
});
