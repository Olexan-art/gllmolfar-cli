import { test } from "node:test";
import assert from "node:assert/strict";
import { hreflangProblem } from "../../src/crawl/langcode.js";

test("0.9.27: hreflang values Google accepts pass", () => {
  for (const v of ["uk", "en", "en-GB", "es-419", "zh-Hant-TW", "pt-br", "x-default", "X-Default"]) assert.equal(hreflangProblem(v), "", v);
});

test("0.9.27: the mistakes Google ignores are named", () => {
  assert.equal(hreflangProblem("ua"), "language", "the country code is not a language");
  assert.equal(hreflangProblem("eng"), "language", "three letters are not ISO 639-1");
  assert.equal(hreflangProblem("en_US"), "format");
  assert.equal(hreflangProblem("en-"), "format");
  assert.equal(hreflangProblem("en-UK"), "alias", "the United Kingdom is GB");
  assert.equal(hreflangProblem("en-XX"), "region");
});
