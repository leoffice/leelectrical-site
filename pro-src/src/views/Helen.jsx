// Helen office line — TEST only (VITE_HELEN=1). Not live. No two-line transfer.
import React, { useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useStore } from "../state/store.jsx";
import {
  HELEN_DID_PRETTY,
  LEVI_CELL,
  deviceDialHref,
  isDockPinned,
  prettyPhone,
  setDockPinned,
  toE164,
} from "../lib/helen.js";
import { customerContact, jobsForCustomerKey } from "../lib/customers.js";

function digitsOnly(s) {
  return String(s || "").replace(/\D/g, "");
}

export default function Helen() {
  const nav = useNavigate();
  const { jobs, events, api, showToast } = useStore();
  const [dial, setDial] = useState("");
  const [q, setQ] = useState("");
  const [pinned, setPinned] = useState(() => isDockPinned());
  const [tab, setTab] = useState("dial"); // dial | people | calendar

  const href = deviceDialHref(dial);

  const people = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const seen = new Set();
    const out = [];
    for (const job of jobs || []) {
      const c = customerContact(job) || {};
      const name = String(c.businessName || c.name || job.customer || "").trim();
      const phone = c.phone || job.phone || "";
      const addr = String(job.serviceAddress || job.address || "").trim();
      const key = `${name}|${digitsOnly(phone)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      if (needle) {
        const blob = `${name} ${phone} ${addr}`.toLowerCase();
        if (!blob.includes(needle)) continue;
      }
      if (!name && !phone) continue;
      out.push({ name, phone, addr, jobId: job.id, customerKey: job.clientKey || job.customerKey });
      if (out.length >= 40) break;
    }
    return out;
  }, [jobs, q]);

  const cal = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const list = Array.isArray(events) ? events : [];
    const now = Date.now();
    return list
      .filter((e) => {
        const start = Date.parse(e.start || e.startTime || e.when || "") || 0;
        if (start && start < now - 86400000) return false;
        if (!needle) return true;
        const blob = `${e.title || e.summary || ""} ${e.location || ""} ${e.description || ""}`.toLowerCase();
        return blob.includes(needle);
      })
      .slice(0, 30);
  }, [events, q]);

  function pinToggle() {
    const next = !pinned;
    setDockPinned(next);
    setPinned(next);
    showToast?.(next ? "Helen dock pinned" : "Helen dock unpinned");
  }

  function fillNumber(raw) {
    const e = toE164(raw);
    setDial(e ? prettyPhone(e) : raw);
    setTab("dial");
  }

  function pad(n) {
    setDial((d) => prettyPhone(digitsOnly(d) + n) || d + n);
  }

  return (
    <div className="max-w-3xl mx-auto px-4 py-4 pb-28">
      <div className="flex items-start gap-3">
        <div className="min-w-0">
          <h1 className="text-xl font-bold text-slate-900">Helen</h1>
          <p className="text-sm text-slate-500 mt-0.5">
            Test line {HELEN_DID_PRETTY} · not live · no two-line transfer
          </p>
        </div>
        <button
          type="button"
          className="ml-auto text-xs font-bold rounded-lg px-3 py-2 bg-slate-100 text-slate-700"
          onClick={pinToggle}
        >
          {pinned ? "Unpin dock" : "Pin dock"}
        </button>
      </div>

      <div className="card mt-4 px-4 py-3 text-sm text-slate-600">
        <div className="font-semibold text-slate-800">Routing (display only)</div>
        <p className="mt-1">
          Greeting: Good morning/afternoon. Thank you for calling L-E Electrical.
        </p>
        <p className="mt-1">
          Ask for Levi → hold line → {prettyPhone(LEVI_CELL)} (cold transfer — not tested in this tab).
        </p>
      </div>

      <div className="mt-4 flex gap-2 text-sm font-semibold">
        {[
          ["dial", "Dialer"],
          ["people", "Customer"],
          ["calendar", "Calendar"],
        ].map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id)}
            className={`rounded-lg px-3 py-2 ${tab === id ? "bg-brand text-white" : "bg-slate-100 text-slate-700"}`}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === "dial" && (
        <div className="mt-4">
          <input
            className="w-full rounded-xl border border-slate-200 px-4 py-3 text-lg font-semibold tracking-wide"
            inputMode="tel"
            placeholder="Enter a number"
            value={dial}
            onChange={(e) => setDial(e.target.value)}
            aria-label="Number to dial"
          />
          <div className="grid grid-cols-3 gap-2 mt-3">
            {["1", "2", "3", "4", "5", "6", "7", "8", "9", "*", "0", "#"].map((n) => (
              <button
                key={n}
                type="button"
                className="rounded-xl bg-slate-100 py-3 text-lg font-bold text-slate-800"
                onClick={() => pad(n)}
              >
                {n}
              </button>
            ))}
          </div>
          <div className="mt-3 flex gap-2">
            {href ? (
              <a
                href={href}
                className="flex-1 text-center rounded-xl bg-brand text-white font-bold py-3"
              >
                Call from this phone
              </a>
            ) : (
              <button
                type="button"
                disabled
                className="flex-1 rounded-xl bg-slate-200 text-slate-400 font-bold py-3"
              >
                Call from this phone
              </button>
            )}
            <button
              type="button"
              className="rounded-xl bg-slate-100 px-4 font-bold text-slate-700"
              onClick={() => setDial("")}
            >
              Clear
            </button>
          </div>
          <p className="text-xs text-slate-400 mt-2">
            This uses your device’s phone. In-app mic (you talk through LE Pro) needs Twilio — not on this test.
          </p>
        </div>
      )}

      {tab !== "dial" && (
        <input
          className="mt-4 w-full rounded-xl border border-slate-200 px-4 py-2.5"
          placeholder={tab === "people" ? "Search name, phone, or address" : "Search appointments"}
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
      )}

      {tab === "people" && (
        <ul className="mt-3 space-y-2">
          {people.length === 0 && (
            <li className="text-sm text-slate-400 px-1">No matches in loaded jobs.</li>
          )}
          {people.map((p) => (
            <li key={`${p.jobId}-${p.phone}`} className="card px-4 py-3">
              <div className="font-semibold text-slate-900 truncate">{p.name || "No name"}</div>
              {p.addr ? <div className="text-xs text-slate-500 truncate">{p.addr}</div> : null}
              <div className="mt-2 flex gap-2">
                <button
                  type="button"
                  className="text-sm font-bold text-brand"
                  onClick={() => fillNumber(p.phone)}
                  disabled={!p.phone}
                >
                  {p.phone ? prettyPhone(p.phone) : "No phone"}
                </button>
                {p.jobId ? (
                  <Link className="ml-auto text-xs font-semibold text-slate-500" to={`/job/${encodeURIComponent(p.jobId)}`}>
                    Job
                  </Link>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}

      {tab === "calendar" && (
        <ul className="mt-3 space-y-2">
          {cal.length === 0 && (
            <li className="text-sm text-slate-400 px-1">No upcoming appointments match.</li>
          )}
          {cal.map((e) => {
            const title = e.title || e.summary || "Appointment";
            const when = e.start || e.startTime || "";
            const loc = e.location || "";
            const phone = e.phone || e.description?.match(/\+?1?\d{10,11}/)?.[0] || "";
            return (
              <li key={e.id || `${title}-${when}`} className="card px-4 py-3">
                <div className="font-semibold text-slate-900 truncate">{title}</div>
                <div className="text-xs text-slate-500">{String(when).slice(0, 16)}</div>
                {loc ? <div className="text-xs text-slate-500 truncate">{loc}</div> : null}
                <button
                  type="button"
                  className="mt-2 text-sm font-bold text-brand"
                  disabled={!phone}
                  onClick={() => fillNumber(phone)}
                >
                  {phone ? prettyPhone(phone) : "No number on event"}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
