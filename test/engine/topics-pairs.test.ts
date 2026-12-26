import { test } from "node:test";
import assert from "node:assert/strict";
import { closePairs, closeRows, joinPairs, packRows, rowChunks } from "../../src/topics/pairs.js";
import { dot, normalize, rng } from "../../src/topics/vec.js";

function vectors(n: number, dim: number, seed = 5) {
  const r = rng(seed), base = normalize(Float32Array.from({ length: dim }, () => r() - 0.5));
  return Array.from({ length: n }, () => normalize(Float32Array.from(base, (x) => x + (r() - 0.5) * 0.3)));
}

function naive(vecs: Float32Array[], members: number[], min: number) {
  const out: Array<[number, number, number]> = [];
  for (let a = 0; a < members.length; a++) for (let b = a + 1; b < members.length; b++) {
    const s = dot(vecs[members[a]], vecs[members[b]]);
    if (s >= min) out.push([a, b, s]);
  }
  return out;
}

test("close pairs equal the one-by-one loop exactly, in its order", () => {
  for (const dim of [7, 32, 768]) {
    const vecs = vectors(41, dim);
    const groups = [Array.from({ length: 41 }, (_, i) => i).filter((i) => i % 3), [0, 3, 6, 9, 12, 15], [4], []];
    const got = closePairs(vecs, groups, 0.8);
    groups.forEach((g, gi) => {
      const want = naive(vecs, g, 0.8);
      assert.deepEqual(Array.from(got[gi].a, (a, k) => [a, got[gi].b[k], got[gi].s[k]]), want, `dim ${dim} group ${gi}`);
    });
  }
});

test("row pieces cover every row once and join back to the whole", () => {
  const vecs = vectors(57, 16), members = vecs.map((_, i) => i);
  const M = packRows(vecs, members, 16), whole = closeRows(M, 57, 16, 0, 57, 0.5);
  for (const work of [1, 10, 100, 5000]) {
    const pieces = rowChunks(57, work);
    assert.equal(pieces[0][0], 0);
    assert.equal(pieces[pieces.length - 1][1], 57);
    pieces.forEach(([, end], k) => k + 1 < pieces.length && assert.equal(end, pieces[k + 1][0]));
    const joined = joinPairs(pieces.map(([a0, a1]) => closeRows(M, 57, 16, a0, a1, 0.5)));
    assert.deepEqual(joined, whole);
  }
});

test("0.9.61: with a head, only pairs whose first row is before it, also in pieces", () => {
  const vecs = vectors(30, 16), members = vecs.map((_, i) => i);
  const want = naive(vecs, members, 0.5).filter(([a]) => a < 7);
  const got = closePairs(vecs, [members], 0.5, [7])[0];
  assert.deepEqual(Array.from(got.a, (a, k) => [a, got.b[k], got.s[k]]), want);
  const M = packRows(vecs, members, 16), pieces = rowChunks(30, 20, 7);
  assert.equal(pieces[pieces.length - 1][1], 7);
  assert.deepEqual(joinPairs(pieces.map(([a0, a1]) => closeRows(M, 30, 16, a0, a1, 0.5))), got);
});
