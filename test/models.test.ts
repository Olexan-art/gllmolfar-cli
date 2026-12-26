import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defaultModel, MODELS, promptFor, sameScale } from "../src/embed/models.js";
import { questions, ranks, surely, verdict, type Row } from "../src/cli/models.js";
import { newer } from "../src/cli/update.js";
import { site } from "./site.js";

test("each model gets the prompt it was taught", () => {
  const q = "task: search result | query: pdf editor", d = "title: Prices | text: Three plans.";
  assert.equal(promptFor("gemma", q), q); assert.equal(promptFor("gemma", d), d);
  assert.equal(promptFor("e5", q), "query: pdf editor"); assert.equal(promptFor("e5", d), "passage: Prices. Three plans."); assert.equal(promptFor("e5", "title: none | text: Only"), "passage: Only");
  assert.match(promptFor("instruct", q), /^Instruct: .+\nQuery: pdf editor$/); assert.equal(promptFor("instruct", d), "Prices\nThree plans."); assert.equal(promptFor("instruct", "title: none | text: Only"), "Only");
  for (const m of Object.values(MODELS)) assert.match(m.revision, /^[0-9a-f]{40}$/, "pinned to a commit");
  assert.equal(defaultModel(1e9), "e5"); assert.equal(defaultModel(16e9), "gemma");
});
test("the test's questions: own headings only, languages in turn", () => {
  const page = (lang: string, i: number) => { const h = `How ${lang} thing ${i} works`, fill = `Words about ${i} go on here for a while. `.repeat(12); return { url: `https://e.com/${lang}/${i}`, title: `Page ${i} ${lang}`, h1: [], h2: ["Related pages here", h], metaDescription: "", bodyText: `${fill} Related pages here ${fill} ${h} ${fill}`, lang }; };
  const l = questions([...Array.from({ length: 40 }, (_, i) => page("en", i)), ...Array.from({ length: 12 }, (_, i) => page("uk", i)), ...Array.from({ length: 3 }, (_, i) => page("pl", i))] as never, 30);
  assert.equal(l.length, 30); assert.equal(l.filter((x) => x.lang === "uk").length, 12); assert.equal(l.filter((x) => x.lang === "pl").length, 0);
  for (const x of l) { assert.match(x.ask, /^How /); assert.ok(!x.text.includes(x.ask), "the answer does not hold the question"); }
});
test("ranks are counted inside a language, and a verdict needs more than luck", () => {
  const v = (...n: number[]) => Float32Array.from(n), it = (lang: string) => ({ lang, ask: "", text: "" });
  assert.deepEqual(ranks([it("en"), it("en"), it("uk")], [v(1, 0), v(1, 0), v(0, 1)], [v(1, 0), v(0, 1), v(0, 0.5)]), [1, 2, 1]);
  const hit = (n: number, all = 100) => Array.from({ length: all }, (_, i) => (i < n ? 1 : 3));
  assert.equal(surely(hit(60), hit(58)), false); assert.equal(surely(hit(60), hit(40)), true); assert.equal(surely(hit(40), hit(60)), false);
  const row = (model: string, found: number, perSecond: number): Row => ({ model, found, top5: 90, asked: 100, perSecond, langs: {} });
  const say = (a: Row, b: Row) => verdict([a, b], new Map([[a.model, hit(a.found)], [b.model, hit(b.found)]]), a.model);
  assert.deepEqual(say(row("gemma", 60, 5), row("harrier", 80, 5)), { model: "harrier", why: "better" });
  assert.deepEqual(say(row("gemma", 60, 5), row("e5", 59, 15)), { model: "e5", why: "faster" });
  assert.deepEqual(say(row("gemma", 60, 5), row("e5", 50, 15)), { model: "gemma", why: "keep" });
});
test("a model that puts every page close is brought to the common scale; the same page stays the same", () => {
  const n = (v: number[]) => { const l = Math.hypot(...v); return Float32Array.from(v, (x) => x / l); }, dot = (a: Float32Array, b: Float32Array) => a.reduce((t, x, i) => t + x * b[i]!, 0);
  const v = Array.from({ length: 30 }, (_, i) => n([2.5, ...Array.from({ length: 29 }, (_, k) => (k === i % 29 ? 1 : 0))])), s = sameScale(v, 0.36);
  assert.ok(dot(v[0]!, v[1]!) > 0.8); const d = dot(s[0]!, s[1]!); assert.ok(d > 0.35 && d < 0.55, String(d)); assert.ok(dot(s[0]!, s[29]!) > 0.999); assert.equal(sameScale(v, 1), v);
});
test("versions are compared as numbers", () => { assert.ok(newer("v0.1.10", "0.1.9")); assert.ok(!newer("0.1.0", "0.1.0")); assert.ok(!newer("0.1.0", "0.2.0")); });

test("models: the list, two served models compared on a crawl, the change, and what cannot be done", async () => {
  const HOME = mkdtempSync(join(tmpdir(), "gll-cli-")), s = await site({ products: 40, sections: true });
  const run = (args: string[]) => new Promise<{ code: number; out: string; err: string }>((ok) => { const p = spawn(process.execPath, ["--import", "tsx", join(import.meta.dirname, "..", "src", "bin.ts"), ...args], { env: { ...process.env, GLLMOLFAR_HOME: HOME, NO_COLOR: "1" }, stdio: ["ignore", "pipe", "pipe"] }); let out = "", err = ""; p.stdout.on("data", (b) => (out += b)); p.stderr.on("data", (b) => (err += b)); p.on("close", (code) => ok({ code: code ?? -1, out, err })); });
  // "words" counts the words of a text, "noise" knows nothing about them
  const srv = createServer((q, r) => { let b = ""; q.on("data", (x) => (b += x)); q.on("end", () => { const { input, model } = JSON.parse(b); r.end(JSON.stringify({ data: input.map((t: string, index: number) => { const v = new Array(256).fill(0.001); for (const w of t.replace(/^.*?(text|query): /s, "").toLowerCase().match(/[a-z0-9]+/g) ?? []) { let h = 7; for (const c of w) h = (h * 31 + c.charCodeAt(0)) % 251; v[model === "words" ? h : (t.length * 7 + index) % 256]++; } return { index, embedding: v }; }) })); }); });
  await new Promise<void>((ok) => srv.listen(0, "127.0.0.1", ok)); const url = `http://127.0.0.1:${(srv.address() as any).port}`;
  try {
    assert.equal((await run(["crawl", s.url, "--quiet"])).code, 0);
    const l = JSON.parse((await run(["models", "--json"])).out); assert.deepEqual(l.models.map((m: any) => [m.model, m.installed]), [["gemma", false], ["harrier", false], ["e5", false]]);
    const no = await run(["models", "test"]); assert.equal(no.code, 1); assert.match(no.err, /not on this computer yet, \d+ MB/);
    const r = await run(["models", "test", "ollama:noise", "ollama:words", "--url", url, "--json"]); assert.equal(r.code, 0, r.err); const t = JSON.parse(r.out);
    assert.ok(t.rows[0].asked >= 20); assert.ok(t.rows[1].found > t.rows[0].found, r.out); assert.deepEqual(t.verdict, { model: "ollama:words", why: "better" });
    assert.equal((await run(["models", "use", "ollama:words", "--url", url])).code, 0); assert.equal(JSON.parse((await run(["models", "--json"])).out).use, "ollama:words"); assert.match((await run(["models"])).out, /ollama:words +in use/);
    assert.equal((await run(["topics", "--quiet"])).code, 0, "topics read with the chosen one");
    for (const [a, say] of [[["models", "use", "zzz"], /no model "zzz"/], [["models", "zzz"], /use, test or remove/], [["models", "remove", "e5"], /not on this computer/], [["models", "use"], /Which model/]] as Array<[string[], RegExp]>) { const x = await run(a); assert.equal(x.code, 1); assert.match(x.err, say); }
  } finally { srv.close(); await s.close(); rmSync(HOME, { recursive: true, force: true }); }
});
