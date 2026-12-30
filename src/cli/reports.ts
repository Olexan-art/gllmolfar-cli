/** The reports: each is a function from a saved crawl to plain data, and one that draws the data in a console. */
import { writeFileSync } from "node:fs";
import { extname } from "node:path";
import type { PageRecord } from "../crawl/record.js";
import { bar, blue, cut, dim, green, link, num, padL, padR, plain, plural, red, secs, size, yellow } from "./term.js";
import { BROKEN, CHECKS, checkOf, detail, findAll, realPairs, scoreParts, sectioner, siteScore, mainHost, atLimit, unchecked, type Found } from "./checks.js";
import { isVariant } from "../crawl/variants.js";
import { siteHost } from "../crawl/lib/sameSite.js";
import { previous, readPages as pagesOf, readTopics, Say, sizeOf, type Meta } from "./store.js";

let main = "";
/** The host whose addresses are shown without it. */
export const speakOf = (host: string) => { main = host; };
const readPages = (id: number) => { const p = pagesOf(id); speakOf(mainHost(p)); return p; };
export const pathOf = (u: string) => { try { const x = new URL(u), h = siteHost(u); return plain((main && h !== main ? h : "") + decodeURI(x.pathname) + x.search); } catch { return plain(u); } };
const out = (lines: string[]) => process.stdout.write(lines.join("\n") + "\n");
export const print = out;
/** The line under a report that names what to do next. */
export const next = (cmd: string, why = "") => `  Next: ${link(cmd)}${why ? ` ${dim(why)}` : ""}`;

/** A cell for a spreadsheet: quoted when it must be, and never read as a formula. */
function cell(v: unknown): string {
  let s = Array.isArray(v) ? v.join(" | ") : v === null || v === undefined ? "" : String(v);
  if (typeof v !== "number" && /^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
export const csv = (rows: Array<Record<string, unknown>>) => { const k = Object.keys(rows[0] ?? {}); return "\ufeff" + [k.join(","), ...rows.map((r) => k.map((x) => cell(r[x])).join(","))].join("\r\n") + "\r\n"; };
export function save(path: string, rows: Array<Record<string, unknown>>) {
  const e = extname(path).toLowerCase();
  if (!/^\.(csv|json|jsonl)$/.test(e)) throw new Say(`--out needs a name ending in .csv, .json or .jsonl, not ${path}`);
  writeFileSync(path, e === ".json" ? JSON.stringify(rows, null, 1) + "\n" : e === ".jsonl" ? rows.map((r) => JSON.stringify(r) + "\n").join("") : csv(rows));
}
/** The page table of --out: the columns a person sorts and filters by. */
export const pageRow = (p: PageRecord) => ({
  url: p.url, status: p.status, answer_ms: p.responseMs, title: p.title, description: p.metaDescription, h1: p.h1, words: p.wordCount, language: p.lang,
  in_search: p.indexable, why_not: p.indexable ? "" : p.indexabilityStatus, canonical: p.canonical, redirects_to: p.redirectChain.length ? p.finalUrl : "", clicks_from_home: p.depth,
  links_in: p.inlinks, pages_linking: p.uniqueInlinks, weight_percent: p.pagerank === undefined ? "" : +(p.pagerank * 100).toFixed(4), score: p.linkScore, links_out: p.internalOutlinkCount ?? p.internalOutlinks.length, external_links: p.externalOutlinkCount ?? p.externalOutlinks.length,
  in_sitemap: p.inSitemap, schema_types: p.schemaTypes, schema_missing: p.schemaErrors ?? [], content_type: p.contentType, bytes: p.sizeBytes, error: p.error ?? "",
});

/** The section where most of these pages are. */
function mostly(pages: PageRecord[], sec: (u: string) => string): string {
  const m = new Map<string, number>(); for (const p of pages) m.set(sec(p.url), (m.get(sec(p.url)) ?? 0) + 1);
  return [...m].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "";
}
/** Said where empty app pages are found, so nobody takes the crawler for broken. */
export const JS_NOTE = ["These pages are rendered by JavaScript: the server sends them without their text (no SSR). This crawler reads", "what the server sends, and so do many AI crawlers. GLLmolfar Desktop can open such pages in a browser:", "https://www.getlooploop.com/gllmolfar"];
/** What part of the site a report speaks for, when it is not all of it. */
export function scope(m: Meta): string | null {
  const s = m.summary;
  if (m.state !== "done") return `This crawl was stopped after ${num(m.pages)} pages. The same crawl command goes on from there.`;
  if (s?.order === "smart") return `A smart scan: ${num(m.pages)} pages read of ${num(s.sampleTotals?.found ?? m.pages)} known.`;
  if (atLimit(s)) return `The crawl read ${num(m.pages)} pages and stopped at its limit.`;
  return null;
}

/** Addresses with parameters the crawl did not ask for, by pattern: the pages it read there name the address without them. */
export const leftOutData = (m: Meta) => ({ addresses: m.summary?.variantsLeftOut ?? 0, patterns: (m.summary?.variants ?? []).map((v) => ({ pattern: v.pattern.replace(/^www[.]/, "").startsWith(m.site + "/") ? v.pattern.replace(/^[^/]+/, "") : v.pattern, read: v.read, left_out: v.skipped })) });
export const leftOutLine = (m: Meta) => `${plural(leftOutData(m).addresses, "address", "addresses")} with parameters left out: such pages name the address without them as the main one`;
/** Whether a crawl may have left this address out so. */
export const leftOut = (m: Meta, url: string) => !!m.summary?.variants?.length && isVariant(url);

export function errorsData(m: Meta) {
  const pages = readPages(m.id), a = readTopics(m.id), found = findAll(pages, m, a), sec = sectioner(pages);
  const row = (c: { key: string; what: string; first: boolean; note?: string }) => { const l = found.get(c.key)!; return { check: c.key, what: c.what, pages: l.length, fix: c.first ? "first" : "later", mostly: mostly(l, sec), ...(c.key === "js" && l.length ? { note: JS_NOTE.join(" ") } : {}) }; };
  const all = [row(BROKEN), ...CHECKS.map(row)], { score, taken, ceiling } = scoreParts(found, pages.length, !!unchecked("orphans", m)), one = (n: number) => +n.toFixed(1);
  return { crawl: m.id, site: m.site, date: m.startedAt, pages: pages.length, scope: scope(m), ...(m.summary?.variants?.length ? { left_out_parameters: leftOutData(m) } : {}), score, score_taken: { critical: one(taken.critical), speed: one(taken.speed), content: one(taken.content), technical: one(taken.technical) }, score_ceiling: one(ceiling), embeddings: !!a, checks: all.filter((c) => c.pages || c.check === "broken"), found, records: pages };
}
/** What a person sees: the score, and what took the rest. */
function scoreLine(d: ReturnType<typeof errorsData>): string {
  const lost = Object.entries(d.score_taken).filter(([, n]) => n >= 0.5).sort((a, b) => b[1] - a[1]), capped = d.score_ceiling < 100 - Object.values(d.score_taken).reduce((a, b) => a + b, 0);
  const why = capped ? `only ${Math.floor(d.score_ceiling)}% of the pages could be read` : lost.map(([k, n]) => `${k} -${Math.round(n)}`).join(", ");
  return `  ${d.scope ? "Score (sample)" : "Score"}: ${blue(String(d.score))}/100${why ? dim(`   ${why}`) : ""}`;
}
export function showErrors(m: Meta) {
  const d = errorsData(m), b = d.checks[0]!, rest = d.checks.slice(1), L: string[] = ["", scoreLine(d), ""];
  L.push(`  ${b.pages ? red(padL(num(b.pages), 3)) : green("  0")}  broken pages (4xx, 5xx, no answer, redirect loops)${b.pages ? dim(`   mostly in ${b.mostly}`) : ""}`, "");
  if (rest.length || !d.embeddings) {
    L.push(dim(`  ${padR("", 9)}  ${padR("CHECK", 10)} ${padR("WHAT", 40)} ${padL("PAGES", 6)}   MOSTLY IN`));
    const line = (c: { check: string; what: string; pages: number; fix: string; mostly: string }) => L.push(`  ${c.fix === "first" ? yellow("fix first") : dim("later    ")}  ${link(padR(c.check, 10))} ${padR(c.what, 40)} ${padL(num(c.pages), 6)}   ${dim(c.mostly)}`);
    const first = rest.filter((c) => c.fix === "first"); first.forEach(line);
    if (!d.embeddings) L.push(`  ${dim("not read ")}  ${link(padR("twins", 10))} ${padR("say the same as another page", 40)} ${padL("", 6)}   ${dim("needs embeddings: gllmolfar topics")}`);
    rest.filter((c) => c.fix !== "first").forEach(line);
  }
  if (rest.some((c) => c.check === "js")) L.push("", ...JS_NOTE.map((x) => `  ${dim(x)}`));
  if (d.scope) L.push("", `  ${dim(d.scope)}`);
  if (d.left_out_parameters) L.push("", `  ${dim(leftOutLine(m))}`);
  const top = b.pages ? b : rest[0];
  L.push("", top ? next(`gllmolfar errors ${top.check}`, "shows the pages") : `  ${green("Nothing to fix was found.")}`);
  out(L);
}

export function errorPages(m: Meta, key: string) {
  const c = checkOf(key);
  if (!c) throw new Say(`There is no check "${key}".`, `gllmolfar errors   (the checks: broken, ${CHECKS.map((x) => x.key).join(", ")})`);
  const d = errorsData(m), list = [...d.found.get(key)!];
  if (key === "twins" && !d.embeddings) throw new Say("Look-alike pages are found by embeddings, and this crawl has none yet.", "gllmolfar topics");
  if (key === "slow") list.sort((a, b) => b.responseMs - a.responseMs);
  else if (key === "sametitle" || key === "samedesc" || key === "copies") { const k = (p: PageRecord) => (key === "copies" ? p.contentHash : key === "sametitle" ? p.title : p.metaDescription).toLowerCase(); list.sort((a, b) => (k(a) < k(b) ? -1 : k(a) > k(b) ? 1 : b.inlinks - a.inlinks)); }
  else list.sort((a, b) => b.inlinks - a.inlinks);
  // a broken page is repaired on the pages that link to it, so those are named
  const from = new Map<string, string[]>();
  if (key === "broken" || key === "redirects" || key === "gone") { const want = new Set(list.map((p) => p.url)); for (const p of d.records) for (const u of p.internalOutlinks) if (want.has(u)) { const l = from.get(u) ?? []; if (l.length < 5 && !l.includes(p.url)) l.push(p.url); from.set(u, l); } }
  return { check: c, scope: d.scope, total: list.length, ...(key === "js" && list.length ? { note: JS_NOTE.join(" ") } : {}), pages: list.map((p) => ({ url: p.url, detail: detail(key, p), links_in: p.inlinks, ...(from.has(p.url) ? { linked_from: from.get(p.url)! } : {}) })) };
}
export function showErrorPages(m: Meta, key: string, top: number, file?: string) {
  const d = errorPages(m, key), w = Math.max(40, size().cols - 16);
  if (file) save(file, d.pages);
  if (!d.total) return out(["", `  ${green("None.")} ${d.check.what[0]!.toUpperCase()}${d.check.what.slice(1)}: 0 pages.`]);
  const slow = key === "slow", L = ["", slow ? dim("   TIME   PAGE") : dim(`  ${d.check.what.toUpperCase()}`)];
  let last = "";
  for (const p of d.pages.slice(0, top)) {
    const t = plain(p.detail);
    if (slow) L.push(`  ${yellow(padL(t, 7))}   ${cut(pathOf(p.url), w)}`);
    else if (key === "sametitle" || key === "samedesc") { if (t !== last) L.push(`  ${yellow(cut(t, w))}`); last = t; L.push(`     ${cut(pathOf(p.url), w)}`); }
    else L.push(`  ${cut(pathOf(p.url), w)}${t ? `   ${key === "broken" ? red(t) : dim(cut(t, 80))}` : ""}`);
    if (p.linked_from) L.push(`     ${dim(`linked from ${cut(p.linked_from.map(pathOf).join(", "), w - 14)}`)}`);
  }
  L.push("", file ? `  ${green("Saved")} ${plural(d.total, "page")} to ${file}` : d.total > top ? `  ${num(top)} of ${num(d.total)}. ${dim(`--out ${key}.csv saves them all.`)}` : `  ${plural(d.total, "page")}.`);
  if (key === "js") L.push("", ...JS_NOTE.map((x) => `  ${dim(x)}`));
  if (d.scope) L.push(`  ${dim(d.scope)}`);
  out(L);
}

/** What is new, what is fixed and what is still there since the crawl before. */
export function sinceData(m: Meta, before?: Meta) {
  const p = before ?? previous(m);
  if (!p) throw new Say(`There is no earlier finished crawl of ${m.site} to compare with.`, `gllmolfar crawl ${m.asked.url}`);
  const now = errorsData(m), was = errorsData(p), read = new Set(now.records.map((x) => x.url)), whole = m.state === "done" && !atLimit(m.summary) && m.summary?.order !== "smart";
  const rows = [BROKEN, ...CHECKS].filter((c) => c.key !== "twins" || (now.embeddings && was.embeddings)).map((c) => {
    const a = new Set(now.found.get(c.key)!.map((x) => x.url)), b = new Set(was.found.get(c.key)!.map((x) => x.url));
    // a page this crawl did not read is not a fixed page
    const gone = [...b].filter((u) => !a.has(u)), fixed = gone.filter((u) => (whole && !leftOut(m, u)) || read.has(u));
    return { check: c.key, what: c.what, new: [...a].filter((u) => !b.has(u)), fixed, still: [...a].filter((u) => b.has(u)).length, not_read: gone.length - fixed.length };
  });
  const old = new Set(was.records.map((x) => x.url));
  // both scores are counted from the same checks: one made in a single crawl would move the number with nothing changed on the site
  const part = [m, p].map((x) => !!unchecked("orphans", x)), partial = part.some(Boolean), both = now.embeddings && was.embeddings;
  const count = (d: { found: Found; records: PageRecord[] }) => siteScore(both ? d.found : new Map([...d.found].filter(([k]) => k !== "twins")), d.records.length, partial), a = count(was), b = count(now);
  const score = { before: a, now: b, change: b - a, sample: !!(now.scope || was.scope), left_out: [...(part[0] !== part[1] ? ["orphans", "deep"] : []), ...(now.embeddings !== was.embeddings ? ["twins"] : [])] };
  return { now: m.id, before: p.id, before_date: p.startedAt, score, pages: read.size, pages_before: old.size, new_pages: [...read].filter((u) => !old.has(u)).length, gone_pages: whole ? [...old].filter((u) => !read.has(u) && !leftOut(m, u)).length : null, checks: rows.filter((r) => r.new.length || r.fixed.length || r.still || r.not_read) };
}
export function showSince(m: Meta, before?: Meta) {
  const d = sinceData(m, before), some = d.checks.some((c) => c.not_read);
  const { score: s } = d, by = `(${s.change > 0 ? "+" : ""}${s.change})`;
  const L = ["", `  Crawl ${d.now} against crawl ${d.before} ${dim(`(${d.before_date.slice(0, 10)})`)}`,
    `  ${s.sample ? "Score (sample)" : "Score"}: ${s.before} -> ${s.now} ${s.change > 0 ? green(by) : s.change < 0 ? yellow(by) : dim(by)}${s.left_out.length ? dim(`   without ${s.left_out.join(", ")}: only one of the two crawls has them`) : ""}`, `  ${plural(d.pages, "page")}, was ${num(d.pages_before)} ${dim(`· ${num(d.new_pages)} new${d.gone_pages === null ? "" : `, ${num(d.gone_pages)} gone`}`)}`, "",
    dim(`  ${padR("CHECK", 10)} ${padR("WHAT", 40)} ${padL("NEW", 7)} ${padL("FIXED", 7)} ${padL("STILL", 7)}${some ? padL("NOT READ", 11) : ""}`)];
  for (const c of d.checks) L.push(`  ${link(padR(c.check, 10))} ${padR(c.what, 40)} ${padL(c.new.length ? yellow(num(c.new.length)) : dim("0"), 7)} ${padL(c.fixed.length ? green(num(c.fixed.length)) : dim("0"), 7)} ${padL(num(c.still), 7)}${some ? padL(dim(num(c.not_read)), 11) : ""}`);
  const worst = d.checks.find((c) => c.new.length);
  if (worst) { L.push("", dim(`  New under ${worst.check}:`)); for (const u of worst.new.slice(0, 5)) L.push(`  ${cut(pathOf(u), size().cols - 6)}`); }
  if (!d.checks.length) L.push(`  ${green("Nothing was wrong then, and nothing is now.")}`);
  out(L);
}

const median = (a: number[]) => { const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return !s.length ? 0 : s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2; };
export function sectionsData(m: Meta) {
  const pages = readPages(m.id), sec = sectioner(pages), found = findAll(pages, m, readTopics(m.id)), sum = pages.reduce((t, p) => t + (p.pagerank ?? 0), 0) || 1;
  const bad = new Set(found.get("broken")!.map((p) => p.url)), g = new Map<string, PageRecord[]>();
  for (const p of pages) { const k = sec(p.url), l = g.get(k); if (l) l.push(p); else g.set(k, [p]); }
  return [...g].map(([section, l]) => { const t = l.filter((p) => p.responseMs > 0).map((p) => p.responseMs); return { section, pages: l.length, weight: l.reduce((s, p) => s + (p.pagerank ?? 0), 0) / sum, broken: l.filter((p) => bad.has(p.url)).length, slow: t.length ? t.filter((x) => x > 1000).length / t.length : 0, usual_ms: Math.round(median(t)) }; }).sort((a, b) => b.weight - a.weight || b.pages - a.pages);
}
const pct = (v: number, d = 1) => `${(v * 100).toFixed(d)}%`;
export function showSections(m: Meta, top: number, weight: boolean) {
  const d = weight ? sectionsData(m) : sectionsData(m).sort((a, b) => b.pages - a.pages), v = d.slice(0, top), max = Math.max(...v.map((x) => (weight ? x.weight : x.pages)), 1e-9), w = Math.min(28, Math.max(13, ...v.map((x) => x.section.length)) + 1), broken = d.some((x) => x.broken);
  const L = ["", dim(`  ${padR("SECTION", w)}${weight ? padR("WEIGHT", 26) : padR("", 18)}${padL("PAGES", 7)}${broken ? padL("BROKEN", 9) : ""}${padL("SLOWER THAN 1 S", 19)}${padL("USUAL ANSWER", 16)}`)];
  for (const x of v) { const s = padL(pct(x.slow, 0), 19); L.push(`  ${padR(cut(plain(x.section), w - 1), w)}${bar((weight ? x.weight : x.pages) / max, 16)}${weight ? ` ${padL(pct(x.weight), 6)}   ` : "  "}${padL(num(x.pages), 7)}${broken ? padL(x.broken ? red(num(x.broken)) : dim("0"), 9) : ""}${x.slow > 0.85 ? yellow(s) : s}${padL(secs(x.usual_ms), 16)}`); }
  if (d.length > top) L.push(dim(`  and ${num(d.length - top)} more, --top ${d.length} shows them`));
  if (weight) L.push("", dim("  WEIGHT is the section's share of all link weight on the site."));
  const s = scope(m); if (s) L.push(dim(`  ${s}`));
  out(L);
}
export function depthData(m: Meta) {
  const pages = readPages(m.id), sum = pages.reduce((t, p) => t + (p.pagerank ?? 0), 0) || 1, g = new Map<number, { pages: number; weight: number }>();
  for (const p of pages) { const k = p.depth ?? Infinity, v = g.get(k) ?? { pages: 0, weight: 0 }; v.pages++; v.weight += (p.pagerank ?? 0) / sum; g.set(k, v); }
  return [...g].sort((a, b) => a[0] - b[0]).map(([d, v]) => ({ clicks: Number.isFinite(d) ? d : null, ...v }));
}
export function showDepth(m: Meta) {
  const d = depthData(m), max = Math.max(...d.map((x) => x.weight), 1e-9), name = (c: number | null) => (c === null ? "no path" : c === 0 ? "home" : plural(c, "click"));
  out(["", ...d.map((x) => `  ${padR(name(x.clicks), 9)} ${bar(x.weight / max, 16)} ${padL(pct(x.weight), 6)}  ${dim(`${padL(num(x.pages), 5)} ${x.pages === 1 ? "page" : "pages"}`)}`), ...(scope(m) ? ["", dim(`  ${scope(m)}`)] : [])]);
}

export const rankData = (m: Meta) => readPages(m.id).filter((p) => p.status === 200 || p.inlinks > 0).sort((a, b) => (b.pagerank ?? 0) - (a.pagerank ?? 0)).map((p) => ({ url: p.url, weight_percent: +((p.pagerank ?? 0) * 100).toFixed(4), score: p.linkScore, links_in: p.uniqueInlinks, clicks_from_home: p.depth, status: p.status }));
export function showRank(m: Meta, top: number, file?: string) {
  const d = rankData(m); if (file) save(file, d);
  const v = d.slice(0, top), w = Math.min(Math.max(20, ...v.map((x) => pathOf(x.url).length)), Math.max(20, size().cols - 72)), max = v[0]?.weight_percent || 1;
  const L = ["", dim(`    #   ${padR("PAGE", w)}  ${padR("WEIGHT", 22)}  SCORE   LINKS IN   CLICKS FROM HOME`)];
  v.forEach((x, i) => L.push(`  ${padL(i + 1, 3)}   ${padR(cut(pathOf(x.url), w), w)}  ${bar(x.weight_percent / max, 14)} ${padL(`${x.weight_percent.toFixed(2)}%`, 6)}  ${padL(x.score, 6)}   ${padL(num(x.links_in), 8)}   ${padL(x.clicks_from_home ?? "no path", 4)}`));
  if (file) L.push("", `  ${green("Saved")} ${plural(d.length, "page")} to ${file}`); else if (d.length > top) L.push("", `  ${num(top)} of ${num(d.length)}. ${dim("--out pagerank.csv saves them all.")}`);
  if (scope(m)) L.push(dim(`  ${scope(m)}`));
  out(L);
}

export function topicsData(m: Meta) {
  const a = readTopics(m.id)!, pages = readPages(m.id);
  return { clusters: [...a.clusters].sort((x, y) => y.size - x.size).map((c) => ({ topic: c.label, pages: c.size, hub: c.pillar, words: c.terms })), outside: Object.values(a.assign).filter((x) => x === -1).length, pages: a.pages, twins: realPairs(a, pages).sort((x, y) => y.cos - x.cos).map((x) => ({ a: x.a, b: x.b, alike_percent: Math.floor(x.cos * 100) })), cut: a.pairsTotal > a.pairs.length };
}
export function showTopics(m: Meta, top: number, file?: string) {
  const d = topicsData(m), v = d.clusters.slice(0, top), w = Math.max(21, ...v.map((c) => c.topic.length)) + 1;
  if (file) { const a = readTopics(m.id)!, name = new Map(a.clusters.map((c) => [c.id, c.label])); save(file, Object.entries(a.assign).map(([url, c]) => ({ url, topic: name.get(c) ?? "" }))); }
  if (!v.length) return out(["", `  Too few pages to group: ${plural(d.pages, "page")} read. Topics need about a dozen.`]);
  const L = ["", ...v.map((c) => `  ${padR(plain(c.topic), w)}${bar(c.pages / v[0]!.pages, 20)} ${padL(num(c.pages), 6)} pages`)];
  if (d.clusters.length > top) L.push(dim(`  and ${num(d.clusters.length - top)} more`));
  if (d.outside) L.push(dim(`  ${plural(d.outside, "page")} fit no topic`));
  L.push("", file ? `  ${green("Saved")} the topic of every page to ${file}` : next("gllmolfar twins", d.twins.length ? `${plural(d.twins.length, "pair")} of pages say the same` : "pages that say the same"));
  out(L);
}
export function showTwins(m: Meta, top: number, file?: string) {
  const d = topicsData(m), w = Math.max(40, size().cols - 18);
  if (file) save(file, d.twins);
  if (!d.twins.length) return out(["", `  ${green("None.")} No two pages say the same.`]);
  const L = [""];
  for (const t of d.twins.slice(0, top)) L.push(`  ${yellow(padL(`${t.alike_percent}% alike`, 10))}   ${cut(pathOf(t.a), w)}`, `               ${cut(pathOf(t.b), w)}`);
  L.push("", `  ${plural(d.twins.length, "pair")} in all${d.cut ? " (the closest; there are more)" : ""}${file ? `, ${green("saved")} to ${file}` : ""}`);
  out(L);
}

export function smartRows(m: Meta) {
  const s = m.summary?.sample ?? []; if (!s.length) return [];
  const pages = readPages(m.id), found = findAll(pages, { ...m, state: "done" }, null), why = new Map<string, Map<string, number>>(), arm = new Map(pages.map((p) => [p.url, p.arm]));
  const short: Record<string, string> = { broken: "broken page", redirects: "redirect", closed: "left out of search", notitle: "no title", sametitle: "same title", copies: "same text", noh1: "no H1", thin: "almost no text" };
  for (const [k, name] of Object.entries(short)) for (const p of found.get(k)!) { const a = arm.get(p.url); if (!a || !p.problem) continue; const w = why.get(a) ?? new Map(); w.set(name, (w.get(name) ?? 0) + 1); why.set(a, w); }
  const name = (p: string) => p.replace(/^[^/]+/, "") || "/";
  return s.map((x) => ({ pattern: name(x.pattern), urls: x.found, read: x.read, enough_read: x.read >= Math.min(5, x.found), with_a_problem: x.bad, expected: Math.round(x.estimate), from: Math.round(x.bad + x.lo * Math.max(0, x.found - x.read)), to: Math.round(x.bad + x.hi * Math.max(0, x.found - x.read)), mostly: [...(why.get(x.pattern) ?? [])].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "" })).sort((a, b) => Number(b.read >= 10) - Number(a.read >= 10) || b.expected - a.expected); // a pattern read a few times is a guess: after the measured ones
}
export function smartTable(m: Meta, top = 8): string[] {
  const d = smartRows(m), v = d.slice(0, top); if (!v.length) return [];
  const w = Math.min(40, Math.max(12, ...v.map((x) => x.pattern.length)) + 1);
  const L = [dim(`  ${padR("PATTERN", w)}${padL("URLS", 8)}${padL("READ", 9)}${padL("WITH A PROBLEM", 17)}${padL("EXPECTED ON THE SITE", 23)}        MOSTLY`)];
  for (const x of v) L.push(`  ${padR(cut(plain(x.pattern), w - 1), w)}${padL(num(x.urls), 8)}${padL(num(x.read), 9)}${padL(x.with_a_problem ? red(num(x.with_a_problem)) : green("0"), 17)}${x.enough_read ? `${padL(num(x.expected), 9)} ${dim(padR(`(${num(x.from)} to ${num(x.to)})`, 21))}` : `${padL("", 9)} ${dim(padR("too few read", 21))}`}${x.with_a_problem ? x.mostly || "several kinds" : "nothing found"}`);
  if (d.length > top) L.push(dim(`  and ${num(d.length - top)} more patterns`));
  const sure = d.filter((x) => x.enough_read), all = sure.reduce((t, x) => t + x.expected, 0), head = sure.slice(0, 2).filter((x) => x.with_a_problem && x.expected > all * 0.2), share = head.reduce((t, x) => t + x.expected, 0) / Math.max(1, all);
  L.push("");
  if (head.length && share > 0.5) L.push(`  Start with ${head.map((x) => blue(plain(x.pattern))).join(" and ")}: ${pct(share, 0)} of the pages expected to have a problem.`);
  return L;
}

export function crawlsData(all: Meta[]) { return all.map((m) => ({ id: m.id, date: m.startedAt, site: m.site, pages: m.pages, broken: m.broken, state: m.state, smart: m.asked.smart, kilobytes: Math.round(sizeOf(m.id) / 1024) })); }
export function showCrawls(all: Meta[], live: Set<number>) {
  const d = crawlsData(all); if (!d.length) throw new Say("There is no saved crawl yet.", "gllmolfar crawl https://your-site.com");
  const w = Math.max(20, ...d.map((x) => x.site.length)) + 2;
  out(["", dim(`  ${padR("ID", 6)}${padR("DATE", 13)}${padR("SITE", w)}${padL("PAGES", 8)}${padL("BROKEN", 9)}${padL("ON DISK", 10)}`),
    ...d.map((x) => `  ${padR(x.id, 6)}${padR(x.date.slice(0, 10), 13)}${padR(x.site, w)}${padL(num(x.pages), 8)}${padL(x.broken ? yellow(num(x.broken)) : green("0"), 9)}${padL(x.kilobytes > 1023 ? `${(x.kilobytes / 1024).toFixed(1)} MB` : `${x.kilobytes} KB`, 10)}${live.has(x.id) ? blue("   running") : x.state !== "done" ? dim("   stopped, can go on") : x.smart ? dim("   smart scan") : ""}`)]);
}
