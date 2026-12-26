import { test } from "node:test";
import assert from "node:assert/strict";
import { bar, clip, colorDepth, len, padL, Pixels, plain, setColor, span, to256 } from "../src/cli/term.js";
import { csv } from "../src/cli/reports.js";
import { hostOf, remoteCommand, target, without } from "../src/cli/remote.js";
import { logo } from "../src/cli/logo.js";
import { Picture } from "../src/cli/view.js";
import { read } from "../src/cli/args.js";

test("colour: asked for, refused, and told by the console", () => {
  assert.equal(colorDepth({ NO_COLOR: "1", COLORTERM: "truecolor" }, true, "linux"), 0); assert.equal(colorDepth({ TERM: "xterm-256color" }, true, "linux"), 1);
  assert.equal(colorDepth({ COLORTERM: "truecolor" }, true, "linux"), 2); assert.equal(colorDepth({ COLORTERM: "truecolor" }, false, "linux"), 0); assert.equal(colorDepth({ TERM: "dumb" }, true, "linux"), 0);
  assert.equal(to256([255, 255, 255]), 231); assert.ok(to256([77, 139, 255]) >= 16);
});
test("text from a site cannot drive the console", () => {
  assert.equal(plain("a\x1b[2J b\x07c\r\nd\u202Ee"), "a b c d e"); assert.equal(plain("\x1b]0;title\x07x").includes("\x1b"), false);
});
test("widths count what is seen, not the colour codes", () => {
  setColor(2); assert.equal(len(bar(0.33, 20)), 20); assert.equal(len(clip(bar(0.5, 20) + "tail", 10)), 10); assert.equal(len(padL(bar(1, 3), 8)), 8); setColor(0); assert.equal(bar(1, 4), "████"); assert.equal(len(bar(0, 4)), 4);
  assert.deepEqual([40, 300, 5700].map(span), ["40 s", "5 min", "1 h 35 min"]);
});
test("pictures: two pixels a character; the logo and the map keep to their size", () => {
  setColor(2); const p = new Pixels(3, 4); p.set(0, 0, [1, 2, 3]); p.set(1, 1, [1, 2, 3]); p.set(2, 0, [1, 2, 3]); p.set(2, 1, [1, 2, 3]); assert.match(p.lines("")[0]!, /▀.*▄.*█/); assert.equal(p.lines("").length, 2);
  for (const t of [0, 0.5, 2, 99]) assert.equal(logo(t).length, 7); assert.ok(Math.max(...logo(99).map(len)) < 80);
  const v = new Picture({ smart: false, max: Infinity, spentBefore: 0 }); for (let i = 0; i < 3000; i++) v.page(i % 3 ? "/blog" : `/s${i % 40}`, { url: "https://e.com/x", status: 200, responseMs: 5 }, i === 9);
  v.page("/blog", { url: "https://e.com/late", status: 0, responseMs: 5 }, true); assert.equal(v.broken, 2); v.answered("https://e.com/late"); v.answered("https://e.com/late"); assert.equal(v.broken, 1); assert.deepEqual([...v.sections.values()].map((s) => s.bad.size).reduce((a, b) => a + b), 1);
  v.waiting([["/blog", 90_000]]); const l = v.lines(); assert.ok(Math.max(...l.map(len)) <= 100, "a site of 93,000 pages still fits the console"); assert.ok(l.length < 40); setColor(0);
});
test("csv: a cell is quoted, and never a formula", () => {
  assert.equal(csv([{ a: '=HYPERLINK("x")', b: 'say "hi", ok', c: -5, d: null }]), '\ufeffa,b,c,d\r\n"\'=HYPERLINK(""x"")","say ""hi"", ok",-5,\r\n');
});
test("--on: the server's name is a name, the command is quoted once for each shell", () => {
  for (const bad of ["-oProxyCommand=x", "a b", "x;y", "me@-x", ""]) assert.throws(() => target(bad)); for (const ok of ["me@my-server", "10.0.0.2", "box"]) assert.equal(target(ok), ok);
  assert.equal(hostOf("me@my-server"), "my-server"); assert.deepEqual(without(["--on", "me@x", "crawl", "u", "--on=y"]), ["crawl", "u"]);
  assert.equal(remoteCommand(["crawl", "https://e.com/?a=1&b=2"]), "${SHELL:-/bin/sh} -lc 'gllmolfar crawl '\\''https://e.com/?a=1&b=2'\\'''");
});
test("arguments", () => {
  const a = read(["crawl", "e.com", "--max", "5,000", "--include", "/a", "--include", "/b", "-q", "-o", "x.csv"]); assert.equal(a.max, 5000); assert.deepEqual(a.include, ["/a", "/b"]); assert.ok(a.quiet); assert.equal(a.out, "x.csv"); assert.throws(() => read(["--max", "0"]));
});
