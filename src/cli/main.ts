/** Which command was asked for, and what the program answers when something is wrong. */
import { copyFileSync } from "node:fs";
import { read, type Args } from "./args.js";
import { REPO_URL, VERSION } from "../crawl/ua.js";
import { crawlFile, config, importCrawl, metas, pickCrawl, readTopics, removeCrawl, runs, Say, tell } from "./store.js";
import { blue, dim, green, interactive, link, num, plain, plural, red, setColor, span, yellow } from "./term.js";
import { greet, greeted, LOGO_SECONDS, logo } from "./logo.js";

const HELP = (): string => {
  const c = (s: string, n = 14) => blue(s) + " ".repeat(Math.max(1, n - s.length));
  return `gllmolfar reads a website and shows what is wrong with it.

  ${c("crawl", 6)}<url>         read a site
      --mode M       both, spider or sitemap
      --smart        read a part, find where the problems are   ${dim("(1,500 pages, or --max N)")}
      --max N        stop after N pages
      --include RE   only these addresses   ${dim("(--exclude RE: not these)")}
      --depth N      not deeper than N clicks
      --subdomains   blog.example.com and the like too
      --slow         one page at a time
      --fresh        start over instead of going on with a stopped crawl
      --detach       in the background   ${dim("(gllmolfar status shows it)")}
      --out FILE     csv, json or jsonl
      --fail-on LIST exit with 2 when found: 4xx, 5xx, noindex, slow:5%, or a score below 80: score:80
  ${c("errors", 7)}[check]      what is wrong, or the pages of one check   ${dim("(--since last: what changed)")}
  ${c("sections", 20)}pages, link weight and errors by section   ${dim("(--by depth)")}
  ${c("pagerank", 20)}the link weight table
  ${blue("topics")}, ${blue("twins")}       what the site is about, pages that say the same   ${dim("(topics --map: as a picture)")}
  ${c("embed", 20)}reads the pages again for topics   ${dim("(--deep: every section of a page)")}
      --view V       site: pages far from its subject; headings: titles that do not say what the page says
  ${c("models", 20)}which model reads the pages: use NAME, test, remove NAME   ${dim("(test: compares them on your site)")}
  ${c("explain", 20)}what to fix first, in plain words, by a model you choose
  ${c("connect", 20)}let an AI agent run the crawler
  ${blue("add")}, ${blue("remove")}         rank, embed, agent
  ${c("update", 20)}is there a newer version   ${dim("(--apply: installs it)")}
  ${blue("status")}, ${blue("pause")}, ${blue("resume")}, ${blue("stop")}, ${blue("crawls")}
  ${blue("export")}, ${blue("import")}      one saved crawl as one small file   ${dim("(export 12 --out site.recpack)")}

  Reports speak of the newest crawl; --site example.com or --id N picks another.
  --on user@server runs any command on another computer over SSH.
  Every command takes --json and --quiet.
`;
};
const json = (x: unknown) => { process.stdout.write(JSON.stringify(x, null, process.stdout.isTTY ? 1 : 0) + "\n"); return 0; };

export async function main(argv: string[]): Promise<number> {
  const a = read(argv);
  if (a.command ? a.command !== "mcp" && a.command !== "update" && !a.json && !a.quiet && !a.on : a.version) await greet();
  if (a.version) { process.stdout.write(VERSION + "\n"); return 0; }
  if (a.on && a.command !== "connect") { if (!a.command) throw new Say("What should run there?", `gllmolfar --on ${a.on} status`); const { runOn } = await import("./remote.js"); return runOn(a.on, argv, a.command, a.json); }
  if (a.help || a.command === "help") { process.stdout.write(HELP()); return 0; }
  if (!a.command) {
    if (!config() && interactive()) { greeted(); const { welcome } = await import("./parts.js"); await welcome(); return 0; }
    if (process.stdout.isTTY) process.stdout.write("\n" + logo(LOGO_SECONDS + 9).join("\n") + "\n\n");
    process.stdout.write(HELP()); return 0;
  }
  return run(a, argv);
}

/** `crawl --detach`: starts it, waits for the first page or the reason there is none, and lets it go. */
async function background(a: Args, argv: string[]): Promise<number> {
  const { address, failOn, siteOf } = await import("./crawl.js"), { launch } = await import("./detach.js"), site = siteOf(address(a.rest[0])); failOn(a.failOn ?? "");
  const r = await launch([...argv.filter((x) => x !== "--detach"), "--quiet"]);
  if (r.state === "ended") { if (r.said) process.stderr.write(r.said + "\n"); if (r.code) return r.code; }
  if (a.json) return json({ started: true, site, state: r.state });
  if (!a.quiet) process.stdout.write(r.state === "ended" ? `  ${green("Done")}: ${site}.\n  Next: ${link("gllmolfar errors")}\n` : `  ${green("Started")}: ${site}. You can close this window.${r.state === "slow" ? " The site is slow to answer." : ""}\n  Next: ${link("gllmolfar status")}\n`);
  return 0;
}

async function run(a: Args, argv: string[]): Promise<number> {
  const m = () => pickCrawl(a), head = (x: { id: number; site: string; startedAt: string }) => { if (!a.json) process.stdout.write(dim(`  ${x.site} · crawl ${x.id} · ${x.startedAt.slice(0, 10)}\n`)); };
  if (a.apply && a.command !== "update") throw new Say("--apply belongs to update.", "gllmolfar update --apply");
  switch (a.command) {
    case "crawl": return a.detach ? background(a, argv) : (await import("./crawl.js")).crawl(a);
    case "errors": {
      const r = await import("./reports.js"), x = m();
      if (a.since !== undefined) {
        const before = a.since === "last" ? undefined : pickCrawl({ id: a.since });
        if (a.json) return json(r.sinceData(x, before)); head(x); r.showSince(x, before); return 0;
      }
      if (a.rest[0]) { if (a.json) { const d = r.errorPages(x, a.rest[0]); if (a.out) r.save(a.out, d.pages); return json({ ...d, check: d.check.key, pages: a.top ? d.pages.slice(0, a.top) : d.pages }); } head(x); r.showErrorPages(x, a.rest[0], a.top ?? 20, a.out); return 0; }
      if (a.out) { const d = r.errorsData(x); r.save(a.out, d.checks.flatMap((c) => d.found.get(c.check)!.map((p) => ({ check: c.check, what: c.what, fix: c.fix, url: p.url })))); if (!a.json) process.stdout.write(`  ${green("Saved")} to ${a.out}\n`); }
      if (a.json) { const { found: _f, records: _r, ...d } = r.errorsData(x); return json({ ...d, ...(x.summary?.order === "smart" ? { patterns: r.smartRows(x) } : {}) }); }
      head(x); r.showErrors(x); return 0;
    }
    case "sections": {
      const r = await import("./reports.js"), x = m(); if (a.by && a.by !== "depth") throw new Say(`--by takes depth, not "${a.by}".`);
      const d = a.by ? r.depthData(x) : r.sectionsData(x); if (a.out) r.save(a.out, d); if (a.json) return json(d);
      head(x); if (a.by) r.showDepth(x); else r.showSections(x, a.top ?? 8, config()?.parts.rank !== false); if (a.out) process.stdout.write(`\n  ${green("Saved")} to ${a.out}\n`); return 0;
    }
    case "pagerank": {
      if (config()?.parts.rank === false) throw new Say("Link weight is switched off.", "gllmolfar add rank");
      const r = await import("./reports.js"), x = m(); if (a.json) { const d = r.rankData(x); if (a.out) r.save(a.out, d); return json(a.top ? d.slice(0, a.top) : d); } head(x); r.showRank(x, a.top ?? 10, a.out); return 0;
    }
    case "embed": case "topics": case "twins": {
      if (a.view !== undefined && (a.command !== "embed" || !/^(site|headings)$/.test(a.view))) throw new Say(a.command === "embed" ? `--view takes site or headings, not "${a.view}".` : "--view belongs to embed.", "gllmolfar embed --view site");
      if (a.map && a.command !== "topics") throw new Say("--map belongs to topics.", "gllmolfar topics --map");
      const x = m(), e = await import("./embed.js"), r = await import("./reports.js"), v = await import("./views.js"); if (!a.json && !a.quiet) head(x);
      if (a.view === "headings") { const h = await e.embedHeadings(x, a); if (a.json) { const d = v.headingsData(x, h); if (a.out) r.save(a.out, d.pages); return json(v.first(d, a.top)); } if (!a.quiet) await v.showHeadings(x, h, a.top ?? 10, a.out); return 0; }
      await e.embedCrawl(x, a, (a.command === "embed" && !a.view) || !!a.use || a.deep);
      if (!readTopics(x.id)) throw new Say("The topics were not made.");
      if (a.view || a.map) {
        const d = a.json || a.out ? (a.map ? v.mapData(x) : v.siteData(x)) : null; if (a.out) r.save(a.out, d!.pages);
        if (a.json) return json("twins" in d! ? { ...v.first(d, a.top), twins_total: d.twins.length, twins: d.twins.slice(0, a.top ?? 50) } : v.first(d!, a.top));
        if (!a.quiet) { await (a.map ? v.showMap(x) : v.showSite(x, a.top ?? 5)); if (a.out) process.stdout.write(`  ${green("Saved")} to ${a.out}\n`); } return 0;
      }
      if (a.json) { const d = r.topicsData(x); return json(a.command === "twins" ? { crawl: x.id, pairs_total: d.twins.length, pairs: a.top ? d.twins.slice(0, a.top) : d.twins } : { crawl: x.id, ...d, twins: d.twins.length }); }
      if (a.quiet && !a.out) return 0;
      if (a.command === "twins") r.showTwins(x, a.top ?? 10, a.out); else r.showTopics(x, a.top ?? 8, a.out);
      return 0;
    }
    case "board": return (await import("./board.js")).board(a, m());
    case "explain": return (await import("./agent.js")).explain(m(), a);
    case "connect": return (await import("./agent.js")).connect({ on: a.on, to: a.rest[0] });
    case "mcp": setColor(0); return (await import("./agent.js")).serve();
    case "models": return (await import("./models.js")).models(a);
    case "update": return (await import("./update.js")).update(a.json, a.apply);
    case "add": return (await import("./parts.js")).add(a.rest[0], a.model);
    case "remove": {
      // a number is a saved crawl, a word is a part of the program
      if (/^\d+$/.test(a.rest[0] ?? "")) { const x = pickCrawl({ id: a.rest[0] }); if (runs().some((r) => r.id === x.id)) throw new Say(`Crawl ${x.id} is running.`, "gllmolfar stop"); removeCrawl(x.id); process.stdout.write(`  ${green("Removed")} crawl ${x.id} of ${x.site}, ${plural(x.pages, "page")}.\n`); return 0; }
      return (await import("./parts.js")).remove(a.rest[0]);
    }
    case "status": {
      const l = runs(); if (a.json) return json(l);
      if (!l.length) { const last = metas()[0], w = (await import("./detach.js")).lastWords(); process.stdout.write(`  Nothing is running.${last ? dim(` The last crawl: ${last.site}, ${plural(last.pages, "page")}, ${last.startedAt.slice(0, 10)}${last.state === "done" ? "" : ", stopped"}`) : ""}\n${w ? `  The last crawl in the background, ${new Date(w.at).toISOString().slice(0, 16).replace("T", " ")}, said:\n  ${plain(w.said)}\n` : ""}`); return 0; }
      for (const r of l) process.stdout.write(`  ${r.state === "paused" ? yellow("paused") : r.state === "embedding" ? "reading topics of" : r.state === "finishing" ? "finishing" : "crawling"} ${r.site} · ${num(r.pages)} pages${r.left === null || r.state === "paused" ? "" : ` · about ${span(r.left)} left`}\n`);
      return 0;
    }
    case "pause": case "resume": case "stop": {
      const l = runs().filter((r) => (a.id ? r.id === Number(a.id) : !a.site || r.site === a.site)); if (!l.length) throw new Say(a.command === "resume" ? "Nothing is paused. A stopped crawl goes on with its own crawl command." : "No crawl is running.", "gllmolfar crawls");
      if (l.length > 1 && !a.id && !a.site) throw new Say(`${num(l.length)} crawls are running: ${l.map((r) => `${r.site} (${r.id})`).join(", ")}.`, `gllmolfar ${a.command} --id ${l[0]!.id}`);
      tell(l[0]!.id, a.command); process.stdout.write(`  ${a.command === "pause" ? "Paused" : a.command === "resume" ? "Going on" : "Stopping"}: ${l[0]!.site}, ${num(l[0]!.pages)} pages read.\n`); return 0;
    }
    case "crawls": { const r = await import("./reports.js"), all = metas().filter((x) => !a.site || x.site === a.site).slice(0, a.top ?? 50); if (a.json) return json(r.crawlsData(all)); r.showCrawls(all, new Set(runs().map((x) => x.id))); return 0; }
    case "export": {
      const x = pickCrawl({ id: a.rest[0] ?? a.id, site: a.site }), to = a.out ?? `${x.site.replace(/[^\w.-]/g, "_")}-${x.id}.recpack`, r = await import("./reports.js");
      if (/\.recpack$/i.test(to)) copyFileSync(crawlFile(x.id), to); else { const { readPages } = await import("./store.js"); r.save(to, readPages(x.id).map(r.pageRow)); }
      process.stdout.write(`  ${green("Saved")} crawl ${x.id} to ${to}\n`); return 0;
    }
    case "import": { if (!a.rest[0]) throw new Say("Which file?", "gllmolfar import site.recpack"); const x = importCrawl(a.rest[0]); process.stdout.write(`  ${green("Opened")} as crawl ${x.id}: ${x.site}, ${plural(x.pages, "page")}.\n  Next: ${link(`gllmolfar errors --id ${x.id}`)}\n`); return 0; }
    default: throw new Say(`There is no command "${a.command}".`, "gllmolfar --help");
  }
}

export function report(e: unknown, debug: boolean): number {
  if (e instanceof Say) { process.stderr.write(`\n  ${red(e.message)}\n${e.next ? `  Next: ${link(e.next)}\n` : ""}`); return e.exit; }
  const x = e as Error; process.stderr.write(`\n  ${red("Something broke in GLLmolfar itself.")} ${x?.message ?? x}\n  ${dim(debug ? x?.stack ?? "" : `Run it again with --debug and tell us: ${REPO_URL}/issues`)}\n`); return 1;
}
