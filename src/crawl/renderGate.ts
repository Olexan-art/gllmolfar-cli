/**
 * JavaScript rendering in "auto" mode, learnt per section of the site. "auto" renders every page whose served HTML
 * has fewer than renderBelowWords words. A render costs a browser page load, so the crawl ran at 2 pages a second
 * against a ceiling of 5. A section is the path's first segment, or its first two when the first is a language
 * code (/en/…, /pt-br/…). After LEARN renders in a section of which none gained, the section is no longer
 * rendered; one page in PROBE is still rendered, so a template that starts to depend on JavaScript is noticed
 * again. A render gains when it adds at least MIN_WORDS words and half again as many as were served, or MIN_LINKS
 * internal links the served HTML did not have. What was skipped is counted per section and reported in the crawl
 * summary: a page left unrendered is never silent.
 */
export const RENDER_LEARN = 8, RENDER_PROBE = 50, MIN_WORDS = 50, MIN_LINKS = 5;

const LOCALE = /^[a-z]{2}(-[a-z]{2,4})?$/i;
/** The section a URL belongs to: */
export function renderSection(url: string): string {
  let segs: string[];
  try { segs = new URL(url).pathname.split("/").filter(Boolean); } catch { return "/"; }
  if (!segs.length) return "/";
  return "/" + (LOCALE.test(segs[0]) && segs.length > 1 ? segs.slice(0, 2) : segs.slice(0, 1)).join("/").toLowerCase();
}

/** Did this render show something the served HTML did not? */
export function renderGained(rawWords: number, renderedWords: number, newLinks: number): boolean {
  const added = renderedWords - rawWords;
  return (added >= MIN_WORDS && renderedWords >= rawWords * 1.5) || newLinks >= MIN_LINKS;
}

type Section = { tried: number; gained: number; seenSinceOff: number; skipped: number };

export class RenderGate {
  private readonly sections = new Map<string, Section>();
  private sec(url: string): Section {
    const k = renderSection(url);
    let s = this.sections.get(k);
    if (!s) { s = { tried: 0, gained: 0, seenSinceOff: 0, skipped: 0 }; this.sections.set(k, s); }
    return s;
  }
  /** Should this page, which "auto" would render, be rendered? Counts it as skipped when not. */
  shouldRender(url: string): boolean {
    const s = this.sec(url);
    if (s.gained > 0 || s.tried < RENDER_LEARN) return true;
    if (++s.seenSinceOff >= RENDER_PROBE) { s.seenSinceOff = 0; return true; }
    s.skipped++;
    return false;
  }
  /** What a render of this page showed. */
  learn(url: string, gained: boolean): void {
    const s = this.sec(url);
    s.tried++;
    if (gained) s.gained++;
  }
  /** Sections where rendering was switched off, with the pages left unrendered there. */
  summary(): { section: string; rendered: number; skipped: number }[] {
    return [...this.sections].filter(([, s]) => s.skipped > 0).map(([section, s]) => ({ section, rendered: s.tried, skipped: s.skipped }))
      .sort((a, b) => b.skipped - a.skipped);
  }
  get skipped(): number { let n = 0; for (const s of this.sections.values()) n += s.skipped; return n; }
}
