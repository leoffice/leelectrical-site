import {
  isEmailTestMode,
  resolveFromAddress,
  resolveRecipient,
  resolveRecipients,
  parseEmailRecipients,
} from "./paymentConfirmEnv.mjs";
import { docPdfFilename, docStoreKey, mapJobToQbDocData } from "./jobToQbDoc.mjs";
// Static ESM default-import of the CJS template (esbuild/Node interop) — no
// createRequire, which isn't available on Cloudflare's V8 isolate.
import emailTemplate from "./le-invoice-suite/email-template.js";
import {
  POWERED_BY_LE_TEXT,
  buildBrandedEmailHtml,
  leLogoAttachment,
  resolveEmailBrand,
  signatureText,
} from "./emailBranding.mjs";
import { buildEmailPayLandingPayload, mintShortPayLink } from "./payLandingLink.mjs";
import { getStore } from "./storage/index.mjs";
import { OFFICE_EMAIL, applyOfficeBcc } from "./officeCopy.mjs";
import {
  CONED_REFUND_INSTRUCTIONS,
  jobNeedsConedRefundEmail,
  withConedRefundInstructions,
} from "./partialServiceEmail.mjs";

const { buildEmailBodyHTML, buildPayLink } = emailTemplate;

const RESEND_URL = "https://api.resend.com/emails";
const SITE = "https://leelectrical.us";

function docsUrl(key) {
  return `${SITE}/.netlify/functions/docs?key=${encodeURIComponent(key)}`;
}

/** Decode a base64 (or data-URL) PDF the client generated into a Buffer. */
function decodePdfB64(b64) {
  const raw = String(b64 || "").replace(/^data:[^;]*;base64,/, "").trim();
  if (!raw) return null;
  const buf = Buffer.from(raw, "base64");
  // Sanity: a real PDF starts with "%PDF".
  return buf.length > 4 && buf.slice(0, 4).toString("latin1") === "%PDF" ? buf : null;
}

/**
 * Persist the emailed PDF so the pay-page "View invoice" button can open it.
 * Without this, the short /pay link lands but the PDF lookup 404s (or tries
 * the dead pdfkit path on Cloudflare).
 */
async function storePdfForView(kind, docNumber, pdfBuffer, filename) {
  const no = String(docNumber || "").trim();
  if (!no || !pdfBuffer?.length) return "";
  const key = docStoreKey(kind, no);
  try {
    const store = getStore("docs");
    await store.set(key, pdfBuffer, {
      metadata: {
        mime: "application/pdf",
        bytes: pdfBuffer.length,
        ts: Date.now(),
        source: "email",
        filename: String(filename || "").replace(/[^\w .-]/g, "_") || undefined,
      },
    });
    return key;
  } catch (err) {
    console.error("[doc-email] store pdf failed", err);
    return "";
  }
}

/**
 * Send invoice/estimate email with a PDF + QBO-style HTML via Resend.
 *
 * PDF source: `pdfB64` — a client-generated qb-pdf PDF (Cloudflare/V8-safe,
 * no pdfkit). When the caller sends no PDF, the email still goes out with the
 * short pay link and no invoice attachment. A present-but-invalid PDF fails.
 *
 * Safety/diagnostics:
 *  - `probe:true`   → returns { hasResendKey, testMode, wouldSendTo, from } and
 *                     sends NOTHING. Lets us verify RESEND_API_KEY with zero risk.
 *  - `officeOnly:true` → hard-pins the recipient to office@leelectrical.us and
 *                     refuses to send anywhere else (test-phase guard).
 * Invoices with balance auto-include the View-and-Pay link unless suppressed.
 */

/** Resend caps a message at 40MB — keep the extras well under it. */
const MAX_EXTRA_BYTES = 12 * 1024 * 1024;

/**
 * Sanitize caller-supplied extra attachments (the letterhead letter that must
 * ride with its invoice) into Resend attachment records. Anything malformed is
 * dropped rather than failing the send — the invoice must always go out.
 *
 * @param {Array<{filename?:string,contentB64?:string,content?:string}>} list
 * @param {string} docFilename filename already used by the document PDF
 */
export function normalizeExtraAttachments(list, docFilename = "") {
  if (!Array.isArray(list) || !list.length) return [];
  const out = [];
  const used = new Set([String(docFilename || "").toLowerCase()]);
  let total = 0;
  for (const item of list) {
    const content = String(item?.contentB64 || item?.content || "").trim();
    if (!content) continue;
    const bytes = Math.floor((content.length * 3) / 4);
    if (total + bytes > MAX_EXTRA_BYTES) continue;
    let filename = String(item?.filename || "").trim() || "Attachment.pdf";
    if (!/\.[a-z0-9]{2,5}$/i.test(filename)) filename += ".pdf";
    // Mail clients hide same-named parts — de-dupe against the invoice PDF.
    let unique = filename;
    let n = 2;
    while (used.has(unique.toLowerCase())) {
      unique = filename.replace(/(\.[^.]+)$/, ` (${n})$1`);
      n += 1;
    }
    used.add(unique.toLowerCase());
    total += bytes;
    out.push({ filename: unique, content });
  }
  return out;
}

export async function sendDocEmail({
  job,
  kind = "invoice",
  to,
  includePaymentLink = true,
  pdfB64,
  filename: filenameIn,
  message = "",
  subject: subjectIn = "",
  extraAttachments = [],
  includePrimaryPdf = true,
  probe = false,
  officeOnly = false,
}) {
  const email = String(to || job?.email || "").trim();
  const parsedList = parseEmailRecipients(email);

  // --- Safe diagnostics: report env/recipient without generating or sending ---
  if (probe) {
    const apiKey = String(process.env.RESEND_API_KEY || "").trim();
    const testMode = isEmailTestMode();
    const would = officeOnly
      ? OFFICE_EMAIL
      : (resolveRecipients(email).join(", ") || "(unset)");
    return {
      ok: true,
      probe: true,
      hasResendKey: !!apiKey,
      testMode,
      from: resolveFromAddress(),
      wouldSendTo: would,
      recipientCount: officeOnly ? 1 : resolveRecipients(email).length,
      testEmailConfigured: !!String(process.env.PAYMENT_CONFIRM_TEST_EMAIL || "").trim(),
    };
  }

  if (!parsedList.length && !officeOnly) return { ok: false, reason: "no_recipient" };

  // --- PDF: client qb-pdf when the caller has one. No PDF is a link-only send. ---
  // Server pdfkit cannot run on the Cloudflare isolate. A backend send that has
  // the pay link and no PDF used to die here as pdf_required (HTTP 502). Send
  // the branded email anyway. A PDF that was supplied but is not a PDF still fails.
  const docData = mapJobToQbDocData(job, kind);
  const pdfBuffer = decodePdfB64(pdfB64);
  if (String(pdfB64 || "").trim() && !pdfBuffer) {
    return { ok: false, reason: "bad_client_pdf" };
  }

  const isInvoice = kind === "invoice";
  const docWord = isInvoice ? "Invoice" : "Estimate";
  const filename = filenameIn || docPdfFilename(kind, job, docData.docNumber);
  // Store the same PDF the email attaches so pay-page "View invoice" works.
  const docKey = await storePdfForView(kind, docData.docNumber, pdfBuffer, filename);

  // The Cardknox URL is NEVER shown to the customer. It is embedded in the
  // landing payload so the PayLanding page can offer Pay; the email only ever
  // exposes a short /pay/<code> link behind one button.
  // Pay-link form only needs one contact email — use the first recipient.
  const primaryEmail = parsedList[0] || resolveRecipient(email) || email;
  let cardknoxUrl = "";
  if (isInvoice && includePaymentLink && docData.amountDue > 0.01) {
    cardknoxUrl = buildPayLink({
      amount: docData.amountDue,
      invoiceNumber: docData.docNumber,
      customerName: docData.billTo.name,
      customerEmail: primaryEmail,
    });
  }

  // Prefer confirm-sheet body when provided; otherwise leave greeting empty
  // (HTML template still shows bill-to banner + CTA). Short /pay link stays
  // the only customer-facing URL — never the raw Cardknox link.
  // Invoices → View & Pay landing. Estimates → View and Approve landing.
  let viewLink = docKey ? docsUrl(docKey) : "";
  const shortLink = await mintShortPayLink(
    buildEmailPayLandingPayload({
      job,
      docData,
      email: primaryEmail,
      cardknoxUrl: isInvoice ? cardknoxUrl : "",
      kind: isInvoice ? "invoice" : "estimate",
    })
  );
  if (shortLink) viewLink = shortLink;

  let customTop = String(message || "").trim();
  // Partial Service OR a ConEd service-call item ("8 Coned Service") → the
  // refund instructions MUST ride in the email body. The compose sheet
  // normally seeds them; this is the resend/edited-message safety net.
  // Email only — the attached PDF never carries this block.
  const partialService = isInvoice && jobNeedsConedRefundEmail(job);
  if (partialService) customTop = withConedRefundInstructions(customTop);
  // Header brand = tenant (company name + logo). Shell = APPROVED STANDARD.
  const brand = resolveEmailBrand({ name: docData.company?.name, logoUrl: docData.company?.logoUrl });
  // Payment methods (white-label language): secure link for card / ACH / check photo,
  // plus Zelle (and optional Venmo / Cash App when set on company profile later).
  // "Link" is a real <a> to viewLink — never the raw Cardknox URL.
  let paymentMessage;
  let paymentMessageHtml;
  if (isInvoice) {
    const coName = String(docData.company?.name || brand.name || "BLZ Electric Inc.").trim();
    const coEmail = String(docData.company?.email || "Office@LeElectrical.us").trim();
    const zelle = `Zelle: Send payment to ${coEmail}.`;
    const check =
      `Check: Make checks payable to "${coName}". Mail it, or process a check photo in the secure payment link (no need to email a picture of the check).`;
    const achLine =
      "ACH / bank: Open the secure link — pay from checking. You can take a picture of a check to auto-fill routing and account, or enter them yourself. No card fee.";
    const linkHref = String(viewLink || "")
      .replace(/&/g, "&amp;")
      .replace(/"/g, "&quot;");
    if (viewLink) {
      paymentMessage =
        "Ways to pay:\n\n" +
        "-Card or ACH: Open the secure View/Pay link below.\n" +
        `-${achLine}\n` +
        `-${zelle}\n` +
        `-Credit card: Pay with credit card via the secure Link\n` +
        `-${check}`;
      paymentMessageHtml =
        "Ways to pay:<br><br>" +
        "-Card or ACH: Open the secure View/Pay link below.<br>" +
        `-${achLine}<br>` +
        `-${zelle}<br>` +
        '-Credit card: Pay with credit card by pressing the following <a href="' +
        linkHref +
        '" style="color:#066a34;font-weight:bold;text-decoration:underline;">Link</a><br>' +
        `-${check}`;
    } else {
      paymentMessage = "Ways to pay:\n\n-" + zelle + "\n-" + check;
    }
  }
  // ONE shell for all customer emails: letterhead + body + Gmail signature + Powered by LE.
  const bodyHtml = buildEmailBodyHTML({
    ...docData,
    viewLink,
    // payLink intentionally omitted: one primary CTA only (View/Pay Invoice / View/Accept Estimate).
    viewLabel: isInvoice ? "View/Pay Invoice" : "View/Accept Estimate",
    topMessage: customTop || undefined,
    paymentMessage,
    paymentMessageHtml,
  });
  const html = buildBrandedEmailHtml({
    bodyHtml,
    tenant: { name: brand.name, logoUrl: brand.usesDefaultLogo ? "" : brand.logoSrc },
    preheader: `${docWord} #${docData.docNumber} from ${docData.company?.name || brand.name}`,
  });

  // officeOnly hard-pins the recipient to office@ and refuses anything else —
  // the test-phase guard so a test send can NEVER reach a real customer.
  // Multi-address "to" fields (comma/semicolon) become a proper Resend array.
  const recipients = officeOnly ? [OFFICE_EMAIL] : resolveRecipients(email);
  const recipient = recipients[0] || "";
  const testMode = isEmailTestMode();
  const apiKey = String(process.env.RESEND_API_KEY || "").trim();
  const from = resolveFromAddress();
  const subject =
    String(subjectIn || "").trim() || `${docWord} #${docData.docNumber} from ${docData.company.name}`;

  const meta = {
    testMode,
    officeOnly,
    intendedTo: email || OFFICE_EMAIL,
    to: recipients.length ? recipients.join(", ") : "(unset)",
    recipients,
    from,
    subject,
    kind,
    docNumber: docData.docNumber,
    // Names of everything riding along with the document PDF (the letter).
    extraAttachments: normalizeExtraAttachments(extraAttachments, "").map((a) => a.filename),
  };

  if (!recipients.length) {
    return { ok: false, skipped: true, reason: testMode ? "test_email_unset" : "no_recipient", ...meta };
  }
  if (officeOnly && recipient.toLowerCase() !== OFFICE_EMAIL) {
    return { ok: false, skipped: true, reason: "office_only_guard", ...meta };
  }

  const pdfAttachB64 = pdfBuffer ? pdfBuffer.toString("base64") : "";

  const text =
    `${docWord} ${docData.docNumber} from ${docData.company.name}\n` +
    (isInvoice ? `Due ${docData.dueDate} — $${docData.amountDue}\n\n` : `Total — $${docData.amountDue}\n\n`) +
    (partialService ? `${CONED_REFUND_INSTRUCTIONS}\n\n` : "") +
    (viewLink
      ? isInvoice
        ? `View your invoice and pay: ${viewLink}`
        : `View and approve your estimate: ${viewLink}`
      : "") +
    `\n\n${signatureText()}\n\n${POWERED_BY_LE_TEXT}`;

  if (!apiKey) {
    console.log("[doc-email] DRY-RUN (no RESEND_API_KEY)", JSON.stringify(meta));
    // Not a successful send — client must surface this (was ok:true and looked "sent").
    // Include html + viewLink so host Gmail fallback can still ship the full layout.
    return {
      ok: false,
      dryRun: true,
      reason: "no_api_key",
      viewLink,
      payLink: cardknoxUrl || "",
      html,
      text,
      ...meta,
    };
  }

  const payload = {
    from: `${docData.company.name} <${from}>`,
    to: recipients,
    subject: testMode ? `[TEST] ${subject}` : subject,
    html,
    text,
    attachments: [
      ...(includePrimaryPdf !== false && pdfAttachB64 ? [{ filename, content: pdfAttachB64 }] : []),
      ...normalizeExtraAttachments(extraAttachments, filename),
      leLogoAttachment(),
    ],
  };
  // Levi 2026-07-22 / 2026-08-03: silent office copy → Gmail LE Pro tabs.
  applyOfficeBcc(payload, { recipients, officeOnly, testMode });
  if (testMode && email && recipients[0] && email.toLowerCase() !== String(recipients[0]).toLowerCase()) {
    payload.headers = { "X-Intended-Recipient": email };
  }

  try {
    const res = await fetch(RESEND_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      console.error("[doc-email] Resend error", res.status, body);
      return {
        ok: false,
        reason: "resend_error",
        status: res.status,
        error: body,
        viewLink,
        payLink: cardknoxUrl || "",
        html,
        text,
        ...meta,
      };
    }
    console.log("[doc-email] SENT", JSON.stringify({ ...meta, resendId: body.id }));
    return { ok: true, sent: true, resendId: body.id, viewLink, payLink: cardknoxUrl || "", docKey, ...meta };
  } catch (err) {
    console.error("[doc-email] fetch failed", err);
    return {
      ok: false,
      reason: "fetch_failed",
      error: String(err?.message || err),
      viewLink,
      payLink: cardknoxUrl || "",
      html,
      text,
      ...meta,
    };
  }
}