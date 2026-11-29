// What the two search functions share (README, "Search"): the index, read
// from the deploy itself, prepared once per worker, and the query from the
// address. The engine is the same module the page runs (tools/search.mjs).
import { prepare, search, SCOPES } from "./search.mjs";

let cached = null;

/** The prepared index, from this deploy's /search.json. */
export async function engineFor(context) {
  const url = new URL("/search.json", context.request.url);
  if (cached?.origin === url.origin) return cached.engine;
  const response = await context.env.ASSETS.fetch(url);
  if (!response.ok) throw new Error(`search.json: ${response.status}`);
  const engine = prepare(await response.json());
  cached = { origin: url.origin, engine };
  return engine;
}

/** The query and scope from the address, and the results. */
export async function answer(context, limit) {
  const params = new URL(context.request.url).searchParams;
  const query = (params.get("q") ?? "").slice(0, 200);
  const scope = SCOPES.some((s) => s.id === params.get("in")) ? params.get("in") : "all";
  const engine = await engineFor(context);
  return { query, scope, engine, found: search(engine, query, { scope, limit }) };
}

export const forget = () => { cached = null; };
