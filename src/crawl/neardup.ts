/**
 * Near duplicates by text — pages whose main text is almost the same word for word, the check Screaming Frog calls
 * "near duplicates". The exact check compares a sha1 of the text (page.ts contentHash); the meaning check compares
 * embeddings. This one compares the words themselves and needs no model. How: - The page's main text (page.ts
 * bodyText, chrome already removed) is cut into words (letters and digits, lower case) and the words into
 * overlapping 5-word shingles. - A MinHash signature of SIG_SIZE values stands for the set of shingles: for each
 * of SIG_SIZE seeded hash functions, the smallest hash over all shingles. Two signatures agree in a position with
 * a probability equal to the Jaccard similarity of the two shingle sets. Only the low 16 bits of each minimum are
 * kept (b-bit MinHash): that adds a 1/65536 chance of a false agreement, which TEXT_DUP_MIN cannot notice, and
 * halves the size. - The crawler stores the signature on the page (`textSig`, base64, about 256 characters). A
 * pair at Jaccard 0.9 shares a band with probability 1 − (1 − 0.9^8)^12 ≈ 0.999; a pair at 0.5, about 0.05. The
 * threshold: TEXT_DUP_MIN = 0.9 Jaccard of 5-word shingles, estimated from the signatures (± about 0.03 at that
 * level with 96 values). Screaming Frog's default is 90% too. Below it, two pages that share a template and a few
 * paragraphs are not copies.
 */

import { wordTokens } from "./words.js";

export const SHINGLE = 5;
export const SIG_SIZE = 96;
export const BANDS = 12;
export const ROWS = 8;
/** Pages with fewer shingles than this get no signature: a handful of words is not a text to compare. */
export const MIN_SHINGLES = 10;
/** The similarity at or above which two pages are near duplicates by text (Jaccard of 5-word shingles). */
export const TEXT_DUP_MIN = 0.9;
export const BUCKET_ALL = 60;
export const BUCKET_WINDOW = 30;

/** FNV-1a, 32 bits, over UTF-16 code units: the shingle's hash before the seeded mixes. */
function fnv(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return h >>> 0;
}
/** Murmur3's finaliser: a good 32-bit mix, so x ^ seed gives SIG_SIZE independent-looking hashes. */
function mix(x: number): number {
  x ^= x >>> 16; x = Math.imul(x, 0x85ebca6b);
  x ^= x >>> 13; x = Math.imul(x, 0xc2b2ae35);
  x ^= x >>> 16;
  return x >>> 0;
}
const SEEDS = Array.from({ length: SIG_SIZE }, (_, i) => mix(0x9e3779b9 + Math.imul(i + 1, 0x7f4a7c15)));

/**
 * Words of a text, lower case, letters and digits only. a run of CJK or Thai-family letters is cut into word-sized
 * pieces (words.ts); a whole Chinese paragraph had been one "word", so such pages never got a signature.
 */
export function textWords(text: string): string[] {
  return wordTokens(text);
}

/** The page's MinHash signature as base64, or undefined when the text is too short to compare. */
export function textSignature(text: string): string | undefined {
  const w = textWords(text);
  const n = w.length - SHINGLE + 1;
  if (n < MIN_SHINGLES) return undefined;
  const seen = new Set<number>();
  for (let i = 0; i < n; i++) seen.add(fnv(w.slice(i, i + SHINGLE).join(" ")));
  if (seen.size < MIN_SHINGLES) return undefined;
  const min = new Uint32Array(SIG_SIZE).fill(0xffffffff);
  for (const x of seen) for (let k = 0; k < SIG_SIZE; k++) { const v = mix(x ^ SEEDS[k]); if (v < min[k]) min[k] = v; }
  let bin = "";
  for (let k = 0; k < SIG_SIZE; k++) bin += String.fromCharCode(min[k] & 0xff, (min[k] >>> 8) & 0xff);
  return btoa(bin);
}

/** A signature back to its 16-bit values; null when it is not one of ours. */
export function decodeSignature(sig: string | undefined | null): Uint16Array | null {
  if (!sig) return null;
  let bin: string;
  try { bin = atob(sig); } catch { return null; }
  if (bin.length !== SIG_SIZE * 2) return null;
  const out = new Uint16Array(SIG_SIZE);
  for (let k = 0; k < SIG_SIZE; k++) out[k] = bin.charCodeAt(2 * k) | (bin.charCodeAt(2 * k + 1) << 8);
  return out;
}

/** The estimated Jaccard similarity of two signatures: the share of positions that agree. */
export function signatureSimilarity(a: Uint16Array, b: Uint16Array): number {
  let same = 0;
  for (let k = 0; k < SIG_SIZE; k++) if (a[k] === b[k]) same++;
  return same / SIG_SIZE;
}

export interface TextNearPair { a: number; b: number; sim: number }

/**
 * Pairs of items whose signatures estimate a similarity at or above `min`, by LSH banding (see the top of the
 * file). `skip(a, b)` leaves a pair out (one page under two tracking tags, a translation, one paginated series…).
 * Items without a valid signature take no part. Pairs come out most similar first, `a` < `b`.
 */
export function textNearPairs(sigs: Array<string | undefined | null>, opts: { min?: number; skip?: (a: number, b: number) => boolean } = {}): TextNearPair[] {
  const min = opts.min ?? TEXT_DUP_MIN;
  const dec = sigs.map(decodeSignature);
  const buckets = new Map<string, number[]>();
  for (let i = 0; i < dec.length; i++) {
    const s = dec[i];
    if (!s) continue;
    for (let b = 0; b < BANDS; b++) {
      let key = String.fromCharCode(65 + b);
      for (let r = 0; r < ROWS; r++) key += String.fromCharCode(s[b * ROWS + r]);
      const list = buckets.get(key);
      if (list) list.push(i); else buckets.set(key, [i]);
    }
  }
  const done = new Set<number>(), out: TextNearPair[] = [];
  const N = dec.length;
  const consider = (i: number, j: number) => {
    const a = Math.min(i, j), b = Math.max(i, j), id = a * N + b;
    if (done.has(id)) return;
    done.add(id);
    const sim = signatureSimilarity(dec[a]!, dec[b]!);
    if (sim >= min && !(opts.skip && opts.skip(a, b))) out.push({ a, b, sim });
  };
  for (const list of buckets.values()) {
    if (list.length < 2) continue;
    const wide = list.length > BUCKET_ALL;
    for (let x = 0; x < list.length; x++) {
      const end = wide ? Math.min(list.length, x + 1 + BUCKET_WINDOW) : list.length;
      for (let y = x + 1; y < end; y++) consider(list[x], list[y]);
    }
  }
  return out.sort((p, q) => q.sim - p.sim || p.a - q.a || p.b - q.b);
}

/** For each item in a pair, the other item it is most similar to. */
export function closestOf(pairs: TextNearPair[]): Map<number, { other: number; sim: number }> {
  const best = new Map<number, { other: number; sim: number }>();
  for (const p of pairs) {
    const x = best.get(p.a); if (!x || p.sim > x.sim) best.set(p.a, { other: p.b, sim: p.sim });
    const y = best.get(p.b); if (!y || p.sim > y.sim) best.set(p.b, { other: p.a, sim: p.sim });
  }
  return best;
}
