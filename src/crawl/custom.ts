/**
 * Custom extraction and source search (Screaming Frog's Custom Search / Extraction, Sitebulb's Content
 * Extraction). Each rule reads the page HTML (after JavaScript when the page was rendered) and gives one value per
 * page, shown as a column. - css: a CSS selector; take the text, the inner HTML, an attribute, the number of
 * matches, or whether any match. - regex: a regular expression over the HTML; take the first capture group (or the
 * match), the count, or whether it matches. - contains / notContains: plain text in the HTML (case-insensitive);
 * the count, or whether it is there. - xpath: an XPath subset (xpath.ts) over the same parsed page; take the text
 * (an attribute's value or a text node's data when the path selects those), the inner HTML, an attribute, the
 * number of matches, or whether any match. An expression outside the subset is a rule error with where and why,
 * never an empty column.
 */
import * as cheerio from "./vendor/cheerio.js";
import { evalXPath, parseXPath, stringValue, isElementNode, type DNode } from "./xpath.js";

export interface ExtractRule {
  name: string;
  kind: "css" | "regex" | "contains" | "notContains" | "xpath";
  expr: string;
  /**
   * Css and xpath: text | html | attr | count | exists; regex: value | count | exists; contains: count | exists.
   */
  take: "text" | "html" | "attr" | "count" | "exists" | "value";
  attr?: string;
}
export type ExtractValue = string | number | boolean;

const MAX_MATCHES = 20, MAX_CHARS = 1000;
const clip = (s: string) => (s.length > MAX_CHARS ? s.slice(0, MAX_CHARS) + "…" : s);

/** Problems with a rule before any page is read (bad selector or pattern), or "" when it is fine. */
export function ruleError(r: ExtractRule): string {
  if (!r.name.trim()) return "name";
  if (!r.expr.trim()) return "expr";
  try {
    if (r.kind === "regex") new RegExp(r.expr, "gi");
    if (r.kind === "css") cheerio.load("<p></p>")(r.expr);
    if (r.kind === "xpath") parseXPath(r.expr);
    if ((r.kind === "css" || r.kind === "xpath") && r.take === "attr" && !r.attr?.trim()) return "attr";
  } catch (e) { return (e as Error).message.slice(0, 200) || "expr"; }
  return "";
}

export function extract(html: string, rules: ExtractRule[]): Record<string, ExtractValue> {
  const out: Record<string, ExtractValue> = {};
  if (!rules.length) return out;
  let $: cheerio.CheerioAPI | null = null;
  const lower = rules.some((r) => r.kind === "contains" || r.kind === "notContains") ? html.toLowerCase() : "";
  for (const r of rules) {
    if (ruleError(r)) continue;
    try {
      if (r.kind === "css") {
        $ = $ ?? cheerio.load(html);
        const els = $(r.expr);
        if (r.take === "count") out[r.name] = els.length;
        else if (r.take === "exists") out[r.name] = els.length > 0;
        else {
          const vals: string[] = [];
          els.slice(0, MAX_MATCHES).each((_, el) => {
            const v = r.take === "html" ? $!(el).html() ?? "" : r.take === "attr" ? $!(el).attr(r.attr!.trim()) ?? "" : $!(el).text();
            const t = v.replace(/\s+/g, " ").trim();
            if (t) vals.push(t);
          });
          out[r.name] = clip(vals.join(" | "));
        }
      } else if (r.kind === "xpath") {
        $ = $ ?? cheerio.load(html);
        const nodes = evalXPath(parseXPath(r.expr), $.root()[0] as unknown as DNode);
        if (r.take === "count") out[r.name] = nodes.length;
        else if (r.take === "exists") out[r.name] = nodes.length > 0;
        else {
          const vals: string[] = [];
          for (const n of nodes.slice(0, MAX_MATCHES)) {
            const el = isElementNode(n) ? $!(n as never) : null;
            const v = r.take === "html" ? (el ? el.html() ?? "" : stringValue(n)) : r.take === "attr" ? (el ? el.attr(r.attr!.trim()) ?? "" : "") : stringValue(n);
            const t = v.replace(/\s+/g, " ").trim();
            if (t) vals.push(t);
          }
          out[r.name] = clip(vals.join(" | "));
        }
      } else if (r.kind === "regex") {
        const re = new RegExp(r.expr, "gi");
        if (r.take === "exists") out[r.name] = re.test(html);
        else {
          const vals: string[] = [];
          let n = 0;
          for (const m of html.matchAll(re)) { n++; if (vals.length < MAX_MATCHES) vals.push((m[1] ?? m[0]).replace(/\s+/g, " ").trim()); if (n > 100_000) break; }
          out[r.name] = r.take === "count" ? n : clip(vals.join(" | "));
        }
      } else {
        const needle = r.expr.toLowerCase();
        let n = 0, i = 0;
        while ((i = lower.indexOf(needle, i)) >= 0) { n++; i += needle.length; if (n > 100_000) break; }
        out[r.name] = r.take === "count" ? (r.kind === "notContains" ? (n ? 0 : 1) : n) : r.kind === "notContains" ? n === 0 : n > 0;
      }
    } catch { /* A rule that fails on one page leaves that page's value empty */ }
  }
  return out;
}
