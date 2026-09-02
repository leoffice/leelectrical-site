// Estimate / invoice email send status — "Never sent" vs last delivered send.
// History from the app (SendInvoiceWatcher) OR QuickBooks EmailStatus on the job.

const s = (v) => (v == null ? "" : String(v).trim());

export function docNoForJob(job, docKind) {
  if (!job) return "";
  return s(docKind === "invoice" ? job.invoiceNo : job.estimateNo);
}

function kindMatches(entry, docKind) {
  const k = s(entry?.kind).toLowerCase();
  if (!k || k.includes("queued") || k.includes("reminder")) return false;
  if (docKind === "invoice") return k.includes("invoice");
  return k.includes("estimate");
}

function docNoMatches(entry, docNo) {
  if (!docNo) return true;
  return s(entry?.kind).includes(docNo);
}

function isDelivered(entry) {
  const k = s(entry?.kind).toLowerCase();
  if (k.includes("failed") || k.includes("did not") || k.includes("queued") || k.includes("bounce")) return false;
  return (
    k.includes("emailed") ||
    /\bemailed\b/.test(k) ||
    k.includes("delivered") ||
    /\binvoice sent\b/.test(k) ||
    /\bestimate sent\b/.test(k) ||
    // Older local history rows used "Invoice sent" / "Estimate sent" without "emailed"
    (/\bsent\b/.test(k) && (k.includes("invoice") || k.includes("estimate")) && !k.includes("send "))
  );
}

/** QBO EmailStatus=EmailSent (and related fields) — source of truth when local history is empty. */
export function qboDocSend(job, docKind, { docNo } = {}) {
  if (!job || docKind !== "invoice") return null;
  const status = s(job.invoiceEmailStatus || job.EmailStatus).toLowerCase();
  const emailedFlag = status === "emailsent";
  // Only trust _docEmailed when this job has an invoice and no estimate-only ambiguity.
  // Prefer explicit QBO status; flag alone is a soft fallback for older records.
  if (!emailedFlag && !job._docEmailed) return null;
  if (!emailedFlag && job.estimateNo && !job.invoiceNo) return null;
  if (!emailedFlag && !job.invoiceNo && !job._invoiceConfirmed) return null;
  const no = docNo != null ? s(docNo) : docNoForJob(job, "invoice");
  const date =
    s(job.invoiceEmailedAt).slice(0, 10) ||
    s(job.invoiceEmailDeliveryTime).slice(0, 10) ||
    "";
  const to = s(job.email) || s(job.billEmail);
  return {
    date: date || undefined,
    to: to || undefined,
    kind: (no ? "Invoice #" + no : "Invoice") + " emailed",
    source: "qbo",
  };
}

/** Latest delivered send for this doc kind from job history (chronological list). */
export function lastDocSend(job, docKind, { docNo } = {}) {
  const no = docNo != null ? s(docNo) : docNoForJob(job, docKind);
  const hist = job?.invoiceHistory || [];
  for (let i = hist.length - 1; i >= 0; i--) {
    const e = hist[i];
    if (kindMatches(e, docKind) && docNoMatches(e, no) && isDelivered(e)) return e;
  }
  // Fall back to QuickBooks email status when the browser never logged the send.
  return qboDocSend(job, docKind, { docNo: no });
}

/**
 * Index send_invoice / send_estimate commands once per reminder pass.
 * Avoids O(jobs × commands) linear scans inside unsentDocCandidates.
 */
export function indexDocSendCommands(commands) {
  const inFlight = new Set();
  const succeeded = new Map(); // `${type}:${jobId}` → list of docNos ("" = any)
  for (const c of commands || []) {
    if (!c || (c.type !== "send_invoice" && c.type !== "send_estimate")) continue;
    const jobId = String(c.jobId || "");
    if (!jobId) continue;
    const key = c.type + ":" + jobId;
    if (c.status === "queued" || c.status === "working") inFlight.add(key);
    if (c.status === "done") {
      const pl = c.payload || {};
      const cmdNo = s(pl.invoiceNo || pl.estimateNo);
      let list = succeeded.get(key);
      if (!list) {
        list = [];
        succeeded.set(key, list);
      }
      list.push(cmdNo);
    }
  }
  return { inFlight, succeeded };
}

/** True when a send command completed successfully for this job + doc. */
export function docSendSucceeded(commands, job, docKind, index) {
  const jobId = String(job?.id || "");
  if (!jobId) return false;
  const type = docKind === "invoice" ? "send_invoice" : "send_estimate";
  const docNo = docNoForJob(job, docKind);
  const key = type + ":" + jobId;
  if (index) {
    const list = index.succeeded.get(key);
    if (!list || !list.length) return false;
    if (!docNo) return true;
    return list.some((cmdNo) => !cmdNo || cmdNo === docNo);
  }
  return (commands || []).some((c) => {
    if (!c || c.type !== type || c.status !== "done" || String(c.jobId) !== jobId) return false;
    const pl = c.payload || {};
    const cmdNo = s(pl.invoiceNo || pl.estimateNo);
    if (docNo && cmdNo && cmdNo !== docNo) return false;
    return true;
  });
}

/** True when a send_invoice / send_estimate command is in flight for this job + kind. */
export function docSendInFlight(commands, jobId, docKind, index) {
  const type = docKind === "invoice" ? "send_invoice" : "send_estimate";
  const key = type + ":" + String(jobId);
  if (index) return index.inFlight.has(key);
  return (commands || []).some(
    (c) =>
      c &&
      c.type === type &&
      String(c.jobId) === String(jobId) &&
      (c.status === "queued" || c.status === "working")
  );
}

/** Footer line for estimate / invoice sheets. */
export function docSendStatusLine(job, docKind, commands) {
  if (docSendInFlight(commands, job?.id, docKind)) {
    const last = lastDocSend(job, docKind);
    if (last) {
      const to = last.to ? " to " + last.to : "";
      return { state: "sending", text: "Sending now — last sent " + (last.date || "") + to };
    }
    return { state: "sending", text: "Sending now…" };
  }
  const last = lastDocSend(job, docKind);
  if (!last) return { state: "never", text: "Never sent" };
  const to = last.to ? " to " + last.to : "";
  return { state: "sent", text: "Last sent " + (last.date || "") + to };
}