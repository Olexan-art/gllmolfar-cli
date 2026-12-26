import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pca2d } from "../src/topics/pca.js";
import { rng } from "../src/topics/vec.js";
import { diagnosis, fitOf, headingsData, islands } from "../src/cli/views.js";
import { Print } from "../src/cli/print.js";
import { site } from "./site.js";

test("pca: two groups stand apart, the same vectors give the same places, and few or equal ones do not break it", () => {
  const r = rng(3), v = Array.from({ length: 60 }, (_, i) => Float32Array.from({ length: 24 }, (_, k) => (k === (i < 30 ? 0 : 5) ? 3 : 0) + r() * 0.2)), a = pca2d(v);
  assert.deepEqual(a, pca2d(v)); assert.ok(a.flat().every((x) => x >= 0 && x <= 1));
  const x = a.map((p) => p[0]), left = x.slice(0, 30), right = x.slice(30); assert.ok(Math.max(...left) < Math.min(...right) || Math.max(...right) < Math.min(...left));
  assert.deepEqual(pca2d([]), []); assert.deepEqual(pca2d([v[0]!]), [[0.5, 0.5]]); assert.deepEqual(pca2d([v[0]!, v[0]!, v[0]!]), [[0.5, 0.5], [0.5, 0.5], [0.5, 0.5]]); assert.equal(pca2d(v.slice(0, 2)).length, 2);
});
test("headings: the classes, the words for them, and the worst page first", () => {
  assert.deepEqual([0.9, 0.7, 0.6, 0.5, 0.2].map(fitOf), ["strong", "strong", "ok", "vague", "mismatch"]);
  const p = (h1: string, metaDescription = "About it") => ({ title: "T", h1: h1 ? [h1] : [], metaDescription });
  assert.match(diagnosis("mismatch", p("Welcome!")), /any page/); assert.match(diagnosis("mismatch", p("Welcome to Kyiv in spring")), /something else/); assert.match(diagnosis("mismatch", p("", "")), /no H1 and no description/); assert.match(diagnosis("strong", p("")), /no H1/); assert.equal(diagnosis("strong", p("Prices")), "strong match");
  const page = (url: string) => ({ url, title: "T", h1: ["H"], metaDescription: "D" }), d = headingsData({ id: 1, site: "e.com" } as never, { model: "m", fit: { a: 0.8, b: 0.3, c: 0.5 } }, ["a", "b", "c", "unread"].map(page) as never);
  assert.deepEqual(d.pages.map((x) => x.url), ["b", "c", "a"]); assert.deepEqual([d.compared, d.strong, d.ok, d.vague, d.mismatch], [3, 1, 0, 1, 1]);
});
test("islands: every page has a pixel of its own inside the picture, the hub is in it, a large site shares pixels", () => {
  const make = (n: number) => { const pages = Array.from({ length: n }, (_, i) => ({ url: `u${i}`, topic: i % 7 === 6 ? -1 : i % 6, fit: 1 - (i % 50) / 100, x: (i % 6) / 6 + (i % 13) / 90, y: (i % 5) / 9 })); return { crawl: 1, site: "e", twins: [], outside: 0, topics: Array.from({ length: 6 }, (_, id) => ({ id, topic: `t${id}`, pages: pages.filter((p) => p.topic === id).length, hub: pages.find((p) => p.topic === id)?.url ?? "" })), pages }; };
  const { places, per } = islands(make(500)); assert.equal(per, 1); assert.equal(places.length, 500); assert.equal(new Set(places.map((p) => p.y * 58 + p.x)).size, 500); assert.ok(places.every((p) => p.x >= 0 && p.x < 58 && p.y >= 0 && p.y < 32));
  const big = islands(make(20_000)); assert.ok(big.per > 20); assert.equal(big.places.length, 20_000); assert.equal(islands(make(8)).places.length, 8);
});
test("the picture of a vector flows from one page to the next and says which page it is", () => { const p = new Print(); assert.deepEqual(p.lines(), []); p.show("https://e.com/a", new Float32Array(768).fill(0.036)); p.show("https://e.com/b\u001b[31m", new Float32Array(768).fill(-0.036)); const l = p.lines(); assert.equal(l.length, 10); assert.match(l.at(-1)!, /as the model sees it/); assert.doesNotMatch(l.at(-1)!, /\[31m/); });

test("embed --view and topics --map: data, pictures without colour, narrow consoles, and what cannot be asked", async () => {
  const HOME = mkdtempSync(join(tmpdir(), "gll-cli-")), s = await site({ products: 40 });
  const run = (args: string[], extra = {}) => new Promise<{ code: number; out: string; err: string }>((ok) => { const p = spawn(process.execPath, ["--import", "tsx", join(import.meta.dirname, "..", "src", "bin.ts"), ...args], { env: { ...process.env, GLLMOLFAR_HOME: HOME, NO_COLOR: "1", FORCE_COLOR: "", LANG: "en_US.UTF-8", COLUMNS: "80", ...extra }, stdio: ["ignore", "pipe", "pipe"] }); let out = "", err = ""; p.stdout.on("data", (b) => (out += b)); p.stderr.on("data", (b) => (err += b)); p.on("close", (code) => ok({ code: code ?? -1, out, err })); });
  let asked = 0; const srv = createServer((q, r) => { let b = ""; q.on("data", (x) => (b += x)); q.on("end", () => { const { input } = JSON.parse(b); asked += input.length; r.end(JSON.stringify({ data: input.map((t: string, index: number) => { const v = new Array(128).fill(0.01); for (const w of t.toLowerCase().match(/[a-z]+/g) ?? []) { let h = 7; for (const c of w) h = (h * 31 + c.charCodeAt(0)) % 128; v[h]++; } return { index, embedding: v }; }) })); }); });
  await new Promise<void>((ok) => srv.listen(0, "127.0.0.1", ok)); const url = `http://127.0.0.1:${(srv.address() as any).port}`;
  try {
    assert.equal((await run(["crawl", s.url, "--quiet"])).code, 0);
    const d = await run(["embed", "--view", "site", "--json", "--use", "ollama", "--model", "words", "--url", url]); assert.equal(d.code, 0, d.err); const x = JSON.parse(d.out);
    assert.ok(x.pages.length > 40); assert.equal(typeof x.off_topic_below, "number"); assert.equal(x.off_topic, x.pages.filter((p: any) => p.fit < x.off_topic_below).length); assert.ok(x.pages[0].fit <= x.pages.at(-1).fit);
    const was = asked, h = JSON.parse((await run(["embed", "--view", "headings", "--json"])).out); assert.equal(h.strong + h.ok + h.vague + h.mismatch, h.compared); assert.equal(asked, was + h.compared * 2);
    const file = join(HOME, "h.csv"), again = await run(["embed", "--view", "headings", "--out", file]); assert.equal(again.code, 0, again.err); assert.equal(asked, was + h.compared * 2, "a second look asks the model nothing"); assert.match(readFileSync(file, "utf8"), /^\ufeffurl,match,fit/);
    const map = JSON.parse((await run(["topics", "--map", "--json"])).out); assert.equal(map.pages.length, x.pages.length); assert.ok(map.pages.every((p: any) => p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1));
    for (const a of [["embed", "--view", "site"], ["embed", "--view", "headings"], ["topics", "--map"]]) for (const COLUMNS of ["80", "130"]) { const r = await run(a, { COLUMNS }); assert.equal(r.code, 0, r.err); assert.doesNotMatch(r.out, /\x1b/); assert.match(r.out, /Next: gllmolfar/); for (const l of r.out.split("\n")) assert.ok(l.length <= Number(COLUMNS), `${a.join(" ")} at ${COLUMNS}: ${l.length} ${l}`); }
    for (const [a, say] of [[["embed", "--view", "zzz"], /site or headings, not "zzz"/], [["topics", "--view", "site"], /belongs to embed/], [["twins", "--map"], /belongs to topics/]] as Array<[string[], RegExp]>) { const r = await run(a); assert.equal(r.code, 1); assert.match(r.err, say); }
  } finally { srv.close(); await s.close(); rmSync(HOME, { recursive: true, force: true }); }
});
