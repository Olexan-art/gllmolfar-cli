# GLLmolfar CLI

<img alt="GLL MOLFAR in blue pixels" src="https://raw.githubusercontent.com/Olexan-art/gllmolfar-cli/main/docs/logo.gif">

**A free, open-source alternative to Screaming Frog for the command line: no 500-URL cap, no account, no Java.** It audits a site for technical SEO and AI search (GEO): what is broken or slow, which pages reach AI crawlers empty, where link weight goes, and which pages say the same thing.

[![ci](https://github.com/Olexan-art/gllmolfar-cli/actions/workflows/ci.yml/badge.svg)](https://github.com/Olexan-art/gllmolfar-cli/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/gllmolfar)](https://www.npmjs.com/package/gllmolfar)
[![license](https://img.shields.io/badge/license-Apache--2.0-blue)](https://github.com/Olexan-art/gllmolfar-cli/blob/main/LICENSE)
[![node](https://img.shields.io/badge/node-%E2%89%A5%2022.15-blue)](https://github.com/Olexan-art/gllmolfar-cli/blob/main/package.json)

English · [Українська](https://github.com/Olexan-art/gllmolfar-cli/blob/main/docs/README.uk.md)

```sh
npm i -g gllmolfar
gllmolfar
```

The first run asks what you need and installs only that.

**Why GLLmolfar CLI**

- **Installs in a second or two.** 3 packages, 0 vulnerabilities in `npm audit`; no Playwright, no browser to download, nothing to compile.
- **Local and private.** No account, no key, no telemetry. Crawls and page texts stay on your computer, unless you choose OpenRouter yourself.
- **Built for scale.** `--smart` samples sites of 100,000 pages and more; internal PageRank; topics by a small model on your own processor.
- **Works everywhere.** CI, a server over SSH (`--on`), any agent over MCP, and a [free Agent Skill](https://github.com/Olexan-art/gllmolfar-cli-skill).

**Ask your AI agent.** Run `gllmolfar connect` once, then ask Claude Code, Codex or Hermes:

- "Crawl example.com and tell me what to fix first."
- "Which sections are slowing the site down?"
- "Where does internal link weight go?"
- "Which pages say the same thing?"
- "I deployed the fixes. Prove they are gone."

> **Need more?** [GLLmolfar Desktop](https://www.getlooploop.com/gllmolfar) adds JavaScript rendering (SPAs), Google Search Console, a Change Board and deeper analytical models.
> It opens the same `.recpack` crawl file, so nothing has to be crawled twice.

<img alt="A crawl of 500 pages of getlooploop.com from start to finish: every pixel is a page, every block of columns is a section" src="https://raw.githubusercontent.com/Olexan-art/gllmolfar-cli/main/docs/crawl.gif">

It runs wherever there is a console and Node.js 22.15 or newer: Linux, Windows, macOS, a server without a screen.

## Use

```sh
gllmolfar crawl https://your-site.com    # read the site; Ctrl+C stops, the same command goes on
gllmolfar errors                         # what to fix first
gllmolfar errors slow --out slow.csv     # the pages of one check, as a file
gllmolfar errors --since last            # new, fixed and still there since the crawl before
gllmolfar sections                       # link weight, pages and speed by section
gllmolfar pagerank --top 20              # the pages with the most link weight
gllmolfar topics                         # what the site is about
gllmolfar twins                          # pages that say the same
gllmolfar topics --map                   # the topics as a map
gllmolfar embed --view site              # pages far from the subject of the site
gllmolfar embed --view headings          # titles that do not say what the page says
```

<img alt="gllmolfar errors: what is wrong, how many pages, where" src="https://raw.githubusercontent.com/Olexan-art/gllmolfar-cli/main/docs/errors.png">

<img alt="gllmolfar sections and gllmolfar pagerank: link weight, pages and speed by section, then the pages with the most link weight" src="https://raw.githubusercontent.com/Olexan-art/gllmolfar-cli/main/docs/reports.gif">

## The score

`gllmolfar errors` starts with one number from 0 to 100, and `errors --since last` shows how it moved: `Score: 76 -> 91 (+15)`. It is our own count, not Google's, and it is made only of the checks you see under it:

| Group | Takes at most | All of it when this share of pages is affected | Checks |
|---|---|---|---|
| critical | 35 | 20% | broken, captcha, js |
| speed | 20 | 50% | slow |
| content | 25 | 50% | notitle, sametitle, copies, noh1, twins |
| technical | 20 | 50% | insecure, orphans, thin, nodesc; redirects, closed and deep count half, they are often on purpose |

`redirects` counts the ones the site links to. A page that answers 410 was removed on purpose and is not broken; links that still lead to it are under `gone`, which takes nothing from the score.

A smaller share takes proportionally less, and a page counts once in a group. The score is never higher than the share of pages that could be read. `twins` counts only after `gllmolfar topics`.

When only a part of the site was read, it says `Score (sample)`. A smart scan reads more where the problems are, so its score is usually lower than the whole site would have. Compare a sample with a sample.

## Large sites: the smart scan

`gllmolfar crawl https://shop.example --smart` reads 1,500 pages (or `--max N`) instead of all of them. It sorts addresses into patterns (`/catalog/*`, `/tag/*`), notices which patterns have problems, reads more there (Thompson sampling plus some mathematics), and at the end says how many pages of each pattern are expected to have a problem, with a 90% range. When a sitemap lists more than 5,000 addresses, `crawl` asks which way you want.

## Topics on your own computer

`gllmolfar add embed` installs a small model once. It reads each page on the processor; the texts do not leave the computer. Pages that did not change since an earlier crawl are not read again. You choose the model, at the first run or later.

<img alt="gllmolfar add embed --model gemma: the model is downloaded and ready" src="https://raw.githubusercontent.com/Olexan-art/gllmolfar-cli/main/docs/embed-install.gif">

<img alt="gllmolfar topics: the model reads 500 pages of getlooploop.com and groups them by topic (sped up)" src="https://raw.githubusercontent.com/Olexan-art/gllmolfar-cli/main/docs/embed-topics.gif">

Three pictures come from the same vectors. Each one also gives its numbers with `--json`: 50 pages and their whole number, more with `--top N`, all of them with `--out FILE`.

- `gllmolfar topics --map`: every point is a page, every island a topic.
- `gllmolfar embed --view site`: how close each page is to the subject of the site. A page far from it is not always a mistake; look at the list and decide.
- `gllmolfar embed --view headings`: the title and the heading compared with the text under them, worst first. The first run reads the texts once more and takes a few minutes; after that the answer is kept.

<img alt="gllmolfar topics --map: pages of getlooploop.com gather into topics" src="https://raw.githubusercontent.com/Olexan-art/gllmolfar-cli/main/docs/topics-map.gif">

<img alt="gllmolfar embed --view site: pages of getlooploop.com by their distance from the subject of the site" src="https://raw.githubusercontent.com/Olexan-art/gllmolfar-cli/main/docs/view-site.gif">

<img alt="gllmolfar embed --view headings: titles compared with the text of the page" src="https://raw.githubusercontent.com/Olexan-art/gllmolfar-cli/main/docs/view-headings.gif">

| Model | Download | For whom |
|---|---|---|
| `gemma` EmbeddingGemma 300M | 330 MB | The default: the most exact in our tests |
| `harrier` Harrier 270M | 364 MB | Sometimes better for Ukrainian and Polish |
| `e5` E5 small | 135 MB | A small server: several times faster, a little less exact |

The runtime takes about 475 MB on disk beside the model.

```sh
gllmolfar models                  # what is installed, what is in use
gllmolfar models test             # compares them on your own site
gllmolfar models use e5           # change it; ollama:NAME and lmstudio:NAME work too
gllmolfar models remove harrier   # free the disk
gllmolfar update                  # is there a newer version of the program or a model
gllmolfar update --apply          # installs the newer program with npm
```

<img alt="gllmolfar models test: how often each model finds the right text, by language, and its speed" src="https://raw.githubusercontent.com/Olexan-art/gllmolfar-cli/main/docs/models.png">

The test takes headings from your newest crawl and counts how often a model finds the text that belongs to each, by language, and how fast it reads. It advises a change only when the difference is larger than luck.

For a server too weak for a model: `--use openrouter --model NAME` with your own key; then the texts do go to OpenRouter.

## AI agents and models

```sh
gllmolfar connect                 # gives the crawler to Claude Code, Codex or Hermes (MCP)
gllmolfar explain --use ollama    # a model reads the report and says what to fix first
```

Over MCP an agent can do what you do in the console: start a crawl, watch it, read errors, sections, link weight, topics, look-alike pages, titles that do not fit. It does not install, update or remove anything. `explain` sends the model the report (counts, sections, a few addresses), never the pages.

## A crawler on a server, you on a laptop

```sh
gllmolfar --on me@my-server crawl https://example.com   # starts there; close the window
gllmolfar --on me@my-server status                      # also pause, resume, stop, errors, topics
gllmolfar connect --on me@my-server                     # your agent here runs the crawler there
```

It is plain SSH: no port to open, no account, no new password. GLLmolfar must be installed on both computers.

## Scripts, cron, CI

```sh
0 3 * * 0  gllmolfar crawl https://example.com --quiet --out /var/seo/pages.csv
```
```yaml
- run: npx -y gllmolfar crawl $PREVIEW_URL --max 300 --fail-on broken
```

`--fail-on` takes the names of checks, with a limit when you need one: `broken,slow:5%,thin:20` means any broken page, more than 5% slow ones, more than 20 thin ones. `score:80` means a score lower than 80. A check that the crawl could not make (pages without links after a crawl with `--max`) does not pass: the code is `1`.

`--detach` leaves a crawl running in the background; `gllmolfar status` shows it.

Every command takes `--json`. Exit codes: `0` all is well, `2` found what `--fail-on` asked about, `1` the crawl failed, `130` stopped.

## One site, and its subdomains if you ask

A crawl reads the site you name and nothing else. A site cannot send it to another domain: such a redirect is noted, with its target, and the target page is not requested. If the site you named only leads elsewhere, the crawl stops and says where.

```sh
gllmolfar crawl https://example.com --subdomains    # blog.example.com and the others too
```

Each subdomain is read under its own robots.txt. Only robots.txt and sitemap files may be fetched from another host, when the site keeps them there; pages of other domains listed in them are not read.

## How it behaves on a site

It signs itself `GLLmolfar-CLI/0.3.1 (linux; user-initiated; +https://github.com/Olexan-art/gllmolfar-cli)`.

| Rule | What it does |
|---|---|
| robots.txt | Always obeyed, there is no switch. Rules for `gllmolfar` win over `*`. A closed site is not read, and you are told why |
| Crawl-delay | Kept |
| 429 and 503 | Pauses for as long as `Retry-After` says, then goes slower |
| A server that slows down | The pace drops, and comes back when the server does |
| Usual pace | Up to 5 pages a second, 4 at a time; `--slow` is one page at a time |
| CAPTCHA | Never passed around; marked as such. One in the site's own sign-in form does not slow the crawl, a site that answers most pages with one does |
| Addresses with parameters | When the first pages of a group name the address without parameters as their canonical, the rest of the group is left out, and you are told how many. Pages of a list are always read |

It does not run JavaScript: it reads the HTML the server sends. It does not work with sites in the .ru and .by domains.

## What is kept, and where

Crawls are files in `~/.local/share/gllmolfar` (Linux), `~/Library/Application Support/gllmolfar-cli` (macOS) or `%LOCALAPPDATA%\gllmolfar-cli` (Windows), packed by [recpack](https://github.com/Olexan-art/recpack). `gllmolfar crawls` lists them, `export 12 --out site.recpack` makes one file you can `import` on another computer, `remove 12` deletes one. Set `GLLMOLFAR_HOME` to keep them elsewhere.

There is no telemetry. The program talks to the site you name, to npm and Hugging Face when you add embeddings, to GitHub when you ask for `update` (and to npm with `--apply`), and to the model server you choose.

## Limits, said plainly

- A crawl is held in memory while it runs: plan about 1 GB for 100,000 pages, and use `--smart` for larger sites.
- A smart scan is a sample. Checks that need the whole site (pages without links, missing from the sitemap) are left out of it.
- `twins` was tuned for EmbeddingGemma. The other two models of the list are brought to its scale; with a model of your own server the percentages mean something a little different.

## Also from us

[GLLmolfar](https://www.getlooploop.com/gllmolfar) is the desktop program: the same crawler with a window, Search Console, a board of changes and reports. The two are separate, and this one does not need it.

Apache-2.0. Found a fault? [Tell us](https://github.com/Olexan-art/gllmolfar-cli/issues), with the output of the command under `--debug`.
