/** Redirect loops are broken pages, and an agent over MCP can do what the console can: the two lists are held together here. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TOOLS } from "../src/cli/agent.js";
import { CHECKS } from "../src/cli/checks.js";
import { site } from "./site.js";

const BIN = join(import.meta.dirname, "..", "src", "bin.ts"), HOME = mkdtempSync(join(tmpdir(), "gll-cli-")), env = { ...process.env, GLLMOLFAR_HOME: HOME, NO_COLOR: "1", LANG: "en_US.UTF-8", OPENROUTER_API_KEY: "" };
const run = (args: string[]) => new Promise<{ code: number; out: string; err: string }>((ok) => { const p = spawn(process.execPath, ["--import", "tsx", BIN, ...args], { env, stdio: ["ignore", "pipe", "pipe"] }); let out = "", err = ""; p.stdout.on("data", (b) => (out += b)); p.stderr.on("data", (b) => (err += b)); p.on("close", (c) => ok({ code: c ?? -1, out, err })); });
async function agent(...calls: Array<[string, object?]>): Promise<any[]> {
  const p = spawn(process.execPath, ["--import", "tsx", BIN, "mcp"], { env }); let out = ""; p.stdout.on("data", (b) => (out += b));
  calls.forEach(([name, args], id) => p.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args ?? {} } }) + "\n")); p.stdin.end(); await new Promise((r) => p.on("close", r));
  const m = new Map(out.trim().split("\n").map((l) => JSON.parse(l)).map((x) => [x.id, x.result])); return calls.map((_, i) => { const r = m.get(i), t = r.content[0].text; return r.isError ? { error: t } : JSON.parse(t); });
}

/** Where an agent finds what a command does; or why it is not given to it. */
const COMMANDS: Record<string, string[] | string> = {
  crawl: ["crawl_site"], errors: ["get_errors", "get_error_pages", "compare_with_last"], sections: ["get_sections"], pagerank: ["get_pagerank"], topics: ["get_topics", "get_topic_map"], twins: ["get_topics"],
  embed: ["read_with_model", "get_site_fit", "get_headings"], status: ["crawl_status"], pause: ["control_crawl"], resume: ["control_crawl"], stop: ["control_crawl"], crawls: ["list_crawls"],
  models: "changes what is installed", add: "changes what is installed", remove: "deletes", update: "about the program", connect: "sets up MCP itself", explain: "the agent is a model already", export: "writes a file", import: "reads a file",
};
const FLAGS: Record<string, string> = { mode: "mode", smart: "smart", max: "max_pages", include: "include", exclude: "exclude", depth: "depth", subdomains: "subdomains", slow: "slow", fresh: "fresh" }, SHELL_ONLY = ["detach", "out", "fail-on"];

test("every command of --help and every flag of crawl has its MCP tool, or a reason not to", () => {
  const help = spawnSync(process.execPath, ["--import", "tsx", BIN, "--help"], { env, encoding: "utf8" }).stdout, names = new Set(TOOLS.map((t) => t.name));
  const commands = [...help.matchAll(/^ {2}((?:[a-z]+, )*[a-z]+)(?= |<|\[|$)/gm)].flatMap((m) => m[1]!.split(", ")); assert.ok(commands.length >= 18, String(commands));
  for (const c of commands) { const t = COMMANDS[c]; assert.ok(t, `"${c}" is in --help: give it an MCP tool, or write here why not`); if (Array.isArray(t)) for (const n of t) assert.ok(names.has(n), n); }
  const used = new Set(Object.values(COMMANDS).filter(Array.isArray).flat()); for (const n of names) assert.ok(used.has(n), `${n} belongs to no command`);
  const crawl = /^ {2}crawl[\s\S]*?(?=^ {2}errors)/m.exec(help)![0], props = TOOLS.find((t) => t.name === "crawl_site")!.inputSchema.properties;
  for (const [, f] of crawl.matchAll(/--([a-z-]+)/g)) if (!SHELL_ONLY.includes(f!)) assert.ok(FLAGS[f!] && FLAGS[f!]! in props, `--${f}`);
  assert.deepEqual((TOOLS.find((t) => t.name === "get_error_pages")!.inputSchema.properties.check as { enum: string[] }).enum, ["broken", ...CHECKS.map((c) => c.key)]);
});

test("redirect loops are broken pages; ten redirects that arrive are not", async () => {
  const s = await site({ products: 6, loops: true });
  try {
    assert.equal((await run(["crawl", s.url, "--mode", "spider", "--quiet"])).code, 0);
    const [b, r] = await agent(["get_error_pages", { check: "broken" }], ["get_error_pages", { check: "redirects" }]), at = (d: any) => Object.fromEntries(d.pages.map((p: any) => [new URL(p.url).pathname, p]));
    const bad = at(b), fine = at(r);
    for (const p of ["/two-1", "/self"]) assert.equal(bad[p]?.detail, "redirect loop", p);
    assert.equal(bad["/loop-1"].detail, "too many redirects"); assert.deepEqual(bad["/loop-1"].linked_from.map((u: string) => new URL(u).pathname), ["/"]);
    assert.ok(fine["/hops-1"] && !bad["/hops-1"]); assert.ok(fine["/old"]); assert.ok(!Object.keys(fine).some((p) => /loop|two|self/.test(p)), "said once, under broken");
    assert.deepEqual(Object.keys(bad).filter((p) => /loop|two|self/.test(p)).sort(), ["/loop-1", "/self", "/two-1"], "one circle is one fault: the address the site links to");
    assert.ok(s.hits.get("/self")! <= 2, "a loop is not walked round and round");
    assert.equal((await run(["crawl", s.url, "--mode", "spider", "--quiet", "--fail-on", "broken:1"])).code, 2);
  } finally { await s.close(); }
});

test("mcp: the model's reports, first refused with the tool to call, then given; crawl_site takes the flags of crawl", async () => {
  const s = await site({ products: 30 }), srv = createServer((q, r) => { let b = ""; q.on("data", (x) => (b += x)); q.on("end", () => { const { input } = JSON.parse(b); r.end(JSON.stringify({ data: input.map((t: string, index: number) => { const v = new Array(64).fill(0.01); for (const w of t.toLowerCase().match(/[a-z]+/g) ?? []) { let h = 7; for (const c of w) h = (h * 31 + c.charCodeAt(0)) % 64; v[h]++; } return { index, embedding: v }; }) })); }); });
  await new Promise<void>((ok) => srv.listen(0, "127.0.0.1", ok)); const url = `http://127.0.0.1:${(srv.address() as any).port}`;
  // on a slow computer the work goes on after the answer: an agent waits for an empty status
  const idle = async () => { for (let i = 0; i < 100; i++) { const [st] = await agent(["crawl_status"]); if (!st.running.length) return; } assert.fail("still running"); };
  try {
    const [c] = await agent(["crawl_site", { url: s.url, mode: "sitemap", exclude: ["/shop/item-1\\d"], fresh: true }]); assert.ok(c.started || c.done, JSON.stringify(c));
    await idle();
    assert.ok(s.hits.has("/shop/item-2")); assert.ok(!s.hits.has("/shop/item-12"));
    for (const x of await agent(["get_topics"], ["get_topic_map"], ["get_site_fit"])) assert.match(x.error, /read_with_model with what: topics/);
    const [h0, bad] = await agent(["get_headings"], ["read_with_model", { what: "zzz" }]); assert.match(h0.error, /what: headings/); assert.match(bad.error, /topics or headings/);
    assert.equal((await run(["topics", "--json", "--use", "ollama", "--model", "words", "--url", url])).code, 0); // the choice of the model is kept, the agent uses it
    const [done] = await agent(["read_with_model", { what: "headings" }]); assert.ok(done.done || done.started, JSON.stringify(done)); await idle();
    const [t, m, f, h] = await agent(["get_topics", { limit: 1 }], ["get_topic_map", { limit: 3 }], ["get_site_fit", { limit: 2 }], ["get_headings", { limit: 4 }]);
    assert.ok(t.clusters && t.twins.length <= 1); assert.equal(m.pages.length, 3); assert.ok(m.pages_total > 20); assert.equal(f.pages.length, 2); assert.equal(h.pages.length, 4); assert.ok(h.pages[0].match <= h.pages[3].match);
  } finally { srv.close(); await s.close(); rmSync(HOME, { recursive: true, force: true }); }
});
