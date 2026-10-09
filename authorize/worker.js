import PAGE from "./index.html";

const HTML_HEADERS = {
  "content-type": "text/html; charset=utf-8",
  "cache-control": "no-store, no-cache, must-revalidate, max-age=0",
  "x-le-authorize-form": "1",
};

function isAuthorizePath(pathname) {
  return pathname === "/authorize" || pathname === "/authorize/" || pathname.startsWith("/authorize/");
}

export default {
  async fetch(request) {
    const url = new URL(request.url);
    if (request.method === "GET" && isAuthorizePath(url.pathname)) {
      if (url.pathname === "/authorize") {
        url.pathname = "/authorize/";
        return Response.redirect(url.toString(), 302);
      }
      return new Response(PAGE, { headers: HTML_HEADERS });
    }
    return fetch(request);
  },
};
