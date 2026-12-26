import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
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
before(async () => { s = await site({ products: 12 }); });
after(async () => { await s.close(); rmSync(HOME, { recursive: true, force: true }); });

test("--out, --fail-on and --quiet: a script gets a file, a code and silence", async () => {
  const home = mkdtempSync(join(tmpdir(), "gll-cli-")), file = join(home, "pages.csv");
  const r = await run(["crawl", s.url, "--quiet", "--out", file, "--fail-on", "4xx,5xx"], home); // the whole site: which pages a limit leaves out depends on what answers first
  assert.equal(r.code, 2); assert.equal(r.out, ""); assert.match(r.err, /4xx: 1 page/); assert.doesNotMatch(r.err, /5xx/);
  const rows = readFileSync(file, "utf8").trim().split("\r\n"); assert.match(rows[0]!, /^url,status,answer_ms,title/); assert.equal(rows.length, 25);
  assert.equal((await run(["crawl", s.url, "--quiet", "--fresh", "--max", "3", "--out", file, "--fail-on", "5xx"], home)).code, 0);
  assert.equal(readFileSync(file, "utf8").trim().split("\r\n").length, 4, "--max holds");
  rmSync(home, { recursive: true, force: true });
});
test("stop keeps the pages, the same command goes on and asks no page twice; pause holds", async () => {
  const home = mkdtempSync(join(tmpdir(), "gll-cli-")), b = await site({ products: 40 });
  const first = run(["crawl", b.url, "--quiet"], home); let l: any[] = [];
  for (let i = 0; i < 100 && !(l[0]?.pages >= 10); i++) { await new Promise((r) => setTimeout(r, 300)); l = await json(["status"], home); }
  assert.ok(l[0].pages >= 10); assert.equal((await run(["pause"], home)).code, 0); await new Promise((r) => setTimeout(r, 2500));
  const p1 = (await json(["status"], home))[0]; assert.equal(p1.state, "paused"); await new Promise((r) => setTimeout(r, 1500)); assert.equal((await json(["status"], home))[0].pages, p1.pages);
  assert.equal((await run(["crawl", b.url], home)).code, 1, "a second crawl of the same site is refused");
  await run(["stop"], home); assert.equal((await first).code, 130);
  const part = (await json(["crawls"], home))[0]; assert.equal(part.state, "stopped"); assert.ok(part.pages >= 10 && part.pages < 52);
  assert.equal((await run(["errors"], home)).code, 0, "a stopped crawl can be read");
  const f = join(home, "part.json"); await run(["export", "--out", f], home); const saved = new Set<string>(JSON.parse(readFileSync(f, "utf8")).map((x: any) => new URL(x.url).pathname)); assert.ok(saved.size >= 10);
  assert.equal((await run(["crawl", b.url, "--quiet"], home)).code, 0);
  const all = await json(["crawls"], home); assert.equal(all.length, 1); assert.equal(all[0].state, "done"); assert.equal(all[0].pages, 52);
  for (const [path, n] of b.hits) if (saved.has(path) && !/^\/(about|blog\/|shop\/)?$/.test(path)) assert.equal(n, 1, `${path} was saved and asked ${n} times`);
  assert.ok([...b.hits.values()].filter((n) => n > 1).length <= 8, "only pages cut off in the middle and robots.txt, the sitemap and the home page are asked again");
  await b.close(); rmSync(home, { recursive: true, force: true });
});
test("--since last: new, fixed and still are told apart", async () => {
  const home = mkdtempSync(join(tmpdir(), "gll-cli-")), b = await site({ products: 6, badEvery: 3 });
  await run(["crawl", b.url, "--quiet"], home); await run(["crawl", b.url, "--quiet"], home);
  const d = await json(["errors", "--since", "last"], home), c = d.checks.find((x: any) => x.check === "broken"); assert.equal(c.still, 3); assert.equal(c.new.length, 0); assert.equal(c.fixed.length, 0);
  await b.close(); rmSync(home, { recursive: true, force: true });
});
test("smart: reads its budget, says the patterns and a range near the truth", async () => {
  const home = mkdtempSync(join(tmpdir(), "gll-cli-")), b = await site({ products: 150, badEvery: 3 });
  const r = await run(["crawl", b.url, "--smart", "--max", "60"], home); assert.equal(r.code, 0, r.err); assert.match(r.out, /PATTERN/); assert.match(r.out, /\/shop\/\*/);
  const d = await json(["errors"], home), p = d.patterns.find((x: any) => x.pattern === "/shop/*"); assert.equal(p.urls, 150); 
  // 50 of 150 are broken. A 90% range misses now and then by design, so one crawl is only held near the truth; how often the range holds is counted in sample.test.ts
  assert.ok(p.from <= p.expected && p.expected <= p.to && Math.abs(p.expected - 50) <= 35, JSON.stringify(p)); assert.match(d.scope, /smart scan/);
  await b.close(); rmSync(home, { recursive: true, force: true });
});
