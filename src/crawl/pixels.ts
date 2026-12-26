/**
 * How wide a title or description is in a search result, in pixels. Widths are Arial's advance widths per 1000 em
 * for ASCII; other scripts use an average for their letter case.
 */
const ASCII: Record<string, number> = {};
const W = " 278!278\"355#556$556%889&667'191(333)333*389+584,278-333.278/278:278;278<584=584>584?556@1015[278\\278]278^469_556`333{334|260}334~584";
for (let i = 0; i < W.length; ) {
  const ch = W[i];
  const m = /^\d+/.exec(W.slice(i + 1))!;
  ASCII[ch] = Number(m[0]);
  i += 1 + m[0].length;
}
for (const c of "0123456789") ASCII[c] = 556;
Object.assign(ASCII, {
  A: 667, B: 667, C: 722, D: 722, E: 667, F: 611, G: 778, H: 722, I: 278, J: 500, K: 667, L: 556, M: 833,
  N: 722, O: 778, P: 667, Q: 778, R: 722, S: 667, T: 611, U: 722, V: 667, W: 944, X: 667, Y: 667, Z: 611,
  a: 556, b: 556, c: 500, d: 556, e: 556, f: 278, g: 556, h: 556, i: 222, j: 222, k: 500, l: 222, m: 833,
  n: 556, o: 556, p: 556, q: 556, r: 333, s: 500, t: 278, u: 556, v: 500, w: 722, x: 500, y: 500, z: 500,
});

function charWidth(ch: string): number {
  const a = ASCII[ch];
  if (a !== undefined) return a;
  const code = ch.codePointAt(0) ?? 0;
  if (code >= 0x2e80) return 1000; // CJK and wide symbols
  return ch !== ch.toLowerCase() ? 700 : 556; // Cyrillic, Greek, accented Latin
}

export function pixelWidth(text: string, fontPx: number): number {
  let units = 0;
  for (const ch of text) units += charWidth(ch);
  return Math.round((units * fontPx) / 1000);
}

export const titlePx = (t: string) => pixelWidth(t, 20);
export const descriptionPx = (t: string) => pixelWidth(t, 14);
/** Google's usual cut-off points. */
export const TITLE_PX_LIMIT = 580;
export const DESCRIPTION_PX_LIMIT = 990;
