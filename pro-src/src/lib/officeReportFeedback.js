/**
 * Daily Office Report row feedback — snooze / ignore / done.
 * Cloud store (/.netlify/functions/office-report) is source of truth.
 * localStorage is an offline cache only.
 */
import { functionsBase } from "./functionsBase.js";

export const OFFICE_REPORT_FEEDBACK_KEY = "lepro_office_report_feedback";

/** In-memory overlay so UI updates before the network round-trip finishes. */
let memoryMap = null;
let hydratePromise = null;

function storage() {
  try {
    return globalThis.localStorage || null;
  } catch {
    return null;
  }
}

function readLocal() {
  const ls = storage();
  if (!ls) return {};
  try {
    const raw = JSON.parse(ls.getItem(OFFICE_REPORT_FEEDBACK_KEY) || "{}");
    return raw && typeof raw === "object" ? raw : {};
  } catch {
    return {};
  }
}

function writeLocal(map) {
  const ls = storage();
  if (!ls) return;
  try {
    ls.setItem(OFFICE_REPORT_FEEDBACK_KEY, JSON.stringify(map));
  } catch {
    /* quota */
  }
}

function activeMap() {
  if (memoryMap && typeof memoryMap === "object") return memoryMap;
  memoryMap = readLocal();
  return memoryMap;
}

function persist(map) {
  memoryMap = map;
  writeLocal(map);
}

function addDaysIso(fromDate, days) {
  const d = fromDate instanceof Date ? new Date(fromDate.getTime()) : new Date(fromDate);
  d.setDate(d.getDate() + days);
  return d.toISOString();
}

function apiBase() {
  try {
    return typeof functionsBase === "function" ? functionsBase() : "/.netlify/functions";
  } catch {
    return "/.netlify/functions";
  }
}

async function postCloud(body) {
  try {
    const res = await fetch(`${apiBase()}/office-report`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!res.ok) return null;
    const data = await res.json().catch(() => null);
    return data;
  } catch {
    return null;
  }
}

/** Pull cloud map into local cache. Safe to call often; deduped. */
export function hydrateOfficeFeedbackFromCloud() {
  if (hydratePromise) return hydratePromise;
  hydratePromise = (async () => {
    try {
      const res = await fetch(`${apiBase()}/office-report?part=feedback&cb=${Date.now()}`);
      if (!res.ok) return activeMap();
      const data = await res.json();
      const remote = data && data.feedback && typeof data.feedback === "object" ? data.feedback : {};
      // Cloud wins on conflict; keep any local-only keys not yet synced.
      const local = readLocal();
      const merged = { ...local, ...remote };
      persist(merged);
      return merged;
    } catch {
      return activeMap();
    } finally {
      hydratePromise = null;
    }
  })();
  return hydratePromise;
}

/** Hide row for N calendar days from now. */
export function snoozeOfficeRow(key, days = 3, now = new Date()) {
  if (!key) return null;
  const map = { ...activeMap() };
  const until = addDaysIso(now, days);
  map[String(key)] = { status: "snoozed", until, at: now.toISOString() };
  persist(map);
  void postCloud({ op: "set-feedback", key: String(key), status: "snoozed", until });
  return until;
}

/** Hide from future mornings until cleared. */
export function ignoreOfficeRow(key, now = new Date()) {
  if (!key) return;
  const map = { ...activeMap() };
  map[String(key)] = { status: "ignored", at: now.toISOString() };
  persist(map);
  void postCloud({ op: "set-feedback", key: String(key), status: "ignored" });
}

/** Mark handled — stay hidden. */
export function doneOfficeRow(key, now = new Date()) {
  if (!key) return;
  const map = { ...activeMap() };
  map[String(key)] = { status: "done", at: now.toISOString() };
  persist(map);
  void postCloud({ op: "set-feedback", key: String(key), status: "done" });
}

export function clearOfficeRowFeedback(key) {
  if (!key) return;
  const map = { ...activeMap() };
  delete map[String(key)];
  persist(map);
  void postCloud({ op: "clear-feedback", key: String(key) });
}

export function getOfficeRowFeedback(key, mapOverride) {
  if (!key) return null;
  const map = mapOverride && typeof mapOverride === "object" ? mapOverride : activeMap();
  return map[String(key)] || null;
}

/**
 * True when the row should not show in the active list.
 * Snoozed rows reappear after `until`; ignored/done stay hidden.
 * Pass `mapOverride` for host/morning builds that don't use localStorage.
 */
export function isOfficeRowHidden(key, now = new Date(), mapOverride) {
  const fb = getOfficeRowFeedback(key, mapOverride);
  if (!fb) return false;
  if (fb.status === "ignored" || fb.status === "done") return true;
  if (fb.status === "snoozed" && fb.until) {
    const t = Date.parse(fb.until);
    if (Number.isFinite(t) && t > now.getTime()) return true;
  }
  return false;
}

export function listOfficeFeedback() {
  return { ...activeMap() };
}

/** Test / host helper — replace the in-memory+local map without hitting cloud. */
export function replaceOfficeFeedbackLocal(map) {
  persist(map && typeof map === "object" ? map : {});
}
