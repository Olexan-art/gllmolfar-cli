import { test } from "node:test";
import assert from "node:assert/strict";
import { parsePage } from "../../src/crawl/page.js";
import { finalizeGraph, finalizeGraphAsync } from "../../src/crawl/crawl.js";

const html = `<!doctype html><html lang="en"><head><title> Lease Agreement Template | Example </title>
<meta name="description" content="Fill out a lease online.">
<link rel="canonical" href="/forms/lease">
<link rel="alternate" hreflang="uk" href="https://example.com/uk/forms/lease">
<meta name="robots" content="index, follow">
<script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"WebPage"},{"@type":"FAQPage"}]}</script>
</head><body><nav><a href="/">Home</a></nav><main><h1>Lease Agreement Template</h1>
<p>A lease agreement sets the terms between a landlord and a tenant.</p><h2>How it works</h2>
<p>Pick a state, <a href="/forms/lease-texas#top">Texas</a>, then sign. <a href="https://irs.gov/x">IRS</a> <a href="mailto:a@b.c">mail</a></p></main></body></html>`;

test("parsePage reads the fields the SEO Spider tabs need", () => {
  const p = parsePage({ url: "https://example.com/forms/lease", finalUrl: "https://example.com/forms/lease", status: 200,
    contentType: "text/html", html, headers: new Headers(), siteOrigin: "https://example.com" });
  assert.equal(p.title, "Lease Agreement Template | Example");
  assert.equal(p.metaDescription, "Fill out a lease online.");
  assert.equal(p.canonical, "https://example.com/forms/lease");
  assert.equal(p.indexable, true);
  assert.deepEqual(p.h1, ["Lease Agreement Template"]);
  assert.ok(p.h2.includes("How it works"));
  assert.deepEqual(p.hreflang, [{ lang: "uk", href: "https://example.com/uk/forms/lease" }]);
  assert.deepEqual(p.schemaTypes.sort(), ["FAQPage", "WebPage"]);
  assert.ok(p.internalOutlinks.includes("https://example.com/forms/lease-texas"));
  assert.deepEqual(p.externalOutlinks, ["https://irs.gov/x"]);
  assert.match(p.bodyText, /landlord and a tenant/);
  assert.equal(p.contentHash.length, 16);
});

test("noindex and a foreign canonical make a page non-indexable", () => {
  const p = parsePage({ url: "https://example.com/a", finalUrl: "https://example.com/a", status: 200, contentType: "text/html",
    html: html.replace("index, follow", "noindex"), headers: new Headers(), siteOrigin: "https://example.com" });
  assert.equal(p.indexabilityStatus, "noindex");
  const q = parsePage({ url: "https://example.com/b", finalUrl: "https://example.com/b", status: 200, contentType: "text/html",
    html, headers: new Headers(), siteOrigin: "https://example.com" });
  assert.equal(q.indexabilityStatus, "Canonicalised");
});

test("finalizeGraph counts inlinks and click depth", () => {
  const mk = (url: string, out: string[]) => ({ url, finalUrl: url, internalOutlinks: out, redirectChain: [] } as any);
  const pages = [mk("https://e.com/", ["https://e.com/a", "https://e.com/b"]), mk("https://e.com/a", ["https://e.com/b"]), mk("https://e.com/b", []), mk("https://e.com/orphan", [])];
  finalizeGraph(pages, "https://e.com/");
  assert.equal(pages[2].inlinks, 2);
  assert.equal(pages[2].depth, 1);
  assert.equal(pages[3].depth, null);
  assert.equal(pages[3].inlinks, 0);
});

test("click depth: shortest path, redirects one click further, a redirect never takes its target's place", () => {
  const mk = (url: string, out: string[], finalUrl = url) => ({ url, finalUrl, internalOutlinks: out, redirectChain: finalUrl === url ? [] : [{ url, status: 301 }] } as any);
  const pages = [
    mk("https://e.com/", ["https://e.com/a", "https://e.com/old"]),
    mk("https://e.com/a", ["https://e.com/a/b"]),
    mk("https://e.com/a/b", ["https://e.com/a/b/c", "https://e.com/target"]),
    mk("https://e.com/a/b/c", []),
    mk("https://e.com/target", []),
    mk("https://e.com/old", [], "https://e.com/target"),
  ];
  finalizeGraph(pages, "https://e.com/");
  assert.deepEqual(pages.map((p) => p.depth), [0, 1, 2, 3, 2, 1]);
  // /target is linked from /a/b and reached via /old: its own record keeps its depth, and  the link that reaches
  // it through the redirect counts for it too; /old keeps its own inlink (the link to update).
  assert.equal(pages[4].inlinks, 2);
  assert.equal(pages[5].inlinks, 1);
});

test("bot checks and CAPTCHAs are told apart from real pages", async () => {
  const { detectChallenge } = await import("../../src/crawl/challenge.js");
  const cf = `<html><head><title>Just a moment...</title></head><body><script>window._cf_chl_opt={}</script>Checking your browser</body></html>`;
  assert.deepEqual(detectChallenge(cf, null, 3), { kind: "challenge", vendor: "Cloudflare" });
  assert.equal(detectChallenge("<html></html>", new Headers({ "cf-mitigated": "challenge" }), 0)!.vendor, "Cloudflare");
  const dd = `<html><body><iframe src="https://geo.captcha-delivery.com/captcha/?initialCid=x"></iframe></body></html>`;
  assert.equal(detectChallenge(dd, null, 0)!.vendor, "DataDome");
  // A contact form with reCAPTCHA on a real page is not a CAPTCHA wall...
  const form = `<html><body><p>${"word ".repeat(400)}</p><div class="g-recaptcha" data-sitekey="x"></div><script src="https://www.google.com/recaptcha/api.js"></script></body></html>`;
  assert.equal(detectChallenge(form, null, 400), null);
  // ...but the same widget on an empty page is.
  assert.equal(detectChallenge(form.replace("word ".repeat(400), ""), null, 5)!.vendor, "reCAPTCHA");
  // Cloudflare's bot script on a normal page is not a challenge.
  const normal = `<html><head><title>Pricing</title><script src="/cdn-cgi/challenge-platform/scripts/jsd/main.js"></script></head><body>${"text ".repeat(300)}</body></html>`;
  assert.equal(detectChallenge(normal, null, 300), null);
  assert.equal(detectChallenge(`<p>Please verify you are human to continue.</p>`, null, 8)!.kind, "captcha");
  const nav = Array.from({ length: 20 }, (_, i) => `<a href="/p${i}">Item ${i}</a>`).join("");
  const support = `<html><head><title>Support - ExampleCo</title></head><body><nav>${nav}</nav><form><div class="g-recaptcha"></div></form><script src="https://www.google.com/recaptcha/api.js"></script></body></html>`;
  assert.equal(detectChallenge(support, null, 54), null);
});

test("structured data: an empty Offer is checked, a bare @id reference is not; Article needs no headline", async () => {
  const { checkJsonLd } = await import("../../src/crawl/schema.js");
  const prod = (offers: unknown) => JSON.stringify({ "@context": "https://schema.org", "@type": "Product", name: "Kit", offers });
  assert.ok(checkJsonLd([prod({ "@type": "Offer" })]).errors.includes("Offer.price|priceSpecification"));
  assert.ok(!checkJsonLd([prod({ "@id": "#offer", "@type": "Offer" })]).errors.some((e) => e.startsWith("Offer.")));
  assert.deepEqual(checkJsonLd([JSON.stringify({ "@context": "https://schema.org", "@type": "Article", author: "x" })]).errors, []);
});

test("robots.txt per AI bot: own group replaces *, longest rule wins, Allow wins ties", async () => {
  const { robotsDecision } = await import("../../src/crawl/ai.js");
  const txt = "User-agent: *\nDisallow: /private\n\nUser-agent: GPTBot\nDisallow: /\n\nUser-agent: PerplexityBot\nUser-agent: ClaudeBot\nAllow: /blog/\nDisallow: /blog/draft\nAllow: /blog/draft$\n";
  assert.equal(robotsDecision(txt, "GPTBot", "/").allowed, false);
  assert.equal(robotsDecision(txt, "GPTBot", "/").group, "own");
  assert.equal(robotsDecision(txt, "OAI-SearchBot", "/private/x").allowed, false);
  assert.equal(robotsDecision(txt, "OAI-SearchBot", "/blog").allowed, true);
  // ClaudeBot has its own group, so * (Disallow /private) does not apply to it.
  assert.equal(robotsDecision(txt, "ClaudeBot", "/private/x").allowed, true);
  assert.equal(robotsDecision(txt, "PerplexityBot", "/blog/draft-2").allowed, false);
  assert.equal(robotsDecision(txt, "PerplexityBot", "/blog/draft").allowed, true);
  assert.equal(robotsDecision("", "GPTBot", "/").group, "none");
  // The token is matched whole: a "Claude" group does not govern ClaudeBot, and a BOM does not hide the first
  // group.
  assert.equal(robotsDecision("User-agent: *\nAllow: /\n\nUser-agent: Claude\nDisallow: /\n", "ClaudeBot", "/").allowed, true);
  assert.equal(robotsDecision("User-agent: *\nAllow: /\n\nUser-agent: claudebot\nDisallow: /\n", "ClaudeBot", "/").allowed, false);
  assert.equal(robotsDecision("\uFEFFUser-agent: GPTBot\nDisallow: /\n", "GPTBot", "/").allowed, false);
});

test("llms.txt is read for title, summary, sections and links", async () => {
  const { parseLlmsTxt } = await import("../../src/crawl/ai.js");
  const l = parseLlmsTxt("# Example\n\n> What we do.\n\n## Docs\n- [Start](/start): how to begin\n- [API](https://example.com/api)\n## Optional\n- [Blog](blog/)\n", "https://example.com/llms.txt");
  assert.equal(l.title, "Example"); assert.equal(l.summary, "What we do."); assert.equal(l.sections, 2);
  assert.deepEqual(l.links.map((x) => x.url), ["https://example.com/start", "https://example.com/api", "https://example.com/blog/"]);
  assert.equal(parseLlmsTxt("# X\n- Glossary: https://example.com/glossary.\n- https://example.com/news\n", "https://example.com/llms.txt").links.length, 2);
});

test("page signals for AI readers: chrome words, heading skips, lists, tables", () => {
  const p = parsePage({ url: "https://e.com/a", finalUrl: "https://e.com/a", status: 200, contentType: "text/html", headers: new Headers(), siteOrigin: "https://e.com",
    html: `<html><body><nav>${"menu ".repeat(50)}</nav><main><h1>T</h1><h3>Skipped?</h3><p>${"word ".repeat(100)}</p><ul><li>a</li><li>b</li></ul><table><tr><td>1</td></tr><tr><td>2</td></tr></table></main><footer>foot foot</footer></body></html>` });
  assert.equal(p.chromeWords, 52);
  assert.ok(p.allWords! >= 150);
  assert.equal(p.headingSkips, 1);
  assert.equal(p.questionHeadings, 1);
  assert.equal(p.lists, 1); assert.equal(p.tables, 1);
});

test("trust signals: author, dates, organization, contacts, sources and claims", () => {
  const ld = JSON.stringify({ "@context": "https://schema.org", "@graph": [
    { "@type": "BlogPosting", headline: "X", author: { "@type": "Person", name: "Olena K.", sameAs: ["https://www.linkedin.com/in/olena"] }, datePublished: "2024-01-10", dateModified: "2025-03-01" },
    { "@type": "Organization", name: "Acme", sameAs: ["https://en.wikipedia.org/wiki/Acme"], telephone: "+1 (555) 010-0000" } ] });
  const p = parsePage({ url: "https://acme.com/a", finalUrl: "https://acme.com/a", status: 200, contentType: "text/html", headers: new Headers(), siteOrigin: "https://acme.com",
    html: `<html><head><script type="application/ld+json">${ld}</script></head><body><nav><a href="https://twitter.com/acme">x</a></nav><main><p>Sales grew 40% last year. According to a survey, 1,200,000 people use it. Prices start at 10.</p><p><a href="https://example.org/study">source</a> <a href="mailto:Hello@Acme.com">mail</a> <a href="tel:+15550100000">call</a></p></main></body></html>` });
  const t = p.trust!;
  assert.equal(t.author, "Olena K.");
  assert.equal(t.datePublished, "2024-01-10"); assert.equal(t.dateModified, "2025-03-01");
  assert.deepEqual(t.orgNames, ["Acme"]);
  assert.ok(t.sameAs.includes("https://en.wikipedia.org/wiki/Acme") && t.sameAs.includes("https://www.linkedin.com/in/olena"));
  assert.deepEqual(t.phones, ["+15550100000"]);
  assert.deepEqual(t.emails, ["hello@acme.com"]);
  assert.equal(t.extContentLinks, 1);
  assert.equal(t.statSentences, 2);
  assert.equal(t.hasPerson, true);
});

test("the graph: duplicate links count for inlinks, once for unique inlinks; the async pass gives the same numbers (0.8.8)", async () => {
  const mk = (url: string, out: string[], finalUrl = url) => ({ url, finalUrl, internalOutlinks: out, redirectChain: finalUrl === url ? [] : [{ url, status: 301 }] } as any);
  const build = () => [
    mk("https://e.com/", ["https://e.com/a", "https://e.com/a/", "https://e.com/B#x", "https://e.com/old"]),
    mk("https://e.com/a", ["https://e.com/B", "https://e.com/"]),
    mk("https://e.com/B", ["https://e.com/a"]),
    mk("https://e.com/old", [], "https://e.com/new"),
  ];
  const s = build(), a = build();
  finalizeGraph(s, "https://e.com/");
  await finalizeGraphAsync(a, "https://e.com/");
  assert.equal(s[1].inlinks, 3, "/a and /a/ are one page, linked twice from home and once from /B");
  assert.equal(s[1].uniqueInlinks, 2);
  assert.equal(s[2].depth, 1);
  assert.equal(s[3].depth, 1);
  assert.ok(s[1].linkScore > s[3].linkScore);
  assert.deepEqual(a.map((p) => [p.inlinks, p.uniqueInlinks, p.depth, p.linkScore]), s.map((p) => [p.inlinks, p.uniqueInlinks, p.depth, p.linkScore]));
});

// The text is served, in a hidden div moved into place by a script.
test("text streamed by React counts as served text, in its place; other [hidden] text does not", async () => {
  const { parsePage } = await import("../../src/crawl/page.js");
  const words = (n: number, w: string) => Array.from({ length: n }, (_, i) => `${w}${i}`).join(" ");
  const html = `<!doctype html><html><head><title>Pricing</title></head><body><main><h1>Pricing</h1>`
    + `<!--$?--><template id="B:0"></template><p>Loading plans</p><!--/$--></main>`
    + `<div hidden>${words(50, "secret")}</div>`
    + `<div hidden id="S:0"><h2>Plans</h2><p>${words(120, "plan")}</p></div><script>$RC("B:0","S:0")</script></body></html>`;
  const p = parsePage({ url: "https://example.com/pricing", finalUrl: "https://example.com/pricing", status: 200, contentType: "text/html", html, headers: new Headers(), siteOrigin: "https://example.com" } as any);
  assert.ok(p.wordCount >= 120, `streamed text counted: ${p.wordCount}`);
  assert.ok(!/secret/.test(p.bodyText), "an ordinary hidden element stays out");
  assert.ok(!/Loading plans/.test(p.bodyText), "the fallback the browser replaces is gone");
  assert.ok(p.h2.includes("Plans"), "the streamed heading is read");
  assert.ok(p.bodyText.indexOf("Pricing") < p.bodyText.indexOf("plan0"), "in its place, after the h1");
});

test("0.9.27: link preview tags, viewport, links search engines do not follow, meta refresh", () => {
  const doc = `<!doctype html><html lang="en"><head><title>T</title>
<meta property="og:title" content="Preview title"><meta property="og:image" content="/img/card.png">
<meta property="og:url" content="https://example.com/a"><meta name="twitter:card" content="summary_large_image">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="refresh" content="0; url=/b">
</head><body><a href="javascript:void(0)">Open</a><a onclick="go()">More</a><a name="top"></a><a role="button">Menu</a><a href="/c">C</a></body></html>`;
  const p = parsePage({ url: "https://example.com/a", finalUrl: "https://example.com/a", status: 200, contentType: "text/html",
    html: doc, headers: new Headers(), siteOrigin: "https://example.com" });
  assert.equal(p.social?.ogTitle, "Preview title");
  assert.equal(p.social?.ogImage, "https://example.com/img/card.png");
  assert.equal(p.social?.ogImageRaw, "/img/card.png");
  assert.equal(p.social?.twCard, "summary_large_image");
  assert.equal(p.viewport, "width=device-width, initial-scale=1");
  assert.equal(p.metaRefresh, "0; url=/b");
  assert.equal(p.badLinks?.js, 1);
  assert.equal(p.badLinks?.noHref, 1, "an onclick link counts; a named anchor and role=button do not");
  assert.equal(p.badLinks?.ex.length, 2);
});

test("0.9.27: a page without those tags says so, rather than leaving them unknown", () => {
  const p = parsePage({ url: "https://example.com/a", finalUrl: "https://example.com/a", status: 200, contentType: "text/html",
    html, headers: new Headers(), siteOrigin: "https://example.com" });
  assert.equal(p.viewport, "");
  assert.equal(p.social?.ogTitle, "");
  assert.equal(p.metaRefresh, undefined);
  assert.deepEqual(p.badLinks, { js: 0, noHref: 0, ex: [] });
});

test("trust signals: the author of any Article, Posting, Page or authored CreativeWork type, Person or Organization (0.9.34)", async () => {
  const { isAuthoredType } = await import("../../src/crawl/trust.js");
  for (const t of ["AnalysisNewsArticle", "ReportageNewsArticle", "TechArticle", "LiveBlogPosting", "CollectionPage", "DefinedTerm", "SoftwareApplication", "CreativeWork"]) assert.equal(isAuthoredType(t), true, t);
  for (const t of ["Organization", "Person", "BreadcrumbList", "WebSite", "Offer"]) assert.equal(isAuthoredType(t), false, t);
  const page = (o: object) => parsePage({ url: "https://acme.com/a", finalUrl: "https://acme.com/a", status: 200, contentType: "text/html", headers: new Headers(), siteOrigin: "https://acme.com",
    html: `<html><head><script type="application/ld+json">${JSON.stringify({ "@context": "https://schema.org", ...o })}</script></head><body><main><p>Text.</p></main></body></html>` }).trust!;
  assert.equal(page({ "@type": "AnalysisNewsArticle", headline: "October", author: { "@type": "Person", name: "Olexandr" } }).author, "Olexandr");
  assert.equal(page({ "@type": "SoftwareApplication", name: "seo-audit", author: { "@type": "Organization", name: "obra/superpowers" } }).author, "obra/superpowers");
  assert.equal(page({ "@type": "WebSite", name: "Acme", author: { "@type": "Person", name: "Nobody" } }).author, "", "a WebSite's author is not the page's");
});

test("the graph keeps PageRank's raw share beside the Link score: shares sum to 1 and follow the score (0.9.36)", () => {
  const mk = (url: string, out: string[]) => ({ url, finalUrl: url, internalOutlinks: out, redirectChain: [] } as any);
  const pages = [mk("https://e.com/", ["https://e.com/a", "https://e.com/b", "https://e.com/c"]), mk("https://e.com/a", ["https://e.com/", "https://e.com/b"]),
    mk("https://e.com/b", ["https://e.com/"]), mk("https://e.com/c", []), mk("https://e.com/orphan", ["https://e.com/c"])];
  finalizeGraph(pages, "https://e.com/");
  const sum = pages.reduce((s, p) => s + p.pagerank, 0);
  assert.ok(Math.abs(sum - 1) < 1e-4, `shares sum to ${sum}`);
  const byScore = [...pages].sort((x, y) => y.linkScore - x.linkScore).map((p) => p.url), byShare = [...pages].sort((x, y) => y.pagerank - x.pagerank).map((p) => p.url);
  assert.deepEqual(byShare, byScore);
  assert.equal(pages[0].linkScore, 100);
});

/* Robots directives as Google reads them, and a canonical compared as an exact address. */
test("noindex: none, a googlebot meta, and X-Robots-Tag scoped to a crawler", () => {
  const at = (robots: string, extra = "", xrt?: string) => parsePage({ url: "https://example.com/forms/lease", finalUrl: "https://example.com/forms/lease", status: 200, contentType: "text/html",
    html: html.replace("index, follow", robots).replace("</head>", extra + "</head>"), headers: new Headers(xrt ? { "x-robots-tag": xrt } : {}), siteOrigin: "https://example.com" }).indexabilityStatus;
  assert.equal(at("none"), "noindex");
  assert.equal(at("NoIndex, follow"), "noindex");
  assert.equal(at("index, follow", '<meta name="googlebot" content="noindex">'), "noindex");
  assert.equal(at("index, follow", '<meta name="bingbot" content="noindex">'), "");
  assert.equal(at("index, follow", "", "noindex"), "noindex");
  assert.equal(at("index, follow", "", "none"), "noindex");
  assert.equal(at("index, follow", "", "googlebot: noindex"), "noindex");
  assert.equal(at("index, follow", "", "bingbot: noindex"), "");
  assert.equal(at("index, follow", "", "bingbot: noindex, nofollow"), "");
  assert.equal(at("index, follow", "", "bingbot: noindex, googlebot: none"), "noindex");
  assert.equal(at("index, follow", "", "max-snippet: 20, noindex"), "noindex");
  assert.equal(at("index, follow", "", "unavailable_after: 2030-01-01"), "");
});

test("canonical: a trailing slash makes it another URL; host case and default port do not", () => {
  const canon = (url: string, href: string) => parsePage({ url, finalUrl: url, status: 200, contentType: "text/html",
    html: html.replace('href="/forms/lease"', `href="${href}"`), headers: new Headers(), siteOrigin: "https://example.com" }).indexabilityStatus;
  assert.equal(canon("https://example.com/a", "https://example.com/a/"), "Canonicalised");
  assert.equal(canon("https://example.com/a/", "https://example.com/a"), "Canonicalised");
  assert.equal(canon("https://example.com/a", "https://EXAMPLE.com:443/a"), "");
  assert.equal(canon("https://example.com/a", "/a#top"), "");
});
