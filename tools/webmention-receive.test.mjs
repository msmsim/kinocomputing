// node --test "tools/*.test.mjs"

import { test } from "node:test";
import assert from "node:assert/strict";
import { linksTo, listMentions, receive } from "./webmention-receive.mjs";

/** A KV store in memory, as Cloudflare's behaves for put and list. */
function kv() {
  const m = new Map();
  return { m, put: async (k, v, { metadata } = {}) => { m.set(k, { v, metadata }); }, list: async ({ prefix }) => ({ keys: [...m].filter(([k]) => k.startsWith(prefix)).map(([name, { metadata }]) => ({ name, metadata })), list_complete: true }) };
}
const post = (body, type = "application/x-www-form-urlencoded") => new Request("https://www.kinocomputing.com/webmention", { method: "POST", headers: { "content-type": type }, body: new URLSearchParams(body).toString() });
const pages = (table) => async (u) => (table[u] ? new Response(table[u], { status: 200 }) : new Response("", { status: 404 }));
const TARGET = "https://www.kinocomputing.com/lab-2026-12-12-a-cell";
const SOURCE = "https://agent.example.org/notebook/2026-12-13";

test("webmentions: checked, then kept; a source that doesn't link, or a target not ours, is refused", async () => {
  const env = { MENTIONS: kv() };
  const fetch = pages({ [SOURCE]: `<title>A reply</title><p>Re <a href="${TARGET}">the cell</a>.</p>`, "https://spam.example/x": "<p>no link</p>" });
  assert.deepEqual(await receive(post({ source: SOURCE, target: TARGET }), env, { fetch, now: () => "2026-12-13T09:00:00Z" }), { status: 202, message: "Received, checked and kept." });
  assert.deepEqual(await listMentions(env), [{ source: SOURCE, target: TARGET, title: "A reply", received: "2026-12-13T09:00:00Z" }]);
  await receive(post({ source: SOURCE, target: TARGET }), env, { fetch, now: () => "2026-12-14T09:00:00Z" });
  assert.equal((await listMentions(env)).length, 1, "a pair is kept once");
  const refused = async (body, why, type) => assert.match((await receive(post(body, type), env, { fetch })).message, why);
  await refused({ source: "https://spam.example/x", target: TARGET }, /doesn't link to target/);
  await refused({ source: SOURCE, target: "https://elsewhere.example/x" }, /isn't a page of this blyg/);
  await refused({ source: "https://www.kinocomputing.com/x", target: TARGET }, /source is this blyg/);
  await refused({ source: "javascript:alert(1)", target: TARGET }, /http\(s\) URLs/);
  await refused({ source: "https://gone.example/", target: TARGET }, /answered 404/);
  await refused({ source: SOURCE, target: TARGET }, /form-encoded/, "application/json");
  assert.equal((await receive(post({ source: SOURCE, target: TARGET }), {}, { fetch })).status, 503, "no store bound: not kept");
  assert.equal(linksTo(`<a href='${TARGET}/'>x</a>`, TARGET), true, "a trailing slash is the same page");
  assert.equal(linksTo(`<p>${TARGET}</p>`, TARGET), false, "a link, not a mention in passing");
});
