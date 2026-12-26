/**
 * Service pages — the privacy policy, the login screen, the HTML sitemap, the pricing table, the About page.
 * Content and E-E-A-T checks make no sense there: "no author" on the terms of service, "thin content" on a login
 * form, privacy and terms "cannibalising" each other. Title and H1 phrases are matched whole — "Privacy Policy |
 * Acme" is a privacy page, "How to write a privacy policy" is an article — in en, uk, es, fr and pl. Never
 * Russian.
 */
import { UTILITY_SEGMENTS } from "./lib/pageType.js";

export type ServiceClass = "legal" | "account" | "system" | "pricing" | "company";
export const SERVICE_CLASSES: ServiceClass[] = ["legal", "account", "system", "pricing", "company"];

/**
 * Which signal decided: the address, a search query in it, a password field, a page of links, the title or the H1.
 */
export type ServiceVia = "url" | "query" | "password" | "links" | "title" | "h1" | "";

export interface ServiceVerdict {
  /** "" for an ordinary page. */
  cls: ServiceClass | "";
  /**
   * What exactly: privacy, terms, login, cart, sitemap, search, notFound, pricing, about… ("" for an ordinary
   * page).
   */
  kind: string;
  via: ServiceVia;
  /** The segment, parameter or phrase that matched, for display. */
  hit: string;
}

export interface ServiceInput {
  url: string;
  title?: string | null;
  h1?: string | string[] | null;
  /** The HTML has an <input type="password">. */
  hasPassword?: boolean;
  /** Unique links on the page (internal and external) and its visible words, for "a page of links". */
  links?: number;
  words?: number;
}

const NONE: ServiceVerdict = { cls: "", kind: "", via: "", hit: "" };

// ---------- the address ----------
/* Segment → [class, kind, where]. "any": the segment classifies wherever it stands (/legal/x, /account/x); */
type Where = "any" | "leaf";
const SEG: Record<string, [ServiceClass, string, Where]> = {};
const put = (cls: ServiceClass, kind: string, where: Where, names: string[]) => { for (const n of names) SEG[n] = [cls, kind, where]; };
put("legal", "legal", "any", ["legal", "compliance"]);
put("legal", "privacy", "any", ["privacy", "privacy-policy", "privacy-notice", "privacy-statement", "politica-de-privacidad", "privacidad", "aviso-de-privacidad",
  "politique-de-confidentialite", "confidentialite", "polityka-prywatnosci", "prywatnosc", "конфіденційність", "політика-конфіденційності"]);
put("legal", "terms", "any", ["terms-of-service", "terms-of-use", "terms-and-conditions", "terms-conditions", "tos", "eula", "user-agreement", "terminos-y-condiciones",
  "condiciones-de-uso", "conditions-generales", "conditions-d-utilisation", "cgu", "cgv", "regulamin", "умови-використання", "публічна-оферта"]);
put("legal", "terms", "leaf", ["terms", "terminos", "condiciones", "conditions", "оферта", "warunki"]);
put("legal", "cookies", "any", ["cookie-policy", "cookies-policy", "politica-de-cookies", "politique-de-cookies", "polityka-cookies"]);
put("legal", "cookies", "leaf", ["cookie", "cookies", "cookie-settings"]);
put("legal", "gdpr", "any", ["gdpr", "rgpd", "rodo"]);
put("legal", "dmca", "any", ["dmca"]);
put("legal", "accessibility", "any", ["accessibility-statement", "declaracion-de-accesibilidad", "declaration-d-accessibilite", "deklaracja-dostepnosci"]);
put("legal", "accessibility", "leaf", ["accessibility", "accesibilidad", "accessibilite", "dostepnosc"]);
put("legal", "imprint", "any", ["imprint", "impressum", "legal-notice", "aviso-legal", "mentions-legales", "nota-prawna"]);
put("account", "account", "any", ["account", "accounts", "my-account", "myaccount", "mi-cuenta", "mon-compte", "moje-konto", "особистий-кабінет", "кабінет"]);
put("account", "dashboard", "leaf", ["dashboard", "admin", "wp-admin"]);
put("account", "cart", "any", ["cart", "basket", "carrito", "panier", "koszyk", "кошик"]);
put("account", "checkout", "any", ["checkout", "finalizar-compra", "zamowienie"]);
put("account", "login", "leaf", ["login", "log-in", "signin", "sign-in", "wp-login.php", "iniciar-sesion", "connexion", "logowanie", "вхід"]);
put("account", "signup", "leaf", ["signup", "sign-up", "register", "registration", "registro", "inscription", "rejestracja", "реєстрація"]);
put("account", "password", "leaf", ["forgot-password", "reset-password", "password-reset", "lost-password", "lostpassword"]);
put("account", "logout", "leaf", ["logout", "log-out", "signout", "sign-out"]);
put("system", "search", "any", ["search", "search-results"]);
put("system", "search", "leaf", ["buscar", "busqueda", "recherche", "szukaj", "wyszukiwanie", "пошук"]);
put("system", "sitemap", "leaf", ["sitemap", "site-map", "html-sitemap", "plan-du-site", "mapa-del-sitio", "mapa-strony", "карта-сайту"]);
put("system", "notFound", "leaf", ["404", "not-found", "page-not-found"]);
put("system", "status", "leaf", ["status"]);
put("pricing", "pricing", "any", ["pricing", "prices", "precios", "tarifs", "cennik", "тарифи", "ціни"]);
put("pricing", "pricing", "leaf", ["plans", "price", "planes", "tarifas", "ceny"]);
put("company", "about", "leaf", ["about", "about-us", "company", "our-story", "who-we-are", "sobre-nosotros", "quienes-somos", "acerca-de", "a-propos", "qui-sommes-nous", "o-nas", "про-нас"]);
put("company", "contact", "leaf", ["contact", "contact-us", "contacts", "contacto", "contactez-nous", "kontakt", "контакти"]);
put("company", "team", "leaf", ["team", "our-team", "leadership", "equipo", "equipe", "zespol", "команда"]);
put("company", "careers", "any", ["careers", "jobs", "carreras", "empleo", "carrieres", "recrutement", "kariera", "вакансії"]);

/** The index of a help centre is a service page; an article below it is content. */
const HELP = new Set(["help", "support", "help-center", "helpcenter", "help-centre", "support-center", "knowledge-base", "kb", "ayuda", "aide", "pomoc", "допомога", "підтримка"]);
/**
 * Folders whose pages are content: a service word below them is a topic (/blog/…/cookies, /features/dashboard).
 */
const CONTENT_FOLDERS = new Set(["blog", "news", "articles", "article", "guides", "guide", "docs", "documentation", "glossary", "academy", "resources", "learn",
  "features", "feature", "product", "products", "solutions", "use-cases", "templates", "integrations", "tutorials", "wiki", "recipes"]);
/** Query parameters that carry a site-search query. */
const SEARCH_PARAMS = ["q", "s", "query", "search", "search_query", "keyword", "keywords", "term"];

function segmentsOf(url: string): { segments: string[]; params: URLSearchParams | null } {
  try {
    const u = new URL(url);
    const segments = u.pathname.split("/").filter(Boolean).map((s) => { try { return decodeURIComponent(s).toLowerCase(); } catch { return s.toLowerCase(); } });
    return { segments, params: u.searchParams };
  } catch { return { segments: [], params: null }; }
}

function byUrl(segments: string[]): ServiceVerdict | null {
  for (let i = 0; i < segments.length; i++) {
    const s = segments[i], last = i === segments.length - 1;
    if (HELP.has(s)) { if (last) return { cls: "system", kind: "help", via: "url", hit: "/" + s }; return null; }
    if (CONTENT_FOLDERS.has(s) && !last) return null;
    const m = SEG[s];
    if (m && (m[2] === "any" || last)) {
      // The most specific word wins: /legal/privacy is privacy, not "legal".
      for (let j = segments.length - 1; j > i; j--) { const n = SEG[segments[j]]; if (n && n[0] === m[0] && (n[2] === "any" || j === segments.length - 1)) return { cls: n[0], kind: n[1], via: "url", hit: "/" + segments[j] }; }
      return { cls: m[0], kind: m[1], via: "url", hit: "/" + s };
    }
  }
  return null;
}
function underContent(segments: string[]): boolean {
  for (let i = 0; i < segments.length - 1; i++) {
    const s = segments[i];
    if (HELP.has(s) || CONTENT_FOLDERS.has(s)) return true;
    const m = SEG[s]; if (m && m[2] === "any") return false;
  }
  return false;
}

// ---------- the title and the H1 ----------
/*
 * Whole phrases only: a title is cut at its separators ("Privacy Policy | Acme" → "privacy policy", "acme") and
 * one part must be the phrase, so an article *about* a privacy policy is not one.
 */
const PHRASES: Array<[ServiceClass, string, RegExp]> = [
  ["legal", "privacy", /^(?:privacy(?: policy| notice| statement| center| centre)?|privacy (?:&|and) cookies?(?: policy)?|data protection(?: policy)?|política de privacidad|aviso de privacidad|política de protección de datos|politique de confidentialité|confidentialité|protection des données|polityka prywatności|prywatność|ochrona danych osobowych|політика конфіденційності|конфіденційність|політика приватності|захист персональних даних)$/],
  ["legal", "terms", /^(?:terms(?: of (?:service|use)| (?:and|&) conditions| conditions)?|user agreement|end user licen[cs]e agreement|eula|términos(?: y condiciones| de uso| del servicio)?|condiciones (?:de uso|generales)(?: de uso)?|conditions générales(?: d'utilisation| de vente)?|conditions d'utilisation|cgu|cgv|regulamin(?: serwisu| sklepu)?|warunki (?:korzystania|użytkowania)(?: z serwisu)?|умови (?:використання|користування|надання послуг)|угода користувача|публічна оферта|правила користування(?: сайтом)?)$/],
  ["legal", "cookies", /^(?:cookies? (?:policy|notice|settings|preferences)|política de cookies|politique (?:de|relative aux) cookies|gestion des cookies|polityka (?:plików )?cookies?|політика (?:щодо )?(?:використання )?(?:файлів )?cookies?)$/],
  ["legal", "gdpr", /^(?:gdpr|gdpr compliance|rgpd|rodo)$/],
  ["legal", "dmca", /^(?:dmca(?: policy| notice)?|copyright policy)$/],
  ["legal", "accessibility", /^(?:accessibility statement|declaración de accesibilidad|déclaration d'accessibilité|deklaracja dostępności|заява про доступність)$/],
  ["legal", "legal", /^(?:legal|legal information|legal cent(?:er|re)|información legal|informations légales|informacje prawne)$/],
  ["legal", "imprint", /^(?:imprint|impressum|legal notice|aviso legal|mentions légales|nota prawna|юридична інформація|правова інформація)$/],
  ["account", "login", /^(?:(?:log ?in|sign ?in|login|member login|customer login)(?: to .{1,40})?|(?:увійти|вхід)(?: (?:до|в|у) .{1,40})?|(?:iniciar sesión|inicia sesión|acceder)(?: (?:a|en) .{1,40})?|(?:connexion|se connecter|identification)(?: (?:à|a) .{1,40})?|(?:zaloguj(?: się)?|logowanie)(?: do .{1,40})?)$/],
  ["account", "signup", /^(?:(?:sign ?up|register|registration|create (?:an |your )?account)(?: (?:for|to|with|on) .{1,40})?|реєстрація|зареєструватися|створити (?:обліковий запис|акаунт)|regístrate|registrarse|registro|crear (?:una |tu )?cuenta|inscription|s'inscrire|créer (?:un|votre) compte|rejestracja|zarejestruj(?: się)?|załóż konto|utwórz konto)$/],
  ["account", "account", /^(?:my account|your account|account|account settings|мій (?:акаунт|обліковий запис|кабінет)|особистий кабінет|обліковий запис|mi cuenta|tu cuenta|mon compte|votre compte|espace client|moje konto|twoje konto|panel klienta)$/],
  ["account", "cart", /^(?:cart|shopping cart|your cart|basket|shopping basket|shopping bag|кошик|carrito|cesta|panier|mon panier|koszyk)$/],
  ["account", "checkout", /^(?:checkout|оформлення замовлення|finalizar compra|caisse|paiement|kasa|podsumowanie zamówienia)$/],
  ["account", "password", /^(?:forgot (?:your )?password\??|reset (?:your )?password|password reset|lost password|відновлення пароля|забули пароль\??|скинути пароль|¿?olvidaste (?:tu )?contraseña\??|restablecer (?:la |tu )?contraseña|mot de passe oublié ?\??|réinitialiser (?:le |votre )?mot de passe|nie pamiętasz hasła\??|resetuj hasło|odzyskiwanie hasła|przypomnij hasło)$/],
  ["account", "logout", /^(?:log ?out|sign ?out|logged out|вихід|вийти|cerrar sesión|déconnexion|wyloguj(?: się)?|wylogowano)$/],
  ["system", "search", /^(?:search|search results?(?: for .{1,80})?|results for .{1,80}|пошук|результати пошуку(?: .{1,80})?|buscar|resultados de (?:la )?búsqueda(?: .{1,80})?|recherche|résultats de (?:la )?recherche(?: .{1,80})?|szukaj|wyniki wyszukiwania(?: .{1,80})?)$/],
  ["system", "notFound", /^(?:404|404 error|error 404|page not found|404 page not found|not found|сторінку не знайдено|сторінка не знайдена|помилка 404|página no encontrada|page (?:non trouvée|introuvable)|erreur 404|nie znaleziono strony|strona nie (?:została )?znaleziona|błąd 404)$/],
  ["system", "status", /^(?:system status|service status|status|статус (?:системи|сервісу)|estado del (?:sistema|servicio)|état (?:du service|des services)|status (?:systemu|usług))$/],
  ["system", "help", /^(?:help ?cent(?:er|re)|support ?cent(?:er|re)|довідковий центр|центр допомоги|centro de ayuda|centre d'aide|centrum pomocy)$/],
  ["pricing", "pricing", /^(?:pricing|prices|plans|our plans|plans (?:&|and) pricing|pricing (?:&|and) plans|ціни|тарифи|ціни (?:і|та) тарифи|тарифні плани|precios|planes(?: y precios)?|tarifas|tarifs|prix|nos (?:offres|tarifs)|abonnements|cennik|ceny|plany(?: i ceny)?|pakiety(?: i ceny)?)$/],
  ["company", "about", /^(?:about|about us|who we are|our story|про нас|хто ми|sobre nosotros|quiénes somos|acerca de(?: nosotros)?|à propos(?: de nous)?|qui sommes-nous ?\??|o nas|kim jesteśmy)$/],
  ["company", "contact", /^(?:contact|contact us|contacts|get in touch|контакти|зв'язатися з нами|зв'яжіться з нами|contacto|contáctanos|contacta con nosotros|contactez-nous|nous contacter|kontakt|skontaktuj się(?: z nami)?)$/],
  ["company", "careers", /^(?:careers|jobs|join (?:us|our team)|work with us|вакансії|кар'єра|empleo|trabaja con nosotros|carreras|ofertas de empleo|carrières|recrutement|rejoignez-nous|emplois|kariera|praca|oferty pracy)$/],
  ["company", "team", /^(?:team|our team|meet the team|leadership|команда|наша команда|equipo|nuestro equipo|équipe|notre équipe|zespół|nasz zespół)$/],
];
const SITEMAP_PHRASE = /^(?:sitemap|site map|html sitemap|карта сайту|mapa del sitio|mapa web|plan du site|mapa (?:strony|witryny|serwisu))$/;

const clean = (s: string) => s.normalize("NFC").toLowerCase().replace(/[’‘`´]/g, "'").replace(/\s+/g, " ").trim();
/** A title in parts, cut at | – — · • »: and at a hyphen with spaces around it. */
function partsOf(s: string): string[] {
  return clean(s).split(/\s+[-–—|·•»]\s+|\s*[|–—·•»]\s*|:\s+/).map((x) => x.replace(/^[\s"'«“]+|[\s"'»”.!]+$/g, "")).filter(Boolean);
}
function byPhrase(parts: string[]): [ServiceClass, string, string] | null {
  for (const p of parts) for (const [cls, kind, re] of PHRASES) if (re.test(p)) return [cls, kind, p];
  return null;
}

function h1List(h1: ServiceInput["h1"]): string[] {
  return (Array.isArray(h1) ? h1 : h1 ? [h1] : []).filter((x) => typeof x === "string" && x.trim());
}

/** Which service class a page belongs to, and why; cls "" for an ordinary page. */
export function classifyService(input: ServiceInput): ServiceVerdict {
  const { segments, params } = segmentsOf(input.url);
  const titleParts = input.title ? partsOf(input.title) : [];
  const h1s = h1List(input.h1).map(clean);
  // 1. The address.
  const u = byUrl(segments);
  if (u) {
    // A generic /legal/ page takes its kind from its own title: /legal/x titled "Privacy Policy" is privacy.
    if (u.cls === "legal" && u.kind === "legal") { const t = byPhrase([...titleParts, ...h1s]); if (t && t[0] === "legal") return { ...u, kind: t[1] }; }
    return u;
  }
  // 2. A site search: a query parameter that carries one.
  if (params) for (const k of SEARCH_PARAMS) { const v = params.get(k); if (v && v.trim()) return { cls: "system", kind: "search", via: "query", hit: `?${k}=` }; }
  // 3. The page itself: a login form on a short page (not the home page, which often carries a login box).
  if (input.hasPassword && segments.length > 0 && (input.words ?? 0) < 500) return { cls: "account", kind: "login", via: "password", hit: "input[type=password]" };
  // A page of links named "sitemap".
  const links = input.links ?? 0, words = input.words ?? 0;
  const mapNamed = [...titleParts, ...h1s].find((p) => SITEMAP_PHRASE.test(p));
  if (mapNamed && links >= 20 && words <= links * 8) return { cls: "system", kind: "sitemap", via: "links", hit: mapNamed };
  // 4. The title, then the H1, phrase by phrase. Not on the home page: its title is the brand's.
  if (segments.length === 0 || underContent(segments)) return NONE;
  const t = byPhrase(titleParts);
  if (t) return { cls: t[0], kind: t[1], via: "title", hit: t[2] };
  const h = byPhrase(h1s);
  if (h) return { cls: h[0], kind: h[1], via: "h1", hit: h[2] };
  return NONE;
}

// ---------- which check skips which class ----------
/*
 * "class:kind" narrows to one kind. Technical checks are not here and never skip anything: status codes,
 * redirects, canonical, indexability, hreflang, speed, security, accessibility, JavaScript, URLs, images.
 */
const CONTENT: ServiceClass[] = ["legal", "account", "system"];
export const SERVICE_SKIPS: Record<string, string[]> = {
  // E-E-A-T: author and date mean nothing on a legal, account or system page; pricing and About keep trust.
  "ai.noAuthor": [...CONTENT, "pricing", "company"],
  "ai.noDate": [...CONTENT, "pricing", "company"],
  "ai.stale": [...CONTENT, "pricing"],
  "ai.claims": [...CONTENT, "pricing"],
  // Content: length, main-content share, structure, topics, cannibalization, citability.
  lowContent: CONTENT, "content.low": CONTENT,
  "ai.lowMain": CONTENT, "content.lowRatio": CONTENT,
  "ai.walls": CONTENT, "ai.dangling": CONTENT, "ai.noStructure": CONTENT,
  "h2.missing": CONTENT,
  noTopic: CONTENT, "content.noTopic": CONTENT,
  cannibal: CONTENT, "content.nearDup": CONTENT, "content.textDup": CONTENT,
  "report.cite": CONTENT, "report.questions": CONTENT,
  // Account pages do not belong in a sitemap; neither do search results or a 404 page.
  notInSitemap: ["account", "system:search", "system:notFound"], "sitemaps.notIn": ["account", "system:search", "system:notFound"],
  // Nobody needs a short click path to a login or a cart.
  deep: ["account"], "links.deep": ["account"], "links.oneInlink": ["account"],
  // A sitemap or a help index is a page of links by design.
  "links.manyOut": ["system"],
};

/** Whether check `key` leaves out a page of this verdict. */
export function serviceSkips(key: string, v: Pick<ServiceVerdict, "cls" | "kind"> | null | undefined): boolean {
  if (!v || !v.cls) return false;
  const list = SERVICE_SKIPS[key];
  if (!list) return false;
  return list.includes(v.cls) || list.includes(`${v.cls}:${v.kind}`);
}

/**
 * Account kinds that a search engine has no reason to index or list (a sign-up page may be a landing page, so it
 * is not one).
 */
export const PRIVATE_ACCOUNT_KINDS = ["login", "account", "dashboard", "cart", "checkout", "password", "logout"];

/**
 * The UTILITY_SEGMENTS of pageType.ts that are pages, each with its class here; a test holds the two lists
 * together so a word added there is not forgotten here.
 */
export const UTILITY_NOT_SERVICE = ["security", "wp-json", ".well-known"];
export function utilityCoverage(): { missing: string[] } {
  const missing = [...UTILITY_SEGMENTS].filter((s) => !UTILITY_NOT_SERVICE.includes(s) && !SEG[s] && !HELP.has(s));
  return { missing };
}
