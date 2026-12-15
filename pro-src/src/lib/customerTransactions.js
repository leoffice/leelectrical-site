// Customer-level transaction ledger — invoices, estimates, payments across
// all job addresses for one company (not sub-companies).
import { openBalance, invoiceTotal, amountPaid, dedupeJobsByInvoiceNo } from "./customers.js";
import {
  normalizePayments,
  normalizePaymentMethod,
  fmtPaymentDate,
  totalPaid,
} from "./payments.js";
import { fmt$ } from "./format.js";
import { serviceAddressDisplay } from "./customerSync.js";
import {
  isPaymentUnlinked,
  paymentInvoiceDocNo,
  suggestInvoiceForPayment,
} from "./paymentApply.js";

/**
 * Soft palette for doc-number bubbles — NO green (payment amount stays green).
 * Same invoice # always gets the same color + shape so linked rows match.
 * When the palette wraps (many invoices), shape cycles: pill → square → diamond edge.
 */
const LINK_COLORS = [
  { bg: "bg-sky-100", text: "text-sky-900", ring: "ring-sky-400", border: "border-sky-400" },
  { bg: "bg-violet-100", text: "text-violet-900", ring: "ring-violet-400", border: "border-violet-400" },
  { bg: "bg-amber-100", text: "text-amber-950", ring: "ring-amber-500", border: "border-amber-500" },
  { bg: "bg-rose-100", text: "text-rose-900", ring: "ring-rose-400", border: "border-rose-400" },
  { bg: "bg-indigo-100", text: "text-indigo-900", ring: "ring-indigo-400", border: "border-indigo-400" },
  { bg: "bg-teal-100", text: "text-teal-900", ring: "ring-teal-500", border: "border-teal-500" },
  { bg: "bg-orange-100", text: "text-orange-950", ring: "ring-orange-500", border: "border-orange-500" },
  { bg: "bg-fuchsia-100", text: "text-fuchsia-900", ring: "ring-fuchsia-400", border: "border-fuchsia-400" },
  { bg: "bg-cyan-100", text: "text-cyan-900", ring: "ring-cyan-500", border: "border-cyan-500" },
  { bg: "bg-lime-100", text: "text-lime-950", ring: "ring-lime-500", border: "border-lime-500" },
  { bg: "bg-pink-100", text: "text-pink-900", ring: "ring-pink-400", border: "border-pink-400" },
  { bg: "bg-blue-100", text: "text-blue-900", ring: "ring-blue-500", border: "border-blue-500" },
];

/** pill = rounded-full; square = rounded-md; tag = rounded-sm + left bar feel */
const LINK_SHAPES = ["pill", "square", "tag"];

/** Type-word colors on the row label (Payment / Invoice / Estimate). */
export const TXN_KIND_STYLES = {
  payment: { label: "Payment", className: "text-emerald-600" },
  invoice: { label: "Invoice", className: "text-slate-700" },
  estimate: { label: "Estimate", className: "text-amber-700" },
};

export function txnKindStyle(kind) {
  return TXN_KIND_STYLES[kind] || TXN_KIND_STYLES.invoice;
}

function hashDoc(s) {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return h;
}

/** Stable color + shape for an invoice / estimate number. */
export function linkColorForDoc(docNo) {
  const s = String(docNo || "").trim();
  if (!s) return { ...LINK_COLORS[0], shape: LINK_SHAPES[0] };
  const h = hashDoc(s);
  const colorIdx = h % LINK_COLORS.length;
  // Shape from higher bits so same color can still look different on collisions
  const shapeIdx = Math.floor(h / LINK_COLORS.length) % LINK_SHAPES.length;
  return { ...LINK_COLORS[colorIdx], shape: LINK_SHAPES[shapeIdx] };
}

/**
 * Assign colors within one customer list so nearby invoices rarely share a look.
 * Stable per doc #; prefers unused color+shape pairs before reusing.
 */
export function assignLinkStyles(keys) {
  const ordered = [];
  const seen = new Set();
  for (const k of keys || []) {
    const s = String(k || "").trim();
    if (!s || seen.has(s)) continue;
    seen.add(s);
    ordered.push(s);
  }
  const used = new Set();
  const map = new Map();
  for (const key of ordered) {
    const preferred = linkColorForDoc(key);
    let pick = preferred;
    const preferToken = preferred.bg + ":" + preferred.shape;
    if (used.has(preferToken)) {
      // Walk palette+shapes until free, then fall back to preferred
      let found = null;
      for (let s = 0; s < LINK_SHAPES.length && !found; s++) {
        for (let c = 0; c < LINK_COLORS.length && !found; c++) {
          const token = LINK_COLORS[c].bg + ":" + LINK_SHAPES[s];
          if (!used.has(token)) {
            found = { ...LINK_COLORS[c], shape: LINK_SHAPES[s] };
          }
        }
      }
      pick = found || preferred;
    }
    used.add(pick.bg + ":" + pick.shape);
    map.set(key, pick);
  }
  return map;
}

/**
 * Color key for linked docs: invoice family shares one color.
 * Prefer invoice # (same job or linked), else estimate #.
 */
export function linkColorKeyForJob(job) {
  const inv = String(job?.invoiceNo || job?.linkedInvoiceNo || "").trim();
  if (inv) return inv;
  return String(job?.estimateNo || "").trim();
}

/** Short date like Mar/06/26 or 03/15/26 from ISO / US strings. */
export function shortTxnDate(raw) {
  const paid = fmtPaymentDate(raw);
  if (paid) return paid;
  const s = String(raw || "").trim();
  if (!s) return "";
  const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return iso[2] + "/" + iso[3] + "/" + iso[1].slice(-2);
  const us = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})/);
  if (us) {
    const yr = us[3].length === 2 ? us[3] : us[3].slice(-2);
    return us[1].padStart(2, "0") + "/" + us[2].padStart(2, "0") + "/" + yr;
  }
  return s;
}

/** Normalize any date-ish value to sortable YYYY-MM-DD (or empty). */
export function normalizeSortDate(raw) {
  const s = String(raw || "").trim();
  if (!s) return "";
  // ISO or ISO-ish
  const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  // US m/d/yyyy
  const us = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
  if (us) {
    let y = us[3];
    if (y.length === 2) y = (Number(y) > 50 ? "19" : "20") + y;
    return `${y}-${us[1].padStart(2, "0")}-${us[2].padStart(2, "0")}`;
  }
  // epoch ms / seconds
  const n = Number(s);
  if (Number.isFinite(n) && n > 1e11) {
    try {
      return new Date(n).toISOString().slice(0, 10);
    } catch {
      return "";
    }
  }
  if (Number.isFinite(n) && n > 1e9 && n < 1e11) {
    try {
      return new Date(n * 1000).toISOString().slice(0, 10);
    } catch {
      return "";
    }
  }
  return "";
}

function invoiceSortDate(job) {
  // Actual invoice date only — never QBO/sync `_savedAt` / `updatedAt`
  // (Levi 2026-10-09: History is when it happened, not when it was inputted).
  return (
    normalizeSortDate(job?.invoiceDate) ||
    normalizeSortDate(job?.txnDate) ||
    normalizeSortDate(job?.status?.Invoiced?.d) ||
    normalizeSortDate(job?.status?.Invoice?.d) ||
    ""
  );
}

function estimateSortDate(job) {
  return (
    normalizeSortDate(job?.estimateDate) ||
    normalizeSortDate(job?.status?.Estimate?.d) ||
    normalizeSortDate(job?.status?.Estimated?.d) ||
    ""
  );
}

/** Clock stamp only when it is the same calendar day as the transaction. */
export function txnClockRaw(sortDate, ...candidates) {
  const d = normalizeSortDate(sortDate);
  for (const c of candidates) {
    if (c == null || c === "") continue;
    const cd = normalizeSortDate(c);
    if (d && cd && cd !== d) continue;
    if (formatClockTime(c)) return c;
  }
  return "";
}

function sortDateToTs(raw) {
  const d = normalizeSortDate(raw);
  if (!d) return 0;
  const ts = Date.parse(d + "T12:00:00");
  return Number.isFinite(ts) ? ts : 0;
}

/**
 * Recency for History's job window — newest real transaction, not last QBO save.
 */
export function jobTxnRecency(job) {
  let best = 0;
  const bump = (raw) => {
    const ts = sortDateToTs(raw);
    if (ts > best) best = ts;
  };
  bump(invoiceSortDate(job));
  bump(estimateSortDate(job));
  for (const p of normalizePayments(job)) bump(p.date || p.txnDate || p.paymentDate);
  return best;
}

/** True for legacy QBO web-form doc numbers (WEB000024) — real paid history from ~2014. */
export function isLegacyWebDoc(docNo) {
  return /^WEB\d+/i.test(String(docNo || "").trim());
}

/**
 * Format a clock time like "5:30 p.m." (Levi 2026-08-04 — today/yesterday want the hour).
 * Accepts Date or ISO/time-ish strings; empty if no usable time.
 */
export function formatClockTime(raw, now = new Date()) {
  if (raw == null || raw === "") return "";
  let dt = null;
  if (raw instanceof Date) {
    dt = raw;
  } else {
    const s = String(raw).trim();
    // Full ISO with time
    if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(s) || /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(s)) {
      const t = Date.parse(s);
      if (Number.isFinite(t)) dt = new Date(t);
    } else if (/^\d{10,13}$/.test(s)) {
      const n = Number(s);
      dt = new Date(n > 1e12 ? n : n * 1000);
    }
  }
  if (!dt || Number.isNaN(dt.getTime())) return "";
  // Only show clock if it's a real time-of-day (not noon placeholder-only date)
  let h = dt.getHours();
  const m = dt.getMinutes();
  const ampm = h >= 12 ? "p.m." : "a.m.";
  h = h % 12;
  if (h === 0) h = 12;
  const mm = String(m).padStart(2, "0");
  return `${h}:${mm} ${ampm}`;
}

/** Relative time for ADHD glance: "Today · 5:30 p.m.", "3d ago", "Jul 22". */
export function relativeTxnWhen(sortDate, now = new Date(), timeRaw = "") {
  const d = normalizeSortDate(sortDate);
  if (!d) return "";
  try {
    const then = new Date(d + "T12:00:00");
    const ms = now.getTime() - then.getTime();
    const days = Math.floor(ms / 86400000);
    const clock = formatClockTime(timeRaw || sortDate, now);
    if (days <= 0) return clock ? `Today · ${clock}` : "Today";
    if (days === 1) return clock ? `Yesterday · ${clock}` : "Yesterday";
    if (days < 14) return days + "d ago";
    if (then.getFullYear() === now.getFullYear()) {
      return then.toLocaleDateString("en-US", { month: "short", day: "numeric" });
    }
    return then.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
  } catch {
    return shortTxnDate(d);
  }
}

/** One-line story for the row: what happened (ADHD-friendly). */
export function txnStoryLine(row) {
  if (!row) return "";
  const cust = String(row.customer || row.job?.customer || "").trim();
  if (row.kind === "payment") {
    const method = row.method || "Payment";
    const inv = row.docNo ? ` on #${row.docNo}` : "";
    return [cust, `paid ${method}${inv}`].filter(Boolean).join(" · ");
  }
  if (row.kind === "invoice") {
    const { isOpen } = txnRowDisplay(row);
    return [cust, isOpen ? "invoice open" : "invoice paid"].filter(Boolean).join(" · ");
  }
  if (row.kind === "estimate") {
    return [cust, "estimate"].filter(Boolean).join(" · ");
  }
  return cust;
}

/**
 * Flat transaction rows for a customer (all job addresses, same company).
 * kind: invoice | payment | estimate
 */
/**
 * Prefer one job per invoice # (local + qbo clones were doubling History rows —
 * e.g. 251850 $4,500 twice). Prefer qbo-* id, then more payments, then newer.
 * Shared core: customers.dedupeJobsByInvoiceNo (also used on Customers list expand).
 */
export function dedupeJobsForTransactions(jobs) {
  // History only surfaces invoice/estimate/payment rows — drop bare leads.
  return dedupeJobsByInvoiceNo(jobs).filter(
    (j) =>
      String(j.invoiceNo || "").trim() ||
      j.estimateNo ||
      (Array.isArray(j.payments) && j.payments.length)
  );
}

export function buildCustomerTransactions(jobs, { filter = "all", sort = "new" } = {}) {
  const liveJobs = dedupeJobsForTransactions(jobs);
  // Pre-assign unique-ish color+shape per invoice family across this list
  const familyKeys = liveJobs.map((j) => linkColorKeyForJob(j)).filter(Boolean);
  const styleMap = assignLinkStyles(familyKeys);
  const defaultStyle = { ...LINK_COLORS[0], shape: LINK_SHAPES[0] };

  const rows = [];
  for (const j of liveJobs) {
    const address = serviceAddressDisplay(j);

    const familyKey = linkColorKeyForJob(j);
    const familyColor = familyKey
      ? styleMap.get(familyKey) || linkColorForDoc(familyKey)
      : defaultStyle;

    const customer = String(j.customer || j.businessName || "").trim();

    if (j.invoiceNo) {
      const total = invoiceTotal(j);
      const due = openBalance(j);
      const dateRaw = invoiceSortDate(j);
      const timeRaw = txnClockRaw(dateRaw, j.invoiceEmailedAt, j.status?.Invoiced?.d, dateRaw);
      rows.push({
        id: "inv:" + j.id + ":" + j.invoiceNo,
        kind: "invoice",
        sortDate: String(dateRaw || ""),
        sortTs: sortDateToTs(dateRaw),
        jobId: j.id,
        job: j,
        customer,
        docNo: String(j.invoiceNo),
        address,
        total,
        due,
        dateLabel: shortTxnDate(dateRaw),
        whenLabel: relativeTxnWhen(dateRaw, new Date(), timeRaw),
        legacyWeb: isLegacyWebDoc(j.invoiceNo),
        color: familyColor,
      });
    }

    if (j.estimateNo) {
      const dateRaw = estimateSortDate(j);
      const timeRaw = txnClockRaw(dateRaw, dateRaw);
      rows.push({
        id: "est:" + j.id + ":" + j.estimateNo,
        kind: "estimate",
        sortDate: String(dateRaw || ""),
        sortTs: sortDateToTs(dateRaw),
        jobId: j.id,
        job: j,
        customer,
        docNo: String(j.estimateNo),
        address,
        total: invoiceTotal(j),
        due: 0,
        dateLabel: shortTxnDate(dateRaw),
        whenLabel: relativeTxnWhen(dateRaw, new Date(), timeRaw),
        legacyWeb: isLegacyWebDoc(j.estimateNo),
        // Same bubble color+shape as the invoice when linked
        color: familyColor,
      });
    }

    // Dedupe payments on same job (same amount+ref+date) — QBO + local twin entries.
    const seenPay = new Set();
    for (const p of normalizePayments(j)) {
      const dateRaw =
        normalizeSortDate(p.date || p.txnDate || p.paymentDate) ||
        String(p.date || p.txnDate || "").trim();
      const unlinked = isPaymentUnlinked(j, p);
      const docNo = paymentInvoiceDocNo(j, p);
      const payKey = [
        String(docNo || j.invoiceNo || ""),
        String(p.amount || ""),
        String(p.ref || ""),
        dateRaw,
        normalizePaymentMethod(p.method, { note: p.note, ref: p.ref }),
      ].join("|");
      if (seenPay.has(payKey)) continue;
      seenPay.add(payKey);
      const timeRaw = txnClockRaw(dateRaw, p.date, p.paidAt, p.txnDate);
      rows.push({
        id: "pay:" + j.id + ":" + (p.id || dateRaw + p.amount),
        kind: "payment",
        sortDate: String(dateRaw || ""),
        sortTs: sortDateToTs(dateRaw),
        jobId: j.id,
        job: j,
        customer,
        payment: p,
        amount: p.amount,
        method: normalizePaymentMethod(p.method, { note: p.note, ref: p.ref }),
        docNo,
        address,
        dateLabel: shortTxnDate(dateRaw),
        whenLabel: relativeTxnWhen(dateRaw, new Date(), timeRaw),
        legacyWeb: false,
        // Unlinked: muted slate so amount green still pops; whole card tinted in UI.
        color: unlinked ? { bg: "bg-slate-100", text: "text-slate-500", ring: "ring-slate-200", border: "border-slate-300", shape: "pill" } : familyColor,
        unlinked,
        // Suggestion filled later for customer-level lists (needs all jobs).
        applySuggestion: null,
      });
    }

    // QBO/sync often marks openBalance/paid without a local payment ledger.
    // Customer header shows "$X paid" from amountPaid(), but Payments filter
    // was empty — surface the missing paid amount as a balance-derived row.
    if (j.invoiceNo) {
      const realPays = normalizePayments(j);
      const paidAmt = amountPaid(j);
      const ledgerSum = totalPaid(realPays);
      const gap = Math.round((paidAmt - ledgerSum) * 100) / 100;
      if (gap > 0.01) {
        const dateRaw =
          normalizeSortDate(j.status?.Paid?.d) ||
          normalizeSortDate(j.invoiceDate) ||
          invoiceSortDate(j) ||
          "";
        // inferred QBO gap still uses the paid/invoice day — never sync stamp
        const p = {
          id: "inferred-bal-" + j.id,
          amount: gap,
          method: "QuickBooks",
          date: dateRaw,
          note: "From invoice balance (payment lines not synced yet)",
          _inferred: true,
        };
        rows.push({
          id: "pay:" + j.id + ":inferred-bal",
          kind: "payment",
          sortDate: String(dateRaw || ""),
          sortTs: sortDateToTs(dateRaw),
          jobId: j.id,
          job: j,
          customer,
          payment: p,
          amount: gap,
          method: "QuickBooks",
          docNo: String(j.invoiceNo),
          address,
          dateLabel: shortTxnDate(dateRaw),
          whenLabel: relativeTxnWhen(dateRaw, new Date(), dateRaw),
          legacyWeb: isLegacyWebDoc(j.invoiceNo),
          color: familyColor,
          unlinked: false,
          inferred: true,
          applySuggestion: null,
        });
      }
    }
  }

  // Attach best invoice suggestions for unlinked payments (uses full customer job set).
  for (const row of rows) {
    if (row.kind !== "payment" || !row.unlinked) continue;
    row.applySuggestion = suggestInvoiceForPayment(liveJobs, row.job, row.payment);
  }

  // Global payment dedupe (same inv + amount + ref + date across job clones).
  const paySeen = new Set();
  const invSeen = new Set();
  const deduped = [];
  for (const row of rows) {
    if (row.kind === "invoice" && row.docNo) {
      if (invSeen.has(row.docNo)) continue;
      invSeen.add(row.docNo);
    }
    if (row.kind === "payment") {
      const k = [
        String(row.docNo || ""),
        String(row.amount || ""),
        String(row.payment?.ref || ""),
        String(row.sortDate || ""),
        String(row.method || ""),
      ].join("|");
      if (paySeen.has(k)) continue;
      paySeen.add(k);
    }
    deduped.push(row);
  }

  let list = deduped;
  if (filter === "invoices") list = rows.filter((r) => r.kind === "invoice");
  else if (filter === "payments") list = rows.filter((r) => r.kind === "payment");
  else if (filter === "estimates") list = rows.filter((r) => r.kind === "estimate");

  list = list.slice().sort((a, b) => {
    const da = normalizeSortDate(a.sortDate) || String(a.sortDate || "");
    const db = normalizeSortDate(b.sortDate) || String(b.sortDate || "");
    // Dated rows always beat undated; undated sink to the bottom on "newest"
    // (was floating undated + WEB# to the top — looked like fake new invoices).
    if (da && db && da !== db) {
      return sort === "old" ? da.localeCompare(db) : db.localeCompare(da);
    }
    if (da && !db) return -1; // dated before undated
    if (!da && db) return 1;
    // Same day (or both undated): stay on the transaction clock, never QBO save time.
    const ta = Number(a.sortTs) || sortDateToTs(a.sortDate);
    const tb = Number(b.sortTs) || sortDateToTs(b.sortDate);
    if (ta !== tb) return sort === "old" ? ta - tb : tb - ta;
    // Prefer modern numeric doc #s over legacy WEB##### when dates tie / missing
    const legA = a.legacyWeb ? 1 : 0;
    const legB = b.legacyWeb ? 1 : 0;
    if (legA !== legB) return legA - legB;
    // Payments slightly before invoices on same day (activity feed feel)
    const rank = (k) => (k === "payment" ? 0 : k === "invoice" ? 1 : 2);
    const ra = rank(a.kind);
    const rb = rank(b.kind);
    if (ra !== rb) return ra - rb;
    const ka = String(a.docNo || a.id);
    const kb = String(b.docNo || b.id);
    return sort === "old" ? ka.localeCompare(kb) : kb.localeCompare(ka);
  });

  return list;
}

export function txnFilterCounts(jobs) {
  const all = buildCustomerTransactions(jobs, { filter: "all" });
  return {
    all: all.length,
    invoices: all.filter((r) => r.kind === "invoice").length,
    payments: all.filter((r) => r.kind === "payment").length,
    estimates: all.filter((r) => r.kind === "estimate").length,
  };
}

export function formatTxnAmount(n) {
  return fmt$(n) || "$0";
}

/**
 * Right-side amount + open-invoice flag for a transaction row.
 * Open invoices show due (red). Paid invoices show "Paid · $total" (not bare $0 —
 * that looked like fake empty docs on company History). Payments show amount green.
 */
export function txnRowDisplay(row) {
  if (!row) return { amount: "", amountClass: "text-slate-800", isOpen: false };
  if (row.kind === "payment") {
    return {
      amount: formatTxnAmount(row.amount),
      amountClass: "text-emerald-700",
      isOpen: false,
    };
  }
  if (row.kind === "invoice") {
    const due = Number(row.due) || 0;
    const total = Number(row.total) || 0;
    const isOpen = due > 0.01;
    if (!isOpen) {
      return {
        amount: total > 0.01 ? `Paid · ${formatTxnAmount(total)}` : "Paid",
        amountClass: "text-emerald-700",
        isOpen: false,
      };
    }
    return {
      amount: formatTxnAmount(due),
      amountClass: "text-red-600",
      isOpen: true,
    };
  }
  // estimate — keep total; show $0 when empty
  return {
    amount: formatTxnAmount(row.total || 0),
    amountClass: "text-slate-800",
    isOpen: false,
  };
}
