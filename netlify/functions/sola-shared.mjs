import { getStore } from "./lib/storage/index.mjs";

export const COMMANDS_KEY = "commands-v1";
export const JOBS_KEY = "jobsdata-v1";
export const STATE_KEY = "ov-v1";
export const FEE_RATE = 0.035;

export function todayISO() {
  return new Date().toISOString().slice(0, 10);
}

export function fmtAmt(n) {
  const v = Number(n);
  if (!Number.isFinite(v) || v <= 0) return "";
  return v % 1 === 0 ? String(Math.round(v)) : v.toFixed(2);
}

export function parseMoney(raw) {
  const n = parseFloat(String(raw || "").replace(/[$,]/g, ""));
  return Number.isFinite(n) ? n : 0;
}

/** True when this invoice should not accept another card/ACH charge. */
export function invoiceAlreadyPaid(job) {
  if (!job || typeof job !== "object") return false;
  const pr = job.permitRenew || job.permitRenewMock || {};
  if (job.paid === true || pr.paid === true) return true;
  if (job.openBalance != null && job.openBalance !== "" && parseMoney(job.openBalance) <= 0.01) {
    return true;
  }
  const pays = Array.isArray(job.payments) ? job.payments : [];
  const paidSum = pays.reduce((s, p) => s + parseMoney(p && p.amount), 0);
  const face = parseMoney(job.amount);
  if (face > 0.01 && paidSum >= face - 0.01) return true;
  return false;
}

export function fmtMoney(n) {
  return n % 1 ? "$" + n.toFixed(2) : "$" + Math.round(n);
}

export function normalizeCardMethod(raw) {
  const s = String(raw || "").trim();
  if (!s || /^card$/i.test(s)) return "Credit card";
  if (/^visa$|^mastercard$|^mc$|^amex$|^discover$/i.test(s)) return "Credit card";
  return s;
}

export function principalFromCharge(chargeAmount, includeFee = true) {
  const charge = parseMoney(chargeAmount);
  if (!charge) return 0;
  if (!includeFee) return charge;
  return Math.round((charge / (1 + FEE_RATE)) * 100) / 100;
}

export function chargeFromPrincipal(principal, includeFee = true) {
  const base = parseMoney(principal);
  if (!base) return 0;
  if (!includeFee) return base;
  return Math.round(base * (1 + FEE_RATE) * 100) / 100;
}

function normalizePayments(job) {
  const list = Array.isArray(job?.payments) ? job.payments.map((p) => ({ ...p })) : [];
  const legacy = job?.payment;
  if (legacy && (legacy.amount || legacy.method || legacy.ref)) {
    const lid = legacy.id || "legacy-" + (legacy.date || legacy.ref || "0");
    if (!list.some((p) => p.id === lid)) list.push({ ...legacy, id: lid });
  }
  return list.filter((p) => parseMoney(p.amount) > 0 || p.method || p.ref);
}

function owedAtStart(job, payments) {
  if (job?.paymentBaseline != null && job.paymentBaseline !== "") return parseMoney(job.paymentBaseline);
  const paidSum = payments.reduce((s, p) => s + parseMoney(p.amount), 0);
  const curOpen = job?.openBalance != null && job.openBalance !== "" ? parseMoney(job.openBalance) : null;
  if (curOpen != null && paidSum > 0) return curOpen + paidSum;
  const hay = [job?.notes, job?.followUp?.text].filter(Boolean).join(" ");
  const m = hay.match(/(?:open\s*balance|balance\s*due|balance|owes?|remaining)\D{0,8}\$?\s*([\d,]+(?:\.\d+)?)/i);
  if (m) return parseMoney(m[1]);
  return parseMoney(job?.amount) || parseMoney(job?.openBalance);
}

export async function findJobId(invoiceNo, jobHint) {
  const hint = String(jobHint || "").trim();
  const inv = String(invoiceNo || "").trim();
  // Match the live invoice first (overlay LE- renews). A synthetic pay-page
  // job id must not skip the paid overlay row and allow a second charge.
  if (inv) {
    const store = getStore("jobsdata");
    const doc = (await store.get(JOBS_KEY, { type: "json", consistency: "strong" })) || {};
    const job = (doc.jobs || []).find((j) => String(j.invoiceNo || "").trim() === inv);
    if (job?.id) return job.id;
    try {
      const stateStore = getStore("jobstate");
      const state =
        (await stateStore.get(STATE_KEY, { type: "json", consistency: "strong" })) || {};
      const ov = state.ov || {};
      for (const [id, patch] of Object.entries(ov)) {
        if (String(id).charAt(0) === "_") continue;
        if (!patch || typeof patch !== "object") continue;
        if (String(patch.invoiceNo || "").trim() === inv) return id;
        const pr = patch.permitRenew || {};
        if (String(pr.placeholderInvoiceNo || "").trim() === inv) return id;
      }
    } catch {
      /* overlay optional */
    }
  }
  return hint;
}

export async function loadMergedJob(jobId, invoiceNo) {
  const jid = String(jobId || "").trim();
  const inv = String(invoiceNo || "").trim();
  const jobsStore = getStore("jobsdata");
  const stateStore = getStore("jobstate");
  const jobsDoc =
    (await jobsStore.get(JOBS_KEY, { type: "json", consistency: "strong" })) || { jobs: [] };
  const jobs = jobsDoc.jobs || [];
  let job =
    (jid && jobs.find((j) => j && String(j.id) === jid)) ||
    (inv && jobs.find((j) => j && String(j.invoiceNo || "").trim() === inv)) ||
    null;
  const state =
    (await stateStore.get(STATE_KEY, { type: "json", consistency: "strong" })) || { ov: {} };
  const ov = (state.ov || {})[jid || (job && job.id) || ""] || {};
  if (!job && ov && typeof ov === "object" && Object.keys(ov).length) {
    job = { id: jid, ...ov };
  } else if (job) {
    job = { ...job, ...ov, permitRenew: { ...(job.permitRenew || {}), ...(ov.permitRenew || {}) } };
  }
  return job;
}

async function loadJobEmail(jobId, invoiceNo) {
  const jobsStore = getStore("jobsdata");
  const stateStore = getStore("jobstate");
  const jobsDoc =
    (await jobsStore.get(JOBS_KEY, { type: "json", consistency: "strong" })) || { jobs: [] };
  let job =
    (jobsDoc.jobs || []).find((j) => String(j.id) === String(jobId)) ||
    (jobsDoc.jobs || []).find((j) => String(j.invoiceNo || "").trim() === String(invoiceNo || "").trim()) ||
    {};
  const cur =
    (await stateStore.get(STATE_KEY, { type: "json", consistency: "strong" })) || { ov: {} };
  const ov = (cur.ov || {})[job.id] || {};
  return String(ov.email || job.email || "").trim();
}

export async function enqueueRecordPayment({ jobId, invoiceNo, amount, ref, method, note }) {
  const store = getStore("commands");
  const doc =
    (await store.get(COMMANDS_KEY, { type: "json", consistency: "strong" })) ||
    { commands: [], seq: 0, ts: 0 };
  const idk = ref
    ? `sola-pay:${invoiceNo}:${ref}`
    : `sola-pay:${invoiceNo}:${amount}`;
  const existing = (doc.commands || []).find(
    (c) => c.idempotencyKey === idk && c.status !== "failed"
  );
  if (existing) return { deduped: true, command: existing };

  const email = await loadJobEmail(jobId, invoiceNo);
  const now = Date.now();
  doc.seq = (doc.seq || 0) + 1;
  // LE- on a local-* job = LE Pro-only until (or unless) create_invoice. Host also
  // recovers any not_found by keeping payment local.
  const invStr = String(invoiceNo || "");
  const localOnly =
    invStr.toUpperCase().startsWith("LE-") &&
    String(jobId || "").startsWith("local-");
  const command = {
    id: "c" + now + Math.random().toString(36).slice(2, 6),
    num: doc.seq,
    type: "record_payment",
    jobId: jobId || "",
    lane: "deterministic",
    status: "queued",
    attempts: 0,
    maxAttempts: 3,
    payload: {
      invoiceNo: String(invoiceNo),
      amount: fmtAmt(amount),
      method: normalizeCardMethod(method),
      ref: ref || "",
      date: todayISO(),
      note: note || "Sola card payment",
      email,
      sendReceipt: true,
      ...(localOnly ? { localOnly: true } : {}),
    },
    idempotencyKey: idk,
    createdAt: now,
    updatedAt: now,
    result: null,
    error: null,
    escalatedAt: 0,
    audit: [{ ts: now, status: "queued", note: "sola-payment" }],
  };
  doc.commands = doc.commands || [];
  doc.commands.push(command);
  doc.ts = now;
  await store.setJSON(COMMANDS_KEY, doc);
  return { deduped: false, command };
}

export async function patchJobPayment(jobId, amount, ref, method) {
  if (!jobId) return;
  const jobsStore = getStore("jobsdata");
  const stateStore = getStore("jobstate");
  const jobsDoc =
    (await jobsStore.get(JOBS_KEY, { type: "json", consistency: "strong" })) || { jobs: [] };
  const baseJob = (jobsDoc.jobs || []).find((j) => String(j.id) === String(jobId)) || {};
  const cur =
    (await stateStore.get(STATE_KEY, { type: "json", consistency: "strong" })) ||
    { ov: {}, ts: 0 };
  const ov = cur.ov || {};
  const prev = ov[jobId] || {};
  const merged = { ...baseJob, ...prev };
  const payId = ref ? "sola-" + ref : "sola-" + Date.now();
  const existing = normalizePayments(merged);
  if (existing.some((p) => p.id === payId)) return;

  const entry = {
    id: payId,
    amount: fmtMoney(amount),
    method: normalizeCardMethod(method),
    ref: ref || "",
    date: todayISO(),
    recorded: false,
    source: "sola",
  };
  const list = [...existing, entry];
  // Baseline must use payments BEFORE the new entry. Including the new payment in
  // paidSum while openBalance is still pre-payment double-counts (open + all pays).
  const owed = owedAtStart(merged, existing);
  const paidSum = list.reduce((s, p) => s + parseMoney(p.amount), 0);
  const latest = list.slice().sort((a, b) => String(a.date || "").localeCompare(String(b.date || ""))).pop();

  // If a prior bad baseline was 2× invoice (double-count bug), prefer invoice amount.
  let baseline =
    prev.paymentBaseline != null && prev.paymentBaseline !== ""
      ? parseMoney(prev.paymentBaseline)
      : owed;
  const invAmt = parseMoney(merged.amount);
  if (invAmt > 0 && baseline > invAmt * 1.5 && paidSum <= invAmt + 0.01) {
    baseline = invAmt;
  }
  let remaining = Math.max(0, baseline - paidSum);
  let fullPay = remaining <= 0.01;

  // Any permit-renew job (mock or real): payment → paid + update_permit queue
  // (Levi 2026-08-11: auto-notify staff + Deploy/update-permit box).
  const pr = merged.permitRenew || merged.permitRenewMock || prev.permitRenew || {};
  const isPermitRenew =
    !!(
      pr.mock ||
      pr.phase === "A" ||
      pr.phase === 1 ||
      pr.phase === "real" ||
      pr.realTest ||
      pr.scenarioId ||
      pr.provisional ||
      pr.noticeOnly ||
      pr.invoiceMaterialized
    ) || /permit\s+renew/i.test(String(merged.title || prev.title || ""));
  if (isPermitRenew && paidSum > 0.009) {
    fullPay = true;
    remaining = 0;
  }

  const prPatch =
    isPermitRenew && fullPay
      ? {
          permitRenew: {
            ...(typeof pr === "object" ? pr : {}),
            provisional: false,
            excludeFromBalanceDue: false,
            dismissed: false,
            paid: true,
            paidAt: entry.date,
            paidAmount: paidSum,
            paidRef: ref || "",
            nextStep: "update_permit",
            /** Staff-facing flag for Permits tab “Paid — update permit” box */
            deployUpdate: true,
            queueUpdatePermit: true,
            // Host command_listener stamps paidNotifyAt after Telegram (once).
          },
          excludeFromBalanceDue: false,
          _balanceExempt: false,
          // Mock leftover cleanup may have soft-deleted before ACH landed (LE-2702).
          // Payment must resurrect so Deploy / Renewal paid list can see the job.
          _deleted: false,
          _archived: false,
          deletedAt: "",
        }
      : isPermitRenew
        ? {
            excludeFromBalanceDue: false,
            _balanceExempt: false,
            permitRenew: {
              ...(typeof pr === "object" ? pr : {}),
              provisional: false,
              excludeFromBalanceDue: false,
            },
          }
        : {};

  const patch = {
    ...prev,
    payments: list,
    paymentBaseline: baseline,
    openBalance: fullPay ? 0 : remaining,
    paid: fullPay,
    payment: latest || null,
    status: fullPay
      ? { Paid: { s: "done", d: entry.date }, "Follow-up": { s: "done", d: entry.date } }
      : { Paid: { s: "" }, "Follow-up": { s: "" } },
    ...prPatch,
  };
  ov[jobId] = patch;
  await stateStore.setJSON(STATE_KEY, { ov, ts: Date.now() });
}

async function patchJobCardOnFile(jobId, cardToken, cardMasked) {
  if (!jobId || !cardToken) return;
  const stateStore = getStore("jobstate");
  const cur =
    (await stateStore.get(STATE_KEY, { type: "json", consistency: "strong" })) ||
    { ov: {}, ts: 0 };
  const ov = cur.ov || {};
  ov[jobId] = {
    ...(ov[jobId] || {}),
    solaCardToken: cardToken,
    solaCardMasked: cardMasked || ov[jobId]?.solaCardMasked || "",
  };
  await stateStore.setJSON(STATE_KEY, { ov, ts: Date.now() });
}

/** Apply an approved Sola payment to commands + job overlay. */
export async function applyApprovedSolaPayment({
  jobId,
  invoiceNo,
  amount,
  ref,
  method,
  note,
  cardToken,
  cardMasked,
}) {
  const jid = jobId || (await findJobId(invoiceNo, jobId));
  await enqueueRecordPayment({ jobId: jid, invoiceNo, amount, ref, method, note });
  await patchJobPayment(jid, amount, ref, method);
  if (cardToken) await patchJobCardOnFile(jid, cardToken, cardMasked);
  return jid;
}