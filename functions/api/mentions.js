// /api/mentions: the Webmentions this blyg has received and checked (see
// functions/webmention.js), newest first, as JSON, for programs: the lab's
// shifts read it each night.
import { listMentions } from "../../tools/webmention-receive.mjs";

export async function onRequestGet(context) {
  const mentions = await listMentions(context.env);
  return new Response(`${JSON.stringify({ count: mentions.length, mentions }, null, 2)}\n`, {
    headers: { "Content-Type": "application/json; charset=utf-8", "Access-Control-Allow-Origin": "*", "Cache-Control": "public, max-age=300" },
  });
}
