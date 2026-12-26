import { readFileSync } from "node:fs";

/** The running version, from package.json, so it is written in one place. */
export const VERSION: string = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")).version;
export const REPO_URL = "https://github.com/Olexan-art/gllmolfar-cli";

/** The name a robots.txt rule for this crawler uses. */
export const CRAWLER_UA_TOKEN = "gllmolfar";
const OS: Record<string, string> = { linux: "linux", darwin: "macos", win32: "windows" };
/** What a site owner sees in the log: the console version, the system it runs on, that a person started it, and the source. */
export const CRAWLER_UA = `GLLmolfar-CLI/${VERSION} (${OS[process.platform] ?? process.platform}; user-initiated; +${REPO_URL})`;
