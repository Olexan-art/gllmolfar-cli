/** `--on user@server`: the same command on another computer, over the SSH that is already there. */
import { spawn, spawnSync } from "node:child_process";
import { dim, green } from "./term.js";
import { REPO_URL, VERSION } from "../crawl/ua.js";
import { Say } from "./store.js";

const q = (s: string) => (/^[\w@%+=:,./-]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`);
/** ssh reads a word that starts with "-" as an option of its own, so only a plain host or user@host goes through. */
export function target(on: string): string {
  if (!/^(?:[\w.][\w.-]*@)?[\w[][\w.:\]-]*$/.test(on)) throw new Say(`"${on}" is not a server name. It is written user@server.`);
  return on;
}
export const hostOf = (on: string) => on.replace(/^.*@/, "");
/** The command as the server's own login shell runs it, so a Node installed for one user is found. */
export const remoteCommand = (args: string[]): string => `\${SHELL:-/bin/sh} -lc ${q(["gllmolfar", ...args].map(q).join(" "))}`;
/** The same version there as here, so both know the same commands. */
export const INSTALL = `npm install -g ${REPO_URL}/releases/download/v${VERSION}/gllmolfar-${VERSION}.tgz`;
/** The arguments as typed, without --on and its value. */
export function without(argv: string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < argv.length; i++) { if (argv[i] === "--on") i++; else if (!argv[i]!.startsWith("--on=")) out.push(argv[i]!); }
  return out;
}
const missing = (on: string) => new Say(`GLLmolfar is not installed on ${hostOf(on)}, or the server's shell does not find it.`, `ssh ${on} ${INSTALL}`);

export async function runOn(on: string, argv: string[], command: string, json: boolean): Promise<number> {
  const host = target(on), args = without(argv);
  if (command === "crawl") {
    const r = spawnSync("ssh", [host, remoteCommand([...args.filter((x) => x !== "--detach"), "--detach"])], { encoding: "utf8", stdio: ["inherit", "ignore", "pipe"] });
    if (r.error) throw new Say("ssh was not found on this computer.");
    if (r.status === 127) throw missing(on);
    if (r.stderr) process.stderr.write(r.stderr);
    if (r.status === 255) throw new Say(`${hostOf(on)} did not let us in over SSH.`);
    if (r.status && /'--detach'/.test(r.stderr)) throw new Say(`GLLmolfar on ${hostOf(on)} is an older version.`, `ssh ${on} ${INSTALL}`);
    if (r.status) return r.status;
    process.stdout.write(json ? JSON.stringify({ started: true, on: hostOf(on) }) + "\n" : `  ${green("Started")} on ${hostOf(on)}. You can close this window.\n  ${dim(`gllmolfar --on ${on} status`)}\n`);
    return 0;
  }
  const p = spawn("ssh", [...(process.stdout.isTTY && process.stdin.isTTY ? ["-t"] : []), host, remoteCommand(args)], { stdio: "inherit" });
  return new Promise((ok, bad) => { p.on("error", () => bad(new Say("ssh was not found on this computer."))); p.on("close", (c) => (c === 127 ? bad(missing(on)) : ok(c ?? 1))); });
}
