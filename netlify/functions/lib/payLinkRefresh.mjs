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

/**
 * Find the live job for an invoice: jobsdata merged with the ov edit overlay
 * (user edits always win at render time — state.mjs contract).
 *
 * Invoice numbers are NOT unique (251854 belongs to both Gabriel development
 * and Goodness and kindness), so a bare invoiceNo only resolves when it is
 * unambiguous or the customer name matches — never guess across customers.
 */
function sameDocNo(a, b) {
  const left = String(a || "").trim();
  const right = String(b || "").trim();
  if (!left || !right) return false;
  if (left === right) return true;
  const ld = left.replace(/\D/g, "");
  const rd = right.replace(/\D/g, "");
  return ld.length >= 5 && ld === rd;
}

function overlayHits(ov, wantInv) {
  const hits = [];
  for (const [id, patch] of Object.entries(ov || {})) {
    if (String(id).charAt(0) === "_" || !isPlainObject(patch)) continue;
    const inv = String(patch.invoiceNo || "").trim();
    const est = String(patch.estimateNo || "").trim();
    const ph = String((patch.permitRenew && patch.permitRenew.placeholderInvoiceNo) || "").trim();
    if (sameDocNo(inv, wantInv) || sameDocNo(est, wantInv) || sameDocNo(ph, wantInv)) {
      hits.push({ id, ...patch });
    }
  }
  return hits;
}

function pickNamed(hits, customer) {
  if (hits.length === 1) return hits[0];
  if (hits.length < 2) return null;
  const want = normName(customer);
  const named = want ? hits.filter((j) => normName(j.customer) === want) : [];
  const pool = named.length ? named : want ? [] : hits;
  if (!pool.length) return null;
  if (pool.length > 1 && !want && hits.length > 1) return null;
  return pool.sort((a, b) => (Number(a._savedAt) || 0) - (Number(b._savedAt) || 0)).pop() || null;
}

export async function loadLiveInvoiceJob({ invoiceNo = "", jobId = "", customer = "" } = {}) {
  // A jobsdata miss must not skip the overlay. Local jobs live only there.
  let jobs = [];
  try {
    const doc = await getStore("jobsdata").get(JOBS_KEY, { type: "json" });
    jobs = Array.isArray(doc?.jobs) ? doc.jobs : [];
  } catch (err) {
    console.error("[pay-link] refresh: jobsdata read failed", err);
  }
  let ov = {};
  try {
    const ovDoc = await getStore("jobstate").get(OV_KEY, { type: "json" });
    ov = ovDoc?.ov && typeof ovDoc.ov === "object" ? ovDoc.ov : {};
  } catch (err) {
    console.error("[pay-link] refresh: ov overlay read failed", err);
  }
  const wantId = String(jobId || "").trim();
  const wantInv = String(invoiceNo || "").trim();
  let job = wantId ? jobs.find((j) => j && String(j.id || "") === wantId) || null : null;
  if (!job && wantId && isPlainObject(ov[wantId])) {
    job = { id: wantId, ...ov[wantId] };
  }
  if (!job && wantInv) {
    const matches = jobs.filter(
      (j) => j && (sameDocNo(j.invoiceNo, wantInv) || sameDocNo(j.estimateNo, wantInv))
    );
    if (matches.length === 1) {
      job = matches[0];
    } else if (matches.length > 1) {
      job = pickNamed(matches, customer);
    }
    if (!job) {
      const hits = overlayHits(ov, wantInv);
      job = pickNamed(hits, customer);
    }
  }
  if (!job) return null;
  const patch = ov[String(job.id)];
  if (isPlainObject(patch) && job !== patch) job = deepMerge(job, patch);
  return job;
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
    pd: due <= 0.009 && paid > 0.009 ? 1 : 0,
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

/** Rewrite stored pay links for this job so a save updates links already sent. */
export async function refreshStoredLinksForJob(job) {
  if (!job || typeof job !== "object") return;
  const inv = String(job.invoiceNo || job.estimateNo || "").replace(/\D/g, "");
  const id = String(job.id || "").trim();
  if (!inv && !id) return;
  const store = getStore("paylinks");
  const keys = new Set();
  const direct = String(job.lastSentDoc?.payCode || job.payCode || "").trim();
  if (direct) keys.add(`pl-${direct}`);
  try {
    const listed = await store.list();
    for (const blob of listed?.blobs || []) {
      const key = String(blob?.key || "");
      if (!key.startsWith("pl-")) continue;
      if (inv && key.includes(inv)) keys.add(key);
    }
  } catch (err) {
    console.error("[pay-link] save refresh: list failed", err);
  }
  for (const key of keys) {
    try {
      const raw = await store.get(key, { type: "text" });
      const record = raw ? JSON.parse(raw) : null;
      const payload = record?.payload;
      if (!payload) continue;
      const sameJob = id && String(payload.j || "") === id;
      const sameNo = inv && String(payload.i || "").replace(/\D/g, "") === inv;
      if (!sameJob && !sameNo) continue;
      const fresh = refreshedDocPayload(payload, job);
      if (!fresh) continue;
      if (JSON.stringify(fresh) === JSON.stringify(payload)) continue;
      await store.set(key, JSON.stringify({ ...record, payload: fresh, refreshedAt: Date.now() }), {
        metadata: { invoiceNo: String(payload.i || ""), ts: Date.now(), refreshed: "1" },
      });
    } catch (err) {
      console.error("[pay-link] save refresh failed", key, err);
    }
  }
}
