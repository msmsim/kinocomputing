// About's nod to the lab's emphases (notes/_emphases.json, which the lab
// writes every night): drawn on the page, never written into the note.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { makeSite } from "./twin.mjs";

test("About nods to the lab's current emphases, with where they're kept; a change of emphasis isn't a new version of About; none, no nod", () => {
  const site = makeSite({ tools: process.env.ORACLE_TOOLS || null });
  try {
    site.publish("about", { body: "<p><strong>About</strong></p>\n<p>What happens here.</p>", iso: "2026-11-01T10:00:00Z" });
    site.action("2026-11-01T11:00:00Z");
    const emphases = (current) => writeFileSync(join(site.root, "notes", "_emphases.json"), JSON.stringify({ kept: "https://github.com/msmsim/kinocomputing-lab/tree/main/emphases", current, past: [{ title: "An old one", until: "2026-10-01" }] }));
    assert.ok(!site.deploy().get("about.html").includes('class="emphases"'), "no file, no nod");
    emphases([{ title: "Weather & its regimes", until: "2027-01-10" }, { title: "Descendability", until: "2027-01-10" }]);
    site.action("2026-11-02T11:00:00Z");
    const about = site.deploy().get("about.html");
    assert.match(about, /<section class="emphases" id="emphases">\n<h2>Current emphases<\/h2>\n<p>For now, until 10 January 2027, the lab is concentrating on two things:<\/p>\n<ul><li>Weather &amp; its regimes<\/li><li>Descendability<\/li><\/ul>\n<p>What each is for, and the past ones, are kept <a href="https:\/\/github\.com\/msmsim\/kinocomputing-lab\/tree\/main\/emphases"[^>]*>in the lab’s repository<\/a>\.<\/p>\n<\/section>/);
    assert.ok(!about.includes("An old one"), "past ones are where they're kept, not on About");
    const versions = JSON.parse(readFileSync(join(site.root, "blyg", "_registry.json"), "utf8")).items.about.changelog.length;
    assert.equal(versions, 1, "the nod is drawn on the page, not written into the note");
    emphases([{ title: "One, ending sooner", until: "2026-12-01" }, { title: "Another", until: "2027-01-10" }]);
    assert.match(site.deploy().get("about.html"), /<p>For now, the lab is concentrating on two things:<\/p>/, "no single end date, none said");
    emphases([]);
    assert.ok(!site.deploy().get("about.html").includes('class="emphases"'));
  } finally {
    site.dispose();
  }
});

test("About states the lab's mission, from its charter, above the emphases; none, nothing", () => {
  const site = makeSite({ tools: process.env.ORACLE_TOOLS || null });
  try {
    site.publish("about", { body: "<p><strong>About</strong></p>\n<p>What happens here.</p>", iso: "2026-11-01T10:00:00Z" });
    site.action("2026-11-01T11:00:00Z");
    assert.ok(!site.deploy().get("about.html").includes('class="mission"'));
    writeFileSync(join(site.root, "notes", "_mission.json"), JSON.stringify({ mission: "Find what comes next & act on it.", source: "https://github.com/msmsim/kinocomputing-lab/blob/main/CHARTER.md#mission" }));
    writeFileSync(join(site.root, "notes", "_emphases.json"), JSON.stringify({ kept: "https://example.org/e", current: [{ title: "One", until: "2027-01-10" }] }));
    const about = site.deploy().get("about.html");
    assert.match(about, /<section class="mission" id="mission">\n<h2>The lab’s mission<\/h2>\n<p>Find what comes next &amp; act on it\.<\/p>\n<p class="source">From <a href="https:\/\/github\.com\/msmsim\/kinocomputing-lab\/blob\/main\/CHARTER\.md#mission"[^>]*>the lab’s charter<\/a>\.<\/p>\n<\/section>\n<section class="emphases"/, "the mission, then the emphases under it");
    assert.equal(JSON.parse(readFileSync(join(site.root, "blyg", "_registry.json"), "utf8")).items.about.changelog.length, 1, "drawn on the page, not a new version");
  } finally {
    site.dispose();
  }
});
