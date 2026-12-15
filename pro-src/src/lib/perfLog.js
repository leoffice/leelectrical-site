// Cheap action/stall log. No React, no O(n) over jobs.
// HUD + adapter + board index all write here so Chrome "unresponsive"
// freezes have a timestamped cause after the thread unblocks.

const MAX = 30;
const STORAGE_KEY = "lepro_perf_log_v1";

let buf = [];
const listeners = new Set();

function snapshot(extra) {
  let nodes = 0;
  try {
    nodes = typeof document !== "undefined" ? document.getElementsByTagName("*").length : 0;
  } catch {
    nodes = 0;
  }
  return {
    at: new Date().toLocaleTimeString(),
    path: typeof location !== "undefined" ? String(location.hash || "/").slice(0, 48) : "",
    jobs: typeof window !== "undefined" ? Number(window.__leJobsN) || 0 : 0,
    nodes,
    ...extra,
  };
}

function publish() {
  if (typeof window !== "undefined") window.__lePerfLog = buf;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(buf));
  } catch {
    /* quota */
  }
  for (const fn of [...listeners]) {
    try {
      fn(buf);
    } catch {
      /* ignore */
    }
  }
}

/** Record a timed event. `ms` under 40 is ignored except stalls/taps. */
export function notePerf(kind, ms, extra = {}) {
  const n = Math.round(Number(ms) || 0);
  if (!Number.isFinite(n)) return;
  const force = extra.force || kind === "stall" || kind === "tap" || kind === "unresponsive";
  if (!force && n < 40) return;
  const row = {
    id: `${Date.now()}-${kind}-${n}-${Math.random().toString(36).slice(2, 6)}`,
    kind,
    ms: n,
    ...snapshot(extra),
  };
  buf = [row, ...buf].slice(0, MAX);
  publish();
}

export function subscribePerf(fn) {
  if (typeof fn !== "function") return () => {};
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function getPerfLog() {
  return buf;
}

export function loadPerfLog() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    if (Array.isArray(parsed)) buf = parsed.slice(0, MAX);
  } catch {
    buf = [];
  }
  if (typeof window !== "undefined") window.__lePerfLog = buf;
  return buf;
}

export function clearPerfLog() {
  buf = [];
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    /* ignore */
  }
  publish();
}

export function formatPerfLog(rows = buf) {
  return rows
    .map((r) => {
      const bits = [r.at, r.kind, `${r.ms}ms`];
      if (r.label) bits.push(r.label);
      if (r.paint != null) bits.push(`paint=${r.paint}`);
      if (r.settle != null && r.settle !== r.paint) bits.push(`settle=${r.settle}`);
      if (r.jobs) bits.push(`jobs=${r.jobs}`);
      if (r.nodes) bits.push(`nodes=${r.nodes}`);
      if (r.bytes) bits.push(`bytes=${r.bytes}`);
      if (r.path) bits.push(r.path);
      return bits.join("  ");
    })
    .join("\n");
}
