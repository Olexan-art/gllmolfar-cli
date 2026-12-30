import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { crawlSite, type CrawlEvent, type CrawlOptions } from "../../src/crawl/crawl.js";
import { isVariant, namesClean, VARIANT_LEARN, VariantGate } from "../../src/crawl/variants.js";

const page = (url: string, canonical: string, over: object = {}) => ({ url, status: 200, isHtml: true, canonical, redirectChain: [], ...over });
const H = "https://e.com";

test("a variant is an address with parameters that do not walk through a list", () => {
  for (const u of ["/a?source=x", "/a?sort=new&color=red", "/?ref=1"]) assert.equal(isVariant(H + u), true, u);
  for (const u of ["/a", "/a?", "/a?page=2", "/a?sort=new&paged=3", "/a?p=12", "/a?offset=20", "/a?sf_page=2", "/a?cursor=abc"]) assert.equal(isVariant(H + u), false, u);
  assert.equal(namesClean(H + "/a?x=1", H + "/a"), true);
  assert.equal(namesClean(H + "/a/?x=1", H + "/a"), true);
  for (const c of ["", H + "/a?x=1", H + "/b", "https://other.com/a"]) assert.equal(namesClean(H + "/a?x=1", c), false, c);
});

test("a pattern closes after enough duplicates, and one page of its own opens it again", () => {
  const g = new VariantGate(), u = (i: number) => `${H}/a?source=${i}`;
  for (let i = 0; i < VARIANT_LEARN - 1; i++) assert.equal(g.learn(page(u(i), H + "/a")), null);
  assert.equal(g.learn(page(u(90), "", { status: 500 })), null, "an error teaches nothing");
  assert.equal(g.leaveOut(u(100)), false, "still learning");
  assert.equal(g.learn(page(u(4), H + "/a")), "closed");
  assert.equal(g.leaveOut(`${H}/a?color=1`), false, "another parameter is another pattern");
  assert.equal(g.leaveOut(`${H}/a?source=1&page=2`), false);
  const read: string[] = [];
  for (let i = 100; i < 200; i++) if (!g.leaveOut(u(i))) read.push(u(i));
  assert.equal(read.length, 2, "one in fifty is still read");
  for (let i = 100; i < 200; i++) assert.equal(g.leaveOut(u(i)), !read.includes(u(i)), "the same answer when linked again");
  assert.equal(g.skipped, 98);
  assert.equal(g.summary()[0].skipped, 98);
  const back = g.learn(page(read[0], read[0]));
  assert.ok(Array.isArray(back) && back.length === 98);
  assert.equal(g.skipped, 0); assert.equal(g.any, false); assert.deepEqual(g.summary(), []);
  assert.equal(g.leaveOut(u(500)), false);
});

/** A local site: 40 ?source= links to /item/N, 12 ?color= pages of their own, 12 list pages, 30 plain pages. */
async function site(run: (origin: string, hits: string[]) => Promise<void>) {
  const hits: string[] = [];
  const s = http.createServer((req, res) => {
    const o = `http://127.0.0.1:${(s.address() as AddressInfo).port}`, u = new URL(req.url!, o);
    if (u.pathname === "/robots.txt" || u.pathname.endsWith(".xml")) { res.writeHead(404); res.end(); return; }
    hits.push(req.url!);
    const n = (k: number, f: (i: number) => string) => Array.from({ length: k }, (_, i) => `<a href="${f(i)}">x${i}</a>`).join("");
    const links = u.pathname === "/" && !u.search ? n(40, (i) => `/item?source=s${i}`) + n(12, (i) => `/shirt?color=c${i}`) + n(12, (i) => `/list?page=${i + 2}`) + n(30, (i) => `/plain-${i}`) : "";
    const canonical = u.searchParams.has("color") ? o + req.url : o + u.pathname;
    res.writeHead(200, { "content-type": "text/html" });
    res.end(`<title>T ${req.url}</title><link rel="canonical" href="${canonical}"><h1>H</h1><p>Words of ${req.url}</p>${links}`);
  });
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
  try { await run(`http://127.0.0.1:${(s.address() as AddressInfo).port}`, hits); } finally { s.close(); }
}
const go = async (o: string, extra: Partial<CrawlOptions>) => {
  const events: CrawlEvent[] = [];
  const r = await crawlSite({ startUrl: o + "/", mode: "both", maxPages: 500, maxRps: 500, concurrency: 2, timeoutMs: 3000, renderMode: "off", onEvent: (e) => { events.push(e); }, ...extra });
  return { summary: r.summary, pages: r.pages, events };
};
const of = (hits: string[], p: string) => hits.filter((h) => h.startsWith(p)).length;

for (const order of ["bfs", "smart"] as const) test(`${order}: variants are left out and counted; the clean page, own pages and list pages are read`, () => site(async (o, hits) => {
  const { summary, events, pages } = await go(o, { order });
  const read = of(hits, "/item?");
  assert.ok(read >= VARIANT_LEARN && read <= VARIANT_LEARN + 3, `${read} variants read`); // a page in flight may finish
  assert.equal(of(hits, "/item") - read, 1, "the page without parameters, once");
  assert.equal(of(hits, "/shirt?"), 12); assert.equal(of(hits, "/list?"), 12); assert.equal(of(hits, "/plain-"), 30);
  const clean = pages.find((p) => p.url === o + "/item")!;
  assert.equal(clean.inlinks, 40 - read, "links to left-out variants count for the clean page"); assert.equal(clean.depth, 1);
  assert.equal(summary.variants?.length, 1);
  assert.equal(summary.variants![0].skipped, 40 - read);
  const last = events.filter((e) => e.type === "variants").at(-1);
  assert.ok(last?.type === "variants" && last.count === 40 - read);
}));

test("the URL limit is not spent on variants", () => site(async (o, hits) => {
  const { summary } = await go(o, { maxPages: 60 });
  assert.equal(summary.crawled, 60);
  assert.equal(new Set(hits).size, 60, "the address without parameters is asked for once"); // the start page is also asked for by the origin check
  assert.ok(of(hits, "/item?") <= VARIANT_LEARN + 3);
}));

test("a list of addresses is read as given", () => site(async (o, hits) => {
  const { summary } = await go(o, { mode: "list", listUrls: Array.from({ length: 20 }, (_, i) => `${o}/item?source=${i}`) } as Partial<CrawlOptions>);
  assert.equal(of(hits, "/item?"), 20); assert.equal(summary.variants, undefined);
}));

test("auto rendering passes over a page that names the page without parameters; \"all\" renders it", () => site(async (o) => {
  for (const renderMode of ["auto", "all"] as const) {
    const seen: string[] = [];
    await go(o, { renderMode, render: (async (url: string) => { seen.push(url.slice(o.length)); return { html: await (await fetch(url)).text() }; }) as never });
    assert.equal(of(seen, "/item?") > 0, renderMode === "all");
    assert.ok(of(seen, "/shirt?") > 0, "a page of its own is rendered");
  }
}));

test("a crawl that goes on does not ask for what the first part left out", () => site(async (o, hits) => {
  const stop = new AbortController(); let n = 0;
  const first = await go(o, { signal: stop.signal, onEvent: (e) => { if (e.type === "page" && ++n === 30) stop.abort(); } });
  const before = hits.length, read = of(hits, "/item?");
  assert.ok(first.pages.length < 80 && read >= VARIANT_LEARN);
  const { pages, summary } = await go(o, { resume: first.pages.map((p) => ({ ...p })) });
  assert.ok(of(hits.slice(before), "/item?") <= 1, "one is read now and then");
  const asked = [...new Set(hits)]; // a page in flight at the stop is asked for again
  assert.equal(of(asked, "/plain-"), 30); assert.equal(of(asked, "/shirt?"), 12); assert.equal(pages.filter((p) => p.url === o + "/item").length, 1);
  assert.equal(summary.variants![0].skipped + pages.filter((p) => p.url.includes("/item?")).length, 40);
}));
