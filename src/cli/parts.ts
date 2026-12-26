/** The parts a person picks at the first run, added and removed later: link weight, embeddings, an AI agent. */
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { availableParallelism, totalmem } from "node:os";
import { LocalEmbedder, type LoadProgress } from "../embed/embedder.js";
import { MODELS, defaultModel, type ModelKey } from "../embed/models.js";
import { bar, blue, dim, green, interactive, link, Live, pick, sleep, red } from "./term.js";
import { playLogo } from "./logo.js";
import { read } from "./args.js";
import { at, config, saveConfig, Say, type Config, type Part } from "./store.js";

const LIB = "@huggingface/transformers", LIB_VERSION = "4.3.2";
export const PARTS: Record<Part, { name: string; note: string; done: string }> = {
  rank: { name: "Link weight", note: "PageRank table, weight by section", done: "PageRank and sections" },
  embed: { name: "Embeddings", note: "topics, pages that say the same", done: "model for this computer, once" },
  agent: { name: "AI agent", note: "Claude Code, Codex or a model on this computer", done: "asks which one to connect" },
};
export const settings = (): Config => config() ?? { parts: { rank: true, embed: false, agent: false } };
const lib = () => { try { return createRequire(at("parts", "x.js")).resolve(LIB); } catch { return null; } };
export const localReady = () => lib() !== null;

export function localEmbedder(key: ModelKey, onLoad?: (p: LoadProgress) => void): LocalEmbedder {
  const path = lib(); if (!path) throw new Say("Embeddings are not installed yet.", "gllmolfar add embed");
  // two cores are left to the system on a big machine, and a small server is not taken whole
  const threads = Math.max(1, Math.min(8, availableParallelism() - (availableParallelism() > 4 ? 2 : 1)));
  return new LocalEmbedder({ key, cacheDir: at("models"), threads, onLoad, lib: async () => { const m = await import(pathToFileURL(path).href); return m.AutoModel ? m : m.default; } });
}

/** npm that came with this Node, wherever it is; the command from the PATH otherwise. */
export function npm(args: string[], onLine: (s: string) => void, cwd = at("parts"), what = "the embeddings part"): Promise<void> {
  const beside = [join(dirname(process.execPath), "node_modules", "npm", "bin", "npm-cli.js"), join(dirname(process.execPath), "..", "lib", "node_modules", "npm", "bin", "npm-cli.js")].find(existsSync);
  const env = { ...process.env, ONNXRUNTIME_NODE_INSTALL: "skip", ONNXRUNTIME_NODE_INSTALL_CUDA: "skip", npm_config_update_notifier: "false" };
  const p = beside ? spawn(process.execPath, [beside, ...args], { cwd, env }) : spawn(process.platform === "win32" ? "npm.cmd" : "npm", args, { cwd, env, shell: process.platform === "win32" });
  return new Promise((ok, bad) => {
    let err = ""; const take = (b: Buffer) => { const s = String(b); err = (err + s).slice(-2000); onLine(s); };
    p.stdout.on("data", take); p.stderr.on("data", take);
    p.on("error", () => bad(new Say("npm was not found. It comes with Node.js, and it is what installs things here.")));
    p.on("close", (c) => (c ? bad(new Say(`npm could not install ${what}:\n${err.split("\n").filter((l) => /ERR|error/i.test(l)).slice(0, 4).map((l) => `    ${l}`).join("\n")}`)) : ok()));
  });
}
/** The runtime from npm, then the model from Hugging Face; `on` hears how much of the whole is done. */
async function installEmbed(key: ModelKey, on: (share: number, note: string) => void) {
  mkdirSync(at("parts"), { recursive: true });
  if (!localReady()) {
    writeFileSync(at("parts", "package.json"), '{"private":true}\n');
    let v = 0.02; const t = setInterval(() => on((v += (0.3 - v) * 0.02), "the runtime, from npm"), 200);
    try { await npm(["install", `${LIB}@${LIB_VERSION}`, "--no-audit", "--no-fund", "--omit=dev", "--loglevel=error"], () => {}); } finally { clearInterval(t); }
  }
  const files = new Map<string, [number, number]>();
  const e = localEmbedder(key, (p) => { if (p.status === "progress" && p.total) { files.set(p.file!, [p.loaded!, p.total]); let a = 0, b = 0; for (const [x, y] of files.values()) { a += x; b += y; } if (b > 50e6) on(0.3 + 0.65 * (a / b), `the model, ${Math.round(a / 1e6)} of ${Math.round(b / 1e6)} MB`); } });
  await e.load(); on(0.98, "a first try"); await e.embed(["ready"]); await e.dispose();
}

/** Installs the chosen parts, a bar for each. */
async function install(list: Array<{ part: Part | "crawler"; name: string; done: string }>, key: ModelKey = defaultModel(totalmem()), quiet = false): Promise<boolean> {
  const live = new Live(), tty = !!process.stdout.isTTY && !quiet, state = list.map(() => ({ v: 0, note: "", ok: false, bad: "" }));
  let frame = 0;
  const draw = () => { if (tty) live.draw(list.map((p, i) => { const s = state[i]!; return s.v <= 0 && !s.bad ? "" : `  ${s.bad ? red("no") : s.ok ? green("ok") : `${blue("|/-\\"[frame % 4]!)} `}  ${p.name.padEnd(13)}${bar(s.v, 24)}  ${dim(s.bad || (s.ok ? p.done : s.note || p.done))}`; })); };
  const t = setInterval(() => { frame++; draw(); }, 80);
  for (const [i, p] of list.entries()) {
    const s = state[i]!;
    try {
      if (p.part === "embed") await installEmbed(key, (v, note) => { s.v = Math.max(s.v, v); s.note = note; });
      else if (tty) for (let k = 1; k <= 8; k++) { s.v = k / 8; await sleep(35); }
      s.v = 1; s.ok = true;
      const c = settings(); if (p.part !== "crawler") c.parts[p.part] = true; if (p.part === "embed" && !c.embed) c.embed = { use: "local", model: key }; saveConfig(c);
    } catch (e) { s.bad = "not installed"; s.note = (e as Error).message; }
  }
  clearInterval(t); draw(); live.end();
  if (!tty && !quiet) for (const [i, p] of list.entries()) process.stdout.write(`  ${state[i]!.ok ? "ok" : "no"}  ${p.name}\n`);
  for (const s of state) if (s.bad) process.stdout.write(`\n  ${red("Not installed.")} ${s.note}\n`);
  return state.every((s) => s.ok);
}

/** One model, and the runtime when it is not there yet. */
export const installModel = (k: ModelKey, quiet = false) => install([{ part: "embed", name: MODELS[k].name.split(" ")[0]!, done: MODELS[k].name }], k, quiet);

/** The first run: the name, what the person needs, and the installation of it. */
export async function welcome(): Promise<void> {
  process.stdout.write("\n");
  await playLogo();
  const weak = totalmem() < 1.8e9;
  const keys: Part[] = ["rank", "embed", "agent"];
  const on = await pick(["", dim("  What do you need?  (space to choose, enter to go on)"), ""], [
    { name: "Crawler", note: "pages, sitemap, smart scan, errors. Always there", on: true, locked: true },
    ...keys.map((k) => ({ name: PARTS[k].name, note: k === "embed" ? `topics, look-alike pages. ${weak ? "Little memory here, only the light model fits" : "You choose the model next"}` : PARTS[k].note, on: k === "rank" || (k === "embed" && !weak) }))]);
  const chosen = keys.filter((_, i) => on[i + 1]);
  const model = chosen.includes("embed") ? await (await import("./models.js")).askModel() : undefined;
  process.stdout.write("\n");
  const c = settings(); c.parts = { rank: chosen.includes("rank"), embed: false, agent: chosen.includes("agent") }; saveConfig(c);
  await install([{ part: "crawler", name: "Crawler", done: "pages, sitemap, smart scan, errors" }, ...chosen.map((part) => ({ part, name: PARTS[part].name, done: part === "embed" ? MODELS[model!].name : PARTS[part].done }))], model);
  if (chosen.includes("agent")) { const { connect } = await import("./agent.js"); await connect({}); }
  process.stdout.write(`\n  ${green("Ready.")} No account needed.\n  Next: ${link("gllmolfar crawl https://your-site.com")}\n`);
}

const part = (s: string | undefined): Part => { if (s === "rank" || s === "embed" || s === "agent") return s; throw new Say(`The parts are rank, embed and agent${s ? `, not "${s}"` : ""}.`, "gllmolfar add embed"); };
export async function add(name: string | undefined, model?: string): Promise<number> {
  const p = part(name);
  if (p === "embed") { const m = await import("./models.js"); return m.use(model ?? (interactive() ? await m.askModel() : defaultModel(totalmem())), read([])); }
  process.stdout.write("\n"); if (!(await install([{ part: p, name: PARTS[p].name, done: PARTS[p].done }]))) return 1;
  if (p === "agent" && interactive()) { const { connect } = await import("./agent.js"); await connect({}); }
  process.stdout.write(`\n  ${green("Added.")} Next: ${link(p === "rank" ? "gllmolfar pagerank" : "gllmolfar connect")}\n`);
  return 0;
}
export function remove(name: string | undefined): number {
  const p = part(name), c = settings(); c.parts[p] = false; if (p === "embed") delete c.embed; saveConfig(c);
  if (p === "embed") { rmSync(at("parts"), { recursive: true, force: true }); rmSync(at("models"), { recursive: true, force: true }); }
  process.stdout.write(`\n  ${green("Removed.")}${p === "embed" ? " The model is deleted, saved topics stay." : p === "agent" ? " An agent that is already connected is disconnected in the agent's own settings." : ""}\n`);
  return 0;
}
