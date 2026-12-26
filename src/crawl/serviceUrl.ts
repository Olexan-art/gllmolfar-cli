/**
 * Cloudflare's own addresses on a site. Everything under /cdn-cgi/ is answered by Cloudflare, not by the site: the
 * hidden-email link (/cdn-cgi/l/email-protection) says 404 to anyone who asks for it without a script, the bot
 * check and the trace page are no pages either. Nobody can fix them, so the crawler does not ask for them and a
 * crawl saved before does not count them. The image and media paths under /cdn-cgi/ are the site's own files and
 * stay.
 */
export function isCdnServiceUrl(url: string | null | undefined): boolean {
  if (!url || !/\/cdn-cgi\//i.test(url)) return false;
  let path: string;
  try { path = new URL(url).pathname; } catch { path = String(url).split(/[?#]/)[0]; }
  return /^\/cdn-cgi\/(?!(?:image|imagedelivery|media)\/)/i.test(path);
}
