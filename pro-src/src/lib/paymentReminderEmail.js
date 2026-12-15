// Approved LE Pro payment-reminder HTML (Levi, 2026-11-04).
// Polite = up to 30 days overdue, green DUE box.
// Firm = over 30 days, red PAST DUE box.
// Master stays off: nothing is emailed to a customer from this module.

import { openBalance } from "./customers.js";
import { parseAmount } from "./format.js";

export const PAYMENT_REMINDER_MASTER = false;
export const POLITE_MAX_DAYS = 30;
export const REMINDER_OFFICE = "office@leelectrical.us";

const POLITE_HTML = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:0;padding:0;background:#f4f5f7;font-family:Arial,Helvetica,sans-serif;color:#1f2937;"><div style="display:none;max-height:0;overflow:hidden;opacity:0;">Reminder: invoice {invoice#} for {amount}</div><div style="max-width:600px;margin:0 auto;background:#ffffff;border:1px solid #e6e9ee;border-radius:10px;overflow:hidden;"><table width="100%" cellpadding="0" cellspacing="0" role="presentation"><tr><td align="center" style="padding:22px 24px 16px 24px;border-bottom:3px solid #066a34;text-align:center;"><img src="cid:companylogo" alt="BLZ Electric Inc." width="64" style="width:64px;height:auto;display:block;margin:0 auto 10px auto;" /><div style="font-size:20px;font-weight:800;color:#0f3d24;letter-spacing:.2px;line-height:1.3;">BLZ Electric Inc.</div><div style="font-size:12px;color:#5b6b82;line-height:1.45;margin-top:6px;">Licensed Electrical Contractor · Lic #11212</div><div style="font-size:12px;color:#5b6b82;line-height:1.45;margin-top:2px;">383 Kingston Ave<br>Brooklyn, NY 11213 · (718) 594-1850</div><div style="font-size:12px;color:#5b6b82;line-height:1.45;margin-top:2px;">Office@LeElectrical.us</div></td></tr></table><div style="padding:24px 26px 6px 26px;font-size:14px;line-height:1.6;color:#1f2937;"><div style="font-family:ArialMT,Arial,Helvetica,sans-serif;color:#393a3d;">
 <div style="font-size:12px;text-align:center;color:#6b6c72;margin-bottom:12px;letter-spacing:.04em;">PAYMENT REMINDER&nbsp;&nbsp; INVOICE {invoice#}</div>
 <div style="font-size:15px;line-height:1.5;padding:4px 0 16px 0;"><p style="margin:0;">Hi {name},<br><br>Just a friendly reminder that invoice {invoice#} for {amount} for work at {service address} was due {due date} and is still open ({days overdue} days).<br><br>If you've already sent payment, thank you, and please disregard this note.</p></div>
 <table width="100%" cellpadding="0" cellspacing="0" border="0" style="font-family:ArialMT,Arial,Helvetica,sans-serif;background-color:#cde1d6;text-align:center;border-radius:8px;"><tr><td style="padding:24px 12px 18px 12px;">
  <div style="font-size:14px;font-weight:bold;color:#393a3d;">DUE {due date}</div>
  <div style="font-size:40px;font-weight:bold;color:#393a3d;padding:8px 0 4px 0;">{amount}</div>
  <div style="font-size:13px;color:#6b6c72;padding:0 0 14px 0;">Invoice {invoice#} · {service address}</div>
  <a href="{pay link}" style="display:inline-block;background-color:#066a34;color:#ffffff;font-size:16px;font-weight:bold;text-decoration:none;padding:12px 28px;border-radius:24px;">View/Pay Invoice</a>
 </td></tr></table>
 <div style="font-size:14px;line-height:1.5;padding:20px 0 8px 0;">Ways to pay:<br><br>-Card or ACH: Open the secure View/Pay link below.<br>-ACH / bank: Open the secure link — pay from checking. You can take a picture of a check to auto-fill routing and account, or enter them yourself. No card fee.<br>-Zelle: Send payment to Office@LeElectrical.us.<br>-Credit card: Pay with credit card by pressing the following <a href="{pay link}" style="color:#066a34;font-weight:bold;text-decoration:underline;">Link</a><br>-Check: Make checks payable to "BLZ Electric Inc.". Mail it, or process a check photo in the secure payment link (no need to email a picture of the check).</div>
 <div style="font-size:14px;padding:8px 0 0 0;">Questions? Reply to this email or call (718) 594-1850.</div>
</div></div><table cellpadding="0" cellspacing="0" role="presentation" style="margin:18px 26px 6px;border-top:1px solid #e5e7eb;padding-top:16px;font-family:Arial,Helvetica,sans-serif;"><tr><td valign="top" style="padding-right:14px;border-right:3px solid #066a34;"><img src="cid:companylogo" alt="BLZ Electric Inc." width="46" style="width:46px;height:auto;display:block;" /></td><td valign="top" style="padding-left:14px;font-size:13px;line-height:1.55;color:#1f2937;"><div style="font-weight:800;color:#0f3d24;font-size:14px;">Levi Kumer</div><div style="color:#5b6b82;">President</div><div style="font-weight:700;color:#066a34;margin-top:4px;">BLZ Electric Inc. · Lic #11212</div><div style="margin-top:2px;"><a href="tel:+17185941850" style="color:#1f2937;text-decoration:none;">(718) 594-1850</a> &nbsp;·&nbsp; <a href="mailto:Office@LeElectrical.us" style="color:#066a34;text-decoration:none;">Office@LeElectrical.us</a></div><div style="margin-top:2px;"><a href="https://leelectrical.us" style="color:#066a34;text-decoration:none;">leelectrical.us</a></div></td></tr></table><div style="border-top:1px solid #e5e7eb;margin:0;padding:14px 0 18px 0;text-align:center;font-family:Arial,Helvetica,sans-serif;font-size:12px;line-height:1.4;color:#94a3b8;">Powered by <span style="font-weight:700;color:#066a34;letter-spacing:.02em;">LE</span></div></div></body></html>`;
const FIRM_HTML = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:0;padding:0;background:#f4f5f7;font-family:Arial,Helvetica,sans-serif;color:#1f2937;"><div style="display:none;max-height:0;overflow:hidden;opacity:0;">Invoice {invoice#} is {days overdue} days past due</div><div style="max-width:600px;margin:0 auto;background:#ffffff;border:1px solid #e6e9ee;border-radius:10px;overflow:hidden;"><table width="100%" cellpadding="0" cellspacing="0" role="presentation"><tr><td align="center" style="padding:22px 24px 16px 24px;border-bottom:3px solid #066a34;text-align:center;"><img src="cid:companylogo" alt="BLZ Electric Inc." width="64" style="width:64px;height:auto;display:block;margin:0 auto 10px auto;" /><div style="font-size:20px;font-weight:800;color:#0f3d24;letter-spacing:.2px;line-height:1.3;">BLZ Electric Inc.</div><div style="font-size:12px;color:#5b6b82;line-height:1.45;margin-top:6px;">Licensed Electrical Contractor · Lic #11212</div><div style="font-size:12px;color:#5b6b82;line-height:1.45;margin-top:2px;">383 Kingston Ave<br>Brooklyn, NY 11213 · (718) 594-1850</div><div style="font-size:12px;color:#5b6b82;line-height:1.45;margin-top:2px;">Office@LeElectrical.us</div></td></tr></table><div style="padding:24px 26px 6px 26px;font-size:14px;line-height:1.6;color:#1f2937;"><div style="font-family:ArialMT,Arial,Helvetica,sans-serif;color:#393a3d;">
 <div style="font-size:12px;text-align:center;color:#6b6c72;margin-bottom:12px;letter-spacing:.04em;">PAYMENT REMINDER&nbsp;&nbsp; INVOICE {invoice#}</div>
 <div style="font-size:15px;line-height:1.5;padding:4px 0 16px 0;"><p style="margin:0;">Hi {name},<br><br>Our records show invoice {invoice#} for {amount} for work at {service address} is now <b>{days overdue} days past due</b> (due {due date}). Please arrange payment this week, or reply to let us know when we can expect it.<br><br>If you've already paid, please reply with the payment date and method so we can update our records.</p></div>
 <table width="100%" cellpadding="0" cellspacing="0" border="0" style="font-family:ArialMT,Arial,Helvetica,sans-serif;background-color:#fde8e4;text-align:center;border-radius:8px;"><tr><td style="padding:24px 12px 18px 12px;">
  <div style="font-size:14px;font-weight:bold;color:#9b2c1f;">PAST DUE · {days overdue} DAYS</div>
  <div style="font-size:40px;font-weight:bold;color:#393a3d;padding:8px 0 4px 0;">{amount}</div>
  <div style="font-size:13px;color:#6b6c72;padding:0 0 14px 0;">Invoice {invoice#} · {service address}</div>
  <a href="{pay link}" style="display:inline-block;background-color:#066a34;color:#ffffff;font-size:16px;font-weight:bold;text-decoration:none;padding:12px 28px;border-radius:24px;">View/Pay Invoice</a>
 </td></tr></table>
 <div style="font-size:14px;line-height:1.5;padding:20px 0 8px 0;">Ways to pay:<br><br>-Card or ACH: Open the secure View/Pay link below.<br>-ACH / bank: Open the secure link — pay from checking. You can take a picture of a check to auto-fill routing and account, or enter them yourself. No card fee.<br>-Zelle: Send payment to Office@LeElectrical.us.<br>-Credit card: Pay with credit card by pressing the following <a href="{pay link}" style="color:#066a34;font-weight:bold;text-decoration:underline;">Link</a><br>-Check: Make checks payable to "BLZ Electric Inc.". Mail it, or process a check photo in the secure payment link (no need to email a picture of the check).</div>
 <div style="font-size:14px;padding:8px 0 0 0;">Questions? Reply to this email or call (718) 594-1850.</div>
</div></div><table cellpadding="0" cellspacing="0" role="presentation" style="margin:18px 26px 6px;border-top:1px solid #e5e7eb;padding-top:16px;font-family:Arial,Helvetica,sans-serif;"><tr><td valign="top" style="padding-right:14px;border-right:3px solid #066a34;"><img src="cid:companylogo" alt="BLZ Electric Inc." width="46" style="width:46px;height:auto;display:block;" /></td><td valign="top" style="padding-left:14px;font-size:13px;line-height:1.55;color:#1f2937;"><div style="font-weight:800;color:#0f3d24;font-size:14px;">Levi Kumer</div><div style="color:#5b6b82;">President</div><div style="font-weight:700;color:#066a34;margin-top:4px;">BLZ Electric Inc. · Lic #11212</div><div style="margin-top:2px;"><a href="tel:+17185941850" style="color:#1f2937;text-decoration:none;">(718) 594-1850</a> &nbsp;·&nbsp; <a href="mailto:Office@LeElectrical.us" style="color:#066a34;text-decoration:none;">Office@LeElectrical.us</a></div><div style="margin-top:2px;"><a href="https://leelectrical.us" style="color:#066a34;text-decoration:none;">leelectrical.us</a></div></td></tr></table><div style="border-top:1px solid #e5e7eb;margin:0;padding:14px 0 18px 0;text-align:center;font-family:Arial,Helvetica,sans-serif;font-size:12px;line-height:1.4;color:#94a3b8;">Powered by <span style="font-weight:700;color:#066a34;letter-spacing:.02em;">LE</span></div></div></body></html>`;

const TOKENS = [
  "{invoice#}",
  "{service address}",
  "{days overdue}",
  "{due date}",
  "{pay link}",
  "{amount}",
  "{name}",
];

function esc(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function money(n) {
  const x = typeof n === "number" ? n : parseAmount(n);
  if (!Number.isFinite(x)) return "";
  return "$" + x.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/** Calendar date from YYYY-MM-DD or M/D/YYYY. Local midnight, no UTC shift. */
export function parseReminderDate(value) {
  const s = String(value || "").trim();
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (m) return new Date(Number(m[3]), Number(m[1]) - 1, Number(m[2]));
  return null;
}

export function formatReminderDate(value) {
  const d = value instanceof Date ? value : parseReminderDate(value);
  if (!d || Number.isNaN(d.getTime())) return "";
  return d.getMonth() + 1 + "/" + d.getDate() + "/" + d.getFullYear();
}

/** Whole days past the due date. Not-yet-due and a missing date are 0. */
export function daysOverdue(due, today) {
  const a = parseReminderDate(due);
  const b = parseReminderDate(today) || startOfToday();
  if (!a) return 0;
  const n = Math.floor((b.getTime() - a.getTime()) / 86400000);
  return n > 0 ? n : 0;
}

function startOfToday() {
  const d = new Date();
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

export function reminderTone(days) {
  return Number(days) > POLITE_MAX_DAYS ? "firm" : "polite";
}

function safePayLink(url) {
  const s = String(url || "").trim();
  if (/^https:\/\//i.test(s)) return s;
  return "";
}

function fill(html, fields) {
  const pay = esc(safePayLink(fields.payLink));
  const map = {
    "{invoice#}": esc(fields.invoice),
    "{service address}": esc(fields.address),
    "{days overdue}": esc(fields.days),
    "{due date}": esc(fields.due),
    "{pay link}": pay || "#",
    "{amount}": esc(fields.amount),
    "{name}": esc(fields.name),
  };
  let out = html;
  for (const token of TOKENS) out = out.split(token).join(map[token]);
  return out;
}

function jobDueRaw(job) {
  return job?.dueDate || job?.invoiceDue || job?.status?.Invoiced?.due || "";
}

function jobAmount(job, override) {
  if (override != null && override !== "") return money(override);
  const due = openBalance(job);
  if (due > 0.009) return money(due);
  return money(job?.amount);
}

/**
 * Fill the approved polite or firm HTML.
 * @param {job?: object, name?: string, invoice?: string, amount?: string|number, address?: string, due?: string, days?: number, today?: string, payLink?: string} input
 */
export function buildPaymentReminderEmail(input = {}) {
  const job = input.job || {};
  const today = input.today || "";
  const dueRaw = input.due || jobDueRaw(job);
  const days = input.days != null ? Number(input.days) : daysOverdue(dueRaw, today);
  const tone = reminderTone(days);
  const name = String(input.name || job.customer || job.customerName || "").trim();
  const invoice = String(input.invoice || job.invoiceNo || "").trim();
  const address = String(input.address || job.serviceAddress || job.address || "").trim();
  const amount = typeof input.amount === "string" && input.amount.startsWith("$")
    ? input.amount
    : jobAmount(job, input.amount);
  const due = formatReminderDate(dueRaw) || String(input.dueLabel || "").trim();
  const payLink = safePayLink(input.payLink || job.payUrl || job.payLink || "");
  const fields = { name, invoice, address, amount, due, days: String(days), payLink };
  const html = fill(tone === "firm" ? FIRM_HTML : POLITE_HTML, fields);
  const subject = tone === "firm"
    ? `Invoice ${invoice} is ${days} days past due`
    : `Reminder: invoice ${invoice} for ${amount}`;
  const boxLabel = tone === "firm" ? `PAST DUE · ${days} DAYS` : `DUE ${due}`;
  const text = tone === "firm"
    ? `Hi ${name},\n\nOur records show invoice ${invoice} for ${amount} for work at ${address} is now ${days} days past due (due ${due}). Please arrange payment this week, or reply to let us know when we can expect it.\n\nIf you've already paid, please reply with the payment date and method so we can update our records.\n\n${boxLabel}\n${amount}\nInvoice ${invoice} · ${address}`
    : `Hi ${name},\n\nJust a friendly reminder that invoice ${invoice} for ${amount} for work at ${address} was due ${due} and is still open (${days} days).\n\nIf you've already sent payment, thank you, and please disregard this note.\n\n${boxLabel}\n${amount}\nInvoice ${invoice} · ${address}`;
  return {
    tone,
    daysOverdue: days,
    subject,
    boxLabel,
    html,
    text,
    master: PAYMENT_REMINDER_MASTER,
    officeOnly: true,
    fields,
  };
}

/** While the master is off, every reminder is pinned to the office mailbox. */
export function reminderRecipient(to, { master = PAYMENT_REMINDER_MASTER } = {}) {
  if (!master) return { to: REMINDER_OFFICE, blockedCustomer: true };
  const email = String(to || "").trim();
  return { to: email, blockedCustomer: false };
}

/**
 * Auto reminders use the same templates and do not send while the master is off.
 */
export function autoReminderDraft(job, today) {
  const draft = buildPaymentReminderEmail({ job, today, payLink: job?.payUrl || job?.payLink || "" });
  const pin = reminderRecipient(job?.email);
  return {
    send: false,
    sent: false,
    reason: PAYMENT_REMINDER_MASTER ? "ready" : "master_off",
    to: pin.to,
    blockedCustomer: pin.blockedCustomer,
    draft,
  };
}

/** Command payload for the Send reminder button and auto reminder sheet. Does not send mail. */
export function reminderQueuePayload(job, today) {
  const plan = autoReminderDraft(job, today);
  const draft = plan.draft;
  return {
    email: job?.email || "",
    deliverTo: plan.to,
    invoiceNo: job?.invoiceNo || draft.fields.invoice || "",
    estimateNo: job?.estimateNo || "",
    message: draft.text,
    subject: draft.subject,
    template: draft.tone,
    daysOverdue: draft.daysOverdue,
    boxLabel: draft.boxLabel,
    master: false,
    officeOnly: true,
    reason: plan.reason,
    html: draft.html,
  };
}
