// Client helpers for the public estimate View-and-Approve landing page.

import { parseAmount, fmt$ } from "./format.js";
import { functionsBase } from "./functionsBase.js";
import { progressBillLines } from "./progressBilling.js";
import { lineAmount, linesTotal } from "./qboDoc.js";
import { buildEstimatePdfFromJob, buildInvoicePdfFromJob } from "./invoicePdf.js";
import { resolveBillToAddress } from "./docBillTo.js";

/** Qty 0 and lines marked optional start unchecked on the accept page. */
export function lineIncludedByDefault(ln) {
  if (!ln) return false;
  if (ln.on === 0 || ln.optional === 1 || ln.optional === true || ln.checked === false) return false;
  if (ln.qty == null || ln.qty === "") return true;
  const q = Number(ln.qty);
  return !(Number.isFinite(q) && q === 0);
}

export function isEstimateLanding(data) {
  if (!data) return false;
  if (data.k === "i" || data.kind === "invoice") return false;
  if (data.k === "e" || data.kind === "estimate") return true;
  return Array.isArray(data.lines) && data.lines.length > 0 && !data.pay && !data.sl;
}

export function estimateDocNo(data) {
  return String(data?.en || data?.i || "").trim();
}

/**
 * Map public estimate landing payload → job shape for client PDF.
 * Used when docs store has no est-{no} yet (test links, or send-time upload miss).
 */
export function buildEstimateJobFromPayload(data) {
  const estNo = estimateDocNo(data);
  const lines = Array.isArray(data?.lines) ? data.lines : [];
  const total =
    lines.length > 0
      ? lines.reduce((s, ln) => s + lineAmount(ln), 0)
      : parseAmount(data?.a) || parseAmount(String(data?.t || "").replace(/[$,]/g, "")) || 0;
  return {
    id: String(data?.j || "").trim(),
    customer: String(data?.c || "").trim(),
    businessName: String(data?.businessName || data?.c || "").trim(),
    personName: String(data?.personName || "").trim(),
    qboCustomerId: String(data?.qboCustomerId || "").trim(),
    email: String(data?.e || "").trim(),
    phone: String(data?.ph || "").trim(),
    title: String(data?.w || "Electrical services").trim(),
    serviceAddress: String(data?.sa || "").trim(),
    billingAddress: String(data?.ba || "").trim(),
    address: String(data?.sa || data?.ba || "").trim(),
    apartment: String(data?.apartment || "").trim(),
    zip: String(data?.z || "").trim(),
    estimateNo: estNo,
    estimateLines: lines.length
      ? lines
      : total > 0
        ? [{ itemName: "Electrical services", description: String(data?.w || "").trim(), qty: 1, unitPrice: total }]
        : [],
    amount: total,
    openBalance: total,
    payments: [],
  };
}

/** Build estimate PDF blob from landing payload (client qb-pdf). */
export async function buildEstimatePdfBlobFromPayload(data) {
  const job = buildEstimateJobFromPayload(data);
  if (!job.estimateNo && !job.estimateLines?.length && !(job.amount > 0)) {
    return { ok: false, error: "no_data", job };
  }
  const blob = await buildEstimatePdfFromJob(job);
  if (!blob) return { ok: false, error: "no_pdf", job };
  return { ok: true, blob, job };
}

/**
 * Map public invoice pay-landing payload → job shape for client PDF.
 * Used when docs store has no inv-{no} yet (host offline / upload miss).
 */
export function buildInvoiceJobFromPayload(data) {
  const invNo = String(data?.i || "").trim();
  const total =
    parseAmount(String(data?.t || "").replace(/[$,]/g, "")) ||
    parseAmount(data?.a) ||
    0;
  const due =
    parseAmount(String(data?.d || "").replace(/[$,]/g, "")) ||
    parseAmount(data?.a) ||
    total;
  const work = String(data?.w || "Electrical services").trim();
  const pays = Array.isArray(data?.ps)
    ? data.ps.map((p) => ({
        amount: parseAmount(p?.a),
        method: String(p?.m || "").trim(),
        date: String(p?.d || "").trim(),
        ref: String(p?.r || "").trim(),
      }))
    : [];
  // Prefer line items from the pay link (change orders carry full scope here).
  const fromPayload = Array.isArray(data?.lines)
    ? data.lines
        .filter((ln) => ln && (ln.description || ln.itemName || lineAmount(ln)))
        .map((ln) => ({
          itemName: String(ln.itemName || "").trim(),
          description: String(ln.description || ln.itemName || work).trim(),
          qty: ln.qty == null || ln.qty === "" ? 1 : Number(ln.qty) || 0,
          unitPrice: Number(ln.unitPrice) || lineAmount(ln) || 0,
        }))
    : [];
  const invoiceLines =
    fromPayload.length > 0
      ? fromPayload
      : total > 0
        ? [{ itemName: "Electrical services", description: work, qty: 1, unitPrice: total }]
        : [];
  const email = String(data?.e || "").trim();
  const phone = String(data?.ph || "").trim();
  const serviceAddress = String(data?.sa || "").trim();
  const isRenew = !!(data?.renewCta || data?.renewScenarioId || data?.permitRenew);
  // Never put service street under Bill To for renew (Levi 2026-08-10 — Forty Hampton).
  const shell = {
    title: work,
    billingAddress: String(data?.ba || "").trim(),
    serviceAddress,
    address: serviceAddress || String(data?.ba || "").trim(),
    email,
    phone,
    permitRenew: isRenew ? data.permitRenew || { cta: true } : undefined,
    renewCta: data?.renewCta,
    renewScenarioId: data?.renewScenarioId,
  };
  const billingAddress = resolveBillToAddress(shell);
  return {
    id: String(data?.j || "").trim(),
    customer: String(data?.c || "").trim(),
    email,
    phone,
    title: work,
    serviceAddress,
    billingAddress,
    address: serviceAddress || billingAddress,
    zip: String(data?.z || "").trim(),
    invoiceNo: invNo,
    invoiceLines,
    amount: total,
    openBalance: due,
    payments: pays,
    permitRenew: shell.permitRenew,
    renewCta: data?.renewCta,
    renewScenarioId: data?.renewScenarioId,
  };
}

/** Build invoice PDF blob from landing payload (client qb-pdf) — no office computer needed. */
export async function buildInvoicePdfBlobFromPayload(data) {
  const job = buildInvoiceJobFromPayload(data);
  if (!job.invoiceNo && !(job.amount > 0)) {
    return { ok: false, error: "no_data", job };
  }
  const blob = await buildInvoicePdfFromJob(job);
  if (!blob) return { ok: false, error: "no_pdf", job };
  return { ok: true, blob, job };
}

export function depositPctFromPayload(data) {
  const n = parseAmount(data?.dp);
  return n > 0 && n <= 100 ? n : 50;
}

export function depositAmountFromPayload(data, pct) {
  const p = pct != null ? pct : depositPctFromPayload(data);
  if (Array.isArray(data?.lines) && data.lines.length) {
    const lines = progressBillLines(data.lines, p);
    return lines.reduce((s, ln) => s + lineAmount(ln), 0);
  }
  const total = parseAmount(data?.a) || parseAmount(String(data?.t || "").replace(/[$,]/g, ""));
  return Math.round(total * (p / 100) * 100) / 100;
}

export function buildDepositInvoiceJob(data, { depositPct, invoiceNo } = {}) {
  const pct = depositPct != null ? depositPct : depositPctFromPayload(data);
  const estNo = estimateDocNo(data);
  const invNo = String(invoiceNo || `D-${estNo || Date.now().toString().slice(-8)}`).trim();
  const lines = progressBillLines(data?.lines || [], pct);
  const total = lines.reduce((s, ln) => s + lineAmount(ln), 0);
  return {
    id: String(data?.j || "").trim(),
    customer: String(data?.c || "").trim(),
    businessName: String(data?.businessName || data?.c || "").trim(),
    personName: String(data?.personName || "").trim(),
    qboCustomerId: String(data?.qboCustomerId || "").trim(),
    email: String(data?.e || "").trim(),
    phone: String(data?.ph || "").trim(),
    title: String(data?.w || "Electrical services").trim(),
    serviceAddress: String(data?.sa || "").trim(),
    billingAddress: String(data?.ba || "").trim(),
    address: String(data?.sa || data?.ba || "").trim(),
    apartment: String(data?.apartment || "").trim(),
    zip: String(data?.z || "").trim(),
    estimateNo: estNo,
    invoiceNo: invNo,
    estimateLines: data?.lines || [],
    invoiceLines: lines,
    amount: total,
    openBalance: total,
    payments: [],
  };
}

export async function blobToBase64(blob) {
  const buf = await blob.arrayBuffer();
  const bytes = new Uint8Array(buf);
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

/** Build deposit invoice PDF (client qb-pdf) for the estimate-action API. */
export async function buildDepositInvoicePdfB64(data, opts = {}) {
  const job = buildDepositInvoiceJob(data, opts);
  const blob = await buildInvoicePdfFromJob(job);
  if (!blob) return { ok: false, error: "no_pdf", job };
  const pdfB64 = await blobToBase64(blob);
  return { ok: true, pdfB64, job, invoiceNo: job.invoiceNo, amount: job.amount };
}

export async function postEstimateAction({ code, action, pdfB64, invoiceNo, depositPct, officeOnly, lines }) {
  const res = await fetch(`${functionsBase()}/estimate-action`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      code,
      action,
      pdfB64: pdfB64 || undefined,
      invoiceNo: invoiceNo || undefined,
      depositPct: depositPct != null ? depositPct : undefined,
      officeOnly: !!officeOnly,
      lines: Array.isArray(lines) ? lines : undefined,
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok && !data.ok) {
    throw new Error(data.message || data.error || `HTTP ${res.status}`);
  }
  return data;
}

export function formatDepositCta(amount, pct = 50) {
  const a = typeof amount === "number" ? amount : parseAmount(amount);
  if (a > 0) return `Generate Invoice with ${pct}% Deposit (${fmt$(a)})`;
  return `Generate Invoice with ${pct}% Deposit`;
}

// re-export for tests
export { linesTotal, progressBillLines };
