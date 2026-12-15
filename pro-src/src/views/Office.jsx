// Office — Helen / Bland call logs for 920 and 320 (transcript + audio).
import React, { useEffect, useMemo, useState } from "react";

const HOOK = "https://le-helen-hook.office-108.workers.dev";
const KEY = "le-helen-7391";
const LINES = [
  { id: "9208161747", label: "920" },
  { id: "3203857608", label: "320" },
];

function fmtWhen(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleString("en-US", {
    timeZone: "America/New_York",
    hour: "numeric",
    minute: "2-digit",
    month: "short",
    day: "numeric",
  });
}

function fmtDur(n) {
  const mins = Number(n) || 0;
  if (mins <= 0) return "";
  if (mins < 2) return `${Math.round(mins * 60)}s`;
  return `${mins.toFixed(1)} min`;
}

export default function Office() {
  const [line, setLine] = useState(LINES[0].id);
  const [calls, setCalls] = useState([]);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [openId, setOpenId] = useState("");
  const [detail, setDetail] = useState({});

  const load = async (which) => {
    setBusy(true);
    setErr("");
    try {
      const r = await fetch(`${HOOK}/office/calls?k=${encodeURIComponent(KEY)}&line=${which}`);
      const d = await r.json().catch(() => ({}));
      if (!r.ok || d.ok === false) throw new Error(d.error || "load_failed");
      setCalls(Array.isArray(d.calls) ? d.calls : []);
    } catch (e) {
      setErr(String(e.message || e));
      setCalls([]);
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    load(line);
    const t = setInterval(() => load(line), 15000);
    return () => clearInterval(t);
  }, [line]);

  useEffect(() => {
    if (!openId) return;
    let stop = false;
    (async () => {
      try {
        const r = await fetch(`${HOOK}/office/call?k=${encodeURIComponent(KEY)}&id=${encodeURIComponent(openId)}`);
        const d = await r.json().catch(() => ({}));
        if (stop || !d || d.ok === false) return;
        setDetail((prev) => ({
          ...prev,
          [openId]: {
            transcript: d.transcript || "",
            recordingUrl: d.recordingUrl || "",
          },
        }));
      } catch {
        /* keep list summary */
      }
    })();
    return () => {
      stop = true;
    };
  }, [openId]);

  const rows = useMemo(() => calls, [calls]);

  return (
    <div className="p-4 max-w-3xl mx-auto" data-testid="office-helen-page">
      <h1 className="font-extrabold text-lg text-slate-900 flex items-center gap-2">
        <span aria-hidden>📞</span> Office
      </h1>
      <p className="text-xs text-slate-500 mt-1">
        Helen call logs — pick 920 or 320. Transcript and audio. Refreshes on its own.
      </p>
      <div className="mt-3 flex gap-2">
        {LINES.map((l) => (
          <button
            key={l.id}
            type="button"
            className={
              "px-3 py-1.5 rounded-full text-sm font-bold border " +
              (line === l.id ? "bg-brand text-white border-brand" : "bg-white text-slate-700 border-slate-200")
            }
            onClick={() => {
              setLine(l.id);
              setOpenId("");
            }}
            data-testid={"office-line-" + l.label}
          >
            {l.label}
          </button>
        ))}
        <button type="button" className="ml-auto text-xs font-semibold text-brand" onClick={() => load(line)} disabled={busy}>
          {busy ? "Loading…" : "Refresh"}
        </button>
      </div>
      {err ? <div className="mt-3 text-sm text-red-600">{err}</div> : null}
      <div className="mt-3 space-y-2">
        {rows.length === 0 && !busy ? (
          <div className="text-sm text-slate-500">No calls on this line yet.</div>
        ) : null}
        {rows.map((c) => {
          const open = openId === c.id;
          const extra = detail[c.id] || {};
          const transcript = extra.transcript || c.transcript || "";
          const rec = extra.recordingUrl || c.recordingUrl || "";
          const dur = fmtDur(c.duration);
          return (
            <div key={c.id || c.createdAt} className="card px-3 py-3">
              <button
                type="button"
                className="w-full text-left"
                onClick={() => setOpenId(open ? "" : c.id)}
              >
                <div className="flex gap-2 items-baseline">
                  <div className="font-bold text-slate-900 text-sm">{fmtWhen(c.createdAt)}</div>
                  <div className="text-xs text-slate-500 ml-auto">
                    {c.inbound ? "in" : "out"}
                    {dur ? ` · ${dur}` : ""}
                  </div>
                </div>
                <div className="text-xs text-slate-600 mt-0.5 truncate">
                  {c.from || "unknown"} → {c.to || ""}
                </div>
                {c.summary ? <p className="mt-1 text-sm text-slate-600 line-clamp-2">{c.summary}</p> : null}
              </button>
              {open ? (
                <div className="mt-2 text-sm text-slate-700">
                  {transcript ? (
                    <pre className="whitespace-pre-wrap text-xs bg-slate-50 rounded-lg p-3 max-h-64 overflow-auto">
                      {transcript}
                    </pre>
                  ) : (
                    <div className="text-xs text-slate-400">(no transcript)</div>
                  )}
                  {rec ? (
                    <audio className="mt-2 w-full" controls src={rec} preload="none" data-testid="office-call-audio" />
                  ) : (
                    <div className="mt-2 text-xs text-slate-400">No recording URL</div>
                  )}
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}
