/** Drawing in a console: the palette, bars, tables, pictures made of half-block characters, and a region redrawn in place. */
import { stripVTControlCharacters } from "node:util";

export type RGB = readonly [number, number, number];
export const BLUE: RGB = [77, 139, 255], WHITE: RGB = [255, 255, 255], RED: RGB = [255, 92, 108], GROUND: RGB = [17, 19, 23];
export const WAIT: RGB = [35, 39, 47], TRACK: RGB = [38, 43, 52];
export const GREEN: RGB = [92, 199, 154], YELLOW: RGB = [224, 174, 74], DIM: RGB = [141, 147, 160], LINK: RGB = [180, 203, 255];

/** 0 none, 1 the 256-colour palette, 2 true colour. */
export function colorDepth(env: NodeJS.ProcessEnv, tty: boolean, platform: string = process.platform): 0 | 1 | 2 {
  if (env.FORCE_COLOR === "0" || (env.NO_COLOR && !env.FORCE_COLOR)) return 0;
  if (!env.FORCE_COLOR && (!tty || env.TERM === "dumb")) return 0;
  return /truecolor|24bit/i.test(env.COLORTERM ?? "") || platform === "win32" || env.FORCE_COLOR === "3" ? 2 : 1;
}
let depth = colorDepth(process.env, !!process.stdout.isTTY);
export const setColor = (d: 0 | 1 | 2) => { depth = d; };
export const colored = () => depth > 0;
/** Block characters need a UTF-8 console; without one the pictures use plain characters. */
export const utf8 = process.platform === "win32" || /utf-?8/i.test(process.env.LC_ALL || process.env.LC_CTYPE || process.env.LANG || "");

export function to256([r, g, b]: RGB): number {
  const L = [0, 95, 135, 175, 215, 255], near = (v: number) => L.reduce((m, x, i) => (Math.abs(x - v) < Math.abs(L[m]! - v) ? i : m), 0);
  const i = near(r), j = near(g), k = near(b), avg = (r + g + b) / 3, s = Math.max(0, Math.min(23, Math.round((avg - 8) / 10))), gray = 8 + s * 10;
  const d = (x: number, y: number, z: number) => (r - x) ** 2 + (g - y) ** 2 + (b - z) ** 2;
  return d(gray, gray, gray) < d(L[i]!, L[j]!, L[k]!) ? 232 + s : 16 + 36 * i + 6 * j + k;
}
const code = (c: RGB, bg: boolean) => (depth === 2 ? `${bg ? 48 : 38};2;${c.join(";")}` : `${bg ? 48 : 38};5;${to256(c)}`);
export const paint = (s: string, fg?: RGB | null, bg?: RGB | null) => (!depth || !s || (!fg && !bg) ? s : `\x1b[${[fg && code(fg, false), bg && code(bg, true)].filter(Boolean).join(";")}m${s}\x1b[0m`);
export const blue = (s: string) => paint(s, BLUE), green = (s: string) => paint(s, GREEN), yellow = (s: string) => paint(s, YELLOW);
export const dim = (s: string) => paint(s, DIM), link = (s: string) => paint(s, LINK), red = (s: string) => paint(s, RED);
/** A colour laid over the dark ground at some strength. */
export const mix = (c: RGB, a: number, over: RGB = GROUND): RGB => c.map((v, i) => Math.round(over[i]! + (v - over[i]!) * a)) as unknown as RGB;

export const num = (n: number) => Math.round(n).toLocaleString("en-US");
export const len = (s: string) => stripVTControlCharacters(s).length;
export const padL = (s: string | number, n: number) => " ".repeat(Math.max(0, n - len(String(s)))) + s;
export const padR = (s: string | number, n: number) => s + " ".repeat(Math.max(0, n - len(String(s))));
export const cut = (s: string, n: number) => (s.length > n ? s.slice(0, Math.max(0, n - 1)) + (utf8 ? "…" : "~") : s);
export const plural = (n: number, one: string, many = one + "s") => `${num(n)} ${n === 1 ? one : many}`;
export const secs = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
/** "38 min", "1 h 35 min", "40 s". */
export function span(s: number): string {
  if (s < 90) return `${Math.max(1, Math.round(s))} s`;
  const m = Math.round(s / 60);
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ""}`;
}
export const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
/** Text from a site, made safe to print: no control characters, so a page title cannot move the cursor or colour the screen. */
export const plain = (s: string) => stripVTControlCharacters(String(s ?? "")).replace(/[\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]+/g, " ").trim();

const PART = " ▏▎▍▌▋▊▉█";
export function bar(share: number, width: number, color: RGB = BLUE): string {
  const v = Math.max(0, Math.min(1, share || 0)) * width;
  if (!utf8) return paint("#".repeat(Math.round(v)), color) + dim("-".repeat(width - Math.round(v)));
  const full = Math.floor(v + 1e-9), rest = Math.round((v - full) * 8);
  const s = "█".repeat(full) + (rest && full < width ? PART[rest] : "");
  if (!depth) return s.padEnd(width, "░");
  return paint(s.padEnd(width), color, TRACK);
}

/** A picture of square pixels: every character holds two of them, an upper and a lower half block. */
export class Pixels {
  private readonly px: (RGB | null)[];
  constructor(readonly w: number, readonly h: number) { this.px = new Array(w * h).fill(null); }
  set(x: number, y: number, c: RGB) { if (x >= 0 && y >= 0 && x < this.w && y < this.h) this.px[y * this.w + x] = c; }
  lines(indent = "  "): string[] {
    const out: string[] = [];
    for (let y = 0; y < this.h; y += 2) {
      let line = indent, run = "", key = "", f: RGB | null = null, b: RGB | null = null;
      const flush = () => { if (run) line += f || b ? paint(run, f, b) : run; run = ""; };
      for (let x = 0; x < this.w; x++) {
        const t = this.px[y * this.w + x] ?? null, u = y + 1 < this.h ? this.px[(y + 1) * this.w + x] ?? null : null;
        let ch: string, fg: RGB | null, bg: RGB | null;
        if (!depth || !utf8) { const lum = (c: RGB | null) => (c ? c[0] + c[1] + c[2] : 0), m = Math.max(lum(t), lum(u)); ch = m === 0 ? " " : m < 140 ? "." : m > 740 ? "@" : "#"; fg = t ?? u; bg = null; }
        else if (t && u && t.join() === u.join()) { ch = "█"; fg = t; bg = null; }
        else if (t) { ch = "▀"; fg = t; bg = u; }
        else if (u) { ch = "▄"; fg = u; bg = null; }
        else { ch = " "; fg = bg = null; }
        const k = `${fg?.join()}|${bg?.join()}`;
        if (k !== key) { flush(); key = k; f = fg; b = bg; }
        run += ch;
      }
      flush();
      out.push(line.replace(/ +$/, ""));
    }
    return out;
  }
}

/** Cuts a coloured line at the console's width, so a long one never wraps and breaks the redraw. */
export function clip(s: string, width: number): string {
  if (len(s) <= width) return s;
  let out = "", n = 0;
  for (const m of s.matchAll(/\x1b\[[0-9;]*m|[\s\S]/gu)) { if (m[0].startsWith("\x1b")) out += m[0]; else if (n < width) { out += m[0]; n++; } }
  return out;
}

export const size = () => ({ cols: process.stdout.columns || Number(process.env.COLUMNS) || 100, rows: process.stdout.rows || Number(process.env.LINES) || 40 });

/** Lines redrawn in place, only those that changed: over SSH a whole picture ten times a second is a lot. The cursor is hidden while it lives and is always given back. */
export class Live {
  private was: string[] = [];
  private cols = 0;
  private open = false;
  private readonly restore = () => { if (this.open) { this.open = false; process.stdout.write("\x1b[?25h"); } };
  draw(lines: string[]) {
    const { cols, rows } = size();
    if (!this.open) { this.open = true; process.stdout.write("\x1b[?25l"); process.once("exit", this.restore); }
    const view = lines.slice(0, rows - 1).map((l) => clip(l, cols - 1));
    // one write, and the console told to show it at once where it can: no flicker
    let out = `\x1b[?2026h${this.was.length ? `\x1b[${this.was.length}A` : ""}\r`;
    // a console that changed its width has wrapped the old lines, so everything is drawn again
    const same = this.cols === cols; let changed = view.length !== this.was.length;
    view.forEach((l, i) => { if (same && l === this.was[i]) out += "\n"; else { out += `${l}\x1b[K\n`; changed = true; } });
    if (this.was.length > view.length) out += "\x1b[J";
    if (changed) process.stdout.write(out + "\x1b[?2026l");
    this.was = view; this.cols = cols;
  }
  /** Leaves what is drawn and gives the cursor back. */
  end() { this.restore(); process.off("exit", this.restore); this.was = []; }
}
/** Whether a picture may move: a person at a console that can show it, not a file, a script or a console without colour. */
export const moving = () => !!process.stdout.isTTY && !process.env.CI && depth > 0 && utf8;
/** Plays a picture for some seconds and leaves its last state as ordinary text, whole even when it is taller than the window. */
export async function play(seconds: number, frame: (t: number) => string[]): Promise<void> {
  if (moving()) { const live = new Live(), t0 = Date.now(); for (let t = 0; t < seconds; t = (Date.now() - t0) / 1000) { live.draw(frame(t)); await sleep(40); } live.draw([]); live.end(); }
  process.stdout.write(frame(Infinity).join("\n") + "\n");
}
export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
export const interactive = () => !!process.stdin.isTTY && !!process.stdout.isTTY && !process.env.CI;

/** Reads keys until `on` returns a value. Ctrl+C leaves the program. */
export function keys<T>(on: (key: string) => T | undefined): Promise<T> {
  return new Promise((resolve) => {
    const { stdin } = process;
    const data = (b: Buffer) => {
      for (const k of String(b).match(/\x1b\[[A-D]|[\s\S]/g) ?? []) {
        if (k === "\x03") { stdin.setRawMode(false); process.stdout.write("\x1b[?25h\n"); process.exit(130); }
        const v = on(k);
        if (v !== undefined) { stdin.off("data", data); stdin.setRawMode(false); stdin.pause(); resolve(v); return; }
      }
    };
    stdin.setRawMode(true); stdin.resume(); stdin.on("data", data);
  });
}
export const UP = "\x1b[A", DOWN = "\x1b[B", RIGHT = "\x1b[C", LEFT = "\x1b[D";
const cursor = () => (utf8 ? "›" : ">");

/** One choice of several, with the arrow keys. */
export async function choose(items: Array<{ name: string; note: string }>, head: string[] = []): Promise<number> {
  const live = new Live(), w = Math.max(...items.map((i) => i.name.length)) + 4;
  let at = 0;
  const draw = () => live.draw([...head, ...items.map((it, i) => `  ${i === at ? blue(cursor()) : " "} ${padR(i === at ? it.name : dim(it.name), w)}${i === at ? it.note : dim(it.note)}`)]);
  draw();
  const r = await keys((k) => { if (k === UP) at = (at + items.length - 1) % items.length; else if (k === DOWN) at = (at + 1) % items.length; else if (k === "\r" || k === "\n") return at; draw(); return undefined; });
  live.end();
  return r;
}
/** Several choices at once: space to choose, enter to go on. Locked ones are always on. */
export async function pick(head: string[], items: Array<{ name: string; note: string; on: boolean; locked?: boolean }>): Promise<boolean[]> {
  const live = new Live(), on = items.map((i) => i.on), mark = (v: boolean) => (v ? blue(utf8 ? "■" : "[x]") : dim(utf8 ? "□" : "[ ]"));
  let at = 0;
  const draw = () => live.draw([...head, ...items.map((it, i) => `  ${i === at ? blue(cursor()) : " "} ${mark(on[i]!)}  ${padR(it.name, 14)} ${dim(it.note)}`)]);
  draw();
  await keys((k) => { if (k === UP) at = (at + items.length - 1) % items.length; else if (k === DOWN) at = (at + 1) % items.length; else if (k === " ") { if (!items[at]!.locked) on[at] = !on[at]; } else if (k === "\r" || k === "\n") return true; draw(); return undefined; });
  live.end();
  return on;
}
/** A line typed by the person. */
export async function ask(question: string, hidden = false): Promise<string> {
  process.stdout.write(question);
  let s = "";
  await keys((k) => { if (k === "\r" || k === "\n") return true; if (k === "\x7f" || k === "\b") { if (s) { s = s.slice(0, -1); process.stdout.write("\b \b"); } } else if (k >= " " && !k.startsWith("\x1b")) { s += k; process.stdout.write(hidden ? "*" : k); } return undefined; });
  process.stdout.write("\n");
  return s.trim();
}
