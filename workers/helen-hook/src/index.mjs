/**
 * Bland tools + post-call webhook → Helen intake (LE Pro + calendar).
 * Tools can hit this worker (window phrasing + management flags) or Netlify directly.
 */
import {
  canCreateCustomer,
  customerRecord,
  eventsOnDay,
  isManagementName,
  last10,
  matchDocs,
  moneySpeak,
  nyParts,
  openWindows,
  parseClock,
  parseColor,
  parseDateWord,
  parseMoney,
  publicAppointment,
  publicDoc,
  spokenDocs,
  spokenWindowsLine,
} from "../../../netlify/functions/lib/helenIntake.mjs";

const HELEN = "https://leelectrical.us/.netlify/functions/helen";
const CAL = "https://leelectrical.us/.netlify/functions/calendar";
const CMD = "https://leelectrical.us/.netlify/functions/command";
const JOBS = "https://leelectrical.us/.netlify/functions/jobsdata";
const STATE = "https://leelectrical.us/.netlify/functions/state";
const KEY = "le-helen-7391";
const ADMIN_PIN = "77070";
const HELEN_DID = "+13203857608";
const LEVI_DID = "+12196140913";
const TWILIO_DID = "+19208161747";
const XFER_TTL_MS = 180000;
const memXfer = new Map();
const TOOL_OPS = new Set([
  "lookup",
  "slots",
  "checkslots",
  "book",
  "bookappointment",
  "save",
  "save_lead",
  "savelead",
  "list",
  "appointments",
  "listappointments",
  "edit",
  "update",
  "color",
  "delete",
  "manage",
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
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });
}

function leadFrom(body = {}) {
  const vars = body.variables || {};
  const analysis = body.analysis && typeof body.analysis === "object" ? body.analysis : {};
  const from = body.from || vars.from || vars.phone_number || "";
  let transcript = body.concatenated_transcript || "";
  if (!transcript && Array.isArray(body.transcripts)) {
    transcript = body.transcripts
      .map((t) => (typeof t === "string" ? t : t?.text || t?.content || ""))
      .filter(Boolean)
      .join("\n");
  }
  return {
    name: String(analysis.name || body.name || "").trim(),
    phone: String(analysis.phone || from || "").trim(),
    email: String(analysis.email || "").trim(),
    address: String(analysis.address || "").trim(),
    apt: String(analysis.apt || "").trim(),
    issue: String(analysis.issue || body.summary || "").trim(),
    date: String(analysis.preferred_date || analysis.date || "").trim(),
    time: String(analysis.preferred_time || analysis.time || "").trim(),
    companyName: String(analysis.company_name || "").trim(),
    billingName: String(analysis.billing_name || "").trim(),
    billingAddress: String(analysis.billing_address || "").trim(),
    billingEmail: String(analysis.billing_email || "").trim(),
    transcript: String(transcript).slice(0, 4000),
    callId: String(body.call_id || "").trim(),
    summary: String(body.summary || "").trim(),
  };
}

async function helen(op, payload) {
  const r = await fetch(HELEN, {
    method: "POST",
    headers: { "content-type": "application/json", "x-le-key": KEY },
    body: JSON.stringify({ k: KEY, op, ...payload }),
  });
  const text = await r.text();
  try {
    return { status: r.status, body: JSON.parse(text) };
  } catch {
    return { status: r.status, body: { ok: false, error: text.slice(0, 200) } };
  }
}

function flattenBody(body = {}) {
  const input = body.input && typeof body.input === "object" ? body.input : {};
  return { ...input, ...body };
}

function adminOk(body) {
  const pin = String(body.pin || body.officePin || body.adminPin || "").replace(/\D/g, "");
  return pin === ADMIN_PIN;
}

async function fetchCalEvents() {
  const r = await fetch(`${CAL}?cb=${Date.now()}`);
  const data = await r.json().catch(() => ({}));
  return Array.isArray(data.events) ? data.events : [];
}

async function enqueueCmd(command) {
  const r = await fetch(CMD, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ op: "enqueue", command }),
  });
  const text = await r.text();
  try {
    return JSON.parse(text);
  } catch {
    return { ok: false, error: text.slice(0, 200) };
  }
}

function enhanceLookup(body) {
  const hay = [body.name, body.businessName, body.companyName].filter(Boolean).join(" ");
  const mgmt = !!(body.isManagementCompany || isManagementName(hay));
  return {
    ...body,
    isManagementCompany: mgmt,
    management: mgmt,
    skipEmailBilling: mgmt || !!body.skipEmailBilling,
  };
}

async function handleSlots(body) {
  const events = await fetchCalEvents();
  const today = nyParts().ymd;
  const date = parseDateWord(body.date || today, today) || today;
  const days = body.date ? 1 : 3;
  const windows = openWindows({ events, fromYmd: date, todayYmd: today, days });
  const spoken = spokenWindowsLine(windows);
  return json({
    ok: true,
    date,
    closed: !!(windows[0] && windows[0].closed),
    spoken,
    spokenWindows: spoken,
    spoken_windows: spoken,
    windows,
    booked: (windows[0] && windows[0].booked) || [],
    message: spoken,
  });
}

async function handleList(body) {
  if (!adminOk(body)) {
    return json({
      ok: false,
      error: "admin_pin",
      message: "Office PIN required to see appointment titles.",
    });
  }
  const events = await fetchCalEvents();
  const today = nyParts().ymd;
  const date = parseDateWord(body.date || today, today) || today;
  const list = eventsOnDay(events, date).map(publicAppointment).filter(Boolean);
  const spoken = list.length
    ? list.map((a) => `${a.spoken} — ${a.summary}`).join("; ")
    : "No appointments on that day.";
  return json({ ok: true, date, count: list.length, appointments: list, spoken });
}

async function handleManage(body) {
  if (!adminOk(body)) {
    return json({
      ok: false,
      error: "admin_pin",
      message: "Office PIN required to view titles, edit, delete, or change colors.",
    });
  }
  const action = String(body.action || body.op || "").toLowerCase();
  if (action === "list" || action === "appointments" || action === "listappointments") {
    return handleList(body);
  }
  const calEventId = String(body.calEventId || body.eventId || body.id || "").trim();
  if (action === "delete") {
    if (!calEventId) {
      return json({ ok: false, error: "need_id", message: "Need the appointment id from ListAppointments." });
    }
    const enq = await enqueueCmd({
      type: "calendar_delete",
      lane: "judgment",
      jobId: body.jobId || "helen-cal",
      idempotencyKey: `helen-del-${calEventId}`,
      payload: { calEventId },
    });
    return json({
      ok: !!enq.ok,
      deleted: !!enq.ok,
      calEventId,
      message: enq.ok ? "Appointment deleted." : enq.error || "Could not delete.",
    });
  }
  if (action === "edit" || action === "update" || action === "color") {
    if (!calEventId) {
      return json({ ok: false, error: "need_id", message: "Need the appointment id from ListAppointments." });
    }
    const colorId = parseColor(body.color || body.colorId);
    if (action === "color" && !colorId) {
      return json({ ok: false, error: "need_color", message: "Need a color like blue, red, green, yellow, or 1-11." });
    }
    const today = nyParts().ymd;
    const clock = parseClock(body.time || "");
    const date = parseDateWord(body.date || "", today);
    const start =
      body.start ||
      (date && clock ? `${date}T${String(clock.hour).padStart(2, "0")}:${String(clock.minute).padStart(2, "0")}` : undefined);
    const payload = {
      calEventId,
      summary: body.summary || body.title || undefined,
      start,
      end: body.end || undefined,
      location: body.location || undefined,
      description: body.description || body.techNotes || undefined,
      ...(colorId ? { colorId } : {}),
    };
    const enq = await enqueueCmd({
      type: "calendar_upsert",
      lane: "judgment",
      jobId: body.jobId || "helen-cal",
      idempotencyKey: `helen-edit-${calEventId}-${Date.now()}`,
      payload,
    });
    return json({
      ok: !!enq.ok,
      updated: !!enq.ok,
      calEventId,
      colorId: colorId || "",
      message: enq.ok
        ? action === "color"
          ? "Color updated."
          : "Appointment updated."
        : enq.error || "Could not update.",
    });
  }
  return json({ ok: false, error: "unknown_action", message: "Use list, edit, delete, or color." });
}

async function handleTool(body) {
  const flat = flattenBody(body);
  const op = String(flat.op || flat.action || "").toLowerCase();
  if (op === "lookup" || op === "") {
    const result = await helen("lookup", flat);
    const enhanced = enhanceLookup(result.body || {});
    if (enhanced.found && !enhanced.spoken_invoices) {
      try {
        const jobs = await fetchJobs();
        const invoices = matchDocs(jobs, {
          phone: flat.phone || flat.phone_number || "",
          name: flat.name || "",
          email: flat.email || "",
        })
          .map(publicDoc)
          .filter(Boolean)
          .slice(0, 8);
        enhanced.invoices = invoices;
        enhanced.spoken_invoices = spokenDocs(invoices);
      } catch {
        /* lookup still useful without docs */
      }
    }
    return json(enhanced, result.status >= 400 ? result.status : 200);
  }
  if (op === "slots" || op === "checkslots") return handleSlots(flat);
  if (op === "book" || op === "bookappointment" || op === "save" || op === "save_lead" || op === "savelead") {
    const result = await helen(op, flat);
    return json(result.body || {}, result.status >= 400 ? result.status : 200);
  }
  if (op === "list" || op === "appointments" || op === "listappointments") return handleList(flat);
  if (op === "edit" || op === "update" || op === "color" || op === "delete" || op === "manage") {
    return handleManage(flat);
  }
  if (BILLING_OPS.has(op)) {
    const result = await helen(op, flat);
    const body = result.body || {};
    if (result.status < 400 && body && body.error !== "unknown op") {
      return json(body, result.status);
    }
    return handleBilling(op, flat);
  }
  return null;
}

async function fetchJson(url, opts = {}) {
  const r = await fetch(url, opts);
  const text = await r.text();
  try {
    return { status: r.status, body: JSON.parse(text) };
  } catch {
    return { status: r.status, body: { ok: false, error: text.slice(0, 200) } };
  }
}

async function fetchJobs() {
  const r = await fetchJson(`${JOBS}?cb=${Date.now()}`);
  return Array.isArray(r.body && r.body.jobs) ? r.body.jobs : [];
}

async function handleBilling(op, body) {
  if (op === "create" || op === "create_customer" || op === "customer") {
    const rec = customerRecord(body);
    if (!canCreateCustomer(body)) {
      return json({
        ok: false,
        created: false,
        error: "need_name_phone",
        message: "Need a name and a phone to create the customer.",
      });
    }
    const saved = await helen("save", body);
    const b = saved.body || {};
    const ok = !!(b.ok || b.saved);
    return json({
      ok,
      created: ok ? b.created !== false : false,
      existing: !!(b.existing || (ok && b.created === false)),
      found: ok,
      jobId: b.jobId || "",
      name: rec.personName || rec.name,
      email: rec.email || "",
      phone: rec.phone || "",
      address: rec.address || rec.billingAddress || "",
      message: b.message || (ok ? "Saved as a new customer in LE Pro." : "Could not save the customer."),
    });
  }

  const jobs = await fetchJobs();
  const query = {
    phone: body.phone || body.phone_number || "",
    name: body.name || "",
    email: body.email || "",
    invoiceNo: body.invoiceNo || body.invoice || body.no || "",
    estimateNo: body.estimateNo || body.estimate || "",
    jobId: body.jobId || "",
  };

  if (op === "invoices" || op === "docs" || op === "listdocs" || op === "list_invoices") {
    const invoices = matchDocs(jobs, query).map(publicDoc).filter(Boolean).slice(0, 8);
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
      : "invoice";

  if (op === "edit_invoice" || op === "update_invoice") {
    if (!adminOk(body)) {
      return json({
        ok: false,
        error: "admin_pin",
        message: "Office PIN required to edit an invoice.",
      });
    }
    const patch = { id: job.id };
    if (body.amount != null && body.amount !== "") patch.amount = parseMoney(body.amount);
    if (body.email) patch.email = String(body.email).trim();
    if (body.title) patch.title = String(body.title).trim();
    if (body.notes) patch.notes = String(body.notes);
    if (Object.keys(patch).length <= 1) {
      return json({ ok: false, error: "need_fields", message: "Need an amount, email, title, or notes to change." });
    }
    await fetchJson(JOBS, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ op: "merge", jobs: [patch] }),
    });
    await fetchJson(STATE, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: job.id, patch }),
    });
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
  const no = kindWanted === "estimate" ? job.estimateNo : job.invoiceNo;
  if (!no) {
    return json({
      ok: false,
      error: kindWanted === "estimate" ? "no_estimate" : "no_invoice",
      message: `There is no ${kindWanted} number on this job yet.`,
    });
  }
  const subject =
    kindWanted === "estimate"
      ? `Estimate #${no} from BLZ Electric`
      : `Invoice #${no} from BLZ Electric`;
  const linkHint =
    kindWanted === "estimate"
      ? `Open LE Pro or reply to this email for estimate #${no}.`
      : `Pay invoice #${no} from the link the office is sending.`;
  const message = [
    "Hello,",
    "",
    kindWanted === "estimate"
      ? `Here is a copy of estimate #${no} for ${moneySpeak(job.amount)}.`
      : `Here is invoice #${no} for ${moneySpeak(job.amount)}${
          parseMoney(job.openBalance) > 0.01 ? `, balance ${moneySpeak(job.openBalance)}` : ""
        }.`,
    linkHint,
    "",
    "Thank you,",
    "BLZ Electric",
  ].join("\n");
  if (body.dry || body.dryRun) {
    return json({
      ok: true,
      sent: false,
      queued: false,
      dry: true,
      kind: kindWanted,
      no,
      email,
      spoken: doc ? doc.spoken : "",
      message: `Would send ${kindWanted} ${no} to ${email}.`,
    });
  }

  const enq = await enqueueCmd({
    type: "send_customer_email",
    lane: "deterministic",
    jobId: job.id,
    idempotencyKey: `helen-send-${kindWanted}-${no}-${email}-${Date.now()}`,
    payload: {
      email,
      subject,
      message,
      invoiceNo: job.invoiceNo || "",
      estimateNo: job.estimateNo || "",
      includePaymentLink: kindWanted === "invoice",
      docSource: "local",
    },
  });
  if (kindWanted === "invoice") {
    await enqueueCmd({
      type: "payment_link",
      lane: "deterministic",
      jobId: job.id,
      idempotencyKey: `helen-paylink-${no}-${Date.now()}`,
      payload: {
        invoiceNo: no,
        amount: job.openBalance || job.amount || "",
        customer: job.customer || "",
        email,
      },
    });
  }
  return json({
    ok: !!(enq && enq.ok),
    sent: !!(enq && enq.ok),
    queued: true,
    kind: kindWanted,
    no,
    email,
    spoken: doc ? doc.spoken : "",
    message: `Sending ${kindWanted} ${no} to ${email}.`,
  });
}

function digits(n) {
  return String(n || "").replace(/\D/g, "").slice(-10);
}

function xmlEsc(s) {
  return String(s || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function twiml(inner) {
  return new Response(
    `<?xml version="1.0" encoding="UTF-8"?><Response>${inner}</Response>`,
    { headers: { "content-type": "text/xml; charset=utf-8", "cache-control": "no-store" } },
  );
}

async function markConnect(env, phone) {
  const until = Date.now() + XFER_TTL_MS;
  memXfer.set("pending", until);
  const d = digits(phone);
  if (d) memXfer.set(d, until);
  const kv = env && env.HELEN_XFER;
  if (kv) {
    await kv.put("pending", "1", { expirationTtl: 180 });
    if (d) await kv.put(d, "1", { expirationTtl: 180 });
  }
}

async function takeConnect(env, phone) {
  const now = Date.now();
  const keys = ["pending"];
  const d = digits(phone);
  if (d) keys.push(d);
  let hit = false;
  for (const k of keys) {
    const exp = memXfer.get(k);
    if (exp && exp > now) hit = true;
    memXfer.delete(k);
    const kv = env && env.HELEN_XFER;
    if (kv) {
      const v = await kv.get(k);
      if (v) hit = true;
      await kv.delete(k);
    }
  }
  return hit;
}

async function twilioRedirectToLevi(env, from) {
  const sid = env && env.TWILIO_ACCOUNT_SID;
  const token = env && env.TWILIO_AUTH_TOKEN;
  if (!sid || !token) return { ok: false, error: "no_twilio_secret" };
  const auth = btoa(`${sid}:${token}`);
  const listUrl = `https://api.twilio.com/2010-04-01/Accounts/${sid}/Calls.json?Status=in-progress&PageSize=20`;
  const list = await fetch(listUrl, { headers: { Authorization: `Basic ${auth}` } });
  const data = await list.json().catch(() => ({}));
  const calls = data.calls || [];
  const wantFrom = digits(from);
  const parent =
    calls.find((c) => c.to === TWILIO_DID && (!wantFrom || digits(c.from) === wantFrom)) ||
    calls.find((c) => c.to === TWILIO_DID) ||
    null;
  if (!parent || !parent.sid) return { ok: false, error: "no_live_twilio_call", n: calls.length };
  if (sameLineAsLevi(parent.from || from)) return { ok: false, error: "same_line" };
  const twiml = `<Response><Dial callerId="${xmlEsc(parent.from || (wantFrom ? `+1${wantFrom}` : TWILIO_DID))}" timeout="25" answerOnBridge="true"><Number>${LEVI_DID}</Number></Dial></Response>`;
  const body = new URLSearchParams({ Twiml: twiml });
  const upd = await fetch(
    `https://api.twilio.com/2010-04-01/Accounts/${sid}/Calls/${parent.sid}.json`,
    {
      method: "POST",
      headers: {
        Authorization: `Basic ${auth}`,
        "content-type": "application/x-www-form-urlencoded",
      },
      body,
    },
  );
  const updJson = await upd.json().catch(() => ({}));
  return { ok: upd.ok, status: upd.status, callSid: parent.sid, twilio: updJson.status || updJson.message };
}

async function readParams(req) {
  const url = new URL(req.url);
  const out = Object.fromEntries(url.searchParams.entries());
  const ct = req.headers.get("content-type") || "";
  if (req.method === "GET" || req.method === "HEAD" || req.method === "OPTIONS") return out;
  try {
    if (ct.includes("application/x-www-form-urlencoded") || ct.includes("multipart/form-data")) {
      const text = await req.text();
      Object.assign(out, Object.fromEntries(new URLSearchParams(text)));
      return out;
    }
    if (ct.includes("application/json")) {
      const body = await req.json();
      if (body && typeof body === "object") Object.assign(out, body);
      return out;
    }
    const text = await req.text();
    if (text) {
      try {
        const body = JSON.parse(text);
        if (body && typeof body === "object") Object.assign(out, body);
      } catch {
        Object.assign(out, Object.fromEntries(new URLSearchParams(text)));
      }
    }
  } catch {
    /* empty body */
  }
  return out;
}

function authorized(req, params) {
  const k =
    req.headers.get("x-le-key") ||
    params.k ||
    "";
  return !k || k === KEY;
}

function sameLineAsLevi(from) {
  return digits(from) === digits(LEVI_DID);
}

function saySameLine() {
  return twiml(
    "<Say voice=\"Polly.Joanna\">This call is already on Levi's phone, so I cannot ring that same line. Hang up, call this 9 2 0 number from a different phone, and keep 2 1 9 free to pick up.</Say>",
  );
}

function sayLeviBusy() {
  return twiml(
    "<Say voice=\"Polly.Joanna\">Levi's phone is busy or did not answer. Please call back, or leave a message with the office.</Say>",
  );
}

function dialLevi(from, origin) {
  if (sameLineAsLevi(from)) return saySameLine();
  const caller = digits(from) ? `+1${digits(from)}` : TWILIO_DID;
  const action = origin ? `${origin}/twilio/levi-after?k=${encodeURIComponent(KEY)}` : "";
  const actionAttr = action ? ` action="${xmlEsc(action)}" method="POST"` : "";
  return twiml(
    `<Dial callerId="${xmlEsc(caller)}" timeout="25" answerOnBridge="true"${actionAttr}><Number>${LEVI_DID}</Number></Dial>`,
  );
}

async function twilioVoice(req, origin) {
  const params = await readParams(req);
  if (!authorized(req, params)) return json({ ok: false, error: "unauthorized" }, 401);
  const from = params.From || params.from || "";
  const caller = digits(from) ? `+1${digits(from)}` : TWILIO_DID;
  const action = `${origin}/twilio/after?k=${encodeURIComponent(KEY)}`;
  return twiml(
    `<Dial callerId="${xmlEsc(caller)}" timeout="60" answerOnBridge="true" action="${xmlEsc(action)}" method="POST"><Number>${HELEN_DID}</Number></Dial>`,
  );
}

async function twilioAfter(req, env) {
  const params = await readParams(req);
  if (!authorized(req, params)) return json({ ok: false, error: "unauthorized" }, 401);
  const from = params.From || params.from || "";
  const status = String(params.DialCallStatus || params.DialBridged || "").toLowerCase();
  const wantHuman = await takeConnect(env, from);
  const helenMissed = ["busy", "no-answer", "failed", "canceled"].includes(status);
  if (wantHuman || helenMissed) return dialLevi(from, new URL(req.url).origin);
  return twiml("<Hangup/>");
}

async function twilioLeviAfter(req) {
  const params = await readParams(req);
  if (!authorized(req, params)) return json({ ok: false, error: "unauthorized" }, 401);
  const status = String(params.DialCallStatus || "").toLowerCase();
  if (["busy", "no-answer", "failed", "canceled"].includes(status)) return sayLeviBusy();
  return twiml("<Hangup/>");
}

async function twilioConnect(req, env) {
  const params = await readParams(req);
  if (!authorized(req, params)) return json({ ok: false, error: "unauthorized" }, 401);
  const phone =
    params.phone ||
    params.from ||
    params.From ||
    params.phone_number ||
    (params.input && params.input.phone) ||
    "";
  await markConnect(env, phone);
  let redirected = null;
  try {
    redirected = await twilioRedirectToLevi(env, phone);
  } catch (err) {
    redirected = { ok: false, error: String(err && err.message ? err.message : err).slice(0, 120) };
  }
  return json({
    ok: true,
    queued: true,
    redirected: !!(redirected && redirected.ok),
    message: redirected && redirected.ok
      ? "Levi is being connected. You can Finish."
      : "Levi will be connected. End the call now with Finish.",
  });
}

async function blandWebhook(req, body) {
  const url = new URL(req.url);
  const k = req.headers.get("x-le-key") || url.searchParams.get("k") || body.k || "";
  if (k && k !== KEY) return json({ ok: false, error: "unauthorized" }, 401);

  const lead = leadFrom(body);
  const payload = {
    name: lead.name,
    phone: lead.phone,
    email: lead.email,
    address: lead.address,
    apt: lead.apt,
    issue: [lead.issue, lead.summary].filter(Boolean).join(" — ").slice(0, 500),
    date: lead.date,
    time: lead.time,
    companyName: lead.companyName,
    billingName: lead.billingName,
    billingAddress: lead.billingAddress,
    billingEmail: lead.billingEmail,
    transcript: lead.transcript,
  };
  const op = lead.date && lead.time ? "book" : "save";
  const result = await helen(op, payload);
  return json({
    ok: !!(result.body && result.body.ok),
    op,
    callId: lead.callId,
    helen: result.body,
  }, result.status >= 400 ? result.status : 200);
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const path = url.pathname.replace(/\/+$/, "") || "/";
    const origin = url.origin;

    if (req.method === "OPTIONS") return json({ ok: true, service: "helen-hook" });
    if (path === "/twilio/voice") return twilioVoice(req, origin);
    if (path === "/twilio/after") return twilioAfter(req, env);
    if (path === "/twilio/levi-after") return twilioLeviAfter(req);
    if (path === "/twilio/connect") return twilioConnect(req, env);
    if (req.method === "GET") {
      const op = (url.searchParams.get("op") || "").toLowerCase();
      if (TOOL_OPS.has(op)) {
        const k = req.headers.get("x-le-key") || url.searchParams.get("k") || "";
        if (k && k !== KEY) return json({ ok: false, error: "unauthorized" }, 401);
        const handled = await handleTool(Object.fromEntries(url.searchParams.entries()));
        if (handled) return handled;
      }
      return json({ ok: true, service: "helen-hook" });
    }
    if (req.method !== "POST") return json({ ok: false, error: "method" }, 405);

    let body = {};
    try {
      body = await req.json();
    } catch {
      body = {};
    }
    const op = String((body && (body.op || body.action)) || "").toLowerCase();
    if (TOOL_OPS.has(op)) {
      const k = req.headers.get("x-le-key") || body.k || "";
      if (k && k !== KEY) return json({ ok: false, error: "unauthorized" }, 401);
      const handled = await handleTool(body);
      if (handled) return handled;
    }
    return blandWebhook(req, body);
  },
};
