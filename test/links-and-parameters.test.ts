/** What a link leads to: redirects and removed pages count when the site links to them, and one page under many parameters is read once. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const ROOT = join(import.meta.dirname, ".."), BIN = join(ROOT, "src", "bin.ts"), HOME = mkdtempSync(join(tmpdir(), "gll-links-"));
const run = (args: string[], home = HOME): Promise<{ code: number; out: string; err: string }> => new Promise((ok) => {
  const p = spawn(process.execPath, ["--import", "tsx", BIN, ...args], { env: { ...process.env, GLLMOLFAR_HOME: home, NO_COLOR: "1" }, stdio: ["ignore", "pipe", "pipe"] }); let out = "", err = "";
  p.stdout.on("data", (b) => (out += b)); p.stderr.on("data", (b) => (err += b)); p.on("close", (code) => ok({ code: code ?? -1, out, err }));
});
const json = async (args: string[], home = HOME) => { const r = await run([...args, "--json"], home); try { return JSON.parse(r.out); } catch { throw new Error(`no JSON: ${r.out}${r.err}`); } };
const paths = (d: any) => d.pages.map((p: any) => { const u = new URL(p.url); return u.pathname + u.search; }).sort();

let server: Server, url = "", first: any; const hits: string[] = [];
const words = (s: string) => Array.from({ length: 70 }, (_, i) => s + i).join(" ");
before(async () => {
  server = createServer((q, r) => {
    const u = new URL(q.url!, `http://${q.headers.host}`), p = u.pathname; hits.push(q.url!);
    if (p === "/robots.txt") return void r.end(`User-agent: *\nSitemap: ${u.origin}/sitemap.xml\n`);
    if (p === "/sitemap.xml") { r.setHeader("content-type", "application/xml"); return void r.end(`<urlset>${["/", "/a", "/moved-listed", "/removed-listed"].map((x) => `<url><loc>${u.origin}${x}</loc></url>`).join("")}</urlset>`); }
    if (p.startsWith("/moved")) { r.writeHead(301, { location: "/a" }); return void r.end(); }
    if (p.startsWith("/removed")) { r.writeHead(410, { "content-type": "text/html" }); return void r.end("<title>Removed</title>"); }
    if (!/^\/(a|item|sitemap)?$/.test(p)) { r.writeHead(404); return void r.end("no"); }
    const links = p === "/" && !u.search ? ["/a", "/sitemap", "/moved-linked", "/removed-linked", ...Array.from({ length: 20 }, (_, i) => `/item?source=${i}`)] : ["/"];
    r.setHeader("content-type", "text/html");
    r.end(`<!doctype html><html lang="en"><title>Title ${p}</title><meta name="description" content="About ${p}"><link rel="canonical" href="${u.origin}${p}"><main><h1>${p}</h1><p>${words(p.replace(/\W/g, "") || "home")}</p>${links.map((x) => `<a href="${x}">${x}</a>`).join(" ")}</main></html>`);
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok)); url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  first = await json(["crawl", url]);
});
after(() => { server.closeAllConnections(); server.close(); rmSync(HOME, { recursive: true, force: true }); });

test("a redirect or a removed page counts when the site links to it, not when only the sitemap names it", async () => {
  const [moved, gone, broken] = await Promise.all([json(["errors", "redirects"]), json(["errors", "gone"]), json(["errors", "broken"])]);
  assert.deepEqual(paths(moved), ["/moved-linked"]); assert.deepEqual(paths(gone), ["/removed-linked"]); assert.equal(broken.total, 0);
  assert.equal(gone.pages[0].detail, "1 link"); assert.deepEqual(gone.pages[0].linked_from.map((x: string) => new URL(x).pathname), ["/"]);
  assert.ok(hits.includes("/removed-listed") && hits.includes("/moved-listed"), "both are read all the same");
});
test("--fail-on: 410 is not 4xx, gone is a check of its own", async () => {
  const [a, b] = [await run(["crawl", url, "--fresh", "--quiet", "--fail-on", "4xx,broken"]), await run(["crawl", url, "--fresh", "--quiet", "--fail-on", "gone"])];
  assert.equal(a.code, 0, a.err); assert.equal(b.code, 2);
});
test("addresses with parameters that name the clean page are left out, and the crawl says how many and where", async () => {
  assert.equal(first.left_out_parameters.patterns.length, 1); const [p] = first.left_out_parameters.patterns;
  assert.match(p.pattern, /item.*source/); assert.equal(p.read + p.left_out, 20); assert.ok(p.left_out >= 10); assert.equal(first.left_out_parameters.addresses, p.left_out);
  const d = await json(["errors"]); assert.equal(d.pages + d.left_out_parameters.addresses, first.pages + first.left_out_parameters.addresses, "how many are read while the group is learned may differ, the sum may not");
  assert.ok(hits.includes("/item"), "the page without parameters is read"); assert.ok(hits.includes("/sitemap"), "a page named /sitemap is a page");
  const r = await run(["crawl", url, "--fresh"]); assert.match(r.out, /\d+ addresses with parameters left out/); assert.match(r.out, /item.*\d+ read, \d+ left out/);
});
test("a crawl saved by 0.3.0 opens, and is counted by the rules of now", async () => {
  const home = mkdtempSync(join(tmpdir(), "gll-old-"));
  try {
    const file = join(home, "old.recpack"); copyFileSync(join(ROOT, "test", "fixtures", "crawl-0.3.0.recpack"), file);
    const r = await run(["import", file], home); assert.equal(r.code, 0, r.err);
    const d = await json(["errors"], home), n = Object.fromEntries(d.checks.map((c: any) => [c.check, c.pages]));
    assert.ok(d.pages > 20); assert.equal(n.broken, 0); assert.equal(n.redirects, 1); assert.equal(n.gone, 1); assert.equal(d.left_out_parameters, undefined);
  } finally { rmSync(home, { recursive: true, force: true }); }
});
