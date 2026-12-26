/**
 * src/crawl/vendor/cheerio.js: the HTML parser with all it needs in one file, and its licences. A person who installs
 * the program gets the versions it was tested with, and none of the older ones that cheerio's own ranges ask for.
 * Runs on `npm install`; the tests, the sources and the package read the same file.
 */
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { build } from "esbuild";

const root = join(import.meta.dirname, ".."), at = (...p) => join(root, ...p), out = "src/crawl/vendor/cheerio.js";
// domutils 4 no longer passes on the tests of domhandler that css-select 5 and cheerio-select 2 take from it
const domutils = { name: "domutils", setup(b) {
  b.onResolve({ filter: /^domutils$/ }, (a) => a.namespace === "both" ? undefined : { path: "domutils", namespace: "both" });
  b.onLoad({ filter: /.*/, namespace: "both" }, () => ({ contents: 'export * from "domutils"; export { isTag, isCDATA, isText, isComment, isDocument, hasChildren } from "domhandler";', resolveDir: root }));
} };
// the browser form of cheerio: load() is the same, without the parts that download pages or guess encodings
const { metafile } = await build({ stdin: { contents: 'export { load } from "cheerio";', resolveDir: root }, outfile: at(out), bundle: true, format: "esm", platform: "neutral", conditions: ["browser"], mainFields: ["module", "main"], target: "node22", metafile: true, absWorkingDir: root, legalComments: "none", plugins: [domutils], banner: { js: "// made by tools/vendor.mjs; licences: cheerio.LICENSES.txt" } });
const dirs = [...new Set(Object.keys(metafile.inputs).map((f) => /^(.*node_modules\/(?:@[^/]+\/)?[^/]+)\//.exec(f)?.[1]).filter(Boolean))].sort();
const parts = dirs.map((d) => {
  const p = JSON.parse(readFileSync(at(d, "package.json"), "utf8")), file = readdirSync(at(d)).find((f) => /^licen[cs]e/i.test(f)), who = typeof p.author === "string" ? p.author : p.author?.name;
  if (!p.license || (!file && !who)) throw new Error(`${p.name} does not say its licence`);
  return { is: `${p.name} ${p.version}`, text: `${p.name} ${p.version} (${p.license})\n\n${file ? readFileSync(at(d, file), "utf8").trim() : `Copyright ${who}`}\n` };
});
writeFileSync(at("src/crawl/vendor/cheerio.LICENSES.txt"), `cheerio.js contains these packages.\n\n${parts.map((p) => p.text).join(`\n${"-".repeat(80)}\n\n`)}`);
console.log(`${out}: ${parts.map((p) => p.is).join(", ")}`);
