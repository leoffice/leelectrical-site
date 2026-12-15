import { sendDocEmail } from "./lib/docEmail.mjs";
import { sendStatementEmail } from "./lib/statementEmailServer.mjs";
import { sendApplicationEmail } from "./lib/applicationEmail.mjs";
import { authorizeSend } from "./lib/sendAuth.mjs";
import {
  PAYMENT_REMINDER_MASTER,
  buildPaymentReminderEmail,
  reminderRecipient,
} from "../../pro-src/src/lib/paymentReminderEmail.js";

function json(o, status = 200) {
  return new Response(JSON.stringify(o), {
    status,
    headers: {
      "content-type": "application/json",
      "cache-control": "no-store",
      "access-control-allow-origin": "*",
      "access-control-allow-methods": "POST,OPTIONS",
      "access-control-allow-headers": "content-type,authorization,x-le-email-key",
    },
  });
}

/** POST { kind, job, email?, includePaymentLink? } — local PDF + QBO-style email via Resend. */
export default async (req) => {
  if (req.method === "OPTIONS") return json({ ok: true });
  if (req.method !== "POST") return json({ ok: false, error: "POST only" }, 405);

  // Outbound branded mail — never anonymous (same gate as customer-email).
  const auth = await authorizeSend(req);
  if (!auth.ok) return json({ ok: false, error: auth.error }, auth.status);

  let body = {};
  try {
    body = await req.json();
  } catch {
    return json({ ok: false, error: "invalid json" }, 400);
  }

  const kind = String(body.kind || "invoice").toLowerCase();
  // Payment reminders use the approved polite/firm HTML. Master off: never send.
  if (kind === "reminder") {
    const job = body.job || {};
    const email = String(body.email || body.to || job.email || "").trim();
    const draft = buildPaymentReminderEmail({
      job,
      today: body.today || "",
      payLink: body.payLink || body.payUrl || "",
      days: body.daysOverdue,
    });
    const pin = reminderRecipient(email);
    return json({
      ok: false,
      skipped: true,
      sent: false,
      reason: PAYMENT_REMINDER_MASTER ? "reminder_needs_go" : "reminder_master_off",
      tone: draft.tone,
      subject: draft.subject,
      boxLabel: draft.boxLabel,
      html: draft.html,
      text: draft.text,
      to: pin.to,
      blockedCustomer: pin.blockedCustomer,
      master: PAYMENT_REMINDER_MASTER,
    });
  }
  if (
    kind !== "invoice" &&
    kind !== "estimate" &&
    kind !== "statement" &&
    kind !== "application" &&
    kind !== "agency"
  ) {
    return json({ ok: false, error: "bad kind" }, 400);
  }

  const job = body.job || {};
  const email = String(body.email || body.to || job.email || "").trim();
  const probe = body.probe === true || body.probe === 1;
  const officeOnly = body.officeOnly === true || body.officeOnly === 1;
  // Non-probe, non-officeOnly sends still require a recipient.
  if (!email && !probe && !officeOnly) return json({ ok: false, error: "missing email" }, 400);

  try {
    // Agency applications (Con Ed Form A, future forms) — full HTML + PDF, not invoice layout.
    if (kind === "application" || kind === "agency") {
      const result = await sendApplicationEmail({
        to: email,
        officeOnly,
        probe,
        pdfB64: body.pdfB64 || body.pdfBase64 || "",
        filename: body.filename || "application.pdf",
        subject: body.subject || "",
        message: body.message || body.topMessage || "",
        htmlBody: body.htmlBody || body.html || "",
        job,
        application: body.application || {},
      });
      return json(result, result.ok ? 200 : 502);
    }

    // Statements are customer-level (no single job) — a self-contained branded
    // email carrying the client-generated statement PDF + per-invoice pay links.
    if (kind === "statement") {
      const result = await sendStatementEmail({
        to: email,
        officeOnly,
        probe,
        pdfB64: body.pdfB64 || body.pdfBase64 || "",
        filename: body.filename || "Statement.pdf",
        statement: body.statement || {},
      });
      return json(result, result.ok ? 200 : 502);
    }

    const includePaymentLink =
      kind === "invoice" && body.includePaymentLink !== false && body.includePaymentLink !== 0;
    const result = await sendDocEmail({
      job,
      kind,
      to: email,
      includePaymentLink,
      pdfB64: body.pdfB64 || body.pdfBase64 || "",
      filename: body.filename || "",
      message: body.message || body.topMessage || "",
      subject: body.subject || "",
      // Letterhead letter (+ any builder attachment) that must land in the
      // same email as the invoice — Levi 2026-08-10.
      extraAttachments: Array.isArray(body.extraAttachments) ? body.extraAttachments : [],
      probe,
      officeOnly,
    });
    return json(result, result.ok ? 200 : 502);
  } catch (err) {
    console.error("[send-doc-email]", err);
    return json({ ok: false, error: String(err?.message || err) }, 500);
  }
};