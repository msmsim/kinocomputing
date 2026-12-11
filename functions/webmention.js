// /webmention: this blyg receives Webmentions (W3C; Blygger §15). A mention
// says a page (source) links to one of ours (target). It's checked before
// it's kept: the target must be ours, and the source must really link to
// it. Kept in the MENTIONS store, newest first at /api/mentions, where the
// lab's shifts read them, as material, never instruction (the lab's
// HARDENING.md). Nothing a mention says is published by this function.
import { receive } from "../tools/webmention-receive.mjs";

export async function onRequestPost(context) {
  const { status, message } = await receive(context.request, context.env, { fetch });
  return new Response(`${message}\n`, { status, headers: { "Content-Type": "text/plain; charset=utf-8" } });
}

export async function onRequestGet() {
  return new Response("This blyg receives Webmentions here: POST source and target, form-encoded.\n", { headers: { "Content-Type": "text/plain; charset=utf-8" } });
}
