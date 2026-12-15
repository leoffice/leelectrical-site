// Isolated Sync & Email overlay — owns its own input state so typing the
// recipient does not re-render the heavy invoice/estimate builder (line rows).
import React, { useEffect, useRef, useState } from "react";
import { Fld } from "./Sheet.jsx";
import {
  EMAIL_POLICY_KEEP,
  EMAIL_POLICY_ONCE,
  sendEmailDiffersFromCustomer,
} from "../lib/sendDocConfirm.js";
import {
  attachmentOptionLabel,
  defaultAttachmentKeys,
} from "../lib/sendAttachmentOptions.js";
import { DOC_SOURCE_LOCAL, DOC_SOURCE_QBO } from "../lib/docSource.js";
import EstimatePayNowPicker from "./EstimatePayNowPicker.jsx";
import {
  filingFeeReady,
  isFullPayLine,
  namedEstimateLines,
} from "../lib/estimateDeposit.js";

export default function DocEmailComposeSheet({
  kind = "invoice",
  jobEmail = "",
  initialEmail = "",
  initialMessage = "",
  initialIncludePayLink = false,
  attachmentOptions = [],
  attachmentName = "",
  lines = [],
  qboOn = false,
  saving = false,
  onClose,
  onSend,
}) {
  const [email, setEmail] = useState(initialEmail || jobEmail || "");
  const [message, setMessage] = useState(initialMessage || "");
  const [emailPolicy, setEmailPolicy] = useState("");
  const [includePayLink, setIncludePayLink] = useState(!!initialIncludePayLink);
  const estimateLines = kind === "estimate" ? namedEstimateLines(lines) : [];
  const [payPcts, setPayPcts] = useState(() =>
    (kind === "estimate" ? namedEstimateLines(lines) : []).map((ln) => (isFullPayLine(ln) ? 100 : 50))
  );
  const [filingFee, setFilingFee] = useState({ mode: "off", amount: "" });
  const filingBlocked = kind === "estimate" && !filingFeeReady(filingFee, estimateLines);
  // Levi 2026-08-12: choose per send WHICH attachments ride along — anything
  // attached through the estimate, the job info, or the invoice shows up here
  // with its own checkbox. Approved letters and opted-in files start checked.
  const [attKeys, setAttKeys] = useState(
    () => new Set(defaultAttachmentKeys(attachmentOptions))
  );
  // A letter PDF can finish uploading while this sheet is already open — check
  // newly arrived default-on options without undoing manual unchecks.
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

  const differs = sendEmailDiffersFromCustomer(email, jobEmail);
  const emailNeedsPolicy =
    differs && emailPolicy !== EMAIL_POLICY_KEEP && emailPolicy !== EMAIL_POLICY_ONCE;

  const sendOpts = () => ({
    email,
    message,
    includePaymentLink: includePayLink,
    includeAttachments: attKeys.size > 0,
    attachmentKeys: Array.from(attKeys),
    emailPolicy: emailPolicy || (differs ? "" : EMAIL_POLICY_ONCE),
    ...(kind === "estimate" ? { estimateDeposit: { pcts: payPcts, filingFee } } : {}),
  });

  return (
    <div
      className="fixed inset-0 z-[80] flex items-end sm:items-center justify-center bg-black/40 p-3"
      data-testid="doc-email-sheet"
      role="dialog"
      aria-label="Sync and email"
      style={{ paddingBottom: "var(--kb-inset, 0px)" }}
    >
      <div
        className="bg-white rounded-2xl shadow-xl w-full max-w-md overflow-y-auto p-4"
        style={{ maxHeight: "min(90vh, calc(var(--vv-height, 100dvh) - 1.5rem))" }}
      >
        <div className="flex items-center justify-between mb-3">
          <h3 className="text-base font-extrabold text-slate-900">Sync &amp; Email</h3>
          <button
            type="button"
            className="text-slate-400 text-xl leading-none px-2"
            onClick={onClose}
            aria-label="Close"
            disabled={saving}
          >
            ×
          </button>
        </div>
        <Fld label="Send to" hint="Separate multiple emails with a comma">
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
            placeholder="customer@email.com"
            aria-label="Email recipients"
            data-testid="doc-send-emails"
          />
        </Fld>
        {differs ? (
          <div
            className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-3 mb-3"
            data-testid="doc-email-policy"
          >
            <p className="text-sm font-semibold text-amber-900 mb-2">
              Different from the customer&apos;s saved email. Keep it or use once?
            </p>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                className={`btn !py-2 text-sm ${
                  emailPolicy === EMAIL_POLICY_KEEP
                    ? "bg-brand text-white"
                    : "bg-white border border-amber-200 text-slate-800"
                }`}
                onClick={() => setEmailPolicy(EMAIL_POLICY_KEEP)}
                data-testid="doc-email-keep"
              >
                Keep this email
              </button>
              <button
                type="button"
                className={`btn !py-2 text-sm ${
                  emailPolicy === EMAIL_POLICY_ONCE
                    ? "bg-brand text-white"
                    : "bg-white border border-amber-200 text-slate-800"
                }`}
                onClick={() => setEmailPolicy(EMAIL_POLICY_ONCE)}
                data-testid="doc-email-once"
              >
                Use it once
              </button>
            </div>
          </div>
        ) : null}
        <Fld label="Message">
          <textarea
            className="input min-h-[100px]"
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            aria-label="Email message"
            data-testid="doc-send-message"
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
        {kind === "invoice" ? (
          <label className="flex items-center gap-2 mb-3 cursor-pointer" data-testid="doc-pay-link-toggle">
            <input
              type="checkbox"
              checked={includePayLink}
              onChange={(e) => setIncludePayLink(e.target.checked)}
            />
            <span className="text-sm font-semibold text-slate-800">For credit card payment</span>
          </label>
        ) : null}
        {attachmentOptions.length > 0 ? (
          <div
            className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 mb-3"
            data-testid="doc-attachment-picker"
          >
            <p className="text-[11px] font-bold uppercase tracking-wide text-slate-400 mb-1.5">
              Attachments
            </p>
            <div className="flex items-start gap-2 py-1 text-sm" data-testid="doc-attachment-fixed">
              <input type="checkbox" className="mt-0.5" checked disabled aria-label="Document PDF (always included)" />
              <span className="font-semibold text-slate-500">
                📄 {attachmentName || (kind === "estimate" ? "Estimate PDF" : "Invoice PDF")}
                <span className="block text-[11px] font-normal text-slate-400">always included</span>
              </span>
            </div>
            {attachmentOptions.map((o, i) => (
              <label
                key={o.key}
                className="flex items-start gap-2 py-1 cursor-pointer text-sm"
                data-testid={"doc-attachment-pick-" + (i + 1)}
              >
                <input
                  type="checkbox"
                  className="mt-0.5"
                  checked={attKeys.has(o.key)}
                  onChange={() => toggleAttKey(o.key)}
                  aria-label={"Attach " + (o.name || "file") + " to this email"}
                  data-testid={"doc-attachment-pick-box-" + (i + 1)}
                />
                <span className="font-semibold text-slate-800 min-w-0">
                  <span className="block truncate">
                    {o.isLetter ? "✉" : o.isImage ? "🖼" : "📎"} {o.name}
                  </span>
                  {attachmentOptionLabel(o) ? (
                    <span className="block text-[11px] font-normal text-slate-500 truncate">
                      {attachmentOptionLabel(o)}
                    </span>
                  ) : null}
                </span>
              </label>
            ))}
          </div>
        ) : null}
        {!qboOn ? (
          <button
            type="button"
            className="btn-brand w-full !py-2.5 text-sm"
            disabled={saving || emailNeedsPolicy || filingBlocked}
            onClick={() => onSend?.({ ...sendOpts(), docSource: DOC_SOURCE_LOCAL })}
            data-testid="doc-send-local"
          >
            {saving ? "Sending…" : "Send locally"}
          </button>
        ) : (
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              className="btn-brand !py-2.5 text-sm"
              disabled={saving || emailNeedsPolicy || filingBlocked}
              onClick={() => onSend?.({ ...sendOpts(), docSource: DOC_SOURCE_QBO })}
              data-testid="doc-save-sync-send"
            >
              {saving ? "…" : "Send through QB"}
            </button>
            <button
              type="button"
              className="btn !py-2.5 text-sm bg-brand-soft text-brand"
              disabled={saving || emailNeedsPolicy || filingBlocked}
              onClick={() => onSend?.({ ...sendOpts(), docSource: DOC_SOURCE_LOCAL })}
              data-testid="doc-send-local"
            >
              {saving ? "…" : "Send locally"}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
