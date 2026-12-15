import handler from "../../../netlify/functions/pay-link.mjs";
import { bindStorageEnv } from "../../../netlify/functions/lib/storage/index.mjs";

// Customer links are /pay/:code. The pay page then fetches
// /.netlify/functions/pay-link?code=.... Both must use this worker once the
// route is on, or the page keeps the Pages snapshot.
function toPayLinkRequest(request) {
  const url = new URL(request.url);
  const match = url.pathname.match(/^\/pay\/([^/]+)\/?$/);
  if (!match) return request;
  const code = decodeURIComponent(match[1]);
  const hint = url.searchParams.get("j") || "";
  url.pathname = "/.netlify/functions/pay-link";
  url.search = "";
  url.searchParams.set("code", code);
  if (hint) url.searchParams.set("j", hint);
  return new Request(url.toString(), request);
}

export default {
  async fetch(request, env) {
    bindStorageEnv(env);
    const res = await handler(toPayLinkRequest(request), env);
    const headers = new Headers(res.headers);
    headers.set("x-le-pay-source", "live-refresh");
    return new Response(res.body, {
      status: res.status,
      statusText: res.statusText,
      headers,
    });
  },
};
