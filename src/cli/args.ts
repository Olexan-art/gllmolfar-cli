/** The command line, read with Node's own parser. */
import { parseArgs } from "node:util";
import { Say } from "./store.js";

export interface Args {
  command: string; rest: string[]; on?: string; json: boolean; quiet: boolean; help: boolean; version: boolean; debug: boolean;
  mode?: string; smart: boolean; max?: number; include: string[]; exclude: string[]; slow: boolean; depth?: number; fresh: boolean; detach: boolean; subdomains: boolean; out?: string; failOn?: string;
  top?: number; since?: string; by?: string; id?: string; site?: string; use?: string; model?: string; url?: string; deep: boolean; yes: boolean; view?: string; map: boolean; apply: boolean;
}
const S = { type: "string" } as const, B = { type: "boolean" } as const, M = { type: "string", multiple: true } as const;
const options = {
  on: S, json: B, quiet: { ...B, short: "q" }, help: { ...B, short: "h" }, version: { ...B, short: "v" }, debug: B, mode: S, smart: B, max: S, include: M, exclude: M, slow: B, depth: S, fresh: B, detach: B, subdomains: B,
  out: { ...S, short: "o" }, "fail-on": S, top: S, since: S, by: S, id: S, site: S, use: S, model: S, url: S, deep: B, yes: { ...B, short: "y" }, view: S, map: B, apply: B,
} as const;

export function read(argv: string[]): Args {
  let p; try { p = parseArgs({ args: argv, options, allowPositionals: true }); } catch (e) { throw new Say((e as Error).message.replace(/\. To specify.*$/s, ".").split("\n")[0]!, "gllmolfar --help"); }
  const v = p.values, n = (k: "max" | "top" | "depth") => { if (v[k] === undefined) return undefined; const x = Number(String(v[k]).replace(/[,_\s]/g, "")); if (!Number.isInteger(x) || x < 1) throw new Say(`--${k} needs a whole number, not "${v[k]}".`); return x; };
  return {
    command: p.positionals[0] ?? "", rest: p.positionals.slice(1), on: v.on, json: !!v.json, quiet: !!v.quiet, help: !!v.help, version: !!v.version, debug: !!v.debug,
    mode: v.mode, smart: !!v.smart, max: n("max"), include: v.include ?? [], exclude: v.exclude ?? [], slow: !!v.slow, depth: n("depth"), fresh: !!v.fresh, detach: !!v.detach, subdomains: !!v.subdomains, out: v.out, failOn: v["fail-on"],
    top: n("top"), since: v.since, by: v.by, id: v.id, site: v.site, use: v.use, model: v.model, url: v.url, deep: !!v.deep, yes: !!v.yes, view: v.view, map: !!v.map, apply: !!v.apply,
  };
}
