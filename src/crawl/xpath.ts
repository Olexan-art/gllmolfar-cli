/**
 * What it does not support it refuses with a message (XPathError) when the rule is checked, never with a silent
 * empty result. Supported: Paths absolute /html/body/div, relative div/p (from the document), // anywhere
 * (//div//a, //@href),. (self),.. (parent) Node tests element names (case-insensitive, as HTML), *, @name, @*,
 * text(), node() Predicates [n] (1-based), [last()], [position() < 3] (= != < <= > >=), [@a], [@a='v'], [@a!='v'],
 * [contains(@a,'v')], [contains(text(),'v')], [contains(.,'v')], [starts-with(@a,'v')], [name], [name='v'],
 * [a/@href] (a relative path inside a predicate), [not(...)], ( ), and, or. Several predicates in a row:
 * //li[@class][2]. Literals 'single' or "double" quoted strings, whole or decimal numbers. Not supported (refused
 * with an error): axes written out (child::, ancestor::…), unions (|), arithmetic, variables, other functions
 * (count(), normalize-space(), translate()…), a function or literal as the whole expression. One difference from
 * XPath 1.0, on purpose: contains(), starts-with() and = over a path are true when ANY selected node's value
 * matches (XPath 1.0 takes the first node for the two functions). It changes nothing when the path selects one
 * node, and finds the match a person meant when it selects several.
 */
/** Cheerio's (domhandler's) nodes, as far as this file reads them; dom.ts does the same. */
export interface DNode { type: string; name?: string; attribs?: Record<string, string>; parent?: DNode | null; children?: DNode[]; data?: string }

export class XPathError extends Error {}

type Cmp = "=" | "!=" | "<" | "<=" | ">" | ">=";
export interface Step { desc: boolean; kind: "el" | "attr" | "text" | "node" | "self" | "parent"; name: string; preds: Expr[] }
export interface Path { abs: boolean; steps: Step[] }
type Expr =
  | { t: "or" | "and"; a: Expr; b: Expr }
  | { t: "not"; e: Expr }
  | { t: "num"; v: number }
  | { t: "last" }
  | { t: "pos"; op: Cmp; v: number }
  | { t: "fn"; fn: "contains" | "starts-with"; arg: Path; lit: string }
  | { t: "path"; path: Path; op?: "=" | "!="; lit?: string };

/** An attribute as a node: domhandler keeps attributes as a plain object on the element. */
interface AttrNode { attr: true; name: string; value: string; parent: DNode }
export type XNode = DNode | AttrNode;

// ---------- tokens ----------
type Tok = { k: "op"; v: string; at: number } | { k: "name"; v: string; at: number } | { k: "str"; v: string; at: number } | { k: "num"; v: number; at: number };

function tokenize(src: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) { i++; continue; }
    if (c === "'" || c === '"') {
      const j = src.indexOf(c, i + 1);
      if (j < 0) throw new XPathError(`XPath: a string that starts at ${i + 1} is not closed`);
      out.push({ k: "str", v: src.slice(i + 1, j), at: i }); i = j + 1; continue;
    }
    if (/[0-9]/.test(c) || (c === "." && /[0-9]/.test(src[i + 1] ?? ""))) {
      const m = /^[0-9]*\.?[0-9]+|^[0-9]+/.exec(src.slice(i))!;
      out.push({ k: "num", v: Number(m[0]), at: i }); i += m[0].length; continue;
    }
    const two = src.slice(i, i + 2);
    if (two === "//" || two === ".." || two === "!=" || two === "<=" || two === ">=" || two === "::") {
      if (two === "::") throw new XPathError(`XPath: axes written out (child::, ancestor::…) are not supported (at ${i + 1}); use /, //, @, .. instead`);
      out.push({ k: "op", v: two, at: i }); i += 2; continue;
    }
    if ("/[]()@,=<>.*|".includes(c)) {
      if (c === "|") throw new XPathError(`XPath: unions (|) are not supported (at ${i + 1}); use one rule per path`);
      out.push({ k: "op", v: c, at: i }); i++; continue;
    }
    const m = /^[A-Za-z_][\w.-]*(?::(?!:)[A-Za-z_][\w.-]*)?/.exec(src.slice(i));
    if (m) { out.push({ k: "name", v: m[0], at: i }); i += m[0].length; continue; }
    if (c === "$") throw new XPathError(`XPath: variables are not supported (at ${i + 1})`);
    if (c === "+" || c === "-") throw new XPathError(`XPath: arithmetic is not supported (at ${i + 1})`);
    throw new XPathError(`XPath: "${c}" at ${i + 1} is not supported`);
  }
  return out;
}

// ---------- parser ----------
class Parser {
  private i = 0;
  constructor(private readonly toks: Tok[], private readonly src: string) {}
  private peek(o = 0): Tok | undefined { return this.toks[this.i + o]; }
  private isOp(v: string, o = 0) { const t = this.peek(o); return !!t && t.k === "op" && t.v === v; }
  private where() { const t = this.peek(); return t ? `at ${t.at + 1} ("${this.src.slice(t.at, t.at + 12)}")` : "at the end"; }
  private fail(what: string): never { throw new XPathError(`XPath: ${what} ${this.where()}`); }
  private eat(v: string) { if (!this.isOp(v)) this.fail(`expected "${v}"`); this.i++; }

  parseTop(): Path {
    if (!this.toks.length) this.fail("an empty expression");
    const p = this.path(false);
    if (this.peek()) this.fail("unexpected");
    return p;
  }

  /** A location path. Inside a predicate a path starts from the context node. */
  private path(inPred: boolean): Path {
    let abs = false, desc = false;
    if (this.isOp("//")) { abs = true; desc = true; this.i++; }
    else if (this.isOp("/")) {
      abs = true; this.i++;
      if (!this.peek() || this.isOp("]") || this.isOp(")") || this.isOp(",")) return { abs, steps: [] };
    }
    if (abs && inPred) this.fail("an absolute path inside a predicate is not supported");
    const steps: Step[] = [this.step(desc)];
    for (;;) {
      if (this.isOp("//")) { this.i++; steps.push(this.step(true)); }
      else if (this.isOp("/")) { this.i++; steps.push(this.step(false)); }
      else break;
    }
    return { abs, steps };
  }

  private step(desc: boolean): Step {
    const t = this.peek();
    if (!t) this.fail("a step is missing");
    let s: Step;
    if (t.k === "op" && t.v === ".") { this.i++; s = { desc, kind: "self", name: "", preds: [] }; }
    else if (t.k === "op" && t.v === "..") { this.i++; s = { desc, kind: "parent", name: "", preds: [] }; }
    else if (t.k === "op" && t.v === "@") {
      this.i++;
      const n = this.peek();
      if (n && n.k === "op" && n.v === "*") { this.i++; s = { desc, kind: "attr", name: "*", preds: [] }; }
      else if (n && n.k === "name") { this.i++; s = { desc, kind: "attr", name: n.v.toLowerCase(), preds: [] }; }
      else this.fail("an attribute name is expected after @");
    } else if (t.k === "op" && t.v === "*") { this.i++; s = { desc, kind: "el", name: "*", preds: [] }; }
    else if (t.k === "name") {
      if (this.isOp("(", 1)) {
        if (t.v === "text" || t.v === "node") { this.i += 2; this.eat(")"); s = { desc, kind: t.v === "text" ? "text" : "node", name: "", preds: [] }; }
        else this.fail(`the function ${t.v}() is not supported here`);
      } else { this.i++; s = { desc, kind: "el", name: t.v.toLowerCase(), preds: [] }; }
    } else this.fail("a step is expected");
    while (this.isOp("[")) { this.i++; s.preds.push(this.or()); this.eat("]"); }
    return s;
  }

  private or(): Expr {
    let a = this.and();
    while (this.peek()?.k === "name" && this.peek()!.v === "or") { this.i++; a = { t: "or", a, b: this.and() }; }
    return a;
  }
  private and(): Expr {
    let a = this.unary();
    while (this.peek()?.k === "name" && this.peek()!.v === "and") { this.i++; a = { t: "and", a, b: this.unary() }; }
    return a;
  }
  private literal(): string {
    const t = this.peek();
    if (t && t.k === "str") { this.i++; return t.v; }
    if (t && t.k === "num") { this.i++; return String(t.v); }
    return this.fail("a quoted string is expected");
  }
  private unary(): Expr {
    const t = this.peek();
    if (!t) return this.fail("an expression is missing");
    if (t.k === "op" && t.v === "(") { this.i++; const e = this.or(); this.eat(")"); return e; }
    if (t.k === "num") {
      this.i++;
      if (!Number.isInteger(t.v) || t.v < 1) this.fail("a position is a whole number from 1");
      return { t: "num", v: t.v };
    }
    if (t.k === "str") return this.fail("a string alone is not a test; compare a path with it, as [@a='v']");
    if (t.k === "name" && this.isOp("(", 1)) {
      const fn = t.v;
      if (fn === "text" || fn === "node") return this.pathExpr();
      this.i += 2;
      if (fn === "last") { this.eat(")"); if (this.cmpNext()) this.fail("only [last()] is supported, not arithmetic or comparisons on it"); return { t: "last" }; }
      if (fn === "position") {
        this.eat(")");
        const op = this.cmpNext();
        if (!op) this.fail("position() needs a comparison, as [position() < 3]");
        this.i++;
        const n = this.peek();
        if (!n || n.k !== "num") return this.fail("position() is compared with a number");
        this.i++;
        return { t: "pos", op, v: n.v };
      }
      if (fn === "not") { const e = this.or(); this.eat(")"); return { t: "not", e }; }
      if (fn === "contains" || fn === "starts-with") {
        const arg = this.path(true);
        this.eat(",");
        const lit = this.literal();
        this.eat(")");
        return { t: "fn", fn, arg, lit };
      }
      return this.fail(`the function ${fn}() is not supported`);
    }
    return this.pathExpr();
  }
  private cmpNext(): Cmp | null {
    const t = this.peek();
    return t && t.k === "op" && ["=", "!=", "<", "<=", ">", ">="].includes(t.v) ? (t.v as Cmp) : null;
  }
  private pathExpr(): Expr {
    const path = this.path(true);
    const op = this.cmpNext();
    if (!op) return { t: "path", path };
    if (op !== "=" && op !== "!=") this.fail(`"${op}" compares numbers; only = and != are supported on a path`);
    this.i++;
    return { t: "path", path, op, lit: this.literal() };
  }
}

/** Parses an expression of the subset; throws XPathError with where and why when it is outside it. */
export function parseXPath(src: string): Path {
  return new Parser(tokenize(src), src).parseTop();
}

// ---------- evaluation ----------
const isEl = (n: XNode): n is DNode => !("attr" in n) && (n.type === "tag" || n.type === "script" || n.type === "style");
const kids = (n: XNode): DNode[] => ("attr" in n ? [] : n.children ?? []);

/** The node and everything under it, in document order (attributes are not in the tree). */
function selfAndBelow(n: XNode, out: XNode[]) {
  out.push(n);
  for (const c of kids(n)) selfAndBelow(c, out);
}

/** The XPath string value: an element's text, an attribute's value, a text node's data. */
export function stringValue(n: XNode): string {
  if ("attr" in n) return n.value;
  if (n.type === "text" || n.type === "comment") return n.data ?? "";
  let s = "";
  for (const c of kids(n)) if (c.type === "text") s += c.data ?? ""; else if (isEl(c)) s += stringValue(c);
  return s;
}

function stepFrom(ctx: XNode, s: Step): XNode[] {
  switch (s.kind) {
    case "self": return [ctx];
    case "parent": return ctx.parent ? [ctx.parent] : [];
    case "attr": {
      if (!isEl(ctx)) return [];
      return Object.entries(ctx.attribs ?? {}).filter(([k]) => s.name === "*" || k.toLowerCase() === s.name).map(([name, value]) => ({ attr: true as const, name, value, parent: ctx }));
    }
    case "text": return kids(ctx).filter((c) => c.type === "text");
    case "node": return kids(ctx).filter((c) => c.type !== "directive");
    case "el": return kids(ctx).filter((c) => isEl(c) && (s.name === "*" || (c.name ?? "").toLowerCase() === s.name));
  }
}

function test(e: Expr, n: XNode, pos: number, last: number): boolean {
  switch (e.t) {
    case "or": return test(e.a, n, pos, last) || test(e.b, n, pos, last);
    case "and": return test(e.a, n, pos, last) && test(e.b, n, pos, last);
    case "not": return !test(e.e, n, pos, last);
    case "num": return pos === e.v;
    case "last": return pos === last;
    case "pos": return e.op === "=" ? pos === e.v : e.op === "!=" ? pos !== e.v : e.op === "<" ? pos < e.v : e.op === "<=" ? pos <= e.v : e.op === ">" ? pos > e.v : pos >= e.v;
    case "fn": {
      const vals = run(e.arg, [n]).map(stringValue);
      return vals.some((v) => (e.fn === "contains" ? v.includes(e.lit) : v.startsWith(e.lit)));
    }
    case "path": {
      const got = run(e.path, [n]);
      if (!e.op) return got.length > 0;
      // As XPath: = is true when some node equals, != when some node differs; an absent attribute is neither.
      return e.op === "=" ? got.some((x) => stringValue(x) === e.lit) : got.some((x) => stringValue(x) !== e.lit);
    }
  }
}

function run(p: Path, ctx: XNode[], root?: XNode): XNode[] {
  let cur: XNode[] = p.abs && root ? [root] : ctx;
  for (const s of p.steps) {
    const next: XNode[] = [], seen = new Set<XNode>();
    // Attribute nodes are made on each visit: two visits of one element's attribute are one node.
    const seenAttr = new Map<DNode, Set<string>>();
    const from: XNode[] = [];
    if (s.desc) for (const c of cur) selfAndBelow(c, from); else from.push(...cur);
    for (const c of from) {
      let got = stepFrom(c, s);
      for (const pr of s.preds) { const last = got.length; got = got.filter((x, i) => test(pr, x, i + 1, last)); }
      for (const g of got) {
        if ("attr" in g) {
          let names = seenAttr.get(g.parent);
          if (!names) { names = new Set(); seenAttr.set(g.parent, names); }
          if (!names.has(g.name)) { names.add(g.name); next.push(g); }
        } else if (!seen.has(g)) { seen.add(g); next.push(g); }
      }
    }
    cur = next;
  }
  return cur;
}

/** Order of nodes in the document, for a result gathered from several contexts. */
function docOrder(root: XNode, nodes: XNode[]): XNode[] {
  if (nodes.length < 2) return nodes;
  const idx = new Map<XNode, number>();
  const all: XNode[] = [];
  selfAndBelow(root, all);
  all.forEach((n, i) => idx.set(n, i));
  const at = (n: XNode) => ("attr" in n ? (idx.get(n.parent) ?? 0) + 0.5 : idx.get(n) ?? 0);
  return nodes.map((n, i) => [n, i] as const).sort((a, b) => at(a[0]) - at(b[0]) || a[1] - b[1]).map((x) => x[0]);
}

/** Evaluates a parsed path against a document (cheerio's `$.root()[0]`); nodes in document order. */
export function evalXPath(path: Path, doc: DNode): XNode[] {
  return docOrder(doc, run(path, [doc], doc));
}

export const isAttrNode = (n: XNode): n is AttrNode => "attr" in n;
export const isElementNode = isEl;
