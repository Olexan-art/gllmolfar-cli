/** A page as the model sees it: the numbers of its vector as pixels, one page flowing into the next while pages are read. */
import { BLUE, cut, dim, LINK, mix, Pixels, size } from "./term.js";
import { pathOf } from "./reports.js";

const W = 48, FLOW = 450;
export class Print {
  private from: Float32Array | null = null;
  private to: Float32Array | null = null;
  private url = "";
  private at = 0;
  /** How far the picture has flowed from the page before to this one. */
  private share() { const k = Math.min(1, (Date.now() - this.at) / FLOW); return k * k * (3 - 2 * k); }
  show(url: string, v: Float32Array) {
    // a page that comes in the middle of a flow takes over from what is on the screen
    if (this.to && this.to.length === v.length) { const k = this.share(), a = this.from ?? this.to, b = this.to; this.from = b.map((x, i) => a[i]! + (x - a[i]!) * k); } else this.from = null;
    this.to = v; this.url = url; this.at = Date.now();
  }
  lines(): string[] {
    const v = this.to; if (!v) return [];
    const h = Math.max(2, Math.min(16, Math.ceil(v.length / W / 2) * 2)), p = new Pixels(W, h), k = this.share(), scale = Math.sqrt(v.length) / 2.4;
    for (let i = 0; i < W * h && i < v.length; i++) {
      const a = this.from?.[i] ?? 0, x = (a + (v[i]! - a) * k) * scale, y = Math.floor(i / W);
      p.set(i % W, y, mix(x < 0 ? LINK : BLUE, 0.07 + 0.93 * Math.min(1, Math.abs(x)) ** 1.5));
    }
    return ["", ...p.lines(), `  ${dim(`${cut(pathOf(this.url), Math.max(20, size().cols - 34))} as the model sees it`)}`];
  }
}
