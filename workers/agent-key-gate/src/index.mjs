import {
  classifyPresentedAgentKey,
  readPresentedAgentKey,
} from "../../../netlify/functions/lib/agentKeyGate.mjs";
import { mergeNewerJobs, mergeNewerOverlay } from "./saveGuard.mjs";

// Sits in front of the app functions. A junk x-le-agent-key never reaches job data.
// No header → unchanged (the office page loads this way), except a full-book
// save is merged so an older copy cannot roll a newer save back.
// A fleet key is fetched from the Pages hostname. An office key is stripped
// and passed to the same origin, because that hostname only redirects back.
const PAGES_ORIGIN = "https://leelectrical-cf.pages.dev";
const PASS = "x-le-save-guard-pass";

function deny() {
  return new Response(JSON.stringify({ ok: false, error: "unauthorized" }), {
    status: 401,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "access-control-allow-origin": "*",
    },
  });
}

function originRequest(request, { stripKey, body }) {
  const incoming = new URL(request.url);
  const target = new URL(incoming.pathname + incoming.search, PAGES_ORIGIN);
  const headers = new Headers(request.headers);
  headers.delete("host");
  headers.set(PASS, "1");
  if (stripKey) headers.delete("x-le-agent-key");
  if (body !== undefined) headers.delete("content-length");
  const init = { method: request.method, headers, redirect: "manual" };
  if (body !== undefined) init.body = body;
  else if (request.method !== "GET" && request.method !== "HEAD") init.body = request.body;
  return new Request(target, init);
}

function sameOriginRequest(request, body) {
  const headers = new Headers(request.headers);
  headers.set(PASS, "1");
  if (body !== undefined) headers.delete("content-length");
  const init = { method: request.method, headers, redirect: "manual" };
  if (body !== undefined) init.body = body;
  else if (request.method !== "GET" && request.method !== "HEAD") init.body = request.body;
  return new Request(request.url, init);
}

function pathOf(request) {
  return new URL(request.url).pathname;
}

function isState(request) {
  return pathOf(request).endsWith("/.netlify/functions/state");
}

function isJobs(request) {
  return pathOf(request).endsWith("/.netlify/functions/jobsdata");
}

async function readJson(url) {
  const res = await fetch(url, {
    headers: {
      accept: "application/json",
      [PASS]: "1",
      "user-agent": "Mozilla/5.0",
      origin: "https://www.leelectrical.us",
    },
  });
  if (!res.ok) return null;
  return res.json();
}

function mark(res, extra) {
  const headers = new Headers(res.headers);
  headers.set("x-le-save-guard", "1");
  headers.delete("content-length");
  if (extra) {
    for (const [k, v] of Object.entries(extra)) headers.set(k, v);
  }
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}

// Returns a Response when this request is a full-book save or a state read.
// Returns null to keep the existing pass-through.
async function guardSave(request, forward) {
  if (request.headers.get(PASS) === "1") return null;
  if (request.method === "GET" && isState(request)) {
    const res = await forward(request);
    if (res.status === 304) return res;
    return mark(res);
  }
  if (request.method !== "POST") return null;
  if (!isState(request) && !isJobs(request)) return null;
  const raw = await request.text();
  let body;
  try {
    body = JSON.parse(raw);
  } catch {
    return forward(request, raw);
  }
  if (isState(request)) {
    if (!body || !body.ov || typeof body.ov !== "object" || Array.isArray(body.ov)) {
      return forward(request, raw);
    }
    let stored = null;
    try {
      const doc = await readJson(new URL(request.url).origin + "/.netlify/functions/state?cb=" + Date.now());
      stored = doc && doc.ov;
    } catch {
      stored = null;
    }
    if (!stored || typeof stored !== "object" || Array.isArray(stored)) return forward(request, raw);
    const merged = mergeNewerOverlay(stored, body.ov);
    if (!merged.kept) return forward(request, raw);
    body.ov = merged.ov;
    const res = await forward(request, JSON.stringify(body));
    return mark(res, { "x-le-save-kept": String(merged.kept) });
  }
  if (!body || body.op !== "set" || !Array.isArray(body.jobs)) return forward(request, raw);
  let storedJobs = null;
  try {
    const doc = await readJson(new URL(request.url).origin + "/.netlify/functions/jobsdata?view=full&cb=" + Date.now());
    storedJobs = doc && doc.jobs;
  } catch {
    storedJobs = null;
  }
  if (!Array.isArray(storedJobs) || !storedJobs.length) return forward(request, raw);
  const merged = mergeNewerJobs(storedJobs, body.jobs);
  if (!merged.kept) return forward(request, raw);
  body.jobs = merged.jobs;
  const res = await forward(request, JSON.stringify(body));
  return mark(res, { "x-le-save-kept": String(merged.kept) });
}

function breakLoop(request) {
  const incoming = new URL(request.url);
  const target = new URL(incoming.pathname + incoming.search, PAGES_ORIGIN);
  const headers = new Headers(request.headers);
  headers.delete("host");
  headers.delete(PASS);
  const init = { method: request.method, headers, redirect: "manual" };
  if (request.method !== "GET" && request.method !== "HEAD") init.body = request.body;
  return fetch(new Request(target, init));
}

export default {
  async fetch(request, env) {
    try {
      if (request.headers.get(PASS) === "1") {
        return breakLoop(request);
      }
      const presented = readPresentedAgentKey(request.headers);
      const fleet = env.LE_FLEET_AGENT_SECRET || env.FLEET_AGENT_SECRET || "";
      const officeRw = env.LE_OFFICE_RW_KEY || "";
      const officeRo = env.LE_OFFICE_RO_KEY || "";
      const kind = classifyPresentedAgentKey(presented, {
        fleet,
        writeKeys: [officeRw],
        readOnly: [officeRo],
        method: request.method,
      });
      if (kind === "deny") return deny();
      const forward = (req, body) => {
        if (kind === "fleet") return fetch(originRequest(req, { stripKey: false, body }));
        if (kind === "office") {
          const headers = new Headers(req.headers);
          headers.delete("x-le-agent-key");
          headers.set(PASS, "1");
          if (body !== undefined) headers.delete("content-length");
          const init = { method: req.method, headers, redirect: "manual" };
          if (body !== undefined) init.body = body;
          else if (req.method !== "GET" && req.method !== "HEAD") init.body = req.body;
          return fetch(new Request(req.url, init));
        }
        return fetch(sameOriginRequest(req, body));
      };
      const guarded = await guardSave(request, forward);
      if (guarded) return guarded;
      return forward(request);
    } catch {
      return deny();
    }
  },
};
