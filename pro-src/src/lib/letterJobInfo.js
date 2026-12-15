// Letters on Job Information (Levi 2026-09-22).
// Generating a letter used to keep it inside the invoice/estimate builder
// until Save — and the attachments list lives under the folded job sections.
// These helpers persist the draft on the job immediately and list it on the
// always-visible Job Information card, with attach-to-invoice / estimate.

import { jobLetterDrafts, upsertJobLetterDraft } from "./letterDraft.js";

function keyOf(att) {
  return String(att?.letterId || att?.url || att?.id || att?.name || "");
}

function isLetterPdfRow(att) {
  if (!att?.letterId) return false;
  const mime = String(att.mime || "").toLowerCase();
  if (mime.startsWith("image/")) return false;
  if (mime.includes("pdf")) return true;
  return /\.pdf\b/i.test(String(att.name || att.url || ""));
}

export function letterPdfUrl(job, letterId) {
  const id = String(letterId || "");
  if (!id) return "";
  const atts = Array.isArray(job?.attachments) ? job.attachments : [];
  const match = atts.find((a) => String(a?.letterId) === id && isLetterPdfRow(a));
  return match?.url ? String(match.url) : "";
}

/** Dedupe by letterId / url / id / name; later row wins overlapping fields. */
export function mergeAttachmentRows(existing = [], incoming = []) {
  const out = Array.isArray(existing) ? existing.slice() : [];
  const indexByKey = new Map();
  for (let i = 0; i < out.length; i++) {
    const k = keyOf(out[i]);
    if (k) indexByKey.set(k, i);
  }
  for (const a of Array.isArray(incoming) ? incoming : []) {
    if (!a) continue;
    const k = keyOf(a);
    if (k && indexByKey.has(k)) {
      const i = indexByKey.get(k);
      out[i] = { ...out[i], ...a };
      continue;
    }
    if (k) indexByKey.set(k, out.length);
    out.push(a);
  }
  return out;
}

/**
 * Job patch that writes a letter draft (and optional PDF / photo rows) onto
 * the job so it shows on Job Information without waiting for invoice Save.
 */
export function persistLetterPatch(job, { draft, attachment, photoAttachments = [], attachKind } = {}) {
  if (!draft) return {};
  const nextDraft = { ...draft };
  if (attachKind === "invoice") nextDraft.attachToInvoice = true;
  if (attachKind === "estimate") nextDraft.attachToEstimate = true;
  const patch = { letterDrafts: upsertJobLetterDraft(job, nextDraft) };
  const incoming = [];
  if (attachment) incoming.push(attachment);
  for (const p of Array.isArray(photoAttachments) ? photoAttachments : []) {
    if (p) incoming.push(p);
  }
  if (incoming.length) {
    patch.attachments = mergeAttachmentRows(job?.attachments, incoming);
  }
  return patch;
}

export function attachLetterToDocPatch(job, letterId, kind) {
  const flag = kind === "estimate" ? "attachToEstimate" : "attachToInvoice";
  const id = String(letterId || "");
  if (!id) return {};
  const patch = {};
  const drafts = jobLetterDrafts(job);
  if (drafts.length) {
    patch.letterDrafts = drafts.map((d) =>
      String(d.id) === id ? { ...d, [flag]: true, updatedAt: Date.now() } : d
    );
  }
  const atts = Array.isArray(job?.attachments) ? job.attachments : [];
  if (atts.length) {
    patch.attachments = atts.map((a) =>
      String(a.letterId) === id ? { ...a, [flag]: true, attachToEmail: true } : a
    );
  }
  return patch;
}

/** QBO attach command when the letter PDF is already uploaded and the doc exists. */
export function letterQboAttachPayload(job, letter, kind) {
  const url = String(letter?.url || letterPdfUrl(job, letter?.id) || "").trim();
  const name = String(letter?.name || "Letter.pdf").trim() || "Letter.pdf";
  if (!url) return null;
  if (kind === "estimate") {
    const estimateNo = String(job?.estimateNo || "").trim();
    if (!estimateNo) return null;
    return {
      type: "attach_to_estimate",
      payload: { estimateNo, name, url },
      idempotencyKey: "att:est:" + job.id + ":letter:" + letter.id,
    };
  }
  const invoiceNo = String(job?.invoiceNo || "").trim();
  if (!invoiceNo) return null;
  return {
    type: "attach_to_invoice",
    payload: { invoiceNo, name, url },
    idempotencyKey: "att:inv:" + job.id + ":letter:" + letter.id,
  };
}

/**
 * Letters to show on Job Information — drafts first, then orphan letter PDFs
 * that never got a draft row.
 */
export function listJobInfoLetters(job) {
  const drafts = jobLetterDrafts(job);
  const byId = new Map();
  const letters = [];
  for (const d of drafts) {
    if (!d?.id) continue;
    byId.set(String(d.id), d);
    letters.push({
      id: d.id,
      draft: d,
      name: String(d.typeLabel || d.itemName || "Letter"),
      status: d.status === "approved" ? "approved" : "draft",
      attachToInvoice: !!d.attachToInvoice,
      attachToEstimate: !!d.attachToEstimate,
      url: letterPdfUrl(job, d.id),
    });
  }
  const atts = Array.isArray(job?.attachments) ? job.attachments : [];
  for (const a of atts) {
    if (!a?.letterId || byId.has(String(a.letterId))) continue;
    if (!isLetterPdfRow(a)) continue;
    letters.push({
      id: a.letterId,
      draft: null,
      name: String(a.name || "Letter").replace(/\.pdf$/i, ""),
      status: a.letterStatus === "approved" ? "approved" : "draft",
      attachToInvoice: !!a.attachToInvoice,
      attachToEstimate: !!a.attachToEstimate,
      url: a.url || "",
    });
  }
  return letters;
}

/**
 * Letters live on the full job, not the list. Copy them onto a slim job
 * only when that side was never loaded (a real empty array stays empty).
 */
export function letterHydratePatch(job, full) {
  if (!full || typeof full !== "object") return {};
  const patch = {};
  if (
    !Array.isArray(job?.letterDrafts) &&
    Array.isArray(full.letterDrafts) &&
    full.letterDrafts.length
  ) {
    patch.letterDrafts = full.letterDrafts;
  }
  if (
    !Array.isArray(job?.attachments) &&
    Array.isArray(full.attachments) &&
    full.attachments.length
  ) {
    patch.attachments = full.attachments;
  }
  return patch;
}

/** Pre-check a letter on send for this document kind. */
export function letterDefaultOnForKind(
  { letterStatus, attachToInvoice, attachToEstimate, attachToEmail } = {},
  kind
) {
  if (attachToEmail === false) return false;
  if (letterStatus === "draft") return false;
  const inv = !!attachToInvoice;
  const est = !!attachToEstimate;
  if (inv || est) {
    if (kind === "estimate") return est;
    if (kind === "invoice") return inv;
    return true;
  }
  return true;
}
