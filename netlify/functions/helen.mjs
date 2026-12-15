import { getStore } from "./lib/storage/index.mjs";
import { resolveTenant, DEFAULT_TENANT } from "./lib/tenant.mjs";
import { searchCustomerIndex } from "./lib/customerSearch.mjs";
import {
  appointmentPayload,
  canCreateCustomer,
  customerRecord,
  eventsOnDay,
  extractCallLead,
  findExistingHelenBook,
  helenSlotKey,
  isAfterHours,
  isBlandCallPayload,
  last10,
  leadJob,
  sanitizeApt,
  shouldBookFromWebhook,
  lookupPhoneFrom,
  matchCustomers,
  matchDocs,
  matchJobs,
  moneySpeak,
  nyParts,
  openSlots,
  openWindows,
  parseClock,
  parseColor,
  parseDateWord,
  parseMoney,
  publicAppointment,
  publicCustomer,
  publicDoc,
  publicJob,
  serviceFee,
  slotBusy,
  spokenConfirm,
  spokenDocs,
  spokenHour,
  spokenPhone,
  spokenWindowsLine,
} from "./lib/helenIntake.mjs";
import { buildEmailPayLandingPayload, mintShortPayLink } from "./lib/payLandingLink.mjs";

const SECRET = process.env.HELEN_KEY || "le-helen-7391";
const ADMIN_PIN = process.env.HELEN_ADMIN_PIN || "77070";
const JOBS_KEY = "jobsdata-v1";
const CUST_KEY = "customers-v1";
const CAL_KEY = "calendar-v1";
const CMD_KEY = "commands-v1";
const LOG_KEY = "helen-v1";
const STATE_KEY = "ov-v1";
const BILLING_OPS = new Set([
  "create",
  "create_customer",
  "customer",
  "invoices",
  "docs",
  "listdocs",
  "list_invoices",
  "edit_invoice",
  "update_invoice",
  "send",
  "send_invoice",
  "send_estimate",
  "send_pay",
  "payment_link",
]);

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
  const stateStore = getStore("jobstate", tenant);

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
  const stores = { jobsStore, custStore, calStore, cmdStore, logStore, stateStore };
  if (op === "finished" || op === "webhook" || op === "note" || isBlandCallPayload(body)) {
    return handleFinished(body, stores);
  }
  if (op === "lookup" || op === "") return handleLookup(body, stores);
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
  if (BILLING_OPS.has(op)) return handleBilling(op, body, stores);
  return json({ ok: false, error: "unknown op" }, 400);
};

function docsForJobs(jobs, query) {
  return matchDocs(jobs, query).map(publicDoc).filter(Boolean).slice(0, 8);
}

function withCaller(body, extra) {
  const callerId = lookupPhoneFrom(body);
  const spoken_confirm = spokenConfirm({
    found: extra.found,
    name: extra.name,
    address: extra.address,
    callerId: callerId || extra.phone,
    byName: !!(body.name && extra.found),
  });
  const out = {
    ...extra,
    caller_id: callerId || extra.phone || "",
    callerId: callerId || extra.phone || "",
    spoken_caller_id: spokenPhone(callerId || extra.phone || ""),
    spoken_confirm,
  };
  if (extra.found && !extra.name) {
    out.message = spoken_confirm
      ? `No name on file. ${spoken_confirm} Never say homeowner.`
      : "No name on file. Ask their name. Never say homeowner.";
  }
  return out;
}

async function handleLookup(body, { jobsStore, custStore }) {
  const phone = lookupPhoneFrom(body);
  const name = body.name || "";
  const email = body.email || "";
  const [custDoc, jobsDoc] = await Promise.all([
    custStore.get(CUST_KEY, { type: "json", consistency: "strong" }),
    jobsStore.get(JOBS_KEY, { type: "json", consistency: "strong" }),
  ]);
  const customers = (custDoc && custDoc.customers) || [];
  const jobs = (jobsDoc && jobsDoc.jobs) || [];
  const q = { phone, name, email };
  const invoices = docsForJobs(jobs, q);
  const spoken_invoices = spokenDocs(invoices);
  let hits = matchCustomers(customers, q);
  if (!hits.length && (phone || name)) {
    hits = searchCustomerIndex(customers, phone || name, 5);
  }
  if (hits.length) {
    return json(
      withCaller(body, {
        ok: true,
        ...slimCust(hits[0]),
        matches: hits.length,
        invoices,
        spoken_invoices,
      }),
    );
  }
  const jobsHit = matchJobs(jobs, { phone, name });
  if (jobsHit.length) {
    const p = publicJob(jobsHit[0]);
    return json(
      withCaller(body, {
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
        invoices,
        spoken_invoices,
      }),
    );
  }
  return json(
    withCaller(body, {
      ok: true,
      found: false,
      existing: false,
      name: "",
      email: "",
      address: "",
      phone: last10(phone) ? phone : "",
      invoices: [],
      spoken_invoices: spokenDocs([]),
    }),
  );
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

function bookOk(job, calPl, fee, { duplicate = false } = {}) {
  return json({
    ok: true,
    booked: true,
    busy: false,
    duplicate,
    jobId: job.id,
    start: job.helenSlot || calPl.start,
    end: calPl.end,
    spoken: spokenHour(
      Number(String(calPl.start || "").slice(11, 13)),
      Number(String(calPl.start || "").slice(14, 16)),
    ),
    summary: calPl.summary,
    fee: fee.amount,
    afterHours: fee.afterHours,
    travelIncluded: true,
    message: duplicate
      ? "Okay, appointment is already put in. Do not book again."
      : "Okay, appointment is put in. Say that once, calmly. Then ask if they want any notes in the description for the technician or the office. Someone will be in touch before we get there.",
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
  const start = `${date}T${String(clock.hour).padStart(2, "0")}:${String(clock.minute).padStart(2, "0")}`;
  const callId = String(body.callId || body.call_id || body.helenCallId || "").trim();
  const bodyClean = { ...body, apt: sanitizeApt(body.apt), start, callId };
  const jobsDoc =
    (await jobsStore.get(JOBS_KEY, { type: "json", consistency: "strong" })) || { jobs: [] };
  const existing = findExistingHelenBook(jobsDoc.jobs, {
    phone: body.phone || body.phone_number || "",
    start,
    callId,
    name: body.name || "",
  });
  const afterHours = isAfterHours({ ymd: date, hour: clock.hour, minute: clock.minute });
  const fee = serviceFee({ afterHours });
  if (existing) {
    const calPl = appointmentPayload({ ...bodyClean, start });
    return bookOk(existing, calPl, fee, { duplicate: true });
  }
  const cal =
    (await calStore.get(CAL_KEY, { type: "json", consistency: "strong" })) || {
      events: [],
    };
  if (slotBusy({ events: cal.events, ymd: date, hour: clock.hour, minute: clock.minute })) {
    const own = (cal.events || []).find((ev) => {
      const raw = String(ev?.start || "").replace(" ", "T").slice(0, 16);
      const helenish = String(ev?.id || "").includes("helen") || /Helen phone/i.test(ev?.description || "");
      return helenish && raw === start;
    });
    if (own) {
      const calPl = appointmentPayload({ ...bodyClean, start });
      return bookOk({ id: own.id, helenSlot: start }, calPl, fee, { duplicate: true });
    }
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
  const jobId = `local-${Date.now()}`;
  const job = leadJob({ ...bodyClean, start, jobId, transcript: body.transcript });
  const calPl = appointmentPayload({ ...bodyClean, start });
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
    idempotencyKey: helenSlotKey({ phone: body.phone || body.phone_number, start, callId }),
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
  return bookOk(job, calPl, fee);
}

function weekdayOfSafe(ymd) {
  try {
    const [y, m, d] = String(ymd).split("-").map(Number);
    return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  } catch {
    return -1;
  }
}

async function upsertCustomer(custStore, rec) {
  const doc =
    (await custStore.get(CUST_KEY, { type: "json", consistency: "strong" })) || {
      customers: [],
      ts: 0,
    };
  const customers = Array.isArray(doc.customers) ? doc.customers.slice() : [];
  const hits = matchCustomers(customers, {
    phone: rec.phone,
    name: rec.personName || rec.name,
    email: rec.email,
  });
  if (hits.length) {
    const cur = hits[0];
    const idx = customers.findIndex((c) => c && c.id === cur.id);
    const merged = Object.assign({}, cur, rec, { id: cur.id });
    if (idx >= 0) customers[idx] = merged;
    doc.customers = customers;
    doc.ts = Date.now();
    await custStore.setJSON(CUST_KEY, doc);
    return { customer: merged, created: false };
  }
  customers.push(rec);
  doc.customers = customers;
  doc.ts = Date.now();
  doc.updated = new Date().toISOString();
  await custStore.setJSON(CUST_KEY, doc);
  return { customer: rec, created: true };
}

async function handleSave(body, { jobsStore, custStore, logStore }) {
  const job = leadJob({ ...body, jobId: `local-${Date.now()}` });
  await mergeJob(jobsStore, job);
  let created = false;
  try {
    const rec = customerRecord(body);
    const up = await upsertCustomer(custStore, rec);
    created = up.created;
  } catch {
    /* job still saved */
  }
  await logCall(logStore, { op: "save", jobId: job.id, name: body.name, phone: body.phone });
  return json({
    ok: true,
    saved: true,
    created,
    jobId: job.id,
    message: created
      ? "Saved as a new customer in LE Pro."
      : "Saved on the existing customer in LE Pro.",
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

async function patchOv(stateStore, id, patch) {
  const cur =
    (await stateStore.get(STATE_KEY, { type: "json", consistency: "strong" })) || {
      ov: {},
      ts: 0,
    };
  const ov = cur.ov || {};
  const now = Date.now();
  ov[id] = Object.assign({}, ov[id] || {}, patch, { _savedAt: now });
  await stateStore.setJSON(STATE_KEY, { ov, ts: now });
}

async function handleBilling(op, body, stores) {
  const { jobsStore, custStore, cmdStore, logStore, stateStore } = stores;
  if (
    op === "create" ||
    op === "create_customer" ||
    op === "customer"
  ) {
    const rec = customerRecord(body);
    if (!canCreateCustomer(body)) {
      return json({
        ok: false,
        created: false,
        error: "need_name_phone",
        message: "Need a name and a phone to create the customer.",
      });
    }
    const up = await upsertCustomer(custStore, rec);
    const job = leadJob({ ...body, jobId: `local-${Date.now()}` });
    await mergeJob(jobsStore, job);
    await logCall(logStore, {
      op: "create_customer",
      jobId: job.id,
      customerId: up.customer.id,
      created: up.created,
    });
    return json({
      ok: true,
      created: up.created,
      existing: !up.created,
      found: true,
      jobId: job.id,
      name: up.customer.personName || up.customer.name,
      email: up.customer.email || "",
      phone: up.customer.phone || "",
      address: up.customer.address || up.customer.billingAddress || "",
      message: up.created
        ? "New customer is in LE Pro."
        : "That customer was already in LE Pro.",
    });
  }

  const jobsDoc =
    (await jobsStore.get(JOBS_KEY, { type: "json", consistency: "strong" })) || {
      jobs: [],
    };
  const jobs = jobsDoc.jobs || [];
  const query = {
    phone: body.phone || body.phone_number || "",
    name: body.name || "",
    email: body.email || "",
    invoiceNo: body.invoiceNo || body.invoice || body.no || "",
    estimateNo: body.estimateNo || body.estimate || "",
    jobId: body.jobId || "",
  };

  if (op === "invoices" || op === "docs" || op === "listdocs" || op === "list_invoices") {
    const invoices = docsForJobs(jobs, query);
    const spoken = spokenDocs(invoices);
    return json({
      ok: true,
      count: invoices.length,
      invoices,
      spoken,
      spoken_invoices: spoken,
      message: spoken,
    });
  }

  const hits = matchDocs(jobs, query);
  const job = hits[0];
  if (!job) {
    return json({
      ok: false,
      error: "not_found",
      message: "I could not find that invoice or estimate in LE Pro.",
    });
  }
  const doc = publicDoc(job);
  const kindWanted =
    op === "send_estimate" || String(body.kind || "").toLowerCase() === "estimate"
      ? "estimate"
      : op === "send_pay" || op === "payment_link"
        ? "invoice"
        : doc && doc.kind
          ? doc.kind
          : "invoice";

  if (op === "edit_invoice" || op === "update_invoice") {
    if (!adminOk(body)) {
      return json({
        ok: false,
        error: "admin_pin",
        message: "Office PIN required to edit an invoice.",
      });
    }
    const patch = {};
    if (body.amount != null && body.amount !== "") patch.amount = parseMoney(body.amount);
    if (body.email) patch.email = String(body.email).trim();
    if (body.title) patch.title = String(body.title).trim();
    if (body.notes) patch.notes = String(body.notes);
    if (body.openBalance != null && body.openBalance !== "") {
      patch.openBalance = parseMoney(body.openBalance);
    }
    if (!Object.keys(patch).length) {
      return json({ ok: false, error: "need_fields", message: "Need an amount, email, title, or notes to change." });
    }
    await mergeJob(jobsStore, { id: job.id, ...patch });
    try {
      await patchOv(stateStore, job.id, patch);
    } catch {
      /* overlay best-effort */
    }
    await logCall(logStore, { op: "edit_invoice", jobId: job.id, invoiceNo: job.invoiceNo });
    const next = publicDoc({ ...job, ...patch });
    return json({
      ok: true,
      updated: true,
      jobId: job.id,
      invoice: next,
      spoken: next && next.spoken,
      message: next ? `Updated. ${next.spoken}.` : "Invoice updated in LE Pro.",
    });
  }

  const email = String(body.email || job.email || "").trim();
  const emailChanged =
    email && job.email && email.toLowerCase() !== String(job.email).toLowerCase();
  if (emailChanged && !adminOk(body)) {
    return json({
      ok: false,
      error: "admin_pin",
      message: "Office PIN required to send to a different email than the one on file.",
    });
  }
  if (!email) {
    return json({
      ok: false,
      error: "need_email",
      message: "Need an email on file to send this.",
    });
  }
  if (kindWanted === "invoice" && !job.invoiceNo) {
    return json({
      ok: false,
      error: "no_invoice",
      message: "There is no invoice number on this job yet.",
    });
  }
  if (kindWanted === "estimate" && !job.estimateNo) {
    return json({
      ok: false,
      error: "no_estimate",
      message: "There is no estimate number on this job yet.",
    });
  }

  const payload = buildEmailPayLandingPayload({
    job,
    docData: {
      docNumber: kindWanted === "estimate" ? job.estimateNo : job.invoiceNo,
      amountDue: kindWanted === "estimate" ? parseMoney(job.amount) : parseMoney(job.openBalance != null ? job.openBalance : job.amount),
      billTo: { name: job.customer || job.personName || "" },
    },
    email,
    kind: kindWanted,
  });
  let payUrl = "";
  try {
    payUrl = await mintShortPayLink(payload);
  } catch {
    payUrl = "";
  }
  const no = kindWanted === "estimate" ? job.estimateNo : job.invoiceNo;
  const subject =
    kindWanted === "estimate"
      ? `Estimate #${no} from BLZ Electric`
      : `Invoice #${no} from BLZ Electric`;
  const linkLine = payUrl
    ? kindWanted === "estimate"
      ? `View the estimate: ${payUrl}`
      : `View and pay invoice #${no}: ${payUrl}`
    : "";
  const message = [
    `Hello,`,
    "",
    kindWanted === "estimate"
      ? `Here is a copy of estimate #${no} for ${moneySpeak(job.amount)}.`
      : `Here is invoice #${no} for ${moneySpeak(job.amount)}${parseMoney(job.openBalance) > 0.01 ? `, balance ${moneySpeak(job.openBalance)}` : ""}.`,
    linkLine,
    "",
    "Thank you,",
    "BLZ Electric",
  ]
    .filter((line, i, arr) => line !== "" || (arr[i - 1] !== "" && i !== arr.length - 1))
    .join("\n");

  if (body.dry || body.dryRun) {
    return json({
      ok: true,
      sent: false,
      queued: false,
      dry: true,
      kind: kindWanted,
      no,
      email,
      payUrl,
      spoken: doc ? doc.spoken : "",
      message: `Would send ${kindWanted} ${no} to ${email}${payUrl ? " with the link" : ""}.`,
    });
  }

  const enq = await enqueue(cmdStore, {
    type: "send_customer_email",
    lane: "deterministic",
    jobId: job.id,
    idempotencyKey: `helen-send-${kindWanted}-${no}-${email}-${Date.now()}`,
    payload: {
      email,
      subject,
      message,
      ctaUrl: payUrl,
      ctaLabel:
        kindWanted === "estimate" ? `View estimate #${no}` : `View / pay invoice #${no}`,
      invoiceNo: job.invoiceNo || "",
      estimateNo: job.estimateNo || "",
      includePaymentLink: kindWanted === "invoice",
      docSource: "local",
    },
  });
  await logCall(logStore, {
    op: "send",
    kind: kindWanted,
    jobId: job.id,
    no,
    email,
    payUrl,
    commandId: enq.command && enq.command.id,
  });
  return json({
    ok: true,
    sent: true,
    queued: true,
    kind: kindWanted,
    no,
    email,
    payUrl,
    spoken: doc ? doc.spoken : "",
    message: payUrl
      ? `Sending ${kindWanted} ${no} to ${email} with the link.`
      : `Sending ${kindWanted} ${no} to ${email}.`,
  });
}

async function handleFinished(body, stores) {
  const lead = extractCallLead(body);
  const payload = {
    ...body,
    ...lead,
    issue: [lead.issue, lead.summary].filter(Boolean).join(" — ").slice(0, 500) || lead.issue,
    transcript: lead.transcript,
  };
  if (shouldBookFromWebhook(lead)) {
    const booked = await handleBook(payload, stores);
    return booked;
  }
  return handleSave(payload, stores);
}
