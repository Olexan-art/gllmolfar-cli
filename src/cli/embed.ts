/** Vectors for the pages of a saved crawl, and what is read from them: topics and pages that say the same. */
import { createHash } from "node:crypto";
import { HttpEmbedder, type Embedder } from "../embed/embedder.js";
import { documentSections, learnTemplate, poolVectors, type Section } from "../embed/text.js";
import { analyze } from "../topics/analyze.js";
import { ask, bar, dim, green, interactive, Live, num, plural, span } from "./term.js";
import { endRun, metas, readPages, readTopics, readVectors, saveConfig, saveTopics, saveVectors, Say, writeRun, type Meta } from "./store.js";
import { localEmbedder, localReady, settings } from "./parts.js";
import { isModel, MODEL_KEYS, MODELS, sameScale } from "../embed/models.js";
import { inUse, onDisk } from "./models.js";
import type { Args } from "./args.js";

export const LOCAL_URL: Record<string, string> = { ollama: "http://127.0.0.1:11434/v1", lmstudio: "http://127.0.0.1:1234/v1", openrouter: "https://openrouter.ai/api/v1" };
/** The person's key: from the environment, or typed once and kept in the settings file only this user can read. */
export async function openrouterKey(): Promise<string> {
  const c = settings(), k = process.env.OPENROUTER_API_KEY || c.keys?.openrouter; if (k) return k;
  if (!interactive()) throw new Say("OpenRouter needs your key: set OPENROUTER_API_KEY.");
  const typed = await ask("  Your OpenRouter key: ", true); if (!typed) throw new Say("No key, nothing was sent.");
  saveConfig({ ...c, keys: { ...c.keys, openrouter: typed } }); return typed;
}
export async function models(base: string, key?: string): Promise<string[]> {
  let r: Response; try { r = await fetch(`${base}/models`, { signal: AbortSignal.timeout(5000), headers: key ? { authorization: `Bearer ${key}` } : {} }); } catch { throw new Say(`Nothing answers at ${base}. Is it running?`); }
  const b: any = await r.json().catch(() => null); return (b?.data ?? []).map((m: any) => String(m.id));
}
export function baseOf(use: string, url?: string): string {
  if (!LOCAL_URL[use]) throw new Say(`--use is local, ollama, lmstudio or openrouter, not "${use}".`);
  if (!url || use === "openrouter") return LOCAL_URL[use]!;
  try { const u = new URL(/^https?:/.test(url) ? url : `http://${url}`); return `${u.origin}${u.pathname === "/" ? "/v1" : u.pathname.replace(/\/$/, "")}`; } catch { throw new Say(`"${url}" is not an address.`); }
}
const isLocal = (a: Args) => !a.use && isModel(a.model);
async function embedder(a: Args, note: (s: string) => void): Promise<{ e: Embedder; shared: number }> {
  const c = settings(), use = a.use ?? (isLocal(a) ? "local" : c.embed?.use ?? "local"), model = a.model ?? (a.use && a.use !== c.embed?.use ? undefined : c.embed?.model), url = a.url ?? (a.use && a.use !== c.embed?.use ? undefined : c.embed?.url);
  let e: Embedder, chosen = "";
  if (use === "local") {
    if (!localReady()) throw new Say("Embeddings are not installed yet. The model works on this computer and is free.", "gllmolfar add embed");
    const now = inUse(), key = a.model ?? (isModel(now) ? now : MODEL_KEYS.find((k) => onDisk(k) === "yes") ?? "gemma"); if (!isModel(key)) throw new Say(`There is no model "${key}" on this computer. The names are ${MODEL_KEYS.join(", ")}.`, "gllmolfar models");
    chosen = key; e = localEmbedder(key, (p) => { if (p.status === "progress" && p.total && p.total > 50e6) note(`Getting the model, ${Math.round(p.loaded! / 1e6)} of ${Math.round(p.total / 1e6)} MB`); });
  } else {
    const base = baseOf(use, url), key = use === "openrouter" ? await openrouterKey() : undefined;
    let name = model;
    if (!name && use === "openrouter") throw new Say("Which model? OpenRouter has several, each with its own price.", "gllmolfar embed --use openrouter --model NAME");
    if (!name) { const all = await models(base); name = all.find((m) => /embeddinggemma/i.test(m)) ?? all.find((m) => /embed/i.test(m)); if (!name) throw new Say("No embedding model was found there.", use === "ollama" ? "ollama pull embeddinggemma" : "load an embedding model in LM Studio"); }
    e = new HttpEmbedder(name, base, key);
  }
  if (a.use) saveConfig({ ...c, embed: { use, ...(use === "local" ? { model: chosen } : { model: e.model, ...(url ? { url } : {}) }) } });
  return { e, shared: isModel(chosen) ? MODELS[chosen].shared : 1 };
}

/** How much of a page is read: its opening and two sections, or with --deep every section in larger pieces. */
const QUICK = { chars: 800, parts: 3 }, DEEP = { chars: 2000, parts: 16 };
/** Reads the pages of a crawl with the model, unless an earlier crawl of the site already read the same text. */
export async function embedCrawl(m: Meta, a: Args, force = false): Promise<void> {
  const have = readVectors(m.id); if (have && readTopics(m.id) && !force) return;
  const pages = readPages(m.id, true).filter((p) => p.status === 200 && p.isHtml && !p.challenge && p.indexable && (p.wordCount >= 10 || p.title));
  if (!pages.length) throw new Say("This crawl has no pages with text to read.");
  const live = new Live(), tty = !!process.stdout.isTTY && !a.quiet && !a.json; let note = "Getting ready";
  const { e, shared } = await embedder(a, (s) => { note = s; if (tty) live.draw(["", `  ${note}`]); });
  const how = a.deep ? DEEP : QUICK, tpl = learnTemplate(pages), t0 = Date.now(), tag = `${e.model}${e.form && e.form !== "gemma" ? `|${e.form}` : ""}|${how.chars}x${how.parts}`;
  const jobs = pages.map((p) => { const s = documentSections(p, how.chars, how.parts, tpl); return { url: p.url, parts: s, key: createHash("sha1").update(tag).update(s.map((x) => `${x.weight}${x.prompt}`).join("\0")).digest("base64url").slice(0, 16) }; });
  // the same words give the same vector: pages that did not change since an earlier crawl are not read again
  const known = new Map<string, Float32Array>(), want = new Set(jobs.map((j) => j.key)); let looked = 0;
  // every crawl keeps the vectors it took over, so the newest few have all there is
  for (const x of metas()) if (x.site === m.site && looked < 5 && want.size) { const v = readVectors(x.id, tag); if (!v) continue; looked++; v.keys.forEach((k, i) => { if (want.delete(k)) known.set(k, v.vecs[i]!); }); }
  const vec = new Map<string, Float32Array>(); for (const j of jobs) { const v = known.get(j.key); if (v) vec.set(j.url, v); }
  const todo = jobs.filter((j) => !vec.has(j.url)), all = todo.reduce((t, j) => t + j.parts.length, 0), reused = vec.size;
  let done = 0, stop = false; const halt = () => { if (stop) process.exit(130); stop = true; }; process.on("SIGINT", halt); process.on("SIGTERM", halt);
  const beat = (at: number) => writeRun({ pid: process.pid, id: m.id, site: m.site, state: "embedding", pages: vec.size, total: jobs.length, left: done ? ((all - done) * (Date.now() - t0)) / 1000 / done : null, at });
  const draw = () => { const left = done ? ((all - done) * (Date.now() - t0)) / 1000 / done : null; if (tty) live.draw(["", `  ${bar(jobs.length ? vec.size / jobs.length : 1, 60)}  ${num(vec.size)} ${dim("of")} ${num(jobs.length)}`, `  ${done ? `reading what each page says · ${left === null || left < 1 ? "" : `about ${span(left)} left · `}${(done / ((Date.now() - t0) / 1000)).toFixed(1)} texts/s` : note}`]); };
  const save = () => saveVectors(m.id, { model: tag, ids: jobs.filter((j) => vec.has(j.url)).map((j) => j.url), keys: jobs.filter((j) => vec.has(j.url)).map((j) => j.key), vecs: jobs.filter((j) => vec.has(j.url)).map((j) => vec.get(j.url)!) });
  try {
    // texts of a length together: a batch costs as much as its longest text, so mixed ones waste most of the work
    const line: Array<{ j: number; s: Section; i: number }> = todo.flatMap((j, n) => j.parts.map((s, i) => ({ j: n, s, i }))), got = todo.map((j) => new Array<Float32Array | undefined>(j.parts.length).fill(undefined)) // filled: every() steps over holes;
    // chunks of a few hundred pages, so what is read is saved as it goes
    let last = Date.now(), beatAt = 0;
    for (let from = 0; from < line.length && !stop;) {
      let to = Math.min(line.length, from + 512); while (to < line.length && line[to]!.j === line[to - 1]!.j) to++;
      const part = line.slice(from, to).sort((x, y) => x.s.prompt.length - y.s.prompt.length);
      for (let i = 0; i < part.length && !stop; i += e.batch) {
        const b = part.slice(i, i + e.batch), v = await e.embed(b.map((x) => x.s.prompt));
        b.forEach((x, k) => { const g = got[x.j]!; g[x.i] = v[k]!; if (g.every(Boolean) && !vec.has(todo[x.j]!.url)) vec.set(todo[x.j]!.url, poolVectors(g as Float32Array[], todo[x.j]!.parts.map((s) => s.weight))); });
        done += b.length; draw();
        if (Date.now() - beatAt > 1000) { beatAt = Date.now(); beat(beatAt); }
        await new Promise((r) => setImmediate(r));
      }
      from = to; if (Date.now() - last > 60_000) { last = Date.now(); save(); }
    }
    save();
    if (stop) { live.end(); throw new Say(`Stopped at ${num(vec.size)} of ${num(jobs.length)} pages. The same command goes on from here.`, undefined, 130); }
    if (tty) live.draw(["", `  Grouping ${plural(vec.size, "page")} by what they say`]);
    const by = new Map(pages.map((p) => [p.url, p]));
    const read = jobs.filter((j) => vec.has(j.url)), scaled = sameScale(read.map((j) => vec.get(j.url)!), shared);
    saveTopics(m.id, analyze(read.map((j, i) => { const p = by.get(j.url)!; return { id: p.url, vec: scaled[i]!, title: p.title, h1: p.h1[0] ?? "", inlinks: p.inlinks, linkScore: p.linkScore, indexable: p.indexable, canonical: p.canonical, lang: p.lang, hreflang: p.hreflang.map((h) => [h.lang, h.href] as [string, string]), outlinks: p.internalOutlinks }; }), { stage: "final" }));
    if (tty) live.draw(["", `  ${green("Read")} ${plural(jobs.length, "page")} in ${span((Date.now() - t0) / 1000)}${reused ? dim(`, ${num(reused)} unchanged since an earlier crawl`) : ""}`]);
  } finally { live.end(); endRun(m.id); process.off("SIGINT", halt); process.off("SIGTERM", halt); await e.dispose?.(); }
}
