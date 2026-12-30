import { test } from "node:test";
import assert from "node:assert/strict";
import { parsePage } from "../../src/crawl/page.js";

const page = (html: string, url = "https://shop.test/p") => parsePage({ url, finalUrl: url, status: 200, contentType: "text/html", html, headers: new Headers(), siteOrigin: "https://shop.test" });
const ld = (o: unknown) => `<script type="application/ld+json">${JSON.stringify({ "@context": "https://schema.org", ...(o as object) })}</script>`;

test("markup vs page: an author named in a box outside the main text is on the page (2026-12-30)", () => {
  const art = { "@type": "Article", headline: "Ten ways to descale a kettle", author: { "@type": "Person", name: "Olena Shevchenko" } };
  const html = (box: string) => `<html><head>${ld(art)}</head><body><main><h1>Ten ways to descale a kettle</h1><p>${"Descale it with vinegar. ".repeat(30)}</p></main><aside>${box}</aside></body></html>`;
  assert.equal(page(html("<span>Olena Shevchenko</span>")).schemaMismatch, undefined);
  assert.deepEqual(page(html("<span>Editors</span>")).schemaMismatch, ["author"]);
});
