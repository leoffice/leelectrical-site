// Payment confirmation email — body content only; wraps the APPROVED STANDARD
// branded shell (letterhead + Gmail-style signature + Powered by LE).
import {
  POWERED_BY_LE_TEXT,
  buildBrandedEmailHtml,
  signatureText,
} from "./emailBranding.mjs";

export const PAYMENT_CONFIRM_COMPANY = "BLZ Electric Inc.";

function parseMoney(raw) {
  const n = parseFloat(String(raw ?? "").replace(/[$,]/g, ""));
  return Number.isFinite(n) ? n : null;
}

function fmtMoneyPrecise(v) {
  const n = typeof v === "number" ? v : parseMoney(v);
  if (n == null || Number.isNaN(n)) return "";
  const abs = Math.abs(n);
  const str =
    abs % 1 === 0
      ? "$" + Math.round(abs).toLocaleString("en-US")
      : "$" +
        abs.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return n < 0 ? "-" + str : str;
}

function fmtBalanceNow(bal) {
  if (bal == null || Number.isNaN(bal)) return "";
  if (bal <= 0.01) return "Paid in full";
  return fmtMoneyPrecise(bal);
}

function fmtPayDate(iso) {
  const raw = String(iso || "").slice(0, 10);
  const d = raw ? new Date(raw + "T12:00:00") : new Date();
  return d.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });
}

function sameMoney(a, b) {
  const x = parseMoney(a);
  const y = parseMoney(b);
  if (x == null || y == null) return false;
  return Math.abs(x - y) < 0.02;
}

/** Ledger plus this payment when the job store has not caught up yet. */
function receiptPayments(payments, thisPay) {
  const list = (Array.isArray(payments) ? payments : [])
    .map((p) => ({
      date: String(p?.date || p?.payDate || "").slice(0, 10),
      method: String(p?.method || p?.type || "Payment").trim() || "Payment",
      amount: parseMoney(p?.amount),
    }))
    .filter((p) => p.amount != null && p.amount > 0);
  const n = parseMoney(thisPay?.amount);
  if (n == null || n <= 0) return list;
  const day = String(thisPay?.date || "").slice(0, 10);
  const already = list.some(
    (p) => sameMoney(p.amount, n) && (!day || !p.date || p.date === day)
  );
  if (already) return list;
  list.push({
    date: day,
    method: String(thisPay?.method || "Payment").trim() || "Payment",
    amount: n,
  });
  return list;
}

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * Progress / partial invoice → "Deposit received"; fully settled → "Payment received".
 * Levi 2026-08-05: only paid in full when balance is ~0 (or qty/pct is 100%).
 */
export function paymentReceiptHeadline({
  balanceNow,
  isDeposit,
  invoiceProgressPct,
  lineQtys = [],
} = {}) {
  if (isDeposit === true) return "Deposit received";
  if (isDeposit === false && balanceNow != null && Number(balanceNow) <= 0.01) {
    return "Payment received";
  }
  const pct = Number(invoiceProgressPct);
  if (Number.isFinite(pct) && pct > 0 && pct < 99.99) return "Deposit received";
  const partialQty = (lineQtys || []).some((q) => {
    const n = Number(q);
    return Number.isFinite(n) && n > 0 && n < 0.999;
  });
  if (partialQty) return "Deposit received";
  if (balanceNow != null && Number(balanceNow) > 0.01) return "Partial payment";
  return "Payment received";
}

/** Body-only receipt block (swaps inside the standard shell). */
function buildPaymentConfirmBodyHtml({
  firstName,
  inv,
  amt,
  appliedAmt,
  totalCharged,
  feeAmt,
  balance,
  dateStr,
  balanceNow,
  viewLink = "",
  headline = "Payment received",
  invoiceTotalLabel = "",
  thisPaymentLabel = "",
  history = [],
  totalPaidLabel = "",
  percentLabel = "",
  statusLabel = "",
}) {
  const balanceClass = balanceNow != null && balanceNow <= 0.01 ? "#047857" : "#0f172a";
  const balLabel =
    balanceNow != null && Number(balanceNow) <= 0.01
      ? "Updated balance"
      : "Updated balance";

  // Levi 2026-08-05: show total charged (with fee) AND amount applied to invoice as two lines.
  const applied = appliedAmt || amt;
  const total = totalCharged || (feeAmt && applied ? null : amt);
  const rows = [];
  if (inv) {
    rows.push(
      `<tr><td style="padding:6px 0;color:#64748b;font-size:14px;">Invoice</td><td style="padding:6px 0;text-align:right;font-weight:600;color:#0f172a;font-size:14px;">#${escapeHtml(inv)}</td></tr>`
    );
  }
  if (invoiceTotalLabel) {
    rows.push(
      `<tr><td style="padding:6px 0;color:#64748b;font-size:14px;">Invoice total</td><td style="padding:6px 0;text-align:right;font-weight:700;color:#0f172a;font-size:14px;">${escapeHtml(invoiceTotalLabel)}</td></tr>`
    );
  }
  if (applied) {
    rows.push(
      `<tr><td style="padding:6px 0;color:#64748b;font-size:14px;">Applied to invoice</td><td style="padding:6px 0;text-align:right;font-weight:700;color:#2563eb;font-size:16px;">${escapeHtml(applied)}</td></tr>`
    );
  }
  if (feeAmt) {
    rows.push(
      `<tr><td style="padding:6px 0;color:#64748b;font-size:14px;">Processing fee</td><td style="padding:6px 0;text-align:right;font-weight:600;color:#0f172a;font-size:14px;">${escapeHtml(feeAmt)}</td></tr>`
    );
  }
  if (total && total !== applied) {
    rows.push(
      `<tr><td style="padding:6px 0;color:#64748b;font-size:14px;">Total amount paid</td><td style="padding:6px 0;text-align:right;font-weight:800;color:#0f172a;font-size:16px;">${escapeHtml(total)}</td></tr>`
    );
  } else if (thisPaymentLabel) {
    rows.push(
      `<tr><td style="padding:6px 0;color:#64748b;font-size:14px;">This payment</td><td style="padding:6px 0;text-align:right;font-weight:800;color:#2563eb;font-size:16px;">${escapeHtml(thisPaymentLabel)}</td></tr>`
    );
  }
  for (const row of history) {
    const bits = [row.date, row.method].filter(Boolean).join(" · ");
    rows.push(
      `<tr><td style="padding:6px 0;color:#64748b;font-size:14px;">${escapeHtml(bits || "Payment")}</td><td style="padding:6px 0;text-align:right;font-weight:600;color:#0f172a;font-size:14px;">${escapeHtml(row.amount)}</td></tr>`
    );
  }
  if (totalPaidLabel) {
    rows.push(
      `<tr><td style="padding:6px 0;color:#334155;font-weight:700;font-size:14px;">Total paid so far</td><td style="padding:6px 0;text-align:right;font-weight:800;color:#0f172a;font-size:16px;">${escapeHtml(totalPaidLabel)}</td></tr>`
    );
  }
  if (percentLabel) {
    rows.push(
      `<tr><td style="padding:6px 0;color:#64748b;font-size:14px;">Percent paid</td><td style="padding:6px 0;text-align:right;font-weight:700;color:#0f172a;font-size:14px;">${escapeHtml(percentLabel)}</td></tr>`
    );
  }
  if (statusLabel) {
    rows.push(
      `<tr><td style="padding:6px 0;color:#64748b;font-size:14px;">Status</td><td style="padding:6px 0;text-align:right;font-weight:800;color:${balanceClass};font-size:14px;">${escapeHtml(statusLabel)}</td></tr>`
    );
  }
  rows.push(
    `<tr><td style="padding:6px 0;color:#64748b;font-size:14px;">Date</td><td style="padding:6px 0;text-align:right;font-weight:600;color:#0f172a;font-size:14px;">${escapeHtml(dateStr)}</td></tr>`
  );
  if (balance) {
    rows.push(
      `<tr><td style="padding:10px 0 6px;border-top:1px solid #e2e8f0;color:#334155;font-weight:600;font-size:14px;">${balLabel}</td><td style="padding:10px 0 6px;border-top:1px solid #e2e8f0;text-align:right;font-weight:800;color:${balanceClass};font-size:16px;">${escapeHtml(balance)}</td></tr>`
    );
  }
  const receiptRows = rows.join("");

  const href = String(viewLink || "")
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;");
  // One CTA only (Levi 2026-08-04) — two lines in one button, not a second link.
  const linkBlock = href
    ? `<div style="margin:20px 0 16px;text-align:center;">` +
      `<a href="${href}" style="display:inline-block;background:#066a34;color:#ffffff;font-weight:700;text-decoration:none;padding:14px 28px;border-radius:12px;line-height:1.35;min-width:220px;">` +
      `<span style="display:block;font-size:16px;">View invoice</span>` +
      `<span style="display:block;font-size:12px;font-weight:600;opacity:0.92;margin-top:4px;">Updated balance &amp; transaction history</span>` +
      `</a>` +
      `</div>`
    : "";

  const thanks =
    headline === "Deposit received"
      ? `Thank you. Your deposit is applied to your invoice` +
        (balanceNow != null && Number(balanceNow) <= 0.01
          ? " — balance is now $0."
          : balanceNow != null
            ? ` — remaining balance ${fmtBalanceNow(balanceNow)}.`
            : ".")
      : `Thank you. Your payment is applied to your invoice` +
        (balanceNow != null && Number(balanceNow) <= 0.01
          ? " — balance is now $0."
          : ".");

  return (
    `<div style="text-align:center;margin:0 0 12px;">` +
    `<div style="font-size:42px;line-height:1;color:#16a34a;">✓</div>` +
    `<h1 style="margin:12px 0 20px;font-size:20px;font-weight:800;color:#0f172a;">${escapeHtml(headline)}</h1>` +
    `</div>` +
    `<p style="margin:0 0 16px;font-size:14px;line-height:1.6;color:#1f2937;">Hi ${escapeHtml(firstName || "there")},</p>` +
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:12px;padding:4px 16px;margin-bottom:12px;">` +
    receiptRows +
    `</table>` +
    linkBlock +
    `<p style="margin:0;font-size:14px;line-height:1.6;color:#64748b;">` +
    thanks +
    `</p>`
  );
}

/** Subject + HTML body for automatic payment confirmation email. */
export function buildPaymentConfirmEmail({
  firstName = "there",
  invoiceNo = "",
  amountPaid,
  /** Amount applied to the invoice (before processing fee). Defaults to amountPaid. */
  amountApplied,
  /** Total charged including fee (card). */
  totalCharged,
  /** Processing fee amount only. */
  processingFee,
  balanceNow,
  payDate,
  tenant = {},
  viewLink = "",
  /** Force deposit wording (progress / partial). */
  isDeposit,
  invoiceProgressPct,
  lineQtys,
  /** Invoice face amount. */
  invoiceTotal,
  /** Earlier payments on this invoice: { date, method, amount }. */
  payments,
  /** Method for the payment that just posted. */
  method,
} = {}) {
  const inv = String(invoiceNo || "").trim();
  const appliedN =
    amountApplied != null && amountApplied !== ""
      ? parseMoney(amountApplied)
      : parseMoney(amountPaid);
  const feeN = processingFee != null && processingFee !== "" ? parseMoney(processingFee) : null;
  let totalN =
    totalCharged != null && totalCharged !== "" ? parseMoney(totalCharged) : null;
  if (totalN == null && appliedN != null && feeN != null) totalN = appliedN + feeN;
  if (totalN == null) totalN = appliedN;

  const applied = fmtMoneyPrecise(appliedN);
  const feeAmt = feeN != null && feeN > 0.001 ? fmtMoneyPrecise(feeN) : "";
  const total = fmtMoneyPrecise(totalN);
  const history = receiptPayments(payments, {
    amount: appliedN,
    date: payDate,
    method,
  });
  const paidSum = history.reduce((s, p) => s + p.amount, 0);
  let invoiceN = invoiceTotal != null && invoiceTotal !== "" ? parseMoney(invoiceTotal) : null;
  const balN = balanceNow != null && balanceNow !== "" ? Number(balanceNow) : null;
  if (invoiceN == null && balN != null && Number.isFinite(balN)) {
    invoiceN = Math.round((paidSum + Math.max(0, balN)) * 100) / 100;
  }
  const totalPaidN = paidSum;
  const remainN =
    balN != null && Number.isFinite(balN)
      ? balN
      : invoiceN != null
        ? Math.max(0, Math.round((invoiceN - totalPaidN) * 100) / 100)
        : null;
  const pct =
    invoiceN && invoiceN > 0
      ? Math.min(100, Math.round((totalPaidN / invoiceN) * 100))
      : null;
  const settled = remainN != null && remainN <= 0.01;
  const statusLabel = remainN == null ? "" : settled ? "Paid in full" : "Partial payment";
  const balance = remainN == null ? "" : settled ? "Paid in full" : fmtMoneyPrecise(remainN);
  const dateStr = fmtPayDate(payDate);
  const company =
    String(tenant.name || tenant.companyName || PAYMENT_CONFIRM_COMPANY).trim() ||
    PAYMENT_CONFIRM_COMPANY;
  const link = String(viewLink || "").trim();

  const headline = paymentReceiptHeadline({
    balanceNow,
    isDeposit,
    invoiceProgressPct,
    lineQtys,
  });

  const subject = inv
    ? `${headline} — Invoice #${inv} — ${company}`
    : `${headline} — ${company}`;

  const html = buildBrandedEmailHtml({
    bodyHtml: buildPaymentConfirmBodyHtml({
      firstName,
      inv,
      amt: applied,
      appliedAmt: applied,
      totalCharged: total,
      feeAmt,
      balance,
      dateStr,
      balanceNow,
      viewLink: link,
      headline,
      invoiceTotalLabel: invoiceN != null ? fmtMoneyPrecise(invoiceN) : "",
      thisPaymentLabel: applied,
      history: history.map((p) => ({
        date: p.date ? fmtPayDate(p.date) : "",
        method: p.method,
        amount: fmtMoneyPrecise(p.amount),
      })),
      totalPaidLabel: fmtMoneyPrecise(totalPaidN),
      percentLabel: pct != null ? `${pct}%` : "",
      statusLabel,
    }),
    tenant: { name: company, logoUrl: tenant.logoUrl || tenant.logoSrc },
    preheader: inv ? `${headline} — Invoice #${inv}` : `${headline} — thank you`,
  });

  const text = [
    `Hi ${firstName},`,
    "",
    `${headline} — thank you.`,
    inv ? `Invoice #${inv}` : "",
    applied ? `Applied to invoice: ${applied}` : "",
    feeAmt ? `Processing fee: ${feeAmt}` : "",
    total && total !== applied ? `Charged this time: ${total}` : "",
    invoiceN != null ? `Invoice total: ${fmtMoneyPrecise(invoiceN)}` : "",
    applied ? `This payment: ${applied}` : "",
    ...history.map(
      (p) =>
        `Payment: ${[p.date ? fmtPayDate(p.date) : "", p.method].filter(Boolean).join(" · ")} ${fmtMoneyPrecise(p.amount)}`
    ),
    totalPaidN ? `Total paid so far: ${fmtMoneyPrecise(totalPaidN)}` : "",
    pct != null ? `Percent paid: ${pct}%` : "",
    `Date: ${dateStr}`,
    balance ? `Balance remaining: ${balance}` : "",
    statusLabel ? `Status: ${statusLabel}` : "",
    link ? `View invoice / updated balance & transaction history: ${link}` : "",
    "",
    headline === "Deposit received"
      ? "Your deposit is applied to your invoice."
      : "Your payment is applied to your invoice.",
    "",
    signatureText(),
    "",
    POWERED_BY_LE_TEXT,
  ]
    .filter(Boolean)
    .join("\n");

  return { subject, html, text, company, headline };
}
