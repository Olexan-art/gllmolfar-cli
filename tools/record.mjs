// A recording of a console (script --log-timing) as a GIF or a picture: xterm.js draws it, ffmpeg joins the frames.
// node tools/record.mjs <out.txt> <timing.txt> <result.gif|png> [cols] [rows] [speed] [seconds of the hold at the end] [skip bytes before]
import { readFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"; import { join } from "node:path"; import { tmpdir } from "node:os"; import { spawnSync } from "node:child_process"; import { createRequire } from "node:module";
const [, , log, timing, to, cols = "120", rows = "42", speed = "1", hold = "3"] = process.argv, req = createRequire(process.env.TOOLS_FROM ?? import.meta.url), { chromium } = req("playwright"), x = createRequire(import.meta.url).resolve("@xterm/xterm");
let data = readFileSync(log); const nl = data.indexOf(10); if (data.subarray(0, 15).toString() === "Script started ") data = data.subarray(nl + 1);
let at = 0, t = 0; const ev = readFileSync(timing, "utf8").trim().split("\n").map((l) => { const p = l.split(" "), [d, n] = p.length === 3 ? p.slice(1) : p; t += Number(d); at += Number(n); return { t, to: at }; });
const b = await chromium.launch({ channel: "chrome", headless: true }), page = await b.newPage({ viewport: { width: 1400, height: 1100 }, deviceScaleFactor: 1.5 });
await page.setContent(`<style>${readFileSync(join(x, "../../css/xterm.css"), "utf8")}body{margin:0;background:#111317}#t{display:inline-block;padding:18px 20px;background:#111317}.xterm-viewport{overflow:hidden!important}</style><div id=t></div>`);
await page.addScriptTag({ path: x });
await page.evaluate(([c, r]) => { window.T = new window.Terminal({ cols: c, rows: r, fontSize: 13, lineHeight: 1, fontFamily: 'Cascadia Mono, "DejaVu Sans Mono", Consolas, monospace', customGlyphs: true, scrollback: 0, theme: { background: "#111317", foreground: "#D5D8DF", cursor: "#4D8BFF" } }); T.open(document.getElementById("t")); T.focus(); }, [+cols, +rows]);
const put = (s) => page.evaluate((v) => new Promise((ok) => T.write(Uint8Array.from(atob(v), (c) => c.charCodeAt(0)), ok)), s.toString("base64")), shot = (p) => page.locator("#t").screenshot({ path: p });
if (/\.png$/.test(to)) { await put(data.subarray(0, at)); await page.waitForTimeout(200); await shot(to); await b.close(); process.exit(0); }
const dir = mkdtempSync(join(tmpdir(), "gll-rec-")), end = ev.at(-1).t, FPS = 10, list = []; let from = 0, k = 0, n = 0, last = "";
for (let s = 0; s <= end + 1 / FPS; s += +speed / FPS) { let stop = from; while (k < ev.length && ev[k].t <= s) stop = ev[k++].to; if (stop > from || !n) { await put(data.subarray(from, stop)); from = stop; last = join(dir, `${String(n++).padStart(5, "0")}.png`); await page.waitForTimeout(20); await shot(last); list.push([last, 1 / FPS]); } else list.at(-1)[1] += 1 / FPS; }
list.at(-1)[1] += +hold; await b.close();
writeFileSync(join(dir, "l.txt"), list.map(([f, d]) => `file '${f.replace(/\\/g, "/")}'\nduration ${d.toFixed(3)}\n`).join("") + `file '${last.replace(/\\/g, "/")}'\n`);
const r = spawnSync("ffmpeg", ["-y", "-v", "error", "-f", "concat", "-safe", "0", "-i", join(dir, "l.txt"), "-vf", "split[a][b];[a]palettegen=max_colors=160:stats_mode=full[p];[b][p]paletteuse=dither=none:diff_mode=rectangle", "-fps_mode", "vfr", to], { stdio: "inherit" });
rmSync(dir, { recursive: true, force: true }); process.exit(r.status ?? 1);
