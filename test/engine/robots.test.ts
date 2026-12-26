import { test } from "node:test";
import assert from "node:assert/strict";
import { parseRobotsTxt } from "../../src/crawl/lib/robotsRules.js";

const SITE = "https://example.com";

test("a bot obeys its own group, not a longer name that starts with it", () => {
  const r = parseRobotsTxt("User-agent: Googlebot-Image\nDisallow: /\n\nUser-agent: *\nDisallow: /private\n", "Googlebot");
  assert.equal(r.isUrlAllowed(`${SITE}/`), true);
  assert.equal(r.isUrlAllowed(`${SITE}/private/x`), false);
});

test("a named group replaces *, it is not merged with it", () => {
  const r = parseRobotsTxt("User-agent: *\nDisallow: /\n\nUser-agent: Googlebot\nDisallow: /tmp\n", "Googlebot");
  assert.equal(r.isUrlAllowed(`${SITE}/blog`), true);
  assert.equal(r.isUrlAllowed(`${SITE}/tmp/a`), false);
});

test("without a named group the * group applies", () => {
  const r = parseRobotsTxt("User-agent: *\nDisallow: /admin\n", "GPTBot");
  assert.equal(r.isUrlAllowed(`${SITE}/admin`), false);
  assert.equal(r.isUrlAllowed(`${SITE}/`), true);
});

test("tokens compare case-insensitively and ignore a version", () => {
  const r = parseRobotsTxt("User-agent: GPTBot/1.1\nDisallow: /\n", "gptbot");
  assert.equal(r.isUrlAllowed(`${SITE}/`), false);
});

test("several groups naming the bot are combined", () => {
  const r = parseRobotsTxt("User-agent: ClaudeBot\nDisallow: /a\n\nUser-agent: ClaudeBot\nDisallow: /b\n", "ClaudeBot");
  assert.equal(r.isUrlAllowed(`${SITE}/a`), false);
  assert.equal(r.isUrlAllowed(`${SITE}/b`), false);
  assert.equal(r.isUrlAllowed(`${SITE}/c`), true);
});

test("rules see the query string", () => {
  const r = parseRobotsTxt("User-agent: *\nDisallow: /*?sort=\n");
  assert.equal(r.isUrlAllowed(`${SITE}/shop?sort=price`), false);
  assert.equal(r.isUrlAllowed(`${SITE}/shop`), true);
});

test("a shared block of agent lines applies to each of them", () => {
  const r = parseRobotsTxt("User-agent: bingbot\nUser-agent: Googlebot\nDisallow: /x\n", "Googlebot");
  assert.equal(r.isUrlAllowed(`${SITE}/x`), false);
});

test("robots.txt extras: the Cloudflare-managed block and Content-Signal lines", async () => {
  const { robotsExtras, probeCallouts } = await import("../../src/crawl/ai.js");
  const text = ["User-agent: *", "Allow: /", "# BEGIN Cloudflare Managed content", "Content-Signal: search=yes, ai-train=no", "User-agent: GPTBot", "Disallow: /", "# END Cloudflare Managed Content", ""].join("\n");
  const x = robotsExtras(text);
  assert.deepEqual(x.cloudflare, { from: 3, to: 7 });
  assert.deepEqual(x.signals, [{ line: 4, value: "search=yes, ai-train=no" }]);
  assert.deepEqual(robotsExtras("User-agent: *\nDisallow:\n"), { cloudflare: null, signals: [] });
  const calls = probeCallouts(
    [{ bot: "gptbot", cells: [{ allowed: false }] }, { bot: "claudebot", cells: [{ allowed: true }] }, { bot: "chatgpt-user", cells: [{ allowed: true }] }],
    [{ bot: "chatgpt-user", robots: true, verdict: "blocked" }, { bot: "claude-user", robots: true, verdict: "ok" }, { bot: "gptbot", robots: false, verdict: "robots" }],
  );
  assert.deepEqual(calls, [{ code: "user-refused", bots: ["chatgpt-user"] }, { code: "training-mixed", bots: ["gptbot"], open: ["claudebot"] }]);
});
