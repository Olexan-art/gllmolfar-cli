/**
 * Words in scripts written without spaces. Counting by whitespace gave a Chinese, Japanese or Thai page about one
 * "word" per paragraph, so jsContent and ai.jsHidden (100 words and up) never fired there and lowContent fired on
 * every page. A run of such letters is counted at an estimated word length instead: two characters a word for Han
 * and kana, four code points for Thai, Lao, Khmer and Myanmar (their vowel signs are code points of their own).
 * Korean (Hangul) is written with spaces between words and is counted as before. A text with none of these scripts
 * is counted exactly as it was (test/words.test.ts), so Latin and Cyrillic counts, and every saved crawl, do not
 * move. Pure, no DOM: used by extract.ts (wordCount), page.ts (chrome and landmark shares) and neardup.ts
 * (shingles).
 */

const CJK = "\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}";
const SEA = "\\p{Script=Thai}\\p{Script=Lao}\\p{Script=Khmer}\\p{Script=Myanmar}";
const HAS_DENSE = new RegExp(`[${CJK}${SEA}]`, "u");
/** A run of one group's characters (the long vowel mark ー is Common script, but part of a katakana word). */
const DENSE_RUN = new RegExp(`[${CJK}ー々]+|[${SEA}]+`, "gu");
const CJK_ONE = new RegExp(`[${CJK}]`, "u");
/** Characters a word, by group. */
export const DENSE_WORD_LEN = { cjk: 2, sea: 4 } as const;

const runLen = (run: string) => (CJK_ONE.test(run) ? DENSE_WORD_LEN.cjk : DENSE_WORD_LEN.sea);
const runWords = (run: string) => Math.ceil([...run].length / runLen(run));

/**
 * The word rule of the caller: "space" splits on whitespace (extract.ts), "letters" counts letter/digit runs
 * (page.ts).
 */
export type WordMode = "space" | "letters";
const LETTERS = /[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu;

/** Words in a text. Without CJK or Thai-family letters the answer is the caller's own rule, unchanged. */
export function countWords(text: string, mode: WordMode = "space"): number {
  if (!text) return 0;
  if (!HAS_DENSE.test(text)) return mode === "space" ? text.split(/\s+/).filter((w) => w.length > 0).length : (text.match(LETTERS) || []).length;
  let dense = 0;
  const rest = text.replace(DENSE_RUN, (run) => { dense += runWords(run); return " "; });
  // What remains between the runs; a token of punctuation alone (。, 「」) left by a run is not a word.
  const other = mode === "space" ? rest.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length : (rest.match(LETTERS) || []).length;
  return dense + other;
}

/**
 * The word tokens of a text for shingling (neardup.ts): lower case letter/digit runs, and runs of CJK or
 * Thai-family letters cut into pieces of their word length. Without those scripts the tokens are exactly the
 * letter/digit runs.
 */
export function wordTokens(text: string): string[] {
  if (!HAS_DENSE.test(text)) return text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  // Thai-family vowel signs are marks (\p{M}), not letters: kept inside the run here, or every word would break at
  // them.
  const w = text.toLowerCase().match(/[\p{L}\p{N}\p{M}]+/gu) ?? [];
  const out: string[] = [];
  for (const t of w) {
    if (!HAS_DENSE.test(t)) { out.push(t); continue; }
    let last = 0;
    for (const m of t.matchAll(DENSE_RUN)) {
      if (m.index! > last) out.push(t.slice(last, m.index));
      const cs = [...m[0]], n = runLen(m[0]);
      for (let i = 0; i < cs.length; i += n) out.push(cs.slice(i, i + n).join(""));
      last = m.index! + m[0].length;
    }
    if (last < t.length) out.push(t.slice(last));
  }
  return out;
}
