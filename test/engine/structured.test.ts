import { test } from "node:test";
import assert from "node:assert/strict";
import * as cheerio from "../../src/crawl/vendor/cheerio.js";
import { microdataItems, rdfaItems, markupBlocks, itemTypes } from "../../src/crawl/structured.js";
import { checkJsonLd } from "../../src/crawl/schema.js";
import { parsePage } from "../../src/crawl/page.js";

const BASE = "https://shop.test/kettle";

const MICRODATA = `<html><body>
<div itemscope itemtype="https://schema.org/Product" itemid="#kettle">
  <h1 itemprop="name">Blue kettle</h1>
  <img itemprop="image" src="/img/kettle.jpg" alt="">
  <p itemprop="description">A steel kettle.</p>
  <span itemprop="brand" itemscope itemtype="https://schema.org/Brand"><span itemprop="name">Acme</span></span>
  <div itemprop="offers" itemscope itemtype="http://schema.org/Offer">
    <span itemprop="price" content="25.00">25 €</span><meta itemprop="priceCurrency" content="EUR">
    <link itemprop="availability" href="https://schema.org/InStock"><a itemprop="url" href="/kettle?buy">Buy</a>
  </div>
  <div itemprop="review" itemscope itemtype="https://schema.org/Review">
    <span itemprop="author">Ann</span><time itemprop="datePublished" datetime="2026-10-01">1 Oct</time>
  </div>
</div>
<ol itemscope itemtype="https://schema.org/BreadcrumbList">
  <li itemprop="itemListElement" itemscope itemtype="https://schema.org/ListItem"><a itemprop="item" href="/"><span itemprop="name">Home</span></a><meta itemprop="position" content="1"></li>
  <li itemprop="itemListElement" itemscope itemtype="https://schema.org/ListItem"><span itemprop="name">Kettles</span></li>
</ol>
<div itemscope itemtype="https://schema.org/Organization" itemref="org-name"></div><p id="org-name" itemprop="name">Acme Ltd</p>
<div itemscope itemtype="https://example.org/Thing"><span itemprop="name">Other vocab</span></div>
</body></html>`;

const RDFA = `<html><body vocab="https://schema.org/">
<div typeof="Product" resource="#p1">
  <span property="name">Red kettle</span>
  <img property="image" src="/img/red.jpg">
  <div property="offers" typeof="Offer"><span property="price" content="30">30 €</span><span property="priceCurrency">EUR</span></div>
  <div property="aggregateRating" typeof="AggregateRating"><span property="ratingValue">4.5</span></div>
</div>
<div prefix="s: http://schema.org/" vocab="">
  <article typeof="s:Article"><h1 property="s:headline">News</h1><time property="s:datePublished" datetime="2026-11-01">1 Nov</time><a property="s:author" href="/ann">Ann</a></article>
</div>
<p typeof="schema:Event"><span property="schema:name">Launch</span></p>
</body></html>`;

test("0.9.35 microdata: nested items, itemid, itemref and every kind of value", () => {
  const items = microdataItems(cheerio.load(MICRODATA), BASE);
  assert.equal(items.length, 4, "Product, BreadcrumbList, Organization, the other vocabulary; nested items are not top level");
  const p = items[0];
  assert.equal(p["@context"], "https://schema.org");
  assert.equal(p["@type"], "Product");
  assert.equal(p["@id"], "https://shop.test/kettle#kettle");
  assert.equal(p.name, "Blue kettle");
  assert.equal(p.image, "https://shop.test/img/kettle.jpg", "img → src, absolute");
  assert.deepEqual(p.brand, { "@type": "Brand", name: "Acme" });
  assert.deepEqual(p.offers, { "@type": "Offer", price: "25.00", priceCurrency: "EUR", availability: "https://schema.org/InStock", url: "https://shop.test/kettle?buy" }, "content attribute, meta, link, a");
  assert.deepEqual(p.review, { "@type": "Review", author: "Ann", datePublished: "2026-10-01" }, "time → datetime");
  const bc = items[1];
  assert.equal((bc.itemListElement as unknown[]).length, 2, "two values of one property are an array");
  assert.deepEqual((bc.itemListElement as Array<Record<string, unknown>>)[0], { "@type": "ListItem", item: "https://shop.test/", name: "Home", position: "1" });
  assert.equal(items[2].name, "Acme Ltd", "itemref");
  assert.equal(items[3]["@type"], "https://example.org/Thing", "another vocabulary keeps its IRI");
});

test("0.9.35 RDFa Lite: vocab, prefix, typeof, property, resource", () => {
  const items = rdfaItems(cheerio.load(RDFA), BASE);
  assert.equal(items.length, 3);
  const p = items[0];
  assert.equal(p["@type"], "Product");
  assert.equal(p["@id"], "https://shop.test/kettle#p1");
  assert.equal(p.name, "Red kettle");
  assert.equal(p.image, "https://shop.test/img/red.jpg");
  assert.deepEqual(p.offers, { "@type": "Offer", price: "30", priceCurrency: "EUR" });
  assert.deepEqual(p.aggregateRating, { "@type": "AggregateRating", ratingValue: "4.5" });
  assert.deepEqual(items[1], { "@context": "https://schema.org", "@type": "Article", headline: "News", datePublished: "2026-11-01", author: "https://shop.test/ann" });
  assert.equal(items[2]["@type"], "Event", "schema: is known without a prefix declaration");
  assert.deepEqual(itemTypes(items), ["Product", "Article", "Event"]);
});

test("0.9.35 microdata and RDFa get the JSON-LD checks: required and recommended properties", () => {
  const md = microdataItems(cheerio.load(MICRODATA), BASE), rdfa = rdfaItems(cheerio.load(RDFA), BASE);
  const c = checkJsonLd([], [...md, ...rdfa]);
  // Microdata Product: name, offers (price), image, description, brand present; sku missing.
  assert.ok(c.warnings.includes("Product.sku"));
  assert.ok(!c.errors.some((e) => e.startsWith("Product.")), c.errors.join(","));
  assert.ok(c.errors.includes("Review.reviewRating"));
  assert.ok(c.errors.includes("ListItem.position"), "the second breadcrumb has no position");
  // RDFa: AggregateRating without a count; the Event has no startDate or location.
  assert.ok(c.errors.includes("AggregateRating.ratingCount|reviewCount"));
  assert.ok(c.errors.includes("Event.startDate") && c.errors.includes("Event.location"));
  assert.ok(!c.errors.includes("context") && !c.errors.includes("parse"), "no @context check for microdata or RDFa");
  const blocks = markupBlocks(md, rdfa);
  assert.deepEqual(blocks.map((b) => b.src), ["microdata", "microdata", "microdata", "microdata", "rdfa", "rdfa", "rdfa"]);
  assert.deepEqual(JSON.parse(blocks[4].json)["@type"], "Product");
});

test("0.9.35 a crawled page carries its sources, its markup and the checks", () => {
  const read = (html: string) => parsePage({ url: BASE, finalUrl: BASE, status: 200, contentType: "text/html", html, headers: new Headers(), siteOrigin: "https://shop.test", isInternal: () => true });
  const md = read(MICRODATA);
  assert.deepEqual(md.schemaSources, ["microdata"]);
  assert.ok(md.schemaErrors!.includes("Review.reviewRating"));
  assert.equal(md.markup!.length, 4);
  const rd = read(RDFA);
  assert.deepEqual(rd.schemaSources, ["rdfa"]);
  assert.ok(rd.schemaTypes.includes("Article") && rd.schemaTypes.includes("Event"));
  const both = read(`<html><head><script type="application/ld+json">{"@context":"https://schema.org","@type":"WebSite","name":"Shop"}</script></head><body><p typeof="schema:Person"><span property="schema:name">Ann</span></p></body></html>`);
  assert.deepEqual(both.schemaSources, ["jsonld", "rdfa"]);
  const none = read(`<html><body><p>No markup</p></body></html>`);
  assert.deepEqual(none.schemaSources, []);
  assert.equal(none.markup, undefined);
});
