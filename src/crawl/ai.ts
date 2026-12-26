/**
 * AI mode: who the AI crawlers are, what robots.txt lets each of them do, and llms.txt. robots.txt is read per RFC
 * 9309 here, not with the crawler's own reader: a group naming a bot replaces the `*` group for that bot (it does
 * not add to it), the longest matching rule wins, and on a tie Allow wins. That is how the bots themselves read
 * it, and it is what decides whether a site is in an assistant's answers.
 */

export type AiPurpose = "training" | "search" | "user";
export interface AiBot { id: string; token: string; owner: string; purpose: AiPurpose; ua: string | null }

/** User-Agent strings as the vendors publish them; `ua: null` for robots-only tokens that never fetch. */
export const AI_BOTS: AiBot[] = [
  { id: "gptbot", token: "GPTBot", owner: "OpenAI", purpose: "training", ua: "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; GPTBot/1.1; +https://openai.com/gptbot" },
  { id: "oai-searchbot", token: "OAI-SearchBot", owner: "OpenAI", purpose: "search", ua: "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; OAI-SearchBot/1.0; +https://openai.com/searchbot" },
  { id: "chatgpt-user", token: "ChatGPT-User", owner: "OpenAI", purpose: "user", ua: "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; ChatGPT-User/1.0; +https://openai.com/bot" },
  { id: "claudebot", token: "ClaudeBot", owner: "Anthropic", purpose: "training", ua: "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; ClaudeBot/1.0; +claudebot@anthropic.com)" },
  { id: "claude-searchbot", token: "Claude-SearchBot", owner: "Anthropic", purpose: "search", ua: "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; Claude-SearchBot/1.0; +https://www.anthropic.com)" },
  { id: "claude-user", token: "Claude-User", owner: "Anthropic", purpose: "user", ua: "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; Claude-User/1.0; +Claude-User@anthropic.com)" },
  { id: "perplexitybot", token: "PerplexityBot", owner: "Perplexity", purpose: "search", ua: "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; PerplexityBot/1.0; +https://perplexity.ai/perplexitybot)" },
  { id: "perplexity-user", token: "Perplexity-User", owner: "Perplexity", purpose: "user", ua: "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; Perplexity-User/1.0; +https://perplexity.ai/perplexity-user)" },
  { id: "google-extended", token: "Google-Extended", owner: "Google", purpose: "training", ua: null },
  { id: "applebot-extended", token: "Applebot-Extended", owner: "Apple", purpose: "training", ua: null },
  { id: "ccbot", token: "CCBot", owner: "Common Crawl", purpose: "training", ua: "CCBot/2.0 (https://commoncrawl.org/faq/)" },
  { id: "bytespider", token: "Bytespider", owner: "ByteDance", purpose: "training", ua: "Mozilla/5.0 (Linux; Android 5.0) AppleWebKit/537.36 (KHTML, like Gecko) Mobile Safari/537.36 (compatible; Bytespider; spider-feedback@bytedance.com)" },
  { id: "meta-externalagent", token: "meta-externalagent", owner: "Meta", purpose: "training", ua: "meta-externalagent/1.1 (+https://developers.facebook.com/docs/sharing/webmasters/crawler)" },
  { id: "amazonbot", token: "Amazonbot", owner: "Amazon", purpose: "search", ua: "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; Amazonbot/0.1; +https://developer.amazon.com/support/amazonbot)" },
];
/** The browser the AI fetches are compared with. */
export const BROWSER_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36";

interface Group { agents: string[]; rules: Array<{ allow: boolean; path: string; line: number }> }
function groups(text: string): Group[] {
  const out: Group[] = [];
  let cur: Group | null = null, inAgents = false;
  // A byte-order mark before the first line would hide the first group.
  text.replace(/^\uFEFF/, "").split(/\r?\n/).forEach((raw, i) => {
    const line = raw.split("#")[0].trim(); if (!line) return;
    const c = line.indexOf(":"); if (c < 0) return;
    const field = line.slice(0, c).trim().toLowerCase(), value = line.slice(c + 1).trim();
    if (field === "user-agent") { if (!inAgents || !cur) { cur = { agents: [], rules: [] }; out.push(cur); } cur.agents.push(value.toLowerCase()); inAgents = true; return; }
    if (field === "sitemap") return;
    inAgents = false;
    if (!cur) return;
    if ((field === "allow" || field === "disallow") && value) cur.rules.push({ allow: field === "allow", path: value, line: i + 1 });
  });
  return out;
}
function matches(rule: string, path: string): boolean {
  const anchored = rule.endsWith("$"), body = anchored ? rule.slice(0, -1) : rule;
  if (!body.includes("*") && !anchored) return path.startsWith(body);
  const re = body.split("*").map((x) => x.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*");
  try { return new RegExp("^" + re + (anchored ? "$" : "")).test(path); } catch { return path.startsWith(body.split("*")[0]); }
}
export interface RobotsDecision { allowed: boolean; rule: string | null; line: number | null; group: "own" | "*" | "none" }
/** What robots.txt says to one bot about one path (with query), per RFC 9309. */
export function robotsDecision(text: string, token: string, path: string): RobotsDecision {
  const gs = groups(text || "");
  const t = token.toLowerCase();
  // RFC 9309 §2.2.1: the product token is matched whole, ignoring case. A prefix match let a "Claude" group govern
  // ClaudeBot, Claude-SearchBot and Claude-User alike.
  let pick = gs.filter((g) => g.agents.includes(t));
  let group: RobotsDecision["group"] = "own";
  if (!pick.length) { pick = gs.filter((g) => g.agents.includes("*")); group = pick.length ? "*" : "none"; }
  let best: { allow: boolean; path: string; line: number } | null = null;
  for (const g of pick) for (const r of g.rules) {
    if (!matches(r.path, path)) continue;
    if (!best || r.path.length > best.path.length || (r.path.length === best.path.length && r.allow && !best.allow)) best = r;
  }
  return { allowed: !best || best.allow, rule: best ? `${best.allow ? "Allow" : "Disallow"}: ${best.path}` : null, line: best ? best.line : null, group };
}

export interface LlmsTxt { title: string; summary: string; sections: number; links: Array<{ title: string; url: string }> }
/** Llms.txt (llmstxt.org): an H1 title, a > summary, H2 sections, and markdown links. */
export function parseLlmsTxt(text: string, base: string): LlmsTxt {
  const lines = text.split(/\r?\n/);
  const title = (lines.find((l) => /^#\s+/.test(l)) || "").replace(/^#\s+/, "").trim();
  const summary = (lines.find((l) => /^>\s+/.test(l)) || "").replace(/^>\s+/, "").trim();
  const sections = lines.filter((l) => /^##\s+/.test(l)).length;
  const links: Array<{ title: string; url: string }> = [];
  for (const m of text.matchAll(/\[([^\]]*)\]\(([^)\s]+)\)/g)) { try { links.push({ title: m[1].trim(), url: new URL(m[2], base).href }); } catch { } }
  // Many files list bare URLs instead of Markdown links; those count too.
  const seen = new Set(links.map((l) => l.url));
  for (const m of text.replace(/\[[^\]]*\]\([^)]*\)/g, " ").matchAll(/https?:\/\/[^\s)<>"'`]+/g)) { const u = m[0].replace(/[.,;:!?]+$/, ""); if (!seen.has(u)) { seen.add(u); links.push({ title: "", url: u }); } }
  return { title, summary, sections, links };
}

/**
 * Where an llms.txt departs from the llmstxt.org format: an H1 with the site's name first, then an optional
 * blockquote summary, then optional text without headings, then H2 sections that are lists of Markdown links ("-
 * [name](url): notes"); a section named "Optional" holds what can be skipped and comes last. Codes on the wire:
 * noH1, h1NotFirst, manyH1, lateSummary (a > summary after the first section), otherHeading (H3 and below: the
 * format has no place for them), notList (a line inside a section that is not a list item), noLink (a list item
 * without a Markdown link), bareUrl (a list item with a bare address), emptySection, optionalNotLast, noSections,
 * noLinks. Each with the line it was seen on (1-based; 0 for the file). At most 40, with the total.
 */
export interface LlmsIssue { code: string; line: number }
export function lintLlmsTxt(text: string): { issues: LlmsIssue[]; total: number } {
  const out: LlmsIssue[] = [];
  const lines = text.replace(/^﻿/, "").split(/\r?\n/);
  const sections: Array<{ name: string; line: number; items: number }> = [];
  let inFence = false, firstContent = -1, h1s = 0, links = 0;
  lines.forEach((raw, i) => {
    const line = raw.trimEnd(), n = i + 1;
    if (/^\s*```/.test(line)) { inFence = !inFence; return; }
    if (inFence || !line.trim()) return;
    if (firstContent < 0) firstContent = n;
    const h = /^(#{1,6})\s+(.*)$/.exec(line);
    if (h) {
      const lvl = h[1].length;
      if (lvl === 1) { h1s++; if (h1s === 1 && firstContent !== n) out.push({ code: "h1NotFirst", line: n }); if (h1s > 1) out.push({ code: "manyH1", line: n }); }
      else if (lvl === 2) sections.push({ name: h[2].trim(), line: n, items: 0 });
      else out.push({ code: "otherHeading", line: n });
      return;
    }
    if (/^>\s?/.test(line)) { if (sections.length) out.push({ code: "lateSummary", line: n }); return; }
    const md = /\[[^\]]*\]\([^)\s]+\)/.test(line);
    if (md) links++;
    const cur = sections[sections.length - 1];
    if (!cur) return; // Text before the first section is free-form, headings aside
    const item = /^\s*[-*+]\s+/.test(line) || /^\s*\d+[.)]\s+/.test(line);
    if (!item) { if (!/^\s{2,}\S/.test(line)) out.push({ code: "notList", line: n }); return; }
    cur.items++;
    if (!md) out.push({ code: /https?:\/\//i.test(line) ? "bareUrl" : "noLink", line: n });
  });
  if (!h1s) out.push({ code: "noH1", line: 0 });
  for (const s of sections) if (!s.items) out.push({ code: "emptySection", line: s.line });
  const opt = sections.findIndex((s) => /^optional$/i.test(s.name));
  if (opt >= 0 && opt !== sections.length - 1) out.push({ code: "optionalNotLast", line: sections[opt].line });
  if (!sections.length) out.push({ code: "noSections", line: 0 });
  if (!links) out.push({ code: "noLinks", line: 0 });
  out.sort((a, b) => a.line - b.line);
  return { issues: out.slice(0, 40), total: out.length };
}

/** A section that opens by pointing back at something it does not contain cannot be quoted alone. */
export const DANGLING_START = /^(?:this|that|these|those|it|its|they|their|such|here|as (?:mentioned|noted|shown|described) (?:above|earlier|before)|see above|the (?:above|former|latter)|також|це|цей|ця|ці|воно|вони|як (?:зазначено|згадано) вище|esto|este|esta|estos|estas|ello|como se (?:mencionó|indicó)|cela|ceci|ce|cette|ces|il|elle|ils|comme (?:mentionné|indiqué)|to|ten|ta|te|tego|jak (?:wspomniano|wskazano))\b/i;

/**
 * What robots.txt says besides rules. Cloudflare can manage part of the file (its AI-crawler settings write a
 * block between "# BEGIN Cloudflare …" and "# END Cloudflare …" comments): those lines are changed in Cloudflare,
 * not in the file. And Content-Signal lines (contentsignals.org: search, ai-input, ai-train = yes / no) say what
 * the site allows the content to be used for, which robots rules cannot.
 */
export interface RobotsExtras { cloudflare: { from: number; to: number } | null; signals: Array<{ line: number; value: string }> }
export function robotsExtras(text: string): RobotsExtras {
  const lines = (text || "").replace(/^﻿/, "").split(/\r?\n/);
  let from = 0, to = 0;
  const signals: RobotsExtras["signals"] = [];
  lines.forEach((raw, i) => {
    const t = raw.trim();
    if (/^#\s*BEGIN\s+Cloudflare/i.test(t) && !from) from = i + 1;
    else if (/^#\s*END\s+Cloudflare/i.test(t) && from && !to) to = i + 1;
    const m = /^content-signal\s*:\s*(.+)$/i.exec(t.split("#")[0].trim());
    if (m) signals.push({ line: i + 1, value: m[1].trim() });
  });
  return { cloudflare: from ? { from, to: to || lines.length } : null, signals };
}

/** The two things the AI bot check says first, when they are true. */
export type ProbeCallout = { code: "user-refused" | "training-mixed"; bots: string[]; open?: string[] };
export function probeCallouts(
  matrix: Array<{ bot: string; cells: Array<{ allowed: boolean }> }>,
  results: Array<{ bot: string; robots: boolean; verdict: string }>,
): ProbeCallout[] {
  const out: ProbeCallout[] = [];
  const purpose = (id: string) => AI_BOTS.find((b) => b.id === id)?.purpose;
  // Allowed by robots.txt and refused by the server (an error or a bot check) on at least one sample page: a
  // person asking ChatGPT or Claude about the page gets nothing, though the site meant to let them in.
  const refused = [...new Set(results.filter((r) => r.robots && (r.verdict === "blocked" || r.verdict === "challenge") && purpose(r.bot) !== "training").map((r) => r.bot))];
  if (refused.length) out.push({ code: "user-refused", bots: refused });
  // Training closed for some bots and open for others at the start page: when it was meant to close training, it
  // does not.
  const training = matrix.filter((m) => purpose(m.bot) === "training" && m.cells.length);
  const closed = training.filter((m) => !m.cells[0].allowed).map((m) => m.bot), open = training.filter((m) => m.cells[0].allowed).map((m) => m.bot);
  if (closed.length && open.length) out.push({ code: "training-mixed", bots: closed, open });
  return out;
}
