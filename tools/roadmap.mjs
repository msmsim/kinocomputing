// The roadmap (notes/_roadmap.json): one flat list of headlines for the site
// and the lab, each in a bucket, published as a hopper beside the reading
// list: a page (/roadmap), filterable, and a feed in which an item appears
// each time it moves. A headline is one short sentence with only the
// highest-order bit: what a reader could be told once it has shipped.
//
// Matt supplies a headline (and links, if any) and moves items between
// buckets. Whoever adds it writes its note: a sentence or two of context —
// what Matt meant, what it connects to, what's still to decide — so the
// headline can stay short. Whoever does the work — a session, or the night
// shift — sets the type and tags, writes the outline when the item reaches
// Now (starting from its note), and adds the commits when it's done. Moving an item to Now is the go-ahead: it is then
// done without asking.
//
// An item, one per line in the file:
//   id        r and a number, never reused
//   headline  the sentence
//   status    future, later, next, now or done
//   type      external (a reader would notice it) or internal (the machinery)
//   tags      words to filter by: what it is (bug, feature, improvement) and
//             where (site, lab, both), and any others
//   note      context, a sentence or two (at most NOTE_MOST characters):
//             every item still to do has one
//   created   the day it was added
//   moves     [{ to, on }]: each move between buckets, oldest first
//   outline   the plan, written when it reaches Now: lines, two spaces of
//             indent per level
//   links     [{ title, url }]: inspirations, references, and the commits
//
//   node tools/roadmap.mjs add "Headline" --note "Context." [--tags a,b] [--type internal] [--link URL [--title T]]
//   node tools/roadmap.mjs note r3 "Context, rewritten."
//   node tools/roadmap.mjs move r3 now
//   node tools/roadmap.mjs outline r3 "First step" "  a detail" "Second step"
//   node tools/roadmap.mjs link r3 URL [--title T]
//   node tools/roadmap.mjs tag r3 a,b [--type internal]
//   node tools/roadmap.mjs check
//
// The build shows whatever parses and warns about the rest; the tests hold
// the real file to checkRoadmap's rules, so a broken roadmap fails the tests,
// not the deploy.

import { readFileSync, realpathSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const STATUSES = ["now", "next", "later", "future", "done"];
export const TYPES = ["external", "internal"];
export const PATH = "notes/_roadmap.json";
export const REPOS = { site: "https://github.com/msmsim/kinocomputing", lab: "https://github.com/msmsim/kinocomputing-lab" };

export const NOTE_MOST = 400;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
// rN: an item from before the roadmap moved to the lab's issues; iN: issue N.
const ID = /^[ri][1-9]\d*$/;
const TAG = /^[a-z0-9][a-z0-9-]*$/;
const today = () => new Date().toISOString().slice(0, 10);

/** { items, errors }: every item well-formed enough to show, and what's wrong with the rest. */
export function parseRoadmap(text) {
  let data;
  try {
    data = JSON.parse(String(text ?? ""));
  } catch (e) {
    return { items: [], errors: [`not JSON: ${e.message}`] };
  }
  const items = [];
  const errors = [];
  for (const [i, raw] of (Array.isArray(data?.items) ? data.items : []).entries()) {
    const at = `item ${i + 1}${raw?.id ? ` (${raw.id})` : ""}`;
    if (!ID.test(String(raw?.id ?? "")) || !String(raw?.headline ?? "").trim() || !STATUSES.includes(raw?.status)) {
      errors.push(`${at}: needs an id (rN or iN), a headline and a status (${STATUSES.join(", ")})`);
      continue;
    }
    const links = Array.isArray(raw.links) ? raw.links : [];
    const item = {
      id: raw.id, headline: String(raw.headline).trim(), status: raw.status,
      type: TYPES.includes(raw.type) ? raw.type : "external",
      tags: Array.isArray(raw.tags) ? raw.tags.map(String) : [],
      note: String(raw.note ?? "").trim(),
      created: String(raw.created ?? ""),
      moves: (Array.isArray(raw.moves) ? raw.moves : []).map((m) => ({ to: String(m?.to ?? ""), on: String(m?.on ?? "") })),
      outline: Array.isArray(raw.outline) ? raw.outline.map(String) : [],
      links: links.filter((l) => /^https?:\/\//.test(String(l?.url ?? ""))).map((l) => ({ title: String(l.title || l.url), url: String(l.url) })),
    };
    if (raw.type !== undefined && !TYPES.includes(raw.type)) errors.push(`${at}: type "${raw.type}" is not one of ${TYPES.join(", ")}`);
    if (links.length !== item.links.length) errors.push(`${at}: a link without an http(s) url`);
    items.push(item);
  }
  return { items, errors };
}

/** The rules a roadmap keeps, as a list of what breaks them; empty when it keeps them all. */
export function checkRoadmap({ items, errors }) {
  const broken = [...errors];
  const seen = new Set();
  for (const item of items) {
    if (seen.has(item.id)) broken.push(`${item.id} is used twice`);
    seen.add(item.id);
    if (!DATE.test(item.created)) broken.push(`${item.id} needs the day it was created`);
    for (const tag of item.tags) if (!TAG.test(tag)) broken.push(`${item.id}'s tag "${tag}" isn't a lower-case word`);
    let last = item.created;
    for (const move of item.moves) {
      if (!STATUSES.includes(move.to) || !DATE.test(move.on)) broken.push(`${item.id} has a move that isn't a status and a day`);
      else if (move.on < last) broken.push(`${item.id} moved to ${move.to} on ${move.on}, before ${last}`);
      else last = move.on;
    }
    const where = item.moves.at(-1)?.to ?? "future";
    if (where !== item.status) broken.push(`${item.id} is in ${item.status} but its last move was to ${where}`);
    if (item.status === "now" && !item.outline.length) broken.push(`${item.id} is in Now with no outline`);
    if (item.status !== "done" && !item.note) broken.push(`${item.id} has no note`);
    if (item.note.length > NOTE_MOST) broken.push(`${item.id}'s note is ${item.note.length} characters; at most ${NOTE_MOST}`);
    // An issue closed as done links itself; an item from before needed a commit.
    if (item.status === "done" && item.id.startsWith("r") && !item.links.some((l) => commitOf(l.url))) broken.push(`${item.id} is done with no commit linked`);
  }
  return broken;
}

/** { repo, sha } when a link is a commit of the site or the lab. */
export function commitOf(url) {
  const m = String(url).match(/^https:\/\/github\.com\/msmsim\/(kinocomputing(?:-lab)?)\/commit\/([0-9a-f]{7,40})$/);
  return m ? { repo: m[1] === "kinocomputing" ? "site" : "lab", sha: m[2] } : null;
}

/** When it last moved, or was created. */
export const movedOn = (item) => item.moves.at(-1)?.on ?? item.created;

/** By bucket, Now first, then the latest moved first, then the newest. */
export function ordered(items) {
  return [...items].sort((a, b) => STATUSES.indexOf(a.status) - STATUSES.indexOf(b.status)
    || (movedOn(a) < movedOn(b) ? 1 : movedOn(a) > movedOn(b) ? -1 : 0)
    || Number(b.id.slice(1)) - Number(a.id.slice(1)));
}

/**
 * Every event, newest first, for the feed: { item, to, on, n }, an item's
 * arrival (n 0, to null) and each move (n 1…). An arrival is left out when
 * the item moved the same day, since the move says it. Ties go to the later
 * id, then to the later move.
 */
export function events(items) {
  return items.flatMap((item) => [
    ...(item.moves[0]?.on === item.created ? [] : [{ item, to: null, on: item.created, n: 0 }]),
    ...item.moves.map((m, i) => ({ item, to: m.to, on: m.on, n: i + 1 })),
  ]).sort((a, b) => (a.on < b.on ? 1 : a.on > b.on ? -1 : 0)
    || Number(b.item.id.slice(1)) - Number(a.item.id.slice(1)) || b.n - a.n);
}

/** The file's text: one item per line, fields in a fixed order, empty ones left out. */
export function formatRoadmap(items) {
  const keys = ["id", "headline", "status", "type", "tags", "note", "created", "moves", "outline", "links"];
  const line = (item) => JSON.stringify(Object.fromEntries(keys
    .filter((k) => item[k] != null && item[k] !== "" && !(Array.isArray(item[k]) && !item[k].length))
    .map((k) => [k, item[k]])));
  return `{"items": [\n${ordered(items).map(line).join(",\n")}\n]}\n`;
}

export const nextId = (items) => `r${Math.max(0, ...items.map((item) => Number(item.id.slice(1)))) + 1}`;

const USAGE = "usage: roadmap.mjs add HEADLINE --note TEXT [--tags a,b] [--type T] [--link URL [--title T]] | note ID TEXT | move ID STATUS | outline ID LINE… | link ID URL [--title T] | tag ID a,b [--type T] | check";

function options(args) {
  const named = {};
  const plain = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i].startsWith("--")) named[args[i].slice(2)] = args[++i];
    else plain.push(args[i]);
  }
  return { named, plain };
}

/** One change to the file at `path`, dated `on`; returns what to print, or throws. */
export function command(args, { path = PATH, on = today() } = {}) {
  let text;
  try { text = readFileSync(path, "utf8"); } catch { text = '{"items": []}'; }
  const roadmap = parseRoadmap(text);
  const [verb, ...rest] = args;
  const { named, plain } = options(rest);
  const find = (id) => {
    const item = roadmap.items.find((i) => i.id === id);
    if (!item) throw new Error(`no item ${id}`);
    return item;
  };
  const tagsOf = (list) => String(list ?? "").split(",").map((t) => t.trim().toLowerCase()).filter(Boolean);
  if (named.type && !TYPES.includes(named.type)) throw new Error(`type is one of ${TYPES.join(", ")}`);
  let item;
  let said;
  switch (verb) {
    case "add": {
      if (!plain[0]) throw new Error("add needs a headline");
      item = { id: nextId(roadmap.items), headline: plain[0], status: "future", type: named.type ?? "external",
        tags: tagsOf(named.tags), note: String(named.note ?? "").trim(), created: on, moves: [], outline: [], links: [] };
      if (named.link) item.links.push({ title: named.title ?? named.link, url: named.link });
      roadmap.items.push(item);
      said = `added ${item.id}: ${item.headline}`;
      break;
    }
    case "move": {
      item = find(plain[0]);
      if (!STATUSES.includes(plain[1])) throw new Error(`move needs a status: ${STATUSES.join(", ")}`);
      if (plain[1] === item.status) return `${item.id} is already in ${item.status}`;
      item.status = plain[1];
      item.moves.push({ to: plain[1], on });
      said = `moved ${item.id} to ${item.status}: ${item.headline}`;
      break;
    }
    case "note":
      item = find(plain[0]);
      if (!plain[1]?.trim()) throw new Error("note needs its text");
      item.note = plain[1].trim();
      said = `noted ${item.id}`;
      break;
    case "outline":
      item = find(plain[0]);
      item.outline = plain.slice(1);
      said = `outlined ${item.id} in ${item.outline.length} lines`;
      break;
    case "link":
      item = find(plain[0]);
      if (!/^https?:\/\//.test(plain[1] ?? "")) throw new Error("link needs an http(s) url");
      item.links.push({ title: named.title ?? (commitOf(plain[1]) ? `${commitOf(plain[1]).repo}@${commitOf(plain[1]).sha.slice(0, 7)}` : plain[1]), url: plain[1] });
      said = `linked ${item.id} to ${plain[1]}`;
      break;
    case "tag":
      item = find(plain[0]);
      if (plain[1]) item.tags = tagsOf(plain[1]);
      if (named.type) item.type = named.type;
      said = `${item.id}: ${item.type}, ${item.tags.join(", ")}`;
      break;
    case "check": {
      const broken = checkRoadmap(roadmap);
      if (broken.length) throw new Error(broken.join("\n"));
      return `${roadmap.items.length} items; every rule kept`;
    }
    default:
      throw new Error(USAGE);
  }
  writeFileSync(path, formatRoadmap(roadmap.items));
  const broken = checkRoadmap(roadmap).filter((b) => b.startsWith(`${item.id} `));
  return [said, ...broken.map((b) => `  still to do: ${b}`)].join("\n");
}

// Run as a script, wherever it was copied to (a temporary folder may be behind a link).
if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  // The roadmap lives in the lab's GitHub issues now (the lab's
  // tools/roadmap-issues.mjs writes this file): only the archive of items from
  // before the move is edited here, and only on purpose.
  if (process.argv[2] !== "check" && process.env.ROADMAP_ARCHIVE !== "1") {
    console.error("The roadmap lives in the lab's GitHub issues now: https://github.com/msmsim/kinocomputing-lab/issues (labels now, next, later, future). This file is rebuilt from them; ROADMAP_ARCHIVE=1 edits the archive of items from before the move.");
    process.exit(2);
  }
  try {
    console.log(command(process.argv.slice(2)));
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
}
