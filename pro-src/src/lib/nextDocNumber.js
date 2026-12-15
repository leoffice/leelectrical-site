// Allocate the next invoice / estimate number from the board (local-first).
// Used when Save is pressed with an empty Inv # / Est # field so the job
// leaves "draft" and shows a real number immediately.
//
// Levi 2026-10-13: invoices and estimates share one series. The next number
// after 260700 is 260701. Nothing new may reuse 260700 or lower, including
// the 2019xx series, the 251xxx series, or the old LE-27xx series.
// Existing numbers already on a job are never rewritten.

const COUNTER_KEY = "le-pro-doc-no-counter";

/** Historical prefix. New numbers are plain (260701), not LE-260701. */
export const LE_INVOICE_PREFIX = "LE-";
/**
 * First number a new invoice or estimate may take.
 * 260700 is already used. The next one is 260701.
 */
export const DOC_SERIES_START = 260701;
/** @deprecated alias — same floor as DOC_SERIES_START. */
export const LE_INVOICE_START = DOC_SERIES_START;

/**
 * Numbers at or above this are not part of the human series.
 * 2019xx / 251xxx / LE-27xx sit below DOC_SERIES_START and are ignored.
 * A poisoned counter above this ceiling is ignored too.
 */
export const LE_INVOICE_MAX = 1000000;
export const DOC_SERIES_MAX = LE_INVOICE_MAX;

/** True when n can sit in the 260701 series (260700 counts as already used). */
function inSeriesRange(n) {
  return Number.isFinite(n) && n >= DOC_SERIES_START - 1 && n < DOC_SERIES_MAX;
}

/** Numeric core when it belongs to the current series. Legacy numbers → 0. */
function seriesCore(raw) {
  const n = numericDocCore(raw);
  return inSeriesRange(n) ? n : 0;
}

/** Leading numeric core of a doc number.
 *  251841, 251100-CO-01 → 251100; LE-2700, LE-2701-CO-01 → 2700. */
export function numericDocCore(raw) {
  const s = String(raw || "").trim();
  if (!s) return 0;
  const le = s.match(/^LE-(\d+)/i);
  if (le) return parseInt(le[1], 10);
  const m = s.match(/^(\d+)/);
  return m ? parseInt(m[1], 10) : 0;
}

/** True when this is an LE-prefixed LE Pro invoice number. */
export function isLeInvoiceNo(raw) {
  return /^LE-\d+/i.test(String(raw || "").trim());
}

function readCounter() {
  try {
    const stored = JSON.parse(localStorage.getItem(COUNTER_KEY) || "{}");
    return stored && typeof stored === "object" ? stored : {};
  } catch {
    return {};
  }
}

/** Highest stored counter that is already in the 2607xx series. Legacy values are scrubbed. */
function counterFloor() {
  const stored = readCounter();
  let best = 0;
  let dirty = false;
  for (const kind of ["invoice", "estimate", "series"]) {
    const n = Number(stored[kind] || 0);
    if (!Number.isFinite(n) || n <= 0) continue;
    if (!inSeriesRange(n)) {
      delete stored[kind];
      dirty = true;
      continue;
    }
    if (n > best) best = n;
  }
  if (dirty) {
    try {
      localStorage.setItem(COUNTER_KEY, JSON.stringify(stored));
    } catch {
      /* ignore quota */
    }
  }
  return best;
}

function bumpCounter(value) {
  if (!(value >= DOC_SERIES_START && value < DOC_SERIES_MAX)) return;
  try {
    const stored = readCounter();
    const prev = Math.max(
      Number(stored.series || 0),
      Number(stored.invoice || 0),
      Number(stored.estimate || 0)
    );
    if (value > prev) {
      stored.series = value;
      stored.invoice = value;
      stored.estimate = value;
      localStorage.setItem(COUNTER_KEY, JSON.stringify(stored));
    }
  } catch {
    /* ignore quota */
  }
}

/**
 * Highest number already in the shared 2607xx series, across invoices and
 * estimates. 2019xx, 251xxx, and LE-27xx do not count. The floor is 260700
 * so the next issued number is at least 260701.
 * `kind` is kept for callers; both kinds share one counter.
 */
export function maxDocNumberOnBoard(jobs, _kind) {
  let max = 0;
  for (const j of jobs || []) {
    for (const key of ["invoiceNo", "estimateNo"]) {
      const n = seriesCore(j?.[key]);
      if (n > max) max = n;
    }
  }
  const floor = counterFloor();
  return Math.max(max, floor, DOC_SERIES_START - 1);
}

/**
 * Next free doc number as a string. Bumps the local counter so back-to-back
 * creates on a partial job list don't reissue the same number.
 * Invoices and estimates share 260701, 260702, …
 */
export function nextDocNumberFromJobs(jobs, kind = "invoice") {
  const next = maxDocNumberOnBoard(jobs, kind) + 1;
  bumpCounter(next);
  return String(next);
}

/**
 * Resolve the number to stamp on save: existing field → preferred CO label → next free.
 */
export function resolveDocNumberOnSave({
  kind,
  existing,
  preferred,
  jobs,
}) {
  const cur = String(existing || "").trim();
  if (cur) return cur;
  const pref = String(preferred || "").trim();
  if (pref) {
    const n = numericDocCore(pref);
    // A preferred label at or below 260700 (including 2019xx) must not be reused.
    if (!(n > 0 && n < DOC_SERIES_START)) return pref;
  }
  return nextDocNumberFromJobs(jobs, kind);
}
