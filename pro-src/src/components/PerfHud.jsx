// Action + stall monitor. Chrome "Page Unresponsive" = main thread blocked
// for seconds; rAF/paint timings only update AFTER the freeze, so we also
// watch setInterval gaps (the heartbeat is delayed by exactly the stall).
import React, { useEffect, useRef, useState } from "react";
import {
  notePerf,
  subscribePerf,
  loadPerfLog,
  clearPerfLog,
  formatPerfLog,
  getPerfLog,
} from "../lib/perfLog.js";

const ON_KEY = "lepro_perf_hud_on";
const STALL_MS = 700;

function labelFor(e) {
  const t = e.target;
  if (!t || !t.closest) return e.type;
  const testId = t.getAttribute?.("data-testid") || t.closest?.("[data-testid]")?.getAttribute("data-testid");
  const txt = (t.innerText || t.value || t.getAttribute?.("aria-label") || t.getAttribute?.("placeholder") || "")
    .trim()
    .replace(/\s+/g, " ")
    .slice(0, 28);
  const kind = e.type === "input" || e.type === "change" ? "input" : "tap";
  if (testId) return `${kind}:${testId}`;
  if (txt) return `${kind}:"${txt}"`;
  return `${kind}:${(t.tagName || "?").toLowerCase()}`;
}

export default function PerfHud() {
  const [on, setOn] = useState(() => {
    try {
      const v = localStorage.getItem(ON_KEY);
      return v == null ? true : v === "1";
    } catch {
      return true;
    }
  });
  const [rows, setRows] = useState(() => loadPerfLog());
  const [copied, setCopied] = useState(false);
  const pending = useRef(0);
  const rootRef = useRef(null);

  useEffect(() => {
    try {
      localStorage.setItem(ON_KEY, on ? "1" : "0");
    } catch {
      /* ignore */
    }
  }, [on]);

  useEffect(() => {
    const el = rootRef.current;
    if (!el) return undefined;
    const apply = () => {
      const h = Math.ceil(el.getBoundingClientRect().height || 36);
      document.documentElement.style.setProperty("--perf-hud-h", `${h}px`);
    };
    apply();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(apply) : null;
    ro?.observe(el);
    return () => {
      ro?.disconnect();
      document.documentElement.style.setProperty("--perf-hud-h", "0px");
    };
  }, [on, rows.length]);

  useEffect(() => subscribePerf((buf) => setRows(buf.slice())), []);

  useEffect(() => {
    if (!on) return undefined;

    let lastBeat = performance.now();
    const iv = setInterval(() => {
      const now = performance.now();
      const gap = now - lastBeat;
      lastBeat = now;
      if (gap >= STALL_MS) {
        notePerf(gap >= 5000 ? "unresponsive" : "stall", gap, { force: true });
      }
    }, 200);

    let longObs = null;
    try {
      if (typeof PerformanceObserver !== "undefined") {
        longObs = new PerformanceObserver((list) => {
          let max = 0;
          for (const e of list.getEntries()) {
            if (e.duration > max) max = e.duration;
          }
          if (max >= STALL_MS) notePerf("longtask", max);
        });
        longObs.observe({ type: "longtask", buffered: true });
      }
    } catch {
      /* Safari */
    }

    const onInteract = (e) => {
      if (e.target?.closest?.("[data-testid='perf-hud']")) return;
      if (pending.current > 6) return;
      pending.current += 1;
      const t0 = performance.now();
      const label = labelFor(e);
      const beat0 = lastBeat;
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          const paint = Math.round(performance.now() - t0);
          setTimeout(() => {
            const settle = Math.round(performance.now() - t0);
            const blocked = Math.max(0, Math.round(performance.now() - beat0 - 200));
            pending.current = Math.max(0, pending.current - 1);
            notePerf("tap", Math.max(paint, blocked), {
              force: true,
              label,
              paint,
              settle,
            });
          }, 0);
        });
      });
    };

    const opts = { capture: true, passive: true };
    document.addEventListener("pointerdown", onInteract, opts);
    document.addEventListener("input", onInteract, opts);

    return () => {
      clearInterval(iv);
      document.removeEventListener("pointerdown", onInteract, opts);
      document.removeEventListener("input", onInteract, opts);
      try {
        longObs?.disconnect();
      } catch {
        /* ignore */
      }
    };
  }, [on]);

  const latest = rows[0];
  const worst = rows.reduce((m, r) => Math.max(m, r.ms || 0), 0);
  const hot = latest && latest.ms >= 250;
  const dead = worst >= 5000;

  const copyLog = async () => {
    const text = formatPerfLog(getPerfLog());
    try {
      await navigator.clipboard.writeText(text || "(empty)");
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      try {
        window.prompt("Copy perf log", text);
      } catch {
        /* ignore */
      }
    }
  };

  return (
    <div
      ref={rootRef}
      className="sticky top-0 z-[100] w-full border-b border-slate-700 bg-slate-900 text-slate-100"
      data-testid="perf-hud"
      style={{ fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace" }}
    >
      <div className="flex items-center gap-2 px-2 py-1 text-[10px] leading-tight">
        <button
          type="button"
          className="shrink-0 rounded px-1.5 py-0.5 font-bold bg-slate-700 hover:bg-slate-600"
          data-testid="perf-hud-toggle"
          onClick={() => setOn((v) => !v)}
        >
          {on ? "PERF ON" : "PERF OFF"}
        </button>
        {on ? (
          <>
            <span
              className={`shrink-0 font-bold tabular-nums ${
                dead ? "text-rose-300" : hot ? "text-amber-300" : "text-emerald-300"
              }`}
              data-testid="perf-hud-latest"
            >
              {latest ? `${latest.ms}ms ${latest.kind}` : "waiting…"}
            </span>
            {dead ? (
              <span className="shrink-0 text-rose-300 font-bold" data-testid="perf-hud-unresponsive">
                Chrome-unresponsive
              </span>
            ) : null}
            <span className="min-w-0 flex-1 truncate text-slate-300" data-testid="perf-hud-label">
              {latest
                ? `${latest.label || ""} jobs=${latest.jobs || 0} nodes=${latest.nodes || 0}`.trim()
                : "tap / type — stalls log themselves"}
            </span>
            <button
              type="button"
              className="shrink-0 text-slate-300 hover:text-white"
              data-testid="perf-hud-copy"
              onClick={copyLog}
            >
              {copied ? "copied" : "copy"}
            </button>
            <button
              type="button"
              className="shrink-0 text-slate-400 hover:text-white"
              data-testid="perf-hud-clear"
              onClick={() => clearPerfLog()}
            >
              clear
            </button>
          </>
        ) : (
          <span className="text-slate-400">action monitor off</span>
        )}
      </div>
      {on && rows.length ? (
        <div
          className="max-h-16 overflow-y-auto px-2 pb-1 text-[9px] text-slate-400 leading-snug"
          data-testid="perf-hud-history"
        >
          {rows.slice(0, 12).map((r) => (
            <div
              key={r.id}
              className={`tabular-nums ${r.ms >= 5000 ? "text-rose-300" : r.ms >= 700 ? "text-amber-300" : ""}`}
            >
              {r.at} {r.kind} {r.ms}ms{r.label ? ` ${r.label}` : ""}
              {r.paint != null ? ` p${r.paint}` : ""}
              {r.jobs ? ` j${r.jobs}` : ""}
              {r.nodes ? ` n${r.nodes}` : ""}
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}
