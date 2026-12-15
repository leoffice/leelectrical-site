// Worker Time Tracking v1 rules. Preview only. CHS stays on QuickBooks Time.

export const GPS_FLAG_MILES = 0.5;
export const CLOCK_SKEW_FLAG_MS = 10 * 60 * 1000;
export const MISSED_CAP_MS = 12 * 60 * 60 * 1000;

const MILES_PER_METER = 1 / 1609.344;

/** Monday 00:00 local for the week that contains ts. */
export function startOfPayWeek(ts = Date.now()) {
  const d = new Date(ts);
  d.setHours(0, 0, 0, 0);
  const mondayOffset = (d.getDay() + 6) % 7;
  d.setDate(d.getDate() - mondayOffset);
  return d.getTime();
}

export function nextLocalMidnight(ts) {
  const d = new Date(ts);
  d.setHours(24, 0, 0, 0);
  return d.getTime();
}

/** Missed clock-out ends at 12 hours or local midnight, whichever is first. */
export function missedClockOutAt(startedAt) {
  return Math.min(startedAt + MISSED_CAP_MS, nextLocalMidnight(startedAt));
}

export function haversineMiles(a, b) {
  if (!a || !b) return null;
  const lat1 = (a.lat * Math.PI) / 180;
  const lat2 = (b.lat * Math.PI) / 180;
  const dLat = lat2 - lat1;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.min(1, Math.sqrt(h))) * MILES_PER_METER;
}

export function gpsFlag(punch, jobPoint) {
  const miles = haversineMiles(punch, jobPoint);
  if (miles == null) return { flagged: false, miles: null, reason: "no-fix" };
  return {
    flagged: miles > GPS_FLAG_MILES,
    miles,
    reason: miles > GPS_FLAG_MILES ? "over-half-mile" : "ok",
  };
}

/** Device time is the punch. Flag when it and the server disagree by more than 10 minutes. */
export function resolvePunchTime(deviceAt, serverAt) {
  const skewMs = Math.abs((deviceAt || 0) - (serverAt || 0));
  return {
    at: deviceAt,
    deviceAt,
    serverAt,
    skewMs,
    flagged: skewMs > CLOCK_SKEW_FLAG_MS,
  };
}

/**
 * Offline punches that belong together become one shift.
 * A lone offline in stays open. A later offline out closes it.
 */
export function foldOfflineQueue(events) {
  const shifts = [];
  let open = null;
  for (const ev of events || []) {
    if (ev.type === "in") {
      if (open) shifts.push(open);
      open = { in: ev, out: null, offline: !!ev.offline };
    } else if (ev.type === "out" && open) {
      open = { ...open, out: ev, offline: open.offline || !!ev.offline };
      shifts.push(open);
      open = null;
    }
  }
  if (open) shifts.push(open);
  return shifts;
}

export function canEditPunch({ role, status, isPast }) {
  if (status === "locked") return false;
  if (role === "worker") return !isPast && status !== "approved";
  if (role === "levi") return status !== "locked";
  return false;
}

export function canApprove(role) {
  return role === "levi";
}

export function canUnlock(role) {
  return role === "levi";
}

export function auditEntry({ actorId, action, before, after, at = Date.now() }) {
  return { actorId, action, before, after, at };
}

/** Columns on the weekly CHS hours sheet Levi sends. Weekend days stay off the sheet. */
export const CHS_COLUMNS = [
  "Team member",
  "Mon",
  "Tue",
  "Wed",
  "Thu",
  "Fri",
  "Regular",
  "OT (1.5X)",
  "Total paid",
];

export function chsColumnMatch(headers) {
  const got = (headers || []).map((h) => String(h).trim());
  const missing = CHS_COLUMNS.filter((c) => !got.includes(c));
  return { pass: missing.length === 0, missing, expected: CHS_COLUMNS };
}

const REGULAR_MS = 40 * 60 * 60 * 1000;

function hoursFromMs(ms) {
  return Math.round((Math.max(0, ms) / 3600000) * 100) / 100;
}

/** Headers read off the CHS payroll PDF, in sheet order. */
export const CHS_PDF_HEADERS = [
  "Team member",
  "Mon",
  "Tue",
  "Wed",
  "Thu",
  "Fri",
  "Regular",
  "OT (1.5X)",
  "Total paid",
];

export function createClockState() {
  return { open: null, shifts: [], flags: [] };
}

export function pinAccepted(entered, expected) {
  const a = String(entered ?? "");
  const b = String(expected ?? "");
  return b.length >= 4 && a === b;
}

/**
 * One punch on the clock. switch closes the open job and opens the next.
 * Device time is the punch time. A GPS or clock skew only raises a flag.
 */
export function clockPunch(state, event) {
  const next = {
    open: state?.open || null,
    shifts: [...(state?.shifts || [])],
    flags: [...(state?.flags || [])],
  };
  const time = resolvePunchTime(event.deviceAt, event.serverAt);
  const where = gpsFlag(
    event.lat == null ? null : { lat: event.lat, lng: event.lng },
    event.jobPoint,
  );
  if (time.flagged) next.flags.push({ type: "skew", at: time.at });
  if (where.flagged) next.flags.push({ type: "gps", at: time.at, miles: where.miles });
  const punch = {
    type: event.type,
    employeeId: event.employeeId,
    jobId: event.jobId,
    at: time.at,
    offline: !!event.offline,
  };
  if (event.type === "out") {
    if (next.open) {
      next.shifts.push({ ...next.open, out: punch });
      next.open = null;
    }
    return next;
  }
  if (event.type === "switch" && next.open) {
    next.shifts.push({ ...next.open, out: punch });
    next.open = null;
  }
  if (event.type === "in" || event.type === "switch") {
    next.open = { in: punch, out: null };
  }
  return next;
}

/** An open punch still running past the cap is a missed clock-out, and Levi can edit it. */
export function missedClockOutFlag(openShift, now) {
  if (!openShift?.in || openShift.out) return null;
  const suggestedOut = missedClockOutAt(openShift.in.at);
  if (now < suggestedOut) return null;
  return { flagged: true, suggestedOut, editable: true };
}

/**
 * Monday–Friday hours sheet in the same columns as the CHS payroll PDF.
 * Weekend punches stay off the sheet. Over 40 hours in the week is OT at 1.5.
 */
export function buildChsWeek(entries, employees, weekStart = startOfPayWeek()) {
  const days = [0, 1, 2, 3, 4].map((i) => {
    const d = new Date(weekStart);
    d.setDate(d.getDate() + i);
    return d.getTime();
  });
  const rows = (employees || []).map((emp) => {
    const dayMs = [0, 0, 0, 0, 0];
    for (const e of entries || []) {
      if (e.employeeId !== emp.id) continue;
      const t = e.startedAt || e.endedAt || 0;
      const day = new Date(t);
      day.setHours(0, 0, 0, 0);
      const idx = days.indexOf(day.getTime());
      if (idx < 0) continue;
      dayMs[idx] += e.durationMs || 0;
    }
    const totalMs = dayMs.reduce((n, ms) => n + ms, 0);
    const regularMs = Math.min(totalMs, REGULAR_MS);
    const otMs = Math.max(0, totalMs - REGULAR_MS);
    return {
      teamMember: emp.name || "",
      days: dayMs.map(hoursFromMs),
      regular: hoursFromMs(regularMs),
      ot: hoursFromMs(otMs),
      totalPaid: hoursFromMs(totalMs),
    };
  });
  return { columns: CHS_COLUMNS, weekStart, rows };
}
