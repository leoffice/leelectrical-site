// Pre-send confirmation — recipient, subject, body, attachment, pay link. Explicit Approve required.
// When the typed email differs from the customer: Keep this email | Use it once.
import React, { useEffect, useMemo, useRef, useState } from "react";
import Sheet, { Fld } from "./Sheet.jsx";
import {
  buildSendDocConfirm,
  canApproveSendConfirm,
  defaultDocEmailBody,
  defaultDocEmailSubject,
  EMAIL_POLICY_KEEP,
  EMAIL_POLICY_ONCE,
} from "../lib/sendDocConfirm.js";
import {
  attachmentOptionLabel,
  defaultAttachmentKeys,
  listSendAttachmentOptions,
  selectedAttachmentRows,
} from "../lib/sendAttachmentOptions.js";
import { attachmentPreviewPayload } from "../lib/attachmentPreview.js";
import { DOC_SOURCE_LOCAL } from "../lib/docSource.js";
import LocalDocViewer from "./LocalDocViewer.jsx";

export default function SendDocConfirmSheet({
  job,
  kind = "invoice",
  docSource = DOC_SOURCE_LOCAL,
  withPay = false,
  payUrl = "",
  initialEmail,
  /** Optional prefill (e.g. work-complete + invoice customer note). */
  initialSubject,
  initialMessage,
  title,
  intro,
  onBack,
  onApprove,
  busy = false,
  error = "",
}) {
  const seed = buildSendDocConfirm({
    job,
    kind,
    docSource,
    withPay,
    email: initialEmail || job?.email,
    subject: initialSubject,
    message: initialMessage,
    payUrl,
  });
  const [email, setEmail] = useState(seed.email);
  const [subject, setSubject] = useState(seed.subject);
  const [message, setMessage] = useState(seed.message);
  const [emailPolicy, setEmailPolicy] = useState(seed.emailPolicy || "");
  const [addedAtts, setAddedAtts] = useState([]);
  const [viewer, setViewer] = useState(null);
  const [previewBusy, setPreviewBusy] = useState(false);
  const addFileRef = useRef(null);

  // Send-time attachment picker (Levi 2026-08-12 / 2026-10-07): everything on
  // the job plus files added on this sheet, each with its own checkbox. The
  // generated PDF stays listed so Review opens it on the page.
  const attachmentOptions = useMemo(
    () =>
      kind === "statement"
        ? []
        : listSendAttachmentOptions({ job, docAttachments: addedAtts, kind }),
    [job, kind, addedAtts]
  );
  const [includePay, setIncludePay] = useState(!!withPay);
  const [attKeys, setAttKeys] = useState(() => new Set(defaultAttachmentKeys(attachmentOptions)));
  // job re-renders on every poll; only newly appearing options get their
  // default applied — never reset the user's manual unchecks.
  const seenAttKeysRef = useRef(new Set(attachmentOptions.map((o) => o.key)));
  useEffect(() => {
    const seen = seenAttKeysRef.current;
    const fresh = attachmentOptions.filter((o) => !seen.has(o.key));
    if (!fresh.length) return;
    for (const o of fresh) seen.add(o.key);
    const on = fresh.filter((o) => o.defaultOn).map((o) => o.key);
    if (on.length) setAttKeys((prev) => new Set([...prev, ...on]));
  }, [attachmentOptions]);
  const toggleAttKey = (key) => {
    setAttKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const openPreview = async (payloadPromise) => {
    if (previewBusy) return;
    setPreviewBusy(true);
    try {
      const payload = await payloadPromise;
      if (payload) setViewer(payload);
    } finally {
      setPreviewBusy(false);
    }
  };

  const reviewPrimary = () =>
    openPreview(
      (async () => {
        const { buildInvoicePdfFromJob, buildEstimatePdfFromJob } = await import("../lib/invoicePdf.js");
        const blob =
          kind === "estimate" ? await buildEstimatePdfFromJob(job) : await buildInvoicePdfFromJob(job);
        if (!blob) return null;
        const name = model.attachmentName || (kind === "estimate" ? "Estimate.pdf" : "Invoice.pdf");
        return { blob, title: name, filename: name };
      })()
    );

  const reviewOption = (opt) => openPreview(attachmentPreviewPayload(opt?.att || opt));

  const onAddFile = async (e) => {
    const file = (e.target.files && e.target.files[0]) || null;
    e.target.value = "";
    if (!file) return;
    try {
      const { uploadChatAttachment } = await import("../lib/chatAttach.js");
      const fileUrl = await uploadChatAttachment(file);
      const base = String(file.name || "file").replace(/\.[^.]+$/, "") || file.name || "Attachment";
      const att = {
        id: "att-" + Date.now(),
        name: base,
        url: fileUrl,
        mime: file.type || "",
        attachToEmail: true,
      };
      setAddedAtts((rows) => rows.concat([att]));
    } catch {
      /* keep the sheet usable — user can retry */
    }
  };

  useEffect(() => {
    const next = buildSendDocConfirm({
      job,
      kind,
      docSource,
      withPay,
      email: initialEmail || job?.email,
      subject: initialSubject,
      message: initialMessage,
      payUrl,
    });
    setEmail(next.email);
    setSubject(next.subject);
    setMessage(next.message);
    setEmailPolicy(next.emailPolicy || "");
    setIncludePay(!!withPay);
  }, [job?.id, kind, docSource, withPay, payUrl, initialEmail, initialSubject, initialMessage]); // eslint-disable-line react-hooks/exhaustive-deps

  const model = buildSendDocConfirm({
    job,
    kind,
    docSource,
    withPay,
    email,
    subject,
    message,
    payUrl,
    emailPolicy,
  });
  const ok = canApproveSendConfirm(model);
  const label = kind === "estimate" ? "estimate" : kind === "statement" ? "statement" : "invoice";

  return (
    <Sheet title={title || "Confirm send " + label} onClose={onBack} tall>
      <p className="text-sm text-slate-500 mb-3" data-testid="send-confirm-intro">
        {intro ||
          "Review everything below, then Approve & send. The " +
            label +
            " goes on this email. Nothing goes out until you tap Approve."}
      </p>

      <Fld label="To (recipient)" hint="Separate multiple emails with a comma">
        <input
          className="input"
          type="text"
          inputMode="email"
          autoComplete="email"
          autoCorrect="off"
          autoCapitalize="none"
          spellCheck={false}
          value={email}
          onChange={(e) => {
            setEmail(e.target.value);
            setEmailPolicy("");
          }}
          aria-label="Recipient email"
          data-testid="send-confirm-email"
        />
      </Fld>

      {model.emailDiffers ? (
        <div
          className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-3 mb-3"
          data-testid="send-email-policy"
          role="group"
          aria-label="Save this email on the customer?"
        >
          <p className="text-sm font-semibold text-amber-900 mb-2">
            This email is different from the customer&apos;s saved address. What should we do?
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <button
              type="button"
              className={`btn !py-2.5 text-sm text-left ${
                emailPolicy === EMAIL_POLICY_KEEP
                  ? "bg-brand text-white"
                  : "bg-white text-slate-800 border border-amber-200"
              }`}
              onClick={() => setEmailPolicy(EMAIL_POLICY_KEEP)}
              data-testid="send-email-keep"
            >
              <span className="font-extrabold block">Keep this email</span>
              <span className="text-[11px] opacity-90 font-semibold">Update customer information</span>
            </button>
            <button
              type="button"
              className={`btn !py-2.5 text-sm text-left ${
                emailPolicy === EMAIL_POLICY_ONCE
                  ? "bg-brand text-white"
                  : "bg-white text-slate-800 border border-amber-200"
              }`}
              onClick={() => setEmailPolicy(EMAIL_POLICY_ONCE)}
              data-testid="send-email-once"
            >
              <span className="font-extrabold block">Use it once</span>
              <span className="text-[11px] opacity-90 font-semibold">Don&apos;t change the customer</span>
            </button>
          </div>
        </div>
      ) : null}

      <Fld label="Subject">
        <input
          className="input"
          value={subject}
          onChange={(e) => setSubject(e.target.value)}
          aria-label="Email subject"
          data-testid="send-confirm-subject"
          placeholder={defaultDocEmailSubject(job, kind, { withPay })}
        />
      </Fld>

      <Fld label="Message">
        <textarea
          className="input min-h-[140px] text-sm"
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          aria-label="Email message"
          data-testid="send-confirm-message"
          placeholder={defaultDocEmailBody(job, kind, { withPay, payUrl })}
        />
      </Fld>

      <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 mb-3 text-sm space-y-1.5" data-testid="send-confirm-meta">
        <div>
          <span className="font-semibold text-slate-700">File source: </span>
          <span className="text-slate-600">{model.sourceLabel}</span>
        </div>
        <div className="pt-1" data-testid="send-confirm-attachments">
          <p className="font-semibold text-slate-700 mb-1">Attachments</p>
          <p className="text-[11px] text-slate-500 mb-1.5">
            The {label} is already on this email. Check a file to add it, or leave it off. Review opens on the page.
          </p>
          <div
            className="flex items-start gap-2 py-1"
            data-testid="send-confirm-primary"
          >
            <span className="text-slate-700 min-w-0 flex-1">
              <span className="block truncate">📄 {model.attachmentName}</span>
              <span className="block text-[11px] text-slate-500">On this email</span>
            </span>
            <button
              type="button"
              className="text-[11px] font-bold text-brand shrink-0 px-1.5 py-0.5"
              disabled={previewBusy}
              onClick={reviewPrimary}
              data-testid="send-confirm-primary-review"
            >
              {previewBusy ? "…" : "Review"}
            </button>
          </div>
          {attachmentOptions.length > 0 ? (
            <div data-testid="send-confirm-attachment-picker">
              {attachmentOptions.map((o, i) => (
                <div
                  key={o.key}
                  className="flex items-start gap-2 py-1"
                  data-testid={"send-confirm-attachment-pick-" + (i + 1)}
                >
                  <label className="flex items-start gap-2 cursor-pointer min-w-0 flex-1">
                    <input
                      type="checkbox"
                      className="mt-0.5"
                      checked={attKeys.has(o.key)}
                      onChange={() => toggleAttKey(o.key)}
                      aria-label={"Attach " + (o.name || "file") + " to this email"}
                      data-testid={"send-confirm-attachment-box-" + (i + 1)}
                    />
                    <span className="text-slate-700 min-w-0">
                      <span className="block truncate">
                        {o.isLetter ? "✉" : o.isImage ? "🖼" : "📎"} {o.name}
                      </span>
                      {attachmentOptionLabel(o) ? (
                        <span className="block text-[11px] text-slate-500 truncate">
                          {attachmentOptionLabel(o)}
                        </span>
                      ) : null}
                    </span>
                  </label>
                  <button
                    type="button"
                    className="text-[11px] font-bold text-brand shrink-0 px-1.5 py-0.5"
                    disabled={previewBusy}
                    onClick={() => reviewOption(o)}
                    data-testid={"send-confirm-option-review-" + (i + 1)}
                  >
                    Review
                  </button>
                </div>
              ))}
            </div>
          ) : null}
          {kind === "statement" ? null : (
            <>
              <input
                ref={addFileRef}
                type="file"
                className="sr-only"
                accept="image/*,.pdf,.doc,.docx,.xls,.xlsx,.csv,.txt"
                onChange={onAddFile}
                data-testid="send-confirm-add-file-input"
              />
              <button
                type="button"
                className="mt-1 text-[12px] font-bold text-slate-700 underline decoration-dotted underline-offset-2"
                onClick={() => addFileRef.current?.click()}
                data-testid="send-confirm-add-file"
              >
                + Add a file
              </button>
            </>
          )}
        </div>
        {model.withPay ? (
          <label
            className="flex items-start gap-2 py-1 cursor-pointer"
            data-testid="send-confirm-pay"
          >
            <input
              type="checkbox"
              className="mt-0.5"
              checked={includePay}
              onChange={() => setIncludePay((v) => !v)}
              aria-label="Include a payment link on this email"
              data-testid="send-confirm-pay-box"
            />
            <span className="text-slate-700 min-w-0">
              <span className="block font-semibold">Payment link</span>
              <span className="block text-[11px] text-slate-500 break-all">
                {includePay ? model.payUrl || "Included with this email" : "Not included"}
              </span>
            </span>
          </label>
        ) : null}
      </div>

      {error ? (
        <div
          className="border border-red-200 bg-red-50 text-red-800 rounded-xl px-3 py-2.5 text-sm mb-3"
          data-testid="send-confirm-error"
          role="alert"
        >
          <b>Send failed — not sent.</b> {error}
        </div>
      ) : null}

      <button
        type="button"
        className="btn-brand w-full mb-2"
        disabled={!ok || busy}
        onClick={() =>
          onApprove?.({
            ...model,
            includePrimaryPdf: true,
            withPay: includePay,
            includePaymentLink: includePay,
            payUrl: includePay ? model.payUrl : "",
            // Always pass the picker result — even [] — so the send path
            // cannot fall back to "attach every file on the job".
            attachmentRows: selectedAttachmentRows(attachmentOptions, attKeys),
          })
        }
        data-testid="send-confirm-approve"
      >
        {busy ? "Sending…" : error ? "↻ Retry send" : "✓ Approve & send"}
      </button>
      <button type="button" className="btn-ghost w-full" onClick={onBack} disabled={busy} data-testid="send-confirm-back">
        Back
      </button>
      {viewer ? (
        <LocalDocViewer
          blob={viewer.blob || null}
          url={viewer.url || ""}
          title={viewer.title || "Document"}
          filename={viewer.filename || "document.pdf"}
          onClose={() => setViewer(null)}
        />
      ) : null}
    </Sheet>
  );
}
