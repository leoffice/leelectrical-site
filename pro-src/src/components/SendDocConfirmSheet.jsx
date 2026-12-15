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
import { DOC_SOURCE_LOCAL } from "../lib/docSource.js";
import EstimatePayNowPicker from "./EstimatePayNowPicker.jsx";
import {
  applyEstimateSendDeposit,
  filingFeeReady,
  isFullPayLine,
  namedEstimateLines,
} from "../lib/estimateDeposit.js";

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

  // Send-time attachment picker (Levi 2026-08-12): everything on the job —
  // files attached via the estimate / job info / invoice, plus letterhead
  // letters — each with its own checkbox. Statements have no job attachments.
  const attachmentOptions = useMemo(
    () => (kind === "statement" ? [] : listSendAttachmentOptions({ job })),
    [job, kind]
  );
  const [attKeys, setAttKeys] = useState(() => new Set(defaultAttachmentKeys(attachmentOptions)));
  const estimateLines = kind === "estimate" ? namedEstimateLines(job?.estimateLines) : [];
  const [payPcts, setPayPcts] = useState(() =>
    estimateLines.map((ln) => (isFullPayLine(ln) ? 100 : 50))
  );
  const [filingFee, setFilingFee] = useState({ mode: "off", amount: "" });
  const filingBlocked = kind === "estimate" && !filingFeeReady(filingFee, estimateLines);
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
          "Review everything below, then Approve. Nothing goes out until you tap Approve."}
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

      {kind === "estimate" ? (
        <EstimatePayNowPicker
          lines={estimateLines}
          pcts={payPcts}
          onPct={(i, n) =>
            setPayPcts((prev) => {
              const next = prev.slice();
              next[i] = n;
              return next;
            })
          }
          filingFee={filingFee}
          onFilingFee={setFilingFee}
        />
      ) : null}

      <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 mb-3 text-sm space-y-1.5" data-testid="send-confirm-meta">
        <div>
          <span className="font-semibold text-slate-700">Attachment: </span>
          <span className="text-slate-600">{model.attachmentName}</span>
        </div>
        <div>
          <span className="font-semibold text-slate-700">File source: </span>
          <span className="text-slate-600">{model.sourceLabel}</span>
        </div>
        {attachmentOptions.length > 0 ? (
          <div className="pt-1" data-testid="send-confirm-attachment-picker">
            <p className="font-semibold text-slate-700 mb-1">Also attach:</p>
            {attachmentOptions.map((o, i) => (
              <label
                key={o.key}
                className="flex items-start gap-2 py-0.5 cursor-pointer"
                data-testid={"send-confirm-attachment-pick-" + (i + 1)}
              >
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
            ))}
          </div>
        ) : null}
        {model.withPay ? (
          <div data-testid="send-confirm-pay">
            <span className="font-semibold text-slate-700">Payment link: </span>
            <span className="text-slate-600 break-all">
              {model.payUrl || "Included with this email"}
            </span>
          </div>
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
        disabled={!ok || busy || filingBlocked}
        onClick={() => {
          const estimateDeposit =
            kind === "estimate"
              ? { pcts: payPcts, filingFee }
              : undefined;
          const estimateLinesOut =
            kind === "estimate"
              ? applyEstimateSendDeposit(job?.estimateLines, estimateDeposit)
              : undefined;
          const payload = {
            ...model,
            ...(attachmentOptions.length
              ? { attachmentRows: selectedAttachmentRows(attachmentOptions, attKeys) }
              : {}),
            ...(estimateDeposit ? { estimateDeposit, estimateLines: estimateLinesOut } : {}),
          };
          onApprove?.(payload);
        }}
        data-testid="send-confirm-approve"
      >
        {busy ? "Sending…" : error ? "↻ Retry send" : "✓ Approve & send"}
      </button>
      <button type="button" className="btn-ghost w-full" onClick={onBack} disabled={busy} data-testid="send-confirm-back">
        Back
      </button>
    </Sheet>
  );
}
