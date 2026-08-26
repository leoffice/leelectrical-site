// Balance due (prominent) + invoiced / paid sub-line (small gray).
import React from "react";
import {
  amountPaid,
  fmtAmountDue,
  invoiceTotal,
  isDepositDrawSettled,
  isJobFullyPaid,
  openBalance,
  paidPct,
  unbilledContractAmount,
} from "../lib/customers.js";
import { fmt$ } from "../lib/format.js";

const SIZE = {
  sm: { main: "font-bold text-sm text-slate-900 lg:text-base", sub: "text-[8px]" },
  md: { main: "font-semibold text-sm text-slate-900", sub: "text-[9px]" },
  lg: { main: "font-bold text-base text-slate-900 lg:text-lg", sub: "text-[9px] lg:text-[10px]" },
};

export function AmountSubline({ job, className = "", notBilledOnly = false }) {
  const total = invoiceTotal(job);
  if (!total) return null;
  const depositSettled = isDepositDrawSettled(job);
  const unbilled = depositSettled ? unbilledContractAmount(job) : 0;
  // Remaining contract in gray only — never "not billed yet" (Levi 2026-08-26).
  const notBilledLine =
    depositSettled && unbilled > 0.01 ? (
      <div className={`text-slate-400 leading-tight mt-0.5 ${className}`}>{fmt$(unbilled)}</div>
    ) : null;
  if (notBilledOnly) return notBilledLine;
  const paid = amountPaid(job);
  const pct = paidPct(job);
  const fullyPaid = isJobFullyPaid(job);
  if (fullyPaid) {
    return (
      <>
        <div className={`text-slate-400 leading-tight mt-0.5 ${className}`}>{fmt$(total)} invoiced</div>
        {notBilledLine}
      </>
    );
  }
  const paidPart = paid > 0 ? ` · ${fmt$(paid)} paid (${pct}%)` : "";
  return (
    <div className={`text-slate-400 leading-tight mt-0.5 ${className}`}>
      {fmt$(total)} invoiced{paidPart}
    </div>
  );
}

export function CustomerAmountSubline({ invoiced, paid, openInvoices, className = "" }) {
  if (!invoiced) return null;
  const pct = invoiced > 0 ? Math.min(100, Math.round((paid / invoiced) * 100)) : 0;
  const invLabel = openInvoices === 1 ? "1 open invoice" : openInvoices + " open invoices";
  const paidPart = paid > 0 ? ` · ${fmt$(paid)} paid (${pct}%)` : "";
  return (
    <div className={`text-slate-400 leading-tight mt-0.5 ${className}`}>
      {fmt$(invoiced)} invoiced{paidPart}
      {openInvoices > 0 ? ` · ${invLabel}` : ""}
    </div>
  );
}

export default function AmountDisplay({ job, size = "md", showSub = true, highlightDue = false, label = "" }) {
  const s = SIZE[size] || SIZE.md;
  const main = fmtAmountDue(job) || "—";
  const due = job ? openBalance(job) : 0;
  const showDueStack = highlightDue && label;
  const showDueRing = showDueStack && job && !isJobFullyPaid(job) && due > 0.01;
  const hideSub = showDueStack;
  const depositSettled = job ? isDepositDrawSettled(job) : false;
  return (
    <div
      className={`text-right shrink-0 ${showDueStack ? "max-w-[42%] sm:max-w-[38%] lg:max-w-none" : "max-w-[46%] lg:max-w-none"}`}
      data-testid="amount-display"
    >
      {showDueStack ? (
        <div
          className={`inline-flex flex-col items-end rounded-2xl border px-2.5 py-1.5 leading-tight ${
            showDueRing ? "border-slate-200 bg-slate-100/90" : "border-slate-200 bg-slate-50"
          }`}
        >
          <div className="text-[9px] font-bold text-slate-500 uppercase tracking-wide whitespace-nowrap">{label}</div>
          <div className={`${s.main} tabular-nums mt-0.5`}>{main}</div>
          {showSub && !hideSub && job ? <AmountSubline job={job} className={`${s.sub} leading-snug`} /> : null}
          {showSub && hideSub && depositSettled ? (
            <AmountSubline job={job} notBilledOnly className={`${s.sub} leading-snug`} />
          ) : null}
        </div>
      ) : (
        <>
          {label ? (
            <div className="text-[10px] font-bold text-slate-400 uppercase tracking-wider leading-none mb-0.5 whitespace-nowrap">
              {label}
            </div>
          ) : null}
          <div className={`${s.main} tabular-nums`}>{main}</div>
          {showSub && job ? <AmountSubline job={job} className={`${s.sub} leading-snug`} /> : null}
        </>
      )}
    </div>
  );
}