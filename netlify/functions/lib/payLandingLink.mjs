// Short "View Invoice" landing links for outbound email.
//
// The email must never print a raw Cardknox URL as body text (it leaked
// xBillLastName/xEmail query params and wrapped horribly on a phone). Instead
// we register the landing payload server-side and hand the customer a short
// https://leelectrical.us/pay/<code> link behind a single button.
//
// That code resolves through pay-link.mjs to the PayLanding page, which shows
// invoice details + payment history + the full PDF + a Pay option — so the
// email needs exactly one CTA and paying happens on the page.
//
// Key/format/TTL deliberately mirror pay-link.mjs so either can mint or read.

import { getStore } from "./storage/index.mjs";
import { parseEmailRecipients } from "./paymentConfirmEnv.mjs";

const SITE = "https://leelectrical.us";
const TTL_MS = 90 * 24 * 60 * 60 * 1000; // 90 days — matches pay-link.mjs

/** Cardknox xEmail allows one address only (E40). */
function primaryEmail(raw) {
  return parseEmailRecipients(raw)[0] || "";
}

/** Same shape pay-link.mjs mints and PayLanding accepts: 5-8 digits + "-" + 4. */
export function makePayCode(invoiceNo, rand = Math.random) {
  const inv = String(invoiceNo || "").trim().replace(/\D/g, "");
  // Always 5–8 digits so short codes (est names like TEST-VA-1 → "1") still resolve.
  let base = (inv || String(Date.now()).slice(-6)).slice(0, 8);
  if (base.length < 5) base = base.padStart(5, "0");
  const suffix = rand().toString(36).slice(2, 6).padEnd(4, "0").slice(0, 4);
  return `${base}-${suffix}`;
}

function money(n) {
  const v = Number(n);
  if (!Number.isFinite(v) || v <= 0) return "";
  return "$" + v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function amt(raw) {
  const n = parseFloat(String(raw ?? "").replace(/[$,]/g, ""));
  return Number.isFinite(n) ? n : 0;
}

/** Payment history for the landing page (newest first). */
function paymentsFor(job) {
  const list = Array.isArray(job?.payments) ? job.payments : [];
  return list
    .filter((p) => p && (amt(p.amount) > 0 || p.method || p.ref))
    .map((p) => ({
      a: money(amt(p.amount)),
      m: String(p.method || "").trim(),
      d: String(p.date || "").trim(),
      r: String(p.ref || "").trim(),
    }))
    .sort((a, b) => String(b.d).localeCompare(String(a.d)));
}

/**
 * Customer-facing addresses are the FIRST paragraph only. A blank line inside
 * an address field separates the address from trailing notes (dictation
 * leftovers — invoice 251854's billing field ended in "We are going to in",
 * which printed at the top of the customer pay page, Levi 2026-08-12).
 */
export function firstAddressParagraph(raw) {
  return String(raw || "").trim().split(/\n\s*\n/)[0].trim();
}

/**
 * Bill-to block for customer-facing pay pages / emails. Mirrors the client's
 * docBillTo.resolveBillToAddress rule: only a real billing address prints
 * under BILLING (never the job site); otherwise contact info (email / phone).
 */
export function billToAddressForJob(job = {}) {
  const normA = (s) =>
    String(s || "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " ")
      .trim();
  // Probe against the EXPLICIT service address only — job.address is the
  // generic single-address field (on QBO jobs it IS the billing address).
  const svcProbe = String(job.serviceAddress || "").trim();
  const notSvc = (v) => v && (!svcProbe || normA(v) !== normA(svcProbe));
  const rawBillAddr = firstAddressParagraph(job.billingAddress);
  const genericAddr = firstAddressParagraph(job.address);
  let billAddr = notSvc(rawBillAddr) ? rawBillAddr : notSvc(genericAddr) ? genericAddr : "";
  if (!billAddr) {
    billAddr = [job.email, job.phone]
      .map((x) => String(x || "").trim())
      .filter(Boolean)
      .join("\n");
  }
  return billAddr;
}

/** Missing qty is 1. An explicit 0 stays 0 (optional / not-yet-billed lines). */
function lineQty(ln) {
  if (ln?.qty == null || ln.qty === "") return 1;
  const n = amt(ln.qty);
  return Number.isFinite(n) ? n : 0;
}

/** Optional or qty-0 lines start unchecked on the estimate accept page. */
function lineStartsOff(ln, qty) {
  if (ln?.on === 0 || ln?.optional === true || ln?.optional === 1 || ln?.checked === false) return true;
  if (qty === 0) return true;
  return /^\s*optional\b/i.test(String(ln?.description || ln?.itemName || ""));
}

/** Compact line items for estimate→deposit invoice on the public landing page. */
export function compactLines(job, kind = "invoice") {
  const raw =
    (kind === "estimate"
      ? job?.estimateLines
      : job?.changeOrderLines || job?.invoiceLines) ||
    job?.items ||
    [];
  return (Array.isArray(raw) ? raw : [])
    .filter((ln) => ln && (ln.description || ln.itemName || amt(ln.unitPrice || ln.rate || ln.amount) || lineQty(ln) === 0))
    .map((ln) => {
      const qty = lineQty(ln);
      const off = kind === "estimate" && lineStartsOff(ln, qty);
      return {
        itemName: String(ln.itemName || "").trim(),
        itemId: String(ln.itemId || "").trim(),
        description: String(ln.description || ln.itemName || "").trim(),
        qty,
        unitPrice: amt(ln.unitPrice || ln.rate) || amt(ln.amount),
        ...(off ? { optional: 1, on: 0 } : {}),
      };
    })
    .slice(0, 80);
}

/** Full work text for Details expand — lines first, not truncated title. */
export function workDescription(job) {
  const sets = [job?.changeOrderLines, job?.invoiceLines, job?.items, job?.estimateLines];
  const parts = [];
  for (const set of sets) {
    if (!Array.isArray(set) || !set.length) continue;
    for (const ln of set) {
      const d = String(ln?.description || ln?.itemName || "").trim();
      if (d && !parts.includes(d)) parts.push(d);
    }
    if (parts.length) break;
  }
  if (parts.length) return parts.join("\n\n").slice(0, 8000);
  return String(job?.title || job?.serviceType || "Electrical services").trim();
}

/**
 * Landing payload for an emailed invoice or estimate. Mirrors the client's
 * buildPayLandingPayload contract (pro-src/src/lib/payLanding.js).
 * Estimates set k:"e" and carry line items so the page can Approve / deposit-invoice.
 */
export function buildEmailPayLandingPayload({
  job = {},
  docData = {},
  email = "",
  cardknoxUrl = "",
  kind = "invoice",
}) {
  const isEstimate = String(kind || "invoice").toLowerCase() === "estimate";
  const serviceAddr = firstAddressParagraph(job.serviceAddress || job.address || "");
  // ba carries only a billing address the customer actually has — never the
  // job site (Levi 2026-08-11, LE-2700). An empty or service-mirroring billing
  // field ships as contact info so the landing page never shows the service
  // street under BILLING.
  const billAddr = billToAddressForJob(job);
  const due = amt(docData.amountDue);
  const paid = isEstimate
    ? 0
    : (Array.isArray(job.payments) ? job.payments : []).reduce((s, p) => s + amt(p?.amount), 0);
  const docNo = String(
    docData.docNumber || (isEstimate ? job.estimateNo : job.invoiceNo) || ""
  ).trim();
  const invLines = isEstimate ? compactLines(job, "estimate") : compactLines(job, "invoice");
  const payload = {
    j: String(job.id || "").trim(),
    i: docNo,
    a: due,
    fe: isEstimate ? 0 : 1,
    c: String(docData.billTo?.name || job.customer || "").trim(),
    w: workDescription(job),
    t: money(isEstimate ? due : due + paid),
    d: money(due),
    p: money(paid),
    ps: isEstimate ? [] : paymentsFor(job),
    e: primaryEmail(email || job.email || ""),
    ph: String(job.phone || "").trim(),
    sa: serviceAddr,
    ba: billAddr,
    z: String(job.zip || "").trim(),
    sl: "blzelectric",
    pay: isEstimate ? "" : String(cardknoxUrl || ""),
    as: new Date().toISOString().slice(0, 10),
    k: isEstimate ? "e" : "i",
  };
  if (invLines.length) payload.lines = invLines;
  if (isEstimate) {
    payload.en = docNo; // estimate number (i also holds it)
    payload.dp = 50; // default deposit %
    payload.qboCustomerId = String(job.qboCustomerId || "").trim();
    payload.businessName = String(job.businessName || job.customer || "").trim();
    payload.personName = String(job.personName || "").trim();
    payload.apartment = String(job.apartment || "").trim();
  }
  return payload;
}

/**
 * Register the payload and return the short customer-facing URL.
 * Returns "" if the store is unavailable — the caller then omits the button
 * rather than falling back to a raw URL.
 */
export async function mintShortPayLink(payload) {
  if (!payload || !payload.i) return "";
  try {
    const store = getStore("paylinks");
    const code = makePayCode(payload.i);
    await store.set(
      `pl-${code}`,
      JSON.stringify({ payload, createdAt: Date.now(), invoiceNo: String(payload.i) }),
      { metadata: { invoiceNo: String(payload.i), ts: Date.now(), ttl: TTL_MS } }
    );
    return `${SITE}/pay/${code}`;
  } catch (err) {
    console.error("[pay-landing-link] mint failed", err);
    return "";
  }
}
