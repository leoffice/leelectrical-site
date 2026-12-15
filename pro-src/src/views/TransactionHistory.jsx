// Company-wide transaction history (all customers / jobs).
// Levi 2026-08-04: left-nav History — not buried under one customer.
// Levi 2026-10-09: sort by the real transaction day, not QBO input; Outside tab
// for customer opens/pays and calendar moves.
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useStoreData } from "../state/store.jsx";
import CustomerTransactionHistory from "../components/CustomerTransactionHistory.jsx";
import SolaProcessorHistory from "../components/SolaProcessorHistory.jsx";
import { PaymentHistorySheet } from "../components/JobSheets.jsx";
import { jobTxnRecency } from "../lib/customerTransactions.js";
import { buildOutsideMovements } from "../lib/outsideMovements.js";
import { stashCalendarPick } from "../lib/calendarNavigate.js";
import { functionsBase } from "../lib/functionsBase.js";

const HISTORY_JOB_SEED = 150;
const HISTORY_PAGE = 48;

function seedJobsByTxn(list) {
  const jobs = Array.isArray(list) ? list : [];
  const pin = (j) =>
    j &&
    (j._fromPdfImport || j._new || j._estimateConfirmed) &&
    String(j.estimateNo || j.invoiceNo || "").trim();
  if (jobs.length <= HISTORY_JOB_SEED) return jobs;
  const ranked = jobs.map((j, i) => ({ i, r: jobTxnRecency(j) }));
  ranked.sort((a, b) => b.r - a.r);
  const picked = ranked.slice(0, HISTORY_JOB_SEED).map((x) => jobs[x.i]);
  const seen = new Set(picked.map((j) => String(j?.id || "")));
  for (const j of jobs) {
    if (!pin(j) || seen.has(String(j.id || ""))) continue;
    picked.unshift(j);
    seen.add(String(j.id || ""));
  }
  return picked;
}

async function fetchOutsideViews() {
  const urls = [
    functionsBase() + "/pay-link?op=outside&cb=" + Date.now(),
    "/app/pro/assets/le-outside-feed.json?cb=" + Date.now(),
  ];
  for (const url of urls) {
    try {
      const res = await fetch(url, { cache: "no-store" });
      const data = await res.json().catch(() => ({}));
      if (Array.isArray(data.entries)) return data.entries;
      if (Array.isArray(data.views)) return data.views;
    } catch {
      /* try the next feed */
    }
  }
  return [];
}

function OutsideRow({ row, onOpen }) {
  return (
    <button
      type="button"
      className="w-full text-left rounded-xl border border-slate-100 bg-white overflow-hidden flex items-stretch active:bg-slate-50"
      data-testid={"hist-outside-row-" + row.kind}
      onClick={() => onOpen(row)}
    >
      <span
        className={
          "w-1.5 shrink-0 self-stretch " +
          (row.kind === "pay"
            ? "bg-emerald-400"
            : row.kind === "view"
              ? "bg-sky-400"
              : "bg-violet-400")
        }
        aria-hidden
      />
      <div className="flex-1 min-w-0 px-3 py-2">
        <div className="flex items-center gap-1.5 flex-wrap">
          <span
            className={
              "inline-flex items-center rounded-md px-1.5 py-0.5 text-[10px] font-extrabold " +
              (row.statusCls || "bg-slate-100 text-slate-700")
            }
          >
            {row.statusText || row.kind}
          </span>
          {row.whenLabel ? (
            <span className="text-[11px] font-bold text-slate-500 tabular-nums">{row.whenLabel}</span>
          ) : null}
          {row.docNo ? (
            <span className="text-[11px] font-semibold text-slate-600 tabular-nums">#{row.docNo}</span>
          ) : null}
        </div>
        <p className="text-sm font-semibold text-slate-900 truncate mt-0.5 leading-snug">{row.story}</p>
        {row.address ? (
          <p className="text-[11px] text-slate-500 truncate mt-0.5">{row.address}</p>
        ) : null}
      </div>
      {row.amountLabel ? (
        <div className="shrink-0 self-center pr-3 text-sm font-extrabold text-emerald-700 tabular-nums">
          {row.amountLabel}
        </div>
      ) : null}
    </button>
  );
}

export default function TransactionHistory() {
  const { jobs, events } = useStoreData();
  const nav = useNavigate();
  const [paySheet, setPaySheet] = useState(null);
  const [tab, setTab] = useState("books");
  const [views, setViews] = useState([]);

  const allJobs = useMemo(() => seedJobsByTxn(jobs), [jobs]);

  useEffect(() => {
    let alive = true;
    fetchOutsideViews().then((list) => {
      if (alive) setViews(list);
    });
    return () => {
      alive = false;
    };
  }, []);

  const openTxnRow = useCallback(
    (row) => {
      if (!row) return;
      if (row.kind === "calendar_new" || row.kind === "calendar_change") {
        stashCalendarPick({
          eventId: row.eventId || "",
          focusDate: String(row.sortDate || "").slice(0, 10),
        });
        nav("/today");
        return;
      }
      if ((row.kind === "payment" || row.kind === "pay") && row.jobId) {
        setPaySheet({
          jobId: row.jobId,
          payId: row.payment?.id || "",
        });
        return;
      }
      if (row.jobId) {
        const inv = row.docNo ? "&hlInv=" + encodeURIComponent(String(row.docNo)) : "";
        nav("/job/" + row.jobId + "?fold=1&focus=job" + inv);
      }
    },
    [nav]
  );

  const payJob = useMemo(() => {
    if (!paySheet?.jobId) return null;
    const list = Array.isArray(jobs) ? jobs : [];
    return list.find((j) => String(j.id) === String(paySheet.jobId)) || null;
  }, [jobs, paySheet]);

  const outsideRows = useMemo(
    () =>
      buildOutsideMovements({
        jobs: Array.isArray(jobs) ? jobs : [],
        events: Array.isArray(events) ? events : [],
        views,
      }).slice(0, HISTORY_PAGE * 4),
    [jobs, events, views]
  );

  return (
    <div className="space-y-3" data-testid="company-txn-history-page">
      <div>
        <h1 className="text-xl font-extrabold text-slate-900 tracking-tight">History</h1>
        <p className="text-sm text-slate-500 font-semibold mt-0.5 leading-snug">
          {tab === "outside"
            ? "Customer opens, pays, and calendar moves from outside the office. Tap a row to open the invoice or job."
            : "Actual invoice, estimate, and payment dates — not when it was typed into QuickBooks."}
        </p>
      </div>
      <div className="flex flex-wrap gap-1.5" data-testid="hist-page-tabs">
        <button
          type="button"
          className={
            "rounded-lg border px-3 py-1.5 text-[12px] font-extrabold " +
            (tab === "books"
              ? "bg-slate-800 text-white border-slate-800"
              : "bg-white text-slate-600 border-slate-200")
          }
          data-testid="hist-tab-books"
          onClick={() => setTab("books")}
        >
          Transactions
        </button>
        <button
          type="button"
          className={
            "rounded-lg border px-3 py-1.5 text-[12px] font-extrabold " +
            (tab === "outside"
              ? "bg-slate-800 text-white border-slate-800"
              : "bg-white text-slate-600 border-slate-200")
          }
          data-testid="hist-tab-outside"
          onClick={() => setTab("outside")}
        >
          Outside
        </button>
      </div>
      {tab === "books" ? (
        <>
          <SolaProcessorHistory jobs={allJobs} />
          <CustomerTransactionHistory
            jobs={allJobs}
            fromCust=""
            onOpenRow={openTxnRow}
            defaultFilter="all"
            hideLegacyWebDefault
          />
        </>
      ) : (
        <div className="card px-3 py-2.5 space-y-2" data-testid="hist-outside-panel">
          <p className="text-[11px] font-extrabold text-slate-500 uppercase tracking-wider">
            Outside the office
          </p>
          {outsideRows.length === 0 ? (
            <p className="text-xs text-slate-400 text-center py-3" data-testid="hist-outside-empty">
              No customer opens, outside payments, or calendar moves yet.
            </p>
          ) : (
            <div className="space-y-1.5" data-testid="hist-outside-list">
              {outsideRows.map((row) => (
                <OutsideRow key={row.id} row={row} onOpen={openTxnRow} />
              ))}
            </div>
          )}
        </div>
      )}
      {paySheet && payJob ? (
        <PaymentHistorySheet
          job={payJob}
          initialEditId={paySheet.payId || null}
          onClose={() => setPaySheet(null)}
        />
      ) : null}
    </div>
  );
}
