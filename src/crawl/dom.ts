/** These walk the tree directly. */
type Node = { type?: string; name?: string; attribs?: Record<string, string>; parent?: Node | null; children?: Node[] };

const isElement = (n: Node) => n.type === "tag" || n.type === "script" || n.type === "style";

/** The page's chrome, where a link is navigation rather than content. */
export const CHROME = new Set(["nav", "header", "footer", "aside"]);

/** True when the element itself or an ancestor passes the test (what closest(...).length did). */
export function closestWhere(el: unknown, test: (n: Node) => boolean): boolean {
  for (let n = el as Node | null | undefined; n; n = n.parent) if (isElement(n) && test(n)) return true;
  return false;
}

/** True when the element itself or an ancestor has one of these tag names. */
export function under(el: unknown, names: ReadonlySet<string>): boolean {
  return closestWhere(el, (n) => names.has(n.name!));
}

/** Where a link sits: the first of nav, header, footer, aside it is inside, in that order, or content. */
export function chromeOf(el: unknown): "nav" | "header" | "footer" | "aside" | "content" {
  let found = 0;
  for (let n = el as Node | null | undefined; n; n = n.parent) {
    if (!isElement(n)) continue;
    if (n.name === "nav") return "nav";
    if (n.name === "header") found |= 1; else if (n.name === "footer") found |= 2; else if (n.name === "aside") found |= 4;
  }
  return found & 1 ? "header" : found & 2 ? "footer" : found & 4 ? "aside" : "content";
}

/** The first descendant element with this tag name, in document order (find(name).first()). */
export function firstDescendant(el: unknown, name: string): Node | null {
  const stack = [...((el as Node).children ?? [])].reverse();
  while (stack.length) {
    const n = stack.pop()!;
    if (!isElement(n)) continue;
    if (n.name === name) return n;
    const kids = n.children ?? [];
    for (let i = kids.length - 1; i >= 0; i--) stack.push(kids[i]);
  }
  return null;
}
