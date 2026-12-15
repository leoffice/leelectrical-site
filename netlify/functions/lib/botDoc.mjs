// One-document write for bots. The caller sends a single job, invoice,
// estimate, file, or payment. This merges that one record on the server.
// It never accepts a whole overlay or a whole job book.

import { bytesFromBase64 } from "./base64.mjs";
import { classifyPresentedAgentKey, readPresentedAgentKey } from "./agentKeyGate.mjs";
import {
  deepMerge,
  dropEmptyFilledWinsPatch,
  filledWinsJob,
} from "./ovPatch.mjs";
import { rotateJsonBackup } from "./storage/backup.mjs";

export const STATE_KEY = "ov-v1";
export const JOBS_KEY = "jobsdata-v1";
export const DOC_SERIES_START = 260701;
export const DOC_SERIES_MAX = 1000000;

const STAGES = [
  "Lead",
  "Site Visit",
  "Estimate",
  "Accepted",
  "Invoiced",
  "Deposit Receipt",
  "Paperwork",
  "Scheduled",
  "Done",
  "Follow-up",
  "Paid",
];

const SCALAR_FIELDS = [
  "customer",
  "businessName",
  "personName",
  "customerName",
  "title",
  "amount",
  "openBalance",
  "phone",
  "email",
  "address",
  "serviceAddress",
  "billingAddress",
  "apartment",
  "estimateNo",
  "invoiceNo",
  "paid",
  "notes",
  "description",
  "calEventId",
  "qboCustomerId",
  "parentCustomerName",
  "parentQboCustomerId",
  "estimateDate",
  "invoiceDate",
  "dueDate",
  "discount",
  "discountType",
  "discountPercent",
  "discountValue",
  "tax",
  "contractAmount",
  "invoiceProgressPct",
  "invoiceProgressBilling",
  "depositPct",
  "depositShownInLePro",
  "serviceType",
];

const LINE_FIELDS = [
  "id",
  "name",
  "description",
  "qty",
  "rate",
  "unitPrice",
  "amount",
  "item",
  "itemId",
  "service",
  "serviceItem",
  "tax",
  "date",
  "progressBilling",
  "contractQty",
  "sku",
  "qboItemId",
];

const ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$/;
const DOC_KEY_RE = /^[a-z]{2,8}-[A-Za-z0-9._-]{1,64}$/;
const MAX_FILE = 9_000_000;

function s(v, max = 500) {
  if (v == null) return "";
  const t = String(v).trim();
  return t.length > max ? t.slice(0, max) : t;
}

function nyDate(now) {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date(now));
  } catch {
    return new Date(now).toISOString().slice(0, 10);
  }
}

function num(v) {
  if (typeof v === "number") return Number.isFinite(v) ? v : 0;
  const n = parseFloat(String(v == null ? "" : v).replace(/[$,]/g, ""));
  return Number.isFinite(n) ? n : 0;
}

function numericDocCore(raw) {
  const t = String(raw || "").trim();
  if (!t) return 0;
  const le = t.match(/^LE-(\d+)/i);
  if (le) return parseInt(le[1], 10);
  const m = t.match(/^(\d+)/);
  return m ? parseInt(m[1], 10) : 0;
}

function inSeries(n) {
  return n >= DOC_SERIES_START && n < DOC_SERIES_MAX;
}

export function seriesMax(jobs, ov) {
  let max = DOC_SERIES_START - 1;
  const consider = (raw) => {
    const n = numericDocCore(raw);
    if (inSeries(n) && n > max) max = n;
  };
  for (const job of jobs || []) {
    if (!job) continue;
    consider(job.invoiceNo);
    consider(job.estimateNo);
  }
  const overlay = ov && typeof ov === "object" ? ov : {};
  for (const [id, job] of Object.entries(overlay)) {
    if (!job || String(id).charAt(0) === "_") continue;
    consider(job.invoiceNo);
    consider(job.estimateNo);
  }
  return max;
}

function numberTaken(jobs, ov, raw, exceptId) {
  const want = String(raw || "").trim();
  if (!want) return false;
  const hit = (job, id) => {
    if (!job || String(id) === String(exceptId)) return false;
    return String(job.invoiceNo || "").trim() === want || String(job.estimateNo || "").trim() === want;
  };
  for (const job of jobs || []) {
    if (hit(job, job && job.id)) return true;
  }
  for (const [id, job] of Object.entries(ov || {})) {
    if (String(id).charAt(0) === "_") continue;
    if (hit(job, id)) return true;
  }
  return false;
}

function cleanLines(list) {
  if (!Array.isArray(list)) return null;
  const out = [];
  for (const row of list.slice(0, 200)) {
    if (!row || typeof row !== "object" || Array.isArray(row)) continue;
    const line = {};
    for (const k of LINE_FIELDS) {
      if (row[k] == null || row[k] === "") continue;
      const v = row[k];
      if (typeof v === "number" && Number.isFinite(v)) line[k] = v;
      else if (typeof v === "boolean") line[k] = v;
      else if (typeof v === "string") line[k] = s(v, 2000);
    }
    if (Object.keys(line).length) out.push(line);
  }
  return out;
}

function lineSum(lines) {
  let total = 0;
  for (const ln of lines || []) {
    const amt = num(ln.amount);
    if (amt) {
      total += amt;
      continue;
    }
    const rate = num(ln.rate != null ? ln.rate : ln.unitPrice);
    const qty = ln.qty == null || ln.qty === "" ? 1 : num(ln.qty);
    total += rate * qty;
  }
  return Math.round(total * 100) / 100;
}

function cleanStatus(status, now) {
  if (!status || typeof status !== "object" || Array.isArray(status)) return null;
  const out = {};
  for (const stage of STAGES) {
    const row = status[stage];
    if (!row || typeof row !== "object") continue;
    const mark = s(row.s, 20);
    if (mark !== "" && mark !== "done" && mark !== "skipped" && mark !== "current") continue;
    const date = s(row.d, 10);
    const next = { s: mark };
    if (/^\d{4}-\d{2}-\d{2}$/.test(date)) next.d = date;
    else if (mark === "done" || mark === "current") next.d = nyDate(now);
    out[stage] = next;
  }
  return Object.keys(out).length ? out : null;
}

function cleanFollowUp(v) {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const text = s(v.text, 2000);
  const date = s(v.date, 40);
  if (!text && !date) return { text: "", date: "" };
  return { ...(text ? { text } : { text: "" }), ...(date ? { date } : { date: "" }) };
}

function pickScalars(src) {
  const out = {};
  if (!src || typeof src !== "object") return out;
  for (const k of SCALAR_FIELDS) {
    if (src[k] == null || src[k] === "") continue;
    if (k === "paid" || k === "invoiceProgressBilling" || k === "depositShownInLePro") {
      out[k] = !!src[k];
      continue;
    }
    if (k === "notes" || k === "description") out[k] = s(src[k], 8000);
    else if (k === "title") out[k] = s(src[k], 300);
    else if (typeof src[k] === "number" && Number.isFinite(src[k])) out[k] = src[k];
    else out[k] = s(src[k], 500);
  }
  return out;
}

function blankStatus(now, kind) {
  const status = {};
  for (const stage of STAGES) status[stage] = { s: "" };
  status.Lead = { s: "done", d: nyDate(now) };
  if (kind === "estimate" || kind === "invoice") status.Estimate = { s: "done", d: nyDate(now) };
  if (kind === "invoice") status.Invoiced = { s: "done", d: nyDate(now) };
  return status;
}

function findJob(jobs, id) {
  return (jobs || []).find((j) => j && String(j.id) === String(id)) || null;
}

function findByNumber(jobs, ov, invoiceNo, estimateNo) {
  const inv = String(invoiceNo || "").trim();
  const est = String(estimateNo || "").trim();
  if (!inv && !est) return "";
  const match = (job, id) => {
    if (!job) return false;
    if (inv && String(job.invoiceNo || "").trim() === inv) return id;
    if (est && String(job.estimateNo || "").trim() === est) return id;
    return "";
  };
  for (const [id, job] of Object.entries(ov || {})) {
    if (String(id).charAt(0) === "_") continue;
    const hit = match(job, id);
    if (hit) return hit;
  }
  for (const job of jobs || []) {
    const hit = match(job, job && job.id);
    if (hit) return String(hit);
  }
  return "";
}

function mergedJob(base, ovJob, id) {
  const shell = {
    id,
    customer: "",
    attachments: [],
    payments: [],
    status: {},
  };
  return deepMerge(deepMerge(shell, base || {}), ovJob || {});
}

function publicDoc(job) {
  if (!job || typeof job !== "object") return null;
  const out = {};
  for (const [k, v] of Object.entries(job)) {
    if (k === "botWriteKeys" || k === "_botIdem") continue;
    if (k.charAt(0) === "_" && k !== "_new" && k !== "_savedAt") continue;
    out[k] = v;
  }
  return out;
}

function rememberKey(ov, key, rec) {
  const prev = ov._botIdem && typeof ov._botIdem === "object" ? ov._botIdem : {};
  const next = { ...prev, [key]: rec };
  const keys = Object.keys(next);
  if (keys.length > 200) {
    keys
      .sort((a, b) => Number(next[a]?.ts || 0) - Number(next[b]?.ts || 0))
      .slice(0, keys.length - 200)
      .forEach((k) => delete next[k]);
  }
  return next;
}

function resultOf(job, extra) {
  return {
    ok: true,
    id: job.id,
    customer: job.customer || job.businessName || "",
    invoiceNo: job.invoiceNo || "",
    estimateNo: job.estimateNo || "",
    amount: job.amount ?? "",
    open: "https://leelectrical.us/app/pro/#/job/" + encodeURIComponent(job.id),
    doc: publicDoc(job),
    ...extra,
  };
}

function fail(status, error) {
  return { status, write: false, response: { ok: false, error } };
}

/**
 * Plan one document write against the copies already loaded.
 * `jobs` is the job book array, or null when this call does not need it.
 */
export function planBotDoc({ ov, jobs, body, now }) {
  const overlay = ov && typeof ov === "object" && !Array.isArray(ov) ? ov : {};
  const op = s(body && body.op, 20);
  const idem = s(body && body.idempotencyKey, 80);
  if (idem && overlay._botIdem && overlay._botIdem[idem] && overlay._botIdem[idem].id) {
    const priorId = String(overlay._botIdem[idem].id);
    const job = mergedJob(findJob(jobs, priorId), overlay[priorId], priorId);
    return {
      status: 200,
      write: false,
      response: resultOf(job, { deduped: true, op: overlay._botIdem[idem].op || op }),
    };
  }

  if (op === "get") return planGet({ overlay, jobs, body });
  if (op === "put") return planPut({ overlay, jobs, body, now, idem });
  if (op === "patch") return planPatch({ overlay, jobs, body, now, idem });
  if (op === "stage") return planStage({ overlay, jobs, body, now, idem });
  if (op === "attach") return planAttach({ overlay, jobs, body, now, idem });
  if (op === "payment") return planPayment({ overlay, jobs, body, now, idem });
  return fail(400, "unknown op");
}

export function botDocNeedsJobBook(body) {
  const op = s(body && body.op, 20);
  if (op === "get" || op === "attach" || op === "payment") return true;
  if (!s(body && body.id, 80)) {
    if (s(body && body.invoiceNo, 40) || s(body && body.estimateNo, 40)) return true;
    if (s(body && body.doc && body.doc.invoiceNo, 40) || s(body && body.doc && body.doc.estimateNo, 40)) {
      return true;
    }
  }
  if (op === "put") {
    const kind = s(body && body.kind, 20) || inferKind(body && body.doc);
    const doc = (body && body.doc) || {};
    if (kind === "invoice" && !s(doc.invoiceNo || body.invoiceNo, 40)) return true;
    if (kind === "estimate" && !s(doc.estimateNo || body.estimateNo, 40)) return true;
  }
  return false;
}

function inferKind(doc) {
  if (!doc || typeof doc !== "object") return "job";
  if (doc.invoiceNo || (Array.isArray(doc.invoiceLines) && doc.invoiceLines.length) || (Array.isArray(doc.lines) && doc.kind === "invoice")) {
    return "invoice";
  }
  if (doc.estimateNo || (Array.isArray(doc.estimateLines) && doc.estimateLines.length)) return "estimate";
  return "job";
}

function resolveId(overlay, jobs, body) {
  const given = s(body && body.id, 80);
  if (given) {
    if (!ID_RE.test(given) || given.charAt(0) === "_") return { error: "bad id" };
    return { id: given };
  }
  const inv = s((body && body.invoiceNo) || (body && body.doc && body.doc.invoiceNo), 40);
  const est = s((body && body.estimateNo) || (body && body.doc && body.doc.estimateNo), 40);
  if (!inv && !est) return { id: "" };
  if (jobs == null) return { error: "job book required" };
  const id = findByNumber(jobs, overlay, inv, est);
  if (!id) return { error: "not found" };
  return { id };
}

function planGet({ overlay, jobs, body }) {
  if (jobs == null) return fail(503, "job book unavailable");
  const found = resolveId(overlay, jobs, body);
  if (found.error) return fail(found.error === "not found" ? 404 : 400, found.error);
  if (!found.id) return fail(400, "id required");
  const base = findJob(jobs, found.id);
  const ovJob = overlay[found.id];
  if (!base && !ovJob) return fail(404, "not found");
  const job = mergedJob(base, ovJob, found.id);
  return { status: 200, write: false, response: resultOf(job, { op: "get" }) };
}

function assignNumber(kind, doc, jobs, overlay, id) {
  const field = kind === "estimate" ? "estimateNo" : "invoiceNo";
  const given = s(doc[field], 40);
  if (given) {
    const n = numericDocCore(given);
    if (!inSeries(n)) return { error: "number is outside the current series" };
    if (numberTaken(jobs, overlay, given, id)) return { error: "that number is already used" };
    return { value: given };
  }
  if (jobs == null) return { error: "job book required" };
  let next = seriesMax(jobs, overlay) + 1;
  let guard = 0;
  while (numberTaken(jobs, overlay, String(next), id) && guard < 20) {
    next += 1;
    guard += 1;
  }
  if (!inSeries(next)) return { error: "no free number" };
  return { value: String(next) };
}

function planPut({ overlay, jobs, body, now, idem }) {
  const doc = body && body.doc && typeof body.doc === "object" && !Array.isArray(body.doc) ? body.doc : {};
  const kind = s(body && body.kind, 20) || inferKind(doc);
  if (kind !== "invoice" && kind !== "estimate" && kind !== "job") return fail(400, "bad kind");
  const found = resolveId(overlay, jobs, { ...body, doc });
  if (found.error && found.error !== "not found") return fail(400, found.error);
  const creating = !found.id;
  const id = found.id || "local-" + now;
  if (!ID_RE.test(id)) return fail(400, "bad id");
  const prev = overlay[id] && typeof overlay[id] === "object" ? overlay[id] : {};
  const exists = !!(overlay[id] || findJob(jobs, id));
  const scalars = pickScalars(doc);
  if (creating || !exists) {
    const who = scalars.customer || scalars.businessName || scalars.personName || scalars.title;
    if (!who) return fail(400, "customer or title required");
  }
  const patch = { ...scalars };
  if (!exists) {
    patch._new = true;
    patch.customer = patch.customer || patch.businessName || patch.personName || patch.title;
    patch.businessName = patch.businessName || patch.customer;
    patch.personName = patch.personName || patch.customer;
    if (!patch.address && patch.serviceAddress) patch.address = patch.serviceAddress;
    if (!patch.serviceAddress && patch.address) patch.serviceAddress = patch.address;
    patch.paid = patch.paid === true;
    patch.status = blankStatus(now, kind);
  }
  const invoiceLines = cleanLines(doc.invoiceLines || (kind === "invoice" ? doc.lines : null));
  const estimateLines = cleanLines(doc.estimateLines || (kind === "estimate" ? doc.lines : null));
  if (invoiceLines && invoiceLines.length) patch.invoiceLines = invoiceLines;
  if (estimateLines && estimateLines.length) patch.estimateLines = estimateLines;
  const status = cleanStatus(doc.status, now);
  if (status) patch.status = deepMerge(patch.status || prev.status || {}, status);
  if (doc.followUp) patch.followUp = cleanFollowUp(doc.followUp);

  if (kind === "invoice" || patch.invoiceNo || invoiceLines) {
    const assigned = assignNumber("invoice", { ...prev, ...patch }, jobs, overlay, id);
    if (assigned.error && (kind === "invoice" || patch.invoiceNo)) return fail(400, assigned.error);
    if (assigned.value && (kind === "invoice" || !s(prev.invoiceNo, 40))) patch.invoiceNo = assigned.value;
  }
  if (kind === "estimate" || patch.estimateNo || estimateLines) {
    const assigned = assignNumber("estimate", { ...prev, ...patch }, jobs, overlay, id);
    if (assigned.error && (kind === "estimate" || patch.estimateNo)) return fail(400, assigned.error);
    if (assigned.value && (kind === "estimate" || !s(prev.estimateNo, 40))) patch.estimateNo = assigned.value;
  }
  if ((kind === "invoice" || kind === "estimate") && (patch.amount == null || patch.amount === "")) {
    const lines = kind === "estimate" ? patch.estimateLines || prev.estimateLines : patch.invoiceLines || prev.invoiceLines;
    const sum = lineSum(lines);
    if (sum) patch.amount = sum;
  }
  if (kind === "invoice" && (patch.openBalance == null || patch.openBalance === "") && !exists) {
    patch.openBalance = patch.amount ?? "";
  }
  return commitJob({ overlay, prev, id, patch, now, idem, op: "put", extra: { kind, created: !exists } });
}

function planPatch({ overlay, jobs, body, now, idem }) {
  const found = resolveId(overlay, jobs, body);
  if (found.error) return fail(found.error === "not found" ? 404 : 400, found.error);
  if (!found.id) return fail(400, "id required");
  const prev = overlay[found.id] && typeof overlay[found.id] === "object" ? overlay[found.id] : null;
  const base = findJob(jobs, found.id);
  if (!prev && !base) return fail(404, "not found");
  const src = body.patch && typeof body.patch === "object" ? body.patch : body.doc;
  if (!src || typeof src !== "object" || Array.isArray(src)) return fail(400, "patch required");
  if (src.attachments || src.payments) return fail(400, "use attach or payment for files and payments");
  const patch = pickScalars(src);
  const invoiceLines = cleanLines(src.invoiceLines);
  const estimateLines = cleanLines(src.estimateLines);
  if (invoiceLines) patch.invoiceLines = invoiceLines;
  if (estimateLines) patch.estimateLines = estimateLines;
  const status = cleanStatus(src.status, now);
  if (status) patch.status = status;
  if (src.followUp) patch.followUp = cleanFollowUp(src.followUp);
  if (!Object.keys(patch).length) return fail(400, "nothing to change");
  return commitJob({
    overlay,
    prev: prev || {},
    id: found.id,
    patch,
    now,
    idem,
    op: "patch",
    extra: { kind: patch.invoiceNo || invoiceLines ? "invoice" : patch.estimateNo || estimateLines ? "estimate" : "job" },
  });
}

function planStage({ overlay, jobs, body, now, idem }) {
  const found = resolveId(overlay, jobs, body);
  if (found.error) return fail(found.error === "not found" ? 404 : 400, found.error);
  if (!found.id) return fail(400, "id required");
  const stage = s(body.stage, 40);
  if (!STAGES.includes(stage)) return fail(400, "unknown stage");
  const mark = s(body.state || body.s || "done", 20);
  if (mark !== "done" && mark !== "skipped" && mark !== "current" && mark !== "") return fail(400, "bad stage state");
  const date = s(body.date, 10);
  const row = { s: mark };
  if (/^\d{4}-\d{2}-\d{2}$/.test(date)) row.d = date;
  else if (mark === "done" || mark === "current") row.d = nyDate(now);
  const prev = overlay[found.id] && typeof overlay[found.id] === "object" ? overlay[found.id] : {};
  if (!overlay[found.id] && !findJob(jobs, found.id)) return fail(404, "not found");
  return commitJob({
    overlay,
    prev,
    id: found.id,
    patch: { status: { [stage]: row } },
    now,
    idem,
    op: "stage",
    extra: { stage, state: mark },
  });
}

function safeFileKey(name, now) {
  const slug = s(name, 40).replace(/[^A-Za-z0-9._-]/g, "") || "file";
  const rest = (now.toString(36) + "-" + slug).slice(0, 64);
  const key = "bot-" + rest;
  return DOC_KEY_RE.test(key) ? key : "";
}

function planAttach({ overlay, jobs, body, now, idem }) {
  if (jobs == null) return fail(503, "job book unavailable");
  const found = resolveId(overlay, jobs, body);
  if (found.error) return fail(found.error === "not found" ? 404 : 400, found.error);
  if (!found.id) return fail(400, "id required");
  const base = findJob(jobs, found.id);
  const prev = overlay[found.id] && typeof overlay[found.id] === "object" ? overlay[found.id] : {};
  if (!base && !overlay[found.id]) return fail(404, "not found");
  const file = body.file && typeof body.file === "object" ? body.file : body;
  const name = s(file.name || body.name, 120) || "Attachment";
  const mime = s(file.mime || body.mime, 80) || "application/octet-stream";
  const b64 = String(file.b64 || body.b64 || "");
  if (!b64) return fail(400, "file required");
  let bytes;
  try {
    bytes = bytesFromBase64(b64);
  } catch {
    return fail(400, "bad file");
  }
  if (!bytes.length) return fail(400, "empty file");
  if (bytes.length > MAX_FILE) return fail(413, "file too large");
  const key = safeFileKey(name, now);
  if (!key) return fail(400, "bad file name");
  const existing = Array.isArray(prev.attachments)
    ? prev.attachments
    : Array.isArray(base && base.attachments)
      ? base.attachments
      : [];
  const att = {
    id: "att-" + now,
    name,
    url: "/.netlify/functions/docs?key=" + encodeURIComponent(key),
    mime,
    attachToEmail: true,
    addedAt: now,
  };
  return commitJob({
    overlay,
    prev,
    id: found.id,
    patch: { attachments: existing.concat([att]) },
    now,
    idem,
    op: "attach",
    extra: { file: { key, name, bytes: bytes.length } },
    docs: [{ key, bytes, mime, filename: name }],
  });
}

function planPayment({ overlay, jobs, body, now, idem }) {
  if (jobs == null) return fail(503, "job book unavailable");
  const found = resolveId(overlay, jobs, body);
  if (found.error) return fail(found.error === "not found" ? 404 : 400, found.error);
  if (!found.id) return fail(400, "id required");
  const base = findJob(jobs, found.id);
  const prev = overlay[found.id] && typeof overlay[found.id] === "object" ? overlay[found.id] : {};
  if (!base && !overlay[found.id]) return fail(404, "not found");
  const src = body.payment && typeof body.payment === "object" ? body.payment : body;
  const amount = num(src.amount);
  if (!(amount > 0)) return fail(400, "amount required");
  const existing = Array.isArray(prev.payments)
    ? prev.payments
    : Array.isArray(base && base.payments)
      ? base.payments
      : [];
  const row = {
    id: "pay-" + now,
    amount,
    method: s(src.method, 40),
    date: /^\d{4}-\d{2}-\d{2}$/.test(s(src.date, 10)) ? s(src.date, 10) : nyDate(now),
    note: s(src.note, 500),
    ref: s(src.ref, 80),
    addedAt: now,
    source: "bot",
  };
  const patch = { payments: existing.concat([row]) };
  if (src.paid === true) patch.paid = true;
  if (src.openBalance != null && src.openBalance !== "") patch.openBalance = num(src.openBalance);
  return commitJob({
    overlay,
    prev,
    id: found.id,
    patch,
    now,
    idem,
    op: "payment",
    extra: { payment: { id: row.id, amount: row.amount } },
  });
}

function commitJob({ overlay, prev, id, patch, now, idem, op, extra, docs }) {
  const safe = dropEmptyFilledWinsPatch(prev, patch);
  const merged = filledWinsJob(prev, deepMerge(prev, safe));
  merged._savedAt = now;
  if (String(id).startsWith("local-")) merged._new = true;
  const nextOv = { ...overlay, [id]: merged };
  if (idem) nextOv._botIdem = rememberKey(overlay, idem, { id, ts: now, op });
  const job = mergedJob(null, merged, id);
  job.id = id;
  return {
    status: 200,
    write: true,
    ov: nextOv,
    docs: docs || [],
    response: resultOf(job, { op, deduped: false, ts: now, ...extra }),
  };
}

export async function executeBotDoc(body, { stateStore, jobsStore, docsStore, now = Date.now() } = {}) {
  if (!stateStore) {
    return { status: 503, response: { ok: false, error: "store unavailable" } };
  }
  const needJobs = botDocNeedsJobBook(body || {});
  let jobs = null;
  if (needJobs) {
    if (!jobsStore) return { status: 503, response: { ok: false, error: "job book unavailable" } };
    const book = (await jobsStore.get(JOBS_KEY, { type: "json", consistency: "strong" })) || { jobs: [] };
    jobs = Array.isArray(book.jobs) ? book.jobs : [];
  }
  const cur = (await stateStore.get(STATE_KEY, { type: "json", consistency: "strong" })) || { ov: {}, ts: 0 };
  const planned = planBotDoc({ ov: cur.ov || {}, jobs, body: body || {}, now });
  if (!planned.write) return { status: planned.status, response: planned.response };
  if (planned.docs && planned.docs.length) {
    if (!docsStore) return { status: 503, response: { ok: false, error: "file store unavailable" } };
    for (const doc of planned.docs) {
      await docsStore.set(doc.key, doc.bytes, {
        metadata: { mime: doc.mime, bytes: doc.bytes.length, ts: now, filename: doc.filename },
      });
    }
  }
  await rotateJsonBackup(stateStore, STATE_KEY, { ov: planned.ov, ts: now });
  return { status: planned.status, response: planned.response };
}

export function presentedBotKey(headers) {
  const fromHeader = readPresentedAgentKey(headers);
  if (fromHeader != null && String(fromHeader) !== "") return String(fromHeader);
  if (!headers || typeof headers.get !== "function") return null;
  const auth = headers.get("authorization") || "";
  const m = /^Bearer\s+(\S+)$/i.exec(String(auth).trim());
  return m ? m[1] : null;
}

/** Fleet and office write keys may write. A read-only key may only get. No key is refused. */
export function authorizeBotCall(presented, secrets, op) {
  const read = s(op, 20) === "get";
  const kind = classifyPresentedAgentKey(presented, {
    fleet: (secrets && secrets.fleet) || "",
    writeKeys: (secrets && secrets.writeKeys) || [],
    readOnly: (secrets && secrets.readOnly) || [],
    method: read ? "GET" : "POST",
  });
  return kind === "fleet" || kind === "office" ? kind : "";
}
