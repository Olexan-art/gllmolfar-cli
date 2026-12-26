import { test } from "node:test";
import assert from "node:assert/strict";
import { pageName, brandSegments, topicNames } from "../../src/topics/phrases.js";
import { analyze } from "../../src/topics/analyze.js";
import { normalize, rng } from "../../src/topics/vec.js";

// An invented forms site. Every title carries the template ("Printable Form") and the brand ("Formly").
const STATES = ["Ohio", "Utah", "Iowa", "Texas", "Maine", "Idaho", "Kansas", "Nevada"];
const STYLES = ["Classic", "Modern", "Ledger", "Slate"];
function formsSite() {
  const pages: Array<{ id: string; title: string; h1: string }> = [];
  const groups: number[][] = [];
  for (const kind of ["Boat", "Kayak", "Canoe"]) {
    const g: number[] = [];
    for (const st of STATES) for (const sty of STYLES) {
      g.push(pages.length);
      pages.push({ id: `https://formly.test/${kind.toLowerCase()}/${st}/${sty}`, title: `${st} ${kind} Hire Contract — ${sty} — Printable Form | Formly`, h1: `${st} ${kind} Hire Contract` });
    }
    groups.push(g);
  }
  const glossary: number[] = [];
  for (const term of ["ability", "absence", "accrual", "addendum", "affidavit", "agent", "annex", "appeal", "arbiter", "assign", "audit", "award"]) {
    glossary.push(pages.length);
    pages.push({ id: `https://formly.test/glossary/${term}`, title: `${term}: Rental Law Terms Explained | Tenant Handbook`, h1: term });
  }
  groups.push(glossary);
  return { pages, groups };
}

test("a topic is named by the phrase its titles share, not by the site's template words (0.9.116)", () => {
  const { pages, groups } = formsSite();
  const names = topicNames(pages, groups, groups.map((g) => g[0]!));
  assert.deepEqual(names.slice(0, 3).map((n) => n.label), ["Boat Hire Contract", "Kayak Hire Contract", "Canoe Hire Contract"]);
  assert.ok(names.every((n) => !/printable|formly/i.test(n.label)), names.map((n) => n.label).join(" | "));
  assert.equal(names[3]!.label, "Rental Law Terms Explained", "a glossary is named by what its pages share, in the titles' own spelling");
  assert.ok(names.every((n) => n.fit === 1), "every page of each topic carries its name");
});

test("the brand segment never names anything; a page's own name leaves it out", () => {
  const { pages } = formsSite();
  const brand = brandSegments(pages);
  assert.ok(brand.has("formly"), [...brand].join(","));
  assert.equal(pageName({ title: "Pricing | Formly", h1: "Formly: Plans and pricing" }, brand), "Plans and pricing");
  assert.equal(pageName({ title: "Shipping rates | Formly", h1: "" }, brand), "Shipping rates");
});

test("the check: a name that covers few of its pages gives way, and the fit is reported", () => {
  // A mixed blog section: no phrase is on a third of its pages. Its central page is an article ("Make the text
  // bigger for reading"), which would name one page, so its two best phrases name it, and the fit says how little
  // they cover.
  const titles = ["Print a booklet at home", "Make the text bigger for reading", "Pick a font for a CV", "Fix blurry scans",
    "Save ink when you print", "Line spacing that reads well", "Margins for binding", "Colour or grey for handouts",
    "Paper sizes explained", "Bigger text on a phone", "Which font for a letter", "Scan to a searchable file"];
  const pages = titles.map((t, i) => ({ title: `${t} | Inkwell Blog`, h1: t, id: `https://inkwell.test/blog/${i}` }));
  const other = Array.from({ length: 12 }, (_, i) => ({ title: `Merge files online ${i} | Inkwell Blog`, h1: "Merge files", id: `https://inkwell.test/merge/${i}` }));
  const all = [...pages, ...other];
  const names = topicNames(all, [titles.map((_, i) => i), other.map((_, i) => i + titles.length)], [1, titles.length]);
  assert.equal(names[1]!.label, "Merge files");
  assert.ok(names[0]!.fit < 0.5, `fit ${names[0]!.fit}`);
  assert.ok(!/^Unnamed$/.test(names[0]!.label) && names[0]!.label.length > 0);
  assert.notEqual(names[0]!.from, "phrase");
});

test("names stay unique when two topics share their best phrase", () => {
  const mk = (t: string, i: number) => ({ title: `${t} | Rental Law Terms Explained`, h1: t, id: `https://x.test/${i}` });
  const a = ["bank", "bank account", "bank draft", "bank fee", "bank loan", "bank rate"].map(mk);
  const b = ["court", "court order", "court fee", "court date", "court clerk", "court costs"].map((t, i) => mk(t, i + 10));
  const names = topicNames([...a, ...b], [[0, 1, 2, 3, 4, 5], [6, 7, 8, 9, 10, 11]], [0, 6]);
  assert.equal(new Set(names.map((n) => n.label.toLowerCase())).size, 2, names.map((n) => n.label).join(" | "));
});

test("topics named alike whose centres are close are one topic (0.9.116)", () => {
  const r = rng(11), dim = 48;
  const rand = () => normalize(Float32Array.from({ length: dim }, () => r() - 0.5));
  const base = rand(), off = rand();
  const half = (w: number) => normalize(Float32Array.from(base, (x, d) => x + w * off[d]!));
  const centres = [half(0.3), half(-0.3), rand(), rand()];
  const pages: any[] = [];
  const title = (t: number, i: number) => (t < 2 ? `term${t}x${i}: Rental Law Terms Explained | Tenant Handbook` : t === 2 ? `Boat Hire Contract ${i}` : `Merge PDF files ${i}`);
  for (let t = 0; t < 4; t++) for (let i = 0; i < 24; i++) {
    pages.push({ id: `https://lex.test/${t}/${i}`, vec: normalize(Float32Array.from(centres[t]!, (x) => x + (r() - 0.5) * 0.12)), title: title(t, i), h1: "", inlinks: 1, linkScore: 1, indexable: true });
  }
  const a = analyze(pages, { layout: "none" });
  const glossary = a.clusters.filter((c) => /rental law terms/i.test(c.label));
  assert.equal(glossary.length, 1, a.clusters.map((c) => `${c.label} ${c.size}`).join(" | "));
  assert.equal(glossary[0]!.size, 48, a.clusters.map((c) => `${c.label} ${c.size}`).join(" | "));
  assert.ok(a.clusters.some((c) => c.label === "Boat Hire Contract"));
  assert.ok(a.clusters.every((c) => typeof c.nameFit === "number"));
});

// Second pass: mixed catalogue groups, awkward joins and two subjects in one topic.
const SUBJECTS = ["Notice of appeal against a parking fine", "Statutory declaration of residence", "Order for costs after discontinuance",
  "Certificate of a club's registration", "Summons to a witness in district court", "Affidavit of service by post",
  "Warrant of execution for a debt", "Consent to a change of name", "Request for a copy of a judgment", "Notice of change of solicitor",
  "Application to vary a maintenance order", "Declaration of a lost passport"];
function catalogue(hub: boolean) {
  const pages: Array<{ id: string; title: string; h1: string }> = [];
  const gov: number[] = [], other: number[] = [];
  if (hub) { gov.push(pages.length); pages.push({ id: "https://acme.test/gov-forms", title: "Government Forms Catalogue | Acme", h1: "Government Forms" }); }
  SUBJECTS.forEach((s, i) => { gov.push(pages.length); pages.push({ id: `https://acme.test/gov-forms/f-${i}`, title: `Form ${i + 1}.${i % 3} ${s} | Acme`, h1: `Form ${i + 1}.${i % 3} ${s}` }); });
  // Three more sections with a form on every page: "form" is the site's template word, not the catalogue's name.
  const more = ["Kayak Rental", "Canoe Tours", "Bike Hire"].map((what) => {
    const g: number[] = [];
    for (let i = 0; i < 8; i++) { g.push(pages.length); pages.push({ id: `https://acme.test/${what.split(" ")[0]!.toLowerCase()}/p-${i}`, title: `${what} booking form ${i} | Acme`, h1: `${what} booking form` }); }
    return g;
  });
  for (let i = 0; i < 12; i++) { other.push(pages.length); pages.push({ id: `https://acme.test/blog/post-${i}`, title: `Paddling Tips guide ${i} | Acme`, h1: "Paddling Tips guide" }); }
  return { pages, groups: [gov, ...more, other] };
}

test("a catalogue no phrase covers is named after its hub page, not a form number or a bare word", () => {
  const { pages, groups } = catalogue(true);
  const [gov] = topicNames(pages, groups, groups.map((g) => g[1]!));
  assert.equal(gov!.label, "Government Forms");
  assert.equal(gov!.from, "hub");
});

test("without a hub page, the topic's own URL folder names it in words", () => {
  const { pages, groups } = catalogue(false);
  const [gov] = topicNames(pages, groups, groups.map((g) => g[0]!));
  assert.equal(gov!.label, "GOV Forms");
  assert.equal(gov!.from, "folder");
  assert.ok(!/\d/.test(gov!.label));
});

test("names hold no numbers, versions, contractions or half sentences; two phrases are joined with &", () => {
  const pages = [
    ...Array.from({ length: 6 }, (_, i) => ({ id: `https://acme.test/r${i}`, title: `v1.${i}.0 What's new | Acme`, h1: `What's new in v1.${i}.0` })),
    // Four subjects of three pages each: no phrase covers the topic, the best two cover half of it.
    ...["Kayak Rental", "Canoe Tours", "Bike Hire", "Ferry Tickets"].flatMap((what, w) => Array.from({ length: 3 }, (_, i) =>
      ({ id: `https://acme.test/${w}x${i}`, title: `${what} ${i} | Acme`, h1: `${what}` }))),
  ];
  const groups = [[0, 1, 2, 3, 4, 5], [6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17]];
  const names = topicNames(pages, groups, [0, -1]);
  for (const n of names) assert.ok(!/\d|save a/i.test(n.label), n.label);
  assert.match(names[1]!.label, /^[\w ]+ & [\w ]+$/, "two whole phrases joined with &");
  assert.ok(names[1]!.fit >= 0.3 && names[1]!.fit < 1);
});

test("a topic of two subjects is split only when each half has a phrase of its own (0.9.116)", async () => {
  const { splitMixed } = await import("../../src/topics/analyze.js");
  const { nameIndex, templateStems } = await import("../../src/topics/phrases.js");
  const r = rng(5), dim = 32;
  const rand = () => normalize(Float32Array.from({ length: dim }, () => r() - 0.5));
  const base = rand(), off = rand();
  const half = (w: number) => normalize(Float32Array.from(base, (x, d) => x + w * off[d]!));
  const make = (titles: (i: number, side: number) => string) => {
    const pages: any[] = [];
    for (let side = 0; side < 2; side++) for (let i = 0; i < 20; i++) {
      pages.push({ id: `https://acme.test/${side}/${i}`, vec: normalize(Float32Array.from(half(side ? -0.4 : 0.4), (x) => x + (r() - 0.5) * 0.1)), title: titles(i, side), h1: "", inlinks: 1, linkScore: 1, indexable: true });
    }
    const members = pages.map((_, i) => i);
    const sum = new Float32Array(dim); for (const p of pages) for (let d = 0; d < dim; d++) sum[d] += p.vec[d];
    const ix = nameIndex(pages, [members]);
    return splitMixed(pages, pages.map((p) => p.vec), { members, centre: normalize(sum) }, "", ix, templateStems(ix, [members]));
  };
  const two = make((i, side) => (side ? `Canoe Tours at dawn ${i}` : `Kayak Rental prices ${i}`));
  assert.ok(two, "two subjects, two phrases: split");
  assert.deepEqual(two!.map((g) => g.members.length).sort(), [20, 20]);
  const WORDS = ["lantern", "orchard", "granite", "violet", "harbour", "meadow", "copper", "willow", "falcon", "saffron", "thistle", "ember"];
  const scatter = make((i, side) => `${WORDS[(i + side * 5) % 12]} ${WORDS[(i * 7 + side) % 12]} notes ${i}`);
  assert.equal(scatter, null, "a scatter has no phrase per half: it stays one topic");
});
