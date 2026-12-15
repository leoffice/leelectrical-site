/**
 * Daily Office Report (Option C+) — pure selectors from live jobs + commands + email insights.
 * Sections: Progress · Con Ed/City · Estimates to chase · Unpaid emailed invoices.
 */
import { openBalance, invoiceTotal } from "./customers.js";
import { normalizePayments } from "./payments.js";
import { lastDocSend } from "./docSendStatus.js";
import { daysBetween, localYmd } from "./dateUtils.js";
import { parseAmount, fmt$ } from "./format.js";
import { collectOpenConedCasesFromInsights, findJobForConedCase } from "./conedCaseLink.js";
import { recommendCaseNextSteps } from "./caseNextSteps.js";
import { isOfficeRowHidden } from "./officeReportFeedback.js";

const ESTIMATE_LOOKBACK_DAYS = 45;
const UNPAID_LOOKBACK_DAYS = 90;
const SENT_COOLDOWN_DAYS = 7;

function s(v) {
  return v == null ? "" : String(v).trim();
}

function activeJobs(jobs) {
  return (jobs || []).filter((j) => j && j.id && !j._deleted && !j._archived);
}

function addDaysYmd(ymd, days) {
  const d = new Date(String(ymd) + "T12:00:00");
  d.setDate(d.getDate() + days);
  return localYmd(d);
}

function stageDate(job, stage) {
  return s((job?.status || {})[stage]?.d).slice(0, 10);
}

function ageBadge(days) {
  if (days == null || !Number.isFinite(days)) return "unk";
  if (days <= 7) return "hot";
  if (days <= 14) return "warn";
  if (days <= 30) return "mid";
  return "cold";
}

function paymentRowsForDay(jobs, ymd) {
  const out = [];
  for (const j of jobs) {
    for (const p of normalizePayments(j)) {
      const date = s(p.date).slice(0, 10);
      if (date !== ymd) continue;
      const amt = parseAmount(p.amount);
      if (amt <= 0) continue;
      const id = `pay-${j.id}-${date}-${p.id || p.ref || amt}`;
      out.push({
        id,
        kind: "Payment",
        customer: j.customer || j.businessName || "—",
        detail: `${fmt$(amt) || "$" + amt}${p.method ? " · " + p.method : ""}${p.ref ? " · ref " + p.ref : ""}`,
        date,
        days: 0,
        jobId: j.id,
        amount: amt,
      });
    }
  }
  return out;
}

function emailedRowsForDay(jobs, ymd) {
  const out = [];
  for (const j of jobs) {
    const last = lastDocSend(j, "invoice");
    const date = s(last?.date).slice(0, 10);
    if (date !== ymd) continue;
    const no = s(j.invoiceNo);
    const id = `emailed-${j.id}-${date}-${no || "inv"}`;
    out.push({
      id,
      kind: "Emailed",
      customer: j.customer || j.businessName || "—",
      detail: no ? `Invoice #${no} emailed` : "Invoice emailed",
      date,
      days: 0,
      jobId: j.id,
    });
  }
  return out;
}

function progressWindow(jobs, today) {
  const yesterday = addDaysYmd(today, -1);
  const weekStart = addDaysYmd(today, -6);
  const yPay = paymentRowsForDay(jobs, yesterday);
  const yMail = emailedRowsForDay(jobs, yesterday);
  const wPay = [];
  const wMail = [];
  for (let i = 0; i < 7; i++) {
    const day = addDaysYmd(today, -i);
    for (const r of paymentRowsForDay(jobs, day)) {
      r.days = daysBetween(r.date, today);
      wPay.push(r);
    }
    for (const r of emailedRowsForDay(jobs, day)) {
      r.days = daysBetween(r.date, today);
      wMail.push(r);
    }
  }
  // Dedupe by id (today appears once)
  const dedupe = (rows) => {
    const seen = new Set();
    return rows.filter((r) => {
      if (seen.has(r.id)) return false;
      seen.add(r.id);
      return true;
    });
  };
  return {
    yesterdayYmd: yesterday,
    weekStart,
    yesterday: { payments: yPay, emailed: yMail },
    week: { payments: dedupe(wPay), emailed: dedupe(wMail) },
  };
}

function conedCaseOnJob(job) {
  const c = job?.paperwork?.coned || {};
  return (
    s(c.caseNumber) ||
    s(c.createCase?.execution?.caseNumber) ||
    s(c.meterDeploy?.caseNumber) ||
    ""
  );
}

function pendingConedTodos(job) {
  const todos = job?.paperwork?.coned?.customerTodos || job?.paperwork?.coned?.todos || [];
  if (!Array.isArray(todos)) return [];
  return todos.filter((t) => t && !t.done && !t.completed && s(t.status).toLowerCase() !== "done");
}

function conedCityRows(jobs, emailInsights) {
  const byJob = new Map();

  for (const j of jobs) {
    const mc = conedCaseOnJob(j);
    const todos = pendingConedTodos(j);
    const next = recommendCaseNextSteps(j);
    const dueSteps = (next?.steps || []).filter((st) => st.status === "due" || st.status === "waiting");
    if (!mc && !todos.length && !dueSteps.length) continue;
    const actionParts = [];
    if (mc) actionParts.push(mc);
    for (const t of todos.slice(0, 3)) {
      actionParts.push(s(t.title || t.detail || t.rawName || t.kind) || "To-do");
    }
    for (const st of dueSteps.slice(0, 2)) {
      actionParts.push(s(st.title) || "Next step");
    }
    byJob.set(j.id, {
      id: `coned-${j.id}`,
      customer: j.customer || j.businessName || "—",
      address: s(j.serviceAddress || j.address || ""),
      detail: actionParts.filter(Boolean).join(" · ") || "Open Con Edison / city action",
      jobId: j.id,
      badge: "warn",
    });
  }

  const cases = collectOpenConedCasesFromInsights(emailInsights);
  for (const c of cases) {
    const { job } = findJobForConedCase(jobs, c);
    if (job && byJob.has(job.id)) {
      const row = byJob.get(job.id);
      if (c.caseNumber && !row.detail.includes(c.caseNumber)) {
        row.detail = `${c.caseNumber} · ${row.detail}`;
      }
      continue;
    }
    const id = job ? `coned-${job.id}` : `coned-insight-${c.caseNumber}`;
    if (byJob.has(id)) continue;
    byJob.set(id, {
      id,
      customer: job ? job.customer || job.businessName || "—" : c.address || c.caseNumber || "Con Edison case",
      address: s(job?.serviceAddress || job?.address || c.address || ""),
      detail: [c.caseNumber, c.subject || c.stage].filter(Boolean).join(" · ") || "Open case",
      jobId: job?.id || "",
      badge: "warn",
    });
  }

  return [...byJob.values()];
}

function staleEstimateRows(jobs, today) {
  const out = [];
  for (const j of jobs) {
    if (!j.estimateNo && !(j.estimateLines && j.estimateLines.length)) continue;
    if (j.invoiceNo || j._invoiceConfirmed || j.paid) continue;
    const last = lastDocSend(j, "estimate");
    if (!last) continue;
    const sent = s(last.date).slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(sent)) continue;
    const days = daysBetween(sent, today);
    if (days < SENT_COOLDOWN_DAYS || days > ESTIMATE_LOOKBACK_DAYS) continue;
    out.push({
      id: `est-${j.id}-${j.estimateNo || "x"}`,
      customer: j.customer || j.businessName || "—",
      detail: `Estimate #${j.estimateNo || "—"} · emailed ${sent} · ${days}d ago`,
      amount: invoiceTotal(j) || parseAmount(j.amount),
      days,
      badge: ageBadge(days),
      jobId: j.id,
      doc: "estimate",
    });
  }
  out.sort((a, b) => (a.days || 0) - (b.days || 0));
  return out;
}

function unpaidEmailedRows(jobs, today) {
  const out = [];
  for (const j of jobs) {
    if (j.paid) continue;
    const bal = openBalance(j);
    if (bal <= 0) continue;
    if (!j.invoiceNo && !j._invoiceConfirmed) continue;
    const last = lastDocSend(j, "invoice");
    if (!last) continue;
    const sent = s(last.date).slice(0, 10);
    const invDate = sent || stageDate(j, "Invoiced") || stageDate(j, "Accepted");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(invDate)) continue;
    const days = daysBetween(invDate, today);
    if (days > UNPAID_LOOKBACK_DAYS) continue;
    out.push({
      id: `inv-${j.id}-${j.invoiceNo || "x"}`,
      customer: j.customer || j.businessName || "—",
      detail: `Invoice #${j.invoiceNo || "—"} · ${fmt$(bal) || "$" + bal} open · ${days}d`,
      amount: bal,
      days,
      badge: ageBadge(days),
      jobId: j.id,
      doc: "invoice",
    });
  }
  out.sort((a, b) => (a.days || 0) - (b.days || 0));
  return out;
}

function filterVisible(rows, now, feedbackMap) {
  return (rows || []).filter((r) => r && !isOfficeRowHidden(r.id, now, feedbackMap));
}

/**
 * Build the daily office report model.
 * @param {object[]} jobs
 * @param {object[]} [commands]
 * @param {object[]} [emailInsights]
 * @param {{ today?: string, now?: Date, feedbackMap?: Record<string, object> }} [opts]
 */
export function buildOfficeReport(jobs, commands = [], emailInsights = [], opts = {}) {
  const today = opts.today || localYmd();
  const now = opts.now || new Date();
  const feedbackMap = opts.feedbackMap;
  const list = activeJobs(jobs);
  const progress = progressWindow(list, today);
  const coned = conedCityRows(list, emailInsights);
  const estimates = staleEstimateRows(list, today);
  const unpaid = unpaidEmailedRows(list, today);
  const unpaid30 = unpaid.filter((r) => (r.days || 0) <= 30);
  const unpaidSum = unpaid.reduce((n, r) => n + (r.amount || 0), 0);

  const progressRows = [
    ...progress.yesterday.payments.map((r) => ({ ...r, section: "yesterday" })),
    ...progress.yesterday.emailed.map((r) => ({ ...r, section: "yesterday" })),
    ...progress.week.payments.map((r) => ({ ...r, section: "week" })),
    ...progress.week.emailed.map((r) => ({ ...r, section: "week" })),
  ];

  const accomplished = [
    {
      label: `${progress.week.payments.length} payment${progress.week.payments.length === 1 ? "" : "s"} recorded`,
      detail: "Past 7 days",
    },
    {
      label: `${progress.week.emailed.length} invoice${progress.week.emailed.length === 1 ? "" : "s"} emailed`,
      detail: "Past 7 days",
    },
    { label: `${coned.length} Con Edison / city open`, detail: "Needs follow-through" },
    { label: `${estimates.length} estimate${estimates.length === 1 ? "" : "s"} waiting follow-up`, detail: `≤${ESTIMATE_LOOKBACK_DAYS}d` },
    { label: `${unpaid.length} unpaid emailed invoice${unpaid.length === 1 ? "" : "s"}`, detail: `${fmt$(unpaidSum) || "$0"} open ≤${UNPAID_LOOKBACK_DAYS}d` },
  ];

  return {
    asOf: today,
    yesterday: progress.yesterdayYmd,
    kpis: {
      coned: coned.length,
      estimates: estimates.length,
      unpaid30: unpaid30.length,
      unpaidSum90: unpaidSum,
    },
    progress: {
      ...progress,
      rows: progressRows,
      accomplished,
    },
    coned: filterVisible(coned, now, feedbackMap),
    estimates: filterVisible(estimates, now, feedbackMap),
    unpaid: filterVisible(unpaid, now, feedbackMap),
    // Raw counts before feedback filter (for KPI strip)
    raw: {
      conedCount: coned.length,
      estimateCount: estimates.length,
      unpaid30Count: unpaid30.length,
      unpaidSum90: unpaidSum,
    },
  };
}

export const OFFICE_REPORT_CONSTANTS = {
  ESTIMATE_LOOKBACK_DAYS,
  UNPAID_LOOKBACK_DAYS,
  SENT_COOLDOWN_DAYS,
};
