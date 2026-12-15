// Preview + subject/body for the pre-send confirmation sheet.
// Layout target: LEPRO_EMAIL_DESIGN_FIXES (amount banner + gray Bill-to HTML).
// Body text: greeting + ready to view/pay; never dump a raw pay URL.
import { DOC_SOURCE_LOCAL, DOC_SOURCE_QBO } from "./docSource.js";
import { activeTenantConfig, productName } from "./tenantBranding.js";
import { isChangeOrderJob } from "./changeOrder.js";
import { normalizeEmail } from "./customers.js";
import { jobNeedsConedRefundEmail, withConedRefundInstructions } from "./partialService.js";

const s = (v) => (v == null ? "" : String(v).trim());

/** Split free-typed To field into unique addresses (comma/semicolon). */
export function parseSendRecipients(raw) {
  const seen = new Set();
  const out = [];
  for (const part of String(raw || "").split(/[,;]+/)) {
    const e = part.trim();
    if (!e || !e.includes("@")) continue;
    const key = normalizeEmail(e);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(e);
  }
  return out;
}

/** Canonical multi-email key for compare (sorted, lowercased). */
function emailListKey(raw) {
  return parseSendRecipients(raw)
    .map((e) => normalizeEmail(e))
    .filter(Boolean)
    .sort()
    .join(",");
}

/**
 * True when the typed send-to address differs from the job/customer email.
 * Used to offer Keep this email vs Use it once before send.
 * Compares full multi-address lists (order-independent).
 */
export function sendEmailDiffersFromCustomer(typedEmail, jobEmail) {
  const a = emailListKey(typedEmail);
  const b = emailListKey(jobEmail);
  if (!a) return false;
  if (!b) return true;
  return a !== b;
}

/** keep = save on customer/job; once = send only, do not change customer. */
export const EMAIL_POLICY_KEEP = "keep";
export const EMAIL_POLICY_ONCE = "once";

/**
 * Short trading name for email copy. Deliberately not tenantName(), which
 * returns the legal name ("… Inc.") that belongs on the PDF itself.
 */
const brand = () => activeTenantConfig().profile?.shortName || "";

/**
 * Greeting name for customer emails.
 * Companies keep the full name (e.g. "419 Kingston Realty");
 * people get first name (e.g. Mendel, not Mendel Cohen).
 */
export function docEmailGreetingName(job) {
  const company = s(job?.businessName);
  const customer = s(job?.customer);
  const person = s(job?.personName);
  // Prefer business/company name when present
  if (company) return company;
  const personOrCustomer = person || customer;
  if (personOrCustomer) {
    // First token only for people (Levi: "Hi Mendel,")
    const first = personOrCustomer.split(/\s+/)[0];
    return first || personOrCustomer;
  }
  return "there";
}

/**
 * Short scope phrase from the first document line (what the PDF shows).
 * Prefer this over job.title so email copy tracks edited line descriptions.
 */
function scopeFromDocLines(job) {
  const lines = []
    .concat(Array.isArray(job?.invoiceLines) ? job.invoiceLines : [])
    .concat(Array.isArray(job?.estimateLines) ? job.estimateLines : []);
  for (const ln of lines) {
    if (!ln) continue;
    const desc = s(ln.description || ln.itemName || ln.item);
    if (!desc) continue;
    // Email intro wants one short phrase, not the full multi-line scope block.
    let first = desc.split(/\n/)[0].replace(/\s+/g, " ").trim();
    // Drop trailing period so "for X is ready." doesn't read "for X. is ready."
    first = first.replace(/[.]+$/, "").trim();
    if (!first) continue;
    if (first.length <= 100) return first;
    return first.slice(0, 97).replace(/\s+\S*$/, "").trim() + "…";
  }
  return "";
}

/** Work / scope line for "Your invoice #… for X is ready." */
export function docEmailWorkLabel(job) {
  const title = s(job?.title || job?.serviceType);
  if (isChangeOrderJob(job)) {
    if (title && /change\s*ord/i.test(title)) return title;
    return "Change order";
  }
  // Levi 2026-08-14 — Yossi Hackner est #201964: title still said "ECB violations"
  // after the line description was rewritten without violation language. Customer
  // email used title and leaked the old wording. Prefer live line description.
  const fromLines = scopeFromDocLines(job);
  if (fromLines) return fromLines;
  return title || "your electrical work";
}

/** Default subject for invoice/estimate/statement customer email. */
export function defaultDocEmailSubject(job, kind, { withPay = false } = {}) {
  if (kind === "statement") {
    const model = job?._statementModel;
    const due = Number(model?.totalDue);
    const dueStr = Number.isFinite(due)
      ? due.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
      : "";
    const name = s(job?.businessName || job?.customer || model?.customerName);
    return dueStr
      ? `Statement from ${brand()} — $${dueStr} due${name ? " — " + name : ""}`
      : `Statement from ${brand()}${name ? " — " + name : ""}`;
  }
  const no = kind === "invoice" ? s(job?.invoiceNo) : s(job?.estimateNo);
  const label = kind === "estimate" ? "Estimate" : "Invoice";
  const num = no ? ` #${no}` : "";
  if (kind === "invoice" && withPay) {
    return `${label}${num} — pay online — ${brand()}`;
  }
  return `${label}${num} — ${brand()}`;
}

/**
 * Default body for invoice/estimate customer email.
 * With pay: "Your invoice #N is ready to view and pay online."
 * No test-mode wording, no raw pay URL (View Invoice button + payment methods).
 */
export function defaultDocEmailBody(job, kind, { withPay = false, payUrl = "" } = {}) {
  // payUrl intentionally unused in the body — never print a long payment URL.
  void payUrl;
  const greet = docEmailGreetingName(job);
  if (kind === "statement") {
    const model = job?._statementModel;
    const due = Number(model?.totalDue);
    const dueStr = Number.isFinite(due)
      ? due.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
      : "0.00";
    const lines = [
      `Hi ${greet},`,
      "",
      `Your account statement is attached. Balance due: $${dueStr}.`,
      "",
      "The PDF is attached.",
      "",
      "Questions? Reply to this email or call us anytime.",
      "",
      "Thank you,",
      brand(),
      activeTenantConfig().profile?.website || "",
    ];
    return lines.join("\n");
  }
  const no = kind === "invoice" ? s(job?.invoiceNo) : s(job?.estimateNo);
  const label = kind === "estimate" ? "estimate" : "invoice";
  const num = no ? ` #${no}` : "";
  const lines = [`Hi ${greet},`, ""];
  if (kind === "invoice" && withPay) {
    lines.push(`Your invoice${num} is ready to view and pay online.`, "");
  } else {
    const work = docEmailWorkLabel(job);
    lines.push(`Your ${label}${num} for ${work} is ready.`, "");
  }
  lines.push(
    "The PDF is attached.",
    "",
    "Questions? Reply to this email or call us anytime.",
    "",
    "Thank you,",
    brand(),
    activeTenantConfig().profile?.website || ""
  );
  let body = lines.join("\n");
  // ConEd service-call item (or Partial Service) → refund instructions
  // self-populate in the compose box. Estimates never get this block.
  // Email body only — the PDF renderer does not read this string.
  if (kind === "invoice" && jobNeedsConedRefundEmail(job)) {
    body = withConedRefundInstructions(body);
  }
  return body;
}

/** Attachment filename shown on the confirm sheet. */
export function docAttachmentName(job, kind) {
  if (kind === "statement") {
    const model = job?._statementModel;
    const name = s(model?.customerName || job?.businessName || job?.customer)
      .replace(/[^\w\-]+/g, "-")
      .replace(/-+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 40);
    return name ? `Statement-${name}.pdf` : "Statement.pdf";
  }
  const no = kind === "invoice" ? s(job?.invoiceNo) : s(job?.estimateNo);
  const base = kind === "estimate" ? "Estimate" : "Invoice";
  return no ? `${base}-${no}.pdf` : `${base}.pdf`;
}

/** Build the confirm-sheet model before any document is emailed. */
export function buildSendDocConfirm({
  job,
  kind = "invoice",
  docSource = DOC_SOURCE_LOCAL,
  withPay = false,
  email,
  subject,
  message,
  payUrl = "",
  emailPolicy = "",
} = {}) {
  const to = s(email || job?.email);
  const src = docSource === DOC_SOURCE_QBO ? DOC_SOURCE_QBO : DOC_SOURCE_LOCAL;
  const subj = s(subject) || defaultDocEmailSubject(job, kind, { withPay });
  const body = s(message) || defaultDocEmailBody(job, kind, { withPay, payUrl });
  const differs = sendEmailDiffersFromCustomer(to, job?.email);
  const policy =
    emailPolicy === EMAIL_POLICY_KEEP || emailPolicy === EMAIL_POLICY_ONCE
      ? emailPolicy
      : differs
        ? ""
        : EMAIL_POLICY_ONCE;
  return {
    job,
    kind,
    docSource: src,
    withPay: !!(withPay && kind === "invoice"),
    email: to,
    subject: subj,
    message: body,
    attachmentName: docAttachmentName(job, kind),
    payUrl: s(payUrl),
    sourceLabel:
      src === DOC_SOURCE_QBO
        ? "QuickBooks file"
        : kind === "statement"
          ? `Local ${productName()} statement PDF`
          : `Local ${productName()} PDF`,
    emailDiffers: differs,
    emailPolicy: policy,
  };
}

/** True when confirm model has a usable recipient (and email policy if needed). */
export function canApproveSendConfirm(model) {
  if (!(model && s(model.email) && model.email.includes("@"))) return false;
  if (model.emailDiffers && model.emailPolicy !== EMAIL_POLICY_KEEP && model.emailPolicy !== EMAIL_POLICY_ONCE) {
    return false;
  }
  return true;
}

/** Close immediately on kick — PDF/network must not hold the sheet (Levi 2026-08-26). */
export const SEND_CONFIRM_CLOSE_MS = 0;

/** After a successful send: close right away (approve-and-send UX). */
export async function afterSendApprovedClose({ ok, onClose, delayMs = SEND_CONFIRM_CLOSE_MS }) {
  if (!ok) return false;
  if (delayMs > 0) {
    await new Promise((r) => setTimeout(r, delayMs));
  }
  onClose?.();
  return true;
}
