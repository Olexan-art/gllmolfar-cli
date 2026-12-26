/** Reads pages on a thread of its own, one at a time, and gives up on a page that takes too long. */
import { Worker, type WorkerOptions } from "node:worker_threads";
import type { Parsed, ParseJob } from "./crawl.js";

const DEV = import.meta.url.endsWith(".ts"), FILE = new URL(DEV ? "./parseWorker.ts" : "./parseWorker.js", import.meta.url);
// from the sources a thread needs the TypeScript loader of its own
const start = (o: WorkerOptions) => DEV ? new Worker(`import("tsx/esm/api").then((m) => { m.register(); return import(${JSON.stringify(FILE.href)}); })`, { ...o, eval: true }) : new Worker(FILE, o);
/** An honest page of a few megabytes takes seconds; 1 MB of nested tags never ends. */
export const PARSE_LIMIT_MS = 30_000;

export class ParsePool {
  private worker: Worker | null = null;
  private line: Promise<unknown> = Promise.resolve();
  constructor(private readonly limit = PARSE_LIMIT_MS) {}

  parse = (job: ParseJob): Promise<Parsed> => { const p = this.line.then(() => this.one(job)); this.line = p.catch(() => undefined); return p; };

  private one(job: ParseJob): Promise<Parsed> {
    const w = (this.worker ??= start({ resourceLimits: { maxOldGenerationSizeMb: 1536 } }));
    return new Promise((ok, bad) => {
      const said = (m: { ok?: Parsed; error?: string }) => { end(); if (m.ok) ok(m.ok); else bad(new Error(`Page not read: ${m.error}`)); };
      const died = (e: Error) => drop((e as NodeJS.ErrnoException).code === "ERR_WORKER_OUT_OF_MEMORY" ? "its HTML needs too much memory" : e.message), left = () => drop("the reading thread ended");
      const end = () => { clearTimeout(timer); w.off("message", said); w.off("error", died); w.off("exit", left); };
      // a thread that hung or died is thrown away; the next page starts a new one
      const drop = (why: string) => { end(); w.on("error", () => undefined); if (this.worker === w) this.worker = null; void w.terminate(); bad(new Error(`Page not read: ${why}`)); };
      const timer = setTimeout(() => drop(`its HTML took more than ${this.limit / 1000} s`), this.limit);
      w.on("message", said); w.on("error", died); w.on("exit", left);
      w.postMessage(job);
    });
  }
  async close() { const w = this.worker; this.worker = null; await w?.terminate(); }
}
