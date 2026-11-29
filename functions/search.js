// /search?q=…: the search page with its results already in it, so a reader
// without scripts, or an agent reading the page, gets them too. With no
// query, the page as it is; the page's own script takes over in a browser.
import { escapeHtml, resultsHtml, statusOf } from "../tools/search.mjs";
import { answer } from "../tools/search-edge.mjs";

export async function onRequestGet(context) {
  const page = await context.env.ASSETS.fetch(new URL("/search", context.request.url));
  const params = new URL(context.request.url).searchParams;
  if (!params.get("q")?.trim() || !page.ok) return page;
  const { query, scope, found } = await answer(context, 50);
  let html = await page.text();
  html = html
    .replace('<input id="q" name="q" type="search"', `<input id="q" name="q" type="search" value="${escapeHtml(query)}"`)
    .replace('<input id="in" name="in" type="hidden" value="all">', `<input id="in" name="in" type="hidden" value="${scope}">`)
    .replace("<!-- status -->", escapeHtml(statusOf(query, found, scope)))
    .replace("<!-- results -->", resultsHtml(found, query, scope))
    .replace(/<button type="button" value="([a-z]+)" aria-pressed="(?:true|false)">/g, (m, v) => `<button type="button" value="${v}" aria-pressed="${v === scope}">`)
    .replace('<div id="search-start">', '<div id="search-start" hidden>')
    .replace(/<title>[^<]*<\/title>/, `<title>${escapeHtml(query)}: Search Kinocomputing</title>`);
  return new Response(html, {
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "public, max-age=300", "X-Robots-Tag": "noindex" },
  });
}
