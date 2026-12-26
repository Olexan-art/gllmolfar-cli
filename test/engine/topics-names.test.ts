import { test } from "node:test";
import assert from "node:assert/strict";
import { tokens } from "../../src/topics/names.js";

test("topic names skip the function words of es, fr, de, pl and uk, not only English", () => {
  assert.deepEqual(tokens("Glosario de marketing en la IA"), ["glosario", "marketing", "ia"]);
  assert.deepEqual(tokens("Le guide des données pour le SEO"), ["guide", "données", "seo"]);
  assert.deepEqual(tokens("Słownik marketingu dla AI"), ["słownik", "marketingu", "ai"]);
  assert.deepEqual(tokens("Аналітика для ШІ та пошуку"), ["аналітика", "ші", "пошуку"]);
});

test("the brand on every title never names a topic (0.9.45)", async () => {
  const { clusterTerms } = await import("../../src/topics/names.js");
  const docs = [
    ["examplesite", "a", "testing"], ["examplesite", "core", "vitals"], ["examplesite", "crawl", "budget"], ["examplesite", "chunking"],
    ["examplesite", "bert"], ["examplesite", "bigquery"], ["examplesite", "canonical"], ["examplesite", "hreflang"],
  ];
  const terms = clusterTerms(docs, [[0, 1, 2, 3, 4, 5], [6, 7]]);
  assert.ok(!terms[0].includes("examplesite"), terms[0].join(","));
  assert.ok(!terms[1].includes("examplesite"), terms[1].join(","));
});

test("names skip low-information words and two forms of one word", async () => {
  const { labelOf, nameTerms } = await import("../../src/topics/names.js");
  assert.equal(labelOf(["today", "seconds", "invoice", "template"]), "Invoice template");
  assert.equal(labelOf(["switch", "steps", "bank", "account"]), "Bank account");
  assert.equal(labelOf(["converter", "convert", "heic", "jpg"]), "Converter heic");
  assert.deepEqual(nameTerms(["sign", "signing", "signature", "pdf"]), ["sign", "signature", "pdf"]);
  assert.equal(labelOf(["today", "seconds"]), "Today seconds", "nothing better: the words are kept rather than no name");
  assert.equal(labelOf([]), "Unnamed");
});

test("no two topics of one run share a name", async () => {
  const { uniqueLabels } = await import("../../src/topics/names.js");
  const six = uniqueLabels([
    { terms: ["fill", "sign", "w9", "irs"], folders: ["forms"] },
    { terms: ["fill", "sign", "lease", "rental"], folders: ["forms"] },
    { terms: ["fill", "sign", "w9", "lease"], folders: ["templates"] },
    { terms: ["fill", "sign"], folders: ["blog"] },
    { terms: ["fill", "sign"], folders: ["blog"] },
    { terms: ["merge", "pdf"], folders: [] },
  ]);
  assert.equal(new Set(six.map((l) => l.toLowerCase())).size, six.length, six.join(" | "));
  assert.equal(six[0], "Fill sign · irs");
  assert.equal(six[1], "Fill sign · rental");
  assert.equal(six[2], "Fill sign · /templates", "w9 and lease are both another topic's words: the folder tells it apart");
  assert.equal(six[5], "Merge pdf", "a name nobody shares is left alone");
});

test("a site with one topic is named after itself, from the home page's title", async () => {
  const { siteLabel } = await import("../../src/topics/names.js");
  const { topicLabels } = await import("../../src/topics/analyze.js");
  assert.equal(siteLabel("Recpack — packed records over p2p", ["Recpack — packed records over p2p", "Docs — Recpack", "P2P sync | Recpack"]), "Recpack");
  assert.equal(siteLabel("Recpack", []), "Recpack");
  const pages = [
    { id: "https://recpack.dev/", title: "Recpack — packed records over p2p" },
    { id: "https://recpack.dev/p2p/sync", title: "P2P sync — Recpack" },
    { id: "https://recpack.dev/p2p/peers", title: "Peers — Recpack" },
    { id: "https://recpack.dev/docs", title: "Docs — Recpack" },
    { id: "https://recpack.dev/install", title: "Install — Recpack" },
  ];
  assert.deepEqual(topicLabels(pages, [[0, 1, 2, 3, 4]], [["recpack", "p2p", "sync"]]), ["Recpack"]);
  // Two topics: named from their words as before
  assert.deepEqual(topicLabels(pages, [[1, 2], [0, 3, 4]], [["p2p", "sync"], ["docs", "install"]]), ["P2p sync", "Docs install"]);
});
