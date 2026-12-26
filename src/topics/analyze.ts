import { driveAsync, sampledKmeans, sampledSteps, type AssignAnswer, type AssignAsk, type Kmeans } from "./kmeans.js";
import { clusterTerms, siteLabel, tokens, uniqueLabels } from "./names.js";
import { nameIndex, ownPhrase, phraseCandidates, templateStems, topicNames, coverOf, contentWords, type NameIndex, type TopicName } from "./phrases.js";
import { dot, normalize } from "./vec.js";
import { closePairs, type ClosePairs } from "./pairs.js";
import { withoutTracking } from "../crawl/tracking.js";
import { pageNumber, pageSeries } from "../crawl/pagination.js";
import { CANNIBAL_AT } from "../crawl/rules.js";

export interface TopicPage {
  id: string;
  vec: Float32Array;
  title: string;
  h1: string;
  inlinks: number;
  linkScore: number;
  indexable: boolean;
  canonical?: string;
  /** Page language (html lang). Pages in different languages are translations, not rivals. */
  lang?: string;
  /**
   * The page's hreflang alternates as [language, address]; a translation joins its main-language version's topic.
   */
  hreflang?: Array<[string, string]>;
  /** Internal links on this page; needed for link coverage and link opportunities. */
  outlinks?: string[];
  /** A Wikipedia article carries hundreds of internal links: */
  outIdx?: Int32Array;
}

export type AnalysisStep = "kmeans" | "map" | "pairs" | "finish";
export type OnStep = (step: AnalysisStep, i?: number, of?: number) => void;

export interface Cluster {
  id: number;
  label: string;
  terms: string[];
  size: number;
  /** Mean cosine of members to the cluster centre. */
  cohesion: number;
  /** The member most linked to: the page acting as the topic's hub. */
  pillar: string;
  /** Nothing to link is not "100% linked", which it showed before. */
  linkCoverage: number | null;
  /** The close pairs the coverage was counted over; absent without link data. */
  linkClose?: number;
  /** How many members the coverage was counted among when a large topic was sampled; absent when all were. */
  linkSampled?: number;
  cannibalPairs: number;
  /**
   * Share of the topic's pages whose title or H1 carries the name's words (phrases.ts). Low means the name is the
   * central page's, because no phrase covered enough of the topic.
   */
  nameFit?: number;
}

export interface CannibalPair { a: string; b: string; cos: number; cluster: number }
export interface LinkOpportunity { from: string; to: string; cos: number; anchor: string; cluster: number; targetInlinks: number }

export interface Analysis {
  stage: "live" | "final";
  pages: number;
  clusters: Cluster[];
  /** Page id -> cluster id; -1 = fits no cluster well. */
  assign: Record<string, number>;
  /** Page id -> cosine to its cluster centre. */
  fit: Record<string, number>;
  points: Record<string, [number, number]>;
  layout: "none";
  pairs: CannibalPair[];
  pairsTotal: number;
  /**
   * Every page in any cannibal pair, uncapped. `pairs` stops at maxPairs, so a check or a share built from it
   * alone undercounts on a site with more pairs than that; this is one address per page, not one row per pair.
   */
  pairPages?: string[];
  links: LinkOpportunity[];
  linksTotal: number;
  ms: number;
  /** Page id -> cosine to the site's mean vector (what the site as a whole is about). */
  siteFit?: Record<string, number>;
  /**
   * Pages below this are outliers for the site (median - 3 MAD of siteFit); null when the site is too small (under
   * 20 pages).
   */
  offTopicBelow?: number | null;
}

/**
 * How close each page is to what the whole site is about, and where "far" starts. The cut is robust — the median
 * less three median absolute deviations — so a site whose pages all share a subject flags none, and a page about
 * something else stands out however many there are. Under 20 pages there is no cut: too few to say what is usual.
 */
export function siteFitOf(ids: string[], vecs: Float32Array[]): { siteFit: Record<string, number>; offTopicBelow: number | null } {
  const siteFit: Record<string, number> = {};
  if (!vecs.length) return { siteFit, offTopicBelow: null };
  const dim = vecs[0].length, c = new Float32Array(dim);
  const len = (v: Float32Array) => Math.sqrt(dot(v, v)) || 1;
  for (const v of vecs) { const l = len(v); for (let k = 0; k < dim; k++) c[k] += v[k] / l; }
  const cl = len(c);
  const fits = vecs.map((v, i) => { const f = dot(v, c) / (len(v) * cl); siteFit[ids[i]] = +f.toFixed(3); return f; });
  if (fits.length < 20) return { siteFit, offTopicBelow: null };
  const med = (a: number[]) => { const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
  const m = med(fits), mad = med(fits.map((f) => Math.abs(f - m)));
  return { siteFit, offTopicBelow: +(m - 3 * Math.max(mad, 0.01)).toFixed(3) };
}

export interface AnalyzeOptions {
  stage?: "live" | "final";
  layout?: "none";
  cannibalThreshold?: number;
  linkThreshold?: number;
  /** Below this cosine to its centre a page is left unclustered. */
  noiseFit?: number;
  maxPairs?: number;
  maxLinks?: number;
}

const MERGE_AT = 0.9;

export function cleanAnchor(text: string): string {
  const first = text.split(/\s[|–—-]\s/)[0].trim();
  return (first.length > 70 ? first.slice(0, 70).replace(/\s\S*$/, "") : first).toLowerCase();
}

/**
 * On a site in several languages the topics are found in its main language only, and every other page joins a
 * topic: through hreflang, the topic of its main-language version; without one, the nearest topic. Null when there
 * is one language, or the main one has too few pages to cluster on its own.
 */
export function mainLanguage(pages: TopicPage[]): { lang: string; sel: number[] } | null {
  const by = new Map<string, number[]>();
  pages.forEach((p, i) => { const l = langOf(p); if (!l) return; const a = by.get(l) ?? []; a.push(i); by.set(l, a); });
  if (by.size < 2) return null;
  const [lang, sel] = [...by].sort((a, b) => b[1].length - a[1].length)[0];
  if (sel.length < 12) return null;
  // Pages that do not say their language are clustered with the main ones.
  pages.forEach((p, i) => { if (!langOf(p)) sel.push(i); });
  sel.sort((a, b) => a - b);
  return { lang, sel };
}
/** The k-means of the main-language pages spread to every page (mainLanguage). */
function spreadKmeans(pages: TopicPage[], vecs: Float32Array[], main: { lang: string; sel: number[] }, sub: Kmeans): Kmeans {
  const n = pages.length, assign = new Int32Array(n).fill(-1), sim = new Float32Array(n);
  main.sel.forEach((i, k) => { assign[i] = sub.assign[k]; sim[i] = sub.sim[k]; });
  const at = new Map<string, number>(); main.sel.forEach((i) => at.set(pages[i].id, i));
  for (let i = 0; i < n; i++) {
    if (assign[i] >= 0) continue;
    const alt = (pages[i].hreflang ?? []).find(([l, href]) => l.toLowerCase().split("-")[0] === main.lang && at.has(href));
    if (alt) { const j = at.get(alt[1])!; assign[i] = assign[j]; sim[i] = dot(vecs[i], sub.centroids[assign[j]]); continue; }
    let best = 0, bs = -2;
    sub.centroids.forEach((c, g) => { const s = dot(vecs[i], c); if (s > bs) { bs = s; best = g; } });
    assign[i] = best; sim[i] = bs;
  }
  return { centroids: sub.centroids, assign, sim };
}

export function analyze(pages: TopicPage[], opts: AnalyzeOptions = {}): Analysis {
  const main = pages.length ? mainLanguage(pages) : null;
  if (main) {
    const vecs = pages.map((p) => p.vec);
    // K from the pages k-means runs on (the main language's), not from every language's.
    const km = spreadKmeans(pages, vecs, main, sampledKmeans(main.sel.map((i) => vecs[i]), topicCount(main.sel.length)));
    const ctx = prepare(pages, opts, { km, vecs });
    return "empty" in ctx ? ctx.empty : finish(ctx, closePairs(ctx.vecs, ctx.groups, ctx.minCos, ctx.heads));
  }
  const ctx = prepare(pages, opts);
  return "empty" in ctx ? ctx.empty : finish(ctx, closePairs(ctx.vecs, ctx.groups, ctx.minCos, ctx.heads));
}

/** It must answer what this thread would. */
export interface AnalysisHelpers {
  assign(ask: AssignAsk): Promise<AssignAnswer>;
  /** `onPiece`, when given, hears each finished piece of the work: pieces done, pieces in all. */
  /** `heads`, when given: only rows before heads[g] of group g are searched (closePairs). */
  pairs(vecs: Float32Array[], groups: number[][], min: number, onPiece?: (done: number, of: number) => void, heads?: number[]): Promise<ClosePairs[]>;
}

/** The result is identical to `analyze`. */
export async function analyzeWith(pages: TopicPage[], opts: AnalyzeOptions, helpers: AnalysisHelpers, onStep?: OnStep): Promise<Analysis> {
  if (!pages.length) return analyze(pages, opts);
  const vecs = pages.map((p) => p.vec);
  let round = 0;
  const main = mainLanguage(pages);
  const sub = await driveAsync(sampledSteps(main ? main.sel.map((i) => vecs[i]) : vecs, topicCount(main ? main.sel.length : pages.length)), (ask) => { onStep?.("kmeans", ++round); return helpers.assign(ask); });
  const km = main ? spreadKmeans(pages, vecs, main, sub) : sub;
  const ctx = prepare(pages, opts, { km, vecs });
  if ("empty" in ctx) return ctx.empty;
  // The pairs run on the helpers' threads; this one would only wait, so it draws the map meanwhile.
  onStep?.("map");
  const pairs = helpers.pairs(ctx.vecs, ctx.groups, ctx.minCos, onStep ? (i, of) => onStep("pairs", i, of) : undefined, ctx.heads);
  const xy = mapOf(ctx);
  const found = await pairs;
  onStep?.("finish");
  return finish(ctx, found, xy);
}

/** 6. The map: UMAP for a final analysis, PCA while pages arrive. */
function mapOf(ctx: Prepared): Array<[number, number]> {
  void ctx; return [];
}

/**
 * Topics to look for: the square root of half the pages. up to 120, was 40 — past 3,200 pages the topics only
 * grew, so a 100,000-page site came out as 40 topics of 2,500 pages each.
 */
const MAX_TOPICS = 120;
const topicCount = (n: number) => (n < 6 ? 1 : Math.max(2, Math.min(MAX_TOPICS, Math.round(Math.sqrt(n / 2)))));

type Prepared = ReturnType<typeof prepareClusters>;

function prepare(pages: TopicPage[], opts: AnalyzeOptions, given?: { km: Kmeans; vecs: Float32Array[] }): Prepared | { empty: Analysis } {
  const n = pages.length;
  if (n === 0) return { empty: { stage: opts.stage ?? "final", pages: 0, clusters: [], assign: {}, fit: {}, points: {}, layout: "none", pairs: [], pairsTotal: 0, pairPages: [], links: [], linksTotal: 0, ms: 0 } };
  return prepareClusters(pages, opts, given);
}

/**
 * `given`: the k-means already run, and the vector list it ran on (the helpers keep their shared copy by that
 * list).
 */
function prepareClusters(pages: TopicPage[], opts: AnalyzeOptions, given?: { km: Kmeans; vecs: Float32Array[] }) {
  const t0 = Date.now();
  const stage = opts.stage ?? "final";
  const n = pages.length;
  const vecs = given?.vecs ?? pages.map((p) => p.vec);

  // 1. k-means, k grows with the square root of the site.
  const km = given?.km ?? sampledKmeans(vecs, topicCount(n));
  let centroids: Float32Array[] = km.centroids.map((c) => Float32Array.from(c));
  let groups: number[][] = centroids.map(() => []);
  km.assign.forEach((c, i) => groups[c].push(i));

  // 2. Merge clusters whose centres say the same thing.
  for (;;) {
    let bi = -1, bj = -1, bs = MERGE_AT;
    for (let i = 0; i < centroids.length; i++) for (let j = i + 1; j < centroids.length; j++) {
      if (!groups[i].length || !groups[j].length) continue;
      const s = dot(centroids[i], centroids[j]);
      if (s > bs) { bs = s; bi = i; bj = j; }
    }
    if (bi < 0) break;
    const merged = new Float32Array(centroids[bi].length);
    for (const idx of [...groups[bi], ...groups[bj]]) { const v = vecs[idx]; for (let d = 0; d < merged.length; d++) merged[d] += v[d]; }
    centroids[bi] = normalize(merged);
    groups[bi] = [...groups[bi], ...groups[bj]];
    groups[bj] = [];
  }

  // 3. Fit to the centre; pages that fit nothing well, and clusters of one or two, are noise.
  const noiseFit = opts.noiseFit ?? 0.5;
  const kept: Array<{ members: number[]; centre: Float32Array }> = [];
  const fitArr = new Float32Array(n);
  // The pages each k-means group leaves out, listed first and followed by the members it keeps (see below).
  const strays: Array<{ list: number[]; head: number }> = [];
  for (let g = 0; g < groups.length; g++) {
    const members = groups[g].filter((i) => (fitArr[i] = dot(vecs[i], centroids[g])) >= noiseFit);
    const keep = members.length >= 3;
    if (keep) kept.push({ members, centre: centroids[g] });
    const out = keep ? groups[g].filter((i) => fitArr[i] < noiseFit) : groups[g];
    if (out.length) strays.push({ list: [...out, ...(keep ? members : [])], head: out.length });
  }
  kept.sort((a, b) => b.members.length - a.members.length);

  // The pair search keeps the groups k-means made, before topics are merged or split for their names, so a
  // near-duplicate pair is never lost because its two pages ended up in two halves of a split topic.
  const pairGroups = kept.map((g) => g.members.slice());
  // Topics named alike are merged when their centres are close too — one subject that k-means cut in pieces.
  const names = mergeNamedAlike(pages, vecs, kept, fitArr);
  const assignArr = new Int32Array(n).fill(-1);
  kept.forEach((g, ci) => g.members.forEach((i) => (assignArr[i] = ci)));

  const hasLinks = pages.some((p) => !!p.outlinks || !!p.outIdx);
  const cannibalAt = opts.cannibalThreshold ?? CANNIBAL_AT;
  const linkAt = opts.linkThreshold ?? 0.8;
  // Pairs below both thresholds change nothing, so only the rest are looked for.
  const minCos = hasLinks ? Math.min(cannibalAt, linkAt) : cannibalAt;
  // Every page's k-means group, noise included: where the map looks for its neighbours.
  const groupOf = new Int32Array(n);
  groups.forEach((g, gi) => g.forEach((i) => (groupOf[i] = gi)));
  // The pair search also covers the pages no topic kept. Searched inside kept topics only, a page that fits its
  // centre under noiseFit, or sits in a group of one or two, was never compared with anything: /terms and
  // /terms-old at cosine 0.986 came out as "no pages that mean the same". Each group's left-out pages are compared
  // with each other and with the members that group kept (only rows before `head`), so no pair is searched twice
  // and none found inside a topic is counted again. Twins share a k-means group almost always (the same nearest
  // centre); a twin pair split across two groups is still missed, because a global O(n²) pass to catch it is too
  // slow for a 100,000-page site.
  const groupsAll = [...pairGroups, ...strays.map((s) => s.list)];
  const heads = [...pairGroups.map((g) => g.length), ...strays.map((s) => s.head)];
  return { t0, stage, opts, pages, vecs, kept, names, groups: groupsAll, pairGroupN: pairGroups.length, heads, groupOf, fitArr, assignArr, hasLinks, cannibalAt, linkAt, minCos };
}

/**
 * Two topics whose best phrase is the same and whose centres are this close are one subject. Topics a reader tells
 * apart (a kayak and a canoe hire contract) name themselves differently and are never compared.
 */
const MERGE_NAMED_AT = 0.8;

/** The pages a name may come from: the main language's, all of them when the topic has none. */
function namingMembers(pages: TopicPage[], members: number[], mainLang: string): number[] {
  if (!mainLang) return members;
  const own = members.filter((i) => { const l = langOf(pages[i]); return !l || l === mainLang; });
  return own.length ? own : members;
}

function nameKept(pages: TopicPage[], kept: Array<{ members: number[]; centre: Float32Array }>, fitArr: Float32Array, mainLang: string, index: NameIndex): TopicName[] {
  const groups = kept.map((g) => namingMembers(pages, g.members, mainLang));
  const central = groups.map((g) => g.reduce((b, i) => (fitArr[i] > fitArr[b] ? i : b), g[0] ?? -1));
  const folders = kept.map((g) => topFolder(pages, g.members));
  return topicNames(pages, groups, central, folders, index);
}

function mergeNamedAlike(pages: TopicPage[], vecs: Float32Array[], kept: Array<{ members: number[]; centre: Float32Array }>, fitArr: Float32Array): TopicName[] {
  const mainLang = mainLanguage(pages)?.lang ?? "";
  // The pages names come from do not change when topics merge: read once.
  const index = nameIndex(pages, kept.map((g) => namingMembers(pages, g.members, mainLang)));
  for (let round = 0; round < 4; round++) {
    const names = nameKept(pages, kept, fitArr, mainLang, index);
    // Each topic's own best phrase, before uniqueness moved it to its second choice.
    const top = names.map((nm) => nm.key);
    let merged = false;
    const gone = new Set<number>();
    for (let i = 0; i < kept.length; i++) {
      if (gone.has(i) || !top[i]) continue;
      for (let j = i + 1; j < kept.length; j++) {
        if (gone.has(j) || top[j] !== top[i] || dot(kept[i].centre, kept[j].centre) < MERGE_NAMED_AT) continue;
        const members = [...kept[i].members, ...kept[j].members];
        const sum = new Float32Array(kept[i].centre.length);
        for (const idx of members) { const v = vecs[idx]; for (let d = 0; d < sum.length; d++) sum[d] += v[d]; }
        const centre = normalize(sum);
        for (const idx of members) fitArr[idx] = dot(vecs[idx], centre);
        kept[i] = { members, centre };
        gone.add(j); merged = true;
      }
    }
    if (merged) {
      const rest = kept.filter((_, i) => !gone.has(i));
      kept.length = 0; kept.push(...rest);
      kept.sort((a, b) => b.members.length - a.members.length);
      continue;
    }
    // A topic its name covers poorly may be two subjects k-means put together. It is split when the vectors part
    // it in two and each part has a phrase of its own that covers it (splitMixed); otherwise it stays.
    const template = templateStems(index, kept.map((g) => namingMembers(pages, g.members, mainLang)));
    let split = false;
    const next: typeof kept = [];
    kept.forEach((g, i) => {
      const two = names[i]!.fit < SPLIT_FIT_BELOW ? splitMixed(pages, vecs, g, mainLang, index, template) : null;
      if (!two) { next.push(g); return; }
      split = true;
      for (const part of two) { next.push(part); for (const idx of part.members) fitArr[idx] = dot(vecs[idx], part.centre); }
    });
    if (!split) return names;
    kept.length = 0; kept.push(...next);
    kept.sort((a, b) => b.members.length - a.members.length);
  }
  return nameKept(pages, kept, fitArr, mainLang, index);
}

/** A topic whose name covers less than this share of it is looked at for a split. */
const SPLIT_FIT_BELOW = 0.4;
/** Each part of a split must have a phrase of its own on this share of its pages. */
const SPLIT_COVER = 0.35;

/**
 * Two-means inside one topic (per topic, so linear in the site): the two parts are kept apart only when both are
 * of some size and each is named by a different phrase that covers it. A scatter of leftovers fails the test — no
 * phrase covers either half — and stays one topic.
 */
export function splitMixed(pages: TopicPage[], vecs: Float32Array[], g: { members: number[]; centre: Float32Array }, mainLang: string, index: NameIndex, template: Set<string>) {
  const m = g.members;
  if (m.length < 20) return null;
  // Seeds: the member farthest from the centre, then the member farthest from it.
  let a = m[0]!, lo = 2;
  for (const i of m) { const f = dot(vecs[i], g.centre); if (f < lo) { lo = f; a = i; } }
  let b = m[0]!; lo = 2;
  for (const i of m) { const f = dot(vecs[i], vecs[a]); if (f < lo) { lo = f; b = i; } }
  let ca: Float32Array = Float32Array.from(vecs[a]), cb: Float32Array = Float32Array.from(vecs[b]);
  const side = new Uint8Array(m.length);
  for (let it = 0; it < 8; it++) {
    const sa = new Float32Array(ca.length), sb = new Float32Array(cb.length);
    m.forEach((i, k) => { const v = vecs[i]; side[k] = dot(v, ca) >= dot(v, cb) ? 0 : 1; const s = side[k] ? sb : sa; for (let d = 0; d < s.length; d++) s[d] += v[d]; });
    ca = normalize(sa); cb = normalize(sb);
  }
  const A = m.filter((_, k) => !side[k]), B = m.filter((_, k) => side[k]);
  const least = Math.max(8, Math.ceil(m.length * 0.15));
  if (A.length < least || B.length < least) return null;
  const pa = ownPhrase(phraseCandidates(index, namingMembers(pages, A, mainLang), template));
  const pb = ownPhrase(phraseCandidates(index, namingMembers(pages, B, mainLang), template));
  if (!pa || !pb || pa.template || pb.template || pa.key === pb.key || pa.fit < SPLIT_COVER || pb.fit < SPLIT_COVER) return null;
  // A single word must cover half its part; and the two phrase families must barely overlap ("Live" inside a
  // webinar topic is on the other half's pages too: one subject, two words for it).
  const holds = (c: { key: string; fit: number }) => c.key.includes(" ") || c.fit >= 0.5;
  if (!holds(pa) || !holds(pb)) return null;
  if (coverOf(index, B, contentWords(pa.key)) >= 0.25 || coverOf(index, A, contentWords(pb.key)) >= 0.25) return null;
  return [{ members: A, centre: ca }, { members: B, centre: cb }];
}

function topFolder(pages: Array<{ id: string }>, members: number[]): string {
  const n = new Map<string, number>();
  for (const m of members) { const f = folderOf(pages[m]!.id); if (f) n.set(f, (n.get(f) ?? 0) + 1); }
  return [...n].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "";
}

const LOCALE_SEG = /^[a-z]{2}(?:[-_][a-z]{2,4})?$/i;
/**
 * The first folder of a page's path, a locale prefix set aside (/uk/blog/x → blog); "" for the home page or a bad
 * URL.
 */
function folderOf(id: string): string {
  let path = "";
  try { path = new URL(id).pathname; } catch { return ""; }
  const seg = path.split("/").filter(Boolean);
  if (seg.length > 1 && LOCALE_SEG.test(seg[0]!)) seg.shift();
  return seg.length > 1 ? decodeURIComponentSafe(seg[0]!) : "";
}
const decodeURIComponentSafe = (s: string) => { try { return decodeURIComponent(s); } catch { return s; } };
const isHome = (id: string) => { try { const u = new URL(id); return u.pathname === "/" || u.pathname === ""; } catch { return false; } };

/** `names`, when given, are the phrase names (phrases.ts); the word names stay only where a topic has none. */
export function topicLabels(pages: Array<{ id: string; title: string }>, groups: number[][], termsAll: string[][], names?: TopicName[]): string[] {
  let labels = uniqueLabels(groups.map((members, i) => {
    const n = new Map<string, number>();
    for (const m of members) { const f = folderOf(pages[m]!.id); if (f) n.set(f, (n.get(f) ?? 0) + 1); }
    return { terms: termsAll[i] ?? [], folders: [...n].sort((a, b) => b[1] - a[1]).map(([f]) => f) };
  }));
  if (names) {
    const seen = new Map<string, number>();
    labels = labels.map((l, i) => {
      const x = names[i]?.label || l, k = x.toLowerCase(), c = (seen.get(k) ?? 0) + 1;
      seen.set(k, c);
      return c === 1 ? x : `${x} (${c})`;
    });
  }
  if (groups.length === 1) {
    const home = pages.find((p) => isHome(p.id) && p.title.trim());
    const name = home ? siteLabel(home.title, pages.map((p) => p.title)) : "";
    if (name) labels[0] = name;
  }
  return labels;
}

function finish(ctx: Prepared, found: ClosePairs[], drawn?: Array<[number, number]>): Analysis {
  const { t0, stage, opts, pages, vecs, kept, names, groupOf, fitArr, assignArr, hasLinks, cannibalAt, linkAt, pairGroupN } = ctx;
  const n = pages.length;
  const docs = pages.map((p) => tokens(`${p.title} ${p.h1}`));
  // A topic is named from its main-language pages, so one name is not half English, half Spanish.
  const mainLang = mainLanguage(pages)?.lang ?? "";
  const termsAll = clusterTerms(docs, kept.map((g) => { const own = mainLang ? g.members.filter((i) => { const l = langOf(pages[i]); return !l || l === mainLang; }) : g.members; return own.length ? own : g.members; }), 8);
  const terms = termsAll.map((t) => t.slice(0, 4));
  const labels = topicLabels(pages, kept.map((g) => g.members), termsAll, ctx.names);
  // Each page's links as positions in `pages`: sent so (outIdx), or worked out here from URLs.
  const at = pages.some((p) => p.outlinks && !p.outIdx) ? new Map(pages.map((p, i) => [p.id, i])) : null;
  const outSets = pages.map((p) => (p.outIdx ? new Set(p.outIdx) : p.outlinks ? new Set(p.outlinks.map((u) => at!.get(u) ?? -1)) : null));
  const clean = pages.map((p) => withoutTracking(p.id));
  // Worked out once per page. Asked per pair inside the loop, parsing both URLs each time, it was 11.8 of the 20
  // seconds a 10,000-page analysis took.
  const series = pages.map((p) => pageSeries(p.id)), paged = pages.map((p) => pageNumber(p.id) > 0);
  const langs = pages.map(langOf); // Once per page, like the two above (3 s of a 30,000-page analysis when asked per pair)

  // 4. Pairs inside each cluster: duplicates in meaning, and close pages that do not link.
  const pairs: CannibalPair[] = [];
  let pairsTotal = 0;
  const inPair = new Uint8Array(n);
  const rivals = (i: number, j: number) => !(langs[i] && langs[j] && langs[i] !== langs[j]) && clean[i] !== clean[j] && !((paged[i] || paged[j]) && series[i] === series[j]);
  const cannibal = (i: number, j: number, s: number) => s >= cannibalAt && pages[i].indexable && pages[j].indexable && pages[i].canonical !== pages[j].id && pages[j].canonical !== pages[i].id;
  const linkCand = new Map<number, LinkCand[]>();
  // Pairs are searched in the k-means groups (pairGroupN of them, before topics were merged or split for their
  // names) and counted for the topic their first page is in now. A pair a split put in two halves is kept, and
  // counted once.
  const per = kept.map(() => ({ close: 0, linked: 0, cannibalN: 0 }));
  // The pages each pair group's coverage sample took, so a topic says how many of its own pages were measured.
  // Worked out from the final topic's size, a topic merged from two 300-page groups (each measured whole) read
  // "estimated on 300 of 600".
  const sampled = new Uint8Array(n);
  for (let gi = 0; gi < pairGroupN; gi++) {
    const m = ctx.groups[gi], c = found[gi];
    // Pairwise work is O(m²); large groups are sampled for coverage, never for pairs. every stride-th member, not
    // the first 400: members are in crawl order, so a prefix was the pages found first (mostly one section).
    const sampleCap = 400, stride = Math.ceil(m.length / sampleCap), inSample = (x: number) => x % stride === 0;
    for (let x = 0; x < m.length; x += stride) sampled[m[x]] = 1;
    for (let k = 0; k < c.a.length; k++) {
      const a = c.a[k], b = c.b[k], s = c.s[k];
      const i = m[a], j = m[b];
      if (!rivals(i, j)) continue;
      const ci = assignArr[i] >= 0 ? assignArr[i] : assignArr[j];
      const st = ci >= 0 ? per[ci] : null;
      if (cannibal(i, j, s)) {
        if (st) st.cannibalN++;
        pairsTotal++; inPair[i] = inPair[j] = 1;
        pairs.push({ a: pages[i].id, b: pages[j].id, cos: +s.toFixed(4), cluster: ci });
      }
      if (s >= linkAt && hasLinks) {
        const ij = outSets[i]?.has(j) ?? false;
        const ji = outSets[j]?.has(i) ?? false;
        if (st && inSample(a) && inSample(b)) { st.close++; if (ij || ji) st.linked++; }
        const bothIndexable = pages[i].indexable && pages[j].indexable;
        if (stage === "final" && bothIndexable && !ij && pages[j].inlinks < LINKED_ENOUGH) keepBest(linkCand, j, { from: i, cos: s, score: s * (1 + pages[i].linkScore / 100) });
        if (stage === "final" && bothIndexable && !ji && pages[i].inlinks < LINKED_ENOUGH) keepBest(linkCand, i, { from: j, cos: s, score: s * (1 + pages[j].linkScore / 100) });
      }
    }
  }
  const clusters: Cluster[] = kept.map((g, ci) => {
    const m = g.members;
    const { close, linked, cannibalN } = per[ci]!;
    const measured = m.reduce((s, i) => s + sampled[i], 0);
    const pillar = m.reduce((best, i) => (pages[i].inlinks > pages[best].inlinks || (pages[i].inlinks === pages[best].inlinks && pages[i].linkScore > pages[best].linkScore) ? i : best), m[0]);
    const cohesion = m.reduce((s, i) => s + fitArr[i], 0) / m.length;
    return {
      id: ci, label: labels[ci], terms: terms[ci], size: m.length, cohesion: +cohesion.toFixed(3),
      ...(names[ci] ? { nameFit: names[ci].fit } : {}),
      pillar: pages[pillar].id, linkCoverage: hasLinks && close ? +(linked / close).toFixed(3) : null, cannibalPairs: cannibalN,
      ...(hasLinks ? { linkClose: close } : {}), ...(hasLinks && measured < m.length ? { linkSampled: measured } : {}),
    };
  });
  // The pairs among the pages no topic kept (prepareClusters, strays). They belong to no topic: cluster -1.
  for (let gi = pairGroupN; gi < found.length; gi++) {
    const m = ctx.groups[gi], c = found[gi];
    for (let k = 0; k < c.a.length; k++) {
      const i = m[c.a[k]], j = m[c.b[k]], s = c.s[k];
      if (!rivals(i, j) || !cannibal(i, j, s)) continue;
      pairsTotal++; inPair[i] = inPair[j] = 1;
      pairs.push({ a: pages[i].id, b: pages[j].id, cos: +s.toFixed(4), cluster: -1 });
    }
  }
  pairs.sort((x, y) => y.cos - x.cos);
  const pairPages: string[] = [];
  inPair.forEach((x, i) => { if (x) pairPages.push(pages[i].id); });

  // 5. Link opportunities: weakly linked pages, the three closest pages that do not link to them.
  const links: LinkOpportunity[] = [];
  let linksTotal = 0;
  if (stage === "final" && hasLinks) {
    for (const [target, cands] of linkCand) {
      const t = pages[target];
      for (const c of cands) {
        linksTotal++;
        links.push({ from: pages[c.from].id, to: t.id, cos: +c.cos.toFixed(3), anchor: cleanAnchor(t.h1 || t.title), cluster: assignArr[target], targetInlinks: t.inlinks });
      }
    }
    links.sort((a, b) => a.targetInlinks - b.targetInlinks || b.cos - a.cos);
  }

  const layout = "none" as const;
  const xy = drawn ?? mapOf(ctx);
  const assign: Record<string, number> = {}, fit: Record<string, number> = {}, points: Record<string, [number, number]> = {};
  pages.forEach((p, i) => {
    assign[p.id] = assignArr[i];
    fit[p.id] = +fitArr[i].toFixed(3);
    if (xy[i]) points[p.id] = [+xy[i][0].toFixed(4), +xy[i][1].toFixed(4)];
  });
  const maxPairs = opts.maxPairs ?? 2000, maxLinks = opts.maxLinks ?? 2000;
  return {
    stage, pages: n, clusters, assign, fit, points, layout,
    pairs: pairs.slice(0, maxPairs), pairsTotal, pairPages, links: links.slice(0, maxLinks), linksTotal, ms: Date.now() - t0,
    ...siteFitOf(pages.map((p) => p.id), vecs),
  };
}

function langOf(p: Pick<TopicPage, "lang">): string {
  return (p.lang ?? "").toLowerCase().split("-")[0];
}

/** What cannibalRivals reads of a page. */
export type RivalPage = Pick<TopicPage, "id" | "indexable" | "canonical" | "lang">;
/**
 * Whether two pages may be a cannibal pair, similarity aside — the rules finish() applies to every pair (rivals
 * and cannibal there, worked out per page in advance for speed): not translations of each other, not one page
 * under campaign tags, not two pages of one paginated list, both indexable, neither canonical to the other. For
 * one pair at a time (the draft lab's nearest page); a test holds the two in step.
 */
export function cannibalRivals(a: RivalPage, b: RivalPage): boolean {
  const la = langOf(a), lb = langOf(b);
  if (la && lb && la !== lb) return false;
  if (withoutTracking(a.id) === withoutTracking(b.id)) return false;
  if ((pageNumber(a.id) > 0 || pageNumber(b.id) > 0) && pageSeries(a.id) === pageSeries(b.id)) return false;
  return a.indexable && b.indexable && a.canonical !== b.id && b.canonical !== a.id;
}

/** A page with this many inlinks is linked enough; it gets no link suggestions. */
const LINKED_ENOUGH = 5;
/** Suggestions kept per page. */
const LINKS_PER_PAGE = 3;
interface LinkCand { from: number; cos: number; score: number }

/**
 * Keeps a page's best `LINKS_PER_PAGE` candidates as they arrive, instead of every close pair twice over and a
 * sort at the end (a million objects on a big site, 1.5 s of sorting). A newcomer goes after the ones it ties
 * with, which is what the stable sort did.
 */
function keepBest(m: Map<number, LinkCand[]>, k: number, c: LinkCand) {
  const a = m.get(k);
  if (!a) { m.set(k, [c]); return; }
  if (a.length === LINKS_PER_PAGE && c.score <= a[a.length - 1].score) return;
  let at = a.length;
  while (at > 0 && a[at - 1].score < c.score) at--;
  a.splice(at, 0, c);
  if (a.length > LINKS_PER_PAGE) a.pop();
}
