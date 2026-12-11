// Search (README, "Search"): the engine finds what it should and ranks it
// sensibly; the index holds every live note, the tracker, the reading list
// and the roadmap, and nothing withdrawn; people and agents can find it; the
// edge answers a query without scripts, as a page and as JSON.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { makeSite, REPO } from "./twin.mjs";

const TOOLS = process.env.ORACLE_TOOLS || join(REPO, "tools");
const engine = await import(pathToFileURL(join(TOOLS, "search.mjs")).href);
const { prepare, search, highlight, snippet, statusOf, resultsHtml, termsOf } = engine;

const item = (over) => ({ id: over.title, scope: "notes", kind: "Note from the lab", url: `https://www.kinocomputing.com/${over.id ?? "x"}`, date: "2026-11-20", summary: "", tags: [], text: "", ...over });
const INDEX = {
  updated: "2026-11-29",
  items: [
    item({ id: "photonic", title: "Photonic computing: a bigger system bill", scope: "tracker", kind: "Tracker entry", text: "Light does the multiply; the converters cost the energy." }),
    item({ id: "phonon", title: "Phonon cavities as reservoirs", scope: "reading", kind: "Reading", text: "Drum resonators." }),
    item({ id: "weather", title: "Weather forecasting's oldest method came back", date: "2026-11-29", text: "The analogue method: find a past day like today. Neural networks." }),
    item({ id: "thermo", title: "Thermodynamic computing and weather prediction", date: "2026-10-01", text: "A sampler on noise." }),
    item({ id: "mention", title: "A note on memory", text: "In passing, the weather was bad and photonic chips were mentioned." }),
    item({ id: "r9", title: "The site can be searched", scope: "roadmap", kind: "Roadmap · Now", summary: "Plain search, for people and agents.", tags: ["external", "feature"] }),
  ],
};

test("a word matches exactly, as the start of a longer word, as a plural, or with a typo only where it's spelt like nothing in the index", () => {
  const e = prepare(INDEX);
  const titles = (q, o) => search(e, q, o).results.map((r) => r.item.id);
  assert.deepEqual(titles("photonic").slice(0, 1), ["photonic"], "the title first");
  assert.ok(titles("photo").includes("photonic"), "as you type");
  assert.ok(titles("reservoir").includes("phonon"), "a plural's stem");
  assert.ok(!titles("photon").includes("phonon"), "photon is the start of photonic, so no typo for phonon");
  assert.deepEqual(titles("thermodinamic"), ["thermo"], "a typo, where nothing is spelt so");
  assert.deepEqual(titles("xylophone"), []);
});

test("every word must match; if nothing has them all, the most of them, and it says so; stop words don't count", () => {
  const e = prepare(INDEX);
  const both = search(e, "weather neural");
  assert.deepEqual(both.results.map((r) => r.item.id), ["weather"]);
  assert.equal(both.partial, false);
  const some = search(e, "weather xylophone");
  assert.ok(some.partial && some.results.length >= 2, "partial results when none has every word");
  assert.match(statusOf("weather xylophone", some, "all"), /with some of your words: nothing has all of them/);
  assert.deepEqual(termsOf("the regimes of weather forecasting"), ["regimes", "weather", "forecasting"]);
  assert.deepEqual(termsOf("the of"), ["the", "of"], "all stop words: kept");
});

test("a title holding the query outranks a passing mention; newer breaks a near tie; the scopes are counted", () => {
  const e = prepare(INDEX);
  const found = search(e, "weather");
  assert.deepEqual(found.results.map((r) => r.item.id), ["weather", "thermo", "mention"]);
  assert.deepEqual(found.counts, { all: 3, notes: 3, tracker: 0, reading: 0, roadmap: 0 });
  const inTracker = search(e, "photonic", { scope: "tracker" });
  assert.deepEqual(inTracker.results.map((r) => r.item.id), ["photonic"]);
  assert.equal(inTracker.counts.all, 2, "the counts are for every scope, whatever's chosen");
  assert.match(statusOf("weather", search(e, "weather", { scope: "roadmap" }), "roadmap"), /No results for “weather” in Roadmap; 3 in All\./);
});

test("results as HTML: the words marked, everything escaped, a line around the match; help when there's nothing", () => {
  assert.equal(highlight("Photonic <b>& photons", new Set(["photon"])), "<mark>Photonic</mark> &lt;b&gt;&amp; <mark>photons</mark>");
  const long = item({ title: "t", text: `${"filler ".repeat(80)}the analogue method returns here ${"after ".repeat(40)}` });
  const line = snippet(long, new Set(["analogue"]));
  assert.ok(line.startsWith("… ") && line.includes("analogue method returns"), line);
  const e = prepare({ items: [item({ title: "<script>alert(1)</script> weather", url: "https://www.kinocomputing.com/x?a=1&b=2" })] });
  const html = resultsHtml(search(e, "weather"), "weather");
  assert.ok(!html.includes("<script>") && html.includes('href="https://www.kinocomputing.com/x?a=1&amp;b=2"') && html.includes("<mark>weather</mark>"));
  const none = resultsHtml(search(prepare(INDEX), "photonic", { scope: "roadmap" }), "photonic", "roadmap");
  assert.match(none, /Check the spelling/);
  assert.match(none, /Search <a href="\?q=photonic" target="_self">everything<\/a>: 2 results there\./, "points to where the results are");
});

function siteWithEverything() {
  const site = makeSite({ tools: process.env.ORACLE_TOOLS || null });
  const t = (m) => `2026-11-25T10:${String(m).padStart(2, "0")}:00Z`;
  site.publish("001-ash-eels", { body: "<p><strong>Thermodynamic sampling</strong></p>\n<p>Noise as a resource &amp; a cost.</p>", iso: t(1) });
  site.publish("002-teal-larks", { body: "<p><strong>A withdrawn idea</strong></p>\n<p>Zeppelin logic.</p>", iso: t(2) });
  site.publish("lab-2026-11-25-paradigm-photonic", { body: "<p><strong>Photonic: the bill</strong></p>\n<p>Converters cost most.</p>", iso: t(3), generated: "claude-sonnet-5-5" });
  site.action(t(4));
  site.remove("002-teal-larks");
  writeFileSync(join(site.root, "notes", "_tracker.json"), JSON.stringify({ groups: [{ name: "Let physics compute", paradigms: [
    { id: "photonic", name: "Photonic computing", last_checked: "2026-11-25", entry: "lab-2026-11-25-paradigm-photonic" },
    { id: "reversible", name: "Reversible computing", last_checked: null, entry: null },
  ] }] }));
  writeFileSync(join(site.root, "notes", "_hopper.json"), JSON.stringify({ items: [
    { id: "101-red-owls", url: "https://example.org/paper", title: "A paper on sampling", site: "example.org", added: "2026-11-24", why: "Measures noise.", paradigms: ["photonic"], used_in: [] },
  ] }));
  writeFileSync(join(site.root, "notes", "_roadmap.json"), JSON.stringify({ items: [
    { id: "r1", headline: "The site can be searched", status: "now", type: "external", tags: ["feature"], note: "For people and agents.", created: "2026-11-23", moves: [{ to: "now", on: "2026-11-24" }], outline: ["An index", "  as JSON"] },
  ] }));
  writeFileSync(join(site.root, "notes", "_emphases.json"), JSON.stringify({ kept: "https://example.org/e", current: [{ title: "Where the discrete meets the continuous", until: "2027-01-10" }] }));
  site.action(t(5));
  return { site, tree: site.deploy() };
}

test("the index: every live note, the tracker (entries and those not yet looked at), the reading list and the roadmap; nothing withdrawn", () => {
  const { site, tree } = siteWithEverything();
  try {
    const index = JSON.parse(tree.get("search.json"));
    const byId = Object.fromEntries(index.items.map((i) => [i.id, i]));
    assert.deepEqual(index.items.map((i) => i.id).sort(), ["001-ash-eels", "lab-2026-11-25-paradigm-photonic", "paradigm-reversible", "reading-101-red-owls", "roadmap-r1"]);
    assert.deepEqual(byId["001-ash-eels"], {
      id: "001-ash-eels", scope: "notes", kind: "Note from Matt", title: "Thermodynamic sampling", url: "https://www.kinocomputing.com/thermodynamic-sampling",
      date: "2026-11-25", summary: byId["001-ash-eels"].summary, tags: [], text: "Noise as a resource & a cost.",
    });
    assert.equal(byId["lab-2026-11-25-paradigm-photonic"].scope, "tracker");
    assert.equal(byId["paradigm-reversible"].kind, "Paradigm, not yet looked at");
    assert.deepEqual([byId["reading-101-red-owls"].link, byId["reading-101-red-owls"].url, byId["reading-101-red-owls"].tags], ["https://example.org/paper", "https://www.kinocomputing.com/reading#101-red-owls", ["Photonic computing"]]);
    assert.deepEqual([byId["roadmap-r1"].kind, byId["roadmap-r1"].url, byId["roadmap-r1"].text, byId["roadmap-r1"].date], ["Roadmap · Now", "https://www.kinocomputing.com/roadmap#r1", "An index as JSON", "2026-11-24"]);
    assert.equal(index.updated, "2026-11-25");
    assert.equal(index.count, index.items.length);
    assert.deepEqual(search(prepare(index), "zeppelin").results, [], "a withdrawn note can't be found");
    assert.equal(tree.get("search.mjs"), readFileSync(join(site.root, "tools/search.mjs"), "utf8"), "the engine is published as it is");
  } finally {
    site.dispose();
  }
});

test("people and agents can find it: the menu, '/' on every page, the OpenSearch link in every head, llms.txt, the manifest, the structured data, the edge's routes", () => {
  const { site, tree } = siteWithEverything();
  try {
    const page = tree.get("search.html");
    assert.match(page, /<form id="search" class="search" role="search" action="\/search" method="get">/, "a form that works without scripts");
    assert.match(page, /<input id="q" name="q" type="search" placeholder="Notes, paradigms, reading, roadmap"[^>]*autofocus>/);
    assert.match(page, /<button type="button" value="tracker" aria-pressed="false">Tracker <span class="n"><\/span><\/button>/, "the scope bar");
    assert.match(page, /<a href="\?q=Where%20the%20discrete%20meets%20the%20continuous" data-q="Where the discrete meets the continuous">/, "the emphases to try");
    assert.match(page, /<script type="module">\nimport \{ prepare, search, resultsHtml, statusOf, termsOf \} from "\/search\.mjs\?v=[0-9a-f]{8}";/);
    for (const path of ["index.html", "thermodynamic-sampling.html", "roadmap.html", "search.html"]) {
      const html = tree.get(path);
      assert.equal((html.match(/<link rel="search" type="application\/opensearchdescription\+xml" title="Kinocomputing" href="\/opensearch\.xml">/g) ?? []).length, 1, `${path}: the OpenSearch link, once`);
      assert.match(html.match(/<nav class="sections"[\s\S]*?<\/nav>/)[0], /<a href="\/search" target="_self"( aria-current="page")?>Search<\/a><\/nav>/, `${path}: Search, last in the menu`);
      assert.match(html, /document\.addEventListener\("keydown",function\(e\)\{[^<]*e\.key!=="\/"/, `${path}: "/" searches`);
    }
    assert.match(tree.get("opensearch.xml"), /<Url type="text\/html" method="get" template="https:\/\/www\.kinocomputing\.com\/search\?q=\{searchTerms\}"\/>\n  <Url type="application\/json" method="get" template="https:\/\/www\.kinocomputing\.com\/api\/search\?q=\{searchTerms\}"\/>/);
    assert.match(tree.get("llms.txt"), /## Search\n\n- \[Search index\]\(https:\/\/www\.kinocomputing\.com\/search\.json\): [^\n]*rebuilt with every publish/);
    assert.match(tree.get("llms.txt"), /api\/search\?q=\{words\}&in=\{all\|notes\|tracker\|reading\|roadmap\}/);
    assert.deepEqual(JSON.parse(tree.get("blyg.json")).search, { index: "search.json", page: "search?q={searchTerms}", api: "api/search?q={searchTerms}", opensearch: "opensearch.xml" });
    const website = JSON.parse(tree.get("index.html").match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1])["@graph"].find((n) => n["@type"] === "WebSite");
    assert.equal(website.potentialAction.target.urlTemplate, "https://www.kinocomputing.com/search?q={search_term_string}");
    assert.deepEqual(JSON.parse(tree.get("_routes.json")), { version: 1, include: ["/search", "/api/*", "/webmention"], exclude: [] });
    assert.match(tree.get("_headers"), /^\/search\.json\n  Access-Control-Allow-Origin: \*/m);
  } finally {
    site.dispose();
  }
});

// The deploy as Pages serves it to a function: env.ASSETS, from the tree.
function context(tree, url) {
  const assets = {
    fetch: async (u) => {
      const path = new URL(u).pathname.slice(1);
      const body = tree.get(path) ?? tree.get(`${path}.html`);
      return new Response(body ?? "not found", { status: body ? 200 : 404 });
    },
  };
  return { request: new Request(url), env: { ASSETS: assets } };
}

test("the edge: /search?q= is the page with its results in it, the query escaped; /api/search is JSON; no query is the page as it is", async () => {
  const { site, tree } = siteWithEverything();
  try {
    const { forget } = await import(pathToFileURL(join(TOOLS, "search-edge.mjs")).href);
    const page = await import(pathToFileURL(join(REPO, "functions/search.js")).href);
    const api = await import(pathToFileURL(join(REPO, "functions/api/search.js")).href);
    forget();
    const html = await (await page.onRequestGet(context(tree, 'https://www.kinocomputing.com/search?q=photonic"><x&in=tracker'))).text();
    assert.match(html, /<input id="q" name="q" type="search" value="photonic&quot;&gt;&lt;x"/);
    assert.match(html, /<input id="in" name="in" type="hidden" value="tracker">/);
    assert.match(html, /role="status" aria-live="polite">1 result in Tracker, with some of your words: nothing has all of them\.<\/p>/);
    assert.match(html, /<ol class="search-results"><li><a class="result" href="https:\/\/www\.kinocomputing\.com\/photonic-the-bill" target="_self"><mark>Photonic<\/mark>: the bill<\/a>/);
    assert.match(html, /<div id="search-start" hidden>/);
    assert.match(html, /<button type="button" value="tracker" aria-pressed="true">/, "the scope bar shows the scope");
    const plain = await (await page.onRequestGet(context(tree, "https://www.kinocomputing.com/search"))).text();
    assert.equal(plain, tree.get("search.html"));

    const response = await api.onRequestGet(context(tree, "https://www.kinocomputing.com/api/search?q=sampling&limit=1"));
    assert.equal(response.headers.get("Access-Control-Allow-Origin"), "*");
    const body = await response.json();
    assert.equal(body.query, "sampling");
    assert.equal(body.count, 2);
    assert.equal(body.results.length, 1, "the limit");
    assert.deepEqual(Object.keys(body.results[0]), ["title", "url", "scope", "kind", "date", "summary", "snippet"]);
    assert.equal(body.results[0].title, "Thermodynamic sampling");
    assert.equal(body.index, "https://www.kinocomputing.com/search.json");
    assert.equal(body.index_updated, "2026-11-25");
  } finally {
    site.dispose();
  }
});
