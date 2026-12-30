import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { dna, groupsOf, trend } from "../src/cli/board.js";
import { move, type Task } from "../src/cli/tasks.js";
import { site, type Site } from "./site.js";

const HOME = mkdtempSync(join(tmpdir(), "gll-cli-"));
const run = (args: string[], extra = {}) => new Promise<{ code: number; out: string; err: string }>((ok) => { const p = spawn(process.execPath, ["--import", "tsx", join(import.meta.dirname, "..", "src", "bin.ts"), ...args], { env: { ...process.env, GLLMOLFAR_HOME: HOME, NO_COLOR: "1", FORCE_COLOR: "", LANG: "en_US.UTF-8", COLUMNS: "130", ...extra }, stdio: ["ignore", "pipe", "pipe"] }); let out = "", err = ""; p.stdout.on("data", (b) => (out += b)); p.stderr.on("data", (b) => (err += b)); p.on("close", (code) => ok({ code: code ?? -1, out, err })); });
const board = async (...a: string[]) => { const r = await run(["board", ...a, "--json"]); assert.equal(r.code, 0, r.err); return JSON.parse(r.out); };
const o = { products: 12, badEvery: 4, found: false }; let s: Site;
before(async () => { s = await site(o); assert.equal((await run(["crawl", s.url, "--quiet"])).code, 0); });
after(async () => { await s.close(); rmSync(HOME, { recursive: true, force: true }); });

const task = (x: Partial<Task>): Task => ({ id: "T", title: "t", col: "found", owner: "", check: "slow", urls: [], left: [], crawl: 1, seen: "", log: [], ...x });
test("the strip: the pages of the section in order, wrong, fixed and fine ones told apart", () => {
  const u = (i: number) => `https://e.com/news/${String(i).padStart(3, "0")}`, pages = Array.from({ length: 64 }, (_, i) => ({ url: u(i), source: i ? "link" : "start" })) as never, t = task({ urls: [u(0), u(1), u(2), u(63)], left: [u(0), u(2)] }), g = groupsOf(t, pages);
  assert.equal(g.length, 32); assert.deepEqual(dna(t, g).map((x) => x.state).filter((x) => x !== "ok"), ["bad", "bad", "fixed"]); assert.equal(dna(t, g)[0]!.share, 0.5);
  const few = task({ urls: [u(5)], left: [u(5)] }), none = dna(few, groupsOf(few, [{ url: u(5), source: "start" }] as never)); assert.deepEqual([none[0]!.state, none[1]!.state], ["bad", "none"]);
  assert.equal(trend(t, { site: "", crawl: 3, tasks: [], counts: { 10: { slow: 0 }, 2: { slow: 6 }, 3: { slow: 3 } } }), "▇▄▁");
});
test("a person moves a task to SHIPPED at most", () => { const t = task({ urls: ["a"], left: ["a"] }); move(t); assert.equal(t.owner, "you"); move(t); assert.equal(t.col, "shipped"); assert.throws(() => move(t), /Only a new reading/); assert.throws(() => move(t, "proven"), /Only a new reading/); assert.throws(() => move(t, "zzz"), /not "zzz"/); move(t, "found"); assert.equal(t.col, "found"); });
test("the board: cards from the crawl, a reading that proves nothing, one that proves, and a fault that comes back", async () => {
  let b = await board(); const t = b.tasks.find((x: any) => x.check === "broken"); assert.equal(t.pages, 4); assert.equal(t.step, "found"); assert.ok(b.tasks.some((x: any) => x.check === "sametitle"));
  assert.equal((await board("take", t.id.toLowerCase(), "claude")).step, "inflight"); assert.equal((await board("move", t.id)).step, "shipped"); assert.equal((await run(["board", "move", t.id])).code, 1);
  let r = await board("recheck", t.id); assert.equal(r.step, "shipped"); assert.equal(r.still_wrong, 4);
  o.badEvery = 0; r = await board("recheck", t.id); assert.equal(r.still_wrong, 1, "/gone is still not there"); assert.equal(r.step, "shipped"); assert.equal(r.owner, "claude");
  const moved = b.tasks.find((x: any) => x.check === "redirects"); assert.equal((await board("recheck", moved.id)).still_wrong, 1, "a page read alone keeps the links the crawl counted");
  const same = b.tasks.find((x: any) => x.check === "sametitle"); r = await board("recheck", same.id); assert.equal(r.still_wrong, 2, "a likeness of two pages is seen by both");
  assert.equal((await run(["crawl", s.url, "--quiet"])).code, 0); b = await board(); assert.equal(b.crawl, 2); assert.equal(b.tasks.find((x: any) => x.id === t.id).still_wrong, 1);
  o.found = true; r = await board("recheck", t.id); assert.equal(r.step, "proven"); assert.equal(r.still_wrong, 0); assert.match(r.last.what, /all 4 clean/);
  o.found = false; assert.equal((await run(["crawl", s.url, "--quiet"])).code, 0); r = (await board()).tasks.find((x: any) => x.id === t.id); assert.equal(r.step, "found"); assert.match(r.last.what, /Came back in crawl 3/);
  o.found = true; assert.equal((await run(["crawl", s.url, "--quiet"])).code, 0); r = (await board()).tasks.find((x: any) => x.id === t.id); assert.equal(r.step, "proven"); assert.match(r.last.what, /by crawl 4/);
  assert.equal(s.hits.get("/private/x"), undefined, "robots.txt is obeyed");
});
test("tasks in one's own words, notes, and what the board refuses", async () => {
  const t = await board("add", "Rewrite the lamp pages", "--include", "/shop/item-1"); assert.equal(t.id, "REWRITE-THE"); assert.equal(t.pages, 3);
  assert.equal((await board("note", t.id, "first two are done")).last.what, "first two are done");
  for (const [a, say] of [[["recheck", t.id], /nothing the crawler could measure/], [["add", "zz", "--include", "("], /regular expression/], [["move", "NOPE"], /no task "NOPE"/], [["zzz"], /does not know "zzz"/], [["add", "broken"], /on the board already/]] as Array<[string[], RegExp]>) { const r = await run(["board", ...a]); assert.equal(r.code, 1); assert.match(r.err, say); }
  for (const COLUMNS of ["80", "109", "130", "200"]) { const r = await run(["board"], { COLUMNS }); assert.equal(r.code, 0, r.err); assert.match(r.out, /IN FLIGHT/); for (const l of r.out.split("\n")) assert.ok(l.length <= Number(COLUMNS), `${COLUMNS}: ${l.length} ${l}`); }
  assert.equal((await board("drop", t.id)).id, t.id); assert.ok(!(await board()).tasks.some((x: any) => x.id === t.id));
});
