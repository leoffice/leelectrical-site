// Login follow-up popups — service calls, must-today loop, inspections.
import React, {
  startTransition,
  useCallback,
  useDeferredValue,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { useNavigate } from "react-router-dom";
import PromptSurface from "./PromptSurface.jsx";
import { Fld } from "./Sheet.jsx";
import CreateJobFromEventSheet from "./CreateJobFromEventSheet.jsx";
import { useStore, useStoreData } from "../state/store.jsx";
import { evStart } from "../lib/format.js";
import { todayStr } from "../lib/format.js";
import { linkedJobForEvent, displayEventNotes, isPendingCalEventId } from "../lib/calendarLink.js";
import {
  REMINDER_PRIORITIES,
  allocateNextStep,
  allocateReminderTime,
  batchSnoozeReminders,
  beginPromptWorkPause,
  OVERFLOW_REMINDER_MESSAGE,
  applyPromptQueueCap,
  buildPromptQueue,
  defaultRemindDatetime,
  ackInspectionReminder,
  dismissEventReminders,
  formatSnoozeDuration,
  generateReminderNudge,
  inspectionNotifyRecipients,
  patchEventState,
  pickFirmerNudge,
  rescheduleEventReminder,
  scheduleNextBusinessDayReminder,
  scheduleReminderSnooze,
  shouldSuppressPrompts,
  isRemindersPaused,
  snoozableQueueItems,
  suggestJobsForEvent,
  touchPromptActivity,
  validateRemindDatetime,
} from "../lib/followUpReminders.js";
import EditAppointmentSheet from "./EditAppointmentSheet.jsx";
import {
  RESTORE_REMINDER_EVENT,
  clearReminderReturn,
  stashCalendarPick,
  stashPendingDocAfterJob,
  stashReminderReturn,
} from "../lib/calendarNavigate.js";
import {
  intentOpensDocBuilder,
  parseReminderNote,
  reminderIntentJobPath,
} from "../lib/reminderNoteIntent.js";
import {
  classifyAppointment,
  contextualReminderActions,
  emailKindForAction,
  followUpCopy,
} from "../lib/appointmentActions.js";
import { askReminderNotifyPermission, notifyReminderDue } from "../lib/reminderNotify.js";
import ReminderDateTimePicker from "./ReminderDateTimePicker.jsx";
import SnoozePicker from "./SnoozePicker.jsx";
import PauseRemindersInPopup from "./PauseRemindersInPopup.jsx";
import { intentDuplicatesSuggestion } from "../lib/followUpDedupe.js";
import IntelligentSuggestionBlock from "./IntelligentSuggestionBlock.jsx";
import AppointmentEmailSheet from "./AppointmentEmailSheet.jsx";
import {
  dismissUnsentDoc,
  snoozeUnsentDocMinutes,
  unsentDocCardFields,
  unsentDocLead,
} from "../lib/followUpStatus.js";
import VerifyReminderButton from "./VerifyReminderButton.jsx";
import UnsentDocActions from "./UnsentDocActions.jsx";
import { isScreenCovered, registerSheet } from "../lib/sheetRegistry.js";

function SmartFollowUpActions({
  event,
  job,
  scope,
  state,
  note = "",
  candidates = [],
  onCreateJob,
  dismissForWork,
  onEmail,
}) {
  const nav = useNavigate();
  const { showToast } = useStore();
  const actions = contextualReminderActions(job, { note: note || state?.note || "", candidates });
  // Soft-matched jobs count for paperwork-aware suggestions when the calendar link is missing.
  const workJob =
    job?.id ? job : (Array.isArray(candidates) ? candidates.find((j) => j?.id) : null) || null;
  const scenario = classifyAppointment(workJob);
  const copy = followUpCopy(scenario);

  const run = (action) => {
    allocateNextStep(event.id, action.key);
    if (action.key === "create_job") {
      onCreateJob();
      return;
    }
    if (action.key === "open_job" && workJob?.id) {
      dismissForWork();
      nav("/job/" + encodeURIComponent(workJob.id));
      return;
    }
    if (action.key === "email_followup" || action.key === "email_invoice") {
      if (!workJob?.id) {
        showToast("Link or create a job first");
        return;
      }
      onEmail(emailKindForAction(action.key, scenario), workJob);
      return;
    }
    const doc = action.key === "create_estimate" ? "estimate" : "invoice";
    const label = action.key === "create_estimate" ? "Create an estimate" : "Create an invoice";
    if (!workJob?.id) {
      stashPendingDocAfterJob(doc);
      onCreateJob();
      return;
    }
    stashReminderReturn({ eventId: event.id, kind: scope, state: state || null });
    stashCalendarPick(event.id);
    dismissForWork({ keepReminderReturn: true });
    nav("/job/" + encodeURIComponent(workJob.id) + "?doc=" + doc + "&create=1");
    showToast(label + " — approve when ready");
  };

  if (!actions.length) return null;

  return (
    <IntelligentSuggestionBlock scope={"followup:" + scope} title={copy.title} lead={copy.lead}>
      <div className="grid grid-cols-1 gap-2" data-testid="reminder-quick-actions">
        {actions.map((action) => (
          <button
            key={action.key}
            type="button"
            className={
              (action.primary ? "btn-brand" : "btn bg-white text-slate-800 border border-purple-100") +
              " w-full !py-2.5 text-sm text-left"
            }
            onClick={() => run(action)}
            data-testid={"reminder-quick-" + action.key}
          >
            {action.icon} {action.label}
          </button>
        ))}
      </div>
    </IntelligentSuggestionBlock>
  );
}

function openCalendarKeepingReminder({ event, kind, state, dismissForWork, nav }) {
  stashReminderReturn({
    eventId: event.id,
    kind: kind || "followup",
    state: state || null,
  });
  stashCalendarPick(event.id, {
    focusDate: evStart(event).slice(0, 10),
  });
  dismissForWork({ keepReminderReturn: true });
  nav("/today");
}

const SESSION_KEY = "lepro_followup_session";
/** Durable (localStorage) — sessionStorage was wiped on many SW/deploy reloads and re-showed every card. */
const DISMISSED_KEY = "lepro_followup_dismissed_v2";
const DISMISSED_LEGACY_SESSION_KEY = "lepro_followup_dismissed";
/** Keep soft-dismissed popup ids for 48h so an update doesn't re-open the same stack. */
const DISMISSED_TTL_MS = 48 * 60 * 60 * 1000;
const IS_TEST = import.meta.env.MODE === "test" || !!import.meta.env.VITEST;

function markSessionPrompted() {
  try {
    // Day-stamped so a deploy mid-day does not re-fire the full login stack.
    const day = new Date().toISOString().slice(0, 10);
    localStorage.setItem(SESSION_KEY, day);
  } catch {
    /* ignore */
  }
}

function sessionAlreadyPrompted() {
  try {
    const day = new Date().toISOString().slice(0, 10);
    return localStorage.getItem(SESSION_KEY) === day;
  } catch {
    return false;
  }
}

function loadDismissedIds() {
  const now = Date.now();
  const out = new Set();
  try {
    const raw = localStorage.getItem(DISMISSED_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    // Shape: { [id]: expiresAtMs } or legacy string[]
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      for (const [k, exp] of Object.entries(parsed)) {
        const t = Number(exp);
        if (k && Number.isFinite(t) && t > now) out.add(String(k));
      }
    } else if (Array.isArray(parsed)) {
      for (const k of parsed) if (k) out.add(String(k));
    }
  } catch {
    /* ignore */
  }
  // One-time migrate any leftover session dismisses from before the durable key.
  try {
    const legacy = sessionStorage.getItem(DISMISSED_LEGACY_SESSION_KEY);
    if (legacy) {
      const arr = JSON.parse(legacy);
      if (Array.isArray(arr)) for (const k of arr) if (k) out.add(String(k));
      sessionStorage.removeItem(DISMISSED_LEGACY_SESSION_KEY);
    }
  } catch {
    /* ignore */
  }
  return out;
}

function persistDismissedIds(set) {
  try {
    const exp = Date.now() + DISMISSED_TTL_MS;
    const map = {};
    for (const k of [...set].slice(-120)) {
      if (k) map[String(k)] = exp;
    }
    localStorage.setItem(DISMISSED_KEY, JSON.stringify(map));
  } catch {
    /* ignore */
  }
}

/** True when another action sheet/modal is already covering the screen.
 *  Backed by the shared sheet registry so MergePrompt / EmailInsightPrompts
 *  answer the same question the same way. */
const hasBlockingActionSheet = isScreenCovered;

function itemKey(item) {
  if (!item) return "";
  if (item.kind === "overflow") return "overflow";
  return String(item.event?.id || item.id || "");
}

function filterDismissed(queue, dismissed) {
  return (queue || []).filter((x) => {
    const k = itemKey(x);
    if (!k || k === "overflow") return true;
    return !dismissed.has(k);
  });
}

function RemindMeSheet({ event, job, onClose, onSaved, dismissForWork }) {
  const nav = useNavigate();
  const { patchAndSave, showToast } = useStore();
  const today = todayStr();
  const [dt, setDt] = useState(() => defaultRemindDatetime());
  const [note, setNote] = useState("");
  const [priority, setPriority] = useState("medium");

  const intent = parseReminderNote(note, job);
  const preview = generateReminderNudge({ event, job, userNote: note, today });

  const runIntentNow = () => {
    if (!intent) return;
    if (intent.needsJob && !job?.id) {
      showToast("Link or create a job first");
      return;
    }
    allocateNextStep(event.id, intent.kind || "note_intent");
    stashReminderReturn({ eventId: event.id, kind: "remind", note, priority });
    stashCalendarPick(event.id);
    dismissForWork({ keepReminderReturn: true });
    const docPath = reminderIntentJobPath(intent, job?.id);
    if (docPath) {
      nav(docPath);
      showToast(intent.label + " — approve when ready");
    } else {
      nav("/today");
      showToast("Opened in calendar");
    }
  };

  const save = async () => {
    const err = validateRemindDatetime(dt);
    if (err) {
      showToast(err);
      return;
    }
    const nudge = generateReminderNudge({ event, job, userNote: note, today });
    allocateReminderTime(
      event.id,
      dt,
      {
        note,
        nudge,
        priority,
        ...(job?.id ? { jobId: job.id } : {}),
      },
      event
    );
    if (job?.id) {
      await patchAndSave(job.id, {
        followUp: {
          type: "Follow-up",
          text: note || nudge || event.summary || "Follow up",
          date: dt.slice(0, 10),
          remind: true,
          priority,
        },
      });
    }
    showToast(
      priority === "must_today"
        ? "Must-do-today reminder set — I'll keep nudging you today"
        : "Reminder set for " + dt.replace("T", " ").slice(0, 16)
    );
    onSaved && onSaved();
    onClose();
  };

  const skipReminders = () => {
    dismissEventReminders(event.id, { noReminders: true });
    showToast("OK — no reminders for this appointment");
    onSaved && onSaved();
    onClose();
  };

  return (
    <PromptSurface title="Remind me" onClose={onClose} testId="remind-me-sheet">
      <p className="text-sm text-slate-500 mb-3">{event?.summary || "Appointment"}</p>
      <Fld label="When" hint="Pick a weekday, then choose a work-hour slot">
        <ReminderDateTimePicker value={dt} onChange={setDt} minDate={today} />
      </Fld>
      <Fld label="What's the reminder about? (optional)" hint="I'll turn this into a friendly nudge using your job history">
        <textarea
          className="input min-h-[72px]"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="Still waiting on estimate approval, call back about panel quote…"
          aria-label="Reminder note"
          data-testid="reminder-note"
        />
      </Fld>
      {preview ? (
        <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 mb-3 text-sm text-slate-600" data-testid="reminder-nudge-preview">
          <div className="text-[10px] font-bold uppercase tracking-wide text-slate-400 mb-1">I'll say something like</div>
          {preview}
        </div>
      ) : null}
      {intent ? (
        <button
          type="button"
          className="btn bg-brand-soft text-brand w-full mb-3 font-semibold"
          onClick={runIntentNow}
          data-testid="reminder-do-now"
        >
          ⚡ {intent.label}
        </button>
      ) : null}
      <Fld label="Priority">
        <select className="input" value={priority} onChange={(e) => setPriority(e.target.value)} aria-label="Priority">
          {REMINDER_PRIORITIES.map((p) => (
            <option key={p.key} value={p.key}>
              {p.label}
            </option>
          ))}
        </select>
      </Fld>
      <button type="button" className="btn-brand w-full mb-2" onClick={save} data-testid="reminder-save">
        Remind me
      </button>
      <button type="button" className="btn-ghost w-full text-slate-500" onClick={skipReminders} data-testid="reminder-no-thanks">
        No reminders for this appointment
      </button>
    </PromptSurface>
  );
}

function RescheduleReminderSheet({ event, state: st, job, onClose, onSaved }) {
  const { patchAndSave, showToast } = useStore();
  const today = todayStr();
  const [dt, setDt] = useState(() => defaultRemindDatetime());

  const save = async () => {
    const err = validateRemindDatetime(dt);
    if (err) {
      showToast(err);
      return;
    }
    rescheduleEventReminder(event.id, dt, { note: st.note, priority: st.priority });
    if (job?.id) {
      await patchAndSave(job.id, {
        followUp: {
          type: "Follow-up",
          text: st.note || st.nudge || event.summary || "Follow up",
          date: dt.slice(0, 10),
          remind: true,
          priority: st.priority === "must_today" && dt.slice(0, 10) !== today ? "medium" : st.priority,
        },
      });
    }
    showToast("Reminder moved to " + dt.replace("T", " ").slice(0, 16));
    onSaved && onSaved();
    onClose();
  };

  return (
    <PromptSurface title="Move reminder" onClose={onClose}>
      <p className="text-sm text-slate-500 mb-3">{event?.summary || "Appointment"}</p>
      <Fld label="New day & time" hint="Weekdays during work hours">
        <ReminderDateTimePicker value={dt} onChange={setDt} minDate={today} />
      </Fld>
      <button type="button" className="btn-brand w-full mb-2" onClick={save} data-testid="reminder-reschedule-save">
        Save new reminder time
      </button>
      <button type="button" className="btn-ghost w-full text-slate-500" onClick={onClose}>
        Cancel
      </button>
    </PromptSurface>
  );
}

function OverflowRemindersSheet({ remaining, total, message, onClose, onOpenReminders }) {
  const body = message || OVERFLOW_REMINDER_MESSAGE;
  return (
    <PromptSurface title="More to do" onClose={onClose}>
      <p className="text-sm text-slate-700 mb-4 leading-relaxed" data-testid="overflow-reminder-message">
        {body}
      </p>
      {remaining > 0 ? (
        <p className="text-xs text-slate-500 mb-4" data-testid="overflow-reminder-count">
          {remaining} more on the Reminders tab
          {total > 0 ? ` (${total} total)` : ""}
        </p>
      ) : null}
      <button
        type="button"
        className="btn-brand w-full mb-2"
        onClick={onOpenReminders}
        data-testid="overflow-open-reminders"
      >
        Open Reminders tab
      </button>
      <button type="button" className="btn-ghost w-full text-slate-500" onClick={onClose} data-testid="overflow-dismiss">
        Got it
      </button>
    </PromptSurface>
  );
}

function BatchSnoozeBar({ queue, onBatchSnooze }) {
  const snoozable = snoozableQueueItems(queue);
  if (snoozable.length < 2) return null;

  const handleSnooze = (minutes) => {
    const ids = snoozable.map((x) => x.event.id);
    onBatchSnooze(ids, minutes);
  };

  return (
    <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-3 mb-4" data-testid="batch-snooze-bar">
      <SnoozePicker
        label={`Snooze all ${snoozable.length} reminders`}
        onSnooze={handleSnooze}
        compact
      />
    </div>
  );
}

function MustTodayNudgeSheet({ event, state: st, job, queue, onClose, onDone, onReschedule, onSnooze, onBatchSnooze, dismissForWork, onPauseAll }) {
  const nav = useNavigate();
  const { showToast } = useStore();
  const isFirmer = (st.pushOffCount || 0) > 0;
  const message = isFirmer
    ? pickFirmerNudge(st.pushOffCount, event?.id || "")
    : st.nudge || "Still on your list for today — want to knock it out now or snooze it?";

  const openJob = () => {
    patchEventState(event.id, { handledAt: Date.now() });
    dismissForWork();
    if (job?.id) nav("/job/" + encodeURIComponent(job.id));
    else nav("/today");
  };

  const openInCalendar = () => {
    openCalendarKeepingReminder({
      event,
      kind: "must_today_nudge",
      state: st,
      dismissForWork,
      nav,
    });
  };

  const snooze = (minutes) => {
    scheduleReminderSnooze(event.id, minutes, new Date(), event);
    showToast("OK — I'll ping you again in " + formatSnoozeDuration(minutes));
    onSnooze && onSnooze();
    onDone();
    onClose();
  };

  const pushTomorrow = () => {
    scheduleNextBusinessDayReminder(event.id, st.note, todayStr(), event);
    showToast("Moved to next business day");
    onDone();
    onClose();
  };

  return (
    <PromptSurface
      title={isFirmer ? "⏰ Take care of it today!" : "Reminder — today"}
      onClose={onClose}
      onSnooze={snooze}
    >
      <PauseRemindersInPopup onPaused={onPauseAll} />
      <BatchSnoozeBar queue={queue} onBatchSnooze={onBatchSnooze} />
      <p className={`text-sm mb-4 ${isFirmer ? "text-red-700 font-medium" : "text-slate-600"}`}>{message}</p>
      <div className="text-sm space-y-1 mb-4 card px-3 py-2.5">
        <div className="font-semibold text-slate-900">{event?.summary || "Follow-up"}</div>
        {st.note ? <div className="text-slate-500">{st.note}</div> : null}
      </div>
      <button type="button" className="btn-brand w-full mb-2" onClick={openJob}>
        Open &amp; handle it
      </button>
      <div className="mb-2">
        <VerifyReminderButton
          item={{ id: "must:" + event.id, kind: "must_today_nudge", event, state: st, job }}
          onStart={() => {
            onDone();
            onClose();
          }}
        />
      </div>
      <button type="button" className="btn bg-slate-100 text-slate-800 w-full mb-2" onClick={openInCalendar} data-testid="reminder-open-calendar">
        📅 Open in calendar
      </button>
      <div className="mb-3">
        <SnoozePicker onSnooze={snooze} />
      </div>
      <button type="button" className="btn bg-slate-100 text-slate-800 w-full mb-2" onClick={onReschedule} data-testid="reminder-move-day">
        Move to a different day
      </button>
      <button type="button" className="btn-ghost w-full text-slate-600" onClick={pushTomorrow}>
        Next business day only
      </button>
    </PromptSurface>
  );
}

function ScheduledReminderSheet({
  event,
  state: st,
  job,
  candidates = [],
  queue,
  onClose,
  onDone,
  onReschedule,
  onSnooze,
  onBatchSnooze,
  onCreateJob,
  dismissForWork,
  onEmail,
  onPauseAll,
}) {
  const nav = useNavigate();
  const { showToast } = useStore();
  const today = todayStr();
  const workJob = job?.id ? job : candidates.find((j) => j?.id) || null;
  const message = st.nudge || generateReminderNudge({ event, job: workJob, userNote: st.note, today });
  const noteIntent = parseReminderNote(st.note, workJob);
  const smartActions = contextualReminderActions(job, { note: st.note, candidates });

  const openJob = () => {
    allocateNextStep(event.id, "open_job");
    dismissForWork();
    if (workJob?.id) nav("/job/" + encodeURIComponent(workJob.id));
    else nav("/today");
  };

  const openInCalendar = () => {
    openCalendarKeepingReminder({
      event,
      kind: "scheduled_reminder",
      state: st,
      dismissForWork,
      nav,
    });
  };

  const runNoteIntent = () => {
    if (!noteIntent) return;
    if (noteIntent.needsJob && !workJob?.id) {
      showToast("Link or create a job first");
      return;
    }
    allocateNextStep(event.id, noteIntent.kind || "note_intent");
    stashReminderReturn({ eventId: event.id, kind: "scheduled_reminder", state: st });
    stashCalendarPick(event.id);
    dismissForWork({ keepReminderReturn: true });
    const docPath = reminderIntentJobPath(noteIntent, workJob?.id);
    if (docPath) {
      nav(docPath);
      showToast(noteIntent.label + " — approve when ready");
    } else if (noteIntent.action === "email_invoice" || noteIntent.action === "email_followup") {
      onEmail(emailKindForAction(noteIntent.action, classifyAppointment(workJob)), workJob);
    } else {
      nav("/today");
    }
  };

  const snooze = (minutes) => {
    scheduleReminderSnooze(event.id, minutes, new Date(), event);
    showToast("Snoozed for " + formatSnoozeDuration(minutes));
    onSnooze && onSnooze();
    onDone();
    onClose();
  };

  const dismiss = () => {
    dismissEventReminders(event.id, { event });
    onDone();
    onClose();
  };

  const setNewReminder = () => {
    onReschedule();
  };

  return (
    <PromptSurface title="🔔 Reminder" onClose={onClose} onSnooze={snooze} onNeverRemind={dismiss}>
      <PauseRemindersInPopup onPaused={onPauseAll} />
      <BatchSnoozeBar queue={queue} onBatchSnooze={onBatchSnooze} />
      <p className="text-sm text-slate-600 mb-4">{message}</p>
      <div className="text-sm space-y-1 mb-4 card px-3 py-2.5">
        <div className="font-semibold text-slate-900">{event?.summary || "Follow-up"}</div>
        {st.note ? <div className="text-slate-500">{st.note}</div> : null}
      </div>
      <SmartFollowUpActions
        event={event}
        job={job}
        scope="scheduled_reminder"
        state={st}
        note={st.note}
        candidates={candidates}
        onCreateJob={onCreateJob}
        dismissForWork={dismissForWork}
        onEmail={onEmail}
      />
      {noteIntent &&
      (intentOpensDocBuilder(noteIntent) ||
        noteIntent.action === "email_invoice" ||
        noteIntent.action === "email_followup") &&
      !intentDuplicatesSuggestion(noteIntent, smartActions) ? (
        <button type="button" className="btn bg-slate-100 text-slate-800 w-full mb-2" onClick={runNoteIntent} data-testid="scheduled-reminder-do-now">
          ⚡ {noteIntent.label}
        </button>
      ) : null}
      {workJob?.id ? (
        <button type="button" className="btn bg-slate-100 text-slate-800 w-full mb-2" onClick={openJob}>
          📂 Open job
        </button>
      ) : null}
      <div className="mb-2">
        <VerifyReminderButton
          item={{ id: "sched:" + event.id, kind: "scheduled_reminder", event, state: st, job }}
          onStart={() => {
            onDone();
            onClose();
          }}
        />
      </div>
      <button type="button" className="btn bg-slate-100 text-slate-800 w-full mb-2" onClick={openInCalendar} data-testid="scheduled-reminder-open-calendar">
        📅 Open in calendar
      </button>
      <div className="mb-3">
        <SnoozePicker onSnooze={snooze} />
      </div>
      <button type="button" className="btn bg-slate-100 text-slate-800 w-full mb-2" onClick={setNewReminder} data-testid="scheduled-reminder-move">
        Set next follow-up time
      </button>
      <button type="button" className="btn-ghost w-full text-slate-600" onClick={dismiss}>
        Got it — dismiss
      </button>
    </PromptSurface>
  );
}

function UnsentDocSheet({ job, docKind, docNo, onClose, onDone, dismissForWork, onPauseAll }) {
  const lead = unsentDocLead({ job, docKind, docNo });
  const label = docKind === "invoice" ? "invoice" : "estimate";
  const card = unsentDocCardFields(job, docKind);

  const close = () => {
    onDone();
    onClose();
  };

  const snooze = (minutes) => {
    if (job?.id) snoozeUnsentDocMinutes(job.id, docKind, minutes);
    close();
  };

  const neverRemind = () => {
    if (job?.id) dismissUnsentDoc(job.id, docKind);
    close();
  };

  return (
    <PromptSurface
      title={"📧 Unsent " + label}
      onClose={close}
      onSnooze={snooze}
      onNeverRemind={neverRemind}
    >
      <PauseRemindersInPopup onPaused={onPauseAll} />
      <p className="text-sm text-slate-600 mb-4">{lead}</p>
      <div className="text-sm space-y-2 mb-4 card px-3 py-2.5" data-testid="unsent-doc-card">
        <div className="font-semibold text-slate-900">{job?.customer || "Job"}</div>
        {job?.title ? <div className="text-slate-500">{job.title}</div> : null}
        {card.rows.map((r) => (
          <div key={r.label} className="flex gap-2 justify-between text-sm">
            <span className="text-slate-500 shrink-0">{r.label}</span>
            <span className="text-slate-800 font-medium text-right break-words">{r.value}</span>
          </div>
        ))}
      </div>
      <UnsentDocActions
        job={job}
        docKind={docKind}
        docNo={docNo}
        onOpen={dismissForWork}
        onAction={onDone}
        onVerifyStart={() => {
          onDone();
          onClose();
        }}
        onClose={onClose}
      />
    </PromptSurface>
  );
}

function formatInspectionWhenLabel(event) {
  const start = evStart(event);
  const endRaw = event?.end || "";
  if (!start) return "";
  try {
    const s = new Date(start.includes("T") ? start : start.replace(" ", "T"));
    if (Number.isNaN(s.getTime())) return start.replace("T", " ").slice(0, 16);
    const opts = { weekday: "short", month: "short", day: "numeric" };
    const day = s.toLocaleDateString("en-US", opts);
    const tOpts = { hour: "numeric", minute: "2-digit" };
    const t0 = s.toLocaleTimeString("en-US", tOpts);
    if (endRaw) {
      const e = new Date(String(endRaw).includes("T") ? endRaw : String(endRaw).replace(" ", "T"));
      if (!Number.isNaN(e.getTime())) {
        return `${day} · ${t0} – ${e.toLocaleTimeString("en-US", tOpts)}`;
      }
    }
    return `${day} · ${t0}`;
  } catch {
    return start.replace("T", " ").slice(0, 16);
  }
}

function inspectionJobLabel(job, event) {
  const inv = job?.invoiceNo || job?.DocNumber || job?.docNumber || "";
  const name =
    job?.customer ||
    job?.title ||
    event?.summary ||
    (job?.id ? "Linked job" : "No linked job");
  if (inv) return `#${inv} · ${name}`;
  return name;
}

function InspectionReminderSheet({ event, when, job, onClose, onDone, dismissForWork, onPauseAll }) {
  const nav = useNavigate();
  const { enqueue, removeLocalEvent, patchAndSave, showToast } = useStoreData();
  const [editing, setEditing] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [removing, setRemoving] = useState(false);
  const label = when === "today" ? "Today" : "Tomorrow";
  const draftOnly = isPendingCalEventId(event?.id);
  const notifyRows = inspectionNotifyRecipients(event, job);
  const jobLabel = inspectionJobLabel(job, event);
  const whenLabel = formatInspectionWhenLabel(event);

  // Single advance only — calling both onDone + onClose skipped the next card and
  // could re-open this one after a queue rebuild.
  const ack = () => {
    ackInspectionReminder(event);
    onDone();
  };

  const openJob = () => {
    ackInspectionReminder(event);
    dismissForWork();
    if (job?.id) nav("/job/" + encodeURIComponent(job.id));
  };

  const openInCalendar = () => {
    // Keep inspection ack so it doesn't re-fire; open the appointment to check/edit.
    openCalendarKeepingReminder({
      event,
      kind: "inspection",
      dismissForWork,
      nav,
    });
  };

  // ✕ on an inspection is "not now", not "acknowledged" — it comes back.
  const snooze = (minutes) => {
    scheduleReminderSnooze(event.id, minutes, new Date(), event);
    onDone();
  };

  const removeAppointment = async () => {
    if (!event?.id || removing) return;
    setRemoving(true);
    try {
      const eid = String(event.id);
      if (!isPendingCalEventId(eid)) {
        await enqueue(
          "calendar_delete",
          job?.id || "today",
          { calEventId: eid },
          "judgment",
          "caldel-insp:" + eid
        );
      }
      removeLocalEvent?.(eid);
      if (job?.id && String(job.calEventId || "") === eid) {
        await patchAndSave?.(job.id, { calEventId: "" });
      }
      ackInspectionReminder(event);
      showToast?.(draftOnly ? "Draft cleared — nothing was on Google Calendar" : "Appointment removed");
      onDone();
    } catch {
      showToast?.("Couldn't remove appointment — try again");
      setRemoving(false);
    }
  };

  if (editing) {
    return (
      <EditAppointmentSheet
        event={event}
        linkedJobId={job?.id}
        inspectionPreset
        onClose={() => setEditing(false)}
        onSaved={() => {
          ackInspectionReminder(event);
          onDone();
        }}
        onDeleted={() => {
          ackInspectionReminder(event);
          onDone();
        }}
      />
    );
  }

  return (
    <PromptSurface
      title={draftOnly ? `⚠️ Draft inspection — ${label}` : `🔔 Inspection Reminder — ${label}`}
      onClose={ack}
      onSnooze={snooze}
      testId="inspection-reminder-sheet"
      urgent
    >
      <PauseRemindersInPopup onPaused={onPauseAll} />
      {draftOnly ? (
        <p
          className="text-xs font-semibold text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 mb-3"
          data-testid="inspection-draft-warning"
        >
          Not on Google Calendar yet — this is a local draft. Approve the details below, or remove it.
        </p>
      ) : null}
      <div
        className="rounded-xl border border-red-300/40 bg-red-500/10 px-4 py-3 mb-3 animate-insp-heartbeat space-y-1.5"
        data-testid="inspection-reminder-card"
      >
        {event?.location ? (
          <div className="text-sm text-red-900/90">
            <span className="mr-1">📍</span>
            {event.location}
          </div>
        ) : null}
        <div className="text-sm text-red-900/90">
          <span className="mr-1">📝</span>
          {event?.summary || "Inspection"}
        </div>
        {whenLabel ? (
          <div className="text-sm text-red-900/90">
            <span className="mr-1">📅</span>
            {whenLabel}
          </div>
        ) : null}
        <div className="text-sm text-red-800/80 pt-1 border-t border-red-200/40">Job: {jobLabel}</div>
      </div>

      <div
        className="rounded-xl border border-slate-200 bg-white px-3 py-2.5 mb-3"
        data-testid="inspection-notify-snapshot"
      >
        <div className="text-[11px] font-extrabold uppercase tracking-wider text-slate-400 mb-1.5">
          Who gets notified
        </div>
        <ul className="space-y-1.5">
          {notifyRows.map((r, i) => (
            <li key={i} className="text-sm text-slate-800 leading-snug">
              <span className="font-semibold">{r.who}</span>
              <span className="text-slate-500"> — {r.how}</span>
            </li>
          ))}
        </ul>
      </div>

      <button
        type="button"
        className="btn bg-white text-slate-800 border border-violet-200/70 w-full mb-2"
        onClick={() => setEditing(true)}
        data-testid="inspection-approve-details"
      >
        ✅ Approve / edit details
      </button>
      {job?.id ? (
        <button type="button" className="btn bg-red-500/15 text-red-900 border border-red-200/60 w-full mb-2" onClick={openJob}>
          Open job — {job.customer || "linked"}
        </button>
      ) : null}
      <button
        type="button"
        className="btn bg-white text-slate-800 border border-red-200/50 w-full mb-2"
        onClick={openInCalendar}
        data-testid="inspection-open-calendar"
      >
        📅 Open appointment
      </button>
      <div className="mb-2">
        <VerifyReminderButton
          item={{ id: "insp:" + event.id, kind: "inspection", event, job, when }}
          onStart={() => {
            ackInspectionReminder(event);
            onDone();
          }}
        />
      </div>
      {confirmRemove ? (
        <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-3 mb-2" data-testid="inspection-remove-confirm">
          <p className="text-sm text-red-900 mb-2">
            {draftOnly
              ? "Clear this draft? Nothing is on Google Calendar to delete."
              : "Remove this appointment from your calendar?"}
          </p>
          <button
            type="button"
            className="btn bg-red-600 text-white w-full mb-2"
            onClick={removeAppointment}
            disabled={removing}
            data-testid="inspection-remove-confirm-yes"
          >
            {removing ? "Removing…" : "Yes — remove it"}
          </button>
          <button type="button" className="btn-ghost w-full" onClick={() => setConfirmRemove(false)}>
            Keep it
          </button>
        </div>
      ) : (
        <button
          type="button"
          className="btn bg-white text-red-700 border border-red-200 w-full mb-2"
          onClick={() => setConfirmRemove(true)}
          data-testid="inspection-remove"
        >
          🗑️ Remove appointment
        </button>
      )}
      <button type="button" className="btn-brand w-full" onClick={ack} data-testid="inspection-thanks">
        Got it
      </button>
    </PromptSurface>
  );
}

function ServiceCallSheet({
  event,
  job,
  assessment,
  suggestions = [],
  onClose,
  onDone,
  onCreateJob,
  onRemind,
  dismissForWork,
  onEmail,
  commands,
  onPauseAll,
}) {
  const nav = useNavigate();
  const { showToast } = useStore();
  const notes = displayEventNotes(event?.description);
  const today = todayStr();
  const lead =
    assessment?.nudge || generateReminderNudge({ event, job, userNote: "", today, commands });

  const openJob = () => {
    allocateNextStep(event.id, "open_job");
    patchEventState(event.id, { linkedJobId: job.id });
    dismissForWork();
    nav("/job/" + encodeURIComponent(job.id));
  };

  const openInCalendar = () => {
    openCalendarKeepingReminder({
      event,
      kind: "service_call",
      dismissForWork,
      nav,
    });
  };

  const skip = () => {
    patchEventState(event.id, { handledAt: Date.now() });
    onDone();
    onClose();
  };

  const noReminders = () => {
    dismissEventReminders(event.id, { noReminders: true, event });
    showToast("OK — won't ask about this one again");
    onDone();
    onClose();
  };

  const snooze = (minutes) => {
    scheduleReminderSnooze(event.id, minutes, new Date(), event);
    showToast("OK — back in " + formatSnoozeDuration(minutes));
    onDone();
    onClose();
  };

  return (
    <PromptSurface title="Follow up?" onClose={skip} onSnooze={snooze} onNeverRemind={noReminders}>
      <PauseRemindersInPopup onPaused={onPauseAll} />
      <p className="text-sm text-slate-600 mb-3">{lead}</p>
      <div className="text-sm space-y-2 mb-4 card px-3 py-2.5">
        <div>
          <b className="font-semibold">Appointment</b>{" "}
          <span className="text-slate-600">{event?.summary || "—"}</span>
        </div>
        <div>
          <b className="font-semibold">When</b>{" "}
          <span className="text-slate-600">{evStart(event).replace("T", " ").slice(0, 16)}</span>
        </div>
        {event?.location ? (
          <div>
            <b className="font-semibold">Location</b> <span className="text-slate-600">{event.location}</span>
          </div>
        ) : null}
        {job ? (
          <div>
            <b className="font-semibold">Job</b>{" "}
            <span className="text-slate-600">{job.customer || "linked"}</span>
          </div>
        ) : null}
        {notes ? (
          <div>
            <b className="font-semibold">Notes</b>
            <p className="text-slate-600 whitespace-pre-wrap mt-1">{notes}</p>
          </div>
        ) : null}
      </div>
      <SmartFollowUpActions
        event={event}
        job={job}
        scope="service_call"
        candidates={suggestions || []}
        onCreateJob={onCreateJob}
        dismissForWork={dismissForWork}
        onEmail={onEmail}
      />
      <button type="button" className="btn-brand w-full mb-2" onClick={onRemind} data-testid="followup-remind">
        🔔 Remind me
      </button>
      <div className="mb-2">
        <VerifyReminderButton
          item={{ id: "svc:" + event.id, kind: "service_call", event, job, assessment }}
          onStart={() => {
            onDone();
            onClose();
          }}
        />
      </div>
      <button type="button" className="btn bg-slate-100 text-slate-800 w-full mb-2" onClick={openInCalendar} data-testid="followup-open-calendar">
        📅 Open in calendar
      </button>
      <button type="button" className="btn bg-slate-100 text-slate-800 w-full mb-2" onClick={noReminders} data-testid="followup-no-remind">
        Don't remind me
      </button>
      {job?.id ? (
        <button type="button" className="btn bg-slate-100 text-slate-800 w-full mb-2" onClick={openJob} data-testid="followup-open-job">
          📂 Open job
        </button>
      ) : null}
      <button type="button" className="btn-ghost w-full mt-1" onClick={skip} data-testid="followup-skip">
        Skip
      </button>
    </PromptSurface>
  );
}

export default function FollowUpPrompts() {
  // Data-only: reminder sheets must not recompute on every notes keystroke.
  const { events, jobs, commands, loading, showToast } = useStoreData();
  // Mid-tap board refresh must not restart a full unsent/events scan.
  const deferredJobs = useDeferredValue(jobs);
  const deferredEvents = useDeferredValue(events);
  const nav = useNavigate();
  const [queue, setQueue] = useState([]);
  const [current, setCurrent] = useState(null);
  const [subSheet, setSubSheet] = useState(null); // remind | createJob | email
  const [hiddenForNav, setHiddenForNav] = useState(false);
  const [pauseTick, setPauseTick] = useState(0);
  const notifiedRef = useRef(new Set());
  const dismissedRef = useRef(loadDismissedIds());
  // Open-card ref — queue rebuilds bail mid-tap without re-arming effects.
  const currentTickRef = useRef(null);
  currentTickRef.current = current;

  const today = todayStr();

  const markDismissed = useCallback((item) => {
    const k = itemKey(item);
    if (!k || k === "overflow") return;
    dismissedRef.current.add(k);
    persistDismissedIds(dismissedRef.current);
  }, []);

  /** One-at-a-time: mark closed items so rebuild does not re-open them. */
  const takeNext = useCallback((q, closedItem, { showNext = true } = {}) => {
    if (closedItem) {
      const k = itemKey(closedItem);
      if (k && k !== "overflow") {
        dismissedRef.current.add(k);
        persistDismissedIds(dismissedRef.current);
      }
    }
    const rest = filterDismissed(q, dismissedRef.current);
    if (!showNext) {
      setCurrent(null);
      return rest;
    }
    // User closed this card — show the next one alone (never stack).
    setCurrent(rest[0] || null);
    return rest;
  }, []);

  const dismissForWork = useCallback(({ keepReminderReturn = false } = {}) => {
    beginPromptWorkPause();
    if (!keepReminderReturn) clearReminderReturn();
    setHiddenForNav(true);
    setSubSheet(null);
    setQueue((q) => {
      const closed = q[0] || current;
      // Leave the queue for later — do not pop the next card over work UI.
      return takeNext(q.slice(1), closed, { showNext: false });
    });
  }, [current, takeNext]);

  const dismissReminderPopup = useCallback(
    ({ keepReminderReturn = false, openSubSheet = null } = {}) => {
      beginPromptWorkPause();
      if (!keepReminderReturn) clearReminderReturn();
      setQueue((q) => {
        const closed = q[0] || current;
        markDismissed(closed);
        const rest = filterDismissed(q.slice(1), dismissedRef.current);
        setCurrent(null); // never immediately re-cover with the next card
        return rest;
      });
      if (openSubSheet) {
        setSubSheet(openSubSheet);
      } else {
        setSubSheet(null);
        setHiddenForNav(true);
      }
    },
    [current, markDismissed]
  );

  const openCreateJobFromReminder = useCallback(
    (event, suggestions) => {
      dismissReminderPopup({
        openSubSheet: {
          kind: "createJob",
          event,
          suggestions,
        },
      });
    },
    [dismissReminderPopup]
  );

  useEffect(() => {
    if (IS_TEST) return;
    const touch = () => touchPromptActivity();
    const kinds = ["pointerdown", "keydown", "scroll", "touchstart"];
    kinds.forEach((k) => window.addEventListener(k, touch, { passive: true }));
    return () => kinds.forEach((k) => window.removeEventListener(k, touch));
  }, []);

  useEffect(() => {
    const iv = setInterval(() => setPauseTick((t) => t + 1), IS_TEST ? 500 : 5000);
    return () => clearInterval(iv);
  }, []);

  useEffect(() => {
    if (!isRemindersPaused()) return;
    setCurrent(null);
    setQueue([]);
    setSubSheet(null);
  }, [pauseTick]);

  // After Verify finishes (and hold lifts), rebuild queue so still-needed items can pop back.
  useEffect(() => {
    const onVerifyDone = () => {
      if (IS_TEST || shouldSuppressPrompts() || isRemindersPaused()) return;
      if (hasBlockingActionSheet()) return;
      if (currentTickRef.current) return;
      const q = filterDismissed(
        buildPromptQueue(deferredEvents, deferredJobs, today, new Date(), commands),
        dismissedRef.current
      );
      startTransition(() => {
        setQueue(q);
        setCurrent((c) => c || q[0] || null);
      });
      setHiddenForNav(false);
    };
    window.addEventListener("lepro-reminder-verify-done", onVerifyDone);
    return () => window.removeEventListener("lepro-reminder-verify-done", onVerifyDone);
  }, [deferredEvents, deferredJobs, today, commands]);

  useEffect(() => {
    const restore = () => {
      if (shouldSuppressPrompts()) return;
      if (hasBlockingActionSheet()) return;
      setHiddenForNav(false);
    };
    window.addEventListener(RESTORE_REMINDER_EVENT, restore);
    return () => window.removeEventListener(RESTORE_REMINDER_EVENT, restore);
  }, []);

  useEffect(() => {
    if (IS_TEST || shouldSuppressPrompts()) return;
    if (!hiddenForNav) return;
    if (hasBlockingActionSheet()) return;
    if (currentTickRef.current) return;
    setHiddenForNav(false);
    const q = filterDismissed(
      buildPromptQueue(deferredEvents, deferredJobs, today, new Date(), commands),
      dismissedRef.current
    );
    startTransition(() => {
      setQueue(q);
      // Only show next if nothing is currently open — never re-stack.
      setCurrent((c) => c || q[0] || null);
    });
  }, [pauseTick, hiddenForNav, deferredEvents, deferredJobs, today, commands]);

  const clearNotified = useCallback((eventIds) => {
    for (const id of eventIds || []) notifiedRef.current.delete(id);
  }, []);

  const notifyDueItem = useCallback(
    (item) => {
      if (!item?.event?.id || notifiedRef.current.has(item.event.id)) return;
      const title =
        item.kind === "must_today_nudge"
          ? "Must-do today"
          : item.kind === "scheduled_reminder"
            ? "Reminder"
            : item.kind === "inspection"
              ? "Inspection"
              : "Follow-up";
      const body =
        item.state?.nudge ||
        item.state?.note ||
        item.event?.summary ||
        generateReminderNudge({ event: item.event, job: item.job, userNote: item.state?.note, today });
      notifyReminderDue({ title, body, eventId: item.event.id });
      notifiedRef.current.add(item.event.id);
    },
    [today]
  );

  const notifyDueItemRef = useRef(notifyDueItem);
  notifyDueItemRef.current = notifyDueItem;

  // Register *before paint* (extra to Sheet's after-paint register) so jobs
  // apply yields while Unsent Invoice / reminder cards are open — same pattern
  // as the Where-does-it-go payment card (Levi 2026-09-02).
  useLayoutEffect(() => {
    if (IS_TEST || !current) return undefined;
    return registerSheet();
  }, [current && itemKey(current)]); // eslint-disable-line react-hooks/exhaustive-deps

  const refreshQueue = useCallback(() => {
    // Unsent invoice cards need jobs, not events — don't wait on calendar.
    if (loading && !(deferredJobs?.length || deferredEvents?.length)) return;
    // Open reminder stays live — never re-scan mid-tap.
    if (currentTickRef.current) return;
    const run = () => {
      if (currentTickRef.current) return;
      const q = filterDismissed(
        buildPromptQueue(deferredEvents, deferredJobs, today, new Date(), commands),
        dismissedRef.current
      );
      startTransition(() => {
        setQueue(q);
        setCurrent((c) => c || (hasBlockingActionSheet() ? null : q[0] || null));
      });
    };
    if (typeof requestIdleCallback === "function") requestIdleCallback(run, { timeout: 800 });
    else setTimeout(run, 0);
  }, [deferredEvents, deferredJobs, loading, today, commands]);

  useEffect(() => {
    if (IS_TEST) return;
    // Keep an already-open Unsent / reminder card live during board refresh —
    // do not sync-scan ~4k jobs on every jobs tick while Levi is tapping
    // (same freeze as Where-does-it-go — Levi 2026-09-02).
    if (currentTickRef.current) return;
    // Only wait on loading when we have nothing painted yet.
    if (loading && !(deferredJobs?.length || deferredEvents?.length)) return;
    askReminderNotifyPermission();
    let cancelled = false;
    const run = () => {
      if (cancelled || currentTickRef.current) return;
      const q = filterDismissed(
        buildPromptQueue(deferredEvents, deferredJobs, today, new Date(), commands),
        dismissedRef.current
      );
      if (cancelled || currentTickRef.current) return;
      startTransition(() => {
        setQueue(q);
        setCurrent((c) => c || (hasBlockingActionSheet() ? null : q[0] || null));
      });
      if (q.length && !sessionAlreadyPrompted()) markSessionPrompted();
    };
    // Two frames so the sheet paints + touch attaches before the scan.
    let idleId = 0;
    let t = 0;
    let raf = 0;
    const kick = () => {
      if (typeof requestIdleCallback === "function") {
        idleId = requestIdleCallback(run, { timeout: 1200 });
      } else {
        t = setTimeout(run, 48);
      }
    };
    if (typeof requestAnimationFrame === "function") {
      raf = requestAnimationFrame(() => {
        raf = requestAnimationFrame(kick);
      });
    } else {
      kick();
    }
    return () => {
      cancelled = true;
      if (raf && typeof cancelAnimationFrame === "function") cancelAnimationFrame(raf);
      if (idleId && typeof cancelIdleCallback === "function") cancelIdleCallback(idleId);
      if (t) clearTimeout(t);
    };
  }, [loading, deferredEvents, deferredJobs, today, commands]);

  // NO pauseTick / current dep: with them in the dep array this effect
  // re-armed (and ran O(events×jobs) buildPromptQueue) every 5s forever —
  // the "30s" interval below never actually fired (perf audit Batch C).
  useEffect(() => {
    if (IS_TEST) return;
    const tick = () => {
      if (shouldSuppressPrompts()) return;
      if (hasBlockingActionSheet() && !currentTickRef.current) return;
      // Don't freeze an open Unsent card with a sync 4k-job scan.
      if (currentTickRef.current) return;
      const q = filterDismissed(
        buildPromptQueue(deferredEvents, deferredJobs, today, new Date(), commands),
        dismissedRef.current
      );
      const dueNow = q.filter((x) => x.kind === "must_today_nudge" || x.kind === "scheduled_reminder");
      if (!dueNow.length) return;
      dueNow.forEach((x) => notifyDueItemRef.current(x));
      if (!currentTickRef.current && !hasBlockingActionSheet()) {
        setCurrent(dueNow[0]);
        setQueue((prev) => {
          const rest = prev.filter(
            (x) =>
              x.kind !== "must_today_nudge" &&
              x.kind !== "scheduled_reminder" &&
              x.kind !== "overflow"
          );
          return applyPromptQueueCap([...dueNow, ...rest]);
        });
      }
    };
    tick();
    const iv = setInterval(tick, 30_000);
    return () => clearInterval(iv);
  }, [deferredEvents, deferredJobs, today, commands]);

  const openEmailFromReminder = useCallback((emailKind, job) => {
    if (!job?.id) return;
    beginPromptWorkPause();
    setSubSheet({ kind: "email", emailKind: emailKind || "estimate", job });
  }, []);

  const handleBatchSnooze = useCallback(
    (eventIds, minutes) => {
      batchSnoozeReminders(eventIds, minutes);
      clearNotified(eventIds);
      for (const id of eventIds || []) {
        dismissedRef.current.add(String(id));
      }
      persistDismissedIds(dismissedRef.current);
      showToast("Snoozed " + eventIds.length + " reminders for " + formatSnoozeDuration(minutes));
      setQueue((q) => {
        const rest = filterDismissed(
          q.filter((x) => !eventIds.includes(x.event?.id)),
          dismissedRef.current
        );
        setCurrent((c) => (c && eventIds.includes(c.event?.id) ? rest[0] || null : c));
        return rest;
      });
    },
    [clearNotified, showToast]
  );

  const advance = useCallback(() => {
    setSubSheet(null);
    setQueue((q) => {
      const closed = q[0] || current;
      // One at a time: close this card, then (optionally) show the next alone.
      return takeNext(q.slice(1), closed, { showNext: true });
    });
  }, [current, takeNext]);

  /** Global pause from inside a popup — clear every open reminder, not just this one. */
  const handlePauseAll = useCallback(() => {
    setCurrent(null);
    setQueue([]);
    setSubSheet(null);
    setHiddenForNav(false);
  }, []);

  if ((hiddenForNav || shouldSuppressPrompts() || isRemindersPaused()) && !subSheet) return null;

  if (!current && !subSheet) return null;

  if (subSheet?.kind === "createJob") {
    return (
      <CreateJobFromEventSheet
        event={subSheet.event}
        suggestions={subSheet.suggestions}
        onClose={() => setSubSheet(null)}
        onLinked={() => {
          allocateNextStep(subSheet.event.id, "create_job_linked");
        }}
        onCreateNew={() => {
          allocateNextStep(subSheet.event.id, "create_job_new");
        }}
      />
    );
  }

  if (subSheet?.kind === "email" && subSheet.job) {
    return (
      <AppointmentEmailSheet
        job={subSheet.job}
        emailKind={subSheet.emailKind}
        title={subSheet.emailKind === "invoice" ? "Payment reminder email" : "Estimate follow-up email"}
        onClose={() => setSubSheet(null)}
      />
    );
  }

  if (subSheet?.kind === "remind") {
    return (
      <RemindMeSheet
        event={subSheet.event}
        job={subSheet.job}
        onClose={() => setSubSheet(null)}
        onSaved={advance}
        dismissForWork={dismissForWork}
      />
    );
  }

  if (subSheet?.kind === "reschedule") {
    return (
      <RescheduleReminderSheet
        event={subSheet.event}
        state={subSheet.state}
        job={subSheet.job}
        onClose={() => setSubSheet(null)}
        onSaved={advance}
      />
    );
  }

  if (!current) return null;

  if (current.kind === "overflow") {
    return (
      <OverflowRemindersSheet
        remaining={current.remaining || 0}
        total={current.total || 0}
        message={current.message}
        onClose={advance}
        onOpenReminders={() => {
          setCurrent(null);
          setQueue([]);
          setSubSheet(null);
          beginPromptWorkPause();
          nav("/reminders");
        }}
      />
    );
  }

  if (current.kind === "must_today_nudge") {
    return (
      <MustTodayNudgeSheet
        event={current.event}
        state={current.state}
        job={current.job}
        queue={queue}
        onClose={advance}
        onDone={advance}
        onSnooze={() => clearNotified([current.event.id])}
        onBatchSnooze={handleBatchSnooze}
        dismissForWork={dismissForWork}
        onPauseAll={handlePauseAll}
        onReschedule={() =>
          setSubSheet({
            kind: "reschedule",
            event: current.event,
            state: current.state,
            job: current.job,
          })
        }
      />
    );
  }

  if (current.kind === "scheduled_reminder") {
    const schedCandidates =
      current.candidates || suggestJobsForEvent(current.event, jobs) || [];
    return (
      <ScheduledReminderSheet
        event={current.event}
        state={current.state}
        job={current.job}
        candidates={schedCandidates}
        queue={queue}
        onClose={advance}
        onDone={advance}
        onSnooze={() => clearNotified([current.event.id])}
        onBatchSnooze={handleBatchSnooze}
        dismissForWork={dismissForWork}
        onPauseAll={handlePauseAll}
        onCreateJob={() => openCreateJobFromReminder(current.event, schedCandidates)}
        onEmail={(kind, emailJob) => openEmailFromReminder(kind, emailJob || current.job)}
        onReschedule={() =>
          setSubSheet({
            kind: "remind",
            event: current.event,
            job: current.job,
          })
        }
      />
    );
  }

  if (current.kind === "inspection") {
    return (
      <InspectionReminderSheet
        event={current.event}
        when={current.when}
        job={current.job}
        onClose={advance}
        onDone={advance}
        dismissForWork={dismissForWork}
        onPauseAll={handlePauseAll}
      />
    );
  }

  if (current.kind === "unsent_doc") {
    return (
      <UnsentDocSheet
        job={current.job}
        docKind={current.docKind}
        docNo={current.docNo}
        onClose={advance}
        onDone={advance}
        dismissForWork={dismissForWork}
        onPauseAll={handlePauseAll}
      />
    );
  }

  if (current.kind === "service_call") {
    const linked = current.job || linkedJobForEvent(current.event, jobs);
    return (
      <ServiceCallSheet
        event={current.event}
        job={linked}
        assessment={current.assessment}
        commands={commands}
        suggestions={current.suggestions}
        onClose={advance}
        onDone={advance}
        dismissForWork={dismissForWork}
        onPauseAll={handlePauseAll}
        onCreateJob={() => openCreateJobFromReminder(current.event, current.suggestions)}
        onEmail={(kind, emailJob) => openEmailFromReminder(kind, emailJob || linked)}
        onRemind={() =>
          setSubSheet({
            kind: "remind",
            event: current.event,
            job: linked,
          })
        }
      />
    );
  }

  return null;
}