/** Is there a newer version? Asked only when the person asks; nothing is checked or installed on its own. */
import { readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { REPO_URL, VERSION } from "../crawl/ua.js";
import { MODEL_KEYS, MODELS } from "../embed/models.js";
import { green, link } from "./term.js";
import { runs, Say } from "./store.js";
import { npm } from "./parts.js";
import { greeted, playLogo } from "./logo.js";
import { inUse, onDisk } from "./models.js";

export const newer = (a: string, b: string): boolean => { const n = (v: string) => v.replace(/^v/, "").split(/[.-]/).slice(0, 3).map(Number), x = n(a), y = n(b); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i]! > y[i]!; return false; };
const HERE = join(import.meta.dirname, "..", "..");
type Npm = (args: string[], onLine: (s: string) => void, cwd: string, what: string) => Promise<void>;
/** Installs the version with npm over this one, and looks at the disk to see that it is there. */
export async function install(last: string, here = HERE, run: Npm = npm): Promise<void> {
  const real = (p: string) => { try { return realpathSync.native(p); } catch { return p; } }, by = `npm i -g gllmolfar@${last}`;
  let root = ""; await run(["root", "-g"], (s) => { root += s; }, homedir(), "the new version");
  // npx, a clone, pnpm, another Node: npm would put a second copy beside this one, and this one would stay old
  if (real(join(root.trim().split(/\r?\n/).at(-1) ?? "", "gllmolfar")) !== real(here)) throw new Say(`This copy was not installed with "npm i -g", so it cannot replace itself. It is in ${here}. Update it the way it was installed, or install one with npm.`, by);
  if (runs().length) throw new Say("A crawl is running, and an update would change the program under it. Let it end first.", "gllmolfar status");
  try { await run(["i", "-g", `gllmolfar@${last}`, "--no-audit", "--no-fund", "--loglevel=error"], () => {}, homedir(), "the new version"); }
  catch (e) { if (/EACCES|EPERM/.test((e as Error).message)) throw new Say("npm may not write to the folder where this program is.", process.platform === "win32" ? `${by}   (in a console opened as administrator)` : `sudo ${by}`); throw e; }
  const is = JSON.parse(readFileSync(join(here, "package.json"), "utf8")).version; if (is !== last) throw new Say(`npm said it was done, but the version here is still ${is}.`, by);
}
export async function update(json: boolean, apply = false): Promise<number> {
  const shown = !json && process.stdout.isTTY ? (greeted(), process.stdout.write("\n"), playLogo().then(() => { process.stdout.write("\n"); })) : null;
  let r: Response | null; try { r = await fetch(REPO_URL.replace("github.com/", "api.github.com/repos/") + "/releases/latest", { signal: AbortSignal.timeout(10_000), headers: { accept: "application/vnd.github+json", "user-agent": "gllmolfar-cli" } }); } catch { r = null; }
  await shown; if (!r) throw new Say("GitHub did not answer, so the newest version is not known.");
  if (!r.ok) throw new Say(`GitHub answered ${r.status}, so the newest version is not known.`);
  const b: any = await r.json(), last = String(b.tag_name ?? "").replace(/^v/, "");
  if (!/^\d+\.\d+\.\d+$/.test(last)) throw new Say("GitHub did not name a version, so the newest one is not known.");
  const is = newer(last, VERSION), old = MODEL_KEYS.filter((k) => onDisk(k) === "old"), now = inUse();
  if (apply && is) { if (!json) process.stdout.write(`  Installing ${last}, this is ${VERSION}...\n`); await install(last); }
  if (json) { process.stdout.write(JSON.stringify({ version: VERSION, latest: last, newer: is, install: is ? `npm i -g gllmolfar@${last}` : null, ...(apply ? { installed: is ? last : null } : {}), models_to_update: old }) + "\n"); return 0; }
  process.stdout.write(is && apply ? `  ${green("Updated")}: ${VERSION} -> ${last}. An agent that is connected gets the new version when it starts again.\n` : is ? `  Version ${green(last)} is out, this is ${VERSION}.\n  Next: ${link("gllmolfar update --apply")}\n` : `  ${green("This is the newest version")}, ${VERSION}.\n`);
  for (const k of old) process.stdout.write(`  ${MODELS[k].name} has a newer version for this program${k === now ? "" : ", not in use"}.\n  Next: ${link(`gllmolfar models use ${k}`)}\n`);
  return 0;
}
