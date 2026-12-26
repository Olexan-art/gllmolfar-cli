/** Is there a newer version? Asked only when the person asks; nothing is checked on its own. */
import { REPO_URL, VERSION } from "../crawl/ua.js";
import { MODEL_KEYS, MODELS } from "../embed/models.js";
import { green, link } from "./term.js";
import { Say } from "./store.js";
import { greeted, playLogo } from "./logo.js";
import { inUse, onDisk } from "./models.js";

export const newer = (a: string, b: string): boolean => { const n = (v: string) => v.replace(/^v/, "").split(/[.-]/).slice(0, 3).map(Number), x = n(a), y = n(b); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i]! > y[i]!; return false; };
export async function update(json: boolean): Promise<number> {
  const shown = !json && process.stdout.isTTY ? (greeted(), process.stdout.write("\n"), playLogo().then(() => { process.stdout.write("\n"); })) : null;
  let r: Response | null; try { r = await fetch(REPO_URL.replace("github.com/", "api.github.com/repos/") + "/releases/latest", { signal: AbortSignal.timeout(10_000), headers: { accept: "application/vnd.github+json", "user-agent": "gllmolfar-cli" } }); } catch { r = null; }
  await shown; if (!r) throw new Say("GitHub did not answer, so the newest version is not known.");
  if (!r.ok) throw new Say(`GitHub answered ${r.status}, so the newest version is not known.`);
  const b: any = await r.json(), last = String(b.tag_name ?? "").replace(/^v/, "");
  if (!/^\d+\.\d+\.\d+$/.test(last)) throw new Say("GitHub did not name a version, so the newest one is not known.");
  const is = newer(last, VERSION), old = MODEL_KEYS.filter((k) => onDisk(k) === "old"), now = inUse();
  if (json) { process.stdout.write(JSON.stringify({ version: VERSION, latest: last, newer: is, install: is ? `npm i -g gllmolfar@${last}` : null, models_to_update: old }) + "\n"); return 0; }
  process.stdout.write(is ? `  Version ${green(last)} is out, this is ${VERSION}.\n  Next: ${link(`npm i -g gllmolfar@${last}`)}\n` : `  ${green("This is the newest version")}, ${VERSION}.\n`);
  for (const k of old) process.stdout.write(`  ${MODELS[k].name} has a newer version for this program${k === now ? "" : ", not in use"}.\n  Next: ${link(`gllmolfar models use ${k}`)}\n`);
  return 0;
}
