// Pay-link refresh-on-open (Levi 2026-08-12, invoice 251854).
//
// Short pay links used to be a SNAPSHOT: the payload (balance, work text,
// addresses) was baked into KV when the email was sent and never touched
// again, so a customer opening an old link saw the balance as of send time —
// $2,300 on an invoice that had since changed. Every JSON resolve now rebuilds
// the money + content fields from the LIVE job (jobsdata ⊕ the ov edit
// overlay, exactly what the office app renders) so a pay link can never show
// a stale amount again. Link-intent fields (fee flag, full-pay-only, cardknox
// URL, recipient email, deliberate partial amounts) stay as minted.

import { getStore } from "./storage/index.mjs";
import { deepMerge, isPlainObject } from "./ovPatch.mjs";
import {
  amountPaid,
  invoiceTotal,
  isBalanceExemptOffer,
  normalizePayments,
  openBalance,
  parseAmount,
} from "./invoiceBalance.mjs";
import {
  billToAddressForJob,
  compactLines,
  firstAddressParagraph,
  workDescription,
} from "./payLandingLink.mjs";

const JOBS_KEY = "jobsdata-v1";
const OV_KEY = "ov-v1";

function money(n) {
  const v = Number(n);
  if (!Number.isFinite(v) || v <= 0) return "";
  return "$" + v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function normName(s) {
  return String(s || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function newestEdit(jobs) {
  return jobs.slice().sort((a, b) => (Number(a._savedAt) || 0) - (Number(b._savedAt) || 0)).pop();
}

function mergeOverlay(job, ov) {
  if (!job) return null;
  const patch = ov?.[String(job.id)];
  if (isPlainObject(patch)) return deepMerge(job, patch);
  return job;
}

/**
 * A local invoice often never lands in jobsdata — the office save, a later
 * line edit, and a Sola payment all live on jobstate ov[id] (see
 * sola-payment patchJobPayment). Those records carry invoiceNo. A partial
 * edit patch for a jobsdata job does not, so it is not treated as a job.
 */
export function standaloneOvJob(ov, id) {
  const key = String(id || "").trim();
  if (!key || key.charAt(0) === "_") return null;
  const patch = ov?.[key];
  if (!isPlainObject(patch)) return null;
  const invoiceNo = String(patch.invoiceNo || "").trim();
  const estimateNo = String(patch.estimateNo || "").trim();
  // Estimates live on estimateNo. A local id from the emailed link is enough.
  if (!invoiceNo && !estimateNo) return null;
  return { ...patch, id: String(patch.id || key) };
}

function pickByInvoice(jobs, wantInv, customer) {
  const matches = jobs.filter((j) => {
    if (!j) return false;
    const inv = String(j.invoiceNo || "").trim();
    const est = String(j.estimateNo || "").trim();
    return inv === wantInv || est === wantInv;
  });
  if (matches.length === 1) return matches[0];
  if (matches.length > 1) {
    const want = normName(customer);
    const named = want ? matches.filter((j) => normName(j.customer) === want) : [];
    // Prefer the newest edit when the same customer has clones of the invoice.
    if (named.length) return newestEdit(named);
    return null;
  }
  return jobs.find((j) => j && String(j.id || "").includes(wantInv)) || null;
}

/**
 * Resolve the job the pay page should render.
 * Job id wins (never let a shared DocNumber steal the link). Office-only
 * jobs that exist solely in the ov overlay count — that is where line edits
 * and incoming payments are written when jobsdata has no row (260741).
 * Invoice numbers are NOT unique, so a bare invoiceNo only resolves when it
 * is unambiguous or the customer name matches.
 */
export function pickLiveInvoiceJob({ jobs = [], ov = {}, invoiceNo = "", jobId = "", customer = "" } = {}) {
  const list = Array.isArray(jobs) ? jobs : [];
  const ovMap = isPlainObject(ov) ? ov : {};
  const wantId = String(jobId || "").trim();
  const wantInv = String(invoiceNo || "").trim();

  if (wantId) {
    const inJobs = list.find((j) => j && String(j.id || "") === wantId) || null;
    if (inJobs) return mergeOverlay(inJobs, ovMap);
    const local = standaloneOvJob(ovMap, wantId);
    if (local) {
      const doc = String(local.invoiceNo || local.estimateNo || "").replace(/\D/g, "");
      const want = String(wantInv || "").replace(/\D/g, "");
      if (!wantInv || !doc || doc === want) return local;
    }
  }

  if (!wantInv) return null;

  const fromJobs = pickByInvoice(list, wantInv, customer);
  if (fromJobs) return mergeOverlay(fromJobs, ovMap);

  const known = new Set(list.map((j) => (j && j.id != null ? String(j.id) : "")));
  const ovOnly = [];
  for (const id of Object.keys(ovMap)) {
    if (known.has(id)) continue;
    const local = standaloneOvJob(ovMap, id);
    if (local) ovOnly.push(local);
  }
  return pickByInvoice(ovOnly, wantInv, customer);
}

/**
 * Find the live job for an invoice: jobsdata merged with the ov edit overlay
 * (user edits always win at render time — state.mjs contract). Falls back to
 * an overlay-only local job so an emailed link is not stuck on the send-time
 * snapshot when the invoice was never copied into jobsdata.
 */
export async function loadLiveInvoiceJob({ invoiceNo = "", jobId = "", customer = "" } = {}) {
  let doc = null;
  try {
    doc = await getStore("jobsdata").get(JOBS_KEY, { type: "json" });
  } catch (err) {
    console.error("[pay-link] refresh: jobsdata read failed", err);
  }
  let ovMap = {};
  try {
    const ovDoc = await getStore("jobstate").get(OV_KEY, { type: "json" });
    if (isPlainObject(ovDoc?.ov)) ovMap = ovDoc.ov;
  } catch (err) {
    // Overlay unavailable — jobsdata alone still beats a frozen snapshot.
    console.error("[pay-link] refresh: ov overlay read failed", err);
  }
  const jobs = Array.isArray(doc?.jobs) ? doc.jobs : [];
  return pickLiveInvoiceJob({ jobs, ov: ovMap, invoiceNo, jobId, customer });
}

function paymentRows(job) {
  return normalizePayments(job).map((p) => ({
    a: money(parseAmount(p.amount)),
    m: String(p.method || "").trim(),
    d: String(p.date || "").trim(),
    r: String(p.ref || "").trim(),
  }));
}

/**
 * Rebuild a stored invoice pay-link payload from the live job. Balance math is
 * the client's own (invoiceBalance.mjs parity copies), so the link always
 * agrees with what the office app shows. Returns null when the record must not
 * be refreshed (estimate landings, or no live job resolved).
 */
export function refreshedInvoicePayload(stored, job) {
  if (!stored || !stored.i) return null;
  if (stored.k === "e" || stored.kind === "estimate") return null;
  if (!job) return null;

  const total = invoiceTotal(job);
  const hasExplicitOpen = job.openBalance != null && job.openBalance !== "";
  const rawDue = hasExplicitOpen ? parseAmount(job.openBalance) : parseAmount(job.amount);
  // Provisional renew offers are exempt from customer-total rollups but the
  // pay page still shows the real remaining amount (mirrors the client's
  // buildPayLandingPayload, Levi 2026-08-10).
  const due = isBalanceExemptOffer(job) && rawDue > 0 ? rawDue : openBalance(job) || rawDue;
  const paid = amountPaid(job);

  // A deliberately partial "pay $X" link keeps its partial amount while that
  // much is still owed; everything else follows the live balance.
  const storedA = parseAmount(stored.a);
  const storedD = parseAmount(stored.d);
  const partial = storedA > 0 && storedD > 0 && storedA < storedD - 0.009;

  const payload = {
    ...stored,
    j: String(job.id || stored.j || "").trim(),
    a: due <= 0.009 ? 0 : partial && storedA <= due + 0.009 ? storedA : due,
    c: String(job.customer || stored.c || "").trim(),
    w: workDescription(job),
    t: total > 0 ? money(total) : String(job.amount || stored.t || ""),
    d: due > 0.009 ? money(due) : "Paid in full",
    p: paid > 0 ? money(paid) : "",
    ps: paymentRows(job),
    ph: String(job.phone || "").trim(),
    sa: firstAddressParagraph(job.serviceAddress || job.address || ""),
    ba: billToAddressForJob(job),
    z: String(job.zip || "").trim() || stored.z || "",
    as: new Date().toISOString().slice(0, 10),
    k: "i",
  };
  const lines = compactLines(job, "invoice");
  if (lines.length) payload.lines = lines;
  else delete payload.lines;
  if (payload.pay && /cardknox/i.test(String(payload.pay))) {
    try {
      const u = new URL(payload.pay);
      const amt = String(payload.a);
      u.searchParams.set("xAmount", amt);
      if (u.searchParams.has("xCustom01")) u.searchParams.set("xCustom01", amt);
      payload.pay = u.toString();
    } catch { /* keep the stored pay URL if it is not a URL */ }
  }
  // Money changed vs the minted snapshot → the stored PDF is stale too; rf
  // tells the pay page to build the PDF from this payload instead. STICKY:
  // once the amounts have drifted from the mint, the stored PDF stays stale
  // until a fresh send mints a new record (a refresh persisting the new
  // amounts must not make the next visitor trust the old PDF again).
  const moneyChanged =
    stored.rf === 1 ||
    ["a", "t", "d", "p"].some((k) => String(stored[k] ?? "") !== String(payload[k] ?? ""));
  if (moneyChanged) payload.rf = 1;
  else delete payload.rf;
  return payload;
}

function includedTotal(lines) {
  return (lines || []).reduce((sum, ln) => {
    if (ln?.on === 0) return sum;
    const q = Number(ln?.qty);
    const qty = Number.isFinite(q) ? q : 0;
    const unit = Number(ln?.unitPrice) || 0;
    return sum + Math.round(qty * unit * 100) / 100;
  }, 0);
}

/** Estimate accept page: same code, current lines. Qty 0 / optional start off. */
export function refreshedEstimatePayload(stored, job) {
  if (!stored || !job) return null;
  const lines = compactLines(job, "estimate");
  const total = Math.round(includedTotal(lines) * 100) / 100;
  return {
    ...stored,
    j: String(job.id || stored.j || "").trim(),
    c: String(job.customer || stored.c || "").trim(),
    w: workDescription(job),
    a: total,
    t: total > 0 ? money(total) : String(job.amount || stored.t || ""),
    d: total > 0 ? money(total) : "",
    lines,
    ph: String(job.phone || stored.ph || "").trim(),
    sa: firstAddressParagraph(job.serviceAddress || job.address || stored.sa || ""),
    ba: billToAddressForJob(job) || stored.ba || "",
    as: new Date().toISOString().slice(0, 10),
    k: "e",
  };
}

export function refreshedDocPayload(stored, job) {
  if (!stored || !job) return null;
  if (stored.k === "e" || stored.kind === "estimate") return refreshedEstimatePayload(stored, job);
  return refreshedInvoicePayload(stored, job);
}
