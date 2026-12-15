import { getStore } from "./lib/storage/index.mjs";
import { rotateJsonBackup } from "./blob-backup.mjs";
import { resolveTenant } from "./lib/tenant.mjs";
import { conditionalJson, optionsResponse } from "./lib/etag.mjs";

// Live jobs dataset synced from QuickBooks + Google Calendar by a scheduled
// Dispatch job (overnight + midday) and on demand. The dashboard GETs this to
// render real jobs; "Sync now" POSTs op:"request" which the sync job fulfills.
// GET  -> { jobs:[...], syncedAt, request, ts, view:"list"|"full" }
//         Default view=list: slim projection (Levi 2026-08-04 lag guardrails).
//         ?view=full for the full blob (sync tools / emergency).
// POST -> { op:"set", jobs:[...] }  (sync job writes the dataset)
//         { op:"merge", jobs:[...] }
//         { op:"request" }
//         { op:"get", id } → { ok, job } full single job for detail hydrate
const KEY = "jobsdata-v1";

/** Fields kept on the list projection — no multi-MB line arrays. */
const SLIM_KEYS = [
  "id",
  "customer",
  "customerName",
  "personName",
  "businessName",
  "email",
  "phone",
  "address",
  // serviceAddress / billingAddress hydrate on detail (list uses address)
  "title",
  "amount",
  "openBalance",
  "paid",
  // Discount dollars/% stay on list so Job Info shows the credit without
  // waiting on detail hydrate (Levi 2026-08-11 inv #231596 $5k credit).
  "discount",
  "discountType",
  "discountPercent",
  "discountValue",
  "invoiceNo",
  "estimateNo",
  // Dates stay on list — cheap strings; without them Job Info + PDF fall back
  // to "today" for old invoices (EZZ #231409 / 2023-11-27). Levi 2026-08-04.
  "invoiceDate",
  "estimateDate",
  "dueDate",
  "txnDate",
  "invoiceEmailedAt",
  "status",
  "followUp",
  "calEventId",
  "customerId",
  "qboCustomerId",
  "parentCustomerId",
  "parentQboCustomerId",
  "parentCustomerName",
  "paymentBaseline",
  "amountWhenBaselined",
  "_fromEstimateGenerator",
  "_estimator",
  // payment ledger + paperwork hydrate on detail (openBalance/paid for list chips)
];

/**
 * Project a job for list/poll payloads. Strips invoice/estimate line arrays and
 * trims stage maps so ~4k jobs stay under ~3 MB (was ~4.3 MB list / ~20 MB full).
 * Full lines + payment history hydrate via POST op:get on job detail
 * (PERFORMANCE_RULES §1).
 *
 * Status semantics for stageOf/progressPct:
 * - empty stage omitted ≡ not cleared (same as `{s:""}`)
 * - done/skipped kept so progress % and StagePill stay correct
 * - dates dropped on list (detail hydrate restores them)
 */
export function slimJob(job) {
  if (!job || typeof job !== "object") return job;
  const out = {};
  for (const k of SLIM_KEYS) {
    if (job[k] !== undefined) out[k] = job[k];
  }
  // Status: only non-empty stages, s only (no dates/notes) — biggest list savings
  if (job.status && typeof job.status === "object") {
    const st = {};
    for (const [phase, val] of Object.entries(job.status)) {
      if (!val || typeof val !== "object") continue;
      const s = val.s || "";
      if (!s) continue;
      st[phase] = { s };
    }
    if (Object.keys(st).length) out.status = st;
    else delete out.status;
  }
  // No payments[] / payment on list — openBalance + paid drive list chips;
  // full ledger hydrates on job open.
  // Truncate long titles for list
  if (typeof out.title === "string" && out.title.length > 120) {
    out.title = out.title.slice(0, 120) + "…";
  }
  if (typeof out.followUp === "object" && out.followUp) {
    const rawText = out.followUp.text != null ? String(out.followUp.text) : "";
    const date = out.followUp.date || "";
    const text = rawText.length > 80 ? rawText.slice(0, 80) + "…" : rawText;
    if (text || date) {
      out.followUp = {
        ...(text ? { text } : {}),
        ...(date ? { date } : {}),
      };
    } else {
      delete out.followUp;
    }
  }
  // Cheap apps-ready counters for Permits / Job Info (Levi 2026-08-05/06).
  // Full completedFiles stay off the list; numbers + case # travel (batch-aware).
  const pw = job.paperwork;
  if (pw && typeof pw === "object") {
    const c = pw.coned && typeof pw.coned === "object" ? pw.coned : {};
    const files = Array.isArray(c.completedFiles) ? c.completedFiles : [];
    let ready = 0;
    let uploaded = 0;
    for (const f of files) {
      if (!f) continue;
      if (
        f.uploadedAt ||
        f.uploadedToCase ||
        String(f.status || "").toLowerCase() === "uploaded"
      ) {
        uploaded += 1;
        continue;
      }
      ready += 1;
    }
    if (!ready && Array.isArray(pw.todos)) {
      for (const t of pw.todos) {
        if (!t || t.status === "done" || t.status === "removed" || t.status === "queued") continue;
        if (t.kind === "upload_application" || t.kind === "send_application") ready += 1;
      }
    }
    if (
      !ready &&
      c.uploadDocument &&
      String(c.uploadDocument.status || "").toLowerCase() === "file_ready"
    ) {
      ready = 1;
    }
    const reqMeters = Array.isArray(c.applicationRequest?.meters)
      ? c.applicationRequest.meters.length
      : 0;
    const listedMeters = Array.isArray(c.meters) ? c.meters.length : 0;
    const createMeters = Array.isArray(c.createCase?.answers?.meters)
      ? c.createCase.answers.meters.length
      : 0;
    const numberOfNew = Number(c.createCase?.answers?.numberOfNewMeters) || 0;
    const expected = Math.max(
      Number(c.appsExpected) || 0,
      Number(c.applicationRequest?.expectedCount) || 0,
      Number(c.uploadBatch?.total) || 0,
      files.length,
      reqMeters,
      listedMeters,
      createMeters,
      numberOfNew,
      ready + uploaded
    );
    if (ready > 0) out.appsReady = ready;
    if (uploaded > 0) out.appsUploaded = uploaded;
    if (expected > 0) out.appsExpected = expected;
    if (c.caseNumber) out.conedCaseNumber = String(c.caseNumber);
  }
  if (job.permitTracker) out.permitTracker = true;
  // Alias host's parentCustomerId → parentQboCustomerId (hierarchy keys).
  const pqid = String(out.parentQboCustomerId || out.parentCustomerId || "").trim();
  if (pqid) out.parentQboCustomerId = pqid;
  if (typeof out.parentCustomerName === "string") {
    out.parentCustomerName = out.parentCustomerName.trim();
    if (!out.parentCustomerName) delete out.parentCustomerName;
  }
  // Mark slim so client can re-hydrate detail
  out._listProjection = true;
  return out;
}

/**
 * Stamp parentQboCustomerId / parentCustomerName from the QBO customers index
 * onto list jobs that lack them. Live list had 0 parent fields while ~24 QBO
 * rows carry parentId — Clients then downloaded the full 333KB index just to
 * regroup ~4k jobs (Customers Search typing freeze, Levi 2026-09-08).
 */
export function stampJobParentsFromCustomers(jobs, customers) {
  const list = Array.isArray(jobs) ? jobs : [];
  const rows = Array.isArray(customers) ? customers : [];
  if (!list.length || !rows.length) return list;

  const byId = new Map();
  for (const c of rows) {
    const id = String(c?.id || "").trim();
    if (id) byId.set(id, c);
  }

  return list.map((job) => {
    if (!job || typeof job !== "object") return job;
    let pqid = String(job.parentQboCustomerId || job.parentCustomerId || "").trim();
    let pname = String(job.parentCustomerName || "").trim();
    if (!pqid) {
      const qid = String(job.qboCustomerId || "").trim();
      const row = qid ? byId.get(qid) : null;
      const pid = String(row?.parentId || "").trim();
      if (!pid) return job;
      pqid = pid;
      const parent = byId.get(pid);
      pname =
        String(row?.parentName || parent?.businessName || parent?.name || "").trim() ||
        pname;
    } else if (!pname) {
      const parent = byId.get(pqid);
      pname = String(parent?.businessName || parent?.name || "").trim();
    }
    if (!pqid && !pname) return job;
    const next = { ...job };
    if (pqid) next.parentQboCustomerId = pqid;
    if (pname) next.parentCustomerName = pname;
    return next;
  });
}

export function slimJobsDoc(doc, customers) {
  if (!doc || !Array.isArray(doc.jobs)) return doc;
  const slimmed = doc.jobs.map(slimJob);
  const jobs = customers ? stampJobParentsFromCustomers(slimmed, customers) : slimmed;
  return {
    ...doc,
    view: "list",
    jobs,
  };
}

/**
 * Fingerprint job list content for identical-write detection.
 * Used so redundant host set/merge of the same jobs does not bump ts/ETag
 * (clients would otherwise re-download ~3MB and rebuild the Customers board).
 */
export function jobsContentFingerprint(jobs) {
  try {
    return JSON.stringify(Array.isArray(jobs) ? jobs : []);
  } catch {
    return null;
  }
}


function jobSavedAt(job) {
  const n = Number(job && job._savedAt);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/** Whole-book set must not roll a later job backward or drop a local row. */
export function mergeJobsLaterWins(storedJobs, incomingJobs) {
  const stored = Array.isArray(storedJobs) ? storedJobs : [];
  const incoming = Array.isArray(incomingJobs) ? incomingJobs : [];
  const storedById = new Map();
  for (const job of stored) {
    if (job && job.id != null) storedById.set(String(job.id), job);
  }
  const seen = new Set();
  const out = [];
  for (const job of incoming) {
    if (!job || job.id == null) continue;
    const id = String(job.id);
    if (seen.has(id)) continue;
    seen.add(id);
    const prev = storedById.get(id);
    const sAt = jobSavedAt(prev);
    const iAt = jobSavedAt(job);
    out.push(prev && sAt && (!iAt || sAt > iAt) ? prev : job);
  }
  for (const prev of stored) {
    if (!prev || prev.id == null) continue;
    const id = String(prev.id);
    if (seen.has(id)) continue;
    if (id.startsWith("local-") || jobSavedAt(prev)) out.push(prev);
  }
  return out;
}

export function jobsListsEqual(a, b) {
  const fa = jobsContentFingerprint(a);
  const fb = jobsContentFingerprint(b);
  return fa != null && fb != null && fa === fb;
}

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

async function load(store) {
  return (await store.get(KEY, { type: "json", consistency: "strong" })) ||
    { jobs: [], syncedAt: 0, request: 0, ts: 0 };
}

export default async (req) => {
  if (req.method === "OPTIONS") return optionsResponse();
  const tenant = await resolveTenant(req);
  if (tenant == null) return json({ ok: false, error: "unauthenticated" }, 401);
  const store = getStore("jobsdata", tenant);
  if (req.method === "POST") {
    let b = {};
    try { b = await req.json(); } catch (e) {}
    const doc = await load(store);
    if (b.op === "get" && b.id) {
      const job = (doc.jobs || []).find((j) => j && String(j.id) === String(b.id)) || null;
      return json({ ok: true, job, ts: doc.ts || 0 });
    }
    if (b.op === "set" && Array.isArray(b.jobs)) {
      // Identical content + no pending sync request → no-op (keep ETag / skip board invalidation).
      // Still write when clearing a pending request so Sync-now waiters see syncedAt advance.
      if (jobsListsEqual(doc.jobs, b.jobs) && !doc.request) {
        return json(doc);
      }
      doc.jobs = mergeJobsLaterWins(doc.jobs, b.jobs);
      doc.syncedAt = Date.now();
      doc.request = 0;
      doc.guard = "later-wins";
    } else if (b.op === "merge" && Array.isArray(b.jobs)) {
      // Non-destructive sync (safe alongside manual edits): upsert by id, never
      // delete. User edits live in the ov overlay (state.mjs) and always win at
      // render time, so a merge can never clobber Levi's manual changes.
      const byId = new Map((doc.jobs || []).map((j) => [j.id, j]));
      for (const nj of b.jobs) {
        if (!nj || !nj.id) continue;
        const cur = byId.get(nj.id);
        byId.set(nj.id, cur ? Object.assign({}, cur, nj) : nj);
      }
      const nextJobs = [...byId.values()];
      if (jobsListsEqual(doc.jobs, nextJobs) && !doc.request) {
        return json(doc);
      }
      doc.jobs = nextJobs;
      doc.syncedAt = Date.now();
      doc.request = 0;
    } else if (b.op === "request") {
      doc.request = Date.now();
    }
    doc.ts = Date.now();
    await rotateJsonBackup(store, KEY, doc);
    return json(doc);
  }
  // Conditional GET: list projection by default (lag guardrails, Levi 2026-08-04)
  const doc = await load(store);
  const url = new URL(req.url || "https://local/jobsdata");
  const view = (url.searchParams.get("view") || "list").toLowerCase();
  let custTs = 0;
  let customers = null;
  if (view !== "full") {
    try {
      const custStore = getStore("customers", tenant);
      const custDoc =
        (await custStore.get("customers-v1", { type: "json", consistency: "strong" })) ||
        {};
      customers = Array.isArray(custDoc.customers) ? custDoc.customers : [];
      custTs = Number(custDoc.ts) || 0;
    } catch {
      customers = [];
    }
  }
  const payload =
    view === "full"
      ? { ...doc, view: "full", guard: "later-wins" }
      : { ...slimJobsDoc(doc, customers), guard: "later-wins" };
  // Separate ETag prefix for list vs full so clients don't mix caches.
  // Include customers ts so parent stamps invalidate when QBO hierarchy changes.
  const prefix = view === "full" ? "jf" : `jl${custTs}-`;
  return conditionalJson(req, payload, { prefix, ts: doc.ts || doc.syncedAt || 0 });
};
