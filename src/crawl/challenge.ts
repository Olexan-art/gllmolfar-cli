/**
 * Pages that answer 200 (or 403/429/503) with a CAPTCHA or a bot check instead of content. Such a page has nothing
 * to analyse: its title is "Just a moment...", its text is a sentence about robots, and every page of a blocked
 * site looks the same. Left alone it shows up as hundreds of duplicate titles and thin pages, and its vector
 * pollutes topics. So it is marked, kept out of content checks and embeddings, and reported as one problem. Two
 * kinds of evidence: - a vendor's own challenge page (Cloudflare, DataDome, PerimeterX/HUMAN, Imperva, AWS WAF,
 * Akamai, Sucuri): unmistakable markers, trusted at any length; - a CAPTCHA widget (reCAPTCHA, hCaptcha,
 * Turnstile) or a "verify you are human" sentence: trusted only on a page with little text, because real pages
 * carry reCAPTCHA on forms.
 */
export interface Challenge { kind: "captcha" | "challenge" | "blocked"; vendor: string }

const THIN_WORDS = 150;

// Only markers that appear on the block page itself. Several vendors also inject scripts into normal pages
// (Cloudflare's /cdn-cgi/challenge-platform/scripts/jsd, PerimeterX's sensor, Imperva's _Incapsula_Resource, the
// AWS WAF SDK), so those are not evidence on their own.
const VENDOR: Array<[RegExp, Challenge]> = [
  [/cf-chl-(?:bypass|widget|opt)|window\._cf_chl_opt|\/cdn-cgi\/challenge-platform\/h\/|<title>\s*just a moment\.\.\.\s*<\/title>/i, { kind: "challenge", vendor: "Cloudflare" }],
  [/<title>\s*attention required!\s*\|\s*cloudflare\s*<\/title>/i, { kind: "blocked", vendor: "Cloudflare" }],
  [/geo\.captcha-delivery\.com|ct\.captcha-delivery\.com|captcha-delivery\.com\/captcha/i, { kind: "captcha", vendor: "DataDome" }],
  [/id=["']px-captcha["']|_pxCaptcha|<title>\s*access to this page has been denied/i, { kind: "captcha", vendor: "PerimeterX" }],
  [/Incapsula incident ID|Request unsuccessful\. Incapsula/i, { kind: "blocked", vendor: "Imperva" }],
  [/errors\.edgesuite\.net|<title>\s*access denied\s*<\/title>[\s\S]{0,2000}Reference\s*#/i, { kind: "blocked", vendor: "Akamai" }],
  [/Sucuri WebSite Firewall - Access Denied|<title>\s*Sucuri WebSite Firewall/i, { kind: "blocked", vendor: "Sucuri" }],
  [/<title>\s*(?:ddos-guard|ddos protection by)/i, { kind: "challenge", vendor: "DDoS-Guard" }],
];
/** Vendor scripts that mean a challenge only on a page with almost no text. */
const VENDOR_THIN: Array<[RegExp, Challenge]> = [
  [/gokuProps|awsWafCookieDomainList|AwsWafIntegration\.(?:checkForceRefresh|getToken)/i, { kind: "challenge", vendor: "AWS WAF" }],
  [/_Incapsula_Resource/i, { kind: "challenge", vendor: "Imperva" }],
];
const WIDGET: Array<[RegExp, string]> = [
  [/google\.com\/recaptcha\/(?:api|enterprise)\.js|class=["'][^"']*\bg-recaptcha\b/i, "reCAPTCHA"],
  [/hcaptcha\.com\/1\/api\.js|class=["'][^"']*\bh-captcha\b/i, "hCaptcha"],
  [/challenges\.cloudflare\.com\/turnstile|class=["'][^"']*\bcf-turnstile\b/i, "Turnstile"],
];
const SENTENCE = /verify (?:that )?you(?:'re| are) (?:a )?human|are you a robot|i'?m not a robot|checking (?:if the site connection is secure|your browser)|unusual traffic from your (?:computer|network)|press (?:&|and) hold|complete the security check|enable javascript and cookies to continue|please solve (?:this|the) (?:captcha|puzzle)|підтвердіть, що ви не робот|potwierd[źz], że nie jeste[śs] robotem|vérifiez que vous (?:êtes|n'êtes pas)|demuestra que no eres un robot/i;

/**
 * A sign-in or payment page with a CAPTCHA in its form reads as a bot check - little text, few links - and each one was
 * told to the site's pace as a "too many requests", so a few of them slowed the whole crawl down. Such a widget
 * is the page's own unless most of the site answers with it: then it is a wall. A vendor's challenge page, a 403, 429 or
 * 503 and a redirect to a check address are a wall from the first one.
 */
const OWN_WIDGET = /^captcha:(?:reCAPTCHA|hCaptcha|Turnstile)$/;
const REFUSED = new Set([403, 429, 503]);
export class CheckWatch {
  private last: boolean[] = [];
  /** One per page, in the order they are read. True: the site itself is checking us. */
  wall(rec: { challenge?: string; status: number; redirectFinalStatus?: number }): boolean {
    const own = !!rec.challenge && OWN_WIDGET.test(rec.challenge) && !REFUSED.has(rec.redirectFinalStatus ?? rec.status);
    this.last.push(own); if (this.last.length > 20) this.last.shift();
    if (!rec.challenge) return false;
    if (!own) return true;
    const n = this.last.filter(Boolean).length;
    return n === this.last.length || (n >= 3 && n * 2 >= this.last.length);
  }
}

/** What blocks this page, or null. `words` is the visible word count of the parsed page. */
export function detectChallenge(html: string, headers: Headers | Record<string, string> | null, words: number): Challenge | null {
  const h = (k: string) => (!headers ? "" : headers instanceof Headers ? headers.get(k) ?? "" : (headers as Record<string, string>)[k] ?? "");
  if (/challenge/i.test(h("cf-mitigated"))) return { kind: "challenge", vendor: "Cloudflare" };
  if (h("x-datadome") && /captcha-delivery/i.test(html)) return { kind: "captcha", vendor: "DataDome" };
  const head = html.length > 400_000 ? html.slice(0, 200_000) + html.slice(-100_000) : html;
  for (const [re, c] of VENDOR) if (re.test(head)) return c;
  if (words >= THIN_WORDS) return null;
  // A short page with a site's navigation and a CAPTCHA on a form (a support or contact page) is a real page. A
  // wall has almost no links, or says what it is in its title.
  const links = (head.match(/<a\s[^>]*href=/gi) || []).length;
  const title = (head.match(/<title[^>]*>([^<]*)<\/title>/i) || [])[1] || "";
  const wallish = links < 8 || /captcha|robot|verif|human|security check|access denied|blocked|attention required|just a moment|un moment|перевірк|робот|zabezpiecze/i.test(title);
  if (!wallish) return null;
  for (const [re, c] of VENDOR_THIN) if (re.test(head)) return c;
  for (const [re, vendor] of WIDGET) if (re.test(head)) return { kind: "captcha", vendor };
  if (SENTENCE.test(head)) return { kind: "captcha", vendor: "" };
  return null;
}

/**
 * A redirect to a CAPTCHA. Some sites answer every page with 302 to a check page of their own (/showcaptcha?…,
 * /captcha, /sorry/index, /challenge…) rather than serving the check in place, so the page reads as an ordinary
 * redirect and the crawl walks on through hundreds of them. The address the redirect lands on says what it is.
 * Pure, so it is tested.
 */
const CAPTCHA_URL: Array<[RegExp, Challenge]> = [
  [/\/(?:show|check)?captcha(?:[/?.#]|$)|[?&](?:captcha|smartcaptcha)[=&]|smartcaptcha/i, { kind: "captcha", vendor: "" }],
  [/__cf_chl_|\/cdn-cgi\/challenge-platform\//i, { kind: "challenge", vendor: "Cloudflare" }],
  [/geo\.captcha-delivery\.com|captcha-delivery\.com/i, { kind: "captcha", vendor: "DataDome" }],
  [/validate\.perfdrive\.com|\/px-captcha/i, { kind: "captcha", vendor: "" }],
  [/^https?:\/\/(?:www\.)?google\.[a-z.]+\/sorry\//i, { kind: "captcha", vendor: "Google" }],
  [/\/(?:bot-?check|verify[-_]?human|are-you-human|human-?verification)(?:[/?.#]|$)/i, { kind: "challenge", vendor: "" }],
];
export function captchaUrl(url: string): Challenge | null {
  for (const [re, c] of CAPTCHA_URL) if (re.test(url)) return c;
  return null;
}
