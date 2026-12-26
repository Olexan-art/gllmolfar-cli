/**
 * Cluster names from distinctive words (TF-IDF over titles and H1s). A word that appears on most pages of the
 * site, the brand for instance, scores near zero by construction.
 */
export const STOP_WORDS = new Set(("a an and are as at be by for from has have how in into is it its of on or our that the this to was what when where which who why will with you your " +
  "vs via can do does free online best new more all get use using page home " +
  // The function words of the other languages sites are written in.
  "de del la las el los en un una y o que con por para es su sus al lo como se " +
  "le les du des une et ou dans pour par sur au aux est qui " +
  "der die das und mit für von zu ist ein eine den dem im auf " +
  "w z na do od dla jak co to się nie jest że po za przez oraz czy " +
  "і й та в у з із на до від для як що це не є чи за по про через або").split(" "));

export function tokens(text: string): string[] {
  // NFKC, not NFKD: decomposing splits "й" or "é" into a letter and a mark, and the mark ends the word.
  return (text.toLowerCase().normalize("NFKC").match(/[\p{L}\p{N}][\p{L}\p{N}-]*/gu) ?? [])
    .filter((t) => t.length > 1 && !STOP_WORDS.has(t) && !/^\d+$/.test(t));
}

export function clusterTerms(docs: string[][], groups: number[][], top = 4): string[][] {
  const df = new Map<string, number>();
  for (const d of docs) for (const t of new Set(d)) df.set(t, (df.get(t) ?? 0) + 1);
  const N = docs.length || 1;
  return groups.map((members) => {
    const tf = new Map<string, number>();
    for (const i of members) for (const t of new Set(docs[i])) tf.set(t, (tf.get(t) ?? 0) + 1);
    // Its IDF is near zero, but in a mixed group where no word reaches 15% it still won:
    const scored = [...tf].filter(([t]) => N < 4 || (df.get(t) ?? 0) < N * 0.5).map(([t, c]) => {
      const share = c / members.length;
      const idf = Math.log(N / (df.get(t) ?? 1));
      return { t, s: share * idf * (share >= 0.15 ? 1 : 0.3) };
    }).sort((a, b) => b.s - a.s);
    // "form" and "forms" are one word to a reader.
    const out: string[] = [];
    const seen = new Set<string>();
    for (const x of scored) {
      const stem = x.t.replace(/(ies|es|s)$/, "");
      if (seen.has(stem)) continue;
      seen.add(stem);
      out.push(x.t);
      if (out.length === top) break;
    }
    return out;
  });
}

/**
 * They are fine in a title ("Sign a PDF in seconds today") and are what made names like "Today seconds" and
 * "Switch steps". Only names skip them; the terms (and every other use of tokens) keep them.
 */
export const NAME_STOP_WORDS = new Set(("today tomorrow yesterday now second seconds minute minutes min mins hour hours day days week weeks month months year years " +
  "instant instantly quick quickly fast faster easy easily simple simply just only also here there ever never always " +
  "step steps way ways thing things tip tips trick tricks example examples " +
  "make makes making try tries start starts starting learn learns find finds see need needs want let lets switch switches switching " +
  "click clicks go goes going one two three first about every each any").split(" "));

/** A crude stem, so convert / converter / converting and sign / signing read as one word to a name. */
function nameStem(t: string): string {
  const s = t.replace(/(ations?|ers?|ing|ed|ies|es|s)$/u, "");
  return s.length >= 3 ? s : t;
}

/** The terms that may name a topic: no low-information words, no two forms of one word ("Converter convert"). */
export function nameTerms(terms: string[]): string[] {
  const out: string[] = [], stems: string[] = [];
  for (const t of terms) {
    if (NAME_STOP_WORDS.has(t)) continue;
    const s = nameStem(t);
    if (stems.includes(s)) continue;
    stems.push(s); out.push(t);
  }
  return out;
}

const cap = (t: string) => (t ? t[0].toUpperCase() + t.slice(1) : t);

export function labelOf(terms: string[]): string {
  const named = nameTerms(terms);
  const t = (named.length ? named : terms).slice(0, 2).join(" ");
  return t ? cap(t) : "Unnamed";
}

/**
 * Six topics of one site were all "Fill sign". A name shared by several topics gets, for each of them, its most
 * distinguishing term — the best-scored of its own terms that none of the others with that name has — or else the
 * URL folder most of its pages sit in, if the others' is another. Whatever still collides is numbered, so no two
 * topics of one run ever read the same. `terms` are a topic's terms, best first (clusterTerms); `folders` its
 * pages' first path folders, most common first.
 */
export function uniqueLabels(topics: Array<{ terms: string[]; folders?: string[] }>): string[] {
  const named = topics.map((x) => nameTerms(x.terms));
  const labels = topics.map((x) => labelOf(x.terms));
  const byLabel = new Map<string, number[]>();
  labels.forEach((l, i) => { const k = l.toLowerCase(); byLabel.set(k, [...(byLabel.get(k) ?? []), i]); });
  for (const group of byLabel.values()) {
    if (group.length < 2) continue;
    for (const i of group) {
      const base = new Set(labels[i].toLowerCase().split(" "));
      const others = new Set(group.filter((j) => j !== i).flatMap((j) => named[j]));
      const term = named[i].find((t) => !base.has(t) && !others.has(t));
      if (term) { labels[i] = `${labels[i]} · ${term}`; continue; }
      const folder = topics[i].folders?.[0];
      const otherFolders = new Set(group.filter((j) => j !== i).map((j) => topics[j].folders?.[0]));
      if (folder && !otherFolders.has(folder)) labels[i] = `${labels[i]} · /${folder}`;
    }
  }
  const seen = new Map<string, number>();
  return labels.map((l) => {
    const k = l.toLowerCase(), n = (seen.get(k) ?? 0) + 1;
    seen.set(k, n);
    return n === 1 ? l : `${l} (${n})`;
  });
}

/**
 * A five-page site was "Recpack p2p", named from one section, while its central page was the home page: a single
 * topic is the site itself. Its name is the home page's title — the part that most of the site's titles share (the
 * brand in "Docs — Recpack") when the title has parts, else the whole title.
 */
export function siteLabel(homeTitle: string, titles: string[]): string {
  const parts = homeTitle.split(/\s+[|·—–:-]\s+/u).map((s) => s.trim()).filter(Boolean);
  if (!parts.length) return "";
  if (parts.length === 1) return parts[0]!.slice(0, 70);
  const shared = parts.map((p) => ({ p, n: titles.filter((t) => t.toLowerCase().includes(p.toLowerCase())).length }));
  const best = shared.reduce((a, b) => (b.n > a.n ? b : a));
  return (best.n > 1 ? best.p : parts[0]!).slice(0, 70);
}
