/**
 * The close pairs inside each topic, the O(m²) part of an analysis. Only the pairs at or above the lowest
 * threshold the analysis acts on leave this module, in the order the old double loop visited them (row a
 * ascending, then b), each cosine summed in the same order as `dot` — so the result is bit for bit what the loop
 * produced, whether it ran here in one thread or in several.
 */

/** Close pairs of one topic: positions in its member list, and the cosine. */
export interface ClosePairs { a: Int32Array; b: Int32Array; s: Float64Array }

/** A topic's member vectors packed row after row, so a row is read from one run of memory. */
export function packRows(vecs: Float32Array[], members: number[], dim: number, into?: Float32Array): Float32Array {
  const out = into ?? new Float32Array(members.length * dim);
  for (let r = 0; r < members.length; r++) out.set(vecs[members[r]], r * dim);
  return out;
}

/**
 * Pairs (a, b), a in [a0, a1), b > a, whose cosine is at least `min`. Four rows of b are scored against row a at
 * once, so a's value is read once for four products; each sum still runs over d in order, so every cosine equals
 * `dot` exactly.
 */
export function closeRows(M: Float32Array, m: number, dim: number, a0: number, a1: number, min: number, rows?: Int32Array): ClosePairs {
  // Where each member's vector starts in M: packed in order, or (`rows`) anywhere in a matrix of all pages.
  const off = new Int32Array(m);
  for (let r = 0; r < m; r++) off[r] = (rows ? rows[r] : r) * dim;
  let cap = 1024, n = 0;
  let A = new Int32Array(cap), B = new Int32Array(cap), S = new Float64Array(cap);
  const keep = (a: number, b: number, s: number) => {
    if (n === cap) {
      cap *= 2;
      const A2 = new Int32Array(cap); A2.set(A); A = A2;
      const B2 = new Int32Array(cap); B2.set(B); B = B2;
      const S2 = new Float64Array(cap); S2.set(S); S = S2;
    }
    A[n] = a; B[n] = b; S[n] = s; n++;
  };
  for (let a = a0; a < a1; a++) {
    const ao = off[a];
    let b = a + 1;
    for (; b + 3 < m; b += 4) {
      const o0 = off[b], o1 = off[b + 1], o2 = off[b + 2], o3 = off[b + 3];
      let s0 = 0, s1 = 0, s2 = 0, s3 = 0;
      for (let d = 0; d < dim; d++) {
        const x = M[ao + d];
        s0 += x * M[o0 + d]; s1 += x * M[o1 + d]; s2 += x * M[o2 + d]; s3 += x * M[o3 + d];
      }
      if (s0 >= min) keep(a, b, s0);
      if (s1 >= min) keep(a, b + 1, s1);
      if (s2 >= min) keep(a, b + 2, s2);
      if (s3 >= min) keep(a, b + 3, s3);
    }
    for (; b < m; b++) {
      const o = off[b];
      let s = 0;
      for (let d = 0; d < dim; d++) s += M[ao + d] * M[o + d];
      if (s >= min) keep(a, b, s);
    }
  }
  return { a: A.slice(0, n), b: B.slice(0, n), s: S.slice(0, n) };
}

/**
 * Row ranges of one topic carrying about `work` pairs each, for spreading a topic over threads; rows before `head`
 * only.
 */
export function rowChunks(m: number, work: number, head = m): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  let start = 0, acc = 0;
  for (let a = 0; a < head; a++) {
    acc += m - 1 - a;
    if (acc >= work) { out.push([start, a + 1]); start = a + 1; acc = 0; }
  }
  if (start < head) out.push([start, head]);
  return out;
}

/** Pieces of one topic's pairs, joined in row order. */
export function joinPairs(parts: ClosePairs[]): ClosePairs {
  if (parts.length === 1) return parts[0];
  const n = parts.reduce((t, p) => t + p.a.length, 0);
  const out: ClosePairs = { a: new Int32Array(n), b: new Int32Array(n), s: new Float64Array(n) };
  let o = 0;
  for (const p of parts) { out.a.set(p.a, o); out.b.set(p.b, o); out.s.set(p.s, o); o += p.a.length; }
  return out;
}

/**
 * Every topic's close pairs in this thread. with `heads`, only the pairs whose first row is before heads[g] (the
 * pages no topic kept, compared with each other and with their group's kept members; analyze.ts, strays).
 */
export function closePairs(vecs: Float32Array[], groups: number[][], min: number, heads?: number[]): ClosePairs[] {
  const dim = vecs.length ? vecs[0].length : 0;
  return groups.map((g, gi) => closeRows(packRows(vecs, g, dim), g.length, dim, 0, heads ? heads[gi] : g.length, min));
}
