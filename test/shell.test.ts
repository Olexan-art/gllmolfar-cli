/** Pages that are empty until JavaScript runs, and lists in --json that have an end. */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { first } from "../src/cli/views.js";

const HOME = mkdtempSync(join(tmpdir(), "gll-shell-")), BIN = join(import.meta.dirname, "../src/bin.ts");
const run = (args: string[]): Promise<{ code: number; out: string }> => new Promise((ok) => {
  const p = spawn(process.execPath, ["--import", "tsx", BIN, ...args], { env: { ...process.env, GLLMOLFAR_HOME: HOME, NO_COLOR: "1" }, stdio: ["ignore", "pipe", "pipe"] }); let out = "";
  p.stdout.on("data", (b) => (out += b)); p.stderr.on("data", (b) => (out += b)); p.on("close", (code) => ok({ code: code ?? -1, out }));
});
const words = (n: number) => Array.from({ length: n }, (_, i) => `word${i}`).join(" ");
const PAGES: Record<string, string> = {
  "/": `<h1>Home</h1><p>${words(80)}</p>${["react", "vue", "next-empty", "next-full", "login", "short"].map((x) => `<a href="/${x}">${x}</a>`).join("")}<img src="/a.png" alt="A">`,
  "/react": '<noscript>You need to enable JavaScript to run this app.</noscript><div id="root"></div><script type="module" src="/main.js"></script>',
  "/vue": '<div id="app"><span>Loading...</span></div><script src="/app.js"></script>',
  "/next-empty": '<div id="__next"></div><script id="__NEXT_DATA__" type="application/json">{}</script><script src="/n.js"></script>',
  "/next-full": `<div id="__next"><h1>Built on the server</h1><p>${words(90)}</p></div><script id="__NEXT_DATA__" type="application/json">{}</script><script src="/n.js"></script>`,
  "/login": '<div id="__next"><h1>Sign in</h1><p>Enter your email and we will send you a link to sign in to your account</p></div><script src="/n.js"></script>',
  "/short": "<h1>Short</h1><p>Only a few words here</p>",
};
let srv: Server, url = "";
before(async () => {
  srv = createServer((q, r) => { const b = PAGES[(q.url ?? "/").split("?")[0]!]; r.writeHead(b ? 200 : 404, { "content-type": "text/html" }); r.end(b ? `<!doctype html><html lang="en"><head><title>T ${q.url}</title></head><body>${b}</body></html>` : ""); });
  await new Promise<void>((ok) => srv.listen(0, "127.0.0.1", ok)); url = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
});
after(() => { srv.closeAllConnections(); srv.close(); rmSync(HOME, { recursive: true, force: true }); });

test("an empty app page is named as one, and not as a thin page; a short page the server built stays thin", async () => {
  const c = await run(["crawl", url]); assert.match(c.out, /3 pages came empty/); assert.match(c.out, /no SSR/); assert.match(c.out, /GLLmolfar Desktop/);
  const urls = async (k: string) => (JSON.parse((await run(["errors", k, "--json"])).out).pages as { url: string }[]).map((p) => new URL(p.url).pathname).sort();
  assert.deepEqual(await urls("js"), ["/next-empty", "/react", "/vue"]);
  assert.deepEqual(await urls("thin"), ["/login", "/short"]); assert.deepEqual(await urls("noh1"), []);
  assert.match((await run(["errors"])).out, /empty until JavaScript runs/);
});
test("a list in --json has an end and tells its whole length", () => {
  const d = { site: "x", pages: Array.from({ length: 120 }, (_, i) => i) };
  assert.deepEqual([first(d).pages.length, first(d).pages_total, first(d, 3).pages, first(d, 500).pages.length], [50, 120, [0, 1, 2], 120]);
});
test("the exported file keeps links with their words, and pictures, for the desktop program", async () => {
  const f = join(HOME, "x.recpack"); await run(["export", "1", "--out", f]);
  const { unpack } = await import("@hromada/recpack"), b = readFileSync(f), rows: { url: string; links: { url: string; anchor: string }[]; images: { alt: string }[] }[] = [];
  assert.equal(b.subarray(0, 8).toString(), "GLLCRAWL");
  for (let p = 8, i = 0; p < b.length; i++) { const n = b.readUInt32LE(p); if (i) rows.push(...(unpack({ codec: b[p + 4]!, bytes: b.subarray(p + 5, p + 5 + n) }) as typeof rows)); p += 5 + n; }
  const home = rows.find((r) => new URL(r.url).pathname === "/")!; assert.ok(home.links.some((l) => l.anchor === "react" && l.url === `${url}/react`)); assert.equal(home.images[0]!.alt, "A");
});
