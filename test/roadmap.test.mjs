// The roadmap (tools/roadmap.mjs): its rules, its tool, and its page and feed
// as the build makes them. The real file is held to the rules here, so a
// broken roadmap fails the tests rather than the deploy.

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeSite } from "./twin.mjs";

const REPO = new URL("..", import.meta.url).pathname;
// A mutant's tools when the mutant runner sets them; the real ones otherwise.
const TOOLS = process.env.ORACLE_TOOLS || join(REPO, "tools");
const { parseRoadmap, checkRoadmap, formatRoadmap, command, events } = await import(join(TOOLS, "roadmap.mjs"));

const COMMIT = "https://github.com/msmsim/kinocomputing/commit/0123456789abcdef0123456789abcdef01234567";
const LAB_COMMIT = "https://github.com/msmsim/kinocomputing-lab/commit/fedcba9";
const item = (over = {}) => ({ id: "r1", headline: "A headline", status: "future", type: "external", tags: ["feature", "site"], note: "Why it matters.", created: "2026-11-20", ...over });
const rulesOf = (...items) => checkRoadmap(parseRoadmap(JSON.stringify({ items })));

test("the roadmap keeps every rule", () => {
  const roadmap = parseRoadmap(readFileSync(join(REPO, "notes/_roadmap.json"), "utf8"));
  assert.deepEqual(checkRoadmap(roadmap), []);
  assert.ok(roadmap.items.length > 0);
});

test("roadmap rules: each broken one is named", () => {
  assert.deepEqual(rulesOf(item()), [], "a headline in Future needs nothing more");
  const done = { status: "done", moves: [{ to: "done", on: "2026-11-21" }], links: [{ title: "x", url: COMMIT }] };
  assert.deepEqual(rulesOf(item(done)), []);
  assert.deepEqual(rulesOf(item({ ...done, links: [{ title: "x", url: LAB_COMMIT }] })), [], "a lab commit counts");
  assert.deepEqual(rulesOf(item({ ...done, note: "" })), [], "what's done needs no note");
  assert.deepEqual(rulesOf(item({ note: "x".repeat(400) })), []);

  const cases = [
    [[item(), item()], /r1 is used twice/],
    [[item({ created: "20 Nov" })], /r1 needs the day it was created/],
    [[item({ tags: ["Big Thing"] })], /tag "Big Thing" isn't a lower-case word/],
    [[item({ note: "" })], /r1 has no note/],
    [[item({ note: "  " })], /r1 has no note/],
    [[item({ note: "x".repeat(401) })], /r1's note is 401 characters; at most 400/],
    [[item({ status: "now", moves: [{ to: "now", on: "2026-11-21" }] })], /r1 is in Now with no outline/],
    [[item({ ...done, links: [{ title: "x", url: "https://example.org/" }] })], /r1 is done with no commit linked/],
    [[item({ status: "next" })], /r1 is in next but its last move was to future/],
    [[item({ status: "next", moves: [{ to: "next", on: "2026-11-19" }] })], /moved to next on 2026-11-19, before 2026-11-20/],
    [[item({ status: "next", moves: [{ to: "soon", on: "2026-11-21" }] })], /a move that isn't a status and a day/],
    [[item({ type: "secret" })], /type "secret" is not one of/],
    [[item({ links: [{ title: "x", url: "javascript:alert(1)" }] })], /a link without an http\(s\) url/],
    [[{ id: "x1", headline: "", status: "now" }], /needs an id \(rN or iN\), a headline and a status/],
  ];
  for (const [items, rule] of cases) {
    const broken = rulesOf(...items);
    assert.ok(broken.some((b) => rule.test(b)), `${rule}: got ${JSON.stringify(broken)}`);
  }
  assert.deepEqual(checkRoadmap(parseRoadmap("{ not json")).length, 1);
});

test("roadmap tool: add, tag, move, outline and link keep the dates, the ids and one item per line", () => {
  const dir = mkdtempSync(join(tmpdir(), "roadmap-"));
  const path = join(dir, "_roadmap.json");
  try {
    const run = (args, on = "2026-11-28") => command(args, { path, on });
    assert.match(run(["add", "The tracker has a layout of its own", "--note", " Matt wants cards. ", "--link", "https://example.org/a", "--title", "An idea"]), /^added r1: /);
    assert.match(run(["add", "Readers can suggest a headline"]), /^added r2: [^\n]*\n  still to do: r2 has no note$/);
    assert.equal(run(["note", "r2", "From a reader's email."]), "noted r2");
    assert.throws(() => run(["note", "r2", " "]), /note needs its text/);
    let [first, second] = parseRoadmap(readFileSync(path, "utf8")).items.sort((a, b) => a.id.localeCompare(b.id));
    assert.equal(first.status, "future", "a headline starts in Future");
    assert.equal(first.created, "2026-11-28");
    assert.equal(first.note, "Matt wants cards.");
    assert.equal(second.note, "From a reader's email.");
    assert.deepEqual(first.moves, []);
    assert.deepEqual(first.links, [{ title: "An idea", url: "https://example.org/a" }]);
    assert.equal(second.id, "r2");

    run(["tag", "r1", "feature,Site", "--type", "external"]);
    assert.match(run(["move", "r1", "now"], "2026-11-29"), /moved r1 to now[\s\S]*still to do: r1 is in Now with no outline/);
    assert.equal(run(["move", "r1", "now"], "2026-11-29"), "r1 is already in now");
    run(["outline", "r1", "Cards for each paradigm", "  its stage and when last looked at", "Group them"]);
    run(["link", "r1", COMMIT]);
    run(["move", "r1", "done"], "2026-11-30");
    assert.throws(() => run(["move", "r9", "now"]), /no item r9/);
    assert.throws(() => run(["move", "r1", "soon"]), /move needs a status/);
    assert.throws(() => run(["add"]), /add needs a headline/);
    assert.throws(() => run(["shout"]), /usage/);
    assert.equal(run(["check"]), "2 items; every rule kept");

    const text = readFileSync(path, "utf8");
    assert.equal(text.split("\n").length, 5, "the list, an item a line, and a closing line");
    [first] = parseRoadmap(text).items.filter((i) => i.id === "r1");
    assert.deepEqual(first.tags, ["feature", "site"]);
    assert.deepEqual(first.moves, [{ to: "now", on: "2026-11-29" }, { to: "done", on: "2026-11-30" }]);
    assert.equal(first.links.at(-1).title, "site@0123456");
    assert.equal(formatRoadmap(parseRoadmap(text).items), text, "formatting is stable");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("roadmap feed events: an arrival unless it moved that day, then each move, newest first", () => {
  const items = parseRoadmap(JSON.stringify({ items: [
    item({ id: "r1", status: "done", created: "2026-11-20", moves: [{ to: "now", on: "2026-11-22" }, { to: "done", on: "2026-11-23" }], links: [{ title: "c", url: COMMIT }], outline: ["x"] }),
    item({ id: "r2", created: "2026-11-21" }),
    item({ id: "r3", status: "next", created: "2026-11-22", moves: [{ to: "next", on: "2026-11-22" }] }),
  ] })).items;
  assert.deepEqual(events(items).map((e) => `${e.item.id}:${e.to ?? "added"}:${e.on}`),
    ["r1:done:2026-11-23", "r3:next:2026-11-22", "r1:now:2026-11-22", "r2:added:2026-11-21", "r1:added:2026-11-20"]);
});

test("roadmap page: one flat list by bucket, filterable, outlines folded, commits by repository; a feed of moves; the manifest's second hopper", () => {
  const site = makeSite({ tools: process.env.ORACLE_TOOLS || null });
  try {
    site.publish("001-ash-eels", { body: "<p>A note.</p>", iso: "2026-11-25T03:00:00Z" });
    writeFileSync(join(site.root, "notes", "_roadmap.json"), JSON.stringify({ items: [
      item({ id: "r1", headline: "Old & done", status: "done", tags: ["bug", "lab"], type: "internal", moves: [{ to: "done", on: "2026-11-21" }], links: [{ title: "x", url: LAB_COMMIT }, { title: "An <idea>", url: "https://example.org/?a=1&b=2" }] }),
      item({ id: "r2", headline: "Someday", created: "2026-11-22" }),
      item({ id: "r3", headline: "Under way", status: "now", created: "2026-11-23", moves: [{ to: "now", on: "2026-11-24" }], outline: ["One", "  one a", "    one a i", "Two"] }),
      { id: "r4", headline: "", status: "now" },
    ] }));
    site.action("2026-11-25T04:00:00Z");
    const tree = site.deploy();
    const page = tree.get("roadmap.html");
    assert.deepEqual([...page.matchAll(/<li id="(r\d+)"/g)].map((m) => m[1]), ["r3", "r2", "r1"], "Now first, Done last; a broken item never shows");
    assert.match(page, /<li id="r3" data-status="now" data-type="external" data-tags="feature site" data-text="under way why it matters\. external feature site"><span class="status status-now">Now<\/span> <span class="headline">Under way<\/span><br><span class="note">Why it matters\.<\/span><br><span class="meta"><span class="tag">external<\/span> <span class="tag">feature<\/span> <span class="tag">site<\/span> · added <time datetime="2026-11-23">23 Nov 2026<\/time> · now <time datetime="2026-11-24">24 Nov 2026<\/time><\/span><details class="outline"><summary>Outline<\/summary><ul><li>One<ul><li>one a<ul><li>one a i<\/li><\/ul><\/li><\/ul><\/li><li>Two<\/li><\/ul><\/details><\/li>/);
    assert.match(page, /<span class="headline">Old &amp; done<\/span>.* · done <time datetime="2026-11-21">21 Nov 2026<\/time> · <a href="https:\/\/github\.com\/msmsim\/kinocomputing-lab\/commit\/fedcba9" class="commit">lab@fedcba9<\/a> <a href="https:\/\/example\.org\/\?a=1&amp;b=2">An &lt;idea&gt;<\/a><\/span><\/li>/);
    assert.match(page, /<li id="r2"[^>]*>.*added <time datetime="2026-11-22">22 Nov 2026<\/time><\/span><\/li>/, "never moved: no second date");
    assert.match(page, /<form id="roadmap-filter" class="filter" role="search" hidden/);
    assert.match(page, /<select id="roadmap-s" aria-label="Filter by bucket"><option value="">Every bucket<\/option><option value="now">Now \(1\)<\/option><option value="future">Future \(1\)<\/option><option value="done">Done \(1\)<\/option><\/select>/);
    assert.match(page, /<select id="roadmap-g" aria-label="Filter by tag"><option value="">Every tag<\/option><option value="bug">bug<\/option><option value="feature">feature<\/option><option value="lab">lab<\/option><option value="site">site<\/option><\/select>/);
    assert.match(page, /<\/main>\n<script>/);
    assert.match(page, /<a href="\/roadmap" target="_self" aria-current="page">Roadmap<\/a>/);

    const feed = tree.get("feeds/roadmap.xml");
    assert.deepEqual([...feed.matchAll(/<title>([^<]+)<\/title>\n      <link>[^<]+<\/link>\n      <guid isPermaLink="false">([^<]+)<\/guid>/g)].map((m) => `${m[1]} ${m[2]}`), [
      "Now: Under way https://www.kinocomputing.com/roadmap#r3-1",
      "Added: Under way https://www.kinocomputing.com/roadmap#r3-0",
      "Added: Someday https://www.kinocomputing.com/roadmap#r2-0",
      "Done: Old &amp; done https://www.kinocomputing.com/roadmap#r1-1",
      "Added: Old &amp; done https://www.kinocomputing.com/roadmap#r1-0",
    ]);
    assert.match(feed, /<title>Now: Under way<\/title>[\s\S]*?<description>Why it matters\. external, feature, site<\/description>/, "the note leads the entry");
    assert.ok(!/xmlns:blyg/.test(feed), "a hopper's feed is plain RSS");
    assert.deepEqual(JSON.parse(tree.get("blyg.json")).hoppers.map((h) => h.page), ["reading", "roadmap"]);
    assert.match(tree.get("llms.txt"), /## Roadmap\n\n- \[Roadmap\]\(https:\/\/www\.kinocomputing\.com\/roadmap\)/);
    assert.match(site.run([]).out, /roadmap: item 4 \(r4\): needs an id/, "the build says what it left out");
  } finally {
    site.dispose();
  }
});

test("roadmap, empty: the page says so and carries no filter", () => {
  const site = makeSite({ tools: process.env.ORACLE_TOOLS || null });
  try {
    site.publish("001-ash-eels", { body: "<p>A note.</p>", iso: "2026-11-25T03:00:00Z" });
    site.action("2026-11-25T04:00:00Z");
    const page = site.deploy().get("roadmap.html");
    assert.match(page, /<p>Nothing yet\.<\/p>/);
    assert.ok(!page.includes('id="roadmap-filter"'));
    assert.ok(!page.includes("<script>\n(() =>"));
  } finally {
    site.dispose();
  }
});

test("roadmap: an issue's item (iN) from the lab's issues is valid, done without a commit; the tool refuses edits but the archive's", async () => {
  const issueItem = { id: "i12", headline: "From an issue", status: "done", type: "internal", tags: [], note: "", created: "2026-12-12", moves: [{ to: "done", on: "2026-12-13" }], outline: [], links: [{ title: "issue #12", url: "https://github.com/msmsim/kinocomputing-lab/issues/12" }], by_matt: true };
  assert.deepEqual(rulesOf(issueItem), [], "closed as done: the issue is its record");
  assert.match(rulesOf({ ...issueItem, id: "r12" }).join(), /r12 is done with no commit linked/, "an item from before still needs its commit");
  const { spawnSync } = await import("node:child_process");
  const refused = spawnSync(process.execPath, [join(TOOLS, "roadmap.mjs"), "move", "r1", "done"], { encoding: "utf8", env: { PATH: process.env.PATH } });
  assert.equal(refused.status, 2);
  assert.match(refused.stderr, /lives in the lab's GitHub issues now/);
});
