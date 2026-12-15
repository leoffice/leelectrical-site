import { fmt$, todayStr } from "./format.js";
import { amountPaid, invoiceTotal, openBalance } from "./customers.js";
import { normalizePayments } from "./payments.js";
import { parseAmount } from "./format.js";
import { parseUSAddress, extractZip } from "./solaPayUrl.js";
import { functionsBase, siteOrigin } from "./functionsBase.js";
import { primaryEmailForPayment } from "./primaryEmail.js";
import { firstAddressParagraph, isPermitRenewDoc, resolveBillToAddress } from "./docBillTo.js";

const SHORT_CODE_RE = /^[0-9]{5,8}-[a-z0-9]{4}$/i;

/** Short customer link code (stored server-side) vs long embedded token. */
export function isShortPayCode(token) {
  return SHORT_CODE_RE.test(String(token || "").trim());
}

/**
 * Full work description for the public pay page Details expand.
 * Prefer change-order / invoice line text over a truncated job title.
 */
export function workDescriptionForPay(job) {
  const lineSets = [
    job?.changeOrderLines,
    job?.invoiceLines,
    job?.items,
    job?.estimateLines,
  ];
  const parts = [];
  for (const set of lineSets) {
    if (!Array.isArray(set) || !set.length) continue;
    for (const ln of set) {
      const d = String(ln?.description || ln?.itemName || ln?.item || "").trim();
      if (d && !parts.includes(d)) parts.push(d);
    }
    if (parts.length) break;
  }
  if (parts.length) return parts.join("\n\n").slice(0, 8000);
  return String(job?.title || job?.serviceType || "Electrical services").trim();
}

/** Compact line items so client PDF fallback matches the invoice. */
export function compactPayLines(job) {
  const raw =
    job?.changeOrderLines ||
    job?.invoiceLines ||
    job?.items ||
    [];
  return (Array.isArray(raw) ? raw : [])
    .filter((ln) => ln && (ln.description || ln.itemName || ln.item || parseAmount(ln.unitPrice || ln.rate || ln.amount)))
    .map((ln) => ({
      itemName: String(ln.itemName || ln.item || "").trim(),
      description: String(ln.description || ln.itemName || ln.item || "").trim(),
      qty: ln.qty == null || ln.qty === "" ? 1 : parseAmount(ln.qty),
      unitPrice: parseAmount(ln.unitPrice || ln.rate) || parseAmount(ln.amount),
    }))
    .slice(0, 80);
}

/** Compact payload embedded in the public View & Pay URL. */
export function buildPayLandingPayload({
  job,
  cardknoxUrl,
  linkAmount,
  inv,
  siteSlug = "blzelectric",
  includeFee = true,
}) {
  const invoiceNo = inv || job?.invoiceNo || "";
  const total = invoiceTotal(job);
  // openBalance() zeros provisional renew offers (not "money owed" on customer totals).
  // Pay links still need the real remaining amount on the public page (Levi 2026-08-10).
  const exemptOffer =
    !!(job?.excludeFromBalanceDue || job?.permitRenew?.provisional || job?.permitRenew?.excludeFromBalanceDue) &&
    !(Array.isArray(job?.payments) && job.payments.some((p) => parseAmount(p?.amount) > 0.009));
  const rawDue =
    job?.openBalance != null && job.openBalance !== ""
      ? parseAmount(job.openBalance)
      : parseAmount(job?.amount);
  const due = exemptOffer && rawDue > 0 ? rawDue : openBalance(job) || rawDue;
  const pays = normalizePayments(job);
  const paid = amountPaid(job);
  const linkAmt = parseFloat(String(linkAmount).replace(/[$,]/g, "")) || due;
  // First paragraph only — a blank line separates the address from trailing
  // dictation notes ("We are going to in", invoice 251854, Levi 2026-08-12).
  const serviceAddr = firstAddressParagraph(job?.serviceAddress || job?.address || "");
  // Contact under billing when no real billing address exists — never fall
  // back to the service street, for ANY doc (Levi 2026-08-10 renews;
  // Levi 2026-08-11 LE-2700 generalized it).
  const billAddr = resolveBillToAddress(job);
  const zip =
    String(job?.zip || "").trim() ||
    extractZip(billAddr) ||
    extractZip(serviceAddr) ||
    parseUSAddress(billAddr).zip ||
    parseUSAddress(serviceAddr).zip ||
    "";
  const lines = compactPayLines(job);
  const fullPayOnly = !!(
    job?.permitRenew?.fullPayOnly ||
    job?.fullPayOnly ||
    // Renew invoices: one amount only once testing phase ends (Levi 2026-08-10)
    (job?.permitRenew &&
      (job.permitRenew.realTest ||
        job.permitRenew.phase === "real" ||
        job.permitRenew.phase === "A" ||
        job.permitRenew.mock))
  );
  const payload = {
    j: (job?.id || "").trim(),
    i: invoiceNo,
    a: due <= 0.009 && paid > 0.009 ? 0 : linkAmt,
    fe: includeFee ? 1 : 0,
    c: (job?.customer || "").trim(),
    w: workDescriptionForPay(job),
    t: total > 0 ? fmt$(total) : job?.amount || "",
    d: due > 0.009 ? fmt$(due) : paid > 0.009 ? "Paid in full" : "",
    p: paid > 0 ? fmt$(paid) : "",
    pd: due <= 0.009 && paid > 0.009 ? 1 : 0,
    ps: pays.map((pay) => ({
      a: fmt$(parseAmount(pay.amount)),
      m: (pay.method || "").trim(),
      d: (pay.date || "").trim(),
      r: (pay.ref || "").trim(),
    })),
    e: primaryEmailForPayment(job?.email),
    ph: (job?.phone || "").trim(),
    sa: serviceAddr,
    ba: billAddr,
    z: zip,
    sl: siteSlug,
    pay: cardknoxUrl || "",
    as: todayStr(),
    k: "i", // invoice — not estimate (lines alone must not flip View & Pay)
  };
  // fo=1 → pay page locks amount (no edit / no partial)
  if (fullPayOnly) payload.fo = 1;
  if (lines.length) payload.lines = lines;
  return payload;
}

function b64urlEncode(obj) {
  const raw = JSON.stringify(obj);
  const b64 =
    typeof btoa !== "undefined"
      ? btoa(unescape(encodeURIComponent(raw)))
      : Buffer.from(raw, "utf8").toString("base64");
  return b64.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function b64urlDecode(token) {
  if (!token) return null;
  try {
    let b64 = String(token).trim().replace(/-/g, "+").replace(/_/g, "/");
    while (b64.length % 4) b64 += "=";
    const raw =
      typeof atob !== "undefined"
        ? decodeURIComponent(escape(atob(b64)))
        : Buffer.from(b64, "base64").toString("utf8");
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export function encodePayLanding(payload) {
  return b64urlEncode(payload);
}

export function decodePayLanding(token) {
  const o = b64urlDecode(token);
  if (!o || !o.i) return null;
  // Invoice landings need sl or pay; estimate landings use k:"e" (or lines).
  if (!o.sl && !o.pay && o.k !== "e" && o.kind !== "estimate") return null;
  return o;
}

/** Long URL with embedded token (legacy / fallback). */
export function buildPayLandingUrl({ job, cardknoxUrl, linkAmount, inv, siteSlug, includeFee = true }) {
  const token = encodePayLanding(
    buildPayLandingPayload({ job, cardknoxUrl, linkAmount, inv, siteSlug, includeFee })
  );
  return `${siteOrigin()}/app/pro/#/pay/${token}`;
}

/** Register payload server-side and return a short link like /pay/251825-x7k2. */
export async function registerShortPayLink(payload) {
  const res = await fetch(`${functionsBase()}/pay-link`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ payload }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.ok || !data.url) {
    throw new Error(data.error || "Could not create short payment link");
  }
  return data.url;
}

/** Preferred customer URL — short /pay/ link (falls back to long URL if register fails). */
export async function buildShortPayLandingUrl(opts) {
  const payload = buildPayLandingPayload(opts);
  try {
    return await registerShortPayLink(payload);
  } catch {
    return buildPayLandingUrl(opts);
  }
}

/** Payload fields the server refreshes from the live invoice (money + content). */
const LIVE_REFRESH_FIELDS = ["a", "t", "d", "p", "pd", "ps", "as", "w", "lines", "ba", "sa", "z", "c", "rf"];

/** True when the public pay page must not take another charge. */
export function payLandingAlreadyPaid(data) {
  if (!data || typeof data !== "object") return false;
  if (data.pd === 1 || data.pd === true) return true;
  const dueStr = String(data.d || "").toLowerCase();
  if (dueStr.includes("paid in full")) return true;
  const due = parseAmount(data.d);
  const paid = parseAmount(data.p);
  const amt = parseAmount(data.a);
  return paid > 0.009 && due <= 0.01 && amt <= 0.01;
}

/**
 * Legacy long-token links carry a frozen snapshot in the URL itself. Ask the
 * server for the live invoice (bare-code resolve refreshes from jobsdata + ov)
 * and adopt the current money/content fields, so even a years-old embedded
 * token never shows a stale balance. Falls back to the decoded snapshot when
 * offline or the job cannot be resolved.
 */
async function refreshDecodedInvoicePayload(decoded) {
  if (!decoded || isEstimateLanding(decoded)) return decoded;
  const inv = String(decoded.i || "").replace(/\D/g, "");
  if (!/^[0-9]{5,8}$/.test(inv)) return decoded;
  try {
    const qs = new URLSearchParams({ code: inv });
    if (decoded.j) qs.set("j", decoded.j);
    const res = await fetch(`${functionsBase()}/pay-link?${qs.toString()}`, { cache: "no-store" });
    const data = await res.json().catch(() => ({}));
    const live = res.ok && data.ok ? data.payload : null;
    if (!live || !live.i) return decoded;
    // Same invoice AND (when both know it) the same job — duplicate invoice
    // numbers must never pull another customer's balance onto this link.
    if (String(live.i).replace(/\D/g, "") !== inv) return decoded;
    if (decoded.j && live.j && String(live.j) !== String(decoded.j)) return decoded;
    const fresh = { ...decoded };
    delete fresh.rf;
    for (const k of LIVE_REFRESH_FIELDS) {
      if (live[k] !== undefined) fresh[k] = live[k];
    }
    return fresh;
  } catch {
    return decoded;
  }
}

/** Resolve token from URL — decodes embedded token or fetches short code from server. */
export async function resolvePayLandingToken(token) {
  const t = String(token || "").trim();
  const decoded = decodePayLanding(t);
  if (decoded) return refreshDecodedInvoicePayload(decoded);
  if (!isShortPayCode(t)) return null;
  const res = await fetch(`${functionsBase()}/pay-link?code=${encodeURIComponent(t)}`, {
    cache: "no-store",
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.ok || !data.payload) return null;
  pingPayLandingView(t, data.payload);
  return data.payload;
}

/** Tell History the customer opened this invoice/estimate (best-effort). */
export function pingPayLandingView(token, payload) {
  const t = String(token || "").trim();
  if (!isShortPayCode(t)) return;
  const kind =
    payload && (payload.k === "e" || payload.kind === "estimate") ? "estimate" : "invoice";
  const body = JSON.stringify({
    op: "view",
    code: t,
    kind,
    docNo: String(payload?.i || payload?.en || "").trim(),
    customer: String(payload?.c || "").trim(),
    jobId: String(payload?.j || "").trim(),
  });
  const url = `${functionsBase()}/pay-link`;
  try {
    if (typeof fetch === "function") {
      fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body,
        keepalive: true,
      }).catch(() => {});
    }
  } catch {
    /* ignore */
  }
  try {
    fetch("/app/pro/assets/le-outside-view", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body,
      keepalive: true,
    }).catch(() => {});
  } catch {
    /* ignore */
  }
}

/** PDF store URL — invoices use inv-*, estimates use est-*. */
export function docPdfUrl(kind, docNumber) {
  const no = String(docNumber || "").trim();
  if (!no) return "";
  const prefix = String(kind || "invoice").toLowerCase() === "estimate" ? "est-" : "inv-";
  return `${functionsBase()}/docs?key=${prefix}${encodeURIComponent(no)}`;
}

export function invoicePdfUrl(invoiceNo) {
  return docPdfUrl("invoice", invoiceNo);
}

export function estimatePdfUrl(estimateNo) {
  return docPdfUrl("estimate", estimateNo);
}

/** True when the landing payload is an estimate (View and Approve), not an invoice pay page. */
export function isEstimateLanding(data) {
  if (!data) return false;
  // Explicit invoice kind always wins (invoices may also carry line items).
  if (data.k === "i" || data.kind === "invoice") return false;
  if (data.k === "e" || data.kind === "estimate") return true;
  // Legacy: lines without pay used to mean estimate — keep for old estimate links only.
  return Array.isArray(data.lines) && data.lines.length > 0 && !data.pay && !data.sl;
}

export function addressesDiffer(ba, sa) {
  const b = String(ba || "").trim().toLowerCase();
  const s = String(sa || "").trim().toLowerCase();
  return !!(b && s && b !== s);
}