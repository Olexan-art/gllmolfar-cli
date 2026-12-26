/** What an outside review of 0.1.0 found, each with the case that showed it. */
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdtempSync, readFileSync, rmSync, truncateSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { failOn } from "../src/cli/crawl.js";
import { INSTALL } from "../src/cli/remote.js";
import { readVectors, saveVectors } from "../src/cli/store.js";
import { scopeTest } from "../src/crawl/crawl.js";
import { resolveSiteOrigin } from "../src/crawl/lib/resolveOrigin.js";
import { ParsePool } from "../src/crawl/parsePool.js";
import { dns, mayFetch } from "../src/crawl/privateHost.js";
import { VERSION } from "../src/crawl/ua.js";
import { HttpEmbedder } from "../src/embed/embedder.js";
import { formOf, promptFor } from "../src/embed/models.js";
import { site } from "./site.js";

const BIN = join(import.meta.dirname, "..", "src", "bin.ts"), dirs: string[] = [];
const temp = () => { const d = mkdtempSync(join(tmpdir(), "gll-hard-")); dirs.push(d); return d; };
after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); });
const run = (args: string[], home: string, deaf = false) => new Promise<{ code: number; out: string; err: string }>((ok) => {
  const p = spawn(process.execPath, ["--import", "tsx", BIN, ...args], { env: { ...process.env, GLLMOLFAR_HOME: home, NO_COLOR: "1" }, stdio: ["ignore", "pipe", "pipe"] }); let out = "", err = "";
  if (deaf) p.stderr.destroy(); else p.stderr.on("data", (b) => (err += b));
  p.stdout.on("data", (b) => (out += b)); p.on("close", (code) => ok({ code: code ?? -1, out, err }));
});

test("--fail-on: twins are refused, a limit is a number or a share", () => {
  assert.throws(() => failOn("4xx,twins"), /cannot check twins/); assert.throws(() => failOn("slow:many"), /number of pages or a share/); assert.throws(() => failOn("zzz"), /does not know/);
  assert.deepEqual(failOn("slow:5%, 4xx,thin:20"), [{ key: "slow", over: 5, share: true }, { key: "4xx", over: 0, share: false }, { key: "thin", over: 20, share: false }]);
});
test("--fail-on: under the limit passes, over it fails, a check that could not be made does not pass", async () => {
  const s = await site({ products: 12, badEvery: 3 }), h = temp(); // 24 pages, 4 of them answer 500
  const code = async (...a: string[]) => run(["crawl", s.url, "--quiet", "--fresh", ...a], h);
  assert.equal((await code("--fail-on", "5xx:4")).code, 0); assert.equal((await code("--fail-on", "5xx:3")).code, 2);
  assert.equal((await code("--fail-on", "5xx:20%")).code, 0); assert.equal((await code("--fail-on", "5xx:10%")).code, 2);
  const r = await code("--max", "5", "--fail-on", "orphans"); assert.equal(r.code, 1); assert.match(r.err, /orphans was not checked/);
  assert.equal((await run(["crawl", s.url, "--quiet", "--fresh", "--fail-on", "5xx"], h, true)).code, 2, "the code is right when nobody listens to stderr");
  await s.close();
});
test("a model of another server gets its own prompt, an unknown one the text alone", async () => {
  for (const [name, form] of [["embeddinggemma:300m", "gemma"], ["bge-m3:latest", "plain"], ["openai/text-embedding-3-small", "plain"], ["nomic-embed-text:latest", "nomic"], ["intfloat/multilingual-e5-large", "e5"], ["qwen/qwen3-embedding-8b", "instruct"], ["mxbai-embed-large", "represent"]] as const) assert.equal(formOf(name), form, name);
  assert.equal(promptFor("nomic", "title: none | text: A\nB"), "search_document: A\nB"); assert.equal(promptFor("plain", "task: search result | query: pdf"), "pdf");
  let got: any; const srv = createServer((q, r) => { let b = ""; q.on("data", (x) => (b += x)); q.on("end", () => { got = JSON.parse(b); r.end(JSON.stringify({ data: got.input.map((_: string, index: number) => ({ index, embedding: [1, 0] })) })); }); });
  await new Promise<void>((ok) => srv.listen(0, "127.0.0.1", ok));
  await new HttpEmbedder("bge-m3", `http://127.0.0.1:${(srv.address() as AddressInfo).port}/v1`).embed(["title: Prices | text: Three plans."]); assert.deepEqual(got.input, ["Prices\nThree plans."]); srv.close();
});
test("explain: an answer that speaks of [DONE] and ends without a new line is whole", async () => {
  const s = await site({ products: 3 }), h = temp(); await run(["crawl", s.url, "--quiet"], h); await s.close();
  const part = (content: string) => `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}`;
  const srv = createServer((q, r) => { q.resume(); q.on("end", () => r.end(`${part("Mark it [DONE] ")}\n\n${part("then rest.")}`)); }); await new Promise<void>((ok) => srv.listen(0, "127.0.0.1", ok));
  const r = await run(["explain", "--use", "ollama", "--model", "m", "--url", `http://127.0.0.1:${(srv.address() as AddressInfo).port}`, "--json"], h); assert.equal(JSON.parse(r.out).text, "Mark it [DONE] then rest."); srv.close();
});
test("a damaged vector file is no vectors, not a crash", async () => {
  const s = await site({ products: 3 }), h = temp(); await run(["crawl", s.url, "--quiet"], h); await s.close();
  const was = process.env.GLLMOLFAR_HOME; process.env.GLLMOLFAR_HOME = h; const f = join(h, "crawls", "1.vec");
  try {
    const v = { model: "m", ids: ["a", "b"], keys: ["1", "2"], vecs: [Float32Array.of(1, 2, 3), Float32Array.of(4, 5, 6)] };
    saveVectors(1, v); const whole = readFileSync(f), back = readVectors(1)!; assert.deepEqual(back.vecs.map((x) => [...x]), [[1, 2, 3], [4, 5, 6]]); assert.equal(readVectors(1, "other"), null);
    for (const n of [0, 2, 4, 20, whole.length - 12, whole.length - 1]) { writeFileSync(f, whole); truncateSync(f, n); assert.equal(readVectors(1), null, `cut at ${n}`); }
    writeFileSync(f, Buffer.concat([whole.subarray(0, 4), Buffer.alloc(whole.length - 4, 120)])); assert.equal(readVectors(1), null);
  } finally { if (was === undefined) delete process.env.GLLMOLFAR_HOME; else process.env.GLLMOLFAR_HOME = was; }
});
test("a page made to hang the parser is given up, the next one is read", async () => {
  const pool = new ParsePool(4000), job = (body: string) => ({ url: "https://e.com/", finalUrl: "https://e.com/", status: 200, contentType: "text/html", html: `<title>T</title><body>${body}`, headers: [] as Array<[string, string]>, siteOrigin: "https://e.com", subdomains: false });
  const [a, c] = await Promise.allSettled([pool.parse(job("<div>".repeat(300_000))), pool.parse(job("<h1>Hi there</h1>"))]);
  assert.match(String((a as PromiseRejectedResult).reason), /took more than 4 s/); assert.equal((c as PromiseFulfilledResult<any>).value.title, "T");
  assert.equal((await pool.parse(job("<h1>Again</h1>"))).h1[0], "Again", "the same thread reads on");
  await pool.close();
});
test("a public site may not lead into the local network by a name; a local site stays open", async () => {
  const real = dns.addresses; let evil = "93.184.216.34"; const at: Record<string, string[]> = { "shop.test": ["93.184.216.34"], "meta.test": ["169.254.169.254"], "six.test": ["2606:4700::1", "fd00::5"], "intra.test": ["10.0.0.7"] };
  dns.addresses = async (h) => { if (h === "evil.test") return [evil]; if (!at[h]) throw new Error("ENOTFOUND"); return at[h]; };
  try {
    assert.equal(await mayFetch("https://shop.test/", "http://meta.test/latest"), false); assert.equal(await mayFetch("https://shop.test/", "http://six.test/"), false); assert.equal(await mayFetch("https://shop.test/", "http://127.0.0.1/"), false);
    assert.equal(await mayFetch("https://shop.test/", "https://shop.test/a"), true); assert.equal(await mayFetch("https://shop.test/", "https://nowhere.test/"), true, "the request says that itself");
    assert.equal(await mayFetch("http://intra.test/", "http://10.0.0.9/"), true, "the person typed a site of the local network");
    assert.equal(await mayFetch("https://evil.test/", "https://evil.test/"), true); evil = "127.0.0.1"; const now = Date.now; Date.now = () => now() + 11_000;
    try { assert.equal(await mayFetch("https://evil.test/", "https://evil.test/"), false, "the site's own name changed its answer"); } finally { Date.now = now; }
  } finally { dns.addresses = real; }
});
test("--detach: returns when pages come, says why when they do not", async () => {
  const s = await site({ products: 40 }), h = temp(), r = await run(["crawl", s.url, "--detach"], h); assert.equal(r.code, 0, r.err); assert.match(r.out, /Started/);
  const l = JSON.parse((await run(["status", "--json"], h)).out); assert.equal(l.length, 1); assert.ok(l[0].pages > 0); await run(["stop"], h);
  for (let i = 0; i < 40 && JSON.parse((await run(["status", "--json"], h)).out).length; i++) await new Promise((x) => setTimeout(x, 200));
  await s.close(); const bad = await run(["crawl", "http://127.0.0.1:9", "--detach"], h); assert.equal(bad.code, 1); assert.ok(bad.err.trim().length > 10, bad.err);
  assert.ok(INSTALL.endsWith(`/v${VERSION}/gllmolfar-${VERSION}.tgz`));
});
test("another domain and subdomains: seen and named, read only when asked, each under its own robots.txt", async () => {
  const asked: string[] = [], page = (t: string, links: string[]) => `<!doctype html><title>${t}</title><h1>${t}</h1><p>${"word ".repeat(60)}</p>${links.map((l) => `<a href="${l}">x</a>`).join("")}`;
  const srv = createServer((q, r) => {
    const h = String(q.headers.host).split(":")[0]!, port = (srv.address() as AddressInfo).port, p = q.url!; asked.push(h + p);
    if (p === "/robots.txt") { r.setHeader("content-type", "text/plain"); return r.end(h === "localhost" ? "User-agent: *\nDisallow: /closed\n" : "User-agent: *\nDisallow: /open\n"); }
    if (h === "127.0.0.1" && p === "/go") { r.writeHead(301, { location: `http://localhost:${port}/shop` }); return r.end(); }
    r.setHeader("content-type", "text/html");
    if (h === "127.0.0.1") return p === "/" ? r.end(page("Home", ["/go", "/about", `http://localhost:${port}/closed`, `http://localhost:${port}/open`])) : p === "/about" ? r.end(page("About", [])) : (r.writeHead(404), r.end());
    return p === "/shop" ? r.end(page("Shop", ["/open"])) : p === "/open" ? r.end(page("Open", [])) : p === "/closed" ? r.end(page("Closed", [])) : (r.writeHead(404), r.end());
  });
  await new Promise<void>((ok) => srv.listen(0, "127.0.0.1", ok)); const url = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`, h = temp();
  const one = await run(["crawl", url, "--json"], h), a = JSON.parse(one.out); assert.equal(a.pages, 3); assert.deepEqual(a.redirects_to_domains, { localhost: 1 }); assert.ok(!asked.some((x) => x === "localhost/open"));
  assert.match((await run(["crawl", url, "--fresh"], h)).out, /Redirects to other domains: localhost \(1 page\).*--also localhost/);
  asked.length = 0; const b = JSON.parse((await run(["crawl", url, "--also", "localhost", "--json"], h)).out); assert.equal(b.pages, 5, "shop and open are read too"); assert.equal(b.blocked_by_robots, 1); assert.deepEqual(b.redirects_to_domains, {});
  assert.ok(asked.includes("localhost/open"), "the first domain's rules are not the second's"); assert.ok(!asked.includes("localhost/closed")); assert.ok(asked.indexOf("localhost/robots.txt") < asked.indexOf("localhost/open"));
  assert.match((await run(["sections", "--json"], h)).out, /"localhost"/); assert.match((await run(["pagerank"], h)).out, /localhost\/open/); srv.close(); srv.closeAllConnections();
});
test("a site that moved to another domain is read there, and both names find its crawl", async () => {
  const srv = createServer((q, r) => { const port = (srv.address() as AddressInfo).port; if (String(q.headers.host).startsWith("127.")) { r.writeHead(301, { location: `http://localhost:${port}${q.url}` }); return r.end(); } if (q.url === "/robots.txt") { r.writeHead(404); return r.end(); } r.setHeader("content-type", "text/html"); r.end(`<title>New ${q.url}</title><h1>New</h1><a href="/a">a</a><a href="/b">b</a>`); });
  await new Promise<void>((ok) => srv.listen(0, "127.0.0.1", ok)); const port = (srv.address() as AddressInfo).port, h = temp();
  const r = await run(["crawl", `http://127.0.0.1:${port}`], h); assert.equal(r.code, 0, r.err); assert.match(r.out, new RegExp(`127.0.0.1:${port} sends its visitors to localhost:${port}`));
  assert.equal(JSON.parse((await run(["crawls", "--json"], h)).out)[0].site, `localhost:${port}`); assert.equal((await run(["errors", "--site", `127.0.0.1:${port}`], h)).code, 0); srv.close(); srv.closeAllConnections();
});
test("which hosts are the site", () => {
  const on = scopeTest("https://www.example.com", true, ["example.org"]), off = scopeTest("https://example.com", false);
  for (const u of ["https://example.com/", "https://blog.example.com/", "https://www.example.org/", "https://a.example.org/"]) assert.ok(on(u), u);
  for (const u of ["https://notexample.com/", "https://example.com.evil.test/", "https://example.net/"]) assert.ok(!on(u), u); assert.ok(!off("https://blog.example.com/")); assert.ok(off("https://www.example.com/"));
});
test("a port that does not answer is not swapped for the usual one", async () => {
  const real = globalThis.fetch, asked: string[] = []; globalThis.fetch = (async (u: string) => { asked.push(String(u)); if (String(u).includes(":9/")) throw new Error("refused"); return new Response("other site"); }) as typeof fetch;
  try { assert.equal((await resolveSiteOrigin("http://127.0.0.1:9")).origin, "http://127.0.0.1:9"); assert.deepEqual(asked, ["http://127.0.0.1:9/"]); } finally { globalThis.fetch = real; }
});
