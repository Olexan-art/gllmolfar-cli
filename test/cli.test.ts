import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { site, type Site } from "./site.js";

const BIN = join(import.meta.dirname, "..", "src", "bin.ts"), HOME = mkdtempSync(join(tmpdir(), "gll-cli-"));
const env = (h = HOME) => ({ ...process.env, GLLMOLFAR_HOME: h, NO_COLOR: "1", LANG: "en_US.UTF-8", OPENROUTER_API_KEY: "" });
type Out = { code: number; out: string; err: string };
const run = (args: string[], home = HOME): Promise<Out> => new Promise((ok) => {
  const p = spawn(process.execPath, ["--import", "tsx", BIN, ...args], { env: env(home), stdio: ["ignore", "pipe", "pipe"] }); let out = "", err = "";
  p.stdout.on("data", (b) => (out += b)); p.stderr.on("data", (b) => (err += b)); p.on("close", (code) => ok({ code: code ?? -1, out, err }));
});
const json = async (args: string[], home = HOME) => { const r = await run([...args, "--json"], home); try { return JSON.parse(r.out); } catch { throw new Error(`no JSON: ${r.out}${r.err}`); } };
let s: Site;
before(async () => { s = await site({ products: 12 }); const r = await run(["crawl", s.url, "--quiet"]); assert.equal(r.code, 0, r.err); });
after(async () => { await s.close(); rmSync(HOME, { recursive: true, force: true }); });

test("the crawl signs itself as the console version and leaves alone what robots.txt closes", () => {
  assert.equal(s.agents.size, 1);
  assert.match([...s.agents][0]!, /^GLLmolfar-CLI\/\d+\.\d+\.\d+ \((linux|macos|windows); user-initiated; \+https:\/\/github\.com\/Olexan-art\/gllmolfar-cli\)$/);
  assert.equal(s.hits.get("/private/x"), undefined);
});
test("errors: each planted fault is found, on the right page", async () => {
  const d = await json(["errors"]), n = Object.fromEntries(d.checks.map((c: any) => [c.check, c.pages]));
  assert.equal(n.broken, 1); assert.equal(n.sametitle, 2); assert.equal(n.redirects, 1); assert.equal(n.closed, 1);
  assert.equal(n.orphans, undefined); assert.equal(n.sitemap, undefined);
  const b = await json(["errors", "broken"]);
  assert.equal(new URL(b.pages[0].url).pathname, "/gone"); assert.equal(b.pages[0].detail, "404"); assert.deepEqual(b.pages[0].linked_from.map((u: string) => new URL(u).pathname), ["/"]);
});
test("sections and pagerank: the shares are of one whole, clicks are counted from home", async () => {
  const sec = await json(["sections"]); assert.ok(Math.abs(sec.reduce((t: number, x: any) => t + x.weight, 0) - 1) < 1e-6);
  assert.deepEqual(new Set(sec.map((x: any) => x.section)), new Set(["/", "/shop", "/blog"]));
  const pr = await json(["pagerank"]), home = pr.find((p: any) => new URL(p.url).pathname === "/"); assert.equal(home.clicks_from_home, 0);
  assert.equal(pr.find((p: any) => p.url.endsWith("/shop/item-3")).clicks_from_home, 2);
});
test("screens: a report is readable without colour, and 'head' does not break it", async () => {
  const r = await run(["errors"]); assert.match(r.out, /1 {2}broken pages/); assert.match(r.out, /fix first {2}sametitle/); assert.doesNotMatch(r.out, /\x1b\[/);
  for (const c of [["sections", "--by", "depth"], ["pagerank", "--top", "3"], ["crawls"], ["status"], ["errors", "slow"], ["--help"]]) assert.equal((await run(c)).code, 0, c.join(" "));
});
test("what cannot be done is said in a sentence, with exit code 1", async () => {
  for (const [args, say] of [[["errors", "nothing"], /no check "nothing"/], [["crawl"], /Which site/], [["crawl", "https://example.ru"], /does not work with sites/], [["crawl", s.url, "--fail-on", "zzz"], /does not know "zzz"/], [["crawl", s.url, "--max", "x"], /whole number/], [["zzz"], /no command "zzz"/], [["--zzz"], /--zzz/], [["errors", "--id", "99"], /no saved crawl 99/], [["topics"], /not installed/], [["--on", "-oProxyCommand=x", "status"], /ambiguous|not a server name/], [["crawl", s.url, "--out", "x.exe"], /csv, .json or .jsonl/]] as Array<[string[], RegExp]>) {
    const r = await run(args); assert.equal(r.code, 1, args.join(" ")); assert.match(r.err, say, args.join(" ")); assert.doesNotMatch(r.err, /itself/);
  }
});
test("robots.txt that closes the site: nothing is read and the reason is said", async () => {
  const c = await site({ robots: "User-agent: gllmolfar\nDisallow: /\n" }); const r = await run(["crawl", c.url]);
  assert.equal(r.code, 1); assert.match(r.err, /robots\.txt closes this site/); assert.deepEqual([...c.hits.keys()], ["/robots.txt"]);
  await c.close();
});
test("export and import: one file carries the crawl", async () => {
  const f = join(HOME, "x.recpack"), home = mkdtempSync(join(tmpdir(), "gll-cli-")); await run(["export", "1", "--out", f]);
  assert.equal((await run(["import", f], home)).code, 0); const a = await json(["errors", "--id", "1"]), b = await json(["errors"], home); assert.deepEqual(b.checks, a.checks);
  writeFileSync(f, "not a crawl"); assert.equal((await run(["import", f], home)).code, 1); rmSync(home, { recursive: true, force: true });
});
test("embeddings through a model server, then topics, twins, and no second reading of the same text", async () => {
  let asked = 0; const srv = createServer((q, r) => { let b = ""; q.on("data", (x) => (b += x)); q.on("end", () => {
    if (q.url === "/v1/models") return r.end(JSON.stringify({ data: [{ id: "chat" }, { id: "embeddinggemma" }] }));
    const { input } = JSON.parse(b); asked += input.length;
    r.end(JSON.stringify({ data: input.map((t: string, index: number) => { const v = new Array(32).fill(0); for (const w of t.toLowerCase().match(/[a-z]+/g) ?? []) { let h = 7; for (const c of w) h = (h * 31 + c.charCodeAt(0)) % 32; v[h]++; } return { index, embedding: v }; }) })); }); });
  await new Promise<void>((ok) => srv.listen(0, "127.0.0.1", ok)); const url = `http://127.0.0.1:${(srv.address() as any).port}`;
  const t = await json(["topics", "--use", "ollama", "--url", url, "--id", "1"]); assert.equal(t.pages > 15, true); assert.ok(asked > 15); const was = asked;
  await json(["topics", "--id", "1"]); assert.equal(asked, was); assert.equal((await run(["twins", "--id", "1"])).code, 0);
  await run(["crawl", s.url, "--quiet"]); await json(["topics"]); assert.equal(asked, was, "unchanged pages keep their vectors in the next crawl");
  srv.close();
});
test("explain: the model gets the report and not the pages, the answer is printed", async () => {
  let got: any; const srv = createServer((q, r) => { let b = ""; q.on("data", (x) => (b += x)); q.on("end", () => { if (q.url === "/v1/models") return r.end(JSON.stringify({ data: [{ id: "nomic-embed" }, { id: "gemma3" }] })); got = JSON.parse(b); for (const w of ["Fix ", "the **broken** page", "\u001b[31m first."]) r.write(`data: ${JSON.stringify({ choices: [{ delta: { content: w } }] })}\n\n`); r.end("data: [DONE]\n\n"); }); });
  await new Promise<void>((ok) => srv.listen(0, "127.0.0.1", ok));
  const r = await run(["explain", "--use", "ollama", "--url", `http://127.0.0.1:${(srv.address() as any).port}`, "--id", "1"]); assert.equal(r.code, 0, r.err); assert.match(r.out, /Fix the broken page first\./); assert.doesNotMatch(r.out, /\x1b/);
  assert.equal(got.model, "gemma3"); assert.match(got.messages[1].content, /\/gone/); assert.doesNotMatch(JSON.stringify(got), /item3x/); srv.close();
});
test("mcp: an agent lists the tools, reads errors, and gets a sentence when it asks for what is not there", async () => {
  const p = spawn(process.execPath, ["--import", "tsx", BIN, "mcp"], { env: env() }); let out = ""; p.stdout.on("data", (b) => (out += b));
  const call = (id: number, name: string, args = {}) => ({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } });
  for (const m of [{ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } }, { jsonrpc: "2.0", method: "notifications/initialized" }, { jsonrpc: "2.0", id: 2, method: "tools/list" }, call(3, "get_errors", { crawl: 1 }), call(4, "get_errors", { crawl: 77 }), call(5, "get_error_pages", { crawl: 1, check: "broken" }), call(6, "crawl_status"), { jsonrpc: "2.0", id: 7, method: "zzz" }]) p.stdin.write(JSON.stringify(m) + "\n");
  p.stdin.end("not json\n"); await new Promise((r) => p.on("close", r));
  const by = new Map(out.trim().split("\n").map((l) => JSON.parse(l)).map((m) => [m.id, m])); assert.equal(by.size, 8);
  assert.equal(by.get(1).result.serverInfo.name, "gllmolfar-cli"); assert.ok(by.get(2).result.tools.length >= 10); assert.equal(JSON.parse(by.get(3).result.content[0].text).checks[0].pages, 1);
  assert.equal(by.get(4).result.isError, true); assert.match(by.get(5).result.content[0].text, /linked_from/); assert.equal(by.get(7).error.code, -32601); assert.equal(by.get(null).error.code, -32700);
});
