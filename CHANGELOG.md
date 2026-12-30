# Changelog

## 0.3.1 (2026-12-30)

The score of a site may move after this update with nothing changed on the site: some of the rules below changed. `errors --since last` counts both crawls by the new rules.

- Redirects count only when the site links to them. One that is only listed in a sitemap, or that nothing leads to, is no longer counted
- A page that answers 410 was removed on purpose, so it is not a broken page, and `--fail-on 4xx` lets it pass. Links that still lead to such pages are a check of their own, `gone`, outside the score
- One page under many parameters (`/item?source=1`, `?source=2`…) is not read again and again. When the first pages of such a group name the address without parameters as their canonical, the rest are left out and that address is read instead. Pages of a list are always read. The end of the crawl, `errors` and `--json` say how many addresses were left out, by pattern
- Pages whose address ends in `/sitemap` are read. They were taken for sitemap files and skipped without a word
- A sign-in or payment form with a CAPTCHA no longer slows down the whole crawl. A site that answers most pages with a CAPTCHA still does
- In the saved crawl: an author named outside the main text counts as shown on the page, the menu of a closed button is not a broken reference, and repeated ids are found correctly

## 0.3.0 (2026-12-26)

- A score from 0 to 100 at the top of `gllmolfar errors`, with what took the rest, and in `--json` and over MCP. The README says how it is counted. For a part of a site it says `Score (sample)`
- `errors --since last` shows how the score moved. A check that only one of the two crawls has is left out of both numbers
- `--fail-on score:80` ends with code 2 when the score is lower than 80
- `gllmolfar update --apply` installs the newer version with npm. It does so only for a copy installed with `npm i -g`, and not while a crawl is running

## 0.2.2 (2026-12-26)

- Redirect loops, and chains of more than ten redirects, are broken pages now, with the pages that link to them. They were counted as usual redirects. A loop is left as soon as an address comes back
- `--fail-on broken` catches loops too; `4xx,5xx` does not, a loop answers with 3xx
- Over MCP an agent has the reports of the model: the topic map, pages far from the subject, titles that do not fit. It can ask the model to read a crawl, and crawl only a part of a site
- With `--json` the check `js` says why the pages are empty and what can open them
- `gllmolfar status` shows `embed --view headings` while it reads

## 0.2.1 (2026-12-26)

- A new check, `js`: pages that come empty from the server and get their text only when JavaScript runs. They were counted as thin pages and pages without H1 before, so `--fail-on thin` and `noh1` no longer count them; use `--fail-on js`
- `embed --view site`, `embed --view headings` and `topics --map` with `--json` give 50 pages and `pages_total`; `--top N` gives more, `--out FILE` saves them all
- `twins --json` obeys `--top` and tells `pairs_total`
- A saved crawl also keeps the words of links, the pictures and the accessibility checks of each page. The file is larger, about 6 KB a page

## 0.2.0 (2026-12-26)

- `gllmolfar embed --view site`: how close each page is to the subject of the site, and the pages far from it
- `gllmolfar embed --view headings`: the pages whose title and heading do not say what their text says, worst first
- `gllmolfar topics --map`: the topics as a map; every point is a page
- While the model reads, you see the page's own vector as pixels. In a pipe, with `--json` or `NO_COLOR` there are no pictures that move

## 0.1.5 (2026-12-26)

- The npm page shows the English README. The Ukrainian one is now `docs/README.uk.md`
- Links in the README work on npm too, and it shows recordings of a whole crawl, the reports and the topics
- The smart scan's 90% range is wider: in our simulations it now holds the true number 86 to 91 times in 100, before it was 81 to 87. It left out the chance in which of the unread pages are the bad ones

## 0.1.4 (2026-12-26)

- On npm: `npm i -g gllmolfar`. `gllmolfar update` and the hint for a server name this command too

## 0.1.3 (2026-12-26)

- The HTML parser and all it needs are now inside the package, in fixed versions: `npm audit` finds nothing, and the installation no longer warns about an old package
- A name is resolved once and the connection goes to the very address that was checked, so a site cannot lead the crawler into the local network by changing its answer in between
- The pixel logo greets you once after an installation or an update, and in `gllmolfar update`

## 0.1.2 (2026-12-26)

- A crawl never leaves the site you name. A redirect to another domain is noted and its target page is not requested; a site that only leads elsewhere ends the crawl with a sentence that says where
- `--also` is removed. `--subdomains` stays, and a redirect to a subdomain now obeys that subdomain's robots.txt

## 0.1.1 (2026-12-26)

- `--subdomains` and `--also DOMAIN`: read subdomains and other domains of the site, each under its own robots.txt. Redirects to other domains are named at the end; a site that moved is read at its new address
- `--fail-on` takes limits (`slow:5%`), refuses `twins`, and a check that could not be made no longer passes
- `--detach`: a crawl in the background. `--on` and the agent's `crawl_site` use it: they wait for pages or the reason there are none, and every crawl has its own log
- HTML is read on a thread of its own with a time limit, so a page made to hang the parser no longer stops the crawl
- A public site cannot lead the crawler into the local network by a domain name
- Models of Ollama, LM Studio and OpenRouter get the prompts they were taught, or the text alone. Pages read by them before are read once more
- A crawl with `--max` no longer calls pages orphans or missing from the sitemap when it had not seen the whole site
- An address with a port that does not answer is no longer swapped for another site on the same host
- Reports take less memory; damaged vector files are counted again; `explain` no longer loses a part of an answer

## 0.1.0 (2026-12-26)

First version: crawler, sitemap, smart scan, errors, sections, PageRank, topics and look-alike pages by local embeddings (three models to choose from and a test of them on your own site), `explain` by a model of your choice, an MCP server for agents, `--on user@server` over SSH.
