// The licences: writing CC BY 4.0, code MIT, data CC0, said where readers and
// machines look, and the files in the repository that carry them.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { makeSite } from "./twin.mjs";

const REPO = new URL("..", import.meta.url).pathname;
const BY = "https://creativecommons.org/licenses/by/4.0/";
const CC0 = "https://creativecommons.org/publicdomain/zero/1.0/";

test("licence files say which licence covers what", () => {
  assert.match(readFileSync(`${REPO}LICENSE`, "utf8"), /^MIT License\n\nCopyright \(c\) 2026 Matthew McDowell-Sweet/);
  const doc = readFileSync(`${REPO}LICENSES.md`, "utf8");
  assert.match(doc, /\*\*Writing\*\*[^\n]*\[CC BY 4\.0\]\(https:\/\/creativecommons\.org\/licenses\/by\/4\.0\/\)/);
  assert.match(doc, /\*\*Code\*\*[^\n]*\[MIT\]\(LICENSE\)/);
  assert.match(doc, /\*\*Data\*\*[^\n]*\[CC0 1\.0\]\(https:\/\/creativecommons\.org\/publicdomain\/zero\/1\.0\/\)/);
});

test("the licences are in the manifest, the feeds, each note's structured data and llms.txt", () => {
  const site = makeSite({ tools: process.env.ORACLE_TOOLS || null });
  try {
    site.publish("001-ash-eels", { body: "<p><strong>A title</strong></p>\n<p>Body.</p>", iso: "2026-11-01T10:01:00Z" });
    site.action("2026-11-01T10:02:00Z");
    const tree = site.deploy();

    const manifest = JSON.parse(tree.get("blyg.json"));
    assert.equal(manifest.license, BY);
    assert.deepEqual([manifest.licenses.writing.name, manifest.licenses.code.name, manifest.licenses.data.name], ["CC BY 4.0", "MIT", "CC0 1.0"]);
    assert.equal(manifest.licenses.data.url, CC0);

    assert.match(tree.get("feed.xml"), /<copyright>Writing under CC BY 4\.0 \(https:\/\/creativecommons\.org\/licenses\/by\/4\.0\/\), code under MIT, data under CC0 1\.0\./);
    assert.match(tree.get("feeds/reading.xml"), /<copyright>The reading list's data is CC0 1\.0/);
    assert.match(tree.get("feeds/roadmap.xml"), /<copyright>The roadmap is writing under CC BY 4\.0/);

    const ld = (path) => JSON.parse(tree.get(path).match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1])["@graph"];
    assert.equal(ld("a-title.html")[0].license, BY, "a note names its licence");
    assert.equal(ld("index.html")[0].license, BY, "so does the site");

    assert.match(tree.get("llms.txt"), /\[Licences\]\([^)]*LICENSES\.md\): writing CC BY 4\.0, code MIT, data CC0/);
    assert.match(tree.get("a-title.html"), /<a class="licence" href="[^"]*LICENSES\.md">Writing CC BY 4\.0 · code MIT · data CC0<\/a>/, "the footer says so");
  } finally {
    site.dispose();
  }
});
