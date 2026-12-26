#!/usr/bin/env node
/** The command itself. An old Node is told so before anything that needs a new one is loaded. */
const [major, minor] = process.versions.node.split(".").map(Number) as [number, number];
if (major < 22 || (major === 22 && minor < 15)) { process.stderr.write(`gllmolfar needs Node.js 22.15 or newer, this is ${process.versions.node}. https://nodejs.org\n`); process.exit(1); }
// a reader that closes early ("| head") is not an error
process.stdout.on("error", (e: NodeJS.ErrnoException) => { if (e.code === "EPIPE") process.exit(0); throw e; });
// nobody left to tell: the work itself goes on
process.stderr.on("error", (e: NodeJS.ErrnoException) => { if (e.code !== "EPIPE") throw e; });
const { main, report } = await import("./cli/main.js");
const argv = process.argv.slice(2);
let code: number;
try { code = await main(argv); } catch (e) { code = report(e, argv.includes("--debug")); }
// what is still in the pipe is written before the process ends
await new Promise<void>((r) => process.stdout.write("", () => r()));
process.exit(code);
export {};
