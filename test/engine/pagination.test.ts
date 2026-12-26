import { test } from "node:test";
import assert from "node:assert/strict";
import { isLaterPage } from "../../src/crawl/pagination.js";

test("later list pages are recognised; posts, products and first pages are not", () => {
  for (const u of ["https://e.com/blog?page=2", "https://e.com/blog/page/3/", "https://e.com/c?sort=new&paged=4", "https://e.com/pl/strona/2", "https://e.com/x?pg=12#top"]) assert.equal(isLaterPage(u), true, u);
  for (const u of ["https://e.com/blog?page=1", "https://e.com/blog/page/1/", "https://e.com/?p=123", "https://e.com/p/456", "https://e.com/list?offset=20", "https://e.com/page-2-of-guide", "https://e.com/x?pages=3"]) assert.equal(isLaterPage(u), false, u);
});
