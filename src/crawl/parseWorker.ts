/** The thread that reads HTML. A page made to hang or overflow a parser hangs this thread, not the crawl. */
import { parentPort } from "node:worker_threads";
import { parseJob, type ParseJob } from "./crawl.js";

parentPort!.on("message", (j: ParseJob) => {
  try { parentPort!.postMessage({ ok: parseJob(j) }); }
  catch (e) { parentPort!.postMessage({ error: e instanceof RangeError ? "the HTML is nested too deeply" : e instanceof Error ? e.message : String(e) }); }
});
