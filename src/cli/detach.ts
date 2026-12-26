/** A crawl in the background: it outlives the window, the SSH session and the agent that started it. */
import { spawn } from "node:child_process";
import { closeSync, mkdirSync, openSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { at, runs } from "./store.js";

export const BIN = fileURLToPath(new URL(import.meta.url.endsWith(".ts") ? "../bin.ts" : "../bin.js", import.meta.url));
const logs = () => { try { return readdirSync(at("logs")).filter((n) => /^\d+-\d+\.log$/.test(n)).sort((a, b) => parseInt(b) - parseInt(a)); } catch { return []; } };

/** "up": pages are being read. "slow": it runs, but hardly a page has come yet. "ended": with its code and what it said. */
export type Launched = { state: "up" | "slow" } | { state: "ended"; code: number; said: string };
/** `args` as typed after the program's name. Every crawl has its own log, so two at a time do not mix. */
export async function launch(args: string[], wait = 20_000): Promise<Launched> {
  mkdirSync(at("logs"), { recursive: true }); for (const n of logs().slice(20)) rmSync(at("logs", n), { force: true });
  const log = at("logs", `${Date.now()}-${process.pid}.log`), fd = openSync(log, "w");
  // a file, not a pipe: a pipe breaks when the one who started the crawl is gone
  const p = spawn(process.execPath, [...process.execArgv, BIN, ...args], { detached: true, stdio: ["ignore", "ignore", fd], windowsHide: true });
  closeSync(fd); let code: number | null = null; p.on("error", () => (code = 1)); p.on("exit", (c) => (code = c ?? 1)); p.unref();
  for (const until = Date.now() + wait; Date.now() < until;) {
    if (code !== null) { const said = readFileSync(log, "utf8").trim(); rmSync(log, { force: true }); return { state: "ended", code, said }; }
    // two: a site that does not answer has one page too, the one that failed
    if (runs().some((r) => r.pid === p.pid && r.pages > 1)) return { state: "up" };
    await new Promise((r) => setTimeout(r, 200));
  }
  return { state: "slow" };
}
/** What the newest background crawl had to say; a crawl that went well says nothing. */
export function lastWords(): { at: number; said: string } | null {
  const n = logs()[0]; if (!n) return null;
  try { const said = readFileSync(at("logs", n), "utf8").trim(); return said ? { at: parseInt(n), said } : null; } catch { return null; }
}
