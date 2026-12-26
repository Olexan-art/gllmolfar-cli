/**
 * What a page vector is made of, and the prompt EmbeddingGemma expects around it. EmbeddingGemma is trained with
 * task prompts. Leaving them out still returns vectors and nothing errors; the neighbours are just worse. Page
 * vectors use the document form so the same vector serves similarity, clustering and semantic search; a search
 * query uses the query form.
 */
export interface PageLike {
  title?: string;
  h1?: string[];
  metaDescription?: string;
  bodyText?: string;
  h2?: string[];
}

/** Characters, not tokens: about 4 characters per token for English, so 2,000 chars is ~512 tokens. */
export const DEFAULT_MAX_CHARS = 2_000;

export function pageContent(p: PageLike, maxChars = DEFAULT_MAX_CHARS): string {
  const h1 = (p.h1 ?? []).join(". ");
  const parts = [h1, p.metaDescription ?? "", p.bodyText ?? ""].map((s) => s.replace(/\s+/g, " ").trim()).filter(Boolean);
  // Drop the h1 from the body start when the body repeats it.
  let text = parts.join(". ");
  if (text.length > maxChars) {
    const cut = text.lastIndexOf(" ", maxChars);
    text = text.slice(0, cut > maxChars * 0.8 ? cut : maxChars);
  }
  return text;
}

export function documentPrompt(p: PageLike, maxChars = DEFAULT_MAX_CHARS): string {
  const title = (p.title ?? "").replace(/\s+/g, " ").trim() || "none";
  return `title: ${title} | text: ${pageContent(p, maxChars)}`;
}

export function queryPrompt(query: string): string {
  return `task: search result | query: ${query.trim()}`;
}

export interface Section { prompt: string; weight: number }

/** One embedding input of a page: its prompt, its weight in the page vector, and what it holds. */
export interface Chunk extends Section { heading: string; text: string }
/** A page cut for embedding: the inputs, and how much of the body they cover. */
export interface Chunks { sections: Chunk[]; bodyChars: number; charsCovered: number; candidates: number }

/**
 * A page as the inputs a retriever would embed, so every part of it can shape the page vector and be found on its
 * own. The rules follow what Google has published about chunking for retrieval (Vertex AI Search, layout-aware
 * chunking): a chunk never mixes two layout blocks — here, never two H2 sections; it stays under a token limit
 * (Vertex: 100-500 tokens; here the model's own input size, 256 tokens by default); and a chunk from the middle of
 * a document carries the title and its heading, because "appending title and headings at all levels to chunks from
 * the middle of the document can help prevent context loss". The prompt is EmbeddingGemma's document format,
 * "title: {title} | text: {text}". Inside a section the text is cut at sentence ends with a small overlap
 * (pagePassages, the Vectorscope's cut). The first input is the page as a whole — title, H1, description, the
 * opening — and weighs a little more. Past `maxSections` inputs the page is covered rather than cut short: every
 * section gets its first chunk before any section gets a second, and when even that does not fit, sections are
 * taken evenly across the page. `charsCovered` says how much of the body the kept inputs hold. With maxSections =
 * 1 this is exactly documentPrompt.
 */
/**
 * What a site repeats on many pages — sentences of a page template ("The entry above is written by …") and
 * template section headings ("01 What it is and how it works", "Asked out loud").
 */
export interface SiteTemplate { sentences: string[]; headings: string[] }
export const TEMPLATE_SHARE = 0.2;
export const TEMPLATE_MIN_PAGES = 5;
/** A section that is only this short (a list of links, "Sources: …") is not an input of its own. */
export const MIN_CHUNK_CHARS = 160;
export const templateSentences = (text: string): string[] =>
  (text || "").replace(/\s+/g, " ").split(/(?<=[.!?])\s+/).map((x) => x.trim()).filter((x) => x.length >= 30);
export const bareHeading = (h: string): string => h.replace(/\s+/g, " ").replace(/^\s*\d{1,2}[.)]?\s+/, "").trim().toLowerCase();

/**
 * The template of a set of pages: sentences and headings on at least 20% of them (and at least 5). Fewer than 10
 * pages: none.
 */
export function learnTemplate(pages: PageLike[]): SiteTemplate {
  if (pages.length < 10) return { sentences: [], headings: [] };
  const min = Math.max(TEMPLATE_MIN_PAGES, Math.ceil(pages.length * TEMPLATE_SHARE));
  const sf = new Map<string, number>(), hf = new Map<string, number>();
  for (const p of pages) {
    for (const s of new Set(templateSentences(p.bodyText ?? ""))) sf.set(s, (sf.get(s) ?? 0) + 1);
    for (const h of new Set((p.h2 ?? []).map(bareHeading))) if (h) hf.set(h, (hf.get(h) ?? 0) + 1);
  }
  const pick = (m: Map<string, number>, cap: number) => [...m].filter(([, k]) => k >= min).sort((a, b) => b[1] - a[1]).slice(0, cap).map(([s]) => s);
  return { sentences: pick(sf, 200), headings: pick(hf, 60) };
}

export function embedChunks(p0: PageLike, maxChars = DEFAULT_MAX_CHARS, maxSections = 16, tpl?: SiteTemplate | null): Chunks {
  let p = p0;
  if (tpl && tpl.sentences.length && p0.bodyText) {
    let b = p0.bodyText.replace(/\s+/g, " ");
    for (const s of tpl.sentences) if (b.includes(s)) b = b.split(s).join(" ");
    p = { ...p0, bodyText: b };
  }
  const prompt = documentPrompt(p, maxChars), opening = pageContent(p, maxChars);
  const body = (p.bodyText ?? "").replace(/\s+/g, " ").trim();
  const first: Chunk = { prompt, weight: 1, heading: "", text: opening };
  // How much of the body the first input already holds.
  const at = body ? opening.indexOf(body.slice(0, Math.min(40, body.length))) : -1;
  const openEnd = at >= 0 ? Math.min(body.length, opening.length - at) : 0;
  // One input holds what the opening holds of the body (openEnd). It said the whole body whenever the body was
  // under 1.2 × maxChars, but H1, description and body together are cut at maxChars, so a 2,300-character body
  // reported 100% while its last few hundred characters were never embedded.
  if (maxSections <= 1 || body.length <= maxChars * 1.2) return { sections: [first], bodyChars: body.length, charsCovered: openEnd, candidates: 1 };
  const title = (p.title ?? "").replace(/\s+/g, " ").trim() || "none";
  // Room for "title: … — heading | text: " inside the model's input.
  const size = Math.max(300, maxChars - 160), overlap = Math.round(maxChars * 0.1);
  // Sections: the body cut where each H2 appears, in order (pagePassages' cut).
  const bounds: Array<{ at: number; heading: string }> = [{ at: 0, heading: "" }];
  let from0 = 0;
  for (const raw of p.h2 ?? []) {
    const h = raw.replace(/\s+/g, " ").trim();
    if (h.length < 3) continue;
    const at = body.indexOf(h, from0);
    if (at > from0) { bounds.push({ at, heading: h }); from0 = at + h.length; }
  }
  type Cand = { heading: string; text: string; from: number; to: number; sec: number; nth: number };
  const cands: Cand[] = [];
  bounds.forEach((b, sec) => {
    const end = sec + 1 < bounds.length ? bounds[sec + 1].at : body.length;
    let i = b.at, nth = 0;
    while (i < end) {
      let e = Math.min(end, i + size);
      if (e < end) {
        const w = body.slice(i, e);
        const sen = Math.max(w.lastIndexOf(". "), w.lastIndexOf("? "), w.lastIndexOf("! "));
        const sp = w.lastIndexOf(" ");
        if (sen > size * 0.5) e = i + sen + 1; else if (sp > size * 0.4) e = i + sp;
      }
      const text = body.slice(i, e).trim();
      const last = cands[cands.length - 1];
      // A sliver (a heading with a line under it) joins the chunk before it in its section.
      if (text.length < 40 && last && last.sec === sec) { last.text = body.slice(last.from, e).trim(); last.to = e; }
      else if (text && e > openEnd) cands.push({ heading: b.heading, text, from: i, to: e, sec, nth: nth++ });
      if (e >= end) break;
      i = nextWindowStart(body, e, Math.max(e - overlap, i + Math.max(100, size - overlap)));
    }
  });
  // Coverage first: round 1 takes each section's first chunk, round 2 each second, and so on. A section the
  // opening has already begun (its first chunk starts inside the first input) comes last in every round.
  const budget = maxSections - 1;
  const bySec = [...new Set(cands.map((c) => c.sec))].map((s) => cands.filter((c) => c.sec === s));
  bySec.sort((a, b) => Number(a[0].from < openEnd) - Number(b[0].from < openEnd) || a[0].from - b[0].from);
  let picked: Cand[] = [];
  if (bySec.length > budget) {
    // Not even one chunk per section: sections taken evenly across the page, fresh ones first.
    const fresh = bySec.filter((l) => l[0].from >= openEnd), pool = fresh.length >= budget ? fresh : bySec;
    for (let k = 0; k < budget; k++) picked.push(pool[Math.floor((k * pool.length) / budget)][0]);
  } else {
    for (let round = 0; picked.length < budget; round++) {
      let any = false;
      for (const list of bySec) { if (list[round] && picked.length < budget) { picked.push(list[round]); any = true; } }
      if (!any) break;
    }
  }
  picked = [...new Set(picked)].sort((a, b) => a.from - b.from);
  const out: Chunk[] = [{ ...first, weight: 1.5 }];
  const tplHeads = tpl ? new Set(tpl.headings) : null;
  const sent: Cand[] = [];
  for (const c of picked) {
    let text = c.text, heading = c.heading;
    // A template heading still cuts the page, but is written neither in the prompt nor at the chunk's start.
    if (tplHeads && heading && tplHeads.has(bareHeading(heading))) { if (text.startsWith(heading)) text = text.slice(heading.length).trim(); heading = ""; }
    if (tpl && text.length < MIN_CHUNK_CHARS) continue;
    sent.push(c);
    out.push({ prompt: `title: ${title}${heading ? " — " + heading : ""} | text: ${text}`, weight: Math.min(1, Math.sqrt(text.length / maxChars)), heading: c.heading, text });
  }
  // What the kept inputs hold of the body, overlaps counted once. counted over the chunks actually sent; a chunk
  // dropped above for being under MIN_CHUNK_CHARS was counted as covered although the model never read it.
  let covered = 0, reach = 0;
  for (const r of [{ from: 0, to: openEnd }, ...sent]) { const a = Math.max(r.from, reach); if (r.to > a) covered += r.to - a; reach = Math.max(reach, r.to); }
  return { sections: out, bodyChars: body.length, charsCovered: Math.min(body.length, covered), candidates: cands.length + 1 };
}

/** The embedding inputs alone (embedChunks); kept for the callers that need no more than the prompts. */
export function documentSections(p: PageLike, maxChars = DEFAULT_MAX_CHARS, maxSections = 16, tpl?: SiteTemplate | null): Section[] {
  return embedChunks(p, maxChars, maxSections, tpl).sections.map((c) => ({ prompt: c.prompt, weight: c.weight }));
}

/** Weighted mean of section vectors, normalised: the page vector. */
export function poolVectors(vecs: Float32Array[], weights: number[]): Float32Array {
  const out = new Float32Array(vecs[0].length);
  vecs.forEach((v, i) => { const w = weights[i] ?? 1; for (let j = 0; j < v.length; j++) out[j] += v[j] * w; });
  let n = 0; for (let j = 0; j < out.length; j++) n += out[j] * out[j];
  n = Math.sqrt(n) || 1;
  for (let j = 0; j < out.length; j++) out[j] /= n;
  return out;
}

/** A page as readable passages, for the page lens (what the page is about, passage by passage). Origin: */
export const PASSAGES_PER_PAGE = 26;

export interface Passage { index: number; heading: string | null; text: string }
export interface Passages { passages: Passage[]; bodyChars: number; charsRead: number; capReached: boolean }

export function nextWindowStart(text: string, end: number, proposed: number): number {
  let start = Math.min(proposed, end);
  if (start > 0 && start < end && !/\s/.test(text[start - 1])) {
    const space = text.indexOf(" ", start);
    if (space !== -1 && space < end) start = space + 1;
  }
  return start;
}

export function sentenceAwareSplit(text: string, maxChars: number, overlap: number): string[] {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= maxChars) return clean ? [clean] : [];
  const out: string[] = [];
  const step = Math.max(100, maxChars - overlap);
  let i = 0;
  while (i < clean.length) {
    let end = Math.min(clean.length, i + maxChars);
    if (end < clean.length) {
      const slice = clean.slice(i, end);
      const sp = Math.max(slice.lastIndexOf(". "), slice.lastIndexOf("? "), slice.lastIndexOf("! "), slice.lastIndexOf(" "));
      if (sp > maxChars * 0.4) end = i + sp + 1;
    }
    const part = clean.slice(i, end).trim();
    if (part) out.push(part);
    if (end >= clean.length) break;
    i = nextWindowStart(clean, end, Math.max(end - overlap, i + step));
  }
  return out;
}

export function pagePassages(p: PageLike, maxChars = 1_200, overlap = 150, cap = PASSAGES_PER_PAGE): Passages {
  const body = (p.bodyText ?? "").replace(/\s+/g, " ").trim();
  const sections: Array<{ heading: string | null; text: string }> = [];
  let from = 0, prev = 0, head: string | null = null;
  for (const raw of p.h2 ?? []) {
    const h = raw.replace(/\s+/g, " ").trim();
    if (h.length < 3) continue;
    const at = body.indexOf(h, from);
    if (at > from) { sections.push({ heading: head, text: body.slice(prev, at) }); prev = at; head = h; from = at + h.length; }
  }
  sections.push({ heading: head, text: body.slice(prev) });
  let all: Passage[] = [];
  for (const s of sections) for (const t of sentenceAwareSplit(s.text, maxChars, overlap)) all.push({ index: 0, heading: s.heading, text: t });
  // A sliver (a heading with a line under it) joins the passage before it when that still fits.
  const merged: Passage[] = [];
  for (const c of all) {
    const host = merged[merged.length - 1];
    if (host && c.text.length < 40 && host.text.length + c.text.length + 1 <= maxChars) host.text += " " + c.text;
    else merged.push(c);
  }
  all = merged.filter((c) => c.text.length >= 40 || merged.length === 1);
  const capReached = all.length > cap;
  const kept = all.slice(0, cap).map((c, i) => ({ ...c, index: i }));
  // What the kept passages cover, without counting overlaps twice: where the last one ends in the body.
  let charsRead = body.length;
  if (capReached) { const lastText = kept[kept.length - 1].text; const at = body.indexOf(lastText.slice(0, 80)); charsRead = at >= 0 ? at + lastText.length : kept.reduce((t, c) => t + c.text.length, 0); }
  return { passages: kept, bodyChars: body.length, charsRead: Math.min(body.length, charsRead), capReached };
}
