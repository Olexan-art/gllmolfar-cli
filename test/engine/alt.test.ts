// A missing attribute is a problem; alt="" is information, and not even that on an image marked or placed as
// decoration.
import { test } from "node:test";
import assert from "node:assert/strict";
import { parsePage } from "../../src/crawl/page.js";
import { altVerdict, altCounts, isDecorativeImage } from "../../src/crawl/alt.js";

const page = (body: string) => parsePage({ url: "https://e.com/", finalUrl: "https://e.com/", status: 200, contentType: "text/html", headers: new Headers(), siteOrigin: "https://e.com",
  isInternal: (u: string) => u.startsWith("https://e.com"), html: `<!doctype html><html lang="en"><head><title>T</title></head><body>${body}</body></html>` });

test("alt: verdicts", () => {
  assert.equal(altVerdict({ alt: null }), "missing");
  assert.equal(altVerdict({ alt: null, decorative: true }), "missing", "a missing attribute is a problem on any image");
  assert.equal(altVerdict({ alt: "" }), "empty");
  assert.equal(altVerdict({ alt: "", decorative: true }), "decorative");
  assert.equal(altVerdict({ alt: "A cat" }), "ok");
  assert.deepEqual(altCounts([{ alt: null }, { alt: "" }, { alt: "", decorative: true }, { alt: "x" }]), { missing: 1, empty: 1 });
});

test("alt: what counts as decoration", () => {
  const d = (c: Partial<Parameters<typeof isDecorativeImage>[0]>) => isDecorativeImage({ src: "https://e.com/a/photo.jpg", ...c });
  assert.ok(d({ ariaHidden: "true" }));
  assert.ok(d({ role: "presentation" }) && d({ role: "none" }));
  assert.ok(d({ inChrome: true }));
  for (const src of ["https://e.com/img/logo.svg", "https://e.com/site-logo.png", "https://e.com/icons/x.svg", "https://e.com/i/icon_check.png", "https://e.com/favicon.ico", "https://e.com/s/sprite.png"])
    assert.ok(d({ src }), src);
  assert.ok(d({ className: "brand-logo" }) && d({ className: "navIcon" }) && d({ id: "logo" }));
  for (const src of ["https://e.com/silicon.jpg", "https://e.com/iconography.jpg", "https://e.com/catalogue.png", "https://e.com/team.jpg"]) assert.ok(!d({ src }), src);
  assert.ok(!d({ ariaHidden: "false", role: "img" }));
});

test("alt: parsePage marks decoration, so the header logo is not a finding", () => {
  const p = page(`<header><a href="/"><img src="/brand.svg" alt=""></a></header>
    <nav><img src="/n.png" alt=""></nav>
    <main>
      <img src="/hero.jpg" alt="">
      <img src="/chart.png">
      <img src="/deco.png" alt="" aria-hidden="true">
      <img src="/spacer.png" alt="" role="presentation">
      <img src="/x/logo-partner.png" alt="">
      <img src="/ok.png" alt="Our team">
      <div role="banner"><img src="/b.png" alt=""></div>
    </main>
    <footer><img src="/f.png" alt=""></footer>`);
  const by = Object.fromEntries(p.images.map((i) => [new URL(i.src).pathname, altVerdict(i)]));
  assert.deepEqual(by, {
    "/brand.svg": "decorative", "/n.png": "decorative", "/hero.jpg": "empty", "/chart.png": "missing", "/deco.png": "decorative",
    "/spacer.png": "decorative", "/x/logo-partner.png": "decorative", "/ok.png": "ok", "/b.png": "decorative", "/f.png": "decorative",
  });
  assert.deepEqual(altCounts(p.images), { missing: 1, empty: 1 });
  // A header logo with no alt attribute at all is still a problem
  const q = page(`<header><img src="/logo.svg"></header>`);
  assert.equal(altVerdict(q.images[0]!), "missing");
});
