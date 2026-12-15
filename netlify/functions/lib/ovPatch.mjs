// Server-side incremental ov patch (perf Batch B, 2026-08-11).
//
// deepMerge semantics MUST match pro-src/src/data/merge.js (sleek's merge2):
// objects merge recursively; arrays and scalars are REPLACED by the patch;
// undefined patch values are skipped. The client used to GET the whole state
// blob, merge one patch, and POST the whole blob back (~4.5 MB each way per
// save). With { op: "patch", id, patch } the merge happens here instead.

export function isPlainObject(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

function clone(v) {
  if (v === null || typeof v !== "object") return v;
  try {
    return structuredClone(v);
  } catch {
    return JSON.parse(JSON.stringify(v));
  }
}

export function deepMerge(base, patch) {
  if (!isPlainObject(base) || !isPlainObject(patch)) {
    return patch === undefined ? base : clone(patch);
  }
  const out = clone(base);
  for (const k of Object.keys(patch)) {
    const pv = patch[k];
    if (pv === undefined) continue;
    out[k] = isPlainObject(out[k]) && isPlainObject(pv) ? deepMerge(out[k], pv) : clone(pv);
  }
  return out;
}

// Open pages POST/PATCH a stale job and wipe invoice numbers, deposit
// invoices, letters, and payments (Levi 2026-10-08 Malka D-201987 / 251860).
// Empty never overwrites a filled money field. A missing job in an old
// full-ov POST is restored when the stored row has an invoice/estimate.
export const FILLED_WINS_KEYS = [
  "invoiceNo",
  "estimateNo",
  "linkedInvoiceNo",
  "linkedInvoiceJobId",
  "linkedEstimateJobId",
  "qboInvoiceId",
  "qboEstimateId",
  "invoiceDate",
  "invoiceLines",
  "estimateLines",
  "payments",
  "attachments",
  "letterDrafts",
  "invoiceProgressBilling",
  "depositPct",
  "depositShownInLePro",
  "openBalance",
  "amount",
  "contractAmount",
];

export function isEmptyFilledWinsValue(v) {
  if (v == null) return true;
  if (typeof v === "string" && !String(v).trim()) return true;
  if (Array.isArray(v) && v.length === 0) return true;
  return false;
}

function jobHasMoney(job) {
  if (!isPlainObject(job)) return false;
  if (String(job.invoiceNo || "").trim()) return true;
  if (String(job.estimateNo || "").trim()) return true;
  if (Array.isArray(job.invoiceLines) && job.invoiceLines.length) return true;
  if (Array.isArray(job.payments) && job.payments.length) return true;
  if (Array.isArray(job.attachments) && job.attachments.length) return true;
  return false;
}

function savedAtMs(job) {
  if (!isPlainObject(job)) return 0;
  const n = Number(job._savedAt);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/** Incoming job wins on edits; stored filled money fields win over empty.
 *  A whole-book write must not roll a later save backward (Levi 2026-10-21).
 */
export function filledWinsJob(stored, incoming) {
  if (!isPlainObject(incoming)) return incoming;
  if (!isPlainObject(stored)) return clone(incoming);
  const sAt = savedAtMs(stored);
  const iAt = savedAtMs(incoming);
  if (sAt && (!iAt || sAt > iAt)) return clone(stored);
  const out = clone(incoming);
  for (const k of FILLED_WINS_KEYS) {
    if (!isEmptyFilledWinsValue(stored[k]) && isEmptyFilledWinsValue(out[k])) {
      out[k] = clone(stored[k]);
    }
  }
  return out;
}

/** Drop empty money keys from a PATCH so deepMerge cannot blank them. */
export function dropEmptyFilledWinsPatch(stored, patch) {
  if (!isPlainObject(patch)) return patch;
  const out = { ...patch };
  const prev = isPlainObject(stored) ? stored : {};
  for (const k of FILLED_WINS_KEYS) {
    if (!isEmptyFilledWinsValue(prev[k]) && isEmptyFilledWinsValue(out[k])) {
      delete out[k];
    }
  }
  return out;
}

export function mergeOverlayFilledWins(storedOv, incomingOv) {
  const stored = isPlainObject(storedOv) ? storedOv : {};
  const incoming = isPlainObject(incomingOv) ? incomingOv : {};
  const out = {};
  for (const id of Object.keys(incoming)) {
    const s = stored[id];
    const i = incoming[id];
    out[id] = isPlainObject(s) && isPlainObject(i) ? filledWinsJob(s, i) : clone(i);
  }
  for (const id of Object.keys(stored)) {
    if (Object.prototype.hasOwnProperty.call(out, id)) continue;
    if (String(id).charAt(0) === "_") {
      out[id] = clone(stored[id]);
      continue;
    }
    if (jobHasMoney(stored[id]) || savedAtMs(stored[id])) out[id] = clone(stored[id]);
  }
  return out;
}

// Mirrors pro-src/src/lib/auditTrail.js AUDIT_LOG_CAP. The stored audit log
// was append-only with no live trim (2,681 entries = 2.94 MB of the 4.49 MB
// state blob as of 2026-08-11) — this applies the cap on every write so the
// blob stops growing without bound. Oldest entries drop first (by `at`).
export const AUDIT_LOG_CAP = 8000;

export function capAuditLog(log) {
  if (!log || !isPlainObject(log) || !isPlainObject(log.byId)) return log;
  const entries = Object.values(log.byId).filter(Boolean);
  const overCap = entries.length > AUDIT_LOG_CAP;
  const hasLegacyList = Array.isArray(log.entries);
  if (!overCap && !hasLegacyList) return log;
  let keep = entries;
  if (overCap) {
    keep = entries
      .sort((a, b) => String(a.at || "").localeCompare(String(b.at || "")))
      .slice(entries.length - AUDIT_LOG_CAP);
  }
  const byId = {};
  for (const e of keep) {
    if (e && e.id) byId[e.id] = e;
  }
  // entries[] is a legacy duplicate of byId — byId is the merge truth; never
  // store the list twice.
  return { byId, updatedAt: log.updatedAt || null, schema: log.schema || 1 };
}
