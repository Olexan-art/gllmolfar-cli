/** Which model reads the pages: the list, the change of it, and a test of several on the person's own site. */
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { Embedder } from "../embed/embedder.js";
import { defaultModel, isModel, MODEL_KEYS, MODELS, type ModelInfo, type ModelKey } from "../embed/models.js";
import { bareHeading, pagePassages, type PageLike } from "../embed/text.js";
import { totalmem } from "node:os";
import { bar, blue, choose, dim, green, interactive, link, Live, num, padL, padR, plural, span, yellow } from "./term.js";
import { at, config, pickCrawl, readPages, saveConfig, Say } from "./store.js";
import { installModel, localEmbedder, settings } from "./parts.js";
import { baseOf, openrouterKey } from "./embed.js";
import { HttpEmbedder } from "../embed/embedder.js";
import type { Args } from "./args.js";

const folder = (m: ModelInfo) => at("models", ...m.id.split("/"));
/** "yes", "old" when a former release of the program put another revision there, or "no". */
export function onDisk(k: ModelKey): "yes" | "old" | "no" {
  const m = MODELS[k]; if (existsSync(at("models", ...m.id.split("/"), m.revision, "onnx"))) return "yes";
  return existsSync(folder(m)) ? "old" : "no";
}
/** Files of revisions this release does not use. */
export function dropOld(k: ModelKey) {
  const d = folder(MODELS[k]); if (!existsSync(d)) return;
  for (const f of readdirSync(d)) if (f !== MODELS[k].revision) rmSync(at("models", ...MODELS[k].id.split("/"), f), { recursive: true, force: true });
}
/** The model in use, "gemma" or "ollama:nomic-embed-text". */
export function inUse(): string {
  const e = config()?.embed; if (!e || e.use === "local") return isModel(e?.model) ? e.model : MODEL_KEYS.find((k) => onDisk(k) === "yes") ?? defaultModel(totalmem());
  return e.model ? `${e.use}:${e.model}` : e.use;
}

const TEST = () => at("models-test.json");
export interface Row { model: string; found: number; top5: number; asked: number; perSecond: number; langs: Record<string, [found: number, asked: number]> }
export interface Test { at: string; site: string; crawl: number; rows: Row[]; verdict: { model: string; why: "better" | "faster" | "keep" } }
const lastTest = (): Test | null => { try { return JSON.parse(readFileSync(TEST(), "utf8")); } catch { return null; } };

/** The question at the first installation. */
export async function askModel(): Promise<ModelKey> {
  const first = defaultModel(totalmem()), keys = [first, ...MODEL_KEYS.filter((k) => k !== first)];
  const i = await choose(keys.map((k) => ({ name: MODELS[k].name, note: `${padL(MODELS[k].mb, 3)} MB  ${MODELS[k].note}` })), ["", dim("  Which model reads the pages?  (they all work on this computer, free)"), dim("  Not sure? Take the first. Later \"gllmolfar models test\" compares them on your site."), ""]);
  return keys[i]!;
}

export function list(json: boolean): number {
  const use = inUse(), t = lastTest(), rows = MODEL_KEYS.map((k) => ({ ...MODELS[k], disk: onDisk(k), use: use === k }));
  if (json) { process.stdout.write(JSON.stringify({ use, models: rows.map(({ key, name, id, revision, mb, note, disk, use: u }) => ({ model: key, name, id, revision, mb, note, installed: disk === "yes", update: disk === "old", in_use: u })), test: t }) + "\n"); return 0; }
  const out = ["", `  ${dim(padR("", 11) + padR("model", 22) + "download")}`];
  for (const r of rows) out.push(`  ${r.use ? blue(padR(r.key, 10)) : padR(r.key, 10)} ${padR(r.name, 21)} ${padL(r.mb, 5)} MB  ${r.use && r.disk === "yes" ? green(padR("in use", 11)) : r.disk === "old" ? yellow(padR("update", 11)) : r.disk === "yes" ? padR("installed", 11) : padR("", 11)} ${dim(r.note)}`);
  if (!isModel(use)) out.push(`  ${blue(padR(use, 32))} ${padL("", 8)}  ${green("in use")}`);
  if (t) out.push("", `  Last test, ${t.site}, ${t.at.slice(0, 10)}: ${t.rows.map((r) => `${r.model} ${Math.round((100 * r.found) / r.asked)}%`).join(", ")}`);
  out.push("", `  Next: ${link("gllmolfar models test")} ${dim("compares them on your site")}`, `        ${link("gllmolfar models use NAME")} ${dim("a name from this list, or ollama:NAME, lmstudio:NAME")}`, "");
  process.stdout.write(out.join("\n")); return 0;
}

function served(spec: string): { use: string; model: string } {
  const i = spec.indexOf(":"), use = spec.slice(0, i), model = spec.slice(i + 1);
  if (i < 1 || !model || use === "local") throw new Say(`There is no model "${spec}". The names are ${MODEL_KEYS.join(", ")}, or ollama:NAME, lmstudio:NAME, openrouter:NAME.`, "gllmolfar models");
  baseOf(use); return { use, model };
}
async function open(spec: string, url?: string): Promise<Embedder> {
  if (isModel(spec)) return localEmbedder(spec);
  const s = served(spec); return new HttpEmbedder(s.model, baseOf(s.use, url), s.use === "openrouter" ? await openrouterKey() : undefined);
}
export async function use(spec: string | undefined, a: Args): Promise<number> {
  if (!spec) { if (!interactive()) throw new Say("Which model?", "gllmolfar models"); spec = await askModel(); }
  if (isModel(spec)) { if (!(await installModel(spec))) return 1; saveConfig({ ...settings(), embed: { use: "local", model: spec } }); dropOld(spec); }
  else {
    const e = await open(spec, a.url); try { await e.embed(["ready"]); } catch (x) { throw new Say((x as Error).message); }
    saveConfig({ ...settings(), embed: { ...served(spec), ...(a.url ? { url: a.url } : {}) } });
  }
  process.stdout.write(`\n  ${green("Done.")} ${isModel(spec) ? MODELS[spec].name : spec} reads the pages from now on.\n  ${dim("Topics of saved crawls stay as they are until you read a crawl again:")} ${link("gllmolfar embed")}\n`); return 0;
}
export function removeModel(k: string | undefined): number {
  if (!isModel(k)) throw new Say(`Which model? The names are ${MODEL_KEYS.join(", ")}.`, "gllmolfar models");
  if (inUse() === k) throw new Say(`${MODELS[k].name} is in use.`, `gllmolfar models use ${MODEL_KEYS.find((x) => x !== k)}`);
  if (onDisk(k) === "no") throw new Say(`${MODELS[k].name} is not on this computer.`);
  rmSync(folder(MODELS[k]), { recursive: true, force: true }); process.stdout.write(`  ${green("Removed")} ${MODELS[k].name}, ${MODELS[k].mb} MB.\n`); return 0;
}

export interface Item { lang: string; ask: string; text: string }
/** Headings and the text under them, one of a page: a good model finds the text by its heading. Languages in turn, spread over the site. */
export function questions(pages: Array<PageLike & { lang?: string | null }>, max: number): Item[] {
  const seen = new Map<string, number>(), cands = pages.map((p) => pagePassages(p, 700, 0).passages.flatMap((x) => {
    const h = (x.heading ?? "").replace(/\s+/g, " ").trim(); if (!h || h.split(" ").length < 2 || !x.text.startsWith(h)) return [];
    const text = x.text.slice(h.length).trim(); return text.length < 200 ? [] : [{ h, text }];
  }));
  for (const c of cands) for (const h of new Set(c.map((x) => bareHeading(x.h)))) seen.set(h, (seen.get(h) ?? 0) + 1);
  const by = new Map<string, Item[]>();
  pages.forEach((p, i) => {
    // a heading of the template stands on many pages and asks nothing; without one of its own the page is asked by its title
    const own = cands[i]!.filter((x) => seen.get(bareHeading(x.h)) === 1), c = own[Math.floor(own.length / 2)], lang = (p.lang || "?").slice(0, 2).toLowerCase();
    const body = (p.bodyText ?? "").replace(/\s+/g, " ").trim(), title = (p.title ?? "").trim();
    const it = c ? { lang, ask: c.h.replace(/^\d{1,2}[.)]?\s+/, ""), text: c.text } : title.split(" ").length > 2 && body.length > 1200 ? { lang, ask: title, text: body.slice(500, 1200) } : null;
    if (it) (by.get(lang) ?? by.set(lang, []).get(lang)!).push(it);
  });
  const langs = [...by.values()].filter((l) => l.length >= 10).sort((a, b) => a.length - b.length), out: Item[] = [];
  langs.forEach((l, i) => { const n = Math.min(l.length, Math.floor((max - out.length) / (langs.length - i))); for (let k = 0; k < n; k++) out.push(l[Math.floor((k * l.length) / n)]!); });
  return out;
}
/** Where each question's own text came among the texts of its language, 1 is first. */
export function ranks(items: Item[], q: Float32Array[], d: Float32Array[]): number[] {
  const dot = (a: Float32Array, b: Float32Array) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i]! * b[i]!; return s; };
  return items.map((it, i) => { const own = dot(q[i]!, d[i]!); let r = 1; items.forEach((x, j) => { if (j !== i && x.lang === it.lang && dot(q[i]!, d[j]!) > own) r++; }); return r; });
}
/** Is `a` surely better than `b`? Only the questions they answered differently tell; a few more of them is luck. */
export function surely(a: number[], b: number[]): boolean {
  let win = 0, lose = 0; a.forEach((r, i) => { if (r === 1 && b[i] !== 1) win++; else if (r !== 1 && b[i] === 1) lose++; });
  return win - lose > 2 * Math.sqrt(win + lose);
}
/** The advice: a model that is surely better than the one in use; else one that is as good and much faster; else no change. */
export function verdict(rows: Row[], got: Map<string, number[]>, now: string): Test["verdict"] {
  const cur = rows.find((r) => r.model === now) ?? rows[0]!, g = got.get(cur.model)!, rest = rows.filter((r) => r !== cur);
  const better = rest.filter((r) => surely(got.get(r.model)!, g)).sort((a, b) => b.found - a.found)[0]; if (better) return { model: better.model, why: "better" };
  const fast = rest.filter((r) => r.perSecond > 1.5 * cur.perSecond && r.found >= cur.found - 0.02 * cur.asked).sort((a, b) => b.perSecond - a.perSecond)[0];
  return fast ? { model: fast.model, why: "faster" } : { model: cur.model, why: "keep" };
}

export async function test(names: string[], a: Args): Promise<number> {
  const m = pickCrawl(a), specs = [...new Set(names.length ? names : MODEL_KEYS)]; for (const s of specs) if (!isModel(s)) served(s);
  const items = questions(readPages(m.id, true).filter((p) => p.status === 200 && p.isHtml && !p.challenge && p.indexable), 150);
  if (items.length < 20) throw new Say(`${m.site} has too few pages with enough text for a fair test: ${items.length} of the 20 needed.`, "gllmolfar crawl another site, then models test --site");
  const miss = specs.filter(isModel).filter((k) => onDisk(k) !== "yes"), mb = miss.reduce((t, k) => t + MODELS[k].mb, 0);
  const say = (s: string) => { if (!a.json && !a.quiet) process.stdout.write(s); };
  say(`\n  The test: ${plural(items.length, "heading")} of ${m.site}, each must find its own text.\n`);
  if (miss.length && !names.length && !a.yes) {
    if (!interactive()) throw new Say(`${plural(miss.length, "model is", "models are")} not on this computer yet, ${mb} MB to download.`, "gllmolfar models test --yes");
    const go = await choose([{ name: "Download and compare all", note: `${mb} MB, they can be removed after` }, { name: "Not now", note: "" }], [""]); if (go) return 0;
  }
  for (const k of miss) if (!(await installModel(k, a.quiet || a.json))) return 1;
  const live = new Live(), tty = !!process.stdout.isTTY && !a.json && !a.quiet, w = Math.max(...specs.map((s) => s.length)) + 2, rows: Row[] = [], got = new Map<string, number[]>();
  const line = (r: Row) => `  ${padR(r.model, w)}${bar(r.found / r.asked, 30)}  ${padL(Math.round((100 * r.found) / r.asked), 3)}%  ${padL(Math.round((100 * r.top5) / r.asked), 5)}%  ${padL(r.perSecond.toFixed(1), 7)}`;
  const head = `  ${dim(`${padR("model", w)}${padR("found first", 32)}      in top 5  texts/s`)}`;
  for (const s of specs) {
    const e = await open(s, a.url), texts = [...items.map((x) => `title: none | text: ${x.text}`), ...items.map((x) => `task: search result | query: ${x.ask}`)];
    // the first texts pay for starting the model, so the clock starts after them
    await e.embed(texts.slice(0, e.batch)); const order = texts.map((_, i) => i).sort((x, y) => texts[x]!.length - texts[y]!.length), vec: Float32Array[] = new Array(texts.length); let docs = 0; const t0 = Date.now(); let docMs = 0;
    for (let i = 0; i < order.length; i += e.batch) {
      const part = order.slice(i, i + e.batch), t = Date.now(), v = await e.embed(part.map((x) => texts[x]!)); part.forEach((x, k) => { vec[x] = v[k]!; });
      const d = part.filter((x) => x < items.length).length; if (d === part.length) { docs += d; docMs += Date.now() - t; }
      const share = Math.min(1, (i + e.batch) / order.length); if (tty) live.draw(["", head, ...rows.map(line), `  ${padR(s, w)}${dim(`reading, ${Math.round(share * 100)}%${share > 0.1 ? `, about ${span(((Date.now() - t0) / 1000) * (1 / share - 1))} left` : ""}`)}`]);
      await new Promise((r) => setImmediate(r));
    }
    await e.dispose?.();
    const r = ranks(items, vec.slice(items.length), vec.slice(0, items.length)), langs: Row["langs"] = {}; got.set(s, r);
    r.forEach((x, i) => { const l = (langs[items[i]!.lang] ??= [0, 0]); l[1]++; if (x === 1) l[0]++; });
    rows.push({ model: s, found: r.filter((x) => x === 1).length, top5: r.filter((x) => x <= 5).length, asked: r.length, perSecond: +(docs / Math.max(0.001, docMs / 1000)).toFixed(2), langs });
  }
  const now = inUse(), t: Test = { at: new Date().toISOString(), site: m.site, crawl: m.id, rows, verdict: verdict(rows, got, now) }; writeFileSync(TEST(), JSON.stringify(t));
  if (a.json) { process.stdout.write(JSON.stringify({ ...t, in_use: now }) + "\n"); return 0; }
  const out = ["", head, ...rows.map(line)]; if (tty) { live.draw(out); live.end(); } else process.stdout.write(out.join("\n") + "\n");
  const ls = Object.keys(rows[0]!.langs);
  if (ls.length > 1) process.stdout.write(`\n  ${dim(padR("by language", w + 2) + ls.map((l) => padL(l, 7)).join(""))}\n${rows.map((r) => `  ${padR(r.model, w + 2)}${ls.map((l) => padL(`${Math.round((100 * r.langs[l]![0]) / r.langs[l]![1])}%`, 7)).join("")}`).join("\n")}\n`);
  const v = t.verdict, cur = rows.find((r) => r.model === now) ?? rows[0]!, top = rows.find((r) => r.model === v.model)!;
  process.stdout.write(`\n  ${v.why === "better" ? `${green(v.model)} finds more on this site than ${cur.model}.` : v.why === "faster" ? `${green(v.model)} finds as much on this site as ${cur.model} and is ${(top.perSecond / cur.perSecond).toFixed(1)} times faster.` : rows.length > 1 ? `Keep ${green(v.model)}: no other is surely better here, small differences are luck.` : `${v.model} found ${num(cur.found)} of ${num(cur.asked)}.`}\n${v.model === now ? "" : `  Next: ${link(`gllmolfar models use ${v.model}`)}\n`}`);
  return 0;
}
export async function models(a: Args): Promise<number> {
  const [what, ...rest] = a.rest;
  if (!what) return list(a.json); if (what === "use") return use(rest[0], a); if (what === "test") return test(rest, a); if (what === "remove") return removeModel(rest[0]);
  throw new Say(`models takes use, test or remove, not "${what}".`, "gllmolfar models");
}
