/** The tasks of a site on the screen: four columns of cards, each with its pages as a strip of pixels. */
import type { PageRecord } from "../crawl/record.js";
import { mainHost, sectioner } from "./checks.js";
import { pathOf, speakOf } from "./reports.js";
import { BLUE, clip, colored, cut, dim, DOWN, GREEN, green, interactive, keys, LEFT, len, LINK, link, Live, mix, moving, num, padR, paint, plain, RED, RIGHT, size, UP, utf8, WHITE, YELLOW, yellow, type RGB } from "./term.js";
import { readPages, Say, type Meta } from "./store.js";
import { add, cannot, change, COLS, load, move, place, recheck, say, settle, stamp, sync, taskOf, type Board, type Col, type Task } from "./tasks.js";
import type { Args } from "./args.js";

const INK: RGB = [213, 216, 223], DULL: RGB = [141, 147, 160], LINE: RGB = [38, 43, 52], CARD: RGB = [20, 23, 31], CHOSEN: RGB = [23, 28, 40];
const HEAD: Record<Col, { name: string; color: RGB }> = { found: { name: "FOUND", color: RED }, inflight: { name: "IN FLIGHT", color: BLUE }, shipped: { name: "SHIPPED", color: YELLOW }, proven: { name: "PROVEN", color: GREEN } };
const STRIP = 32, HIGH = 6;

/* ---------- a card's pages as pixels ---------- */
/** What a group of pages shows: how large a part of it is wrong, or that it was wrong and is not any more. */
export type Px = { state: "ok" | "bad" | "fixed" | "none"; share: number };
/** The sections the task's pages are in, page by page in the order of addresses, as at most 32 groups. */
export function groupsOf(t: Task, pages: PageRecord[]): string[][] {
  const sec = sectioner(pages), mine = new Set(t.urls), where = new Set(t.urls.map(sec)), all = [...new Set([...pages.map((p) => p.url).filter((u) => where.has(sec(u))), ...t.urls])].map((u) => ({ u, s: sec(u) })).sort((a, b) => (a.s < b.s ? -1 : a.s > b.s ? 1 : a.u < b.u ? -1 : 1)).map((x) => x.u);
  if (!mine.size) return [];
  const n = Math.min(STRIP, all.length); return Array.from({ length: n }, (_, i) => all.slice(Math.floor((i * all.length) / n), Math.floor(((i + 1) * all.length) / n)));
}
export function dna(t: Task, groups: string[][], left: Set<string> = new Set(t.left)): Px[] {
  const mine = new Set(t.urls);
  return Array.from({ length: STRIP }, (_, i): Px => { const g = groups[i]; if (!g?.length) return { state: "none", share: 0 }; const own = g.filter((u) => mine.has(u)), bad = own.filter((u) => left.has(u)).length; return bad ? { state: "bad", share: bad / g.length } : own.length ? { state: "fixed", share: 1 } : { state: "ok", share: 1 }; });
}
const HARD = new Set(["broken", "captcha", "limited", "insecure"]);
const colorOf = (t: Task, p: Px): RGB => (p.state === "none" ? LINE : p.state === "ok" ? mix(BLUE, 0.62) : p.state === "fixed" ? GREEN : mix(HARD.has(t.check ?? "") ? RED : YELLOW, 0.5 + 0.5 * p.share));
/** Two rows of pixels in one line of text; without colour, letters: # wrong, + fixed, . fine. */
function stripe(px: RGB[], states: Px[], bg?: RGB): string {
  if (!colored() || !utf8) return Array.from({ length: STRIP / 2 }, (_, i) => { const s = [states[i * 2]!.state, states[i * 2 + 1]!.state]; return s.includes("bad") ? "#" : s.includes("fixed") ? "+" : s.includes("ok") ? "." : " "; }).join("");
  return Array.from({ length: STRIP / 2 }, (_, i) => paint("▀", px[i * 2]!, px[i * 2 + 1] ?? bg)).join("");
}

/** The number of pages with this fault in the newest crawls of the site, oldest first. */
export function trend(t: Task, b: Board): string {
  const v = Object.entries(b.counts).sort((x, y) => Number(x[0]) - Number(y[0])).slice(-5).map(([, c]) => c[t.check ?? ""] ?? 0), max = Math.max(...v, 1);
  return !t.check || v.length < 2 ? "" : utf8 ? v.map((x) => "▁▂▃▄▅▆▇"[x ? Math.max(1, Math.round((x / max) * 6)) : 0]).join("") : "";
}
const time = (ms: number) => `${(ms / 1000).toFixed(2)} s`, count = (n: number) => `${num(n)} ${n === 1 ? "page" : "pages"}`;
export function metric(t: Task): string {
  if (t.check === "slow" && t.before) return t.after ? `${time(t.before)} ${utf8 ? "→" : "->"} ${time(t.after)}` : t.col === "shipped" ? `${time(t.before)} ${utf8 ? "→" : "->"} ?` : time(t.before);
  return !t.urls.length ? "" : t.left.length < t.urls.length ? `${num(t.urls.length)} ${utf8 ? "→" : "->"} ${num(t.left.length)}` : count(t.urls.length);
}

/* ---------- the screen ---------- */
interface Eye { board: Board; meta: Meta; pages: PageRecord[]; at: string; groups: Map<string, string[][]>; weight: number; run?: { id: string; left: Set<string>; done: number; of: number; hot: number; line: string }; train?: { px: RGB[]; from: number; to: number; t0: number }; note?: string }
const inCol = (b: Board, c: Col) => b.tasks.filter((t) => t.col === c);
const groups = (e: Eye, t: Task) => { const k = `${t.id}|${t.urls.length}|${t.crawl}`; let g = e.groups.get(k); if (!g) e.groups.set(k, (g = groupsOf(t, e.pages))); return g; };
function pixels(e: Eye, t: Task): { px: RGB[]; states: Px[] } {
  const run = e.run?.id === t.id ? e.run : undefined, states = dna(t, groups(e, t), run?.left), px = states.map((s) => colorOf(t, s));
  if (run && run.hot >= 0) px[run.hot] = WHITE;
  // somebody works on it: a light goes along its pages
  else if (t.col === "inflight" && moving()) { const at = ((Date.now() / 70) % (STRIP * 1.8)); states.forEach((s, i) => { const k = 1 - Math.abs(at - i) / 4; if (k > 0 && s.state !== "none") px[i] = mix(WHITE, k * 0.45, px[i]!); }); }
  return { px, states };
}
function drawCard(e: Eye, t: Task, w: number): string[] {
  const on = t.id === e.at, bg = on ? CHOSEN : CARD, edge = on ? BLUE : LINE, iw = w - 4, [tl, tr, bl, br, h, v] = utf8 ? ["╭", "╮", "╰", "╯", "─", "│"] : ["+", "+", "+", "+", "-", "|"];
  const row = (left: string, right: string) => { const gap = " ".repeat(Math.max(0, iw - len(left) - len(right))), p = (s: string) => (colored() ? s.replace(/^(?!\x1b)[^\x1b]+|(?<=\x1b\[0m)[^\x1b]+/g, (x) => paint(x, null, bg)).replace(/\x1b\[(38;[25];[\d;]+)m/g, (m, c) => (/48;/.test(c) ? m : `\x1b[${c};${paint(" ", null, bg).slice(2).split("m")[0]}m`)) : s); return paint(v!, edge) + p(` ${left}${gap}${right} `) + paint(v!, edge); };
  const { px, states } = pixels(e, t), run = e.run?.id === t.id ? e.run : undefined, m = run ? `checking ${Math.floor((100 * run.done) / Math.max(1, run.of))}%` : metric(t), who = `@${plain(t.owner) || "unassigned"}`, by = t.owner === "codex" ? GREEN : t.owner === "you" ? WHITE : t.owner ? LINK : DULL;
  const name = `${on ? (utf8 ? "› " : "> ") : ""}${t.id}`, sec = plain(place(t.urls, sectioner(e.pages))), owner = cut(who, Math.max(4, iw - name.length - 1));
  return [paint(tl + h!.repeat(w - 2) + tr, edge), row(paint(cut(name, iw), on ? WHITE : LINK), paint(owner, by)), row(paint(cut(plain(t.title), iw), INK), ""),
    row(t.urls.length ? stripe(px, states, bg) : paint("no pages to measure", DULL), t.urls.length ? paint(trend(t, e.board), DULL) : ""), row(paint(cut(sec, Math.max(0, iw - m.length - 1)), DULL), paint(m, t.col === "proven" ? GREEN : INK)), paint(bl + h!.repeat(w - 2) + br, edge)];
}
/** The cards of a column, as many as there is room for; the chosen one is always among them. */
function column(e: Eye, c: Col, w: number, room: number): string[] {
  const l = inCol(e.board, c); if (!l.length) return [dim(padR("  empty", w))];
  const n = Math.max(1, Math.floor((room - (l.length * HIGH > room ? 1 : 0)) / HIGH)), i = Math.max(0, l.findIndex((t) => t.id === e.at)), from = Math.max(0, Math.min(l.length - n, i - n + 1)), L = l.slice(from, from + n).flatMap((t) => drawCard(e, t, w));
  if (l.length > n) L.push(dim(padR(`  ${from ? `${from} above` : ""}${from && l.length - from - n > 0 ? ", " : ""}${l.length - from - n > 0 ? `${l.length - from - n} below` : ""}`, w)));
  return L;
}
export function lines(e: Eye, still = false): string[] {
  const { cols, rows } = size(), b = e.board, t = b.tasks.find((x) => x.id === e.at), four = cols >= 109, room = still ? Infinity : rows - 10, sum = (c: Col) => inCol(b, c).reduce((s, x) => s + x.urls.length, 0);
  const sides = (l: string, r: string) => `  ${l}${" ".repeat(Math.max(2, cols - 4 - len(l) - len(r)))}${r}`, sq = (c: RGB) => paint(utf8 ? "■" : "#", c), title = (c: Col, w: number) => { const l = `${sq(HEAD[c].color)} ${paint(HEAD[c].name, WHITE)} ${dim(`(${inCol(b, c).length})`)}`, r = sum(c) ? dim(`${num(sum(c))} p.`) : ""; return l + " ".repeat(Math.max(1, w - len(l) - len(r))) + r; };
  const name = `${paint("gllmolfar board", INK)} ${dim(`· ${b.site} · crawl #${b.crawl} (${count(e.pages.length)})`)}`, legend = `${sq(BLUE)} ${dim("ok")}  ${sq(YELLOW)} ${dim("slow/warn")}  ${sq(RED)} ${dim("broken")}  ${sq(GREEN)} ${dim("proven fixed")}`;
  const L = [cols >= len(name) + len(legend) + 6 ? sides(name, colored() ? legend : dim("# wrong  + proven fixed  . ok")) : `  ${name}`, "", sides(`${dim("SITE HEALTH PIPELINE ·")} ${green("PROVEN")} ${dim("is moved only by a repeat crawl")}`, cols >= 100 ? `${dim("total weight on board:")} ${paint(`${(e.weight * 100).toFixed(1)}% PR`, BLUE)}` : ""), ""];
  if (four) {
    const w = Math.min(42, Math.floor((cols - 3 - 6) / 4)), all = COLS.map((c) => column(e, c, w, room)), tall = Math.max(...all.map((x) => x.length));
    L.push(`  ${COLS.map((c) => title(c, w)).join("  ")}`, `  ${rail(e, w)}`);
    for (let i = 0; i < tall; i++) L.push(`  ${all.map((x) => x[i] ?? " ".repeat(w)).join("  ")}`.trimEnd());
  } else {
    const w = Math.min(60, cols - 4), at = t?.col ?? "found";
    if (still) for (const c of COLS) L.push(`  ${title(c, w)}`, ...column(e, c, w, room).map((x) => `  ${x}`), "");
    else L.push(`  ${COLS.map((c) => (c === at ? `${sq(HEAD[c].color)} ${paint(`${HEAD[c].name} (${inCol(b, c).length})`, WHITE)}` : dim(`${HEAD[c].name} (${inCol(b, c).length})`))).join("   ")}`, `  ${dim((utf8 ? "─" : "-").repeat(w))}`, ...column(e, at, w, room).map((x) => `  ${x}`));
  }
  if (still) return L;
  const step = e.note ?? (e.run?.id === t?.id && e.run ? e.run.line : t?.log.at(-1)?.what ?? "");
  L.push("", t ? clip(`  ${paint(t.id, BLUE)} ${dim("·")} ${paint(plain(t.title), INK)} ${dim("·")} ${e.note ? yellow(plain(step)) : paint(plain(step), DULL)}`, cols - 1) : `  ${green("Nothing to fix was found.")}`, `  ${[[utf8 ? "←→↑↓" : "arrows", "choose"], ["m", "move"], ["r", "read its pages again"], ["q", "leave"]].map(([k, s]) => `${link(k!)} ${dim(s!)}`).join("   ")}`);
  return L;
}
/** The line under the columns' names. When a task moves on, its strip travels along it to the next column. */
function rail(e: Eye, w: number): string {
  const line = COLS.map(() => (utf8 ? "─" : "-").repeat(w)).join("  "), g = e.train; if (!g) return paint(line, LINE);
  const k = Math.min(1, (Date.now() - g.t0) / 700), s = k * k * (3 - 2 * k), at = Math.round((g.from + (g.to - g.from) * s) * (w + 2));
  let out = ""; for (let i = 0; i < line.length; i++) { const q = i - at; out += q >= 0 && q < STRIP / 2 ? paint("▀", g.px[q * 2]!, g.px[q * 2 + 1]!) : line[i] === " " ? " " : paint(line[i]!, q < 0 && q > -14 && k < 1 ? mix(BLUE, 1 + q / 14, LINE) : LINE); }
  if (k >= 1) e.train = undefined;
  return out;
}

const weigh = (b: Board, pages: PageRecord[]) => { const on = new Set(b.tasks.flatMap((t) => t.urls)), all = pages.reduce((s, p) => s + (p.pagerank ?? 0), 0) || 1; return pages.reduce((s, p) => s + (on.has(p.url) ? p.pagerank ?? 0 : 0), 0) / all; };
export const boardData = (b: Board, pages: PageRecord[]) => ({ site: b.site, crawl: b.crawl, tasks: b.tasks.map((t) => ({ id: t.id, title: t.title, step: t.col, owner: t.owner || null, check: t.check, section: place(t.urls, sectioner(pages)), pages: t.urls.length, still_wrong: t.left.length, metric: metric(t), last: t.log.at(-1) ?? null, urls: t.left.slice(0, 50) })) });

async function screen(e: Eye): Promise<number> {
  const live = new Live(), draw = () => live.draw(["", ...lines(e)]), site = e.board.site; let seen = stamp(site), stop: AbortController | undefined, work: Promise<void> | undefined;
  const again = () => { e.board = load(site); seen = stamp(site); e.weight = weigh(e.board, e.pages); if (!e.board.tasks.some((t) => t.id === e.at)) e.at = e.board.tasks[0]?.id ?? ""; };
  const travel = (t: Task, from: Col) => { if (moving() && t.urls.length && t.col !== from) e.train = { px: pixels(e, t).px, from: COLS.indexOf(from), to: COLS.indexOf(t.col), t0: Date.now() }; };
  // an agent in another window may have moved a card
  let looked = 0; const timer = setInterval(() => { if (Date.now() - looked > 1000) { looked = Date.now(); if (stamp(site) !== seen) { const was = new Map(e.board.tasks.map((t) => [t.id, t.col])); again(); const t = e.board.tasks.find((x) => was.has(x.id) && was.get(x.id) !== x.col); if (t) travel(t, was.get(t.id)!); } } draw(); }, moving() ? 80 : 500);
  const read = async (t: Task) => {
    const g = groups(e, t), left = new Set(t.left.length ? t.left : t.urls), from = t.col; stop = new AbortController(); e.run = { id: t.id, left, done: 0, of: left.size, hot: -1, line: `Asking ${count(left.size)} again` };
    try {
      const r = await recheck(t, e.pages, e.meta, { order: g.flat(), signal: stop.signal, on: (p, fine, done, of) => { const run = e.run!; run.done = done; run.of = of; run.hot = g.findIndex((x) => x.includes(p.url)); if (fine) left.delete(p.url); run.line = `GET ${pathOf(p.url)} ${utf8 ? "→" : "->"} ${p.status || "no answer"} (${num(p.responseMs)} ms)`; } });
      if (stop.signal.aborted) return;
      change(site, (b) => settle(taskOf(b, t.id), r)); e.run = undefined; again(); travel(taskOf(e.board, t.id), from);
    } catch (x) { e.note = x instanceof Say ? x.message : `The pages could not be read: ${(x as Error).message}`; } finally { e.run = undefined; }
  };
  draw();
  await keys((k) => {
    e.note = undefined; const t = e.board.tasks.find((x) => x.id === e.at);
    if (k === "q" || k === "Q") return true;
    if (!t) return undefined;
    const l = inCol(e.board, t.col), i = l.indexOf(t);
    if (k === UP || k === DOWN) e.at = l[(i + (k === UP ? l.length - 1 : 1)) % l.length]!.id;
    else if (k === LEFT || k === RIGHT) { const step = k === LEFT ? 3 : 1; for (let c = COLS.indexOf(t.col), n = 0; n < 3; n++) { c = (c + step) % 4; const x = inCol(e.board, COLS[c]!); if (x.length) { e.at = x[Math.min(i, x.length - 1)]!.id; break; } } }
    else if (/^[mMrR]$/.test(k)) {
      if (e.run) e.note = `${e.run.id} is being read, one at a time.`;
      else if (/r/i.test(k) || t.col === "shipped") { const why = cannot(t); if (why) e.note = why; else work = read(t); }
      else try { const from = t.col; change(site, (b) => move(taskOf(b, t.id))); again(); travel(taskOf(e.board, t.id), from); } catch (x) { if (!(x instanceof Say)) throw x; e.note = x.message; }
    }
    draw(); return undefined;
  });
  clearInterval(timer); stop?.abort(); e.note = undefined; live.end(); await work;
  return 0;
}

export async function board(a: Args, m: Meta): Promise<number> {
  const pages = readPages(m.id), [what, id, ...more] = a.rest; speakOf(mainHost(pages));
  const b = change(m.site, (x) => { sync(x, m, pages); return x; }), json = (x: unknown) => process.stdout.write(JSON.stringify(x) + "\n"), done = (t: Task, s: string) => { if (a.json) json(boardData({ ...b, tasks: [t] }, pages).tasks[0]); else if (!a.quiet) process.stdout.write(`  ${paint(t.id, BLUE)}  ${s}\n`); return 0; };
  const edit = (f: (t: Task) => void) => change(m.site, (x) => { const t = taskOf(x, id); f(t); return t; });
  switch (what) {
    case undefined: break;
    case "add": { if (!id) throw new Say("What is the task? A check of the crawl, or your own words.", 'gllmolfar board add "New prices page" --include /pricing'); const t = change(m.site, (x) => add(x, [id, ...more].join(" "), a.include, m, pages)); return done(t, `added${t.urls.length ? `, ${count(t.urls.length)}` : ""}`); }
    case "move": { const t = edit((x) => move(x, more[0])); return done(t, HEAD[t.col].name); }
    case "take": { const t = edit((x) => { x.owner = plain(more[0] ?? "you").replace(/^@/, "").slice(0, 20); if (x.col === "found") move(x, "inflight"); }); return done(t, `@${t.owner} works on it`); }
    case "note": { if (!more.length) throw new Say("What to write down?", `gllmolfar board note ${id ?? "ID"} "what was done"`); return done(edit((x) => say(x, plain(more.join(" ")).slice(0, 300))), "written down"); }
    case "drop": { const t = change(m.site, (x) => { const y = taskOf(x, id); x.tasks = x.tasks.filter((z) => z !== y); return y; }); return done(t, "taken off the board"); }
    case "recheck": {
      const t = taskOf(b, id), r = await recheck(t, pages, m), after = edit((x) => settle(x, r));
      return done(after, after.col === "proven" ? green(`PROVEN: all ${count(after.urls.length)} clean${after.check === "slow" ? `, ${metric(after)}` : ""}`) : yellow(`${num(r.fixed)} fixed, ${num(r.left.length)} not yet`));
    }
    default: throw new Say(`The board does not know "${what}".`, "gllmolfar board   (or add, take, move, note, recheck, drop)");
  }
  if (a.json) { json(boardData(b, pages)); return 0; } if (a.quiet) return 0;
  const e: Eye = { board: b, meta: m, pages, at: (b.tasks.find((t) => t.col !== "proven") ?? b.tasks[0])?.id ?? "", groups: new Map(), weight: weigh(b, pages) };
  if (interactive()) return screen(e);
  e.at = ""; process.stdout.write(["", ...lines(e, true)].join("\n") + "\n"); return 0;
}
