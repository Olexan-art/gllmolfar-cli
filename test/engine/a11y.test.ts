import { test } from "node:test";
import assert from "node:assert/strict";
import * as cheerio from "../../src/crawl/vendor/cheerio.js";
import { a11yOf, validLang } from "../../src/crawl/a11y.js";

const run = (body: string) => a11yOf(cheerio.load(`<!doctype html><html lang="en"><body>${body}</body></html>`));

test("form fields: a label, a wrapping label, aria-label or title names them; a placeholder does not", () => {
  const r = run(`
    <label for="a">Email</label><input id="a" type="email">
    <label>Name <input name="n"></label>
    <input aria-label="Search" type="search">
    <input title="Phone" type="tel">
    <span id="lb">Code</span><input aria-labelledby="lb">
    <input type="text" name="q" placeholder="Search">
    <select name="s"><option>x</option></select>
    <input type="hidden" name="h"><input type="submit">`);
  assert.equal(r.unlabeled.n, 2);
  assert.ok(r.unlabeled.ex[0].includes('name="q"'));
});

test("links and buttons need a name: text, image alt, aria-label, svg title", () => {
  const r = run(`
    <a href="/a">About</a><a href="/b"><img src="x.png" alt="Home"></a><a href="/c" aria-label="Close"></a>
    <a href="/d"><svg><title>Menu</title></svg></a><a href="/e"><img src="y.png"></a><a href="/f"><i class="icon"></i></a>
    <button>Go</button><button><svg></svg></button><input type="button"><input type="submit">
    <div aria-hidden="true"><a href="/g"></a></div>`);
  assert.equal(r.emptyLinks.n, 2);
  assert.equal(r.emptyButtons.n, 2);
});

test("duplicate ids that something points at, positive tabindex", () => {
  const r = run(`<label for="x">X</label><div id="x"></div><p id="x"></p><svg><g id="Group"></g><g id="Group"></g></svg><span id="y"></span><a href="/" tabindex="2">a</a><div tabindex="0"></div><div tabindex="-1"></div>`);
  assert.deepEqual(r.dupIds.ex, ["#x ×2"]);
  assert.equal(r.posTabindex.n, 1);
});

test("ARIA: unknown roles, missing required attributes, references to missing ids, focus inside aria-hidden", () => {
  const r = run(`
    <div role="buton">x</div><div role="checkbox">x</div><div role="checkbox" aria-checked="false">ok</div>
    <input type="checkbox" role="checkbox"><h2 role="heading">fine</h2><div role="switch fallback-x" aria-checked="true">ok</div>
    <input aria-describedby="nope" aria-label="x">
    <div aria-hidden="true"><button>Hidden</button><a href="/z" tabindex="-1">skip</a></div>`);
  assert.equal(r.aria.n, 3);
  assert.ok(r.aria.ex.some((e) => e.includes('role "buton"')));
  assert.ok(r.aria.ex.some((e) => e.includes("aria-checked")));
  assert.ok(r.aria.ex.some((e) => e.includes('aria-describedby="nope"')));
  assert.equal(r.hiddenFocus.n, 1);
});

test("a clean page has nothing to say; language tags", () => {
  const r = run(`<main><h1>Title</h1><p>Text <a href="/x">more</a></p><form><label for="e">E</label><input id="e"><button>Send</button></form></main>`);
  assert.deepEqual(Object.values(r).map((x) => x.n), [0, 0, 0, 0, 0, 0, 0]);
  assert.ok(validLang("uk-UA") && validLang("en") && validLang("zh-Hant-TW"));
  assert.ok(!validLang("english") && !validLang("en_US") && !validLang(""));
});

test("aria-hidden: a closed menu hidden by CSS is not counted; a container counts once", () => {
  const r = run(`<div class="search-suggestions" aria-hidden="true"><a href="/a">a</a><a href="/b">b</a></div>
    <nav id="mobile-menu" aria-hidden="true"><a href="/c">c</a></nav>
    <div aria-hidden="true"><a href="/d">d</a><a href="/e">e</a></div><a href="/f" aria-hidden="true">f</a>`);
  assert.equal(r.hiddenFocus.n, 2);
});

test("a closed menu or unselected tab may name a panel not drawn yet; an open one, or a missing label, may not (2026-12-30)", () => {
  const ok = run('<button aria-expanded="false" aria-controls="menu">Menu</button><button role="tab" aria-selected="false" aria-controls="p2">B</button>');
  assert.equal(ok.aria.n, 0);
  const bad = run('<button aria-expanded="true" aria-controls="menu">Menu</button><button aria-expanded="false" aria-describedby="gone">X</button>');
  assert.equal(bad.aria.n, 2);
});

test("an id with the letter s that a widget points at is seen as referenced (2026-12-30)", () => {
  const r = run('<button aria-expanded="true" aria-controls="sources">S</button><h2 id="sources">A</h2><h2 id="sources">B</h2>');
  assert.equal(r.dupIds.n, 1);
});
