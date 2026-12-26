/** The name in pixels: it gathers from the edges, a light passes over it, and a crawler runs along the links below. */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { VERSION } from "../crawl/ua.js";
import { at, config } from "./store.js";
import { BLUE, dim, green, interactive, Live, mix, Pixels, sleep, type RGB, WHITE } from "./term.js";

const FONT: Record<string, string[]> = {
  G: ["01110", "10001", "10000", "10111", "10001", "10001", "01110"], L: ["10000", "10000", "10000", "10000", "10000", "10000", "11111"],
  M: ["10001", "11011", "10101", "10101", "10001", "10001", "10001"], O: ["01110", "10001", "10001", "10001", "10001", "10001", "01110"],
  F: ["11111", "10000", "10000", "11110", "10000", "10000", "10000"], A: ["01110", "10001", "10001", "11111", "10001", "10001", "10001"],
  R: ["11110", "10001", "10001", "11110", "10100", "10010", "10001"],
};
const dots: Array<[number, number]> = [];
let right = 1;
for (const ch of "GLL MOLFAR") {
  if (ch === " ") { right += 4; continue; }
  FONT[ch]!.forEach((row, y) => [...row].forEach((b, i) => { if (b === "1") dots.push([right + i, y + 3]); }));
  right += 6;
}
const W = right + 1, H = 14, noise = (i: number) => { const z = Math.sin(i * 127.1) * 43758.5453; return z - Math.floor(z); };
/** Seconds until everything is in place. */
export const LOGO_SECONDS = 3;

export function logo(t: number): string[] {
  const p = new Pixels(W, H), ease = (k: number) => 1 - (1 - Math.min(1, Math.max(0, k))) ** 3;
  dots.forEach(([a, b], i) => {
    const k = ease((t - a * 0.022 - noise(i) * 0.35) / 0.7); if (k <= 0) return;
    const sx = noise(i + 9) * W, sy = noise(i + 5) < 0.5 ? -1 : H, glow = k >= 1 ? Math.max(0, 1 - Math.abs(t * 26 - 34 - a) / 5) : 0;
    const c: RGB = k < 1 ? mix(BLUE, 0.35 + 0.5 * k) : glow ? mix(WHITE, glow, BLUE) : mix(BLUE, b < 5 ? 1 : b < 8 ? 0.88 : 0.74);
    p.set(Math.round(sx + (a - sx) * k), Math.round(sy + (b - sy) * k), c);
  });
  const n = W - 2, head = (t - 1) * 24;
  for (let i = 0; i < n; i++) { const d = head - i; if (d >= 0 && (i % 2 === 0 || d < 14)) p.set(i + 1, 12, d < 1 ? WHITE : mix(BLUE, Math.max(0.16, 1 - d / 14))); }
  return p.lines();
}
export async function playLogo() {
  const live = new Live(), t0 = Date.now();
  for (let t = 0; t < LOGO_SECONDS; t = (Date.now() - t0) / 1000) { live.draw(logo(t)); await sleep(40); }
  live.draw(logo(99));
  live.end();
}

/** The version this computer has greeted; "" for none. True when it is this one. */
export function greeted(): { same: boolean; before: string } {
  let before = ""; try { before = readFileSync(at("version"), "utf8").trim(); } catch { /* the first time */ }
  if (before !== VERSION) try { mkdirSync(at(), { recursive: true }); writeFileSync(at("version"), VERSION); } catch { /* a read-only home: greeted again next time */ }
  return { same: before === VERSION, before };
}
/** Once after an installation or an update, before the first command. npm hides what a package prints while it installs. */
export async function greet(): Promise<void> {
  if (!interactive() || !process.stdout.isTTY) return;
  const g = greeted(); if (g.same) return;
  process.stdout.write("\n"); await playLogo();
  process.stdout.write(`\n  ${green(g.before || config() ? "Updated." : "Installed.")} GLLmolfar ${VERSION}${g.before ? dim(`, was ${g.before}`) : ""}\n\n`);
}
