import type * as cheerio from "./vendor/cheerio.js";
import { closestWhere } from "./dom.js";

/**
 * Accessibility checks that the page's HTML answers by itself: no rendering, no styles, so they run on every
 * crawled page for nothing. What needs a rendered page — colour contrast, focus order, what JavaScript changes —
 * is not claimed here. Each finding is a count and up to five examples, each a short description of the element
 * (`<input type="email" name="q">`), enough to find it in the source.
 */

export type A11yFinding = { n: number; ex: string[] };
export interface A11y {
  /** Form fields without a name a screen reader can say: no <label>, aria-label, aria-labelledby or title. */
  unlabeled: A11yFinding;
  /** Links with no text, no image alt, no aria-label: read out as "link" and nothing else. */
  emptyLinks: A11yFinding;
  /** Buttons with no name, the same way. */
  emptyButtons: A11yFinding;
  /**
   * An id used more than once that a label, an ARIA attribute or an anchor points at: it reaches the first one
   * only. Repeated ids nothing refers to (inline SVG exports are full of them) are left alone, as WCAG 2.2 and axe
   * now do.
   */
  dupIds: A11yFinding;
  /** Tabindex above 0: the keyboard order no longer follows the page. */
  posTabindex: A11yFinding;
  /**
   * ARIA that does not hold: an unknown role, a role without its required attribute, a reference to a missing id.
   */
  aria: A11yFinding;
  /** Aria-hidden="true" around something focusable: the keyboard lands where the screen reader sees nothing. */
  hiddenFocus: A11yFinding;
}

const MAX_EX = 5;
const clean = (s: string | undefined | null) => (s ?? "").replace(/\s+/g, " ").trim();

// WAI-ARIA 1.2 roles, plus the DPub and Graphics roles browsers expose.
const ROLES = new Set(("alert alertdialog application article banner blockquote button caption cell checkbox code columnheader combobox complementary contentinfo definition deletion dialog directory document emphasis feed figure form generic grid gridcell group heading img insertion link list listbox listitem log main marquee math menu menubar menuitem menuitemcheckbox menuitemradio meter navigation none note option paragraph presentation progressbar radio radiogroup region row rowgroup rowheader scrollbar search searchbox separator slider spinbutton status strong subscript superscript switch tab table tablist tabpanel term textbox time timer toolbar tooltip tree treegrid treeitem " +
  "doc-abstract doc-acknowledgments doc-afterword doc-appendix doc-backlink doc-biblioentry doc-bibliography doc-biblioref doc-chapter doc-colophon doc-conclusion doc-cover doc-credit doc-credits doc-dedication doc-endnote doc-endnotes doc-epigraph doc-epilogue doc-errata doc-example doc-footnote doc-foreword doc-glossary doc-glossref doc-index doc-introduction doc-noteref doc-notice doc-pagebreak doc-pagelist doc-part doc-preface doc-prologue doc-pullquote doc-qna doc-subtitle doc-tip doc-toc graphics-document graphics-object graphics-symbol").split(" "));
/** Attributes a role cannot do without (the ones whose absence breaks what a screen reader says). */
const REQUIRED: Record<string, string[]> = {
  checkbox: ["aria-checked"], radio: ["aria-checked"], switch: ["aria-checked"], menuitemcheckbox: ["aria-checked"], menuitemradio: ["aria-checked"],
  slider: ["aria-valuenow"], scrollbar: ["aria-valuenow", "aria-controls"], combobox: ["aria-expanded"], heading: ["aria-level"],
};
const NATIVE_FOR: Record<string, (tag: string, type: string) => boolean> = {
  checkbox: (t, ty) => t === "input" && ty === "checkbox", radio: (t, ty) => t === "input" && ty === "radio",
  heading: (t) => /^h[1-6]$/.test(t), slider: (t, ty) => t === "input" && ty === "range",
};
const FOCUSABLE = "a[href], button, input:not([type=hidden]), select, textarea, [tabindex], [contenteditable=''], [contenteditable=true], iframe, summary";

type El = Parameters<cheerio.CheerioAPI>[0] & { tagName?: string; attribs?: Record<string, string> };

/** `<input type="email" name="q">`: the element as one finds it in the source, short. */
function describe(el: El): string {
  const tag = (el.tagName || "").toLowerCase(), a = el.attribs || {};
  const keep = ["id", "type", "name", "role", "href", "class", "aria-label", "tabindex"].filter((k) => a[k] !== undefined).map((k) => `${k}="${clean(a[k]).slice(0, k === "href" ? 60 : 30)}"`);
  return `<${tag}${keep.length ? " " + keep.slice(0, 3).join(" ") : ""}>`.slice(0, 120);
}

export function a11yOf($: cheerio.CheerioAPI): A11y {
  const out: A11y = { unlabeled: f(), emptyLinks: f(), emptyButtons: f(), dupIds: f(), posTabindex: f(), aria: f(), hiddenFocus: f() };
  function f(): A11yFinding { return { n: 0, ex: [] }; }
  const add = (k: keyof A11y, ex: string) => { out[k].n++; if (out[k].ex.length < MAX_EX && !out[k].ex.includes(ex)) out[k].ex.push(ex); };

  const ids = new Map<string, number>();
  $("[id]").each((_, el) => { const id = ($(el).attr("id") || "").trim(); if (id) ids.set(id, (ids.get(id) || 0) + 1); });
  const textOfIds = (list: string) => list.split(/\s+/).filter(Boolean).map((id) => clean($(`[id="${id.replace(/"/g, '\\"')}"]`).first().text())).join(" ");
  const inHidden = (el: El) => closestWhere(el, (n) => n.name === "template" || n.name === "noscript" || n.attribs?.["aria-hidden"] === "true" || n.attribs?.hidden !== undefined);
  /** The accessible name, the way a browser computes it for these cases. */
  const nameOf = (el: El): string => {
    const $el = $(el);
    const lab = clean($el.attr("aria-label")); if (lab) return lab;
    const by = $el.attr("aria-labelledby"); if (by) { const t = clean(textOfIds(by)); if (t) return t; }
    const text = clean($el.text()); if (text) return text;
    const img = $el.find("img[alt]").filter((_, i) => !!clean($(i).attr("alt"))).first(); if (img.length) return clean(img.attr("alt"));
    const svgTitle = clean($el.find("svg title").first().text()); if (svgTitle) return svgTitle;
    const labelled = $el.find("[aria-label]").first(); if (labelled.length) return clean(labelled.attr("aria-label"));
    return clean($el.attr("title"));
  };

  // Form fields and their labels.
  const labelFor = new Set<string>();
  $("label[for]").each((_, el) => { const v = ($(el).attr("for") || "").trim(); if (v && clean($(el).text())) labelFor.add(v); });
  $("input, select, textarea").each((_, el) => {
    const $el = $(el), type = ($el.attr("type") || "text").toLowerCase();
    if (["hidden", "submit", "button", "reset", "image"].includes(type) || inHidden(el as El) || $el.attr("disabled") !== undefined) return;
    const id = ($el.attr("id") || "").trim();
    const named = clean($el.attr("aria-label")) || ($el.attr("aria-labelledby") && clean(textOfIds($el.attr("aria-labelledby")!))) || clean($el.attr("title"))
      || (id && labelFor.has(id)) || clean($el.closest("label").text());
    if (!named) add("unlabeled", describe(el as El));
  });

  // Links and buttons that say nothing.
  $("a[href], [role=link]").each((_, el) => {
    if (inHidden(el as El)) return;
    if (!nameOf(el as El)) add("emptyLinks", describe(el as El));
  });
  $("button, [role=button], input[type=button], input[type=image]").each((_, el) => {
    if (inHidden(el as El)) return;
    const $el = $(el), tag = ((el as El).tagName || "").toLowerCase();
    const name = tag === "input" ? clean($el.attr("value")) || clean($el.attr("alt")) || clean($el.attr("aria-label")) || clean($el.attr("title")) : nameOf(el as El);
    if (!name) add("emptyButtons", describe(el as El));
  });

  // Ids used twice where something points at them.
  const referenced = new Set<string>();
  $("label[for]").each((_, el) => { const v = ($(el).attr("for") || "").trim(); if (v) referenced.add(v); });
  $("[aria-labelledby], [aria-describedby], [aria-controls], [aria-owns], [aria-activedescendant]").each((_, el) => {
    for (const a of ["aria-labelledby", "aria-describedby", "aria-controls", "aria-owns", "aria-activedescendant"]) for (const id of ($(el).attr(a) || "").split(/\s+/)) if (id) referenced.add(id);
  });
  $("a[href^=\"#\"]").each((_, el) => { const v = ($(el).attr("href") || "").slice(1); if (v) { try { referenced.add(decodeURIComponent(v)); } catch { referenced.add(v); } } });
  for (const [id, n] of ids) if (n > 1 && referenced.has(id)) add("dupIds", `#${id.slice(0, 60)} ×${n}`);

  // Keyboard order taken over.
  $("[tabindex]").each((_, el) => { const v = Number($(el).attr("tabindex")); if (Number.isFinite(v) && v > 0) add("posTabindex", describe(el as El)); });

  // ARIA that does not hold.
  $("[role]").each((_, el) => {
    const $el = $(el), tag = ((el as El).tagName || "").toLowerCase(), type = ($el.attr("type") || "").toLowerCase();
    const roles = ($el.attr("role") || "").trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (!roles.length) return;
    // The first known role is the one that counts; fallbacks after it are allowed.
    const role = roles.find((r) => ROLES.has(r));
    if (!role) { add("aria", `${describe(el as El)} — role "${roles[0]}"`); return; }
    if (NATIVE_FOR[role]?.(tag, type)) return;
    const missing = (REQUIRED[role] || []).filter((a) => $el.attr(a) === undefined);
    if (missing.length) add("aria", `${describe(el as El)} — ${missing.join(", ")}`);
  });
  $("[aria-labelledby], [aria-describedby], [aria-controls]").each((_, el) => {
    for (const attr of ["aria-labelledby", "aria-describedby", "aria-controls"]) {
      const v = $(el).attr(attr); if (!v) continue;
      // A closed menu or an unselected tab may name a panel that is drawn only when it opens (axe allows it too)
      if (attr === "aria-controls" && (/^false$/i.test($(el).attr("aria-expanded") || "") || /^false$/i.test($(el).attr("aria-selected") || ""))) continue;
      const gone = v.split(/\s+/).filter((id) => id && !ids.has(id));
      if (gone.length) add("aria", `${describe(el as El)} — ${attr}="${gone[0].slice(0, 30)}"`);
    }
  });

  // Focusable things inside aria-hidden. A closed menu, modal or suggestion list is usually hidden by CSS as well,
  // which the HTML cannot show: such containers are not counted, and a container counts once, not once per link
  // inside it (a first crawl counted 84 on every page of one site).
  const TOGGLED = /(hidden|collaps|closed|dropdown|drop-down|modal|popup|popover|overlay|offcanvas|drawer|menu|suggest|autocomplete|tooltip|sr-only|visually)/i;
  $("[aria-hidden=true]").each((_, el) => {
    const $el = $(el);
    const usable = (f: El) => $(f).attr("disabled") === undefined && !(Number($(f).attr("tabindex")) < 0);
    if ($el.is(FOCUSABLE)) { if (usable(el as El)) add("hiddenFocus", describe(el as El)); return; }
    if ($el.attr("hidden") !== undefined || /displays*:s*none|visibilitys*:s*hidden/i.test($el.attr("style") || "") || TOGGLED.test(`${$el.attr("class") || ""} ${$el.attr("id") || ""}`)) return;
    const first = $el.find(FOCUSABLE).filter((_, x) => usable(x as El)).first();
    if (first.length) add("hiddenFocus", `${describe(el as El)} › ${describe(first[0] as El)}`);
  });
  return out;
}

/** "en", "uk-UA", "zh-Hant-TW": a plausible BCP 47 tag (not a registry lookup). */
export const validLang = (s: string) => /^[a-z]{2,3}(-[a-z0-9]{2,8})*$/i.test(s.trim());
