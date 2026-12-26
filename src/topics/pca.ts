/** Two directions in which vectors differ most (principal components), found by power iteration, to draw them on a plane. */
import { rng } from "./vec.js";

/** Vectors the directions are learnt from: more changes nothing one can see. */
const SAMPLE = 5_000, ROUNDS = 20;

/** A place in [0,1]×[0,1] for each vector. The same vectors always stand in the same places. */
export function pca2d(vecs: Float32Array[]): Array<[number, number]> {
  const n = vecs.length, dim = vecs[0]?.length ?? 0; if (!n) return [];
  if (n === 1 || !dim) return vecs.map(() => [0.5, 0.5]);
  const step = Math.max(1, n / SAMPLE), some: Float32Array[] = []; for (let i = 0; i < n; i += step) some.push(vecs[Math.floor(i)]!);
  const mean = new Float64Array(dim); for (const v of some) for (let k = 0; k < dim; k++) mean[k]! += v[k]! / some.length;
  const along = (v: Float32Array, w: Float64Array) => { let s = 0; for (let k = 0; k < dim; k++) s += (v[k]! - mean[k]!) * w[k]!; return s; };
  const unit = (w: Float64Array) => { let l = 0; for (const x of w) l += x * x; l = Math.sqrt(l); if (l > 1e-12) for (let k = 0; k < dim; k++) w[k]! /= l; else w.fill(0); return w; };
  const found: Float64Array[] = [], random = rng(7);
  // the second direction is looked for square to the first
  const square = (w: Float64Array) => { for (const f of found) { let s = 0; for (let k = 0; k < dim; k++) s += w[k]! * f[k]!; for (let k = 0; k < dim; k++) w[k]! -= s * f[k]!; } return w; };
  for (let c = 0; c < 2; c++) {
    let w = unit(square(Float64Array.from({ length: dim }, () => random() - 0.5)));
    for (let r = 0; r < ROUNDS; r++) { const next = new Float64Array(dim); for (const v of some) { const s = along(v, w); for (let k = 0; k < dim; k++) next[k]! += s * (v[k]! - mean[k]!); } w = unit(square(next)); }
    found.push(w);
  }
  const xy = vecs.map((v) => found.map((w) => along(v, w))), lo = [0, 1].map((c) => xy.reduce((m, p) => Math.min(m, p[c]!), Infinity)), hi = [0, 1].map((c) => xy.reduce((m, p) => Math.max(m, p[c]!), -Infinity));
  // without a difference in a direction all stand in its middle
  return xy.map((p) => [0, 1].map((c) => (hi[c]! - lo[c]! > 1e-6 ? (p[c]! - lo[c]!) / (hi[c]! - lo[c]!) : 0.5)) as [number, number]);
}
