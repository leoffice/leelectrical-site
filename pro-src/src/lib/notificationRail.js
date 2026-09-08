/**
 * Left notification bar bus (Levi 2026-09-08).
 *
 * Blocking full-screen popups lock the app. Notices park here instead:
 *   - notifying  — info / already-done / calendar acks
 *   - todo       — follow-ups, reminders, unsent docs
 *   - transaction — "Where does it go?" payment routing
 *
 * Publishers push bucket snapshots; the rail renders counters + lists.
 * Opening an item dispatches an open request the owning prompt listens for.
 */

/** @typedef {"notifying" | "todo" | "transaction"} NotifBucket */

/** @type {Record<NotifBucket, Array<{ id: string, title: string, subtitle?: string, meta?: object }>>} */
const buckets = {
  notifying: [],
  todo: [],
  transaction: [],
};

const listeners = new Set();
const openListeners = new Set();

/** Which bucket panel is expanded in the rail (null = collapsed). */
let expanded = /** @type {NotifBucket | null} */ (null);
/** Which item the rail asked to open (null = none). */
let openReq = /** @type {{ bucket: NotifBucket, id: string } | null} */ (null);

function notify() {
  const snap = getNotificationRailSnapshot();
  for (const fn of [...listeners]) {
    try {
      fn(snap);
    } catch {
      /* ignore */
    }
  }
}

export function getNotificationRailSnapshot() {
  return {
    notifying: buckets.notifying.slice(),
    todo: buckets.todo.slice(),
    transaction: buckets.transaction.slice(),
    counts: {
      notifying: buckets.notifying.length,
      todo: buckets.todo.length,
      transaction: buckets.transaction.length,
    },
    expanded,
    openReq,
  };
}

/**
 * Replace one bucket's list. Ids must be stable.
 * @param {NotifBucket} bucket
 * @param {Array<{ id: string, title: string, subtitle?: string, meta?: object }>} items
 */
export function setNotificationBucket(bucket, items) {
  if (!buckets[bucket]) return;
  const list = Array.isArray(items) ? items : [];
  buckets[bucket] = list.map((it) => ({
    id: String(it.id || ""),
    title: String(it.title || "Notice"),
    subtitle: it.subtitle ? String(it.subtitle) : "",
    meta: it.meta && typeof it.meta === "object" ? it.meta : undefined,
  })).filter((it) => it.id);
  notify();
}

/** @param {NotifBucket | null} bucket */
export function setNotificationRailExpanded(bucket) {
  expanded = bucket && buckets[bucket] ? bucket : null;
  notify();
}

/**
 * Ask the owning prompt to show this item in the non-blocking dock.
 * @param {NotifBucket} bucket
 * @param {string} id
 */
export function requestNotificationOpen(bucket, id) {
  if (!buckets[bucket] || !id) return;
  openReq = { bucket, id: String(id) };
  expanded = bucket;
  notify();
  for (const fn of [...openListeners]) {
    try {
      fn(openReq);
    } catch {
      /* ignore */
    }
  }
}

/** Clear the open request after the prompt mounts or the user closes. */
export function clearNotificationOpen() {
  if (!openReq) return;
  openReq = null;
  notify();
}

/** @param {(snap: ReturnType<typeof getNotificationRailSnapshot>) => void} fn */
export function subscribeNotificationRail(fn) {
  if (typeof fn !== "function") return () => {};
  listeners.add(fn);
  try {
    fn(getNotificationRailSnapshot());
  } catch {
    /* ignore */
  }
  return () => listeners.delete(fn);
}

/** @param {(req: { bucket: NotifBucket, id: string } | null) => void} fn */
export function subscribeNotificationOpen(fn) {
  if (typeof fn !== "function") return () => {};
  openListeners.add(fn);
  return () => openListeners.delete(fn);
}

/** Test-only reset. */
export function __resetNotificationRail() {
  buckets.notifying = [];
  buckets.todo = [];
  buckets.transaction = [];
  expanded = null;
  openReq = null;
  listeners.clear();
  openListeners.clear();
}
