/** The crawl on the screen: the site as pixels, the count, the time left, the sections, and the smart scan's patterns. */
import { bar, BLUE, clock, cut, dim, green, mix, num, padL, padR, Pixels, plain, RED, red, size, span, WAIT, WHITE, yellow, type RGB } from "./term.js";
import { pathOf } from "./reports.js";

const noise = (i: number) => { const z = Math.sin(i * 127.1) * 43758.5453; return z - Math.floor(z); };
interface Section { read: number; wait: number; bad: Set<number>; newest: number }

export class Picture {
  readonly sections = new Map<string, Section>();
  private readonly arms = new Map<string, { reads: boolean[]; found: number; expected: number }>();
  read = 0; broken = 0; slow = 0; total = 0; resumedFrom = 0;
  last: { status: number; ms: number; url: string } | null = null;
  note = "";
  paused = false;
  readonly t0 = Date.now();
  /** When pages were read, for the pace of the last half minute. */
  private times: number[] = [];
  private idle = 0;
  /** Where each broken page stands in the picture, for the one that answers when it is asked again. */
  private readonly badAt = new Map<string, [section: string, at: number]>();
  constructor(readonly o: { smart: boolean; max: number; spentBefore: number }) {}

  page(section: string, r: { url: string; status: number; responseMs: number }, broken: boolean) {
    const s = this.sections.get(section) ?? { read: 0, wait: 0, bad: new Set<number>(), newest: 0 };
    if (broken) { s.bad.add(s.read); this.badAt.set(r.url, [section, s.read]); this.broken++; }
    s.read++; if (s.wait > 0) s.wait--; s.newest = Date.now(); this.sections.set(section, s);
    this.read++; if (r.responseMs > 1000) this.slow++;
    this.last = { status: r.status, ms: r.responseMs, url: r.url };
    const now = Date.now(); this.times.push(now); while (this.times.length > 2 && now - this.times[0]! > 30_000) this.times.shift();
  }
  answered(url: string) { const b = this.badAt.get(url); if (b && this.badAt.delete(url)) { this.sections.get(b[0])!.bad.delete(b[1]); this.broken--; } }
  waiting(list: Array<[string, number]>) {
    for (const s of this.sections.values()) s.wait = 0;
    let n = 0;
    for (const [k, c] of list) { n += c; const s = this.sections.get(k || "other") ?? { read: 0, wait: 0, bad: new Set<number>(), newest: 0 }; s.wait = c; this.sections.set(k || "other", s); }
    this.total = Math.min(this.o.max, this.read + n);
  }
  sample(list: Array<{ pattern: string; found: number; estimate: number }>, picks: Array<{ pattern: string; bad: boolean }>) {
    const arm = (k: string) => { let a = this.arms.get(k); if (!a) this.arms.set(k, (a = { reads: [], found: 0, expected: 0 })); return a; };
    for (const p of picks) arm(p.pattern).reads.push(p.bad);
    for (const e of list) { const a = arm(e.pattern); a.found = e.found; a.expected = e.estimate; }
  }
  pause(on: boolean) { if (on && !this.paused) this.idle = Date.now(); this.paused = on; if (!on) this.times = []; }
  get rate() { const a = this.times; return a.length < 5 ? 0 : (a.length - 1) / Math.max(0.5, (a.at(-1)! - a[0]!) / 1000); }
  get passed() { return this.o.spentBefore + ((this.paused ? this.idle : Date.now()) - this.t0) / 1000; }
  get left(): number | null { const r = this.rate; return r && this.total ? Math.max(0, this.total - this.read) / r : null; }

  private head(): string[] {
    const total = Math.max(this.total, this.read), left = this.left;
    return [`  ${bar(total ? this.read / total : 0, Math.min(60, size().cols - 30))}  ${num(this.read)} ${dim("of")} ${num(total)}`,
      this.paused ? `  ${yellow("Paused.")} ${dim("gllmolfar resume goes on")}` : this.note ? `  ${this.note}` : `  ${left === null ? "" : `about ${span(left)} left · `}${this.rate ? `${this.rate.toFixed(1)} pages/s · ` : ""}${clock(this.passed)} passed`, ""];
  }
  /** At most six rows: the five largest sections and the rest together. */
  private groups(): Array<{ name: string; s: Section }> {
    const all = [...this.sections].map(([name, s]) => ({ name, s })).sort((a, b) => b.s.read + b.s.wait - (a.s.read + a.s.wait));
    if (all.length <= 6) return all;
    const rest: Section = { read: 0, wait: 0, bad: new Set(), newest: 0 };
    for (const { s } of all.slice(5)) { for (const b of s.bad) rest.bad.add(rest.read + b); rest.read += s.read; rest.wait += s.wait; rest.newest = Math.max(rest.newest, s.newest); }
    return [...all.slice(0, 5), { name: "other", s: rest }];
  }
  /** The site in one picture: a block of columns for each section, one pixel for one page or for several on a large site. */
  private map(height: number, done: boolean): string[] {
    const g = this.groups(), cols = size().cols - 5; if (!g.length) return [];
    // a small site is a low, wide picture and not one thin column
    const all = g.reduce((n, x) => n + x.s.read + x.s.wait, 0); height = Math.min(height, Math.max(8, Math.ceil(Math.sqrt(all / 2) / 2) * 2));
    let per = 1; const width = (k: number) => g.reduce((t, x) => t + Math.max(1, Math.ceil((x.s.read + x.s.wait) / k / height)) + 2, -2);
    while (width(per) > cols && per < 1e6) per = Math.ceil(per * 1.25);
    const p = new Pixels(width(per), height); let left = 0;
    g.forEach(({ s }, gi) => {
      const n = Math.max(1, Math.ceil((s.read + s.wait) / per)), read = s.read / per, bad = new Set([...s.bad].map((b) => Math.floor(b / per)));
      for (let i = 0; i < n; i++) {
        const d = read - i, hot = !done && Date.now() - s.newest < 1500;
        const c: RGB = d <= 0 ? WAIT : bad.has(i) ? RED : hot && d < 4 ? WHITE : hot && d < 26 ? BLUE : mix(BLUE, 0.62 + 0.14 * noise(i + gi * 99));
        p.set(left + Math.floor(i / height), i % height, c);
      }
      left += Math.ceil(n / height) + 2;
    });
    return p.lines();
  }
  private smartRows(room: number): string[] {
    const v = [...this.arms].sort((a, b) => b[1].reads.length - a[1].reads.length).slice(0, 6); if (!v.length) return [];
    const each = Math.max(1, Math.min(4, Math.floor(room / v.length) - 1)), H = each * 2, W = Math.max(16, Math.min(76, size().cols - 54)), L: string[] = [];
    for (const [k, a] of v) {
      const per = Math.max(1, Math.ceil(a.reads.length / (W * H))), p = new Pixels(W, H);
      for (let i = 0; i < W * H; i++) { const part = a.reads.slice(i * per, (i + 1) * per); if (!part.length) { if (i < H) p.set(0, i, WAIT); continue; } p.set(Math.floor(i / H), i % H, part.includes(true) ? RED : mix(BLUE, 0.72)); }
      const name = cut(plain(k.replace(/^[^/]+/, "") || "/"), 18), text = `${num(a.reads.length)} read${a.reads.length >= 20 && a.expected ? `, about ${num(a.expected)} to fix` : ""}`;
      p.lines("").forEach((l, i) => L.push(`  ${padR(i === 0 ? name : "", 20)}${padR(l, W)}${i === 0 ? `  ${dim(text)}` : ""}`));
      if (each > 1) L.push("");
    }
    return L;
  }

  lines(done = false): string[] {
    const { rows } = size(), head = this.head(), g = this.groups(), foot: string[] = [];
    if (!done) { foot.push("", this.last ? `  ${this.last.status === 200 ? dim("200") : red(padL(this.last.status || "---", 3))}  ${padL(num(this.last.ms), 5)} ms  ${cut(pathOf(this.last.url), size().cols - 20)}` : "", `  ${dim("Ctrl+C stops. The same command goes on from here.")}`); }
    if (done) head.length = 0;
    if (this.o.smart) return [...head, ...this.smartRows(rows - head.length - foot.length - 2), ...foot];
    const w = Math.max(11, ...g.map((x) => Math.min(24, x.name.length))) + 1, room = rows - head.length - g.length - foot.length - 4;
    const table = g.map(({ name, s }) => { const t = s.read + s.wait; return `  ${padR(cut(plain(name), w - 1), w)}${bar(s.read / Math.max(1, t), 24)} ${padL(num(s.read), 6)} ${dim(`/ ${padL(num(t), 5)}`)}${!s.wait && s.read ? green(" ready") : ""}`; });
    return [...(room >= 4 ? [...this.map(Math.min(22, room) * 2, done), ""] : []), ...head, ...table, ...foot];
  }
}
