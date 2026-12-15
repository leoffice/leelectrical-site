import { getStore } from "./lib/storage/index.mjs";
import { resolveTenant } from "./lib/tenant.mjs";

/**
 * Daily Office Report — cloud feedback + live morning feed.
 *
 * GET  -> { feedback, feed, asOf, ts }
 * GET  ?part=feedback | ?part=feed
 * POST -> { op:"set-feedback", key, status, until? }
 *      | { op:"clear-feedback", key }
 *      | { op:"replace-feedback", feedback }
 *      | { op:"set-feed", feed }
 *
 * Feedback statuses: snoozed (needs until), ignored, done.
 * localStorage in the app is cache-only; this store is the source of truth
 * for morning HTML and cross-device Ignore/Done/snooze.
 */
const FB_KEY = "office-report-feedback-v1";
const FEED_KEY = "office-report-feed-v1";

function json(o, status = 200) {
  return new Response(JSON.stringify(o), {
    status,
    headers: {
      "content-type": "application/json",
      "cache-control": "no-store",
      "access-control-allow-origin": "*",
      "access-control-allow-methods": "GET,POST,OPTIONS",
      "access-control-allow-headers": "content-type,authorization",
    },
  });
}

function emptyFeedback() {
  return { map: {}, ts: 0 };
}

function emptyFeed() {
  return { feed: null, asOf: null, ts: 0 };
}

async function loadFeedback(store) {
  return (
    (await store.get(FB_KEY, { type: "json", consistency: "strong" })) || emptyFeedback()
  );
}

async function loadFeed(store) {
  return (await store.get(FEED_KEY, { type: "json", consistency: "strong" })) || emptyFeed();
}

function normalizeEntry(status, until, nowIso) {
  const st = String(status || "").toLowerCase();
  if (st === "snoozed") {
    return { status: "snoozed", until: until || null, at: nowIso };
  }
  if (st === "ignored" || st === "done") {
    return { status: st, at: nowIso };
  }
  return null;
}

export default async (req) => {
  if (req.method === "OPTIONS") return json({ ok: true });
  const tenant = await resolveTenant(req);
  if (tenant == null) return json({ ok: false, error: "unauthenticated" }, 401);
  const store = getStore("office-report", tenant);

  if (req.method === "POST") {
    let body = {};
    try {
      body = await req.json();
    } catch {
      body = {};
    }
    const op = String(body.op || "");
    const nowIso = new Date().toISOString();
    const ts = Date.now();

    if (op === "set-feedback" && body.key) {
      const entry = normalizeEntry(body.status, body.until, nowIso);
      if (!entry) return json({ ok: false, error: "bad status" }, 400);
      const doc = await loadFeedback(store);
      doc.map = doc.map || {};
      doc.map[String(body.key)] = entry;
      doc.ts = ts;
      await store.setJSON(FB_KEY, doc);
      return json({ ok: true, feedback: doc.map, ts });
    }

    if (op === "clear-feedback" && body.key) {
      const doc = await loadFeedback(store);
      doc.map = doc.map || {};
      delete doc.map[String(body.key)];
      doc.ts = ts;
      await store.setJSON(FB_KEY, doc);
      return json({ ok: true, feedback: doc.map, ts });
    }

    if (op === "replace-feedback" && body.feedback && typeof body.feedback === "object") {
      const doc = { map: body.feedback, ts };
      await store.setJSON(FB_KEY, doc);
      return json({ ok: true, feedback: doc.map, ts });
    }

    if (op === "set-feed" && body.feed && typeof body.feed === "object") {
      const asOf = body.feed.asOf || body.asOf || null;
      const doc = { feed: body.feed, asOf, ts, builtAt: nowIso };
      await store.setJSON(FEED_KEY, doc);
      return json({ ok: true, asOf, ts, builtAt: nowIso });
    }

    return json({ ok: false, error: "unknown op" }, 400);
  }

  const url = new URL(req.url);
  const part = url.searchParams.get("part") || "";
  const fb = await loadFeedback(store);
  const feedDoc = await loadFeed(store);

  if (part === "feedback") {
    return json({ feedback: fb.map || {}, ts: fb.ts || 0 });
  }
  if (part === "feed") {
    return json({
      feed: feedDoc.feed || null,
      asOf: feedDoc.asOf || null,
      ts: feedDoc.ts || 0,
      builtAt: feedDoc.builtAt || null,
    });
  }

  return json({
    feedback: fb.map || {},
    feed: feedDoc.feed || null,
    asOf: feedDoc.asOf || null,
    ts: Math.max(fb.ts || 0, feedDoc.ts || 0),
    builtAt: feedDoc.builtAt || null,
  });
};
