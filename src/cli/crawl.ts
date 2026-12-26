/** `gllmolfar crawl`: asks how to read a large site, reads it, saves it, and goes on with an interrupted crawl. */
import { CrawlControl, crawlSite, readRobotsNow, readSitemapsNow } from "../crawl/crawl.js";
import { resolveSiteOrigin } from "../crawl/lib/resolveOrigin.js";
import { CRAWLER_UA_TOKEN, VERSION } from "../crawl/ua.js";
import { isRefusedUrl, REFUSED_TEXT } from "../crawl/zone.js";
import { checkOf, CHECKS, findAll, isBroken, sectioner } from "./checks.js";
import { next, pageRow, save, scope, smartTable } from "./reports.js";
import { ask, blue, choose, dim, green, interactive, Live, num, plural, red, span, yellow } from "./term.js";
import { endRun, hear, metas, nextId, readPages, runs, Say, Writer, writeRun, type Asked, type Meta, type Run } from "./store.js";
import { Picture } from "./view.js";
import { mapSection } from "../crawl/mapSection.js";
import type { Args } from "./args.js";

/** From this many pages on, the person is asked how to read the site. */
const LARGE = 5_000, SMART = 1_500, PACE = 5;

export function address(raw: string | undefined): string {
  if (!raw) throw new Say("Which site?", "gllmolfar crawl https://your-site.com");
  let u: URL; try { u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`); } catch { throw new Say(`"${raw}" is not an address.`, "gllmolfar crawl https://your-site.com"); }
  if (!/^https?:$/.test(u.protocol)) throw new Say(`"${raw}" is not a web address.`);
  if (isRefusedUrl(u)) throw new Say(REFUSED_TEXT);
  u.hash = ""; u.username = ""; u.password = "";
  return u.href;
}
export const siteOf = (url: string) => new URL(url).host.replace(/^www\./, "").toLowerCase();
const sameAsk = (a: Asked, b: Asked) => a.url === b.url && a.mode === b.mode && a.smart === b.smart && a.include.join("\n") === b.include.join("\n") && a.exclude.join("\n") === b.exclude.join("\n") && a.depth === b.depth;

/** 5xx, 4xx, noindex, or any check's name. */
export function failOn(list: string): string[] {
  const l = list.split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
  for (const k of l) if (!/^(4xx|5xx|noindex)$/.test(k) && !checkOf(k)) throw new Say(`--fail-on does not know "${k}". It takes 4xx, 5xx, noindex, broken, ${CHECKS.map((c) => c.key).join(", ")}.`);
  return l;
}
export function failures(keys: string[], m: Meta): Array<{ key: string; pages: number }> {
  if (!keys.length) return [];
  const pages = readPages(m.id), found = findAll(pages, m, null);
  const n = (k: string) => k === "4xx" ? pages.filter((p) => p.status >= 400 && p.status < 500 && p.status !== 429 && !p.challenge).length : k === "5xx" ? pages.filter((p) => (p.status >= 500 || p.status === 0) && !p.challenge).length
    : k === "noindex" ? pages.filter((p) => /noindex/i.test(p.indexabilityStatus)).length : found.get(k)!.length;
  return keys.map((key) => ({ key, pages: n(key) })).filter((x) => x.pages);
}

export async function crawl(a: Args): Promise<number> {
  const url = address(a.rest[0]), quiet = a.quiet || a.json, tty = !!process.stdout.isTTY && !quiet, say = (s = "") => { if (!quiet) process.stdout.write(s + "\n"); };
  const fail = failOn(a.failOn ?? "");
  const asked: Asked = { url, mode: a.mode ?? "both", smart: !!a.smart, max: a.max ?? (a.smart ? SMART : 0), include: a.include, exclude: a.exclude, depth: a.depth ?? 0 };
  if (!/^(both|spider|sitemap)$/.test(asked.mode)) throw new Say(`--mode is both, spider or sitemap, not "${asked.mode}".`);
  if (a.out && !/\.(csv|json|jsonl)$/i.test(a.out)) throw new Say(`--out needs a name ending in .csv, .json or .jsonl, not ${a.out}`);
  for (const r of [...asked.include, ...asked.exclude]) try { new RegExp(r); } catch { throw new Say(`"${r}" is not a regular expression.`); }

  const busy = runs().find((r) => r.site === siteOf(url));
  if (busy) throw new Say(`${busy.site} is being crawled already: ${num(busy.pages)} pages.`, "gllmolfar status");
  // the same command goes on with a crawl that was stopped
  const open = a.fresh ? undefined : metas().find((m) => m.site === siteOf(url));
  let from = open && open.state !== "done" && open.pages > 0 && (sameAsk(open.asked, asked) || (!a.smart && a.max === undefined && sameAsk({ ...open.asked, smart: false }, asked))) ? open : undefined;
  if (from) { asked.smart = from.asked.smart; if (a.max === undefined) asked.max = from.asked.max; }

  say();
  if (!from && !a.smart && a.max === undefined && asked.mode !== "spider" && interactive() && tty) {
    process.stdout.write(dim("  reading robots.txt and the sitemap"));
    const known = await look(url, (n) => process.stdout.write(`\r  ${dim(`reading robots.txt and the sitemap, ${num(n)} URLs`)}\x1b[K`)).catch(() => 0);
    process.stdout.write("\r\x1b[K");
    if (known > LARGE) {
      const pick = await choose([{ name: "Smart scan", note: `${num(SMART)} pages, about ${span(SMART / PACE)}. Finds where the problems are` }, { name: "Everything", note: `${num(known)} pages, about ${span(known / PACE)}` }, { name: "My own limit", note: "" }], [`  ${num(known)} URLs in the sitemap. How to read them?`]);
      if (pick === 0) { asked.smart = true; asked.max = SMART; }
      if (pick === 2) { const n = Number((await ask("\n  How many pages? ")).replace(/[\s,]/g, "")); if (!(n > 0)) throw new Say("That is not a number of pages."); asked.max = Math.floor(n); }
      say(); say(dim("  Next time without the question:")); say(`${blue("$")} gllmolfar crawl ${url}${asked.smart ? " --smart" : asked.max ? ` --max ${asked.max}` : ` --max ${known}`}`); say();
    }
  }

  const before = from ? readPages(from.id) : [];
  const meta: Meta = from ? { ...from, state: "running", asked } : { id: nextId(), site: siteOf(url), asked, startedAt: new Date().toISOString(), state: "running", pages: 0, broken: 0, spent: 0, version: VERSION };
  const spentBefore = meta.spent, writer = new Writer(meta, !from);
  const pic = new Picture({ smart: asked.smart, max: asked.max || Infinity, spentBefore }), control = new CrawlControl(), stop = new AbortController(), live = new Live();
  const run: Run = { pid: process.pid, id: meta.id, site: meta.site, state: "crawling", pages: 0, total: 0, left: null, at: Date.now() };
  for (const p of before) pic.page(mapSection(p.url), p, isBroken(p));
  pic.resumedFrom = before.length; pic.last = null;
  if (from) say(`  Going on with crawl ${meta.id}: ${plural(before.length, "page")} read before.\n`);

  let stopped = false, fatal: string | null = null, tickAt = 0, lineAt = Date.now(), waitAt = 0;
  const halt = () => { if (stopped) { live.end(); process.exit(130); } stopped = true; pic.note = "Stopping, saving what was read…"; stop.abort(); };
  process.on("SIGINT", halt); process.on("SIGTERM", halt); if (process.platform !== "win32") process.on("SIGHUP", halt);
  let cleared = !tty;
  const tick = () => {
    const now = Date.now();
    if (now - waitAt > (pic.total > 50_000 ? 5000 : 1000)) { waitAt = now; if (control.bridge) pic.waiting(control.bridge.waiting()); }
    const w = hear(meta.id); if (w === "pause") { control.pause(); pic.pause(true); } else if (w === "resume") { control.resume(); pic.pause(false); } else if (w === "stop") halt();
    meta.pages = pic.read; meta.broken = pic.broken; meta.spent = Math.round(pic.passed);
    if (now - tickAt > 1000) { tickAt = now; writeRun({ ...run, state: pic.paused ? "paused" : pic.note ? "finishing" : "crawling", pages: pic.read, total: Math.max(pic.total, pic.read), left: pic.left, at: now }); }
    if (tty) { if (pic.read || cleared) live.draw(pic.lines()); cleared = true; }
    else if (!quiet && now - lineAt > 10_000) { lineAt = now; say(`  ${num(pic.read)} of ${num(Math.max(pic.total, pic.read))} pages${pic.left === null ? "" : `, about ${span(pic.left)} left`}`); }
  };
  const timer = setInterval(tick, tty ? 100 : 500);

  let result: Awaited<ReturnType<typeof crawlSite>> | null = null;
  try {
    result = await crawlSite({
      startUrl: url, mode: asked.mode as "both", maxPages: asked.max || undefined, order: asked.smart ? "smart" : "bfs", resume: before,
      concurrency: a.slow ? 1 : 4, maxRps: a.slow ? 1 : PACE, respectRobots: true, robotsToken: undefined,
      config: { include: asked.include, exclude: asked.exclude, ...(asked.depth ? { maxDepth: asked.depth } : {}) }, control, signal: stop.signal,
      onEvent: (e) => {
        if (e.type === "page") { if (!e.retry) pic.page(mapSection(e.page.url), e.page, isBroken(e.page)); else if (!isBroken(e.page)) pic.answered(e.page.url); writer.add(e.page); }
        else if (e.type === "sample") pic.sample(e.sample, e.picks);
        else if (e.type === "stage" && !stopped) pic.note = e.stage === "retry" ? "Asking the pages that gave no answer once more" : e.stage === "sitemaps" ? "Pages are read. Finishing the sitemap" : "Checking other languages";
        else if (e.type === "throttle") { const t = e as { pausedUntil?: number }; if (t.pausedUntil && t.pausedUntil > Date.now()) pic.note = ""; }
        else if (e.type === "robots" && e.robots.closed) fatal = `robots.txt closes this site to ${CRAWLER_UA_TOKEN}: ${e.robots.closed.rule}. Nothing was read.`;
      },
    });
  } catch (e) { fatal = e instanceof Error ? e.message : String(e); }
  finally { clearInterval(timer); process.off("SIGINT", halt); process.off("SIGTERM", halt); process.off("SIGHUP", halt); }

  // the crawl as one place says it: what was asked again at the end replaces its first answer
  meta.spent = Math.round(pic.passed); meta.finishedAt = new Date().toISOString();
  if (!result || fatal || !result.pages.length) {
    writer.flush(); meta.state = "stopped"; writer.saveMeta(); endRun(meta.id); live.end();
    if (!meta.pages) { const { removeCrawl } = await import("./store.js"); removeCrawl(meta.id); }
    throw new Say(fatal ?? (stopped ? "Stopped before the first page was read." : `${url} gave no pages to read.`));
  }
  const { pages, summary } = result, start = pages.find((p) => p.source === "start");
  meta.pages = pages.length; meta.broken = pages.filter(isBroken).length; meta.summary = { ...summary, ...(summary.sitemapTree ? { sitemapTree: summary.sitemapTree.slice(0, 200) } : {}) };
  meta.state = stopped ? "stopped" : "done";
  if (tty) { pic.waiting([]); live.draw(pic.lines(true)); live.end(); }
  writer.finish(pages); endRun(meta.id);

  if (a.out) save(a.out, readPages(meta.id).map(pageRow));
  const hits = failures(fail, meta), sec = sectioner(pages);
  if (a.json) process.stdout.write(JSON.stringify({ crawl: meta.id, site: meta.site, state: meta.state, pages: meta.pages, broken: meta.broken, seconds: meta.spent, left_in_queue: summary.leftInQueue, sitemap_urls: summary.sitemapUrls, blocked_by_robots: summary.blockedByRobots, failed_on: hits }) + "\n");
  if (!quiet) {
    const took = span(meta.spent);
    say(stopped ? `\n  ${yellow("Stopped")} at ${plural(meta.pages, "page")}. The same command goes on from here.` : `\n  ${green("Done")} in ${took}. ${plural(meta.pages, "page")} read${summary.sitemapUrls ? dim(`, ${num(summary.sitemapUrls)} URLs in the sitemap`) : ""}`);
    if (summary.robots?.source === "none") say(dim("  The site has no robots.txt."));
    if (summary.robots?.source === "unreachable") say(yellow("  robots.txt could not be read, so its rules are not known."));
    if (summary.blockedByRobots) say(dim(`  ${plural(summary.blockedByRobots, "address", "addresses")} skipped: robots.txt closes them`));
    if (summary.challenged) say(yellow(`  ${plural(summary.challenged, "page")} answered with a bot check instead of the page. Those were not read`));
    say();
    if (asked.smart && !stopped) { for (const l of smartTable(meta)) say(l); }
    else {
      const slow = pages.filter((p) => p.responseMs > 1000), by = new Map<string, [number, number]>();
      for (const p of pages) { const v = by.get(sec(p.url)) ?? [0, 0]; v[0]++; if (p.responseMs > 1000) v[1]++; by.set(sec(p.url), v); }
      const worst = [...by].filter(([, v]) => v[0] >= 20 && v[1]).sort((x, y) => y[1][1] / y[1][0] - x[1][1] / x[1][0])[0];
      say(`  ${meta.broken ? red(num(meta.broken)) : green("0")} broken ${meta.broken === 1 ? "page" : "pages"} · ${slow.length ? yellow(num(slow.length)) : green("0")} slower than 1 s${worst ? ` · slowest section ${yellow(worst[0])}` : ""}`);
    }
    const s = stopped ? null : scope(meta); if (s && !asked.smart) say(dim(`  ${s}`));
    if (a.out) say(`  ${green("Saved")} to ${a.out}`);
    for (const h of hits) say(red(`  --fail-on ${h.key}: ${plural(h.pages, "page")}`));
    say(next("gllmolfar errors", asked.smart && !stopped ? "· the numbers in brackets are a 90% range" : ""));
  } else for (const h of hits) process.stderr.write(`gllmolfar: ${h.key}: ${plural(h.pages, "page")}\n`);
  if (stopped) return 130;
  if (start && (start.status === 0 || start.status >= 400) && pages.length === 1) { process.stderr.write(`gllmolfar: ${url} answered ${start.status || "nothing"}\n`); return hits.length ? 2 : 1; }
  return hits.length ? 2 : 0;
}

/** How many URLs the sitemap lists, before the crawl, so the person can choose how to read a large site. */
async function look(url: string, on: (n: number) => void): Promise<number> {
  const { origin } = await resolveSiteOrigin(url), r = await readRobotsNow(origin, { respect: true });
  const s = await readSitemapsNow(origin, r.robots, { signal: AbortSignal.timeout(60_000), onProgress: (_f, n) => on(n) });
  return s.urls;
}
