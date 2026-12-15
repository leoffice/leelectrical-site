// QuickBooks estimate/invoice payloads — line items, ShipAddr, progress billing.
import { parseAmount, fmt$ } from "./format.js";
import { effectiveServiceAddress } from "./customerSync.js";
import { preferredChangeOrderDocNo } from "./changeOrder.js";
import {
  inferProgressInvoiceLines,
  isFromEstimateMode,
  isProgressBillingContext,
  normalizeProgressInvoiceLines,
  progressBillLines,
  progressPctFromLines,
  contractTotalForJob,
} from "./progressBilling.js";
import { discountCommandFields, docTotalAfterDiscount, discountInputFromJob } from "./docDiscount.js";

let _lineRowSeq = 0;
/** Stable row id so deleting a middle line does not remount the rest (Levi thrash #16). */
export function nextLineRowId() {
  _lineRowSeq += 1;
  return "ln-" + Date.now().toString(36) + "-" + _lineRowSeq.toString(36);
}

export function emptyLine() {
  return { itemName: "", itemId: "", description: "", qty: 1, unitPrice: 0, _rowId: nextLineRowId() };
}

/** Ensure imported lines keep a stable React key across reorders/deletes. */
export function ensureLineRowId(ln) {
  if (ln && ln._rowId) return ln;
  return { ...(ln || {}), _rowId: nextLineRowId() };
}

export function lineAmount(line) {
  // Explicit 0 qty stays 0 (progress lines not yet billed). Missing qty → 1.
  const hasQty = line?.qty != null && line.qty !== "";
  const q = hasQty ? parseAmount(line.qty) : 1;
  const p = parseAmount(line?.unitPrice) || parseAmount(line?.rate) || 0;
  if (p) return Math.round((q || 0) * p * 100) / 100;
  // QBO / office imports sometimes only carry Amount
  return parseAmount(line?.amount) || 0;
}

export function linesTotal(lines) {
  return (lines || []).reduce((s, ln) => s + lineAmount(ln), 0);
}

/** Scale estimate lines by progress % (e.g. 50% deposit invoice). */
export function scaleLines(lines, progressPct) {
  const pct = Math.min(100, Math.max(0, parseAmount(progressPct))) / 100;
  if (!pct || pct >= 1) return (lines || []).map((ln) => ({ ...ln }));
  return (lines || []).map((ln) => ({
    ...ln,
    qty: ln.qty,
    unitPrice: Math.round(parseAmount(ln.unitPrice) * pct * 100) / 100,
    description: (ln.description || "") + (pct < 1 ? ` (${progressPct}% progress)` : ""),
  }));
}

export function initialLines(job, { kind, mode, progressPct } = {}) {
  const saved = kind === "estimate" ? job.estimateLines : job.invoiceLines;
  if (saved && saved.length) {
    if (kind === "invoice" && isFromEstimateMode(mode) && job.estimateLines?.length) {
      return progressBillLines(job.estimateLines, progressPct ?? 100);
    }
    const mapped = saved.map((ln) => ensureLineRowId({ ...emptyLine(), ...ln }));
    if (kind === "invoice" && isProgressBillingContext(job, { kind, mode })) {
      return normalizeProgressInvoiceLines(mapped, contractTotalForJob(job), job.estimateLines).map(ensureLineRowId);
    }
    return mapped;
  }
  if (kind === "invoice" && mode === "edit" && isProgressBillingContext(job, { kind, mode })) {
    return inferProgressInvoiceLines(job);
  }
  if (kind === "invoice" && isFromEstimateMode(mode) && job.estimateLines?.length) {
    return progressBillLines(job.estimateLines, progressPct ?? 50);
  }
  const amt = parseAmount(job.amount);
  if (amt > 0) {
    return [{ itemName: "General electrical work", description: job.title || "", qty: 1, unitPrice: amt }];
  }
  return [emptyLine()];
}

export function shipAddrPayload(serviceAddress, apartment) {
  const line1 = String(serviceAddress || "").trim();
  const line2 = String(apartment || "").trim();
  const addr = { Line1: line1 };
  if (line2) addr.Line2 = line2;
  return addr;
}

/** Command payload for create_estimate / create_invoice (host → QBO API). */
export function buildDocCommandPayload(job, { kind, lines, serviceAddress, apartment, mode, progressPct, send, recurring }) {
  const subtotal = linesTotal(lines);
  const discInput = discountInputFromJob(job);
  const total = docTotalAfterDiscount(subtotal, discInput);
  const discFields = discountCommandFields(
    {
      ...job,
      discountType: discInput.type,
      discountPercent: discInput.type === "percent" ? discInput.value : 0,
      discount: discInput.type === "amount" ? discInput.value : job.discount,
    },
    subtotal
  );
  const base = {
    customer: job.customer || job.businessName || "",
    businessName: job.businessName || job.customer || "",
    qboCustomerId: job.qboCustomerId || "",
    email: job.email || "",
    personName: job.personName || "",
    jobTitle: job.title || "",
    serviceAddress: serviceAddress || effectiveServiceAddress(job),
    apartment: apartment || job.apartment || "",
    shipAddr: shipAddrPayload(serviceAddress || effectiveServiceAddress(job), apartment || job.apartment),
    lines: (lines || []).map((ln) => ({
      itemName: String(ln.itemName || ln.item || "").trim() || "General electrical work",
      itemId: ln.itemId || "",
      description: ln.description || "",
      qty: parseAmount(ln.qty) || 1,
      unitPrice: parseAmount(ln.unitPrice) || 0,
      amount: lineAmount(ln),
    })),
    subtotal,
    total,
    totalFormatted: fmt$(total),
    attachments: [],
    send: !!send,
    ...discFields,
  };
  if (kind === "invoice") {
    // Change-order invoices: original invoice # + -CO- + seq (e.g. 251100-CO-01).
    base.invoiceNo =
      String(job.invoiceNo || "").trim() || preferredChangeOrderDocNo(job, "invoice") || "";
    base.source = isFromEstimateMode(mode) ? "estimate" : "new";
    base.estimateNo = job.estimateNo || "";
    const contract = contractTotalForJob(job);
    base.progressPct =
      progressPct != null
        ? parseAmount(progressPct)
        : contract > 0
        ? progressPctFromLines(lines, contract)
        : 100;
    base.progressBilling = base.progressPct < 99.99;
    if (recurring) base.recurring = recurring;
  }
  if (kind === "estimate") {
    base.estimateNo =
      String(job.estimateNo || "").trim() || preferredChangeOrderDocNo(job, "estimate") || "";
  }
  return base;
}

export function docIdempotencyKey(kind, jobId, lines, mode, extras) {
  const sig = (lines || [])
    .map((ln) => [ln.itemName, ln.qty, ln.unitPrice].join(":"))
    .join("|")
    .slice(0, 80);
  const prefix =
    mode === "edit"
      ? kind === "estimate"
        ? "update_estimate:"
        : "update_invoice:"
      : kind === "estimate"
      ? "create_estimate:"
      : "create_invoice:";
  // Discount / face total must be in the key. Same lines + a new $ off used to
  // dedupe update_invoice (Levi inv #201762 remaining $1,620 applied twice,
  // QBO never got the discount, next pull wiped the overlay).
  let tail = "";
  if (extras && typeof extras === "object") {
    const disc = extras.discount != null && extras.discount !== "" ? String(extras.discount) : "";
    const amt = extras.amount != null && extras.amount !== "" ? String(extras.amount) : "";
    if (disc || amt) tail = `:d${disc}:a${amt}`;
  }
  return prefix + jobId + ":" + sig + tail;
}