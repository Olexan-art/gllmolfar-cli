import { dot, normalize, rng } from "./vec.js";

/** Centres packed row after row, for `nearest`. */
export function pack(centroids: Float32Array[], d: number): Float32Array {
  const C = new Float32Array(centroids.length * d);
  centroids.forEach((c, i) => C.set(c, i * d));
  return C;
}

let nearSim = 0;
/**
 * The centre closest to the vector at `o` in `V`, four centres per pass over it. Each sum still runs over the
 * dimensions in order and ties keep the first centre, so the answer equals the one-by-one `dot` loop. The cosine
 * is left in `nearSim`.
 */
function nearest(V: Float32Array, o: number, C: Float32Array, k: number, d: number): number {
  let bi = 0, bs = -Infinity, c = 0;
  for (; c + 3 < k; c += 4) {
    const o0 = c * d, o1 = o0 + d, o2 = o1 + d, o3 = o2 + d;
    let s0 = 0, s1 = 0, s2 = 0, s3 = 0;
    for (let j = 0; j < d; j++) { const x = V[o + j]; s0 += x * C[o0 + j]; s1 += x * C[o1 + j]; s2 += x * C[o2 + j]; s3 += x * C[o3 + j]; }
    if (s0 > bs) { bs = s0; bi = c; }
    if (s1 > bs) { bs = s1; bi = c + 1; }
    if (s2 > bs) { bs = s2; bi = c + 2; }
    if (s3 > bs) { bs = s3; bi = c + 3; }
  }
  for (; c < k; c++) {
    const oc = c * d;
    let s = 0;
    for (let j = 0; j < d; j++) s += V[o + j] * C[oc + j];
    if (s > bs) { bs = s; bi = c; }
  }
  nearSim = bs;
  return bi;
}

/** Rows [i0, i1) of the packed vectors `V`, each to its nearest centre of `C`. */
export function assignRows(V: Float32Array, d: number, C: Float32Array, k: number, i0: number, i1: number, assign: Int32Array, sim: Float32Array): void {
  for (let i = i0; i < i1; i++) { assign[i] = nearest(V, i * d, C, k, d); sim[i] = nearSim; }
}

/**
 * One assignment round asked of whoever runs the k-means — this thread (`sampledKmeans`) or several (`pairPool`):
 * every vector of `set` to its nearest centre of `C`.
 */
export interface AssignAsk { set: Float32Array[]; C: Float32Array; k: number }
export interface AssignAnswer { assign: Int32Array<ArrayBufferLike>; sim: Float32Array<ArrayBufferLike> }
export interface Kmeans { centroids: Float32Array[]; assign: Int32Array<ArrayBufferLike>; sim: Float32Array<ArrayBufferLike> }
type Steps = Generator<AssignAsk, Kmeans, AssignAnswer>;

/** Answers in this thread; the vectors are packed once per set. */
function localAnswer(): (ask: AssignAsk) => AssignAnswer {
  const packed = new WeakMap<Float32Array[], Float32Array>();
  return ({ set, C, k }) => {
    const d = set[0].length;
    let V = packed.get(set);
    if (!V) { V = pack(set, d); packed.set(set, V); }
    const out = { assign: new Int32Array(set.length), sim: new Float32Array(set.length) };
    assignRows(V, d, C, k, 0, set.length, out.assign, out.sim);
    return out;
  };
}

function drive(steps: Steps): Kmeans {
  const answer = localAnswer();
  let r = steps.next();
  while (!r.done) r = steps.next(answer(r.value));
  return r.value;
}

/** The same rounds with each one answered by `answer`, which may spread it over threads. */
export async function driveAsync(steps: Steps, answer: (ask: AssignAsk) => Promise<AssignAnswer>): Promise<Kmeans> {
  let r = steps.next();
  while (!r.done) r = steps.next(await answer(r.value));
  return r.value;
}

/**
 * Spherical k-means (cosine) with k-means++ seeding. O(n·k·d) per iteration: 10,000 pages, 40 clusters and 768
 * dimensions is about 300 M multiply-adds an iteration, under a second.
 */
export function sphericalKmeans(vecs: Float32Array[], k: number, opts: { iterations?: number; seed?: number } = {}): Kmeans {
  return drive(sphericalSteps(vecs, k, opts));
}

function* sphericalSteps(vecs: Float32Array[], k: number, opts: { iterations?: number; seed?: number } = {}): Steps {
  const n = vecs.length;
  const rand = rng(opts.seed ?? 7);
  k = Math.max(1, Math.min(k, n));
  const centroids: Float32Array[] = [];
  centroids.push(Float32Array.from(vecs[Math.floor(rand() * n)]));
  const best = new Float64Array(n).fill(-Infinity);
  while (centroids.length < k) {
    const c = centroids[centroids.length - 1];
    let total = 0;
    const w = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      best[i] = Math.max(best[i], dot(vecs[i], c));
      w[i] = Math.max(0, 1 - best[i]) ** 2;
      total += w[i];
    }
    if (total <= 0) break;
    let r = rand() * total;
    let pick = 0;
    for (; pick < n - 1; pick++) { r -= w[pick]; if (r <= 0) break; }
    centroids.push(Float32Array.from(vecs[pick]));
  }
  return yield* lloydSteps(vecs, centroids, opts.iterations ?? 25, true);
}

/**
 * K-means for big sites. Past `cap` pages the centres are found on an even sample (every n/cap-th page), then
 * every page is assigned once, the centres are recomputed from all of them and every page is assigned again. Full
 * k-means grew with the site: 20 of the 46 seconds a 30,000-page analysis took. Sites up to `cap` pages run
 * exactly as before.
 */
export function sampledKmeans(vecs: Float32Array[], k: number, cap = 8000): Kmeans {
  return drive(sampledSteps(vecs, k, cap));
}

export function* sampledSteps(vecs: Float32Array[], k: number, cap = 8000): Steps {
  const n = vecs.length;
  if (n <= cap) return yield* sphericalSteps(vecs, k);
  const step = n / cap, sample: Float32Array[] = [];
  for (let s = 0; s < cap; s++) sample.push(vecs[Math.floor(s * step)]);
  const { centroids } = yield* sphericalSteps(sample, k);
  return yield* lloydSteps(vecs, centroids, 2, false);
}

/**
 * `iterations` rounds: assign, then recompute the centres — except after the last round when `finalUpdate` is
 * false. Stops early once no vector changes centre. `sim` is each vector's cosine to the centre it was assigned
 * against.
 */
function* lloydSteps(vecs: Float32Array[], start: Float32Array[], iterations: number, finalUpdate: boolean): Steps {
  const n = vecs.length, d = vecs[0]?.length ?? 0;
  let centroids = start.slice();
  let assign: Int32Array<ArrayBufferLike> = new Int32Array(n).fill(-1), sim: Float32Array<ArrayBufferLike> = new Float32Array(n);
  for (let it = 0; it < iterations; it++) {
    const got = yield { set: vecs, C: pack(centroids, d), k: centroids.length };
    let moved = 0;
    for (let i = 0; i < n; i++) if (got.assign[i] !== assign[i]) moved++;
    assign = got.assign; sim = got.sim;
    if (it === iterations - 1 && !finalUpdate) break;
    const sums = centroids.map(() => new Float32Array(d));
    const counts = new Int32Array(centroids.length);
    for (let i = 0; i < n; i++) {
      const s = sums[assign[i]], v = vecs[i];
      for (let j = 0; j < d; j++) s[j] += v[j];
      counts[assign[i]]++;
    }
    centroids = centroids.map((c, ci) => (counts[ci] ? normalize(sums[ci]) : c));
    if (moved === 0) break;
  }
  return { centroids, assign, sim };
}
