// Stationary left notification bar — Notifying / To-do / Transaction input.
// Levi 2026-09-08: popups blocked the whole app; counters live here instead.
import React, { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  clearNotificationOpen,
  getNotificationRailSnapshot,
  requestNotificationOpen,
  setNotificationRailExpanded,
  subscribeNotificationRail,
} from "../lib/notificationRail.js";

const BUCKETS = [
  {
    key: "notifying",
    label: "Notifying",
    icon: "🔔",
    empty: "No notices",
    hint: "Calendar / email acks — tap Got it when you’ve seen them",
  },
  {
    key: "todo",
    label: "To-do",
    icon: "✅",
    empty: "No to-dos",
    hint: "Follow-ups & reminders — open one to act, or visit Reminders",
  },
  {
    key: "transaction",
    label: "Transaction input",
    icon: "💵",
    empty: "No payments waiting",
    hint: "Where does this charge go? — match or dismiss here",
  },
];

export default function NotificationRail({ compact = false }) {
  const nav = useNavigate();
  const [snap, setSnap] = useState(() => getNotificationRailSnapshot());

  useEffect(() => subscribeNotificationRail(setSnap), []);

  const toggle = (key) => {
    setNotificationRailExpanded(snap.expanded === key ? null : key);
  };

  const openItem = (bucket, id) => {
    requestNotificationOpen(bucket, id);
  };

  const closeOpen = () => {
    clearNotificationOpen();
  };

  const total =
    (snap.counts.notifying || 0) + (snap.counts.todo || 0) + (snap.counts.transaction || 0);

  // Mobile strip stays quiet when empty so it never eats the page.
  if (compact && total === 0 && !snap.expanded && !snap.openReq) return null;

  return (
    <div
      className={
        compact
          ? "rounded-xl border border-slate-200 bg-slate-50/90 p-2 shadow-lg"
          : "rounded-xl border border-slate-200 bg-slate-50/80 p-2.5 mb-3"
      }
      data-testid="notification-rail"
    >
      <div className="flex items-center justify-between gap-2 mb-1.5 px-0.5">
        <div className="text-[11px] font-extrabold uppercase tracking-wider text-slate-500">
          Notifications
        </div>
        {snap.openReq ? (
          <button
            type="button"
            className="text-[10px] font-bold text-slate-500 hover:text-slate-800"
            onClick={closeOpen}
            data-testid="notification-rail-close-open"
          >
            Close open
          </button>
        ) : null}
      </div>
      <div className="space-y-1">
        {BUCKETS.map((b) => {
          const count = snap.counts[b.key] || 0;
          const open = snap.expanded === b.key;
          const items = snap[b.key] || [];
          return (
            <div key={b.key} className="rounded-lg bg-white border border-slate-150 overflow-hidden">
              <button
                type="button"
                className={
                  "w-full flex items-center gap-2 px-2.5 py-2 text-left active:bg-slate-50 " +
                  (open ? "bg-brand/5" : "")
                }
                onClick={() => toggle(b.key)}
                data-testid={`notification-rail-${b.key}`}
                aria-expanded={open}
              >
                <span className="text-base leading-none" aria-hidden>
                  {b.icon}
                </span>
                <span className="flex-1 min-w-0 text-sm font-bold text-slate-800 truncate">
                  {b.label}
                </span>
                <span
                  className={
                    "shrink-0 min-w-[1.4rem] h-5 px-1.5 rounded-full text-[11px] font-extrabold flex items-center justify-center " +
                    (count > 0
                      ? "bg-brand text-white"
                      : "bg-slate-100 text-slate-400")
                  }
                  data-testid={`notification-rail-${b.key}-count`}
                >
                  {count}
                </span>
              </button>
              {open ? (
                <div
                  className="border-t border-slate-100 px-2 py-2 space-y-1.5"
                  data-testid={`notification-rail-${b.key}-panel`}
                >
                  <p className="text-[10px] text-slate-500 leading-snug px-0.5">{b.hint}</p>
                  {items.length === 0 ? (
                    <p className="text-xs text-slate-400 px-0.5 py-1">{b.empty}</p>
                  ) : (
                    items.map((it) => {
                      const active =
                        snap.openReq &&
                        snap.openReq.bucket === b.key &&
                        String(snap.openReq.id) === String(it.id);
                      return (
                        <button
                          key={it.id}
                          type="button"
                          className={
                            "w-full text-left rounded-lg border px-2.5 py-2 active:bg-slate-50 " +
                            (active
                              ? "border-brand bg-brand/5"
                              : "border-slate-200 bg-white")
                          }
                          onClick={() => openItem(b.key, it.id)}
                          data-testid={`notification-rail-item-${b.key}-${it.id}`}
                        >
                          <div className="text-sm font-semibold text-slate-900 leading-snug truncate">
                            {it.title}
                          </div>
                          {it.subtitle ? (
                            <div className="text-[11px] text-slate-500 truncate mt-0.5">
                              {it.subtitle}
                            </div>
                          ) : null}
                        </button>
                      );
                    })
                  )}
                  {b.key === "todo" ? (
                    <button
                      type="button"
                      className="w-full text-xs font-bold text-brand py-1.5"
                      onClick={() => nav("/reminders")}
                      data-testid="notification-rail-open-reminders"
                    >
                      Open Reminders tab →
                    </button>
                  ) : null}
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}
