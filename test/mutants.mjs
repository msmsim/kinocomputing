// Fooling the oracle: each mutant breaks one promised behaviour in a copy of
// tools/, and the oracle suite must fail against it. A mutant that survives is
// a hole in the oracle, not a pass. Run by hand.
//
//   node test/mutants.mjs [name…]
//   node test/mutants.mjs --since origin/main   those this change could affect
//
// --since REF picks, against REF (the working tree included): mutants whose
// code is on or beside a changed line in tools/; mutants that are new or whose
// mutation changed; mutants whose killing file changed; and all of them if
// the oracle itself (oracle.mjs, model.mjs, twin.mjs, conformance.mjs,
// histories.mjs) did. The Tests workflow runs this on every push, and every
// mutant weekly. Before any mutant, the files that will judge them must pass
// against the real tools, or the run stops: a kill by a failing test is none.
//
// The oracle's files run side by side, and a mutant stops at the first file
// that fails. test/mutants.json remembers which file killed each mutant; that
// file runs first, alone, next time, and the rest only if it passes, so
// several mutants can run at once (MUTANT_JOBS, default one per core). A
// mutant is capped at MUTANT_TIMEOUT_MS (default 300 s); one that hits the
// cap counts as survived.

import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import { join } from "node:path";

const REPO = new URL("..", import.meta.url).pathname;
const RUNS = process.env.ORACLE_RUNS ?? "120";
const FILES = ["test/oracle.test.mjs", "test/examples.test.mjs", "test/threads.test.mjs", "test/roadmap.test.mjs", "test/emphases.test.mjs", "test/licences.test.mjs", "test/search.test.mjs"];
const JOBS = Math.max(1, Number(process.env.MUTANT_JOBS ?? availableParallelism()));
const TIMEOUT_MS = Number(process.env.MUTANT_TIMEOUT_MS ?? 300_000);
const KILLERS_PATH = join(REPO, "test/mutants.json");
// name → { file, site }: the file that killed it, and a hash of the mutation.
const killers = existsSync(KILLERS_PATH) ? JSON.parse(readFileSync(KILLERS_PATH, "utf8")) : {};
const siteOf = (file, from, to) => createHash("sha256").update(`${file}\0${from}\0${to}`).digest("hex").slice(0, 12);
const ORACLE = ["test/oracle.mjs", "test/model.mjs", "test/twin.mjs", "test/conformance.mjs", "test/histories.mjs"];

const MUTANTS = {
  "version-time-always-page": ["blyg.mjs", "const at = paged > last.at ? paged : toUtc(now);", "const at = paged;"],
  "no-mass-withdrawal-guard": ["build-stream.mjs", "withdrawals > MAX_WITHDRAWALS && !massWithdrawal", "withdrawals > 99"],
  "feed-keeps-withdrawn-history": ["blyg.mjs", "(item.withdrawn ? item.entry.changelog.slice(-1) : item.entry.changelog)", "(item.entry.changelog)"],
  "change-note-dropped": ["blyg.mjs", "note: (fresh && note.changeNote) || null,", "note: null,"],
  "no-tombstone": ["build-stream.mjs", "else site.set(`${page}.html`, renderTombstone(entry, page));", "else {}"],
  "relative-urls-kept": ["blyg.mjs", "    if (/^[a-z][a-z0-9+.-]*:/i.test(url)) return whole;", "    return whole;"],
  "no-retitle-redirect": ["build-stream.mjs", "for (const old of [...(entry.moved_from ?? []), page]) {", "for (const old of [page]) {"],
  "no-head-links": ["build-stream.mjs", "updated = withVersions(withHeadLinks(updated, INDEX_PATH, entry.id), renderVersions(entry, note.path));", "updated = withVersions(updated, renderVersions(entry, note.path));"],
  "hash-of-html": ["blyg.mjs", "hash = contentHash(htmlToMarkdown(note.content, { quote: resolve }));", "hash = contentHash(note.content);"],
  "pin-not-on-unchanged": ["blyg.mjs", "    if (note.pin && fresh) {", "    if (note.pin && fresh && entry?.hash !== hash) {"],
  // Rewriting a pin with the bytes it already has is unobservable, so the
  // write-once rule is checked through what a rewrite would change: the time.
  "pin-doc-time-drifts": ["blyg.mjs", "        at: event.at,\n        note: event.note,", "        at: toUtc(Date.now() + 1000),\n        note: event.note,"],
  "version-on-rerender": ["blyg.mjs", "} else if (entry.hash !== hash || entry.withdrawn) {", "} else if (entry.hash !== hash || entry.withdrawn || fresh) {"],
  "site-links-open-new-tabs": ["build-stream.mjs", "return withAnalytics(withSameSiteLinks(withThemeHead(withSearchHead(html))));", "return withAnalytics(withThemeHead(withSearchHead(html)));"],
  "quotes-unnamed": ["build-stream.mjs", "From <a href=\"${href}\">${quotedTitle(slug, target.page)}</a>", "<a href=\"${href}\">quoted</a>"],
  "no-frozen-page": ["build-stream.mjs", "    site.set(name, renderPinned(entry, page, JSON.parse(source),", "    if (0) site.set(name, renderPinned(entry, page, JSON.parse(source),"],
  "frozen-title-not-promoted": ["build-stream.mjs", "    content, datetime_iso: pin.at, datetime: displayTime(pin.at),", "    content: pin.content_html, datetime_iso: pin.at, datetime: displayTime(pin.at),"],
  "generated-not-wrapped": ["blyg.mjs", "html: entry.generated ? `<div class=\"blyg-tk-gen\">\\n${html}\\n</div>` : html };", "html };"],
  // Not "generated-kept-on-endcap": an endcap's document is built without
  // provenance whatever the registry holds, and a return records the version
  // afresh, so keeping it is unobservable — an equivalent mutant.
  "generated-sticks-across-versions": ["blyg.mjs", "      else delete entry.generated;\n", "\n"],
  "requests-ship": ["build-stream.mjs", "updated = withoutChangeNote(withoutPinRequest(updated));", ""],
  // Threads and quotes (P21, P22): killed by threads.test.mjs and conformance.
  "quotes-not-baked": ["blyg.mjs", "const baked = entry.quotes?.length ? withQuotes(note.content, entry.quotes) : note.content;", "const baked = note.content;"],
  "quotes-follow-the-source": ["blyg.mjs", "    const current = items[note.slug];\n", "    const current = items[note.slug];\n    if (resolved.length) current.quotes = resolved;\n"],
  "republish-keeps-old-snapshot": ["blyg.mjs", "      if (resolved.length) entry.quotes = resolved;\n      else delete entry.quotes;\n", ""],
  "selection-unchecked": ["blyg.mjs", "if (!textContent(resolved[i].html).includes(exact)) throw", "if (false) throw"],
  "threads-quotable": ["blyg.mjs", "if (baseKind(target) !== \"fragment\") throw", "if (false) throw"],
  "fragments-quote": ["blyg.mjs", "if (quoted.length && kind !== \"thread\") throw", "if (false) throw"],
  "kind-follows-the-page": ["blyg.mjs", "const kind = entry ? baseKind(entry) :", "const kind = entry && !note.kind ? baseKind(entry) : note.kind ? note.kind :"],
  "no-registration-order": ["blyg.mjs", "const ordered = [...notes].sort((a, b) => quotes(a) - quotes(b));", "const ordered = notes;"],
  // Not "endcap-keeps-transclusions": withdrawal drops the registry's quotes
  // and a return re-resolves them, so an endcap has none to keep — equivalent.
  "partial-as-whole": ["blyg.mjs", "        resolved[i].exact = exact;\n", "\n"],
  "placeholder-ships": ["build-stream.mjs", "  note.content = baked ?? note.content.replace(", "  note.content = note.content ?? note.content.replace("],
  // The roadmap (tools/roadmap.mjs): killed by roadmap.test.mjs.
  "roadmap-now-unplanned": ["roadmap.mjs", "if (item.status === \"now\" && !item.outline.length)", "if (false)"],
  "roadmap-done-uncommitted": ["roadmap.mjs", "if (item.status === \"done\" && item.id.startsWith(\"r\") && !item.links.some((l) => commitOf(l.url)))", "if (false)"],
  "roadmap-unexplained": ["roadmap.mjs", "if (item.status !== \"done\" && !item.note) broken.push", "if (false) broken.push"],
  "roadmap-notes-sprawl": ["roadmap.mjs", "if (item.note.length > NOTE_MOST) broken.push", "if (false) broken.push"],
  "roadmap-note-hidden": ["build-stream.mjs", "...(item.note ? [`<br><span class=\"note\">${esc(item.note)}</span>`] : []),", ""],
  // Search: killed by search.test.mjs.
  "search-typos-everywhere": ["search.mjs", "      if (spelt && quality === TYPO) continue;\n", ""],
  "search-any-word": ["search.mjs", "  let found = gather(terms.length);", "  let found = gather(1);"],
  "search-unescaped": ["search.mjs", "    out += escapeHtml(source.slice(at, m.index)) + `<mark>", "    out += source.slice(at, m.index) + `<mark>"],
  "search-no-roadmap": ["build-stream.mjs", "    items.push({ id: `roadmap-${item.id}`", "    void ({ id: `roadmap-${item.id}`"],
  "search-no-head-link": ["build-stream.mjs", "withThemeHead(withSearchHead(html))", "withThemeHead(html)"],
  "search-not-in-manifest": ["blyg.mjs", "    ...(site.search ? { search: site.search } : {}),\n", ""],
  // The licences, said in the footer and the manifest: killed by licences.test.mjs.
  "licence-footer-gone": ["build-stream.mjs", "    `<a class=\"licence\" href=\"${LICENSE_DOC}\">Writing CC BY 4.0 · code MIT · data CC0</a>`,\n", ""],
  "manifest-licence-gone": ["blyg.mjs", "    ...(site.licenses ? { license: site.licenses.writing.url, licenses: site.licenses } : {}),\n", ""],
  // About's nod to the emphases: killed by emphases.test.mjs.
  "emphases-no-nod": ["build-stream.mjs", "${note.content}${missionSection()}${emphasesNod()}", "${note.content}${missionSection()}"],
  // Not "emphases-in-the-note": the blyg versions a note's source, never the
  // content drawn on its page, so the nod can't make a version — equivalent.
  "mission-unsaid": ["build-stream.mjs", "${note.content}${missionSection()}${emphasesNod()}", "${note.content}${emphasesNod()}"],
  "emphases-no-home": ["build-stream.mjs", "...(EMPHASES.kept ? [", "...(false ? ["],
  "roadmap-status-drifts": ["roadmap.mjs", "if (where !== item.status)", "if (false)"],
  "roadmap-moves-unordered": ["roadmap.mjs", "else if (move.on < last)", "else if (false)"],
  "roadmap-arrival-doubled": ["roadmap.mjs", "...(item.moves[0]?.on === item.created ? [] : [", "...(false ? [] : ["],
  "roadmap-moves-forgotten": ["roadmap.mjs", "      item.moves.push({ to: plain[1], on });\n", ""],
  "roadmap-outline-flat": ["build-stream.mjs", "if (level > depth) { html += \"<ul><li>\".repeat(level - depth); depth = level; }", "if (depth === 0) { html += \"<ul><li>\"; depth = 1; }"],
  "roadmap-not-a-hopper": ["build-stream.mjs", "BLYG.hoppers = [READING, ROADMAP].map(", "BLYG.hoppers = [READING].map("],
};

/** One oracle file against a mutant's tools: resolves true if it passes. */
function runFile(tools, file, stops, runs = RUNS) {
  return new Promise((resolve) => {
    // Its own process group, so a stop takes the builds it started with it.
    const child = spawn(process.execPath, ["--test", "--test-reporter=tap", file], {
      cwd: REPO, detached: true, stdio: ["ignore", "pipe", "ignore"], env: { ...process.env, ORACLE_TOOLS: tools, ORACLE_RUNS: runs },
    });
    const stop = () => { try { process.kill(-child.pid, "SIGKILL"); } catch {} };
    stops.push(stop);
    let failed = false;
    let tail = "";
    child.stdout.on("data", (chunk) => {
      // Matched before trimming: a big chunk can carry the line well back.
      const seen = tail + chunk;
      if (!failed && /^\s*not ok /m.test(seen)) { failed = true; stop(); }
      tail = seen.slice(-4000);
    });
    child.on("close", (code) => resolve(!failed && code === 0));
  });
}

/** Files side by side until one fails: that file, null if all passed, or "timed out". */
function firstFailure(tools, files, runs = RUNS) {
  return new Promise((resolve) => {
    const stops = [];
    let done = false;
    let left = files.length;
    const finish = (value) => { if (done) return; done = true; clearTimeout(timer); stops.forEach((s) => s()); resolve(value); };
    const timer = setTimeout(() => finish("timed out"), TIMEOUT_MS);
    for (const file of files) runFile(tools, file, stops, runs).then((passed) => (!passed ? finish(file) : --left === 0 && finish(null)));
  });
}

async function worker(queue, results) {
  for (let next = queue.shift(); next; next = queue.shift()) {
    const [name, [file, from, to]] = next;
    const dir = mkdtempSync(join(tmpdir(), `mutant-${name}-`));
    try {
      cpSync(join(REPO, "tools"), dir, { recursive: true });
      const path = join(dir, file);
      const source = readFileSync(path, "utf8");
      if (!source.includes(from)) {
        results.push([name, "STALE (the code it mutates has changed)"]);
        console.log(`${name}: ${results.at(-1)[1]}`);
        continue;
      }
      writeFileSync(path, source.replace(from, to));
      const started = Date.now();
      const known = FILES.includes(killers[name]?.file) ? killers[name].file : null;
      let killer = known ? await firstFailure(dir, [known]) : null;
      if (!killer) killer = await firstFailure(dir, FILES.filter((f) => f !== known));
      const killed = killer && killer !== "timed out";
      if (killed) killers[name] = { file: killer, site: siteOf(file, from, to) };
      results.push([name, killed ? `killed by ${killer.slice(5)}` : killer === "timed out" ? "TIMED OUT" : "SURVIVED"]);
      console.log(`${name}: ${results.at(-1)[1]} (${((Date.now() - started) / 1000).toFixed(1)}s)${reasons.has(name) ? ` [${reasons.get(name)}]` : ""}`);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
}

/** Lines changed since `ref`, by file, numbered as they are now. */
function changedLines(ref) {
  const diff = execFileSync("git", ["diff", "-U0", "--no-color", ref, "--", "."], { cwd: REPO, encoding: "utf8", maxBuffer: 64 << 20 });
  const changed = new Map();
  let file = null;
  for (const line of diff.split("\n")) {
    const f = line.match(/^\+\+\+ (?:b\/(.*)|\/dev\/null)$/);
    if (f) { file = f[1] ?? null; if (file && !changed.has(file)) changed.set(file, new Set()); continue; }
    const h = line.match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/);
    if (h && file) {
      const start = Number(h[1]);
      const count = h[2] === undefined ? 1 : Number(h[2]);
      for (let n = Math.max(1, start); n < start + Math.max(count, 1); n++) changed.get(file).add(n);
    }
  }
  return changed;
}

/** Why a mutant needs running for these changes, or null. */
function reasonFor(name, [file, from, to], changed) {
  const known = killers[name];
  if (!known?.file || known.site !== siteOf(file, from, to)) return "new or changed";
  if (ORACLE.some((f) => changed.has(f))) return "the oracle changed";
  const lines = changed.get(`tools/${file}`);
  if (lines) {
    const source = readFileSync(join(REPO, "tools", file), "utf8");
    const at = source.indexOf(from);
    if (at === -1) return "its code changed";
    const first = source.slice(0, at).split("\n").length;
    const last = first + from.split("\n").length - 1;
    for (let n = first - 3; n <= last + 3; n++) if (lines.has(n)) return "its code changed";
  }
  if (changed.has(known.file)) return "its test changed";
  return null;
}

const args = process.argv.slice(2);
const since = args.includes("--since") ? args[args.indexOf("--since") + 1] : null;
const only = args.filter((a, i) => a !== "--since" && args[i - 1] !== "--since");
let queue = Object.entries(MUTANTS).filter(([name]) => !only.length || only.includes(name));
const reasons = new Map();
if (since) {
  const changed = changedLines(since);
  queue = queue.filter(([name, m]) => {
    const why = reasonFor(name, m, changed);
    if (why) reasons.set(name, why);
    return why;
  });
  const counts = {};
  for (const why of reasons.values()) counts[why] = (counts[why] ?? 0) + 1;
  console.log(`${queue.length} of ${Object.keys(MUTANTS).length} mutants for changes since ${since}${queue.length ? `: ${Object.entries(counts).map(([w, n]) => `${n} ${w}`).join(", ")}` : ""}`);
}
const results = [];
const started = Date.now();
// First, with no mutant: the files that will judge them must pass against
// the real tools, or every "kill" means nothing.
if (queue.length) {
  const dir = mkdtempSync(join(tmpdir(), "mutant-baseline-"));
  try {
    cpSync(join(REPO, "tools"), dir, { recursive: true });
    const judges = queue.every(([name]) => FILES.includes(killers[name]?.file)) ? [...new Set(queue.map(([name]) => killers[name].file))] : FILES;
    // The suite's own number of histories: enough to show the oracle passes.
    const failing = await firstFailure(dir, judges, "25");
    if (failing) {
      console.log(`The oracle fails with no mutant (${failing}); fix that before judging mutants.`);
      process.exit(2);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
await Promise.all(Array.from({ length: Math.min(JOBS, queue.length) }, () => worker(queue, results)));
writeFileSync(KILLERS_PATH, `${JSON.stringify(Object.fromEntries(Object.entries(killers).filter(([n, k]) => n in MUTANTS && typeof k === "object").sort(([a], [b]) => a.localeCompare(b))), null, 2)}\n`);
const survived = results.filter(([, r]) => !r.startsWith("killed"));
console.log(`\n${results.length - survived.length}/${results.length} mutants killed in ${((Date.now() - started) / 1000).toFixed(0)}s`);
process.exit(survived.length ? 1 : 0);
