// /api/search?q=…&in=…&limit=…: the results as JSON, best first, for
// programs. The whole index is at /search.json for those that would rather
// search it themselves.
import { SCOPES, resultJson } from "../../tools/search.mjs";
import { answer } from "../../tools/search-edge.mjs";

export async function onRequestGet(context) {
  const params = new URL(context.request.url).searchParams;
  const limit = Math.max(1, Math.min(100, Number.parseInt(params.get("limit") ?? "20", 10) || 20));
  const { query, scope, engine, found } = await answer(context, limit);
  const body = {
    query, scope, scopes: SCOPES.map((s) => s.id), index_updated: engine.updated,
    // Some of the words, not all, when nothing had all of them.
    partial: found.partial, count: found.counts[scope] ?? 0, counts: found.counts,
    results: found.results.map(resultJson),
    index: new URL("/search.json", context.request.url).href,
  };
  return new Response(`${JSON.stringify(body, null, 2)}\n`, {
    headers: { "Content-Type": "application/json; charset=utf-8", "Access-Control-Allow-Origin": "*", "Cache-Control": "public, max-age=300" },
  });
}
