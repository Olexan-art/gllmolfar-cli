import { test } from "node:test";
import assert from "node:assert/strict";
import { countWords, wordTokens } from "../../src/crawl/words.js";
import { textWords, textSignature } from "../../src/crawl/neardup.js";
import { parsePage } from "../../src/crawl/page.js";

// Words in CJK and Thai-family scripts; every other text is counted exactly as before.

const oldSpace = (t: string) => (t ? t.split(/\s+/).filter((w) => w.length > 0).length : 0);
const oldLetters = (t: string) => (t.match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) || []).length;
const oldTokens = (t: string) => t.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

const SPACED = [
  "",
  "   ",
  "The quick brown fox — jumps over the lazy dog's 3 bowls, twice.",
  "Швидка руда лисиця перестрибує через лінивого пса — двічі, о 10:30!",
  "Le cœur d’un résumé: naïve façade; l’été 2026 — « très » bien.",
  "Zażółć gęślą jaźń; ¿Qué tal? ¡Muy bien! e-mail, co-op, 3.14",
  "한국어는 띄어쓰기를 합니다 그래서 공백으로 셉니다",
  "line one\nline two\t\ttabbed  and   spaced",
];

test("words: Latin, Cyrillic and Korean counts are identical to the old rules", () => {
  for (const t of SPACED) {
    assert.equal(countWords(t, "space"), oldSpace(t), `space: ${t}`);
    assert.equal(countWords(t, "letters"), oldLetters(t), `letters: ${t}`);
    assert.deepEqual(wordTokens(t), oldTokens(t), `tokens: ${t}`);
    assert.deepEqual(textWords(t), oldTokens(t), `neardup tokens: ${t}`);
  }
});

test("words: Chinese, Japanese and Thai are counted by characters, not as one word per paragraph", () => {
  const zh = "我们的产品可以帮助您快速检查网站的搜索引擎优化问题和人工智能可读性。";
  assert.equal(oldSpace(zh), 1, "the old rule: one word");
  // 33 Han characters at two a word, the full stop is not a word
  assert.equal(countWords(zh, "space"), Math.ceil(33 / 2));
  assert.equal(countWords(zh, "letters"), Math.ceil(33 / 2));
  const ja = "ウェブサイトのクロールを始めます。";
  assert.ok(countWords(ja) >= 7, `ja: ${countWords(ja)}`);
  const th = "เว็บไซต์ของเราช่วยตรวจสอบปัญหา";
  assert.ok(countWords(th) >= 6, `th: ${countWords(th)}`);
  // Mixed: Latin words keep their count beside the CJK estimate
  assert.equal(countWords("GLLmolfar 是一个爬虫 tool"), 2 + Math.ceil(5 / 2));
});

test("words: a long Chinese page passes the 100-word line and gets a near-duplicate signature", () => {
  const para = "我们的产品可以帮助您快速检查网站的搜索引擎优化问题和人工智能可读性。";
  const text = Array.from({ length: 8 }, () => para).join("\n");
  assert.ok(countWords(text) >= 100);
  assert.equal(oldTokens(text).length, 8, "before: one token per paragraph, too few to shingle");
  assert.ok(textSignature(text), "now: a signature");
});

test("words: parsePage counts a Chinese page's words", () => {
  const para = "<p>我们的产品可以帮助您快速检查网站的搜索引擎优化问题和人工智能可读性。</p>";
  const html = `<html lang="zh"><head><title>测试</title></head><body><main>${para.repeat(10)}</main></body></html>`;
  const p = parsePage({ url: "https://x.test/", finalUrl: "https://x.test/", status: 200, contentType: "text/html", html, headers: new Headers(), siteOrigin: "https://x.test" });
  assert.ok(p.wordCount >= 150, `wordCount ${p.wordCount}`);
});
