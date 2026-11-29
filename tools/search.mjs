// Search (README, "Search"): one module, three users. The build checks the
// index with it, the search page runs it in the reader's browser (published
// as /search.mjs), and the Cloudflare function behind /search and
// /api/search runs it at the edge, for readers without scripts and for
// agents. So a query finds the same things wherever it's asked. No
// dependencies, nothing Node-only: it has to run in all three places.
//
// The index (/search.json) is rebuilt with every deploy, so it grows with
// each night's notes, the reading list and the roadmap: every item is
// { id, scope, kind, title, url, date, summary, tags, text }, and `link` for
// a reading item, the page it points at.
//
// Ranking: every word must match somewhere (if none of the items has all of
// them, the ones with most of them, said as such); a word matches exactly,
// as the start of a longer word (as you type), as a longer form of a shorter
// one (plurals), or, for a word the index doesn't know, with a typo; a match in the title counts most, then the
// tags and summary, then the text; a title holding the whole query first;
// newer breaks near-ties.

export const SCOPES = [
  { id: "all", title: "All" },
  { id: "notes", title: "Notes" },
  { id: "tracker", title: "Tracker" },
  { id: "reading", title: "Reading" },
  { id: "roadmap", title: "Roadmap" },
];

const FIELDS = { title: 8, tags: 3, summary: 3, text: 1 };
const STOP = new Set("a an and are as at be but by for from has have how in into is it its of on or that the their this to was what when where which who why will with".split(" "));
// How much each kind of match is worth.
const EXACT = 1, STEM = 0.85, PREFIX = 0.7, TYPO = 0.4;

/** Lower case, accents off, quotes straight. */
export const normalise = (text) => String(text ?? "").normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[’‘]/g, "'");
/** The words in a text. */
export const tokens = (text) => normalise(text).match(/[\p{L}\p{N}]+/gu) ?? [];

/** The query's words: stop words left out, unless that would leave none. */
export function termsOf(query) {
  const all = [...new Set(tokens(query))];
  const kept = all.filter((t) => !STOP.has(t));
  return kept.length ? kept : all;
}

/** Edits between a and b, or more than `most` if it's more (stops early). */
export function within(a, b, most) {
  if (Math.abs(a.length - b.length) > most) return false;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i += 1) {
    const row = [i];
    let best = i;
    for (let j = 1; j <= b.length; j += 1) {
      row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (row[j] < best) best = row[j];
    }
    if (best > most) return false;
    prev = row;
  }
  return prev[b.length] <= most;
}

/** How well a word of the index answers a word of the query: 0 for not at all. */
export function matchOf(term, word) {
  if (word === term) return EXACT;
  if (term.length >= 2 && word.startsWith(term)) return PREFIX;
  if (word.length >= 4 && term.startsWith(word) && term.length - word.length <= 2) return STEM;
  if (term.length >= 4 && word.length >= 4 && within(term, word, term.length >= 8 ? 2 : 1)) return TYPO;
  return 0;
}

/** An index, ready to search: each word, and the items it's in, weighted by where. */
export function prepare(index) {
  const items = index.items ?? [];
  const postings = new Map();
  items.forEach((item, i) => {
    const weights = new Map();
    for (const [field, weight] of Object.entries(FIELDS)) {
      const counts = new Map();
      for (const word of tokens(field === "tags" ? (item.tags ?? []).concat(item.kind ?? "").join(" ") : item[field])) counts.set(word, (counts.get(word) ?? 0) + 1);
      for (const [word, n] of counts) weights.set(word, (weights.get(word) ?? 0) + weight * (1 + Math.log(n)));
    }
    for (const [word, w] of weights) {
      if (!postings.has(word)) postings.set(word, []);
      postings.get(word).push([i, w]);
    }
  });
  const newest = items.reduce((m, item) => (item.date > m ? item.date : m), "");
  return { items, postings, words: [...postings.keys()], newest, updated: index.updated ?? newest };
}

const days = (a, b) => (Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86_400_000;

/**
 * The results for `query` in `scope`: { terms, partial, counts, results },
 * counts by scope (for the scope bar), results best first, each
 * { item, score, words } (the index's words that matched, to highlight).
 */
export function search(engine, query, { scope = "all", limit = 50 } = {}) {
  const terms = termsOf(query);
  const counts = Object.fromEntries(SCOPES.map((s) => [s.id, 0]));
  if (!terms.length) return { terms, partial: false, counts, results: [] };
  // For each term: item → its best score, and the words that matched.
  const perTerm = terms.map((term) => {
    const hits = new Map();
    // Typos only for a word the index doesn't have, nor anything starting
    // with it: "photon" finds photonic, not phonon.
    const matches = engine.words.map((word) => [word, matchOf(term, word)]).filter(([, quality]) => quality);
    const spelt = matches.some(([, quality]) => quality > TYPO);
    for (const [word, quality] of matches) {
      if (spelt && quality === TYPO) continue;
      for (const [i, w] of engine.postings.get(word)) {
        const hit = hits.get(i) ?? { score: 0, words: new Set() };
        hit.score = Math.max(hit.score, quality * w);
        hit.words.add(word);
        hits.set(i, hit);
      }
    }
    return hits;
  });
  const gather = (need) => {
    const found = new Map();
    perTerm.forEach((hits) => {
      for (const [i, hit] of hits) {
        const f = found.get(i) ?? { score: 0, words: new Set(), terms: 0 };
        f.score += hit.score;
        f.terms += 1;
        hit.words.forEach((w) => f.words.add(w));
        found.set(i, f);
      }
    });
    return [...found].filter(([, f]) => f.terms >= need);
  };
  let found = gather(terms.length);
  const partial = !found.length && terms.length > 1;
  if (partial) found = gather(1);
  const phrase = normalise(query).trim();
  const ranked = found.map(([i, f]) => {
    const item = engine.items[i];
    let score = f.score * (partial ? f.terms / terms.length : 1);
    if (phrase.length > 2 && normalise(item.title).includes(phrase)) score += 20;
    // Newer first among near-equals: up to a fifth more for this year's.
    if (item.date && engine.newest) score *= 1 + 0.2 * Math.max(0, 1 - days(engine.newest, item.date) / 365);
    return { item, score, words: f.words, terms: f.terms };
  }).sort((a, b) => b.terms - a.terms || b.score - a.score || String(b.item.date).localeCompare(String(a.item.date)) || a.item.title.localeCompare(b.item.title));
  for (const r of ranked) { counts.all += 1; counts[r.item.scope] = (counts[r.item.scope] ?? 0) + 1; }
  const results = ranked.filter((r) => scope === "all" || r.item.scope === scope).slice(0, limit);
  return { terms, partial, counts, results };
}

export const escapeHtml = (text) => String(text ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** `text` as HTML, each word that starts with one of `words` marked. */
export function highlight(text, words) {
  const list = [...words].filter(Boolean).sort((a, b) => b.length - a.length);
  if (!list.length) return escapeHtml(text);
  const re = new RegExp(`(?<![\\p{L}\\p{N}])(?:${list.map(escapeRegExp).join("|")})[\\p{L}\\p{N}]*`, "giu");
  let out = "";
  let at = 0;
  const source = String(text ?? "");
  // Matched on the accent-free form; the original's characters are shown.
  const plainForm = source.normalize("NFKD").length === source.length ? normalise(source) : null;
  for (const m of (plainForm ?? source).matchAll(re)) {
    out += escapeHtml(source.slice(at, m.index)) + `<mark>${escapeHtml(source.slice(m.index, m.index + m[0].length))}</mark>`;
    at = m.index + m[0].length;
  }
  return out + escapeHtml(source.slice(at));
}

/** A line from the item around its first match, about `length` characters. */
export function snippet(item, words, length = 220) {
  // The summary is often the text's opening: then the text alone.
  const lead = normalise(item.summary ?? "").replace(/…$/, "").trim();
  const text = (lead && normalise(item.text ?? "").startsWith(lead.slice(0, 60)) ? [item.text] : [item.summary, item.text])
    .filter(Boolean).join(" … ").replace(/\s+/g, " ").trim();
  if (!text) return "";
  const lower = normalise(text);
  let first = -1;
  for (const w of words) {
    const m = lower.match(new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(w)}`, "u"));
    if (m && (first === -1 || m.index < first)) first = m.index;
  }
  if (first === -1 || first < length * 0.6) return text.length > length ? `${text.slice(0, text.lastIndexOf(" ", length))} …` : text;
  const start = text.indexOf(" ", Math.max(0, first - 60)) + 1;
  const piece = text.slice(start, start + length);
  return `… ${piece.length < text.length - start ? `${piece.slice(0, piece.lastIndexOf(" "))} …` : piece}`;
}

const dateLabel = (date) => {
  if (!/^\d{4}-\d{2}-\d{2}/.test(String(date ?? ""))) return "";
  const [y, m, d] = date.slice(0, 10).split("-").map(Number);
  return `${d} ${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][m - 1]} ${y}`;
};

/** A plain result, for programs: what /api/search answers with. */
export const resultJson = (r) => ({
  title: r.item.title, url: r.item.url, ...(r.item.link ? { link: r.item.link } : {}),
  scope: r.item.scope, kind: r.item.kind, date: r.item.date, summary: r.item.summary ?? "", snippet: snippet(r.item, r.words),
});

/** What the status line says about a search. */
export function statusOf(query, found, scope) {
  if (!termsOf(query).length) return "";
  const n = found.results.length;
  const where = scope === "all" ? "" : ` in ${SCOPES.find((s) => s.id === scope)?.title ?? scope}`;
  if (!found.counts.all) return `No results for “${query.trim()}”.`;
  if (!n) return `No results for “${query.trim()}”${where}; ${found.counts.all} in All.`;
  return `${n === 1 ? "1 result" : `${n}${n >= 50 ? "+" : ""} results`}${where}${found.partial ? `, with some of your words: nothing has all of them` : ""}.`;
}

/** The results as HTML, the same in the browser and from the edge. The site's pages open other sites in a new tab (<base target="_blank">), so its own links say _self. */
export function resultsHtml(found, query, scope = "all") {
  if (!termsOf(query).length) return "";
  if (!found.results.length) {
    const tips = [
      "Check the spelling, or try fewer or more general words.",
      ...(scope !== "all" && found.counts.all ? [`Search <a href="?q=${encodeURIComponent(query)}" target="_self">everything</a>: ${found.counts.all} result${found.counts.all === 1 ? "" : "s"} there.`] : []),
      'Or browse the <a href="/tracker" target="_self">Tracker</a>, the <a href="/reading" target="_self">Reading</a> list or the <a href="/roadmap" target="_self">Roadmap</a>.',
    ];
    return `<ul class="search-tips">${tips.map((t) => `<li>${t}</li>`).join("")}</ul>`;
  }
  return `<ol class="search-results">${found.results.map((r) => {
    const meta = [r.item.kind, dateLabel(r.item.date)].filter(Boolean).map(escapeHtml).join(" · ");
    const away = r.item.link ? ` <a class="away" href="${escapeHtml(r.item.link)}">${escapeHtml(new URL(r.item.link).hostname.replace(/^www\./, ""))} ↗</a>` : "";
    return `<li><a class="result" href="${escapeHtml(r.item.url)}" target="_self">${highlight(r.item.title, r.words)}</a>${away}<br><span class="meta">${meta}</span><br><span class="snippet">${highlight(snippet(r.item, r.words), r.words)}</span></li>`;
  }).join("")}</ol>`;
}
