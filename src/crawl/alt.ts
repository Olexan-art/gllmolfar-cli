/**
 * Now: missing — no alt attribute at all: a screen reader reads the file name. A real problem, whatever the image.
 * empty — alt="" on an image nothing marks as decoration: shown as information, never weighed. decorative — alt=""
 * on an image that is aria-hidden, role="presentation"/"none", inside header/nav/footer (or their landmark roles),
 * or named as a logo or icon: exactly what alt="" is for. Not a finding. ok — the image has a text alternative.
 */
export type AltVerdict = "missing" | "empty" | "decorative" | "ok";

/** What the parser knows about one <img> besides its alt. */
export interface ImgContext {
  src: string;
  ariaHidden?: string | null;
  role?: string | null;
  className?: string | null;
  id?: string | null;
  /**
   * The image sits inside <header>, <nav> or <footer>, or an element with role banner / navigation / contentinfo.
   */
  inChrome?: boolean;
}

/**
 * Logo / icon / favicon / sprite as a word in the image path, class or id ("site-logo.svg", "icon-check",
 * "brandLogo").
 */
const LOGO_WORD = /(?:^|[^a-z])(?:logo|logos|logotype|icon|icons|favicon|sprite)(?:$|[^a-z])/i;
/** CamelCase only, so "silicon" is not an icon. */
const LOGO_CAMEL = /[a-z](?:Logo|Icon)(?:$|[^a-z])/;
const LOGO_ICON = { test: (s: string) => LOGO_WORD.test(s) || LOGO_CAMEL.test(s) };

/** The path, folders included: /icons/x.svg is an icon. */
function fileName(src: string): string {
  try { return decodeURIComponent(new URL(src).pathname); } catch { return src.split(/[?#]/)[0]!; }
}

/** The image is marked or placed as decoration, so alt="" on it is correct. */
export function isDecorativeImage(c: ImgContext): boolean {
  if ((c.ariaHidden ?? "").trim().toLowerCase() === "true") return true;
  const role = (c.role ?? "").trim().toLowerCase();
  if (role === "presentation" || role === "none") return true;
  if (c.inChrome) return true;
  return [fileName(c.src), c.className ?? "", c.id ?? ""].some((s) => LOGO_ICON.test(s));
}

/**
 * The verdict for one image as the crawl stored it: alt null = no attribute; decorative from isDecorativeImage.
 */
export function altVerdict(img: { alt: string | null; decorative?: boolean }): AltVerdict {
  if (img.alt === null || img.alt === undefined) return "missing";
  if (img.alt.trim() !== "") return "ok";
  return img.decorative ? "decorative" : "empty";
}

/** Per page: images with no alt attribute, and images with an empty alt that nothing marks as decoration. */
export function altCounts(images: ReadonlyArray<{ alt: string | null; decorative?: boolean }>): { missing: number; empty: number } {
  let missing = 0, empty = 0;
  for (const i of images) { const v = altVerdict(i); if (v === "missing") missing++; else if (v === "empty") empty++; }
  return { missing, empty };
}
