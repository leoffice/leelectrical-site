// Daily Office Report — Option C+ in LE Pro.
// Collapsible sections, per-row feedback (3d / 7d / ignore / done), Open → job.
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useStoreData } from "../state/store.jsx";
import { buildOfficeReport } from "../lib/officeReport.js";
import {
  snoozeOfficeRow,
  ignoreOfficeRow,
  doneOfficeRow,
  isOfficeRowHidden,
  hydrateOfficeFeedbackFromCloud,
} from "../lib/officeReportFeedback.js";
import { fmt$ } from "../lib/format.js";

function ageClass(badge) {
  if (badge === "hot") return "bg-red-50 text-red-700";
  if (badge === "warn") return "bg-orange-50 text-orange-700";
  if (badge === "mid") return "bg-amber-50 text-amber-800";
  if (badge === "cold") return "bg-slate-100 text-slate-600";
  return "bg-slate-50 text-slate-500";
}

function Collapsible({ title, count, defaultOpen = true, children, testId }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <section className="card overflow-hidden" data-testid={testId}>
      <button
        type="button"
        className="w-full flex items-center gap-2 px-3 py-3 lg:px-4 text-left"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
      >
        <span className="flex-1 text-sm font-extrabold text-brand">{title}</span>
        {count != null ? (
          <span className="text-[11px] font-extrabold px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700">
            {count}
          </span>
        ) : null}
        <span className="text-slate-400 text-xs">{open ? "▾" : "▸"}</span>
      </button>
      {open ? <div className="border-t border-slate-100 px-3 pb-3 lg:px-4 space-y-2">{children}</div> : null}
    </section>
  );
}

function FeedbackChips({ rowId, onChange }) {
  return (
    <div className="flex flex-wrap gap-1 mt-1.5" data-testid={`office-fb-${rowId}`}>
      <button
        type="button"
        className="text-[10px] font-bold px-2 py-0.5 rounded-full border border-slate-200 bg-slate-50 text-slate-600 active:opacity-80"
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          snoozeOfficeRow(rowId, 3);
          onChange();
        }}
        title="Remind in 3 days"
      >
        ⏰ 3d
      </button>
      <button
        type="button"
        className="text-[10px] font-bold px-2 py-0.5 rounded-full border border-slate-200 bg-slate-50 text-slate-600 active:opacity-80"
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          snoozeOfficeRow(rowId, 7);
          onChange();
        }}
        title="Remind in a week"
      >
        ⏰ 7d
      </button>
      <button
        type="button"
        className="text-[10px] font-bold px-2 py-0.5 rounded-full border border-slate-200 bg-slate-50 text-slate-500 active:opacity-80"
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          ignoreOfficeRow(rowId);
          onChange();
        }}
        title="Don't remind"
      >
        🙈 Ignore
      </button>
      <button
        type="button"
        className="text-[10px] font-bold px-2 py-0.5 rounded-full border border-emerald-200 bg-emerald-50 text-emerald-700 active:opacity-80"
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          doneOfficeRow(rowId);
          onChange();
        }}
        title="Handled"
      >
        ✓ Done
      </button>
    </div>
  );
}

function RowCard({ row, onChange, meta }) {
  const to = row.jobId ? `/job/${encodeURIComponent(row.jobId)}` : "";
  const body = (
    <div className="card px-3 py-2.5 lg:px-4 lg:py-3 block">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <div className="text-sm font-semibold text-slate-900 leading-snug line-clamp-2">
            {row.kind ? <span className="text-brand font-extrabold mr-1">{row.kind}</span> : null}
            {row.customer}
          </div>
          {row.address ? <div className="text-[11px] text-slate-500 mt-0.5 line-clamp-1">{row.address}</div> : null}
          <div className="text-[11px] text-slate-600 mt-0.5">{row.detail}</div>
          {meta ? <div className="text-[10px] text-slate-400 mt-0.5">{meta}</div> : null}
          <FeedbackChips rowId={row.id} onChange={onChange} />
        </div>
        <div className="shrink-0 flex flex-col items-end gap-1">
          {row.badge ? (
            <span className={`text-[10px] font-extrabold px-1.5 py-0.5 rounded ${ageClass(row.badge)}`}>
              {row.days != null ? `${row.days}d` : "·"}
            </span>
          ) : null}
          {to ? <span className="text-[11px] font-bold text-brand">Open</span> : null}
        </div>
      </div>
    </div>
  );
  if (!to) return body;
  return (
    <Link to={to} className="block active:opacity-90">
      {body}
    </Link>
  );
}

export default function OfficeReport() {
  const { jobs, commands, emailInsights } = useStoreData();
  const [tick, setTick] = useState(0);
  const refresh = useCallback(() => setTick((n) => n + 1), []);

  useEffect(() => {
    let cancelled = false;
    hydrateOfficeFeedbackFromCloud().then(() => {
      if (!cancelled) refresh();
    });
    return () => {
      cancelled = true;
    };
  }, [refresh]);

  const report = useMemo(
    () => buildOfficeReport(jobs, commands, emailInsights),
    // tick forces re-read after feedback changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [jobs, commands, emailInsights, tick]
  );

  const progressYesterday = useMemo(
    () => ({
      payments: report.progress.yesterday.payments.filter((r) => !isOfficeRowHidden(r.id)),
      emailed: report.progress.yesterday.emailed.filter((r) => !isOfficeRowHidden(r.id)),
    }),
    [report.progress.yesterday, tick]
  );

  const progressWeek = useMemo(
    () => ({
      payments: report.progress.week.payments.filter((r) => !isOfficeRowHidden(r.id)),
      emailed: report.progress.week.emailed.filter((r) => !isOfficeRowHidden(r.id)),
    }),
    [report.progress.week, tick]
  );

  const kpi = report.raw || report.kpis;

  return (
    <div className="space-y-3" data-testid="office-report">
      <div className="px-1">
        <h1 className="text-base font-extrabold text-brand">Daily Office Report</h1>
        <p className="text-[11px] text-slate-500 mt-0.5">
          Option C+ · {report.asOf} · snooze / ignore / done sync to the morning list
        </p>
      </div>

      <div className="grid grid-cols-2 gap-2 lg:grid-cols-4" data-testid="office-kpis">
        {[
          [kpi.conedCount ?? kpi.coned, "Con Ed / city"],
          [kpi.estimateCount ?? kpi.estimates, "Estimates to chase"],
          [kpi.unpaid30Count ?? kpi.unpaid30, "Unpaid emailed ≤30d"],
          [fmt$(kpi.unpaidSum90) || "$0", "Open emailed ≤90d"],
        ].map(([n, label]) => (
          <div key={label} className="card px-3 py-2.5">
            <div className="text-lg font-extrabold text-slate-900 tabular-nums">{n}</div>
            <div className="text-[10px] text-slate-500 font-semibold">{label}</div>
          </div>
        ))}
      </div>

      <p className="text-[11px] text-slate-500 px-1">
        Per row: <b>⏰ 3d / 7d</b> snooze · <b>🙈 Ignore</b> · <b>✓ Done</b>. Tap Open for the job.
      </p>

      <Collapsible
        title="📈 Progress · yesterday & this week"
        count={`${progressYesterday.payments.length + progressYesterday.emailed.length} yesterday · ${progressWeek.payments.length} pay / ${progressWeek.emailed.length} emailed`}
        defaultOpen
        testId="office-sec-progress"
      >
        <div className="text-[11px] font-extrabold text-brand mt-2 mb-1">Yesterday ({report.yesterday})</div>
        {!progressYesterday.payments.length && !progressYesterday.emailed.length ? (
          <div className="text-xs text-slate-400 py-2">No payments or emails stamped yesterday.</div>
        ) : (
          <div className="space-y-2">
            {[...progressYesterday.payments, ...progressYesterday.emailed].map((r) => (
              <RowCard key={r.id} row={r} onChange={refresh} meta={r.date} />
            ))}
          </div>
        )}
        <div className="text-[11px] font-extrabold text-brand mt-3 mb-1">Past 7 days</div>
        {!progressWeek.payments.length && !progressWeek.emailed.length ? (
          <div className="text-xs text-slate-400 py-2">Nothing logged this week yet.</div>
        ) : (
          <div className="space-y-2">
            {[...progressWeek.payments, ...progressWeek.emailed].map((r) => (
              <RowCard key={r.id} row={r} onChange={refresh} meta={`${r.date} · ${r.days}d ago`} />
            ))}
          </div>
        )}
        <div className="text-[11px] text-slate-500 mt-3 space-y-0.5">
          {(report.progress.accomplished || []).map((a) => (
            <div key={a.label}>
              <b className="text-slate-700">{a.label}</b>
              {a.detail ? <span> · {a.detail}</span> : null}
            </div>
          ))}
        </div>
      </Collapsible>

      <Collapsible
        title="⚡ Con Edison + City"
        count={report.coned.length}
        defaultOpen={report.coned.length > 0}
        testId="office-sec-coned"
      >
        {!report.coned.length ? (
          <div className="text-xs text-slate-400 py-2">No open Con Edison / city actions.</div>
        ) : (
          report.coned.map((r) => <RowCard key={r.id} row={r} onChange={refresh} />)
        )}
      </Collapsible>

      <Collapsible
        title="📝 Estimates to follow up"
        count={report.estimates.length}
        defaultOpen={report.estimates.length > 0}
        testId="office-sec-estimates"
      >
        {!report.estimates.length ? (
          <div className="text-xs text-slate-400 py-2">No emailed estimates waiting a chase.</div>
        ) : (
          report.estimates.map((r) => <RowCard key={r.id} row={r} onChange={refresh} />)
        )}
      </Collapsible>

      <Collapsible
        title="💵 Unpaid emailed invoices"
        count={report.unpaid.length}
        defaultOpen
        testId="office-sec-unpaid"
      >
        {!report.unpaid.length ? (
          <div className="text-xs text-slate-400 py-2">No unpaid emailed invoices in the lookback window.</div>
        ) : (
          report.unpaid.map((r) => <RowCard key={r.id} row={r} onChange={refresh} />)
        )}
      </Collapsible>
    </div>
  );
}
