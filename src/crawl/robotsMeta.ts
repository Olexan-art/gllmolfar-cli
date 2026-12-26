/**
 * The directives that close a page to indexing ("none" is noindex and nofollow together), and to following its
 * links.
 */
const CLOSES = { noindex: ["noindex", "none"], nofollow: ["nofollow", "none"] } as const;
export type RobotsKind = keyof typeof CLOSES;

/** A robots meta's directive list carries the directive (exact tokens after splitting on commas). */
export function metaHas(content: string, kind: RobotsKind): boolean {
  const want: readonly string[] = CLOSES[kind];
  return content.toLowerCase().split(",").some((d) => want.includes(d.trim()));
}

/** A robots meta's directive list closes the page: noindex, or none (noindex and nofollow together). */
export function metaNoindex(content: string): boolean {
  return metaHas(content, "noindex");
}

/** Directives that carry a value after a colon, which must not be read as a crawler name. */
const XRT_VALUED = new Set(["max-snippet", "max-image-preview", "max-video-preview", "unavailable_after"]);

/**
 * Does an X-Robots-Tag header carry the directive for Google? Directives after a crawler name ("bingbot: noindex")
 * are that crawler's, and the name holds for the directives after it until the next name: that is how several such
 * headers read once joined by commas. Only unscoped directives and those for googlebot count here.
 */
export function xRobotsHas(header: string, kind: RobotsKind): boolean {
  const want: readonly string[] = CLOSES[kind];
  let scope = "";
  for (const part of header.toLowerCase().split(",")) {
    let d = part.trim();
    const m = /^([a-z0-9_*-]+)\s*:\s*(.*)$/.exec(d);
    if (m && !XRT_VALUED.has(m[1])) { scope = m[1]; d = m[2].trim(); }
    if ((scope === "" || scope === "googlebot") && want.includes(d)) return true;
  }
  return false;
}

/** Does an X-Robots-Tag header close the page to Google? */
export function xRobotsNoindex(header: string): boolean {
  return xRobotsHas(header, "noindex");
}

export function robotsDirective(r: { metaRobots?: string | null; xRobotsTag?: string | null }, kind: RobotsKind): boolean {
  return metaHas(r.metaRobots || "", kind) || xRobotsHas(r.xRobotsTag || "", kind);
}
