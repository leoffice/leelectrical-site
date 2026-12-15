// Outside-the-office movements for History: customer opened a link, paid
// from the pay page, or a calendar appointment was set/changed.
import { evStart } from "./format.js";
import { fmt$ } from "./format.js";
import { parseAmount } from "./format.js";
import { normalizePayments, normalizePaymentMethod } from "./payments.js";
import { linkedJobForEvent } from "./calendarLink.js";
import {
  normalizeSortDate,
  relativeTxnWhen,
  shortTxnDate,
  txnClockRaw,
} from "./customerTransactions.js";

const OUTSIDE_PAY_SOURCES = new Set([
  "sola",
  "cardknox",
  "customer",
  "pay",
  "pay-page",
  "paypage",
  "ach",
  "card",
]);

export function isOutsidePayment(p) {
  if (!p) return false;
  if (p.fromCustomer || p.customerPaid) return true;
  const src = String(p.source || "").toLowerCase();
  if (OUTSIDE_PAY_SOURCES.has(src)) return true;
  return false;
}

function tsFrom(raw) {
  if (raw == null || raw === "") return 0;
  if (typeof raw === "number" && Number.isFinite(raw)) {
    return raw > 1e12 ? raw : raw > 1e9 ? raw * 1000 : 0;
  }
  const s = String(raw);
  const n = Date.parse(s);
  if (Number.isFinite(n)) return n;
  const d = normalizeSortDate(s);
  if (!d) return 0;
  const t = Date.parse(d + "T12:00:00");
  return Number.isFinite(t) ? t : 0;
}

function isoFromTs(ts) {
  if (!ts) return "";
  try {
    return new Date(ts).toISOString();
  } catch {
    return "";
  }
}

export function calendarMovementKind(event) {
  const created = tsFrom(event?.created || event?.createdAt);
  const updated = tsFrom(event?.updated || event?.updatedAt);
  if (created && updated && updated - created > 60_000) return "calendar_change";
  return "calendar_new";
}

function jobForDoc(jobs, docNo) {
  const want = String(docNo || "").trim();
  if (!want) return null;
  return (
    (jobs || []).find((j) => String(j.invoiceNo || "").trim() === want) ||
    (jobs || []).find((j) => String(j.estimateNo || "").trim() === want) ||
    null
  );
}

/**
 * Flat outside-movement rows, newest first.
 * kinds: view | pay | calendar_new | calendar_change
 */
export function buildOutsideMovements({ jobs = [], events = [], views = [], now = new Date() } = {}) {
  const rows = [];
  const seen = new Set();

  for (const v of views || []) {
    if (!v) continue;
    const at = tsFrom(v.at || v.ts || v.when);
    const docNo = String(v.docNo || v.invoiceNo || v.estimateNo || "").trim();
    const job = v.jobId
      ? (jobs || []).find((j) => String(j.id) === String(v.jobId))
      : jobForDoc(jobs, docNo);
    const id = "view:" + (v.id || docNo + ":" + at);
    if (seen.has(id)) continue;
    seen.add(id);
    const sortDate = normalizeSortDate(v.at || v.ts) || isoFromTs(at).slice(0, 10);
    const kindLabel = String(v.docKind || v.kind || "").toLowerCase() === "estimate" ? "estimate" : "invoice";
    rows.push({
      id,
      kind: "view",
      sortDate,
      sortTs: at || tsFrom(sortDate),
      jobId: job?.id || v.jobId || "",
      customer: String(v.customer || job?.customer || job?.businessName || "").trim(),
      docNo,
      address: String(v.address || job?.serviceAddress || job?.address || "").trim(),
      whenLabel: relativeTxnWhen(sortDate, now, v.at || v.ts),
      dateLabel: shortTxnDate(sortDate),
      story: [String(v.customer || job?.customer || "").trim(), "opened " + kindLabel + (docNo ? " #" + docNo : "")]
        .filter(Boolean)
        .join(" · "),
      statusText: "Opened",
      statusCls: "bg-sky-100 text-sky-800",
    });
  }

  for (const j of jobs || []) {
    const customer = String(j.customer || j.businessName || "").trim();
    const address = String(j.serviceAddress || j.address || "").trim();
    for (const p of normalizePayments(j)) {
      if (!isOutsidePayment(p)) continue;
      const dateRaw =
        normalizeSortDate(p.date || p.txnDate) || String(p.date || "").trim();
      const id = "opay:" + j.id + ":" + (p.id || dateRaw + p.amount);
      if (seen.has(id)) continue;
      seen.add(id);
      const method = normalizePaymentMethod(p.method, { note: p.note, ref: p.ref });
      const docNo = String(p.invoiceNo || j.invoiceNo || "").trim();
      rows.push({
        id,
        kind: "pay",
        sortDate: dateRaw,
        sortTs: tsFrom(p.date || p.paidAt) || tsFrom(dateRaw),
        jobId: j.id,
        customer,
        docNo,
        address,
        payment: p,
        amount: p.amount,
        method,
        whenLabel: relativeTxnWhen(dateRaw, now, txnClockRaw(dateRaw, p.date, p.paidAt)),
        dateLabel: shortTxnDate(dateRaw),
        story: [customer, "paid " + (method || "online") + (docNo ? " on #" + docNo : "")]
          .filter(Boolean)
          .join(" · "),
        statusText: "Paid",
        statusCls: "bg-emerald-100 text-emerald-800",
        amountLabel: fmt$(parseAmount(p.amount)) || "",
      });
    }
    for (const v of Array.isArray(j.customerActivity) ? j.customerActivity : []) {
      if (!v || (v.kind !== "view" && v.kind !== "opened" && v.kind !== "open")) continue;
      const at = tsFrom(v.at || v.ts);
      const docNo = String(v.docNo || j.invoiceNo || j.estimateNo || "").trim();
      const id = "jview:" + j.id + ":" + (v.id || docNo + ":" + at);
      if (seen.has(id)) continue;
      seen.add(id);
      const sortDate = normalizeSortDate(v.at || v.ts) || isoFromTs(at).slice(0, 10);
      const kindLabel = String(v.docKind || "").toLowerCase() === "estimate" ? "estimate" : "invoice";
      rows.push({
        id,
        kind: "view",
        sortDate,
        sortTs: at || tsFrom(sortDate),
        jobId: j.id,
        customer,
        docNo,
        address,
        whenLabel: relativeTxnWhen(sortDate, now, v.at || v.ts),
        dateLabel: shortTxnDate(sortDate),
        story: [customer, "opened " + kindLabel + (docNo ? " #" + docNo : "")].filter(Boolean).join(" · "),
        statusText: "Opened",
        statusCls: "bg-sky-100 text-sky-800",
      });
    }
  }

  for (const e of events || []) {
    const start = evStart(e);
    if (!start) continue;
    const job = linkedJobForEvent(e, jobs);
    const move = calendarMovementKind(e);
    const at = tsFrom(e.updated || e.updatedAt || e.created || e.createdAt || start);
    const id = "cal:" + (e.id || start) + ":" + move;
    if (seen.has(id)) continue;
    seen.add(id);
    const sortDate = normalizeSortDate(e.updated || e.created || start) || String(start).slice(0, 10);
    const title = String(e.summary || "Appointment").trim();
    const where = String(e.location || job?.serviceAddress || "").trim();
    rows.push({
      id,
      kind: move,
      sortDate,
      sortTs: at || tsFrom(sortDate),
      jobId: job?.id || "",
      eventId: e.id || "",
      customer: String(job?.customer || job?.businessName || "").trim(),
      docNo: String(job?.invoiceNo || job?.estimateNo || "").trim(),
      address: where,
      whenLabel: relativeTxnWhen(sortDate, now, e.updated || e.created || start),
      dateLabel: shortTxnDate(sortDate),
      story: [
        job?.customer || "",
        move === "calendar_change" ? "calendar changed · " + title : "new appointment · " + title,
      ]
        .filter(Boolean)
        .join(" · "),
      statusText: move === "calendar_change" ? "Changed" : "Booked",
      statusCls: move === "calendar_change" ? "bg-amber-100 text-amber-900" : "bg-violet-100 text-violet-900",
    });
  }

  rows.sort((a, b) => (Number(b.sortTs) || 0) - (Number(a.sortTs) || 0));
  return rows;
}
