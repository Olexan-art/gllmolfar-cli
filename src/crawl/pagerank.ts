/**
 * Internal PageRank, one routine for the crawl (crawl.ts graphSteps, the Link score) and for the linking plan's
 * simulation (packages/topics linkplan.ts), so "now" and "with the plan" are measured the same way. 0.85, 20
 * rounds, every link counted (a page that links twice to one page passes twice the share). Pages with no links out
 * (and links to pages outside the graph) let their rank go: the raw ranks then sum to less than 1, which is why
 * the share of weight is the rank over the sum of ranks, not the rank itself.
 */
export const PR_DAMPING = 0.85;
export const PR_ROUNDS = 20;

/**
 * The rounds as a generator, yielding before each one, so the crawl's last step can give the event loop back.
 * `out[i]` lists the pages page i links to (indexes into 0..n-1, repeats kept, self-links dropped by the caller).
 */
export function* pageRankSteps(n: number, out: ArrayLike<number>[], rounds = PR_ROUNDS): Generator<void, Float64Array> {
  const outDeg = new Int32Array(n);
  const inStart = new Int32Array(n + 1);
  for (let i = 0; i < n; i++) { const o = out[i]; outDeg[i] = o ? o.length : 0; if (o) for (let k = 0; k < o.length; k++) inStart[o[k] + 1]++; }
  for (let j = 0; j < n; j++) inStart[j + 1] += inStart[j];
  const inFrom = new Int32Array(inStart[n]), fill = inStart.slice(0, n);
  for (let i = 0; i < n; i++) { const o = out[i]; if (o) for (let k = 0; k < o.length; k++) inFrom[fill[o[k]]++] = i; }
  yield;
  let ranks = new Float64Array(n).fill(n ? 1 / n : 0), next = new Float64Array(n);
  for (let iter = 0; iter < rounds; iter++) {
    yield;
    next.fill((1 - PR_DAMPING) / n);
    // Summed per link in this order, as the crawl always did, so a Link score never moves by a rounding.
    for (let j = 0; j < n; j++) for (let k = inStart[j]; k < inStart[j + 1]; k++) { const i = inFrom[k]; next[j] += PR_DAMPING * (ranks[i] / outDeg[i]); }
    [ranks, next] = [next, ranks];
  }
  return ranks;
}

/** The same without pauses. */
export function pageRank(n: number, out: ArrayLike<number>[], rounds = PR_ROUNDS): Float64Array {
  const g = pageRankSteps(n, out, rounds);
  for (;;) { const r = g.next(); if (r.done) return r.value; }
}

/** Ranks as shares of the whole: each over their sum (0 everywhere when nothing has rank). */
export function shares(ranks: ArrayLike<number>): Float64Array {
  let sum = 0; for (let i = 0; i < ranks.length; i++) sum += ranks[i];
  const out = new Float64Array(ranks.length);
  if (sum > 0) for (let i = 0; i < ranks.length; i++) out[i] = ranks[i] / sum;
  return out;
}
