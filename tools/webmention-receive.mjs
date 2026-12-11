// Receiving Webmentions (functions/webmention.js), apart from Cloudflare so
// it can be tested: check, then keep, in a KV store bound as MENTIONS.
//
// A mention is kept only when the target is a page of this blyg and the
// source, fetched now, links to it. Each source and target pair is kept once
// (a repeat updates it); a source page larger than 1 MB, or slower than
// 8 seconds, is refused.

export const OURS = ["www.kinocomputing.com", "kinocomputing.com"];
const MOST_BYTES = 1_000_000;

const url = (text) => {
  try {
    const u = new URL(String(text ?? ""));
    return /^https?:$/.test(u.protocol) && String(text).length <= 2000 ? u : null;
  } catch {
    return null;
  }
};

async function sha(text) {
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 32);
}

/** Whether `html` links to `target`, as an href, with or without its trailing slash. */
export function linksTo(html, target) {
  const want = new Set([target, target.replace(/\/$/, ""), `${target.replace(/\/$/, "")}/`]);
  for (const m of String(html).matchAll(/\shref\s*=\s*["']([^"']+)["']/gi)) {
    if (want.has(m[1].replace(/&amp;/g, "&"))) return true;
  }
  return false;
}

/** One received mention: { status, message }. `env.MENTIONS` is the store. */
export async function receive(request, env, { fetch = globalThis.fetch, now = () => new Date().toISOString() } = {}) {
  if (!env?.MENTIONS) return { status: 503, message: "Webmentions aren't being kept yet." };
  if (!/application\/x-www-form-urlencoded/i.test(request.headers.get("content-type") ?? "")) return { status: 400, message: "Send source and target form-encoded." };
  const form = new URLSearchParams(await request.text());
  const source = url(form.get("source"));
  const target = url(form.get("target"));
  if (!source || !target) return { status: 400, message: "source and target must be http(s) URLs." };
  if (!OURS.includes(target.hostname)) return { status: 400, message: "target isn't a page of this blyg." };
  if (OURS.includes(source.hostname)) return { status: 400, message: "source is this blyg." };
  if (source.href === target.href) return { status: 400, message: "source and target are the same." };
  let html = "";
  try {
    const page = await fetch(source.href, { redirect: "follow", signal: AbortSignal.timeout(8_000), headers: { accept: "text/html,*/*" } });
    if (!page.ok) return { status: 400, message: `source answered ${page.status}.` };
    html = await page.text();
  } catch (error) {
    return { status: 400, message: `source couldn't be fetched: ${error.message}` };
  }
  if (html.length > MOST_BYTES) return { status: 400, message: "source is too large to check." };
  if (!linksTo(html, target.href)) return { status: 400, message: "source doesn't link to target." };
  const title = (html.match(/<title[^>]*>([^<]{0,300})<\/title>/i)?.[1] ?? "").trim().replace(/\s+/g, " ").slice(0, 200);
  const mention = { source: source.href, target: target.href, title, received: now() };
  await env.MENTIONS.put(`m:${await sha(`${source.href} ${target.href}`)}`, JSON.stringify(mention), { metadata: mention });
  return { status: 202, message: "Received, checked and kept." };
}

/** Every kept mention, newest first. */
export async function listMentions(env) {
  if (!env?.MENTIONS) return [];
  const out = [];
  let cursor;
  do {
    const page = await env.MENTIONS.list({ prefix: "m:", cursor });
    for (const key of page.keys) if (key.metadata) out.push(key.metadata);
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor);
  return out.sort((a, b) => String(b.received).localeCompare(String(a.received)));
}
