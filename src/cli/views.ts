/** Pictures of what the model read: the site around its subject, titles against texts, topics as islands. Data first, drawing second. */
import type { PageRecord } from "../crawl/record.js";
import { MODELS } from "../embed/models.js";
import { pca2d } from "../topics/pca.js";
import { mainHost, realPairs, sectioner } from "./checks.js";
import { next, pathOf, print, save, scope, speakOf } from "./reports.js";
import { bar, BLUE, cut, dim, green, len, LINK, mix, num, padL, padR, paint, Pixels, plain, play, plural, RED, red, size, utf8, WAIT, WHITE, YELLOW, yellow, type RGB } from "./term.js";
import { readPages, readTopics, readVectors, Say, type Headings, type Meta } from "./store.js";

const noise = (i: number) => { const z = Math.sin(i * 127.1) * 43758.5453; return z - Math.floor(z); };
const ease = (k: number) => { const x = Math.min(1, Math.max(0, k)); return x * x * (3 - 2 * x); };
const INK: RGB = [213, 216, 223];
const strong = (s: string) => paint(s, WHITE), ink = (s: string) => paint(s, INK), block = (c: RGB) => paint(utf8 ? "█" : "#", c);
/** The picture and the words beside it, or the words under it where the console is narrow. */
const wide = () => size().cols >= 96;
export const beside = (left: string[], right: string[], w: number): string[] => (wide() ? Array.from({ length: Math.max(left.length, right.length) }, (_, i) => `${padR(left[i] ?? "", w + 2)}   ${right[i] ?? ""}`.trimEnd()) : [...left, "", ...right.map((l) => (l ? `  ${l}` : l))]);
const room = (w: number) => (wide() ? size().cols - w - 6 : size().cols - 3);
export const modelName = (tag: string) => { const id = tag.split("|")[0]!.split("@")[0]!; return Object.values(MODELS).find((m) => m.id === id)?.name ?? plain(id); };
const pagesOf = (m: Meta) => { const p = readPages(m.id); speakOf(mainHost(p)); return p; };
const topics = (m: Meta) => { const a = readTopics(m.id); if (!a) throw new Say("This crawl has no topics yet.", "gllmolfar topics"); return a; };

/* ---------- embed --view site ---------- */
/** A list in --json has an end and says how long it is: 50 unless --top says more; --out has them all. */
export function first<T extends { pages: unknown[] }>(d: T, top = 50): T & { pages_total: number } { return { ...d, pages_total: d.pages.length, pages: d.pages.slice(0, top) }; }
export function siteData(m: Meta) {
  const a = topics(m), cutAt = a.offTopicBelow ?? null, name = new Map(a.clusters.map((c) => [c.id, c.label]));
  if (!a.siteFit) throw new Say("These topics were made by an older version.", "gllmolfar embed");
  const pages = Object.entries(a.siteFit).map(([url, fit]) => ({ url, fit, topic: name.get(a.assign[url] ?? -1) ?? null, off_topic: cutAt !== null && fit < cutAt })).sort((x, y) => x.fit - y.fit || (x.url < y.url ? -1 : 1));
  const n = pages.length, mid = n % 2 ? pages[n >> 1]!.fit : n ? (pages[n / 2 - 1]!.fit + pages[n / 2]!.fit) / 2 : 0;
  return { crawl: m.id, site: m.site, usual_fit: +mid.toFixed(3), off_topic_below: cutAt, off_topic: pages.filter((p) => p.off_topic).length, pages };
}
const RW = 54, RH = 30, RING = 0.68;
export async function showSite(m: Meta, top: number) {
  pagesOf(m);
  const d = siteData(m), n = d.pages.length, model = readVectors(m.id)?.model; if (!n) throw new Say("No page of this crawl was read by the model.", "gllmolfar embed");
  const best = d.pages[n - 1]!.fit, low = d.pages[0]!.fit, edge = d.off_topic_below ?? low - 0.001;
  // the best page stands near the middle, the cut is the ring, the farthest page is at the rim
  const far = (f: number) => (f >= edge ? 0.12 + (RING - 0.16) * Math.min(1, (best - f) / Math.max(1e-6, best - edge)) : RING + 0.05 + (1 - RING - 0.05) * ((edge - f) / Math.max(1e-6, edge - low)));
  // a topic is a slice of the circle, as wide as it has pages
  const size_ = new Map<string, number>(); for (const p of d.pages) size_.set(p.topic ?? "", (size_.get(p.topic ?? "") ?? 0) + 1);
  const start = new Map<string, number>(); let sum = 0; for (const [k, c] of [...size_].sort((x, y) => y[1] - x[1])) { start.set(k, sum / n); sum += c; }
  const dots = d.pages.map((p, i) => ({ r: far(p.fit), a: 2 * Math.PI * (start.get(p.topic ?? "")! + (noise(i) * size_.get(p.topic ?? "")!) / n), off: p.off_topic, i })).reverse();
  const draw = (t: number): string[] => {
    const p = new Pixels(RW, RH), cx = (RW - 1) / 2, cy = (RH - 1) / 2;
    const put = (r: number, a: number, c: RGB) => p.set(Math.round(cx + Math.cos(a) * r * cx), Math.round(cy + Math.sin(a) * r * cy), c), wave = (t - 1.1) * 1.5;
    const ring = (r: number, c: RGB, gap: number, share: number) => { const s = 240; for (let i = 0; i < s * share; i++) if (Math.floor((i * 40) / s) % gap === 0) put(r, (2 * Math.PI * i) / s - Math.PI / 2, c); };
    ring(1, WAIT, 1, 1);
    if (d.off_topic_below !== null) ring(RING, mix(YELLOW, 0.7), 2, Math.min(1, Math.max(0, t / 0.9)));
    // pages fall in from the rim along a spiral, the closest to the subject first; then a wave from the middle finds the strangers
    for (const x of dots) {
      const k = ease((t - 0.55 * (1 - (x.i + 1) / n)) / 0.8); if (k <= 0) continue;
      const lit = Math.max(0, 1 - Math.abs(wave - x.r) / 0.09), own = x.off ? (wave >= x.r ? RED : mix(BLUE, 0.6)) : x.r < 0.36 ? BLUE : x.r < 0.52 ? mix(BLUE, 0.72) : mix(LINK, 0.62);
      put(x.r + (1 - k) * (1 - x.r), x.a + (1 - k) * 2.2, k < 1 ? mix(BLUE, 0.3 + 0.5 * k) : Number.isFinite(wave) && lit > 0 ? mix(WHITE, lit * 0.8, own) : own);
    }
    for (const [x, y] of [[0, 0], [1, 0], [0, 1], [1, 1]] as const) p.set(Math.floor(cx) + x, Math.floor(cy) + y, WHITE);
    const w = room(RW), off = d.pages.filter((x) => x.off_topic), dot = utf8 ? "●" : "@", R = [
      `${strong("SITE EMBEDDING")}  ${dim("what the whole site is about")}`, dim(`usual fit ${d.usual_fit.toFixed(2)}${d.off_topic_below === null ? "" : ` · far from the subject below ${d.off_topic_below.toFixed(2)}`}`), "",
      `${strong(dot)} ${ink("the subject of the site")}   ${block(BLUE)} ${ink(plural(n - d.off_topic, "page"))}`,
      ...(d.off_topic_below === null ? [dim("Too few pages to say which are far: it takes 20.")] : [`${paint(utf8 ? "◌" : "o", YELLOW)} ${ink("where \"far\" starts")}        ${block(RED)} ${ink(`${plural(d.off_topic, "page")} beyond it`)}`]), ""];
    if (off.length) { R.push(dim("FIT    FAR FROM THE SUBJECT")); for (const x of off.slice(0, top)) R.push(`${red(x.fit.toFixed(2))}   ${ink(cut(pathOf(x.url), Math.max(20, w - 7)))}`); if (off.length > top) R.push(dim(`       and ${num(off.length - top)} more, --top ${off.length} shows them`)); }
    else if (d.off_topic_below !== null) R.push(green("Every page keeps to the subject."));
    R.push("", next("gllmolfar embed --view headings").trimStart());
    if (model) R.push("", dim(`Read by ${modelName(model)}`));
    return ["", ...beside(p.lines(), R, RW)];
  };
  await play(2.1, draw);
  const s = scope(m); if (s) print([dim(`  ${s}`)]);
}

/* ---------- embed --view headings ---------- */
export type Fit = "strong" | "ok" | "vague" | "mismatch";
/**
 * Where the classes part. Measured with EmbeddingGemma on 500 pages in several languages: a heading and its own text
 * are 0.71 alike, and only two were under 0.52, both with a title that tells little; a heading and the text of
 * another page are 0.38 alike, "Welcome!" and any text 0.15.
 */
export const FITS = { strong: 0.7, ok: 0.52, vague: 0.4 };
export const fitOf = (v: number): Fit => (v >= FITS.strong ? "strong" : v >= FITS.ok ? "ok" : v >= FITS.vague ? "vague" : "mismatch");
const GENERAL = /^(home|homepage|welcome|hello|untitled|index|page|news|blog|article|post|new page|about|test|draft|start)\b[\s!.:#\d-]*$/i;
/** What is wrong with the title, H1 and description, in words. */
export function diagnosis(fit: Fit, p: Pick<PageRecord, "title" | "h1" | "metaDescription">): string {
  const h = p.h1[0]?.trim() ?? "", bad = fit === "vague" || fit === "mismatch";
  if (!h && !p.metaDescription) return "no H1 and no description";
  if (!h) return bad ? "no H1, the title says little" : "fits, but there is no H1";
  if (bad && GENERAL.test(h)) return "the H1 could be on any page";
  if (fit === "mismatch") return "title and H1 speak of something else";
  if (fit === "vague") return p.metaDescription ? "title and H1 say little of the text" : "says little, and no description";
  return fit === "strong" ? "strong match" : "fits";
}
export function headingsData(m: Meta, h: Headings, pages: PageRecord[] = pagesOf(m)) {
  const rows = pages.filter((p) => h.fit[p.url] !== undefined).map((p) => { const v = h.fit[p.url]!, fit = fitOf(v); return { url: p.url, match: v, fit, title: p.title, h1: p.h1[0] ?? "", description: p.metaDescription, diagnosis: diagnosis(fit, p) }; }).sort((a, b) => a.match - b.match || (a.url < b.url ? -1 : 1));
  const count = { strong: 0, ok: 0, vague: 0, mismatch: 0 }; for (const r of rows) count[r.fit]++;
  return { crawl: m.id, site: m.site, model: h.model, compared: rows.length, ...count, pages: rows };
}
const FIT_COLOR: Record<Fit, RGB> = { strong: BLUE, ok: LINK, vague: YELLOW, mismatch: RED };
export async function showHeadings(m: Meta, h: Headings, top: number, file?: string) {
  const pages = pagesOf(m), d = headingsData(m, h, pages), n = d.compared; if (file) save(file, d.pages);
  const W = Math.max(30, Math.min(110, size().cols - 4)), H = 4, cells = W * H, order = pages.filter((p) => h.fit[p.url] !== undefined);
  // one pixel is one page or several, as the crawl found them; then they sort themselves from the best to the worst
  const px = Array.from({ length: cells }, (_, i) => ({ v: h.fit[order[Math.floor((i * n) / cells)]!.url]!, from: i, to: 0 }));
  [...px].sort((a, b) => b.v - a.v || a.from - b.from).forEach((x, i) => { x.to = i; });
  const strip = (t: number) => {
    const p = new Pixels(W, H); for (let i = 0; i < cells; i++) p.set(Math.floor(i / H), i % H, WAIT);
    for (const x of [...px].sort((a, b) => b.v - a.v)) { const k = ease((t - 0.45 - 0.5 * noise(x.from)) / 0.9), c = FIT_COLOR[fitOf(x.v)], a = Math.floor(x.from / H), b = Math.floor(x.to / H); p.set(Math.round(a + (b - a) * k), k < 0.5 ? x.from % H : x.to % H, k >= 1 ? c : mix(c, 0.85)); }
    return p.lines();
  };
  const share = (k: Fit) => { const v = (100 * d[k]) / Math.max(1, n); return `${v > 0 && v < 1 ? "<1" : Math.round(v)}%`; };
  const words: Record<Fit, string> = { strong: "strong", ok: "fit", vague: "vague", mismatch: "about something else" };
  const legend = (Object.keys(words) as Fit[]).filter((k) => d[k]).map((k) => paint(`${share(k)} ${words[k]}`, FIT_COLOR[k])).join("   ");
  const cols = size().cols, full = cols >= 118, bw = cols >= 100 ? 16 : 8, dw = Math.min(36, Math.max(9, ...d.pages.slice(0, top).map((r) => r.diagnosis.length))), left = cols - 3 - 7 - bw - 2 - dw - 2, pw = full ? Math.min(44, Math.floor((left - 2) * 0.55)) : left, hw = full ? Math.min(40, left - 2 - pw) : 0;
  const L = [`  ${legend}`, "", dim(`  ${padR("MATCH", 7)}${padR("", bw + 2)}${padR("PAGE", pw + 2)}${full ? padR("H1", hw + 2) : ""}WHAT IS WRONG`)];
  for (const r of d.pages.slice(0, top)) {
    const c = FIT_COLOR[r.fit], h1 = plain(r.h1) || (r.title ? plain(r.title) : "no H1, no title");
    L.push(`  ${paint(padL(`${Math.round(r.match * 100)}%`, 5), c)}  ${bar(r.match, bw, c)}  ${ink(padR(cut(pathOf(r.url), pw), pw))}  ${full ? `${dim(padR(cut(h1, hw), hw))}  ` : ""}${r.fit === "vague" || r.fit === "mismatch" ? paint(r.diagnosis, c) : dim(r.diagnosis)}`);
  }
  const wrong = d.vague + d.mismatch;
  L.push("", wrong ? `  ${yellow(plural(wrong, "page"))} ${wrong === 1 ? "has" : "have"} a title and H1 that do not say what the page says.` : `  ${green("Good.")} Every title and H1 says what its page says. The weakest are above.`);
  if (file) L.push(`  ${green("Saved")} ${plural(n, "page")} to ${file}`); else if (n > top) L.push(dim(`  ${num(top)} of ${num(n)}, the worst first. --out headings.csv saves them all.`));
  L.push(next("gllmolfar topics --map"));
  await play(2, (t) => ["", ...strip(t), ...L]);
}

/* ---------- topics --map ---------- */
/** Cool tones only: yellow and red mean a warning. */
const TONES: RGB[] = [BLUE, [72, 202, 228], [155, 124, 255], LINK, [58, 168, 160], [58, 98, 214], [214, 168, 255], [120, 150, 190]];
const REST: RGB = [84, 90, 104], MW = 58, MH = 32;
export function mapData(m: Meta, pages: PageRecord[] = pagesOf(m)) {
  const a = topics(m), v = readVectors(m.id); if (!v) throw new Say("The vectors of this crawl are not here.", "gllmolfar embed");
  const xy = pca2d(v.vecs), twins = realPairs(a, pages).sort((x, y) => y.cos - x.cos), clusters = [...a.clusters].sort((x, y) => y.size - x.size || x.id - y.id);
  return {
    crawl: m.id, site: m.site, topics: clusters.map((c) => ({ id: c.id, topic: c.label, pages: c.size, hub: c.pillar })), twins: twins.map((t) => ({ a: t.a, b: t.b, alike_percent: Math.floor(t.cos * 100) })), outside: v.ids.filter((u) => (a.assign[u] ?? -1) < 0).length,
    pages: v.ids.map((url, i) => ({ url, topic: a.assign[url] ?? -1, fit: +(a.fit[url] ?? 0).toFixed(3), x: +xy[i]![0].toFixed(4), y: +xy[i]![1].toFixed(4) })),
  };
}
export interface Place { url: string; x: number; y: number; island: number }
/**
 * Topics as islands. The islands stand as their topics are to each other (the middle of each topic's pages on the
 * plane), pushed apart until none covers another; on an island the pages stand as seeds in a sunflower, those that fit the topic best in the middle.
 * The plane alone draws one cloud: two directions of 768 cannot part ten topics.
 */
export function islands(d: ReturnType<typeof mapData>, w = MW, h = MH, most = 10): { places: Place[]; per: number } {
  const known = new Set(d.topics.slice(0, most).map((t) => t.id)), groups = d.topics.slice(0, most).map((t) => d.pages.filter((p) => p.topic === t.id)), rest = d.pages.filter((p) => !known.has(p.topic)); if (rest.length) groups.push(rest);
  const n = d.pages.length, per = Math.max(1, Math.ceil(n / (w * h * 0.42))), area = Math.min(1.7, (w * h * 0.5) / Math.max(1, groups.reduce((t, g) => t + Math.ceil(g.length / per), 0)));
  const I = groups.map((g) => { const c = [0, 1].map((k) => g.reduce((t, p) => t + (k ? p.y : p.x), 0) / Math.max(1, g.length)) as [number, number]; return { g, x: c[0], y: c[1], r: Math.max(1.2, Math.sqrt((Math.ceil(g.length / per) * area) / Math.PI)) }; });
  const lo = (k: "x" | "y") => Math.min(...I.map((i) => i[k])), hi = (k: "x" | "y") => Math.max(...I.map((i) => i[k])), [x0, x1, y0, y1] = [lo("x"), hi("x"), lo("y"), hi("y")];
  for (const i of I) { i.x = x1 > x0 ? ((i.x - x0) / (x1 - x0)) * (w - 1) : w / 2; i.y = y1 > y0 ? ((i.y - y0) / (y1 - y0)) * (h - 1) : h / 2; }
  for (let round = 0; round < 400; round++) {
    let moved = false;
    for (let a = 0; a < I.length; a++) for (let b = a + 1; b < I.length; b++) {
      const p = I[a]!, q = I[b]!, need = p.r + q.r + 1.6; let dx = q.x - p.x, dy = q.y - p.y, dist = Math.hypot(dx, dy); if (dist >= need) continue;
      if (dist < 0.01) { dx = Math.cos(a + b); dy = Math.sin(a + b); dist = 1; }
      const k = (need - Math.hypot(q.x - p.x, q.y - p.y)) / 2 / dist; p.x -= dx * k; p.y -= dy * k; q.x += dx * k; q.y += dy * k; moved = true;
    }
    for (const i of I) { i.x = Math.min(w - 1 - i.r, Math.max(i.r, i.x)); i.y = Math.min(h - 1 - i.r, Math.max(i.r, i.y)); }
    if (!moved) break;
  }
  const taken = new Set<number>(), places: Place[] = [];
  I.forEach((s, island) => {
    const hub = d.topics[island]?.hub, own = [...s.g].sort((a, b) => Number(b.url === hub) - Number(a.url === hub) || b.fit - a.fit), cells = Math.ceil(own.length / per);
    for (let c = 0; c < cells; c++) {
      const r = s.r * Math.sqrt(c / cells), a = c * 2.39996, tx = s.x + Math.cos(a) * r, ty = s.y + Math.sin(a) * r;
      // the nearest free pixel, so no page hides another
      let best = -1, far = Infinity; for (let q = 0; q < 12 && best < 0; q++) for (let y = Math.round(ty) - q; y <= Math.round(ty) + q; y++) for (let x = Math.round(tx) - q; x <= Math.round(tx) + q; x++) { if (x < 0 || y < 0 || x >= w || y >= h || taken.has(y * w + x)) continue; const e = (x - tx) ** 2 + (y - ty) ** 2; if (e < far) { far = e; best = y * w + x; } }
      if (best < 0) best = Math.max(0, Math.min(h - 1, Math.round(ty))) * w + Math.max(0, Math.min(w - 1, Math.round(tx)));
      taken.add(best); for (const o of own.slice(c * per, (c + 1) * per)) places.push({ url: o.url, x: best % w, y: Math.floor(best / w), island });
    }
  });
  return { places, per };
}
export async function showMap(m: Meta) {
  const pages = pagesOf(m), d = mapData(m, pages); if (!d.topics.length) return print(["", `  Too few pages to group: ${plural(d.pages.length, "page")} read. Topics need about a dozen.`]);
  const { places, per } = islands(d), sec = sectioner(pages), hubs = new Set(d.topics.slice(0, 10).map((t) => t.hub)), twin = new Set(d.twins.flatMap((t) => [t.a, t.b])), tone = (i: number) => (i < Math.min(10, d.topics.length) ? TONES[i] ?? mix(TONES[i - TONES.length]!, 0.55) : REST);
  // before the topics the pages stand by folder, as the crawl drew them: what moves is the difference between folders and meaning
  const by = new Map<string, Place[]>(); for (const p of places) { const k = sec(p.url), l = by.get(k); if (l) l.push(p); else by.set(k, [p]); }
  const folders = [...by].sort((a, b) => b[1].length - a[1].length), home = new Map<string, [number, number]>(), tall = 20; let squeeze = per;
  const across = (q: number) => folders.reduce((t, [, l]) => t + Math.ceil(l.length / q / tall) + 1, 0); while (across(squeeze) > MW && squeeze < 1e5) squeeze++;
  let left = 0; for (const [, l] of folders) { l.forEach((p, i) => { const c = Math.floor(i / squeeze); home.set(p.url, [Math.min(MW - 1, left + Math.floor(c / tall)), (MH - tall) / 2 + (c % tall)]); }); left += Math.ceil(l.length / squeeze / tall) + 1; }
  const rank = (p: Place) => (hubs.has(p.url) ? 2 : twin.has(p.url) ? 1 : 0), order = [...places].sort((a, b) => rank(a) - rank(b));
  const draw = (t: number): string[] => {
    const p = new Pixels(MW, MH), w = room(MW), nw = Math.min(30, Math.max(10, ...d.topics.slice(0, 10).map((x) => x.topic.length)), Math.max(14, w - 20)), R: string[] = [];
    order.forEach((q, i) => {
      const k = ease((t - 0.6 - 0.5 * noise(i)) / 1), [hx, hy] = home.get(q.url)!, c = k >= 1 ? (hubs.has(q.url) ? WHITE : twin.has(q.url) ? RED : tone(q.island)) : mix(tone(q.island), k, mix(BLUE, 0.62 + 0.14 * noise(i + 99)));
      // a page flies in an arc, so the crossing streams can be told apart
      const bend = Math.sin(k * Math.PI) * (noise(i + 7) - 0.5) * 6; p.set(Math.round(hx + (q.x - hx) * k), Math.round(hy + (q.y - hy) * k + bend), c);
    });
    for (const q of places) if (hubs.has(q.url) && t > 1.9) { p.set(q.x, q.y, WHITE); }
    R.push(`${strong("TOPIC MAP")}  ${dim("pages that say alike stand together")}`, dim(`${plural(d.topics.length, "topic")} · ${plural(d.pages.length, "page")}${d.twins.length ? ` · ${plural(d.twins.length, "pair")} of twins` : ""}${per > 1 ? ` · a pixel is ${per} pages` : ""}`), "");
    d.topics.slice(0, 10).forEach((x, i) => { const s = `${block(tone(i))} ${ink(padR(cut(plain(x.topic), nw), nw))} ${padL(num(x.pages), 5)}`; R.push(`${s} ${w - len(s) > 12 ? dim(cut(pathOf(x.hub), w - len(s) - 2)) : ""}`); });
    const more = d.topics.length - 10, rest = d.pages.length - d.topics.slice(0, 10).reduce((s, x) => s + x.pages, 0); if (rest > 0) R.push(`${block(REST)} ${dim(more > 0 ? `${num(more)} more topics and pages in none, ${num(rest)}` : `${plural(rest, "page")} in no topic`)}`);
    R.push("", `${strong(utf8 ? "■" : "@")} ${ink("the topic's hub, the page most linked to")}`); if (d.twins.length) R.push(`${block(RED)} ${ink("twins, pages that say the same")}`);
    if (d.twins.length) { R.push("", dim("CLOSEST TWINS")); for (const x of d.twins.slice(0, 3)) R.push(`${yellow(padL(`${x.alike_percent}%`, 4))} ${ink(cut(pathOf(x.a), w - 6))}`, `     ${ink(cut(pathOf(x.b), w - 6))}`); }
    R.push("", next(d.twins.length ? "gllmolfar twins" : "gllmolfar embed --view site").trimStart());
    return ["", ...beside(p.lines(), R, MW)];
  };
  await play(2.3, draw);
}
