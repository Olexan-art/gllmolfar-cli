/**
 * Microdata and RDFa Lite, read into the same shape JSON-LD has ({"@context", "@type", "@id", property: value}),
 * so schema.ts checks them with the same required and recommended properties. Microdata (WHATWG HTML,
 * "Microdata"): an element with itemscope and no itemprop is a top-level item; its properties are the itemprop
 * elements under it, not going into nested items, plus the elements its itemref ids name. A value is a nested item
 * (itemscope), else meta → content; img, audio, video, source, track, embed, iframe → src; a, area, link → href;
 * object → data; data, meter → value; time → datetime (else its text); any other element → a content attribute
 * when it has one (common for prices), else its text. itemid is "@id"; several itemtype URLs give an array. RDFa
 * Lite (W3C RDFa Lite 1.1: vocab, typeof, property, resource, prefix): typeof starts an item; with property as
 * well, that item is the value of the property on the item around it, else it is a top-level item. A property
 * without typeof takes content, else resource, href or src, else datetime, else the text. vocab and prefix are
 * inherited; schema: is known without a prefix declaration, as RDFa's initial context has it. Names in the
 * schema.org vocabulary lose their https://schema.org/ prefix (Product, name), as JSON-LD writes them; names in
 * any other vocabulary keep their full IRI and so match no rule in schema.ts.
 */
import * as cheerio from "./vendor/cheerio.js";

export type Item = Record<string, unknown>;
export interface MarkupBlock { src: "microdata" | "rdfa"; json: string }

/**
 * At most this many top-level items per source, and this many characters of JSON in all (as page.ts caps JSON-LD).
 */
export const MAX_ITEMS = 50;
export const MAX_MARKUP_CHARS = 60_000;
const MAX_DEPTH = 12;
const SCHEMA = /^https?:\/\/(www\.)?schema\.org\//i;

type El = { type: string; name?: string; attribs?: Record<string, string>; children?: El[]; parent?: El | null; data?: string };
const isEl = (n: El) => n.type === "tag" || n.type === "script" || n.type === "style";
const attr = (e: El, k: string): string | undefined => e.attribs?.[k];
const textOf = (e: El): string => {
  let s = "";
  const walk = (n: El) => { if (n.type === "text") s += n.data ?? ""; else if (isEl(n) && n.name !== "script" && n.name !== "style") for (const c of n.children ?? []) walk(c); };
  walk(e);
  return s.replace(/\s+/g, " ").trim();
};
const abs = (v: string | undefined, base: string): string => { const t = (v ?? "").trim(); if (!t) return ""; try { return new URL(t, base).href; } catch { return t; } };
const short = (iri: string) => iri.replace(SCHEMA, "");
const words = (v: string | undefined) => (v ?? "").trim().split(/\s+/).filter(Boolean);
function add(item: Item, key: string, value: unknown) {
  if (!key) return;
  const cur = item[key];
  if (cur === undefined) item[key] = value;
  else if (Array.isArray(cur)) cur.push(value);
  else item[key] = [cur, value];
}

// ---------- microdata ----------
function mdValue(e: El, base: string): string {
  const n = (e.name ?? "").toLowerCase();
  if (n === "meta") return attr(e, "content") ?? "";
  if (["audio", "embed", "iframe", "img", "source", "track", "video"].includes(n)) return abs(attr(e, "src"), base);
  if (["a", "area", "link"].includes(n)) return abs(attr(e, "href"), base);
  if (n === "object") return abs(attr(e, "data"), base);
  if (n === "data" || n === "meter") return attr(e, "value") ?? "";
  if (n === "time") return attr(e, "datetime") ?? textOf(e);
  return attr(e, "content") ?? textOf(e);
}

function mdItem(root: El, base: string, byId: Map<string, El>, path: Set<El>, depth: number): Item {
  const item: Item = {};
  const types = words(attr(root, "itemtype"));
  if (types.length) item["@type"] = types.length === 1 ? short(types[0]) : types.map(short);
  const id = attr(root, "itemid"); if (id) item["@id"] = abs(id, base);
  if (depth > MAX_DEPTH) return item;
  path.add(root);
  const visit = (e: El) => {
    for (const c of e.children ?? []) {
      if (!isEl(c)) continue;
      const props = words(attr(c, "itemprop"));
      const scoped = attr(c, "itemscope") !== undefined;
      if (props.length) {
        const value = scoped ? (path.has(c) ? null : mdItem(c, base, byId, path, depth + 1)) : mdValue(c, base);
        if (value !== null) for (const p of props) add(item, short(p), value);
      }
      if (!scoped) visit(c);
    }
  };
  visit(root);
  for (const ref of words(attr(root, "itemref"))) {
    const e = byId.get(ref);
    if (!e || path.has(e)) continue;
    // An itemref'd element is a property itself when it has itemprop, and its subtree is searched as well.
    const props = words(attr(e, "itemprop"));
    if (props.length) { const v = attr(e, "itemscope") !== undefined ? mdItem(e, base, byId, path, depth + 1) : mdValue(e, base); for (const p of props) add(item, short(p), v); }
    if (attr(e, "itemscope") === undefined) visit(e);
  }
  path.delete(root);
  return item;
}

/** The page's top-level microdata items. */
export function microdataItems($: cheerio.CheerioAPI, base: string): Item[] {
  const top = $("[itemscope]").toArray().filter((e) => attr(e as unknown as El, "itemprop") === undefined).slice(0, MAX_ITEMS) as unknown as El[];
  if (!top.length) return [];
  const byId = new Map<string, El>();
  $("[id]").each((_, e) => { const id = (e as unknown as El).attribs!.id; if (!byId.has(id)) byId.set(id, e as unknown as El); });
  return top.map((e) => ({ "@context": "https://schema.org", ...mdItem(e, base, byId, new Set(), 0) }));
}

// ---------- RDFa Lite ----------
interface Ctx { vocab: string; prefixes: Map<string, string> }
function iri(term: string, ctx: Ctx): string {
  const i = term.indexOf(":");
  if (i > 0 && !term.startsWith("http")) {
    const p = term.slice(0, i).toLowerCase(), ns = ctx.prefixes.get(p) ?? (p === "schema" ? "https://schema.org/" : undefined);
    if (ns) return ns + term.slice(i + 1);
  }
  if (/^https?:\/\//i.test(term)) return term;
  return ctx.vocab ? ctx.vocab + term : term;
}
function rdfaValue(e: El, base: string): string {
  const c = attr(e, "content"); if (c !== undefined) return c;
  const r = attr(e, "resource") ?? attr(e, "href") ?? attr(e, "src"); if (r !== undefined) return abs(r, base);
  const dt = attr(e, "datetime"); if (dt !== undefined) return dt;
  return textOf(e);
}

/** The page's top-level RDFa (Lite) items. */
export function rdfaItems($: cheerio.CheerioAPI, base: string): Item[] {
  const root = $.root()[0] as unknown as El;
  const out: Item[] = [];
  const walk = (e: El, ctx: Ctx, subject: Item | null, depth: number) => {
    for (const c of e.children ?? []) {
      if (!isEl(c)) continue;
      let cx = ctx;
      const vocab = attr(c, "vocab"), prefix = attr(c, "prefix");
      if (vocab !== undefined || prefix !== undefined) {
        const prefixes = new Map(ctx.prefixes);
        const parts = words(prefix);
        for (let i = 0; i + 1 < parts.length; i += 2) if (parts[i].endsWith(":")) prefixes.set(parts[i].slice(0, -1).toLowerCase(), parts[i + 1]);
        cx = { vocab: vocab !== undefined ? vocab.trim() : ctx.vocab, prefixes };
      }
      const props = words(attr(c, "property")).map((p) => short(iri(p, cx)));
      const typeOf = attr(c, "typeof");
      if (typeOf !== undefined) {
        const item: Item = { "@context": "https://schema.org" };
        const types = words(typeOf).map((t) => short(iri(t, cx)));
        if (types.length) item["@type"] = types.length === 1 ? types[0] : types;
        const id = attr(c, "resource") ?? (props.length ? undefined : attr(c, "about"));
        if (id) item["@id"] = abs(id, base);
        if (props.length && subject) { delete item["@context"]; for (const p of props) add(subject, p, item); }
        else if (out.length < MAX_ITEMS) out.push(item);
        if (depth < MAX_DEPTH) walk(c, cx, item, depth + 1);
        continue;
      }
      if (props.length && subject) {
        const v = rdfaValue(c, base);
        for (const p of props) add(subject, p, v);
        // A property's own content attribute ends it; its text may still hold nested properties (rare in Lite).
      }
      walk(c, cx, subject, depth);
    }
  };
  walk(root, { vocab: "", prefixes: new Map() }, null, 0);
  return out;
}

/** Both sources as display blocks, each item one JSON text, within MAX_MARKUP_CHARS. */
export function markupBlocks(md: Item[], rdfa: Item[]): MarkupBlock[] {
  const out: MarkupBlock[] = [];
  let chars = 0;
  for (const [src, items] of [["microdata", md], ["rdfa", rdfa]] as const) for (const it of items) {
    const json = JSON.stringify(it);
    if (chars + json.length > MAX_MARKUP_CHARS) return out;
    chars += json.length;
    out.push({ src, json });
  }
  return out;
}

/** The type names of top-level items, as schemaTypesOf lists them. */
export function itemTypes(items: Item[]): string[] {
  const out: string[] = [];
  for (const it of items) { const t = it["@type"]; for (const x of Array.isArray(t) ? t : [t]) if (typeof x === "string") out.push(x.split("/").pop()!); }
  return out;
}
