import { test } from "node:test";
import assert from "node:assert/strict";
import { textSignature, decodeSignature, signatureSimilarity, textNearPairs, closestOf, textWords, SIG_SIZE, TEXT_DUP_MIN } from "../../src/crawl/neardup.js";
import { parsePage } from "../../src/crawl/page.js";

// A deterministic text generator: no Math.random, so the test reads the same every run.
function words(seed: number, n: number): string[] {
  const out: string[] = [];
  let x = seed >>> 0;
  for (let i = 0; i < n; i++) { x = (Math.imul(x, 1103515245) + 12345) >>> 0; out.push("w" + ((x >>> 8) % 5000).toString(36)); }
  return out;
}
/** Jaccard of the 5-word shingle sets, measured exactly. */
function jaccard(a: string, b: string): number {
  const sh = (t: string) => { const w = textWords(t), s = new Set<string>(); for (let i = 0; i + 5 <= w.length; i++) s.add(w.slice(i, i + 5).join(" ")); return s; };
  const x = sh(a), y = sh(b);
  let both = 0; for (const v of x) if (y.has(v)) both++;
  return both / (x.size + y.size - both);
}

test("0.9.35 near dup: a signature is deterministic, 96 values, and absent for a short text", () => {
  const t = words(1, 400).join(" ");
  assert.equal(textSignature(t), textSignature(t));
  assert.equal(decodeSignature(textSignature(t))!.length, SIG_SIZE);
  assert.equal(textSignature("only a few words here"), undefined);
  assert.equal(decodeSignature("not base64 of ours"), null);
  assert.equal(decodeSignature(undefined), null);
  // Case and punctuation do not change the words.
  assert.equal(textSignature(t.toUpperCase().replace(/ /g, ", ")), textSignature(t));
});

test("0.9.35 near dup: the estimate follows the measured Jaccard similarity", () => {
  // One estimate is off by about 0.04 at J = 0.8 (96 values); the mean over ten texts must be close and unbiased.
  for (const changed of [0, 5, 20, 60, 200]) {
    let err = 0;
    for (let seed = 1; seed <= 10; seed++) {
      const base = words(seed * 7, 1000), other = base.slice();
      for (let i = 0; i < changed; i++) other[(i * 37 + seed) % other.length] = "x" + i;
      const a = base.join(" "), b = other.join(" ");
      err += signatureSimilarity(decodeSignature(textSignature(a))!, decodeSignature(textSignature(b))!) - jaccard(a, b);
    }
    assert.ok(Math.abs(err / 10) < 0.04, `changed ${changed}: mean error ${err / 10}`);
  }
});

test("0.9.35 near dup: pairs at 0.9 and above are found, unrelated pages are not, and skip leaves a pair out", () => {
  const a = words(11, 800);
  const nearA = a.slice(); nearA[100] = "changed"; nearA[500] = "words"; // Two words in 800: Jaccard about 0.98
  const half = a.slice(0, 400).concat(words(12, 400)); // Half the text: Jaccard about 0.33
  const pages = [a.join(" "), nearA.join(" "), half.join(" "), words(13, 800).join(" "), "too short"];
  const pairs = textNearPairs(pages.map(textSignature));
  assert.deepEqual(pairs.map((p) => [p.a, p.b]), [[0, 1]]);
  assert.ok(pairs[0].sim >= TEXT_DUP_MIN);
  assert.deepEqual(textNearPairs(pages.map(textSignature), { skip: (x, y) => x === 0 && y === 1 }), []);
  const best = closestOf(pairs);
  assert.equal(best.get(0)!.other, 1);
  assert.equal(best.get(1)!.other, 0);
  assert.equal(best.has(2), false);
});

test("0.9.35 near dup: a template repeated on thousands of pages is not compared pair by pair", () => {
  // 3000 pages that are one text with one word changed each: every page has a near duplicate, the work stays
  // bounded.
  const base = words(21, 300);
  const sigs: Array<string | undefined> = [];
  for (let i = 0; i < 3000; i++) { const w = base.slice(); w[i % 300] = "p" + i; sigs.push(textSignature(w.join(" "))); }
  const t0 = Date.now();
  const pairs = textNearPairs(sigs);
  const ms = Date.now() - t0;
  const best = closestOf(pairs);
  assert.equal(best.size, 3000, "every page has its closest page");
  assert.ok(pairs.length < 3000 * 12 * 31, `pairs bounded by the bucket window: ${pairs.length}`);
  assert.ok(ms < 20_000, `took ${ms} ms`);
});

test("0.9.35 near dup: the crawler stores textSig on a page with enough text", () => {
  const body = words(31, 200).join(" ");
  const rec = parsePage({ url: "https://x.test/a", finalUrl: "https://x.test/a", status: 200, contentType: "text/html", html: `<html><head><title>A</title></head><body><main><p>${body}</p></main></body></html>`, headers: new Headers(), siteOrigin: "https://x.test", isInternal: () => true });
  assert.equal(rec.textSig, textSignature(rec.bodyText));
  const short = parsePage({ url: "https://x.test/b", finalUrl: "https://x.test/b", status: 200, contentType: "text/html", html: `<html><body><p>Hello there</p></body></html>`, headers: new Headers(), siteOrigin: "https://x.test", isInternal: () => true });
  assert.equal(short.textSig, undefined);
});
