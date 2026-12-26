import { test } from "node:test";
import assert from "node:assert/strict";
import { HostGate } from "../../src/crawl/lib/rateLimiter.js";

test("a 429 doubles the interval and halves the connections", async () => {
  const g = new HostGate({ maxConcurrency: 4, minIntervalMs: 200 });
  await g.acquire();
  g.release(429);
  assert.equal(g.interval, 500);
  await g.acquire();
  g.release(429);
  assert.equal(g.interval, 1000);
});

test("0.9.64: a lone 503 (a broken page and its retries) does not slow the site; a run of them does", () => {
  const g = new HostGate({ maxConcurrency: 4, minIntervalMs: 0 });
  for (let k = 0; k < 10; k++) { g.release(503); g.release(503); g.release(503); for (let i = 0; i < 47; i++) g.release(200); }
  assert.equal(g.concurrency, 4, "one page in fifty answering 503 three times keeps the full pace");
  assert.equal(g.interval, 0);
  for (let i = 0; i < 4; i++) g.release(503);
  assert.equal(g.concurrency, 2, "four 503s in twenty answers: the server is busy, the pace halves");
  assert.equal(g.interval, 500);
});

test("twenty calm answers win the interval back, never below the configured one", async () => {
  const g = new HostGate({ maxConcurrency: 2, minIntervalMs: 0 });
  await g.acquire();
  g.release(429);
  assert.equal(g.interval, 500);
  for (let i = 0; i < 20; i++) { g.release(200); }
  assert.equal(g.interval, 400);
  for (let i = 0; i < 400; i++) { g.release(200); }
  assert.equal(g.interval, 0);
});

test("pause holds the next request", async () => {
  const g = new HostGate({ maxConcurrency: 1, minIntervalMs: 0 });
  g.pause(150);
  const t0 = Date.now();
  await g.acquire();
  assert.ok(Date.now() - t0 >= 140, `waited ${Date.now() - t0} ms`);
  g.release(200);
});

test("0.9.27: five dropped connections in a row pause the host and drop it to one connection", async () => {
  const seen: string[] = [];
  const g = new HostGate({ maxConcurrency: 4, minIntervalMs: 0, onChange: (s) => seen.push(`${s.reason}:${s.concurrency}:${s.pausedMs}`) });
  for (let i = 0; i < 4; i++) g.release(0);
  assert.equal(g.concurrency, 4, "four drops are not yet a series");
  g.release(0);
  assert.equal(g.concurrency, 1);
  assert.deepEqual(seen, ["drops:1:15000"]);
  for (let i = 0; i < 5; i++) g.release(0);
  assert.deepEqual(seen, ["drops:1:15000", "drops:1:30000"], "the next series pauses twice as long");
});

test("0.9.27: one answer breaks a series of drops", () => {
  const seen: string[] = [];
  const g = new HostGate({ maxConcurrency: 2, onChange: (s) => seen.push(s.reason) });
  for (let i = 0; i < 4; i++) g.release(0);
  g.release(404);
  for (let i = 0; i < 4; i++) g.release(0);
  assert.deepEqual(seen, []);
  assert.equal(g.concurrency, 2);
});

test("0.9.27: the pace change is reported, and so is the way back", () => {
  const seen: string[] = [];
  const g = new HostGate({ maxConcurrency: 2, onChange: (s) => seen.push(`${s.reason}:${s.concurrency}/${s.maxConcurrency}`) });
  g.release(429);
  for (let i = 0; i < 20; i++) g.release(200);
  assert.deepEqual(seen, ["429:1/2", "recovered:2/2"]);
  for (let i = 0; i < 20; i++) g.release(200);
  assert.equal(seen.length, 3, "the interval still shrinking is a change too");
});

test("Stop ends a wait in a long pause at once (0.9.45)", async () => {
  const { HostGate } = await import("../../src/crawl/lib/rateLimiter.js");
  const gate = new HostGate({ maxConcurrency: 1, minIntervalMs: 0 } as never);
  gate.pause(120_000);
  const ac = new AbortController();
  const t0 = Date.now();
  const waiting = gate.acquire(ac.signal);
  setTimeout(() => ac.abort(), 50);
  await waiting;
  assert.ok(Date.now() - t0 < 1000, "returned within a second, not after the two-minute pause");
  gate.release();
});
