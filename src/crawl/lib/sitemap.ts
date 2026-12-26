/**
 * Sitemap documents are crawler metadata, never customer-facing pages. This test is used at every crawl ingress
 * (sitemap index, HTML links, and a persisted queue) so a sitemap cannot become a result, graph node or corpus
 * content by accident.
 */
export function isSitemapResourceUrl(value: string): boolean {
  try {
    const url = new URL(value);
    const path = url.pathname.toLowerCase().replace(/\/+$/, "") || "/";
    const name = path.split("/").pop() || "";

    // Covers sitemap.xml, sitemap_index.xml, wp-sitemap.xml, sitemap-products-1.xml and compressed sitemap files.
    // /sitemap is included because several CMSs serve XML without a filename extension.
    return /^(?:(?:[a-z0-9]+[-_])?sitemap(?:index|[_-][a-z0-9_-]+|\d*)?\.xml(?:\.gz)?|sitemap)$/.test(name);
  } catch {
    const name = String(value).split(/[/?#]/).filter(Boolean).pop() || "";
    return /^(?:(?:[a-z0-9]+[-_])?sitemap(?:index|[_-][a-z0-9_-]+|\d*)?\.xml(?:\.gz)?|sitemap)$/i.test(name);
  }
}
