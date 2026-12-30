/** The tasks of a site: what the crawl found, who works on it, what was shipped, and what a second reading proved. */
import { mkdirSync, readFileSync, statSync } from "node:fs";
import { crawlSite } from "../crawl/crawl.js";
import { ParsePool } from "../crawl/parsePool.js";
import type { PageRecord } from "../crawl/record.js";
import { siteHost } from "../crawl/lib/sameSite.js";
import { atLimit, BROKEN, CHECKS, checkOf, findAll, isBroken, sectioner, unchecked } from "./checks.js";
import { leftOut } from "./reports.js";
import { at, metas, readPages, readTopics, Say, writeSafe, type Meta } from "./store.js";

export const COLS = ["found", "inflight", "shipped", "proven"] as const;
export type Col = (typeof COLS)[number];
export interface Task {
  id: string; title: string; col: Col; owner: string;
  /** The check that found it and can prove it; null for a task a person wrote. */
  check: string | null;
  /** Its pages, and those of them that were still wrong at the last look. */
  urls: string[]; left: string[];
  /** The crawl or the time of the last look. */
  crawl: number; seen: string;
  /** For slow pages: the usual answer before and after, ms. */
  before?: number; after?: number;
  log: Array<{ at: string; what: string }>;
}
export interface Board { site: string; crawl: number; tasks: Task[]; counts: Record<string, Record<string, number>> }

/** What gets a card by itself; every other check gets one when asked. */
const AUTO = ["broken", ...CHECKS.filter((c) => c.first).map((c) => c.key), "redirects", "insecure", "schema"];
const TITLES: Record<string, string> = {
  broken: "Fix broken pages", captcha: "Let the crawler past the bot check", notitle: "Give the pages a title", sametitle: "Give each page its own title", copies: "Same text on several pages", noh1: "Add a main heading (H1)", slow: "Answer faster than 1 s",
  twins: "Merge or part look-alike pages", redirects: "Link to the final address", gone: "Drop links to removed pages", insecure: "Replace http:// links", closed: "Check what is left out of search", nofollow: "Drop nofollow inside the site", orphans: "Link to orphan pages", sitemap: "Add pages to the sitemap",
  schema: "Fill in the schema", nodesc: "Write descriptions", samedesc: "Give each page its description", js: "Send the text without JavaScript", thin: "Say more on thin pages", deep: "Bring deep pages closer", limited: "Too many requests (429)",
};
const now = () => new Date().toISOString();
const fileOf = (site: string) => at("boards", `${site.replace(/[^\w.-]/g, "_")}.json`);
export const load = (site: string): Board => { try { const b = JSON.parse(readFileSync(fileOf(site), "utf8")); if (Array.isArray(b?.tasks)) return { ...b, counts: b.counts ?? {} }; } catch { /* the first time */ } return { site, crawl: 0, tasks: [], counts: {} }; };
export const stamp = (site: string) => { try { return statSync(fileOf(site)).mtimeMs; } catch { return 0; } };
export function store(b: Board) { mkdirSync(at("boards"), { recursive: true }); writeSafe(fileOf(b.site), JSON.stringify(b)); }
/** Read, changed and written at once: a person at the screen and an agent in another window use one file. */
export function change<T>(site: string, f: (b: Board) => T): T { const b = load(site), r = f(b); store(b); return r; }
export const taskOf = (b: Board, id: string | undefined): Task => { const t = b.tasks.find((x) => x.id === id?.toUpperCase()); if (!t) throw new Say(id ? `There is no task "${id}".` : "Which task?", b.tasks.length ? `gllmolfar board   (the tasks: ${b.tasks.map((x) => x.id).join(", ")})` : "gllmolfar board"); return t; };
export const say = (t: Task, what: string) => { t.log.push({ at: now(), what }); if (t.log.length > 40) t.log.shift(); };

const median = (a: number[]) => { const s = a.filter((x) => x > 0).sort((x, y) => x - y); return s.length ? s[s.length >> 1]! : 0; };
/** The section that holds most of the pages, when one does. */
export function place(urls: string[], sec: (u: string) => string): string {
  const m = new Map<string, number>(); for (const u of urls) m.set(sec(u), (m.get(sec(u)) ?? 0) + 1);
  const l = [...m].sort((a, b) => b[1] - a[1]); if (!l.length) return ""; if (l[0]![1] >= urls.length * 0.8) return l[0]![0];
  return l.length === 2 ? `${l[0]![0]}, ${l[1]![0]}` : `${l[0]![0]} +${l.length - 1}`;
}
const free = (b: Board, id: string) => { let r = id, n = 2; while (b.tasks.some((t) => t.id === r)) r = `${id}-${n++}`; return r; };
function card(b: Board, key: string, urls: string[], m: Meta, pages: PageRecord[]): Task {
  const sec = sectioner(pages), w = /^\/([a-z0-9]{2,8})/i.exec(place(urls, sec)), one = !/[,+]/.test(place(urls, sec)), hit = new Set(urls);
  const t: Task = { id: free(b, `${key}${w && one ? `-${w[1]}` : ""}`.toUpperCase()), title: TITLES[key] ?? checkOf(key)!.what, col: "found", owner: "", check: key, urls, left: [...urls], crawl: m.id, seen: now(), log: [], ...(key === "slow" ? { before: median(pages.filter((p) => hit.has(p.url)).map((p) => p.responseMs)) } : {}) };
  say(t, `Found by crawl ${m.id}: ${checkOf(key)!.what}`); b.tasks.push(t); return t;
}

/** The board after a crawl: new faults get cards, and what the crawl saw clean is proven. Nothing happens twice for one crawl. */
export function sync(b: Board, m: Meta, pages: PageRecord[]): void {
  const whole = m.state === "done" && !atLimit(m.summary) && m.summary?.order !== "smart", a = readTopics(m.id), found = findAll(pages, m, a), read = new Map(pages.map((p) => [p.url, p]));
  // how many pages each check had, in the newest crawls of the site
  for (const x of metas().filter((x) => x.site === m.site && x.id <= m.id && x.state === "done").slice(0, 5)) if (!b.counts[x.id]) { const f = x.id === m.id ? found : findAll(readPages(x.id), x, readTopics(x.id)); b.counts[x.id] = Object.fromEntries([BROKEN, ...CHECKS].map((c) => [c.key, f.get(c.key)!.length])); }
  if (m.id < b.crawl) return;
  const fresh = m.id > b.crawl; b.crawl = m.id;
  if (fresh) for (const t of b.tasks) {
    if (!t.check || t.seen > m.startedAt || (t.check === "twins" && !a) || unchecked(t.check, m)) continue;
    const wrong = found.get(t.check)!.map((p) => p.url), is = new Set(wrong);
    if (t.col === "proven") { if (!wrong.length) continue; t.col = "found"; t.urls = wrong; t.left = [...wrong]; delete t.after; t.before = t.check === "slow" ? median(wrong.map((u) => read.get(u)!.responseMs)) : undefined; say(t, `Came back in crawl ${m.id}`); }
    else {
      // a page this crawl did not read, or that gave no page, is not a fixed page
      const unsure = t.left.filter((u) => !is.has(u) && (read.has(u) ? !clean(t.check!, read.get(u)!) : !whole || leftOut(m, u))), left = [...wrong, ...unsure];
      if (!left.length) { prove(t, `crawl ${m.id}`, median(t.urls.map((u) => read.get(u)?.responseMs ?? 0))); }
      else { const old = new Set(t.urls); t.urls = [...t.urls, ...left.filter((u) => !old.has(u))]; t.left = left; if (t.col === "shipped") say(t, `Crawl ${m.id} still sees ${left.length}`); }
    }
    t.crawl = m.id; t.seen = now();
  }
  for (const key of AUTO) { const l = found.get(key)!; if (l.length && !b.tasks.some((t) => t.check === key)) card(b, key, l.map((p) => p.url), m, pages); }
}
function prove(t: Task, by: string, ms: number) { t.left = []; t.col = "proven"; if (t.check === "slow") t.after = ms; say(t, `Proven by ${by}: all ${t.urls.length} clean`); }

/** A card by hand: a check of the crawl, or the person's own words with the pages of an address pattern. */
export function add(b: Board, what: string, include: string[], m: Meta, pages: PageRecord[]): Task {
  if (checkOf(what)) {
    const old = b.tasks.find((t) => t.check === what); if (old) throw new Say(`It is on the board already: ${old.id}.`);
    const l = findAll(pages, m, readTopics(m.id)).get(what)!; if (!l.length) throw new Say(unchecked(what, m) ? `This crawl cannot say: ${unchecked(what, m)}.` : `No page has this: ${checkOf(what)!.what}.`);
    return card(b, what, l.map((p) => p.url), m, pages);
  }
  let re: RegExp[]; try { re = include.map((r) => new RegExp(r)); } catch { throw new Say(`"${include.join(" ")}" is not a regular expression.`); }
  const urls = re.length ? pages.filter((p) => re.some((r) => r.test(p.url))).map((p) => p.url) : [], word = what.toUpperCase().match(/[A-Z0-9]{3,}/g)?.slice(0, 2).join("-").slice(0, 14).replace(/-$/, "");
  const t: Task = { id: free(b, word || "TASK"), title: what, col: "found", owner: "", check: null, urls, left: [...urls], crawl: m.id, seen: now(), log: [] };
  say(t, "Added by hand"); b.tasks.push(t); return t;
}
/** A person or an agent brings a task to SHIPPED at most: PROVEN is said by a reading of the pages. */
export function move(t: Task, to?: string): void {
  const col = to?.toLowerCase().replace(/[\s_-]/g, "") ?? COLS[COLS.indexOf(t.col) + 1];
  if (col === "proven" || (!to && t.col === "shipped")) throw new Say("Only a new reading of the pages moves a task to PROVEN.", t.check ? `gllmolfar board recheck ${t.id}` : undefined);
  if (!to && t.col === "proven") throw new Say(`${t.id} is proven already.`);
  if (!COLS.includes(col as Col)) throw new Say(`A task moves to found, inflight or shipped, not "${to}".`);
  t.col = col as Col; if (t.col !== "found" && !t.owner) t.owner = "you";
  say(t, t.col === "shipped" ? (t.check ? "Shipped, waits for a new reading of its pages" : "Shipped") : t.col === "inflight" ? "In work" : "Back to the start");
}

/** Whether a page read again is free of the fault, as far as one page can tell. */
function clean(key: string, p: PageRecord): boolean { return !p.challenge && p.status !== 429 && (key === "broken" || !isBroken(p)); }
/** Why the pages alone cannot prove a task; null when they can. */
export const cannot = (t: Task): string | null => (!t.check ? "It is a task in your own words: there is nothing the crawler could measure." : ["orphans", "deep", "sitemap"].includes(t.check) ? "It takes a new crawl of the whole site: links and the sitemap are read again." : t.check === "twins" ? "It takes a new crawl and its topics." : !t.urls.length ? "It has no pages." : null);

export interface Look { fixed: number; left: string[]; ms: number; unread: number }
/** Asks the pages of a task again, at the pace of a crawl and by the rules of robots.txt. */
export async function recheck(t: Task, before: PageRecord[], m: Meta, o: { order?: string[]; signal?: AbortSignal; on?: (p: PageRecord, fine: boolean | null, done: number, of: number) => void } = {}): Promise<Look> {
  const why = cannot(t); if (why) throw new Say(why, t.check ? `gllmolfar crawl ${m.asked.url}` : undefined);
  const key = t.check!, ask = new Set(t.left.length ? t.left : t.urls), list = [...(o.order ?? []).filter((u) => ask.has(u)), ...[...ask].filter((u) => !o.order?.includes(u))], hosts = new Map<string, string[]>(), got = new Map<string, PageRecord>(), pool = new ParsePool();
  for (const u of list) { const h = new URL(u).origin, l = hosts.get(h); if (l) l.push(u); else hosts.set(h, [u]); }
  // the links to a page are known from the crawl, not from reading the page alone
  const old = new Map(before.map((p) => [p.url, p])), placed = (p: PageRecord): PageRecord => { const q = old.get(p.url); return q ? { ...p, inlinks: q.inlinks, uniqueInlinks: q.uniqueInlinks, depth: q.depth, pagerank: q.pagerank, inSitemap: q.inSitemap } : p; };
  // faults that are a likeness between pages show only when all are read
  const alone = !["sametitle", "samedesc", "copies"].includes(key), wrongAlone = (p: PageRecord) => findAll([placed(p)], m, null).get(key)!.length > 0;
  try {
    // host by host: each has a robots.txt of its own
    for (const l of hosts.values()) {
      if (o.signal?.aborted) break;
      await crawlSite({ startUrl: l[0]!, mode: "list", listUrls: l, maxPages: l.length, concurrency: 4, maxRps: 5, respectRobots: true, parse: pool.parse, signal: o.signal, onEvent: (e) => { if (e.type === "page") { got.set(e.page.url, e.page); o.on?.(e.page, alone ? clean(key, e.page) && !wrongAlone(e.page) : null, Math.min(got.size, list.length), list.length); } } });
    }
  } finally { await pool.close(); }
  for (const [u, p] of got) old.set(u, placed(p));
  const wrong = new Set(findAll([...old.values()], m, null).get(key)!.map((p) => p.url)), left = list.filter((u) => { const p = got.get(u); return !p || !clean(key, p) || wrong.has(u); });
  return { fixed: list.length - left.length, left, ms: median([...got.values()].map((p) => p.responseMs)), unread: list.filter((u) => !got.has(u)).length };
}
/** Writes down what a new reading saw. */
export function settle(t: Task, r: Look): void {
  t.seen = now(); if (t.check === "slow" && r.ms) t.after = r.ms;
  if (!r.left.length) return prove(t, "a new reading", r.ms);
  t.left = r.left; say(t, `Read again: ${r.fixed} fixed, ${r.left.length} not yet${r.unread ? `, ${r.unread} of them not read` : ""}`);
}
