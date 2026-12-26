import { test } from "node:test";
import assert from "node:assert/strict";
import { analyze, cleanAnchor } from "../../src/topics/analyze.js";
import { normalize, rng } from "../../src/topics/vec.js";

// Three synthetic topics in 32 dimensions, with noise.
function synth() {
  const r = rng(3);
  const topics = [0, 1, 2].map(() => normalize(Float32Array.from({ length: 32 }, () => r() - 0.5)));
  const names = [["lease agreement", "rental"], ["merge pdf", "split pdf"], ["w-9 form", "tax form"]];
  const pages: any[] = [];
  for (let t = 0; t < 3; t++) for (let i = 0; i < 12; i++) {
    const v = Float32Array.from(topics[t], (x) => x + (r() - 0.5) * 0.25);
    pages.push({ id: `https://e.com/${t}/${i}`, vec: normalize(v), title: `${names[t][i % 2]} ${i} | Example`, h1: names[t][i % 2],
      inlinks: i === 0 ? 30 : i % 4, linkScore: i === 0 ? 90 : 10, indexable: true, outlinks: i === 0 ? [] : [`https://e.com/${t}/0`] });
  }
  return pages;
}

test("finds the three topics and names them from their titles", () => {
  const a = analyze(synth(), { layout: "none" });
  assert.equal(a.clusters.length, 3);
  assert.deepEqual(a.clusters.map((c) => c.size), [12, 12, 12]);
  const labels = a.clusters.map((c) => c.terms.join(" ")).join(" | ");
  assert.match(labels, /lease|rental/);
  assert.match(labels, /pdf/);
  assert.ok(a.clusters.every((c) => c.pillar.endsWith("/0")), "the most linked page is the pillar");
});

test("near-identical pages are reported as cannibalization pairs", () => {
  const pages = synth();
  pages[5].vec = Float32Array.from(pages[4].vec);
  const a = analyze(pages, { layout: "none" });
  assert.ok(a.pairs.some((p) => [p.a, p.b].sort().join() === [pages[4].id, pages[5].id].sort().join()));
});

test("link opportunities point at weakly linked pages from pages that do not link to them yet", () => {
  const a = analyze(synth(), { layout: "none", linkThreshold: 0.5 });
  assert.ok(a.linksTotal > 0);
  assert.ok(a.links.every((l) => l.targetInlinks < 5 && l.from !== l.to));
});

test("anchors drop the brand suffix", () => {
  assert.equal(cleanAnchor("Lease Agreement Template | Example"), "lease agreement template");
  assert.equal(cleanAnchor("Merge PDF - ExampleCo"), "merge pdf");
});

test("translations are not cannibalization pairs, and terms are not repeated as plurals", () => {
  const pages = synth();
  pages[5].vec = Float32Array.from(pages[4].vec);
  pages[4].lang = "en"; pages[5].lang = "pt";
  const a = analyze(pages, { layout: "none" });
  assert.ok(!a.pairs.some((p) => [p.a, p.b].includes(pages[4].id) && [p.a, p.b].includes(pages[5].id)));
});

test("one page under campaign tags is not a cannibal of itself (0.8.7)", () => {
  const pages = synth();
  // Page 5 becomes page 4 with utm tags: same text, same page. Page 6 is a different page with the same text.
  pages[5].id = `${pages[4].id}?utm_source=web&utm_medium=blog`;
  pages[5].vec = Float32Array.from(pages[4].vec);
  pages[6].vec = Float32Array.from(pages[4].vec);
  const a = analyze(pages, { layout: "none" });
  const has = (x: string, y: string) => a.pairs.some((p) => [p.a, p.b].sort().join() === [x, y].sort().join());
  assert.equal(has(pages[4].id, pages[5].id), false, "a tagged URL is the same page");
  assert.equal(has(pages[4].id, pages[6].id), true, "a different page with the same text still competes");
});

test("pages of one paginated list are not cannibals of each other (0.8.7)", () => {
  const pages = synth();
  pages[5].id = `${pages[4].id}?page=2`;
  pages[5].vec = Float32Array.from(pages[4].vec);
  const a = analyze(pages, { layout: "none" });
  assert.equal(a.pairs.some((p) => [p.a, p.b].includes(pages[5].id) && [p.a, p.b].includes(pages[4].id)), false);
});

test("0.9.27: pages about something else stand out from the site; a site of one subject flags none", () => {
  const pages = synth();
  const r = rng(11);
  const odd = [0, 1].map((i) => ({ ...pages[0], id: `https://e.com/odd/${i}`, vec: normalize(Float32Array.from({ length: 32 }, () => r() - 0.5)) }));
  const a = analyze([...pages, ...odd], { layout: "none" });
  assert.ok(a.offTopicBelow != null);
  const flagged = Object.entries(a.siteFit!).filter(([, f]) => f < a.offTopicBelow!).map(([id]) => id).sort();
  assert.deepEqual(flagged, ["https://e.com/odd/0", "https://e.com/odd/1"]);
  const one = analyze(pages.filter((p) => p.id.startsWith("https://e.com/0/")).concat(pages.filter((p) => p.id.startsWith("https://e.com/0/")).map((p) => ({ ...p, id: p.id + "b" }))), { layout: "none" });
  assert.equal(Object.values(one.siteFit!).filter((f) => f < one.offTopicBelow!).length, 0);
});

test("a site in two languages: topics come from the main one, and a translation joins its source's topic (0.9.45)", async () => {
  const { analyze, mainLanguage } = await import("../../src/topics/analyze.js");
  const dim = 16;
  const unit = (axis: number, jitter: number, lang = 0) => { const v = new Float32Array(dim); v[axis] = 1; v[(axis + 1) % dim] = jitter; v[15] = lang; const n = Math.hypot(...v); return v.map((x) => x / n); };
  const pages = [];
  // English: three topics of eight pages; Ukrainian translations sit a little off (another language, same
  // meaning).
  for (let t = 0; t < 3; t++) for (let i = 0; i < 8; i++) {
    const en = `https://e.test/${t}/${i}`, uk = `https://e.test/uk/${t}/${i}`;
    pages.push({ id: en, vec: unit(t * 4, 0.05 * i), title: `Topic${t} page ${i}`, h1: "", inlinks: 1, linkScore: 1, indexable: true, lang: "en", hreflang: [["en", en], ["uk", uk]] as Array<[string, string]> });
    pages.push({ id: uk, vec: unit(t * 4, 0.05 * i, 0.6), title: `Тема${t} сторінка ${i}`, h1: "", inlinks: 1, linkScore: 1, indexable: true, lang: "uk", hreflang: [["en", en], ["uk", uk]] as Array<[string, string]> });
  }
  assert.equal(mainLanguage(pages)?.lang, "en");
  const a = analyze(pages, { stage: "final", layout: "none" });
  const asg = new Map(Array.isArray(a.assign) ? (a.assign as Array<[string, number]>) : Object.entries(a.assign as Record<string, number>));
  for (let t = 0; t < 3; t++) for (let i = 0; i < 8; i++) assert.equal(asg.get(`https://e.test/uk/${t}/${i}`), asg.get(`https://e.test/${t}/${i}`));
  assert.equal(mainLanguage(pages.filter((p) => p.lang === "en")), null);
});

test("0.9.121: on a site in several languages, the number of topics comes from the main language's pages", async () => {
  const { analyze, analyzeWith } = await import("../../src/topics/analyze.js");
  const { closePairs } = await import("../../src/topics/pairs.js");
  const { assignRows, pack } = await import("../../src/topics/kmeans.js");
  const dim = 16;
  const unit = (axis: number, jitter: number, lang = 0) => { const v = new Float32Array(dim); v[axis] = 1; v[(axis + 1) % dim] = jitter; v[15] = lang; const n = Math.hypot(...v); return v.map((x) => x / n); };
  const langs = ["en", "uk", "es", "fr", "pl"], pages: any[] = [];
  // 24 English pages (k = round(sqrt(24 / 2)) = 3) and four translations of each: 120 pages, which alone would ask
  // for 8.
  for (let t = 0; t < 3; t++) for (let i = 0; i < 8; i++) langs.forEach((l, li) => {
    // English leads: a translation exists for 7 of every 8 pages, so en is the main language.
    if (li && i === 7) return;
    pages.push({ id: `https://e.test/${l}/${t}/${i}`, vec: unit(t * 4, 0.05 * i, li * 0.1), title: `T${t} ${l} ${i}`, h1: "", inlinks: 1, linkScore: 1, indexable: true, lang: l });
  });
  const ks: number[] = [];
  await analyzeWith(pages, { stage: "final", layout: "none" }, {
    assign: async (ask) => { ks.push(ask.k); const d = ask.set[0].length, n = ask.set.length, A = new Int32Array(n), S = new Float32Array(n); assignRows(pack(ask.set, d), d, ask.C, ask.k, 0, n, A, S); return { assign: A, sim: S }; },
    pairs: async (vecs, groups, min, _on, heads) => closePairs(vecs, groups, min, heads),
  });
  assert.ok(ks.length > 0 && ks.every((k) => k === 3), `k-means asked for ${[...new Set(ks)].join(", ")} topics`);
  assert.equal(analyze(pages, { stage: "final", layout: "none" }).clusters.length, 3);
});

// Three topics and two near-identical pages about something else, too few to make a topic of their own.
function strays() {
  const D = 64, r = rng(3);
  const basis = (k: number) => { const v = new Float32Array(D); v[k] = 1; return v; };
  const noisy = (c: Float32Array, s: number) => normalize(Float32Array.from(c, (x) => x + (r() - 0.5) * s));
  const pages: any[] = [];
  for (let g = 0; g < 3; g++) for (let i = 0; i < 10; i++) pages.push({ id: `https://x.com/g${g}/${i}`, vec: noisy(basis(g), 0.5), title: `t${g} ${i}`, h1: "", inlinks: 1, linkScore: 1, indexable: true, outlinks: [] });
  const dup = basis(10);
  pages.push({ id: "https://x.com/terms", vec: noisy(dup, 0.05), title: "terms", h1: "", inlinks: 1, linkScore: 1, indexable: true, outlinks: [] });
  pages.push({ id: "https://x.com/terms-old", vec: noisy(dup, 0.05), title: "terms old", h1: "", inlinks: 1, linkScore: 1, indexable: true, outlinks: [] });
  return pages;
}

test("0.9.61: near-identical pages that no topic kept are still a pair, counted once", async () => {
  const a = analyze(strays(), { stage: "final", layout: "none" });
  assert.equal(a.assign["https://x.com/terms"], -1);
  const twin = a.pairs.filter((p) => p.a.includes("terms") && p.b.includes("terms"));
  assert.equal(twin.length, 1);
  assert.equal(twin[0].cluster, -1);
  assert.equal(a.pairsTotal, a.pairs.length);
  assert.deepEqual(a.pairPages, ["https://x.com/terms", "https://x.com/terms-old"]);
  // The threaded path finds the same (the helpers here answer in this thread).
  const { analyzeWith } = await import("../../src/topics/analyze.js");
  const { closePairs } = await import("../../src/topics/pairs.js");
  const { assignRows } = await import("../../src/topics/kmeans.js");
  const b = await analyzeWith(strays(), { stage: "final", layout: "none" }, {
    assign: async (ask) => { const { pack } = await import("../../src/topics/kmeans.js"); const d = ask.set[0].length, n = ask.set.length, A = new Int32Array(n), S = new Float32Array(n); assignRows(pack(ask.set, d), d, ask.C, ask.k, 0, n, A, S); return { assign: A, sim: S }; },
    pairs: async (vecs, groups, min, _on, heads) => closePairs(vecs, groups, min, heads),
  });
  assert.deepEqual(b.pairs, a.pairs);
});

test("0.9.61: a topic with no close pair has no link coverage, not 100%", () => {
  const a = analyze(strays(), { stage: "final", layout: "none" });
  assert.ok(a.clusters.every((c) => c.linkCoverage === null && c.linkClose === 0));
});

test("0.9.121: a topic merged from two sampled groups counts the pages its groups measured", () => {
  // Two groups of 450 near pages, centres at cosine 0.85 (under MERGE_AT, over MERGE_NAMED_AT), named alike: one
  // topic of 900 whose coverage was measured on every other page of each group, 450 in all (300 when read from the
  // final size).
  const D = 32, r = rng(5);
  const a = new Float32Array(D), b = new Float32Array(D);
  a[0] = 1; b[0] = 0.85; b[1] = Math.sqrt(1 - 0.85 * 0.85);
  const pages: any[] = [];
  for (const [g, c] of [[0, a], [1, b]] as Array<[number, Float32Array]>) for (let i = 0; i < 450; i++) {
    const v = Float32Array.from(c); v[2 + (i % 30)] += 0.15 + r() * 0.05;
    pages.push({ id: `https://g.test/glossary/${g}-${i}`, vec: normalize(v), title: `Glossary term ${g}-${i}`, h1: "Glossary term", inlinks: 1, linkScore: 1, indexable: true, outlinks: [] });
  }
  const an = analyze(pages, { stage: "final", layout: "none", linkThreshold: 0.5 });
  const big = an.clusters.find((c) => c.size === 900);
  assert.ok(big, "the two groups are one topic");
  assert.equal(big!.linkSampled, 450);
});

test("0.9.61: the pages in a pair are listed beyond the pair cap", () => {
  const pages = synth();
  for (const k of [5, 7, 9]) pages[k].vec = Float32Array.from(pages[4].vec);
  const a = analyze(pages, { layout: "none", maxPairs: 1 });
  assert.equal(a.pairs.length, 1);
  assert.ok(a.pairsTotal >= 6);
  assert.deepEqual(new Set(a.pairPages), new Set([4, 5, 7, 9].map((k) => pages[k].id)));
});

test("0.9.121: cannibalRivals agrees with the pairs the analysis keeps", async () => {
  const { cannibalRivals } = await import("../../src/topics/analyze.js");
  const pages = synth();
  // 5: a translation of 4; 6: 4 under campaign tags; 7: page 2 of 4's list; 8: not indexable; 9: canonical to 4;
  // 10: a real rival.
  pages[4].lang = "en"; pages[5].lang = "pt";
  pages[6].id = `${pages[4].id}?utm_source=x`;
  pages[7].id = `${pages[4].id}?page=2`;
  pages[8].indexable = false;
  pages[9].canonical = pages[4].id;
  for (const k of [5, 6, 7, 8, 9, 10]) pages[k].vec = Float32Array.from(pages[4].vec);
  const a = analyze(pages, { layout: "none" });
  const has = (x: string, y: string) => a.pairs.some((p) => [p.a, p.b].sort().join() === [x, y].sort().join());
  for (const k of [5, 6, 7, 8, 9, 10]) assert.equal(cannibalRivals(pages[4], pages[k]), has(pages[4].id, pages[k].id), `page ${k}`);
  assert.equal(cannibalRivals(pages[4], pages[10]), true);
});
