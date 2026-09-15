import { getStore } from "./lib/storage/index.mjs";
import { resolveTenant, DEFAULT_TENANT } from "./lib/tenant.mjs";
import { searchCustomerIndex } from "./lib/customerSearch.mjs";
import {
  appointmentPayload,
  eventsOnDay,
  extractCallLead,
  isAfterHours,
  isBlandCallPayload,
  last10,
  leadJob,
  matchCustomers,
  matchJobs,
  nyParts,
  openSlots,
  openWindows,
  parseClock,
  parseColor,
  parseDateWord,
  publicAppointment,
  publicCustomer,
  publicJob,
  serviceFee,
  slotBusy,
  spokenHour,
  spokenWindowsLine,
} from "./lib/helenIntake.mjs";

const SECRET = process.env.HELEN_KEY || "le-helen-7391";
const ADMIN_PIN = process.env.HELEN_ADMIN_PIN || "77070";
const JOBS_KEY = "jobsdata-v1";
const CUST_KEY = "customers-v1";
const CAL_KEY = "calendar-v1";
const CMD_KEY = "commands-v1";
const LOG_KEY = "helen-v1";

function json(o, status = 200) {
  return new Response(JSON.stringify(o), {
    status,
    headers: {
      "content-type": "application/json",
      "cache-control": "no-store",
      "access-control-allow-origin": "*",
      "access-control-allow-methods": "GET,POST,OPTIONS",
      "access-control-allow-headers": "content-type,x-le-key,authorization",
    },
  });
}

function authorized(req, body) {
  const url = new URL(req.url);
  const got =
    req.headers.get("x-le-key") ||
    url.searchParams.get("k") ||
    (body && (body.k || body.key)) ||
    "";
  return String(got) === SECRET;
}

function slimCust(c) {
  const p = publicCustomer(c);
  return p
    ? {
        found: true,
        existing: true,
        name: p.name,
        email: p.email,
        address: p.address,
        phone: p.phone,
        businessName: p.businessName,
        isManagementCompany: !!p.isManagementCompany,
        skipEmailBilling: !!p.isManagementCompany,
        superPhone: p.superPhone || "",
        lockbox: p.lockbox || "",
        accessNotes: p.accessNotes || "",
      }
    : { found: false, existing: false };
}

function adminOk(body) {
  const pin = String((body && (body.pin || body.officePin || body.adminPin)) || "").replace(/\D/g, "");
  return pin === ADMIN_PIN;
}

async function enqueue(cmdStore, command) {
  const doc =
    (await cmdStore.get(CMD_KEY, { type: "json", consistency: "strong" })) || {
      commands: [],
      seq: 0,
      ts: 0,
    };
  doc.commands = doc.commands || [];
  const idk = command.idempotencyKey;
  if (idk) {
    const ex = doc.commands.find((c) => c.idempotencyKey === idk && c.status !== "failed");
    if (ex) return { command: ex, deduped: true };
  }
  const now = Date.now();
  doc.seq = (doc.seq || 0) + 1;
  const c = Object.assign(
    {
      lane: "judgment",
      status: "queued",
      attempts: 0,
      maxAttempts: 3,
      result: null,
      error: null,
      escalatedAt: 0,
      audit: [{ ts: now, status: "queued", note: "helen" }],
    },
    command,
    {
      id: "c" + now + Math.random().toString(36).slice(2, 6),
      num: doc.seq,
      createdAt: now,
      updatedAt: now,
    }
  );
  doc.commands.push(c);
  doc.ts = now;
  await cmdStore.setJSON(CMD_KEY, doc);
  return { command: c, deduped: false };
}

async function mergeJob(jobsStore, job) {
  const doc =
    (await jobsStore.get(JOBS_KEY, { type: "json", consistency: "strong" })) || {
      jobs: [],
      ts: 0,
    };
  const byId = new Map((doc.jobs || []).map((j) => [j.id, j]));
  const cur = byId.get(job.id);
  byId.set(job.id, cur ? Object.assign({}, cur, job) : job);
  doc.jobs = [...byId.values()];
  doc.ts = Date.now();
  await jobsStore.setJSON(JOBS_KEY, doc);
  return job;
}

async function logCall(logStore, entry) {
  try {
    const doc =
      (await logStore.get(LOG_KEY, { type: "json", consistency: "strong" })) || {
        calls: [],
        ts: 0,
      };
    doc.calls = [{ ts: Date.now(), ...entry }, ...(doc.calls || [])].slice(0, 200);
    doc.ts = Date.now();
    await logStore.setJSON(LOG_KEY, doc);
  } catch {
    /* best-effort */
  }
}

export default async (req) => {
  if (req.method === "OPTIONS") return json({ ok: true });
  const tenant = (await resolveTenant(req)) || DEFAULT_TENANT;
  const jobsStore = getStore("jobsdata", tenant);
  const custStore = getStore("customers", tenant);
  const calStore = getStore("calendar", tenant);
  const cmdStore = getStore("commands", tenant);
  const logStore = getStore("helen", tenant);

  if (req.method === "GET") {
    const url = new URL(req.url);
    if ((req.headers.get("x-le-key") || url.searchParams.get("k")) !== SECRET) {
      return json({ ok: true, service: "helen" });
    }
    const op = url.searchParams.get("op") || "lookup";
    if (op === "lookup") {
      return handleLookup(
        { phone: url.searchParams.get("phone") || "", name: url.searchParams.get("name") || "" },
        { jobsStore, custStore }
      );
    }
    if (op === "slots") {
      const cal =
        (await calStore.get(CAL_KEY, { type: "json", consistency: "strong" })) || {
          events: [],
        };
      const today = nyParts().ymd;
      const date = parseDateWord(url.searchParams.get("date") || today, today) || today;
      const days = openWindows({ events: cal.events, fromYmd: date, todayYmd: today, days: 1 });
      return json({
        ok: true,
        date,
        slots: openSlots({ events: cal.events, fromYmd: date, days: 1, limit: 12 }),
        windows: days,
        spoken_windows: spokenWindowsLine(days),
        booked: (days[0] && days[0].booked) || [],
      });
    }
    return json({ ok: true, service: "helen" });
  }

  if (req.method !== "POST") return json({ ok: false, error: "method" }, 405);

  let body = {};
  try {
    body = await req.json();
  } catch {
    body = {};
  }
  if (!authorized(req, body)) return json({ ok: false, error: "unauthorized" }, 401);

  const url = new URL(req.url);
  const op = String(body.op || body.action || url.searchParams.get("op") || "").toLowerCase();
  const stores = { jobsStore, custStore, calStore, cmdStore, logStore };
  if (op === "finished" || op === "webhook" || op === "note" || isBlandCallPayload(body)) {
    return handleFinished(body, stores);
  }
  if (op === "lookup" || op === "") return handleLookup(body, { jobsStore, custStore });
  if (op === "slots" || op === "checkslots") {
    return handleSlots(body, calStore);
  }
  if (op === "book" || op === "bookappointment") {
    return handleBook(body, stores);
  }
  if (op === "save" || op === "save_lead" || op === "savelead") {
    return handleSave(body, stores);
  }
  if (op === "list" || op === "appointments" || op === "listappointments") {
    return handleList(body, calStore);
  }
  if (op === "edit" || op === "update" || op === "color" || op === "delete" || op === "manage") {
    return handleManage(body, stores);
  }
  return json({ ok: false, error: "unknown op" }, 400);
};

async function handleLookup(body, { jobsStore, custStore }) {
  const phone = body.phone || body.phone_number || "";
  const name = body.name || "";
  const email = body.email || "";
  const [custDoc, jobsDoc] = await Promise.all([
    custStore.get(CUST_KEY, { type: "json", consistency: "strong" }),
    jobsStore.get(JOBS_KEY, { type: "json", consistency: "strong" }),
  ]);
  const customers = (custDoc && custDoc.customers) || [];
  const jobs = (jobsDoc && jobsDoc.jobs) || [];
  let hits = matchCustomers(customers, { phone, name, email });
  if (!hits.length && (phone || name)) {
    hits = searchCustomerIndex(customers, phone || name, 5);
  }
  if (hits.length) return json({ ok: true, ...slimCust(hits[0]), matches: hits.length });
  const jobsHit = matchJobs(jobs, { phone, name });
  if (jobsHit.length) {
    const p = publicJob(jobsHit[0]);
    return json({
      ok: true,
      found: true,
      existing: true,
      name: p.name,
      email: p.email,
      address: p.address,
      phone: p.phone,
      businessName: p.businessName,
      isManagementCompany: !!p.isManagementCompany,
      skipEmailBilling: !!p.isManagementCompany,
      superPhone: p.superPhone || "",
      lockbox: p.lockbox || "",
      accessNotes: p.accessNotes || "",
      matches: jobsHit.length,
    });
  }
  return json({
    ok: true,
    found: false,
    existing: false,
    name: "",
    email: "",
    address: "",
    phone: last10(phone) ? phone : "",
  });
}

async function handleSlots(body, calStore) {
  const cal =
    (await calStore.get(CAL_KEY, { type: "json", consistency: "strong" })) || {
      events: [],
    };
  const today = nyParts().ymd;
  const date = parseDateWord(body.date || today, today) || today;
  const days = body.date ? 1 : 7;
  const slots = openSlots({
    events: cal.events,
    fromYmd: date,
    days,
    limit: 10,
  });
  const windows = openWindows({
    events: cal.events,
    fromYmd: date,
    todayYmd: today,
    days,
  });
  const spoken = spokenWindowsLine(windows);
  return json({
    ok: true,
    date,
    closed: slots.length === 0,
    slots,
    spoken,
    spokenWindows: spoken,
    windows,
    spoken_windows: spoken,
    booked: (windows[0] && windows[0].booked) || [],
  });
}

async function handleBook(body, stores) {
  const { jobsStore, calStore, cmdStore, logStore } = stores;
  const today = nyParts().ymd;
  const date = parseDateWord(body.date || "", today) || String(body.start || "").slice(0, 10);
  const clock = parseClock(body.time || String(body.start || "").slice(11, 16));
  if (!date || !clock) {
    return json({
      ok: false,
      booked: false,
      error: "need_date_time",
      message: "Need a date and a clock hour like 10:00 or 11:00.",
    });
  }
  if (weekdayOfSafe(date) === 6) {
    return json({
      ok: false,
      booked: false,
      error: "closed",
      message: "Saturday is closed. Offer another weekday 1-hour slot.",
    });
  }
  const cal =
    (await calStore.get(CAL_KEY, { type: "json", consistency: "strong" })) || {
      events: [],
    };
  if (slotBusy({ events: cal.events, ymd: date, hour: clock.hour, minute: clock.minute })) {
    const altWin = openWindows({ events: cal.events, fromYmd: date, todayYmd: today, days: 5 });
    return json({
      ok: true,
      booked: false,
      busy: true,
      message: "That hour is already booked. Offer another window.",
      windows: altWin,
      spoken_windows: spokenWindowsLine(altWin),
      spoken: spokenWindowsLine(altWin),
    });
  }
  const start = `${date}T${String(clock.hour).padStart(2, "0")}:${String(clock.minute).padStart(2, "0")}`;
  const jobId = `local-${Date.now()}`;
  const job = leadJob({ ...body, start, jobId, transcript: body.transcript });
  const calPl = appointmentPayload({ ...body, start });
  const afterHours = isAfterHours({ ymd: date, hour: clock.hour, minute: clock.minute });
  const fee = serviceFee({ afterHours });
  await mergeJob(jobsStore, job);
  await mergeCalEvent(calStore, {
    id: `pending-helen-${jobId}`,
    summary: calPl.summary,
    start: calPl.start,
    end: calPl.end,
    location: calPl.location,
    description: calPl.description,
    colorId: calPl.colorId || "",
  });
  const enq = await enqueue(cmdStore, {
    type: "calendar_upsert",
    lane: "judgment",
    jobId,
    idempotencyKey: `helen-cal-${jobId}`,
    payload: calPl,
  });
  await logCall(logStore, {
    op: "book",
    jobId,
    start,
    name: body.name,
    phone: body.phone,
    commandId: enq.command && enq.command.id,
  });
  return json({
    ok: true,
    booked: true,
    busy: false,
    jobId,
    start,
    end: calPl.end,
    spoken: spokenHour(clock.hour, clock.minute),
    summary: calPl.summary,
    fee: fee.amount,
    afterHours: fee.afterHours,
    travelIncluded: true,
    message:
      "Okay, appointment is put in. Say that once, calmly. Then ask if they want any notes in the description for the technician or the office. Someone will be in touch before we get there.",
  });
}

function weekdayOfSafe(ymd) {
  try {
    const [y, m, d] = String(ymd).split("-").map(Number);
    return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  } catch {
    return -1;
  }
}

async function handleSave(body, { jobsStore, logStore }) {
  const job = leadJob({ ...body, jobId: `local-${Date.now()}` });
  await mergeJob(jobsStore, job);
  await logCall(logStore, { op: "save", jobId: job.id, name: body.name, phone: body.phone });
  return json({
    ok: true,
    saved: true,
    jobId: job.id,
    message: "Saved as a new customer job in LE Pro.",
  });
}

async function mergeCalEvent(calStore, ev) {
  const doc =
    (await calStore.get(CAL_KEY, { type: "json", consistency: "strong" })) || {
      events: [],
    };
  const events = Array.isArray(doc.events) ? doc.events.slice() : [];
  const id = ev && ev.id;
  const idx = id ? events.findIndex((e) => e && e.id === id) : -1;
  if (idx >= 0) events[idx] = { ...events[idx], ...ev };
  else events.push(ev);
  doc.events = events;
  doc.ts = Date.now();
  await calStore.setJSON(CAL_KEY, doc);
  return ev;
}

async function removeCalEvent(calStore, id) {
  const doc =
    (await calStore.get(CAL_KEY, { type: "json", consistency: "strong" })) || {
      events: [],
    };
  doc.events = (doc.events || []).filter((e) => e && e.id !== id);
  doc.ts = Date.now();
  await calStore.setJSON(CAL_KEY, doc);
}

async function handleList(body, calStore) {
  const cal =
    (await calStore.get(CAL_KEY, { type: "json", consistency: "strong" })) || {
      events: [],
    };
  const today = nyParts().ymd;
  const date = parseDateWord(body.date || today, today) || today;
  const list = eventsOnDay(cal.events, date)
    .map(publicAppointment)
    .filter(Boolean);
  const spoken = list.length
    ? list.map((a) => `${a.spoken} — ${a.summary}`).join("; ")
    : "No appointments on that day.";
  return json({
    ok: true,
    date,
    count: list.length,
    appointments: list,
    spoken,
  });
}

async function handleManage(body, stores) {
  const { calStore, cmdStore, logStore } = stores;
  if (!adminOk(body)) {
    return json({
      ok: false,
      error: "admin_pin",
      message: "Office PIN required to view titles, edit, delete, or change colors.",
    });
  }
  const action = String(body.action || body.op || "").toLowerCase();
  if (action === "list" || action === "appointments" || action === "listappointments") {
    return handleList(body, calStore);
  }
  const calEventId = String(body.calEventId || body.eventId || body.id || "").trim();
  if (action === "delete") {
    if (!calEventId) return json({ ok: false, error: "need_id", message: "Need the appointment id from ListAppointments." });
    await removeCalEvent(calStore, calEventId);
    const enq = await enqueue(cmdStore, {
      type: "calendar_delete",
      lane: "judgment",
      jobId: body.jobId || "helen-cal",
      idempotencyKey: `helen-del-${calEventId}`,
      payload: { calEventId },
    });
    await logCall(logStore, { op: "delete", calEventId, commandId: enq.command && enq.command.id });
    return json({ ok: true, deleted: true, calEventId, message: "Appointment deleted." });
  }
  if (action === "edit" || action === "update" || action === "color") {
    if (!calEventId) return json({ ok: false, error: "need_id", message: "Need the appointment id from ListAppointments." });
    const colorId = parseColor(body.color || body.colorId);
    const payload = {
      calEventId,
      summary: body.summary || body.title || undefined,
      start: body.start || (body.date && body.time ? `${parseDateWord(body.date, nyParts().ymd)}T${(parseClock(body.time) && `${String(parseClock(body.time).hour).padStart(2,"0")}:${String(parseClock(body.time).minute).padStart(2,"0")}`) || ""}` : undefined),
      end: body.end || undefined,
      location: body.location || undefined,
      description: body.description || body.techNotes || undefined,
      ...(colorId ? { colorId } : {}),
    };
    if (action === "color" && !colorId) {
      return json({ ok: false, error: "need_color", message: "Need a color like blue, red, green, yellow, or 1-11." });
    }
    const cal =
      (await calStore.get(CAL_KEY, { type: "json", consistency: "strong" })) || { events: [] };
    const cur = (cal.events || []).find((e) => e && e.id === calEventId) || {};
    await mergeCalEvent(calStore, {
      ...cur,
      id: calEventId,
      summary: payload.summary || cur.summary,
      start: payload.start || cur.start,
      end: payload.end || cur.end,
      location: payload.location || cur.location,
      description: payload.description || cur.description,
      colorId: colorId || cur.colorId || "",
    });
    const enq = await enqueue(cmdStore, {
      type: "calendar_upsert",
      lane: "judgment",
      jobId: body.jobId || "helen-cal",
      idempotencyKey: `helen-edit-${calEventId}-${Date.now()}`,
      payload,
    });
    await logCall(logStore, { op: action, calEventId, commandId: enq.command && enq.command.id });
    return json({
      ok: true,
      updated: true,
      calEventId,
      colorId: colorId || "",
      message: action === "color" ? "Color updated." : "Appointment updated.",
    });
  }
  return json({ ok: false, error: "unknown_action", message: "Use list, edit, delete, or color." });
}

async function handleFinished(body, stores) {
  const lead = extractCallLead(body);
  const payload = {
    ...body,
    ...lead,
    issue: [lead.issue, lead.summary].filter(Boolean).join(" — ").slice(0, 500) || lead.issue,
    transcript: lead.transcript,
  };
  if (lead.date && lead.time) {
    const booked = await handleBook(payload, stores);
    return booked;
  }
  return handleSave(payload, stores);
}
