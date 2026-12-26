/** What is kept on disk: settings, saved crawls, and the note a running crawl leaves for the other commands. */
import { appendFileSync, chmodSync, closeSync, copyFileSync, existsSync, fstatSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, renameSync, rmSync, statSync, writeFileSync, writeSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { pack, unpack } from "@hromada/recpack";
import type { PageRecord } from "../crawl/record.js";
import type { CrawlSummary } from "../crawl/crawl.js";
import type { Analysis } from "../topics/analyze.js";

export class Say extends Error {
  /** An error with a sentence for the person; anything else is a bug and shows its stack with --debug. */
  constructor(message: string, readonly next?: string, readonly exit = 1) { super(message); }
}

export function home(): string {
  const e = process.env, h = homedir();
  return e.GLLMOLFAR_HOME || (process.platform === "win32" ? join(e.LOCALAPPDATA || join(h, "AppData", "Local"), "gllmolfar-cli")
    : process.platform === "darwin" ? join(h, "Library", "Application Support", "gllmolfar-cli") : join(e.XDG_DATA_HOME || join(h, ".local", "share"), "gllmolfar"));
}
export const at = (...p: string[]) => join(home(), ...p);
const dir = (p: string) => { mkdirSync(p, { recursive: true }); return p; };
/** Written beside and renamed over, so a power cut leaves the old file or the new one, never half of one. */
export function writeSafe(path: string, data: string | Uint8Array, mode = 0o644) { const tmp = `${path}.${process.pid}.tmp`; writeFileSync(tmp, data, { mode }); renameSync(tmp, path); }

export type Part = "rank" | "embed" | "agent";
export interface Config {
  parts: Record<Part, boolean>;
  embed?: { use: string; model?: string; url?: string };
  explain?: { use: string; model?: string; url?: string };
  keys?: Record<string, string>;
}
export function config(): Config | null {
  try { const c = JSON.parse(readFileSync(at("config.json"), "utf8")); return { ...c, parts: { rank: true, embed: false, agent: false, ...c.parts } }; } catch { return null; }
}
export function saveConfig(c: Config) { dir(home()); writeSafe(at("config.json"), JSON.stringify(c, null, 2), 0o600); try { chmodSync(at("config.json"), 0o600); } catch { /* Windows */ } }

/** What a crawl was asked for. The same request goes on with an interrupted crawl. */
export interface Asked { url: string; mode: string; smart: boolean; max: number; include: string[]; exclude: string[]; depth: number; subdomains?: boolean; }
export interface Meta {
  id: number; site: string; asked: Asked; startedAt: string; finishedAt?: string;
  state: "running" | "stopped" | "done";
  pages: number; broken: number;
  /** Seconds of reading, all parts of an interrupted crawl together. */
  spent: number;
  summary?: CrawlSummary;
  version: string;
}

/** What is saved of a page. The reports here read less (readPages); the rest is for GLLmolfar Desktop, which opens the file. Raw structured data is not kept. */
export function slim(r: PageRecord): PageRecord {
  const keepHeaders: Record<string, string> = {};
  for (const k of ["retry-after", "cache-control", "content-type", "x-robots-tag", "last-modified", "content-encoding", "strict-transport-security", "x-content-type-options", "x-frame-options", "referrer-policy", "cf-cache-status", "x-vercel-cache"]) if (r.headers?.[k]) keepHeaders[k] = r.headers[k]!;
  return { ...r, jsonLd: [], markup: undefined, headers: keepHeaders, imageCount: r.imageCount ?? r.images.length, externalOutlinkCount: r.externalOutlinks.length, externalOutlinks: r.externalOutlinks.slice(0, 200) };
}
/** What a page still needs in memory once it is saved. */
export function lean(r: PageRecord) { r.links = []; r.images = []; r.internalOutlinks = []; r.externalOutlinks = []; r.jsonLd = []; r.bodyText = ""; delete r.markup; delete r.a11y; delete r.trust; delete r.textSig; }

/*
 * One crawl is one file: eight letters, then blocks of a length, a codec and the packed bytes (recpack). The first
 * block is the crawl's own facts, the rest are pages, 50 at a time. A block is added as the crawl goes, so what was
 * read before a power cut is on disk; a block cut short at the end is left out when the file is read.
 */
const MAGIC = Buffer.from("GLLCRAWL"), BLOCK = 50;
function block(rows: unknown[]): Buffer { const p = pack(rows), h = Buffer.alloc(5); h.writeUInt32LE(p.bytes.length, 0); h[4] = p.codec; return Buffer.concat([h, p.bytes]); }
function* blocks(path: string): Generator<unknown[]> {
  const fd = openSync(path, "r");
  try {
    const magic = Buffer.alloc(8); readSync(fd, magic, 0, 8, 0);
    if (!magic.equals(MAGIC)) throw new Say(`${path} is not a saved crawl`);
    const total = statSync(path).size, h = Buffer.alloc(5);
    for (let p = 8; p + 5 <= total;) {
      readSync(fd, h, 0, 5, p); const n = h.readUInt32LE(0); p += 5;
      if (p + n > total) return;
      const b = Buffer.alloc(n); readSync(fd, b, 0, n, p); p += n;
      yield unpack({ codec: h[4]!, bytes: b }) as unknown[];
    }
  } finally { closeSync(fd); }
}
const file = (id: number, ext = "recpack") => at("crawls", `${id}.${ext}`);

/** A crawl being written. */
export class Writer {
  private buf: PageRecord[] = [];
  constructor(readonly meta: Meta, fresh: boolean) {
    dir(at("crawls"));
    if (fresh) writeFileSync(file(meta.id), Buffer.concat([MAGIC, block([meta])]));
    this.saveMeta();
  }
  saveMeta() { writeSafe(file(this.meta.id, "json"), JSON.stringify(this.meta)); }
  add(r: PageRecord) { this.buf.push(slim(r)); lean(r); if (this.buf.length >= BLOCK) this.flush(); }
  flush() { if (!this.buf.length) return; appendFileSync(file(this.meta.id), block(this.buf)); this.buf = []; this.saveMeta(); }
  /** The file again, now that links, depth and weight are known. A page asked twice keeps its last answer. */
  finish(pages: PageRecord[]) {
    this.flush();
    const now = new Map(pages.map((p) => [p.url, p])), left = new Map<string, number>();
    const all = () => { const it = blocks(file(this.meta.id)); it.next(); return it; };
    for (const b of all()) for (const r of b as PageRecord[]) left.set(r.url, (left.get(r.url) ?? 0) + 1);
    const tmp = file(this.meta.id, "tmp"), fd = openSync(tmp, "w");
    try {
      writeSync(fd, MAGIC); writeSync(fd, block([this.meta]));
      let out: PageRecord[] = [];
      for (const b of all()) for (const r of b as PageRecord[]) {
        const n = left.get(r.url)! - 1; left.set(r.url, n);
        const p = now.get(r.url); if (n || !p) continue;
        out.push({ ...r, inlinks: p.inlinks, uniqueInlinks: p.uniqueInlinks, depth: p.depth, linkScore: p.linkScore, pagerank: p.pagerank, inSitemap: p.inSitemap, arm: p.arm, problem: p.problem });
        if (out.length >= BLOCK) { writeSync(fd, block(out)); out = []; }
      }
      if (out.length) writeSync(fd, block(out));
    } finally { closeSync(fd); }
    renameSync(tmp, file(this.meta.id));
    this.saveMeta();
  }
}

export function metas(): Meta[] {
  let names: string[] = []; try { names = readdirSync(at("crawls")); } catch { return []; }
  const out: Meta[] = [];
  for (const n of names) if (/^\d+\.json$/.test(n)) try { out.push(JSON.parse(readFileSync(at("crawls", n), "utf8"))); } catch { /* being written */ }
  return out.sort((a, b) => b.id - a.id);
}
export const nextId = () => (metas()[0]?.id ?? 0) + 1;
/** The pages of a crawl. Their texts are most of the memory and only the model reads them, so they come when asked for. */
export function readPages(id: number, texts = false): PageRecord[] {
  const it = blocks(file(id)); it.next();
  const m = new Map<string, PageRecord>(), one = new Map<string, string>();
  // the same address is linked from many pages: it is held once
  const same = (l: string[]) => l.map((s) => one.get(s) ?? (one.set(s, s), s));
  for (const b of it) for (const r of b as PageRecord[]) { if (!texts) r.bodyText = ""; r.links = []; r.images = []; delete r.a11y; delete r.trust; delete r.textSig; r.internalOutlinks = same(r.internalOutlinks ?? []); m.set(r.url, r); }
  return [...m.values()];
}
export const sizeOf = (id: number) => { try { return statSync(file(id)).size; } catch { return 0; } };
export const crawlFile = (id: number) => file(id);
export function removeCrawl(id: number) { for (const e of ["recpack", "json", "vec", "topics.json", "headings.json"]) rmSync(file(id, e), { force: true }); }

/** The crawl a report is about: the one named, or the newest that has pages. */
export function pickCrawl(o: { id?: string; site?: string }): Meta {
  const all = metas();
  if (o.id !== undefined) { const m = all.find((x) => x.id === Number(o.id)); if (!m) throw new Say(`There is no saved crawl ${o.id}.`, "gllmolfar crawls"); return m; }
  const site = o.site?.replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/.*$/, "").toLowerCase();
  const fit = all.filter((m) => m.pages > 0 && (!site || m.site === site));
  const m = fit.find((x) => x.state === "done") ?? fit.find((x) => x.state === "stopped") ?? fit[0];
  if (!m) throw new Say(site ? `There is no saved crawl of ${site}.` : "There is no saved crawl yet.", `gllmolfar crawl https://${site ?? "your-site.com"}`);
  return m;
}
/** The finished crawl of the same site before this one. */
export const previous = (m: Meta) => metas().find((x) => x.id < m.id && x.site === m.site && x.state === "done");

/** A crawl file brought from another computer. */
export function importCrawl(path: string): Meta {
  if (!existsSync(path)) throw new Say(`There is no file ${path}.`);
  let first: Meta | undefined; try { first = (blocks(path).next().value as Meta[] | undefined)?.[0]; } catch (e) { if (e instanceof Say) throw e; }
  if (!first?.site || !first.asked) throw new Say(`${path} is not a saved crawl.`);
  const meta: Meta = { ...first, id: nextId(), state: first.state === "running" ? "stopped" : first.state };
  dir(at("crawls")); copyFileSync(path, file(meta.id));
  const pages = readPages(meta.id); meta.pages = pages.length;
  writeSafe(file(meta.id, "json"), JSON.stringify(meta));
  return meta;
}

/** Vectors of a crawl's pages: a line of JSON (model, width, addresses), then the numbers. */
export interface Vectors { model: string; ids: string[]; keys: string[]; vecs: Float32Array[] }
export function saveVectors(id: number, v: Vectors) {
  const dim = v.vecs[0]?.length ?? 0, head = Buffer.from(JSON.stringify({ model: v.model, dim, ids: v.ids, keys: v.keys })), n = Buffer.alloc(4); n.writeUInt32LE(head.length, 0);
  writeSafe(file(id, "vec"), Buffer.concat([n, head, ...v.vecs.map((x) => Buffer.from(x.buffer, x.byteOffset, x.byteLength))]));
}
/** Null when there are none, they are of another model than `model`, or the file is damaged: then they are counted again. */
export function readVectors(id: number, model?: string): Vectors | null {
  let fd: number; try { fd = openSync(file(id, "vec"), "r"); } catch { return null; }
  try {
    const size = fstatSync(fd).size, n = Buffer.alloc(4); if (readSync(fd, n, 0, 4, 0) !== 4) return null;
    const len = n.readUInt32LE(0); if (4 + len > size) return null;
    const head = Buffer.alloc(len); readSync(fd, head, 0, len, 4);
    const h = JSON.parse(head.toString("utf8")); if (model !== undefined && h.model !== model) return null;
    if (!Array.isArray(h.ids) || !Number.isInteger(h.dim) || size !== 4 + len + h.ids.length * h.dim * 4) return null;
    const data = new Float32Array(h.ids.length * h.dim), raw = new Uint8Array(data.buffer);
    for (let p = 0; p < raw.length;) { const got = readSync(fd, raw, p, raw.length - p, 4 + len + p); if (!got) return null; p += got; }
    return { model: h.model, ids: h.ids, keys: h.keys ?? [], vecs: h.ids.map((_: string, i: number) => data.subarray(i * h.dim, (i + 1) * h.dim)) };
  } catch { return null; } finally { closeSync(fd); }
}
export const saveTopics = (id: number, a: Analysis) => writeSafe(file(id, "topics.json"), JSON.stringify(a));
export function readTopics(id: number): Analysis | null { try { return JSON.parse(readFileSync(file(id, "topics.json"), "utf8")); } catch { return null; } }

/** How well the title, H1 and description of each page say what its text says: the closeness of their vectors. */
export interface Headings { model: string; fit: Record<string, number> }
export const saveHeadings = (id: number, h: Headings) => writeSafe(file(id, "headings.json"), JSON.stringify(h));
export function readHeadings(id: number): Headings | null { try { const h = JSON.parse(readFileSync(file(id, "headings.json"), "utf8")); return h?.fit ? h : null; } catch { return null; } }

/** What a running crawl says about itself, for `status`, and how it hears `pause`, `resume` and `stop`. */
export interface Run { pid: number; id: number; site: string; state: "crawling" | "paused" | "finishing" | "embedding"; pages: number; total: number; left: number | null; at: number }
const runFile = (id: number) => at("run", `${id}.json`), ctlFile = (id: number) => at("run", `${id}.ctl`);
export function writeRun(r: Run) { dir(at("run")); writeSafe(runFile(r.id), JSON.stringify(r)); }
export function endRun(id: number) { rmSync(runFile(id), { force: true }); rmSync(ctlFile(id), { force: true }); }
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === "EPERM"; } };
export function runs(): Run[] {
  let names: string[] = []; try { names = readdirSync(at("run")); } catch { return []; }
  const out: Run[] = [];
  for (const n of names) if (/^\d+\.json$/.test(n)) try {
    const r: Run = JSON.parse(readFileSync(at("run", n), "utf8"));
    // a note older than a minute is of a process that is gone, whoever has its number now
    if (alive(r.pid) && Date.now() - r.at < 60_000) out.push(r); else endRun(r.id);
  } catch { /* being written */ }
  return out.sort((a, b) => b.id - a.id);
}
export function tell(id: number, word: "pause" | "resume" | "stop") { dir(at("run")); writeSafe(ctlFile(id), word); }
export function hear(id: number): string | null { try { const w = readFileSync(ctlFile(id), "utf8"); rmSync(ctlFile(id), { force: true }); return w.trim(); } catch { return null; } }
