/** dist: the sources compiled one by one, and the HTML parser copied beside them. */
import { spawnSync } from "node:child_process";
import { cpSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";

const root = join(import.meta.dirname, ".."), node = (...a) => { const r = spawnSync(process.execPath, a, { stdio: "inherit", cwd: root }); if (r.status) process.exit(r.status); };
rmSync(join(root, "dist"), { recursive: true, force: true });
node("tools/vendor.mjs");
node(join(createRequire(import.meta.url).resolve("typescript/package.json"), "..", "bin", "tsc"), "-p", "tsconfig.build.json");
for (const f of ["cheerio.js", "cheerio.LICENSES.txt"]) cpSync(join(root, "src/crawl/vendor", f), join(root, "dist/crawl/vendor", f), { recursive: true });
