/**
 * Topic names as a person would write them — a phrase from the members' own titles, not two loose words. Words
 * were scored one at a time, so the site's template ("Printable Form", "Hire Contract") won wherever the subject
 * word was short, and the two best words were glued together whether or not they stood next to each other in any
 * title. Here a name is a contiguous phrase of up to four words found in the titles and H1s (one inner function
 * word allowed: "Proof of Address"), scored by how many of the topic's pages carry it times how much of the
 * phrase's use on the site falls in this topic. The brand segment of "Title | Brand" is set aside first, and a
 * phrase made only of the site's template words (strong in several topics at once) names a topic only when nothing
 * distinctive covers it. Then the one check: how many of the topic's pages the name actually covers (`fit`). A
 * name that covers few of its pages, or a bare word that says little ("Act", "Document"), is a guess. Such a topic
 * is named, in this order, after its hub page (the page whose address the others sit under: "Government Forms"
 * over /gov-forms/...), after its URL folder when no other topic shares it, by its two best phrases joined with
 * "&", and only then by the bare word or its most central page.
 */
import { NAME_STOP_WORDS, STOP_WORDS } from "./names.js";

export interface NamedPage { id?: string; title: string; h1: string }

export interface TopicName {
  label: string;
  /**
   * The topic's own best phrase (lower case), before another topic's claim moved it: what "named alike" compares.
   */
  key: string;
  /** Share of the topic's pages whose title or H1 has every content word of the name, 0..1. */
  fit: number;
  /** Where the name came from. */
  from: "phrase" | "template" | "hub" | "folder" | "pair" | "page" | "none";
}

/** Under this share of covered pages a phrase is not trusted to name its topic (see fit). */
export const NAME_FIT_MIN = 0.3;
/** A single word names a topic alone only when it covers this share of it… */
const WORD_FIT_MIN = 0.6;
/** …and this share of the word's pages on the site are in the topic (it is the topic's word, not everybody's). */
const WORD_OWN_MIN = 0.5;
const MAX_WORDS = 4;
const MAX_LABEL = 48;
/** A segment on this share of all titles is the site's brand or template, not a subject ("— Acme"). */
const BRAND_SHARE = 0.25;
/** A word on this share of a topic's pages, in several topics, is the site's template vocabulary. */
const TEMPLATE_SHARE = 0.25;

// Segment breaks: the separators of "Title | Brand", and punctuation no phrase should cross.
const SEG_SPLIT = /\s+[|·—–]\s+|\s+-\s+|[|·—–:;,!?()[\]{}"“”«»/]/u;
const WORD = /[\p{L}\p{N}][\p{L}\p{N}'’.+-]*|&/gu;

/**
 * Words a name never holds, not even inside: articles ("Book a Kayak…" is half a sentence, "Proof of Address" is a
 * name), pronouns ("Can my bike…"), contractions of function words ("What's new"), and anything with a digit (form
 * numbers and versions: "Form 12b", "v2.4.0" describe one page, not a group).
 */
const ARTICLES = new Set("a an the un une le la les el los las der die das ein eine".split(" "));
const PRONOUNS = new Set("i me my mine we us our ours you your yours he him his she her hers it its they them their theirs this that these those".split(" "));

const isStop = (w: string) => w === "&" || STOP_WORDS.has(w) || NAME_STOP_WORDS.has(w);
const isContraction = (w: string) => {
  const m = /^(.+?)['’](s|t|re|ve|ll|d|m)$/u.exec(w);
  return !!m && (/n$/u.test(m[1]!) && m[2] === "t" || isStop(m[1]!) || PRONOUNS.has(m[1]!));
};
const breaks = (w: string) => /\p{N}/u.test(w) || ARTICLES.has(w) || PRONOUNS.has(w) || isContraction(w);
const tidy = (w: string) => w.replace(/[.'’+-]+$/u, "");
// A brand's own casing stays ("eSignature", "iPhone").
const capFirst = (s: string) => (!s || /^\p{Ll}\p{Lu}/u.test(s) ? s : s[0]!.toUpperCase() + s.slice(1));
const round = (x: number) => Math.round(x * 1000) / 1000;
/** A phrase after a "·": lower case, unless the titles spell it as an acronym ("PDF", "AI"). */
const lowerFirst = (s: string) => (/^\p{Lu}{2,}/u.test(s) ? s : s[0]!.toLowerCase() + s.slice(1));
const stemOf = (w: string) => { const x = w.replace(/(ations?|ers?|ing|ed|ies|es|s)$/u, ""); return x.length >= 3 ? x : w; };

function segments(text: string): string[] {
  return text.normalize("NFKC").split(SEG_SPLIT).map((s) => s.trim()).filter(Boolean);
}
const segKey = (s: string) => s.toLowerCase().replace(/\s+/g, " ");

/** The words of one segment: lower-case keys and the original spellings. */
function words(seg: string): { k: string[]; o: string[] } {
  const o = (seg.match(WORD) ?? []).map(tidy).filter(Boolean);
  return { k: o.map((w) => w.toLowerCase()), o };
}

/**
 * Every phrase of one to four words in a segment: it neither starts nor ends on a function word, holds at most one
 * inside ("Proof of Address", not "Quotes for free today"), and stops at a brand word ("Acme Blog") or a word no
 * name holds (see ARTICLES).
 */
function eachPhrase(k: string[], brandWords: Set<string>, fn: (key: string, from: number, to: number) => void) {
  for (let i = 0; i < k.length; i++) {
    const a = k[i]!;
    if (a.length < 2 || isStop(a) || breaks(a) || brandWords.has(a)) continue;
    let inner = 0;
    for (let j = i; j < Math.min(k.length, i + MAX_WORDS); j++) {
      const w = k[j]!;
      if (breaks(w) || brandWords.has(w)) break;
      if (j > i && isStop(w)) { if (++inner > 1) break; continue; }
      if (w.length < 2) continue;
      fn(k.slice(i, j + 1).join(" "), i, j);
    }
  }
}

/**
 * The brand segments: the ones on a quarter of all titles or more (three titles at least) that are also spread
 * over most topics. Without groups (one topic, or a caller that has none) the share alone decides.
 */
export function brandSegments(pages: NamedPage[], groups?: number[][]): Set<string> {
  const pool = groups ? [...new Set(groups.flat())].map((i) => pages[i]!) : pages;
  const df = new Map<string, number>();
  for (const p of pool) for (const s of new Set(segments(p.title ?? "").map(segKey))) df.set(s, (df.get(s) ?? 0) + 1);
  const min = Math.max(3, pool.length * BRAND_SHARE);
  const many = new Set([...df].filter(([, n]) => n >= min).map(([s]) => s));
  if (!groups || groups.length < 2 || !many.size) return many;
  const spread = new Map<string, number>();
  for (const g of groups) {
    const here = new Set<string>();
    for (const i of g) for (const s of segments(pages[i]?.title ?? "")) { const k = segKey(s); if (many.has(k)) here.add(k); }
    for (const k of here) spread.set(k, (spread.get(k) ?? 0) + 1);
  }
  return new Set([...many].filter((k) => (spread.get(k) ?? 0) >= groups.length * 0.6));
}

/**
 * The words of short brand segments ("Acme", "Acme Labs"): never part of a name. Long template segments are not.
 */
function brandWordsOf(brand: Set<string>): Set<string> {
  const out = new Set<string>();
  for (const s of brand) { const { k } = words(s); if (k.length <= 2) k.forEach((w) => out.add(w)); }
  return out;
}

/** The segments of a page that can carry a name: title and H1, brand segments left out, each once. */
function pageSegments(p: NamedPage, brand: Set<string>): string[] {
  const out: string[] = [], seen = new Set<string>();
  for (const s of [...segments(p.title ?? ""), ...segments(p.h1 ?? "")]) {
    const k = segKey(s);
    if (brand.has(k) || seen.has(k)) continue;
    seen.add(k); out.push(s);
  }
  return out;
}

function trimAt(s: string, max: number): string {
  if (s.length <= max) return s;
  const cut = s.slice(0, max).replace(/\s+\S*$/u, "");
  return (cut || s.slice(0, max)) + "…";
}

/**
 * A page's own name: its H1 without brand segments (whole when it has none and is short), else its title's first
 * part.
 */
export function pageName(p: NamedPage, brand: Set<string>): string {
  const h1 = (p.h1 ?? "").replace(/\s+/g, " ").trim();
  const h1Segs = segments(h1);
  const h1Own = h1Segs.filter((s) => !brand.has(segKey(s)));
  const titleOwn = segments(p.title ?? "").filter((s) => !brand.has(segKey(s)));
  let raw = h1 && h1Own.length === h1Segs.length && h1.length <= MAX_LABEL ? h1 : (h1Own[0] ?? titleOwn[0] ?? "");
  // The brand in front of a section's name ("Acme Webinars") is set aside: the card already says whose it is.
  const bw = brandWordsOf(brand), ws = raw.trim().split(/\s+/u);
  let lead = 0;
  while (lead < ws.length - 1 && bw.has(ws[lead]!.toLowerCase())) lead++;
  if (lead) raw = ws.slice(lead).join(" ");
  return capFirst(trimAt(raw.trim(), MAX_LABEL));
}

/** A name that reads like a section's: a few words, no number, not a sentence. */
const sectionLike = (name: string, most = 4) => !!name && name.split(/\s+/).length <= most && !/[.!?…]$/u.test(name) && !/\p{N}/u.test(name);

/**
 * A page's name as a topic's, last resort: its numbers and versions out ("What's new in v1.2" → "What's new").
 */
function withoutNumbers(name: string): string {
  const bare = (w: string) => w.toLowerCase().replace(/[^\p{L}]/gu, "");
  const ws = name.split(/\s+/u).filter((w) => !/\p{N}/u.test(w));
  while (ws.length && isStop(bare(ws[ws.length - 1]!))) ws.pop();
  while (ws.length && isStop(bare(ws[0]!))) ws.shift();
  return ws.length ? capFirst(ws.join(" ")) : name;
}

/** The content words of a phrase key: what a page must have to be covered by the name. */
export const contentWords = (key: string) => key.split(" ").filter((w) => !isStop(w));

export interface Cand { key: string; s: number; fit: number; own: number; template: boolean }

/**
 * What naming reads of each page, worked out once: its phrases, its words, the words of its whole title (brand
 * segments too, for the template vocabulary, which lives mostly there: "Printable Form"), and on how many pages
 * each phrase is. Merging alike topics names the topics again (analyze.ts); with this it does not read 100,000
 * titles again.
 */
export interface NameIndex {
  brand: Set<string>;
  brandWords: Set<string>;
  phrases: Map<number, string[]>;
  words: Map<number, Set<string>>;
  titleStems: Map<number, string[]>;
  /** Each page's path as folders (hub and folder names), parsed once. */
  paths: Map<number, string[] | null>;
  df: Map<string, number>;
}

export function nameIndex(pages: NamedPage[], groups: number[][]): NameIndex {
  const at = [...new Set(groups.flat())];
  const brand = brandSegments(pages, groups);
  const brandWords = brandWordsOf(brand);
  const intern = new Map<string, string>();
  const one = (s: string) => { const x = intern.get(s); if (x !== undefined) return x; intern.set(s, s); return s; };
  const phrases = new Map<number, string[]>(), wordsOf = new Map<number, Set<string>>(), titleStems = new Map<number, string[]>();
  const paths = new Map<number, string[] | null>();
  const df = new Map<string, number>();
  for (const i of at) {
    const seen = new Set<string>(), ws = new Set<string>(), all = new Set<string>();
    for (const s of pageSegments(pages[i]!, brand)) { const { k } = words(s); k.forEach((w) => ws.add(one(w))); eachPhrase(k, brandWords, (key) => seen.add(one(key))); }
    for (const s of segments(`${pages[i]!.title ?? ""} | ${pages[i]!.h1 ?? ""}`)) words(s).k.forEach((w) => all.add(one(stemOf(w))));
    phrases.set(i, [...seen]); wordsOf.set(i, ws); titleStems.set(i, [...all]); paths.set(i, pathSegs(pages[i]!.id));
    for (const key of seen) df.set(key, (df.get(key) ?? 0) + 1);
  }
  return { brand, brandWords, phrases, words: wordsOf, titleStems, paths, df };
}

/**
 * The site's template vocabulary: word stems on a quarter of the pages of several topics at once ("form" and
 * "forms", "template" and "templates" are one word here). Such words say nothing about any one topic.
 */
export function templateStems(ix: NameIndex, groups: number[][]): Set<string> {
  const strongIn = new Map<string, number>();
  for (const g of groups) {
    const tf = new Map<string, number>();
    for (const i of g) for (const w of ix.titleStems.get(i) ?? []) tf.set(w, (tf.get(w) ?? 0) + 1);
    for (const [w, c] of tf) if (c / Math.max(1, g.length) >= TEMPLATE_SHARE) strongIn.set(w, (strongIn.get(w) ?? 0) + 1);
  }
  const at = Math.max(3, Math.ceil(groups.length * 0.15));
  return new Set([...strongIn].filter(([, n]) => n >= at).map(([w]) => w));
}

/** Share of a group's pages that have every one of the words. */
export function coverOf(ix: NameIndex, g: number[], cw: string[]): number {
  if (!cw.length || !g.length) return 0;
  let n = 0;
  for (const i of g) { const ws = ix.words.get(i); if (ws && cw.every((w) => ws.has(w))) n++; }
  return n / g.length;
}

/**
 * The phrases that could name a group, best first: the share of the group that carries the phrase, times the share
 * of the phrase's pages that are in the group (`own`), with a bonus per word — a longer phrase that holds as many
 * pages is the better name. Distinctive phrases first, then (for the case nothing distinctive covers the group)
 * template ones.
 */
export function phraseCandidates(ix: NameIndex, g: number[], template: Set<string>): Cand[] {
  const m = g.length;
  const tf = new Map<string, number>();
  for (const i of g) for (const key of ix.phrases.get(i) ?? []) tf.set(key, (tf.get(key) ?? 0) + 1);
  const minTf = m < 4 ? 1 : Math.max(2, Math.ceil(m * 0.08));
  const out: Cand[] = [];
  for (const [key, c] of tf) {
    if (c < minTf) continue;
    const cw = contentWords(key);
    if (!cw.length) continue;
    const share = c / m, own = c / (ix.df.get(key) ?? c);
    out.push({ key, s: share * Math.pow(own, 0.8) * (1 + 0.25 * (cw.length - 1)), fit: 0, own, template: cw.every((w) => template.has(stemOf(w))) });
  }
  out.sort((a, b) => b.s - a.s || b.key.length - a.key.length);
  const top = out.filter((c) => !c.template).slice(0, 12);
  const tpl = out.filter((c) => c.template && contentWords(c.key).length >= 2).slice(0, 12);
  for (const c of [...top, ...tpl]) c.fit = coverOf(ix, g, contentWords(c.key));
  return [...top, ...tpl];
}

/**
 * A group's own choice of phrase: the best distinctive one that passes the check, else the best-covering template
 * one.
 */
export function ownPhrase(cs: Cand[]): Cand | undefined {
  const d = cs.filter((c) => !c.template);
  const top = d[0];
  const pick = (top && d.find((c) => c.fit >= NAME_FIT_MIN && c.s >= top.s * 0.5))
    ?? d.find((c) => c.fit >= NAME_FIT_MIN)
    ?? cs.filter((c) => c.template && c.fit >= 0.5).sort((a, b) => b.fit - a.fit || b.key.length - a.key.length)[0];
  if (!pick || pick.key.includes(" ")) return pick;
  // One word says less than the phrase it stands in: "Rental" could be anything, "Kayak Rental" is what the pages
  // offer.
  return d.find((c) => c.key.includes(" ") && c.key.split(" ").includes(pick.key) && c.s >= pick.s * 0.45 && c.fit >= pick.fit * 0.6) ?? pick;
}

/** A bare word names a group only when it covers the group well and is the group's own word. */
const wordHolds = (c: Cand) => c.key.includes(" ") || c.template || (c.fit >= WORD_FIT_MIN && c.own >= WORD_OWN_MIN);

const LOCALE_SEG = /^[a-z]{2}(?:[-_][a-z]{2,4})?$/i;
/** A page's path as folders, a locale prefix set aside; null for a bad URL or none. */
function pathSegs(id?: string): string[] | null {
  if (!id) return null;
  let path = "";
  try { path = new URL(id).pathname; } catch { return null; }
  const seg = path.split("/").filter(Boolean).map((s) => { try { return decodeURIComponent(s).toLowerCase(); } catch { return s.toLowerCase(); } });
  if (seg.length > 1 && LOCALE_SEG.test(seg[0]!)) seg.shift();
  return seg;
}

/**
 * A folder as words: "gov-forms" → "GOV Forms" is wrong, so only codes of two or three letters are capitals ("IE
 * Forms").
 */
function folderWords(seg: string): string {
  const parts = seg.split(/[-_.+]+/u).filter((w) => w && !/\p{N}/u.test(w));
  if (!parts.length || parts.length > 4) return "";
  return parts.map((w) => (w.length <= 3 && /^\p{L}+$/u.test(w) && !isStop(w) ? w.toUpperCase() : capFirst(w))).join(" ");
}

/**
 * Names for the given topics. `groups` are page positions (the caller passes the pages a name may come from — the
 * main language's); `central` the position of each topic's most central page (-1 for none); `folders` each topic's
 * most common URL folder, for a last resort; `index`, when the caller names the same pages more than once
 * (nameIndex). Every name is unique within the call, case aside.
 */
export function topicNames(pages: NamedPage[], groups: number[][], central: number[], folders: string[] = [], index?: NameIndex): TopicName[] {
  const ix = index ?? nameIndex(pages, groups);
  const { brand, brandWords } = ix;
  const segsOf = (i: number) => pageSegments(pages[i]!, brand);
  const template = templateStems(ix, groups);
  const cands = groups.map((g) => phraseCandidates(ix, g, template));
  const own = cands.map(ownPhrase);

  // The phrase as the titles spell it: its most common original form ("Kayak Hire Contract", "VAT Return").
  const spelled = (g: number[], key: string) => {
    const n = new Map<string, number>();
    for (const i of g) for (const s of segsOf(i)) {
      const { k, o } = words(s);
      eachPhrase(k, brandWords, (kk, a, b) => { if (kk === key) { const f = o.slice(a, b + 1).join(" "); n.set(f, (n.get(f) ?? 0) + 1); } });
    }
    const best = [...n].sort((a, b) => b[1] - a[1])[0]?.[0] ?? key;
    return capFirst(trimAt(best, MAX_LABEL));
  };

  // Each topic's folder, the deepest one most of its pages (60%) sit under. A folder that is the folder of two
  // topics or more names none of them.
  const folderOf = groups.map((g) => {
    const n = new Map<string, number>();
    for (const i of g) { const s = ix.paths.get(i) ?? null; if (!s) continue; for (let d = 1; d < s.length; d++) { const k = s.slice(0, d).join("/"); n.set(k, (n.get(k) ?? 0) + 1); } }
    let best = "";
    for (const [k, c] of n) if (c >= g.length * 0.6 && k.split("/").length > (best ? best.split("/").length : 0)) best = k;
    return best;
  });
  const folderUse = new Map<string, number>();
  for (const f of folderOf) if (f) folderUse.set(f, (folderUse.get(f) ?? 0) + 1);
  const folderName = (gi: number) => {
    const f = folderOf[gi];
    if (!f || folderUse.get(f)! > 1) return "";
    const name = folderWords(f.split("/").pop()!);
    // "Forms" alone is the site's template; "IE Forms" says which.
    return name && name.split(" ").some((w) => !template.has(stemOf(w.toLowerCase()))) ? name : "";
  };

  // The hub — a member whose address the others sit under (/gov-forms holds /gov-forms/<form>), when it holds at
  // least a third of them. Its name is the section's own name for the group ("Government Forms").
  const hubName = (g: number[]) => {
    const paths = new Map<string, number>();
    const under = new Map<string, number>();
    for (const i of g) {
      const s = ix.paths.get(i) ?? null; if (!s || !s.length) continue;
      paths.set(s.join("/"), i);
      for (let d = 1; d < s.length; d++) { const k = s.slice(0, d).join("/"); under.set(k, (under.get(k) ?? 0) + 1); }
    }
    let hub = -1, most = Math.max(3, g.length / 3);
    for (const [p, i] of paths) { const c = under.get(p) ?? 0; if (c >= most) { most = c; hub = i; } }
    if (hub < 0) return "";
    const name = pageName(pages[hub]!, brand);
    return sectionLike(name, 5) ? name : "";
  };

  // A topic no single phrase covers is named by its two best phrases together, each a whole phrase, joined with
  // "&".
  const pairOf = (g: number[], cs: Cand[], min = NAME_FIT_MIN) => {
    // Each part a whole phrase of its own: not another topic's name, not already a pair ("A & B & C").
    const takenWords = new Set([...taken.keys()].flatMap(contentWords));
    const d = cs.filter((c) => !c.template && !taken.has(c.key) && !c.key.split(" ").includes("&") && !contentWords(c.key).every((w) => takenWords.has(w))).slice(0, 6);
    // Two forms of one word ("signature", "signed") are one word to a reader: a shared start of four letters is
    // enough.
    const near = (w: string, x: string) => stemOf(x) === stemOf(w) || (Math.min(w.length, x.length) >= 4 && w.slice(0, 4) === x.slice(0, 4));
    for (let a = 0; a < d.length; a++) for (let b = a + 1; b < d.length; b++) {
      const wa = contentWords(d[a]!.key), wb = contentWords(d[b]!.key);
      if (wa.some((w) => wb.some((x) => near(w, x)))) continue;
      let n = 0;
      for (const i of g) { const ws = ix.words.get(i); if (ws && (wa.every((w) => ws.has(w)) || wb.every((w) => ws.has(w)))) n++; }
      if (n / g.length >= min) return { label: `${spelled(g, d[a]!.key)} & ${capFirst(spelled(g, d[b]!.key))}`, fit: n / g.length };
      return null; // The best two do not cover it; weaker pairs would only be a longer guess
    }
    return null;
  };

  // Largest topics name themselves first. A smaller topic whose phrase is taken takes its next phrase if that is
  // nearly as good, or keeps the phrase with the word that sets it apart ("Rental Law Terms Explained · deposit").
  const order = groups.map((_, i) => i).sort((a, b) => groups[b]!.length - groups[a]!.length);
  const taken = new Map<string, number>();
  const out: TopicName[] = groups.map(() => ({ label: "", key: "", fit: 0, from: "none" }));
  for (const gi of order) {
    const g = groups[gi]!, cs = cands[gi]!, mine = own[gi];
    const from = mine?.template ? "template" : "phrase";
    if (mine && wordHolds(mine) && !taken.has(mine.key)) {
      taken.set(mine.key, gi);
      out[gi] = { label: spelled(g, mine.key), key: mine.key, fit: round(mine.fit), from };
      continue;
    }
    if (mine && wordHolds(mine)) {
      const next = cs.find((c) => !c.template && wordHolds(c) && !taken.has(c.key) && c.fit >= NAME_FIT_MIN && c.s >= mine.s * 0.5);
      if (next) {
        taken.set(next.key, gi);
        out[gi] = { label: spelled(g, next.key), key: mine.key, fit: round(next.fit), from: "phrase" };
        continue;
      }
      const theirs = new Set(contentWords(out[taken.get(mine.key)!]!.key));
      const mineWords = new Set(contentWords(mine.key));
      const word = cs.find((c) => !c.key.includes(" ") && !c.template && !mineWords.has(c.key) && !theirs.has(c.key));
      if (word) {
        out[gi] = { label: `${spelled(g, mine.key)} · ${lowerFirst(spelled(g, word.key))}`, key: mine.key, fit: round(mine.fit), from };
        continue;
      }
    }
    // No phrase holds the topic, or only a bare word that says little: what a person would call the group.
    const key = mine?.key ?? "";
    const fitName = (name: string) => round(coverOf(ix, g, contentWords(words(name).k.join(" "))));
    const hub = hubName(g);
    if (hub) { out[gi] = { label: hub, key, fit: fitName(hub), from: "hub" }; continue; }
    const folder = folderName(gi);
    if (folder) { out[gi] = { label: folder, key, fit: fitName(folder), from: "folder" }; continue; }
    // With no phrase at all, the most central page names the topic when its name is short, like a section's
    // ("Shipping Rates"); an article's title ("How to Pick a Font for Your Thesis Draft") names one page, so the
    // two best phrases go first there, even when together they cover little (the low fit says so).
    const c = central[gi] ?? -1;
    const name = c >= 0 ? pageName(pages[c]!, brand) : "";
    if (!mine && sectionLike(name)) { out[gi] = { label: name, key, fit: fitName(name), from: "page" }; continue; }
    // A bare word that covers little is a worse name than two phrases that cover a little more between them.
    const weakWord = !!mine && !mine.key.includes(" ") && mine.fit < WORD_FIT_MIN;
    const two = pairOf(g, cs, weakWord ? 0.1 : NAME_FIT_MIN);
    if (two && (!mine || two.fit >= mine.fit + (weakWord ? 0.05 : 0.15))) { out[gi] = { label: two.label, key, fit: round(two.fit), from: "pair" }; continue; }
    if (mine) {
      // The bare word after all; told apart by a word of its own when a larger topic has it already.
      const other = taken.get(mine.key);
      const word = other == null ? null : cs.find((x) => !x.key.includes(" ") && !x.template && x.key !== mine.key && !contentWords(out[other]!.label.toLowerCase()).includes(x.key));
      if (other == null) taken.set(mine.key, gi);
      out[gi] = { label: word ? `${spelled(g, mine.key)} · ${lowerFirst(spelled(g, word.key))}` : spelled(g, mine.key), key: mine.key, fit: round(mine.fit), from };
      continue;
    }
    const loose = pairOf(g, cs, 0.1);
    if (loose) out[gi] = { label: loose.label, key, fit: round(loose.fit), from: "pair" };
    else if (name) { const plain = withoutNumbers(name); out[gi] = { label: plain, key, fit: fitName(plain), from: "page" }; }
    else if (folders[gi]) out[gi] = { label: capFirst(folders[gi]!), key, fit: 0, from: "none" };
  }

  // Still the same name twice (two central pages titled alike): the folder, then a number, tells them apart.
  const byLabel = new Map<string, number[]>();
  out.forEach((t, i) => { if (t.label) { const k = t.label.toLowerCase(); byLabel.set(k, [...(byLabel.get(k) ?? []), i]); } });
  for (const idx of byLabel.values()) {
    if (idx.length < 2) continue;
    const fs = idx.map((i) => folders[i] ?? "");
    idx.forEach((i, n) => { const f = fs[n]; if (n > 0 && f && fs.filter((x) => x === f).length === 1) out[i]!.label += ` · /${f}`; });
  }
  const used = new Map<string, number>();
  for (const t of out) {
    if (!t.label) continue;
    const k = t.label.toLowerCase(), n = (used.get(k) ?? 0) + 1;
    used.set(k, n);
    if (n > 1) t.label = `${t.label} (${n})`;
  }
  return out;
}
