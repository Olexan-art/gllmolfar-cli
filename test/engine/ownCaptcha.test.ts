import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { crawlSite } from "../../src/crawl/crawl.js";

/*
 * 2026-12-28: sign-in links that lead to a form with reCAPTCHA were told to the
 * gate as 429s, and a few of them left the crawl at one page every 19 seconds.
 */
test("a sign-in form with reCAPTCHA is marked, asks nobody and does not slow the crawl; a site that answers everything so is a wall", async () => {
  const form = `<html><head><title>Sign in</title><script src="https://www.google.com/recaptcha/api.js"></script></head><body><form>Email Password</form></body></html>`;
  let walled = false;
  const s = http.createServer((req, res) => {
    const p = (req.url ?? "/").split("?")[0]!;
    if (p === "/robots.txt") { res.writeHead(404); res.end(); return; }
    if (!walled && p.startsWith("/pay")) { res.writeHead(301, { location: "/login" }); res.end(); return; }
    res.writeHead(200, { "content-type": "text/html" });
    if (walled || p === "/login") { res.end(form); return; }
    res.end(`<html><head><title>P ${p}</title></head><body><p>Real content of ${p}.</p>${p === "/" ? Array.from({ length: 40 }, (_, i) => `<a href="/${i % 5 === 4 ? "pay" : "p"}${i}">x</a>`).join("") : ""}</body></html>`);
  });
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
  const root = `http://127.0.0.1:${(s.address() as AddressInfo).port}/`;
  try {
    let asked = 0; const slowed: string[] = [];
    const go = () => crawlSite({ startUrl: root, maxPages: 60, concurrency: 4, maxRps: 100, onChallenge: async () => { asked++; return "skip"; }, onEvent: (e) => { if (e.type === "throttle") slowed.push(e.reason); } });
    const a = await go();
    assert.ok(a.pages.filter((p) => p.challenge === "captcha:reCAPTCHA").length >= 8);
    assert.deepEqual([asked, slowed], [0, []]);
    walled = true;
    await go();
    assert.equal(asked, 1); assert.equal(slowed[0], "429");
  } finally { s.close(); }
});
