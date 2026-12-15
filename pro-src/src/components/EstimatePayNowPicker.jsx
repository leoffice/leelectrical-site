// Send-time chooser: each estimate line is 50% (deposit) or 100% (pay now).
// Filing fee uses the same control. If the estimate has no filing-fee line, add one.
// Levi 2026-11-20.
import React from "react";
import { parseAmount, fmt$ } from "../lib/format.js";
import {
  USUAL_FILING_FEE,
  hasFilingFeeLine,
  isFilingFeeLine,
  linePayAmount,
  linePayLabel,
} from "../lib/estimateDeposit.js";

function PctToggle({ value, onChange, testId }) {
  return (
    <div className="flex shrink-0 rounded-lg border border-slate-200 overflow-hidden" data-testid={testId}>
      {[50, 100].map((n) => (
        <button
          key={n}
          type="button"
          className={
            "px-2 py-1.5 text-[11px] font-extrabold " +
            (value === n ? "bg-brand text-white" : "bg-white text-slate-600")
          }
          onClick={() => onChange(n)}
          aria-pressed={value === n}
          data-testid={testId + "-" + n}
        >
          {n}%
        </button>
      ))}
    </div>
  );
}

export default function EstimatePayNowPicker({ lines, pcts, onPct, filingFee, onFilingFee }) {
  const named = lines || [];
  const fee = filingFee || { mode: "off", amount: "" };
  const showAdd = !hasFilingFeeLine(named);
  return (
    <div
      className="rounded-xl border border-slate-200 bg-white px-3 py-2.5 mb-3"
      data-testid="estimate-pay-now-picker"
    >
      <p className="text-[11px] font-bold uppercase tracking-wide text-slate-400 mb-1">
        Pay now
      </p>
      <p className="text-[11px] text-slate-500 mb-2">
        Choose 100% for a line (same as items you bill in full, not 50%). Filing fee included.
      </p>
      {named.length ? (
        named.map((ln, i) => (
          <div
            key={ln._rowId || i}
            className="flex items-center gap-2 py-1.5 border-b border-slate-100"
            data-testid={"estimate-pay-line-" + (i + 1)}
          >
            <div className="flex-1 min-w-0">
              <span className="block text-sm font-semibold text-slate-800 truncate">
                {linePayLabel(ln)}
              </span>
              <span className="block text-[11px] text-slate-500 tabular-nums">
                {linePayAmount(ln)}
                {isFilingFeeLine(ln) ? " · filing fee" : ""}
              </span>
            </div>
            <PctToggle
              value={pcts[i] === 100 ? 100 : 50}
              onChange={(n) => onPct(i, n)}
              testId={"estimate-pay-pct-" + (i + 1)}
            />
          </div>
        ))
      ) : (
        <p className="text-xs text-slate-500 mb-2">No line items yet.</p>
      )}
      {showAdd ? (
        <div className="pt-2" data-testid="estimate-filing-fee-add">
          <div className="flex items-center gap-2">
            <div className="flex-1 min-w-0">
              <span className="block text-sm font-semibold text-slate-800">Filing fee</span>
              <span className="block text-[11px] text-slate-500">Not on this estimate yet</span>
            </div>
            <div className="flex shrink-0 rounded-lg border border-slate-200 overflow-hidden">
              {["off", "50", "100"].map((m) => (
                <button
                  key={m}
                  type="button"
                  className={
                    "px-2 py-1.5 text-[11px] font-extrabold " +
                    (fee.mode === m ? "bg-brand text-white" : "bg-white text-slate-600")
                  }
                  onClick={() => onFilingFee({ ...fee, mode: m })}
                  data-testid={"estimate-filing-fee-" + m}
                >
                  {m === "off" ? "Off" : m + "%"}
                </button>
              ))}
            </div>
          </div>
          {fee.mode === "50" || fee.mode === "100" ? (
            <div className="mt-2 flex items-center gap-2">
              <input
                className="input !py-1.5 text-sm"
                inputMode="decimal"
                placeholder={"Amount, usual " + fmt$(USUAL_FILING_FEE)}
                value={fee.amount}
                onChange={(e) => onFilingFee({ ...fee, amount: e.target.value })}
                aria-label="Filing fee amount"
                data-testid="estimate-filing-fee-amount"
              />
              <button
                type="button"
                className="btn !py-1.5 text-xs shrink-0"
                onClick={() => onFilingFee({ ...fee, amount: String(USUAL_FILING_FEE) })}
                data-testid="estimate-filing-fee-usual"
              >
                {fmt$(USUAL_FILING_FEE)}
              </button>
            </div>
          ) : null}
          {fee.mode !== "off" && !(parseAmount(fee.amount) > 0) ? (
            <p className="text-[11px] text-amber-800 mt-1" data-testid="estimate-filing-fee-need-amount">
              Enter the filing fee amount to include it.
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
