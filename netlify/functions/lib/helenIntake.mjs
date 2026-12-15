/** Helen intake helpers — slot math, customer match, appointment payload. */

export function digitsOnly(s) {
  return String(s || "").replace(/\D/g, "");
}

export function last10(s) {
  const d = digitsOnly(s);
  return d.length >= 10 ? d.slice(-10) : d;
}

export function phonesMatch(a, b) {
  const x = last10(a);
  const y = last10(b);
  return !!(x && y && x.length >= 7 && (x === y || x.endsWith(y) || y.endsWith(x)));
}

export function lookupPhoneFrom(body = {}) {
  return String(
    body.phone ||
      body.caller_id ||
      body.callerId ||
      body.from ||
      body.From ||
      body.phone_number ||
      "",
  ).trim();
}

export function spokenPhone(phone) {
  const d = last10(phone);
  if (d.length !== 10) return "";
  return `${d.slice(0, 3)} ${d.slice(3, 6)} ${d.slice(6)}`;
}

export function isPlaceholderName(name) {
  const n = String(name || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
  return !n || /^(caller|unknown|customer|test|n ?a|no name)$/.test(n);
}

export function shortAddress(addr) {
  const s = String(addr || "")
    .replace(/,/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!s) return "";
  const m = s.match(
    /^(\d+\s+[A-Za-z0-9.'-]+(?:\s+(?:st|street|ave|avenue|rd|road|blvd|boulevard|way|dr|drive|ln|lane|pl|place|ct|court|hwy|highway|pkwy|pkway|parkway|ter|terrace))?)/i,
  );
  return m ? m[1] : s.split(" ").slice(0, 3).join(" ");
}

export function spokenConfirm({ found, name, address, callerId, byName } = {}) {
  if (!found) return "";
  const spokenId = spokenPhone(callerId);
  const who = isPlaceholderName(name) ? "" : String(name || "").trim();
  const place = shortAddress(address);
  // Name first. Never use the house number as the identity ("homeowner at 189").
  if (!who) {
    return place
      ? `May I have your name? Are you calling regarding ${place}, or is this a new service?`
      : "May I have your name?";
  }
  const bits = [];
  if (byName && spokenId) bits.push(`I see from your caller ID.`);
  bits.push(`Am I talking to ${who}?`);
  if (place) bits.push(`Are you calling regarding ${place}, or is this a new service?`);
  return bits.join(" ").trim();
}

export function namesLooseMatch(a, b) {
  const x = String(a || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
  const y = String(b || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
  if (!x || !y) return false;
  if (x === y) return true;
  const xt = x.split(/\s+/);
  const yt = y.split(/\s+/);
  return xt.some((t) => t.length >= 3 && yt.includes(t));
}

const NY = "America/New_York";

/** Wall-clock parts in America/New_York. */
export function nyParts(date = new Date()) {
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone: NY,
    weekday: "short",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  const map = {};
  for (const p of fmt.formatToParts(date)) {
    if (p.type !== "literal") map[p.type] = p.value;
  }
  const hour = map.hour === "24" ? 0 : Number(map.hour);
  return {
    weekday: map.weekday,
    year: Number(map.year),
    month: Number(map.month),
    day: Number(map.day),
    hour,
    minute: Number(map.minute),
    ymd: `${map.year}-${map.month}-${map.day}`,
  };
}

/** First start 9:30, then on-the-hour 10–17. Last start 17:00. */
export const SLOT_STARTS = [
  [9, 30],
  [10, 0],
  [11, 0],
  [12, 0],
  [13, 0],
  [14, 0],
  [15, 0],
  [16, 0],
  [17, 0],
];

export function pad2(n) {
  return String(n).padStart(2, "0");
}

export function ymdAddDays(ymd, days) {
  const [y, m, d] = String(ymd).split("-").map(Number);
  const utc = Date.UTC(y, m - 1, d + days);
  const dt = new Date(utc);
  return `${dt.getUTCFullYear()}-${pad2(dt.getUTCMonth() + 1)}-${pad2(dt.getUTCDate())}`;
}

export function weekdayOfYmd(ymd) {
  const [y, m, d] = String(ymd).split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0 Sun … 6 Sat
}

export function isClosedDay(ymd, { emergencySunday = false } = {}) {
  const w = weekdayOfYmd(ymd);
  if (w === 6) return true; // Saturday
  if (w === 0) return !emergencySunday;
  return false;
}

export function parseClock(raw) {
  const s = String(raw || "").trim().toLowerCase().replace(/\./g, "");
  if (!s) return null;
  let ampm = "";
  let rest = s;
  if (/\b(a\s*m|am)\b/.test(s)) {
    ampm = "am";
    rest = s.replace(/\b(a\s*m|am)\b/, "").trim();
  } else if (/\b(p\s*m|pm)\b/.test(s)) {
    ampm = "pm";
    rest = s.replace(/\b(p\s*m|pm)\b/, "").trim();
  }
  const m = rest.match(/^(\d{1,2})(?::(\d{2}))?$/);
  if (!m) return null;
  let h = Number(m[1]);
  const min = m[2] != null ? Number(m[2]) : 0;
  if (!Number.isFinite(h) || h > 23 || min > 59) return null;
  if (ampm === "am") {
    if (h === 12) h = 0;
  } else if (ampm === "pm") {
    if (h < 12) h += 12;
  }
  return { hour: h, minute: min };
}

export function parseDateWord(raw, todayYmd) {
  const s = String(raw || "").trim().toLowerCase();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  if (s === "today") return todayYmd;
  if (s === "tomorrow") return ymdAddDays(todayYmd, 1);
  const days = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
  const idx = days.indexOf(s);
  if (idx >= 0) {
    const todayW = weekdayOfYmd(todayYmd);
    let add = (idx - todayW + 7) % 7;
    if (add === 0) add = 7;
    return ymdAddDays(todayYmd, add);
  }
  return "";
}

function parseNyDateTime(raw) {
  const s = String(raw || "").trim();
  if (!s) return NaN;
  const direct = Date.parse(s);
  if (Number.isFinite(direct)) return direct;
  const m = s.match(/^(\d{4}-\d{2}-\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?/);
  if (!m) return NaN;
  return Date.parse(`${m[1]}T${m[2]}:${m[3]}:${m[4] || "00"}-04:00`);
}

export function eventMs(ev) {
  const startRaw = ev?.start || ev?.dateTime || "";
  const endRaw = ev?.end || "";
  const start = parseNyDateTime(startRaw);
  if (!Number.isFinite(start)) return null;
  let end = parseNyDateTime(endRaw);
  if (!Number.isFinite(end)) end = start + 60 * 60 * 1000;
  return { start, end };
}

export function slotMs(ymd, hour, minute) {
  const start = Date.parse(`${ymd}T${pad2(hour)}:${pad2(minute)}:00-04:00`);
  // -04:00 is EDT. Fall back via ISO if parse fails (DST).
  if (!Number.isFinite(start)) {
    const guess = Date.parse(`${ymd}T${pad2(hour)}:${pad2(minute)}:00`);
    return Number.isFinite(guess)
      ? { start: guess, end: guess + 60 * 60 * 1000 }
      : null;
  }
  return { start, end: start + 60 * 60 * 1000 };
}

export function overlaps(a, b) {
  if (!a || !b) return false;
  return a.start < b.end && b.start < a.end;
}

export function spokenHour(hour, minute) {
  const h12 = hour % 12 || 12;
  const ap = hour >= 12 ? "pm" : "am";
  if (minute) return `${h12}:${pad2(minute)} ${ap}`;
  return `${h12} ${ap}`;
}

/** Clock without AM/PM — "9:30", "12", "2". Never "4:00". */
export function spokenHourShort(hour, minute) {
  const h12 = hour % 12 || 12;
  return minute ? `${h12}:${pad2(minute)}` : `${h12}`;
}

function spokenWindowBit(w) {
  if (w.start.time === w.end.time) return `at ${w.start.spokenShort}`;
  return `${w.start.spokenShort} to ${w.end.spokenShort}`;
}

/** True when a Dial to Levi was voicemail / miss — do not hang up the caller. */
export function dialWasMiss({ status, durationSec, answeredBy } = {}) {
  const st = String(status || "").toLowerCase();
  const by = String(answeredBy || "").toLowerCase();
  if (by.startsWith("machine") || by === "fax") return true;
  if (["busy", "no-answer", "failed", "canceled", "machine", "timeout"].includes(st)) return true;
  // Do not treat short "completed" as a miss. 22:57 Levi answered (4s) and
  // duration<18 bounced him back to Helen. Voicemail vs pickup is not duration.
  return false;
}

/** Human window speech — "9", "2", "4". Levi: 9 to 12, not 9:30 AM. */
export function spokenHourHuman(hour, _minute) {
  return String(hour % 12 || 12);
}

export function spokenOrdinal(n) {
  const v = Number(n);
  const d = v % 10;
  const t = v % 100;
  const suf = t >= 11 && t <= 13 ? "th" : d === 1 ? "st" : d === 2 ? "nd" : d === 3 ? "rd" : "th";
  return `${v}${suf}`;
}

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export function spokenDay(ymd, todayYmd) {
  if (ymd === todayYmd) return "today";
  if (ymd === ymdAddDays(todayYmd, 1)) return "tomorrow";
  return WEEKDAYS[weekdayOfYmd(ymd)];
}

const MGMT_RE =
  /\b(manag(?:e|ement|er)|mgmt|realty|propert(?:y|ies)|llc|associates|holdings|apartments|apts\.?|housing|condo|co-?op)\b/i;

export function isManagementName(s) {
  return MGMT_RE.test(String(s || ""));
}

export const CAL_COLORS = {
  lavender: "1",
  sage: "2",
  grape: "3",
  flamingo: "4",
  banana: "5",
  tangerine: "6",
  peacock: "7",
  graphite: "8",
  blueberry: "9",
  basil: "10",
  tomato: "11",
  purple: "3",
  pink: "4",
  yellow: "5",
  orange: "6",
  gray: "8",
  grey: "8",
  blue: "9",
  green: "10",
  red: "11",
};

export function parseColor(raw) {
  const s = String(raw || "").trim().toLowerCase();
  if (!s) return "";
  if (/^\d{1,2}$/.test(s) && Number(s) >= 1 && Number(s) <= 11) return s;
  return CAL_COLORS[s] || "";
}

export function isAfterHours({ ymd, hour, minute = 0 } = {}) {
  if (!ymd) return false;
  const w = weekdayOfYmd(ymd);
  if (w === 0) return true; // Sunday emergency
  if (w === 6) return true;
  const h = Number(hour);
  const m = Number(minute) || 0;
  return h > 17 || (h === 17 && m > 0);
}

export function serviceFee({ afterHours = false } = {}) {
  const amount = afterHours ? 265 : 225;
  return {
    afterHours: !!afterHours,
    amount,
    materials: true,
    travelIncluded: true,
    spoken: afterHours
      ? "The after-hours service call fee is $265 plus materials. That includes travel time."
      : "The service call appointment fee is $225 for the first hour plus materials. That includes travel time.",
  };
}

function slotIndex(hour, minute) {
  return SLOT_STARTS.findIndex(([h, m]) => h === hour && m === minute);
}

export function eventsOnDay(events, ymd) {
  return (events || []).filter((ev) => {
    const raw = String(ev?.start || ev?.dateTime || "");
    return raw.startsWith(ymd) || raw.slice(0, 10) === ymd;
  });
}

export function publicAppointment(ev) {
  if (!ev) return null;
  const startRaw = String(ev.start || ev.dateTime || "");
  const ymd = startRaw.slice(0, 10);
  const clock = parseClock(startRaw.slice(11, 16));
  return {
    id: ev.id || ev.calEventId || "",
    summary: ev.summary || "(no title)",
    date: ymd,
    time: clock ? `${pad2(clock.hour)}:${pad2(clock.minute)}` : "",
    spoken: clock ? spokenHour(clock.hour, clock.minute) : startRaw,
    start: startRaw,
    end: ev.end || "",
    location: ev.location || "",
    colorId: ev.colorId ? String(ev.colorId) : "",
  };
}

/**
 * Group free 1-hour starts into windows, and name booked gaps.
 * Example: 1pm booked → "I have hours for tomorrow. I have an appointment. I can set an appointment between 9 and 12, or between 2 and 5."
 */
export function openWindows({
  events = [],
  fromYmd,
  todayYmd,
  days = 1,
  nowMs = Date.now(),
} = {}) {
  const today = todayYmd || fromYmd;
  const daysOut = [];
  for (let d = 0; d < days; d++) {
    const ymd = ymdAddDays(fromYmd, d);
    if (isClosedDay(ymd)) {
      daysOut.push({
        date: ymd,
        closed: true,
        windows: [],
        booked: [],
        spoken: `${spokenDay(ymd, today)} is closed.`,
      });
      continue;
    }
    const free = [];
    const booked = [];
    for (const [hour, minute] of SLOT_STARTS) {
      const slot = slotMs(ymd, hour, minute);
      if (!slot || slot.start <= nowMs) continue;
      const item = {
        hour,
        minute,
        time: `${pad2(hour)}:${pad2(minute)}`,
        spoken: spokenHour(hour, minute),
        spokenShort: spokenHourShort(hour, minute),
      };
      if (slotBusy({ events, ymd, hour, minute })) booked.push(item);
      else free.push(item);
    }
    const windows = [];
    for (const s of free) {
      const last = windows[windows.length - 1];
      if (last && slotIndex(s.hour, s.minute) === slotIndex(last.end.hour, last.end.minute) + 1) {
        last.end = s;
      } else {
        windows.push({ start: s, end: s });
      }
    }
    const winBits = windows.map((w) =>
      w.start.time === w.end.time
        ? `at ${spokenHourHuman(w.start.hour)}`
        : `between ${spokenHourHuman(w.start.hour)} and ${spokenHourHuman(w.end.hour)}`
    );
    const day = spokenDay(ymd, today);
    let spoken = "";
    if (!windows.length) {
      spoken = `I do not have open hours for ${day}.`;
    } else if (booked.length) {
      const appt = booked.length === 1 ? "I have an appointment." : "I have appointments.";
      const join =
        winBits.length === 1
          ? winBits[0]
          : winBits.slice(0, -1).join(", ") + ", or " + winBits[winBits.length - 1];
      spoken = `I have hours for ${day}. ${appt} I can set an appointment ${join}.`;
    } else {
      spoken = `I have hours for ${day}, ${winBits.join(", ")}.`;
    }
    daysOut.push({
      date: ymd,
      closed: false,
      windows: windows.map((w) => ({
        start: w.start.time,
        end: w.end.time,
        spoken: w.start.time === w.end.time ? `at ${spokenHourHuman(w.start.hour)}` : `between ${spokenHourHuman(w.start.hour)} and ${spokenHourHuman(w.end.hour)}`,
      })),
      booked: booked.map((b) => ({ time: b.time, spoken: b.spoken })),
      spoken,
    });
  }
  return daysOut;
}

export function spokenWindowsLine(daysOut) {
  const open = (daysOut || []).filter((d) => !d.closed && (d.windows || []).length);
  if (!open.length) {
    const first = (daysOut || [])[0];
    return (first && first.spoken) || "I do not have open hours right now.";
  }
  return open.map((d) => d.spoken).join(" ");
}

export function openSlots({ events = [], fromYmd, days = 7, limit = 8, nowMs = Date.now() } = {}) {
  const busy = (events || []).map(eventMs).filter(Boolean);
  const out = [];
  for (let d = 0; d < days && out.length < limit; d++) {
    const ymd = ymdAddDays(fromYmd, d);
    if (isClosedDay(ymd)) continue;
    for (const [hour, minute] of SLOT_STARTS) {
      if (out.length >= limit) break;
      const slot = slotMs(ymd, hour, minute);
      if (!slot) continue;
      if (slot.start <= nowMs) continue;
      if (busy.some((b) => overlaps(slot, b))) continue;
      out.push({
        date: ymd,
        time: `${pad2(hour)}:${pad2(minute)}`,
        spoken: spokenHour(hour, minute),
        start: `${ymd}T${pad2(hour)}:${pad2(minute)}`,
        end: `${ymd}T${pad2(hour + 1)}:${pad2(minute)}`,
        label: `${ymd} ${spokenHour(hour, minute)} (1 hour)`,
      });
    }
  }
  return out;
}

export function slotBusy({ events = [], ymd, hour, minute }) {
  const slot = slotMs(ymd, hour, minute);
  if (!slot) return true;
  return (events || []).map(eventMs).filter(Boolean).some((b) => overlaps(slot, b));
}

export function matchCustomers(customers, { phone = "", name = "", email = "" } = {}) {
  const list = customers || [];
  const scored = [];
  for (const c of list) {
    let s = 0;
    if (phone && phonesMatch(c.phone, phone)) s += 10;
    if (email && String(c.email || "").toLowerCase() === String(email).toLowerCase()) s += 8;
    const hay = [c.name, c.personName, c.businessName, c.companyName].filter(Boolean).join(" ");
    if (name && namesLooseMatch(hay, name)) s += 4;
    if (name && isManagementName(hay) && namesLooseMatch(hay, name)) s += 2;
    if (s) scored.push({ ...c, _s: s });
  }
  scored.sort((a, b) => b._s - a._s);
  return scored.slice(0, 5).map(({ _s, ...c }) => c);
}

export function matchJobs(jobs, { phone = "", name = "" } = {}) {
  const list = jobs || [];
  const out = [];
  for (const j of list) {
    if (j?._archived || j?._deleted) continue;
    let s = 0;
    if (phone && phonesMatch(j.phone, phone)) s += 10;
    const hay = [j.customer, j.personName, j.businessName].filter(Boolean).join(" ");
    if (name && namesLooseMatch(hay, name)) s += 4;
    if (s) out.push({ job: j, s });
  }
  out.sort((a, b) => b.s - a.s);
  return out.slice(0, 5).map((x) => x.job);
}

export function publicCustomer(c) {
  if (!c) return null;
  const businessName = c.businessName || c.companyName || "";
  const name = c.personName || c.name || businessName || "";
  return {
    name,
    businessName,
    phone: c.phone || "",
    email: c.email || "",
    address: c.billingAddress || c.address || c.serviceAddress || "",
    existing: true,
    isManagementCompany: !!(c.isManagementCompany || isManagementName(businessName) || isManagementName(name)),
  };
}

export function publicJob(j) {
  if (!j) return null;
  const businessName = j.businessName || j.companyName || "";
  const name = j.personName || j.customer || businessName || "";
  return {
    name,
    businessName,
    phone: j.phone || "",
    email: j.email || "",
    address: j.serviceAddress || j.address || "",
    existing: true,
    isManagementCompany: !!(j.isManagementCompany || isManagementName(businessName) || isManagementName(name)),
    superPhone: j.superPhone || "",
    lockbox: j.lockbox || "",
    accessNotes: j.accessNotes || "",
  };
}

/** Drop Bland analysis leaking a clock hour into the apartment field. */
export function sanitizeApt(apt) {
  const s = String(apt || "").trim();
  if (!s) return "";
  if (/^\d{1,2}:\d{2}$/.test(s)) return "";
  if (/^(am|pm)$/i.test(s)) return "";
  if (/^\d{5}(-\d{4})?$/.test(s)) return "";
  return s;
}

export function helenSlotKey({ phone = "", start = "", callId = "" } = {}) {
  const hm = String(start || "").replace(" ", "T").slice(0, 16);
  const p = last10(phone) || "nophone";
  if (callId) return `helen-cal-${String(callId).slice(0, 36)}`;
  return `helen-cal-${p}-${hm}`;
}

export function findExistingHelenBook(jobs = [], { phone = "", start = "", callId = "", name = "" } = {}) {
  const startKey = String(start || "").replace(" ", "T").slice(0, 16);
  const p = last10(phone);
  const who = String(name || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
  return (jobs || []).find((j) => {
    if (!j || j._archived || j._deleted) return false;
    if (callId && String(j.helenCallId || "") === String(callId)) return true;
    const slot = String(j.helenSlot || j.start || "").replace(" ", "T").slice(0, 16);
    if (!startKey || slot !== startKey) return false;
    if (p && phonesMatch(j.phone, phone)) return true;
    const hay = [j.customer, j.personName, j.businessName].filter(Boolean).join(" ").toLowerCase();
    return !!(who && hay && namesLooseMatch(hay, who));
  }) || null;
}

export function shouldBookFromWebhook(lead = {}) {
  if (lead.bookedOnCall) return false;
  return !!(lead.date && lead.time);
}

export function appointmentPayload({
  name,
  phone,
  email,
  address,
  apt,
  issue,
  start,
  companyName,
  billingName,
  billingAddress,
  billingEmail,
  techNotes,
  superPhone,
  lockbox,
  accessNotes,
  colorId,
}) {
  const cust = String(name || "").trim() || "Caller";
  const unit = sanitizeApt(apt);
  const loc = [address, unit ? `Apt ${unit}` : ""].filter(Boolean).join(", ");
  const lines = [`Customer: ${cust}`];
  if (phone) lines.push(`Phone: ${phone}`);
  if (email) lines.push(`Email: ${email}`);
  lines.push("");
  lines.push(issue ? `Service call: ${issue}` : "Service call.");
  if (companyName) lines.push(`Company: ${companyName}`);
  if (billingName || billingAddress || billingEmail) {
    lines.push("");
    lines.push("Billing:");
    if (billingName) lines.push(`- ${billingName}`);
    if (billingAddress) lines.push(`- ${billingAddress}`);
    if (billingEmail) lines.push(`- ${billingEmail}`);
  }
  if (superPhone || lockbox || accessNotes) {
    lines.push("");
    lines.push("Access:");
    if (superPhone) lines.push(`- Super: ${superPhone}`);
    if (lockbox) lines.push(`- Lockbox: ${lockbox}`);
    if (accessNotes) lines.push(`- ${accessNotes}`);
  }
  if (techNotes) {
    lines.push("");
    lines.push("Notes for technician / office:");
    lines.push(String(techNotes));
  }
  lines.push("");
  lines.push("Notes:");
  lines.push("- Source: Helen phone");
  const startIso = String(start || "").replace(" ", "T");
  const [ymd, hm] = startIso.split("T");
  const [hh, mm] = (hm || "09:00").split(":");
  const endH = Number(hh) + 1;
  return {
    summary: `Service call — ${cust}`.slice(0, 40),
    start: `${ymd}T${pad2(Number(hh))}:${pad2(Number(mm) || 0)}`,
    end: `${ymd}T${pad2(endH)}:${pad2(Number(mm) || 0)}`,
    location: loc,
    description: lines.join("\n"),
    reminders: [{ label: "1h", minutes: 60 }],
    ...(parseColor(colorId) ? { colorId: parseColor(colorId) } : {}),
  };
}

/** Pull a lead out of a Bland post-call payload (or a tool body). */
export function extractCallLead(body = {}) {
  const vars = body.variables || {};
  const analysis = body.analysis && typeof body.analysis === "object" ? body.analysis : {};
  const from = body.from || vars.from || vars.phone_number || body.phone || body.phone_number || "";
  let transcript = body.concatenated_transcript || "";
  if (!transcript && Array.isArray(body.transcripts)) {
    transcript = body.transcripts
      .map((t) => (typeof t === "string" ? t : t?.text || t?.content || ""))
      .filter(Boolean)
      .join("\n");
  }
  const issue =
    analysis.issue ||
    body.issue ||
    body.summary ||
    "";
  return {
    name: String(analysis.name || body.name || "").trim(),
    phone: String(analysis.phone || from || "").trim(),
    email: String(analysis.email || body.email || "").trim(),
    address: String(analysis.address || body.address || "").trim(),
    apt: sanitizeApt(analysis.apt || body.apt || ""),
    issue: String(issue).trim(),
    date: String(analysis.preferred_date || analysis.date || body.date || "").trim(),
    time: String(analysis.preferred_time || analysis.time || body.time || "").trim(),
    bookedOnCall: !!(analysis.booked_on_call || body.bookedOnCall || body.booked_on_call),
    companyName: String(analysis.company_name || body.companyName || "").trim(),
    billingName: String(analysis.billing_name || body.billingName || "").trim(),
    billingAddress: String(analysis.billing_address || body.billingAddress || "").trim(),
    billingEmail: String(analysis.billing_email || body.billingEmail || "").trim(),
    techNotes: String(analysis.tech_notes || body.techNotes || "").trim(),
    superPhone: String(analysis.super_phone || body.superPhone || "").trim(),
    lockbox: String(analysis.lockbox || body.lockbox || "").trim(),
    accessNotes: String(analysis.access_notes || body.accessNotes || "").trim(),
    transcript: String(transcript).slice(0, 4000),
    callId: String(body.call_id || vars.call_id || "").trim(),
    summary: String(body.summary || "").trim(),
  };
}

export function isBlandCallPayload(body = {}) {
  if (!body || typeof body !== "object") return false;
  if (body.op || body.action) return false;
  return !!(body.call_id && (body.concatenated_transcript || body.transcripts || body.from || body.inbound));
}

export function leadJob({
  name,
  phone,
  email,
  address,
  apt,
  issue,
  start,
  companyName,
  billingName,
  billingAddress,
  billingEmail,
  jobId,
  transcript,
  techNotes,
  superPhone,
  lockbox,
  accessNotes,
  callId,
}) {
  const id = jobId || `local-${Date.now()}`;
  const cust = String(name || "").trim() || "Caller";
  const unit = sanitizeApt(apt);
  const loc = [address, unit ? `Apt ${unit}` : ""].filter(Boolean).join(", ");
  const ymd = String(start || "").slice(0, 10);
  const mgmt = isManagementName(companyName) || isManagementName(cust);
  return {
    id,
    customer: companyName || cust,
    personName: cust,
    businessName: companyName || cust,
    email: email || "",
    phone: phone || "",
    address: loc,
    serviceAddress: loc,
    billingAddress: billingAddress || loc,
    title: issue || "Service call",
    isManagementCompany: mgmt,
    superPhone: superPhone || "",
    lockbox: lockbox || "",
    accessNotes: accessNotes || "",
    notes: [
      issue ? `Issue: ${issue}` : "",
      billingName ? `Bill to: ${billingName}` : "",
      billingEmail ? `Billing email: ${billingEmail}` : "",
      superPhone ? `Super: ${superPhone}` : "",
      lockbox ? `Lockbox: ${lockbox}` : "",
      accessNotes ? `Access: ${accessNotes}` : "",
      techNotes ? `Tech notes: ${techNotes}` : "",
      transcript ? `Call notes:\n${String(transcript).slice(0, 1500)}` : "",
      "Source: Helen phone",
    ]
      .filter(Boolean)
      .join("\n"),
    status: {
      Lead: { s: "done" },
      "Site Visit": ymd ? { s: "pending", d: ymd } : { s: "pending" },
    },
    followUp: {
      type: "site_visit",
      date: ymd || "",
      text: issue || "Helen service call",
    },
    source: "helen",
    helenSlot: String(start || "").replace(" ", "T").slice(0, 16),
    helenCallId: String(callId || "").trim(),
    calEventId: `pending-helen-${id}`,
  };
}

export function parseMoney(v) {
  if (v == null || v === "") return 0;
  const n = typeof v === "number" ? v : parseFloat(String(v).replace(/[$,]/g, ""));
  return Number.isFinite(n) ? n : 0;
}

export function moneySpeak(n) {
  const v = parseMoney(n);
  if (!v) return "$0";
  return (
    "$" +
    v.toLocaleString("en-US", {
      minimumFractionDigits: Math.abs(v % 1) > 0.001 ? 2 : 0,
      maximumFractionDigits: 2,
    })
  );
}

export function canCreateCustomer({ name, phone, billingName, phone_number } = {}) {
  const n = String(name || billingName || "").trim();
  const dummy = !n || /^caller$/i.test(n);
  const p = last10(phone || phone_number);
  return !dummy && p.length >= 10;
}

export function customerRecord({
  name,
  phone,
  email,
  address,
  companyName,
  billingName,
  billingAddress,
  billingEmail,
}) {
  const cust = String(name || billingName || "").trim() || "Caller";
  const business = String(companyName || "").trim() || cust;
  const id = last10(phone) ? `helen-${last10(phone)}` : `helen-${Date.now()}`;
  return {
    id,
    name: business,
    personName: cust,
    businessName: business,
    phone: phone || "",
    email: email || billingEmail || "",
    billingAddress: billingAddress || address || "",
    address: address || "",
    isManagementCompany: isManagementName(business) || isManagementName(cust),
    source: "helen",
    createdAt: Date.now(),
  };
}

export function publicDoc(job) {
  if (!job) return null;
  const invoiceNo = String(job.invoiceNo || "").trim();
  const estimateNo = String(job.estimateNo || "").trim();
  if (!invoiceNo && !estimateNo) return null;
  const amount = parseMoney(job.amount);
  const due =
    job.openBalance != null && job.openBalance !== ""
      ? parseMoney(job.openBalance)
      : invoiceNo
        ? amount
        : 0;
  const paid = !!(job.paid || (invoiceNo && due <= 0.01 && amount > 0.01));
  const kind = invoiceNo ? "invoice" : "estimate";
  const no = invoiceNo || estimateNo;
  const spoken =
    kind === "invoice"
      ? paid
        ? `Invoice ${no} for ${moneySpeak(amount)}, paid`
        : `Invoice ${no} for ${moneySpeak(amount)}, balance ${moneySpeak(due)}`
      : `Estimate ${no} for ${moneySpeak(amount)}`;
  return {
    kind,
    jobId: job.id || "",
    invoiceNo,
    estimateNo,
    no,
    amount,
    balance: due,
    paid,
    email: job.email || "",
    customer: job.customer || job.personName || "",
    address: job.serviceAddress || job.address || "",
    spoken,
  };
}

export function matchDocs(
  jobs,
  { phone = "", name = "", email = "", invoiceNo = "", estimateNo = "", jobId = "" } = {}
) {
  const inv = String(invoiceNo || "").replace(/\D/g, "");
  const est = String(estimateNo || "").trim();
  const id = String(jobId || "").trim();
  const seen = new Set();
  const out = [];
  const push = (j) => {
    if (!j || !j.id || seen.has(j.id)) return;
    seen.add(j.id);
    out.push(j);
  };
  for (const j of jobs || []) {
    if (!j || j._archived || j._deleted) continue;
    if (id && String(j.id) === id) {
      push(j);
      continue;
    }
    const jInv = String(j.invoiceNo || "").replace(/\D/g, "");
    const jEst = String(j.estimateNo || "").trim();
    if (inv && jInv && (jInv === inv || jInv.endsWith(inv) || inv.endsWith(jInv))) {
      push(j);
      continue;
    }
    if (est && jEst && (jEst === est || jEst.endsWith(est))) {
      push(j);
      continue;
    }
    let s = 0;
    const phoneHit = !!(phone && phonesMatch(j.phone, phone));
    if (phoneHit) s += 10;
    if (email && String(j.email || "").toLowerCase() === String(email || "").toLowerCase()) s += 8;
    const hay = [j.customer, j.personName, j.businessName].filter(Boolean).join(" ");
    if (name && namesLooseMatch(hay, name)) s += 4;
    // If we have a phone, don't mix in other people who only share a first/last name.
    if (phone && !phoneHit && s < 8) continue;
    if (s && (jInv || jEst)) push(j);
  }
  return out.slice(0, 12);
}

export function spokenDocs(docs) {
  const list = (docs || []).filter(Boolean);
  if (!list.length) return "No invoices or estimates on file for this customer.";
  return list.map((d) => d.spoken).join(". ");
}
