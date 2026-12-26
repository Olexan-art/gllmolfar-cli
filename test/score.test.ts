/** The score of a crawl, and `update --apply`, which never asks npm for anything here: npm is a function of the test. */
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CHECKS, SCORE, siteScore, type Found } from "../src/cli/checks.js";
import { failOn } from "../src/cli/crawl.js";
import { site } from "./site.js";

const dirs: string[] = [], temp = () => { const d = mkdtempSync(join(tmpdir(), "gll-score-")); dirs.push(d); return d; };
process.env.GLLMOLFAR_HOME = temp();
const { install } = await import("../src/cli/update.js");
after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); });
const BIN = join(import.meta.dirname, "..", "src", "bin.ts");
const run = (args: string[], home: string) => new Promise<{ code: number; out: string; err: string }>((ok) => {
  const p = spawn(process.execPath, ["--import", "tsx", BIN, ...args], { env: { ...process.env, GLLMOLFAR_HOME: home, NO_COLOR: "1" }, stdio: ["ignore", "pipe", "pipe"] }); let out = "", err = "";
  p.stdout.on("data", (b) => (out += b)); p.stderr.on("data", (b) => (err += b)); p.on("close", (code) => ok({ code: code ?? -1, out, err }));
});
const pages = Array.from({ length: 100 }, (_, i) => ({ url: `/${i}` })) as any[];
/** The first n of 100 pages under each check. */
const score = (f: Record<string, number>, partial = false) => siteScore(new Map(Object.entries(f).map(([k, n]) => [k, pages.slice(0, n)])) as Found, 100, partial);

test("score: a clean site has 100, each group takes its share and never more than its part", () => {
  assert.equal(score({}), 100);
  assert.equal(score({ broken: 10 }), 83); assert.equal(score({ broken: 4 }), 93); assert.equal(score({ js: 100 }), 65);
  assert.equal(score({ slow: 25 }), 90); assert.equal(score({ slow: 50 }), 80); assert.equal(score({ slow: 100 }), 80);
  assert.equal(score({ notitle: 100, noh1: 100, copies: 100 }), 75);
  assert.equal(score({ thin: 100, nodesc: 100 }), 80);
});
test("score: a page counts once in a group, what may be on purpose counts half", () => {
  assert.equal(score({ notitle: 10, noh1: 10, sametitle: 10 }), score({ notitle: 10 }));
  assert.equal(score({ closed: 20 }), score({ thin: 10 })); assert.equal(score({ closed: 10, thin: 10 }), score({ thin: 10 }));
});
test("score: stays within 0 and 100, and a site that does not open has none", () => {
  assert.equal(score(Object.fromEntries(["broken", ...CHECKS.map((c) => c.key)].map((k) => [k, 100]))), 0);
  assert.equal(score({ broken: 100 }), 0); assert.equal(score({ broken: 70 }), 30); assert.equal(siteScore(new Map(), 0, false), 0);
  for (let n = 0; n <= 100; n += 5) { const s = score({ broken: n, slow: 100 - n, thin: n }); assert.ok(Number.isInteger(s) && s >= 0 && s <= 100); }
});
test("score: in a part of a site pages without links and depth are not known; every check it names exists", () => {
  assert.equal(score({ orphans: 50, deep: 50 }, true), 100); assert.equal(score({ orphans: 50 }), 80);
  const keys = new Set(["broken", ...CHECKS.map((c) => c.key)]); for (const g of Object.values(SCORE)) for (const k of Object.keys(g.checks)) assert.ok(keys.has(k), k);
  assert.equal(Object.values(SCORE).reduce((a, g) => a + g.max, 0), 100);
});
test("--fail-on score takes a number from 0 to 100", () => {
  assert.deepEqual(failOn("score:80"), [{ key: "score", over: 80, share: false }]);
  for (const bad of ["score", "score:", "score:80%", "score:101", "score:x", "score:80:1"]) assert.throws(() => failOn(bad), /from 0 to 100/, bad);
});
test("a crawl: the same score on the screen, in --json, in --fail-on and in --since", async () => {
  const s = await site({ products: 12, badEvery: 3 }), h = temp(), json = async (...a: string[]) => JSON.parse((await run([...a, "--json"], h)).out);
  try {
    assert.equal((await run(["crawl", s.url, "--quiet"], h)).code, 0);
    const d = await json("errors"); assert.ok(d.score > 40 && d.score < 80, String(d.score)); assert.equal(d.scope, null); assert.ok(d.score_taken.critical > 20);
    assert.match((await run(["errors"], h)).out, new RegExp(`Score: ${d.score} of 100 +critical -`));
    const low = await run(["crawl", s.url, "--quiet", "--fresh", "--fail-on", `score:${d.score + 1}`], h); assert.equal(low.code, 2); assert.match(low.err, new RegExp(`score: ${d.score}, lower than ${d.score + 1}`));
    assert.equal((await run(["crawl", s.url, "--quiet", "--fresh", "--fail-on", `score:${d.score}`], h)).code, 0);
    assert.deepEqual((await json("errors", "--since", "last")).score, { before: d.score, now: d.score, change: 0, sample: false, left_out: [] });
    assert.match((await run(["errors", "--since", "last"], h)).out, new RegExp(`Score: ${d.score} -> ${d.score} \\(0\\)`));
    const part = JSON.parse((await run(["crawl", s.url, "--json", "--fresh", "--max", "6", "--fail-on", "score:100"], h)).out); assert.equal(part.failed_on[0].key, "score"); assert.equal(part.failed_on[0].below, 100);
    assert.match((await run(["errors"], h)).out, /Score \(sample\): \d+ of 100/);
    const d2 = await json("errors", "--since", "last"); assert.equal(d2.score.sample, true); assert.deepEqual(d2.score.left_out, ["orphans", "deep"]); assert.equal(d2.score.change, d2.score.now - d2.score.before);
  } finally { await s.close(); }
});
test("--since: a repaired site gains", async () => {
  // the same address: the site is mended between the two crawls
  const { createServer } = await import("node:http"), h = temp(); let mended = false;
  const srv = createServer((q, r) => { const bad = q.url === "/a" && !mended; r.writeHead(q.url === "/robots.txt" || q.url === "/sitemap.xml" ? 404 : bad ? 500 : 200, { "content-type": "text/html" }); r.end(`<html lang="en"><head><title>Page ${q.url}</title><meta name="description" content="About ${q.url}"></head><body><h1>${q.url}</h1><a href="/">Home</a><a href="/a">A</a><a href="/b">B</a><p>${`word${q.url!.length} text ${q.url} `.repeat(40)}</p></body></html>`); });
  await new Promise<void>((ok) => srv.listen(0, "127.0.0.1", ok)); const url = `http://127.0.0.1:${(srv.address() as any).port}`;
  try {
    await run(["crawl", url, "--quiet"], h); mended = true; await run(["crawl", url, "--quiet"], h);
    const s = JSON.parse((await run(["errors", "--since", "last", "--json"], h)).out).score; assert.ok(s.change > 0 && s.now > s.before, JSON.stringify(s));
    assert.match((await run(["errors", "--since", "last"], h)).out, new RegExp(`Score: ${s.before} -> ${s.now} \\(\\+${s.change}\\)`));
  } finally { srv.closeAllConnections(); srv.close(); }
});
test("update --apply: replaces its own copy, and says why when it cannot", async () => {
  const root = temp(), here = join(root, "gllmolfar"), asked: string[][] = []; mkdirSync(here); const put = (version: string) => writeFileSync(join(here, "package.json"), JSON.stringify({ version })); put("0.0.1");
  const npm = (then: () => void) => async (args: string[], on: (s: string) => void) => { asked.push(args); if (args[0] === "root") on(root + "\n"); else then(); };
  await install("9.9.9", here, npm(() => put("9.9.9"))); assert.deepEqual(asked[1]!.slice(0, 3), ["i", "-g", "gllmolfar@9.9.9"]);
  put("0.0.1"); await assert.rejects(install("9.9.9", here, npm(() => {})), /still 0\.0\.1/);
  await assert.rejects(install("9.9.9", here, npm(() => { throw new Error("npm error code EACCES"); })), /may not write/);
  asked.length = 0; await assert.rejects(install("9.9.9", temp(), npm(() => {})), /was not installed with "npm i -g"/); assert.equal(asked.length, 1, "nothing is installed beside it");
  assert.match((await run(["errors", "--apply"], temp())).err, /--apply belongs to update/);
});
