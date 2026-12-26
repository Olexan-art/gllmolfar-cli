/**
 * Is an hreflang value one Google accepts? Language in ISO 639-1 (two letters), an optional script, an optional
 * region in ISO 3166-1 alpha-2 (or a UN M.49 number such as 419), joined by "-"; or "x-default". The codes are
 * checked against the runtime's own data (Intl), not a list kept here. Google ignores an annotation it cannot
 * read. "format" — not shaped like a language tag (an underscore, an empty part…) "language" — the language is not
 * a two-letter code the runtime knows ("ua", "eng") "region" — the region is not one the runtime knows "alias" — a
 * retired or informal region with a standard one ("en-UK" is "en-GB")
 */
export type LangCodeProblem = "" | "format" | "language" | "region" | "alias";

const names = (type: "language" | "region") => { try { return new Intl.DisplayNames(["en"], { type, fallback: "none" }); } catch { return null; } };
const LANG = names("language"), REGION = names("region");

export function hreflangProblem(value: string): LangCodeProblem {
  const v = value.trim();
  if (v.toLowerCase() === "x-default") return "";
  if (!/^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/.test(v)) return "format";
  const parts = v.split("-");
  const lang = parts[0].toLowerCase();
  if (lang.length !== 2 || (LANG && !LANG.of(lang))) return "language";
  const rest = parts.slice(1);
  if (rest[0] && /^[A-Za-z]{4}$/.test(rest[0])) rest.shift(); // A script, such as Hant
  const region = rest[0];
  if (region) {
    if (!/^([A-Za-z]{2}|\d{3})$/.test(region)) return "format";
    if (REGION && !REGION.of(region.toUpperCase())) return "region";
    try { const canon = Intl.getCanonicalLocales(v)[0]; if (!canon.toLowerCase().includes("-" + region.toLowerCase())) return "alias"; } catch { return "format"; }
  }
  return "";
}
