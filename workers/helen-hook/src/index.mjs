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
  sanitizeApt,
  shouldBookFromWebhook,
  spokenConfirm,
  spokenDocs,
  spokenPhone,
  spokenWindowsLine,
  shortAddress,
  dialWasMiss,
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
const OFFICE_CIDS = new Set(["7185941850"]);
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
  "leave_message",
  "takemessage",
  "message",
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
  "lookup_address",
  "address",
  "geocode",
  "caller_id",
  "callerid",
  "from",
]);
const TONE_URL = "https://sdk.twilio.com/js/client/sounds/releases/1.0.0/outgoing.mp3";
const OFFICE_EMAIL = "office@leelectrical.us";
const BLAND_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36";
let helenInboundCache = { at: 0, data: null };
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
    apt: sanitizeApt(analysis.apt || ""),
    issue: String(analysis.issue || body.summary || "").trim(),
    date: String(analysis.preferred_date || analysis.date || "").trim(),
    time: String(analysis.preferred_time || analysis.time || "").trim(),
    bookedOnCall: !!(analysis.booked_on_call || body.booked_on_call),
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

async function emailOfficeMessage(body) {
  const name = realPersonName(body.name || body.customerName || "") || "Caller";
  const phone = digits(body.phone || body.phone_number || body.from || "");
  const spoken = phone ? spokenPhone(phone) : "";
  const address = String(body.address || "").trim();
  const msg = String(body.message || body.notes || body.issue || "").trim();
  const lines = [
    "Phone message (Helen — Levi did not pick up)",
    "",
    `Name: ${name}`,
    phone ? `Phone: ${spoken} (${phone})` : "Phone: unknown",
    address ? `Address: ${address}` : "",
    "",
    "Message:",
    msg || "(no notes)",
  ].filter((line, i, arr) => line !== "" || (i > 0 && arr[i - 1] !== ""));
  return enqueueCmd({
    type: "send_customer_email",
    lane: "deterministic",
    jobId: "helen-message",
    idempotencyKey: `helen-msg-${phone || "nophone"}-${Date.now()}`,
    payload: {
      email: OFFICE_EMAIL,
      subject: `Phone message: ${name}${phone ? " " + phone : ""}`,
      message: lines.join("\n"),
    },
  });
}

async function maybeEmailMissedTransfer(env, body) {
  const d = digits(body.phone || body.phone_number || body.from || "");
  const msg = String(body.message || body.notes || body.issue || "").trim();
  if (!d || !msg || !env || !env.HELEN_XFER) return;
  try {
    const want = await env.HELEN_XFER.get("take_msg:" + d);
    if (!want) return;
    await emailOfficeMessage(body);
    await env.HELEN_XFER.delete("take_msg:" + d);
  } catch {
    /* save still works */
  }
}

async function handleLeaveMessage(body, env) {
  const msg = String(body.message || body.notes || body.issue || "").trim();
  if (!msg) {
    return json({
      ok: false,
      message: "Ask what the message is, then call LeaveMessage again.",
    });
  }
  const enq = await emailOfficeMessage(body);
  try {
    await helen("save", {
      ...body,
      issue: msg,
      notes: msg,
    });
  } catch {
    /* email is the main path */
  }
  const d = digits(body.phone || body.phone_number || body.from || "");
  if (d && env && env.HELEN_XFER) {
    try {
      await env.HELEN_XFER.delete("take_msg:" + d);
    } catch {
      /* ignore */
    }
  }
  return json({
    ok: true,
    emailed: !!(enq && enq.ok),
    message: "Got it. I'll make sure Levi gets the message.",
  });
}

function realPersonName(n) {
  const s = String(n || "").trim();
  if (!s) return "";
  if (/^(caller|unknown|user|customer|there|test|new customer|the caller|fooled you|fold you)$/i.test(s)) return "";
  return s;
}

function enhanceLookup(body) {
  const hay = [body.name, body.businessName, body.companyName].filter(Boolean).join(" ");
  const mgmt = !!(body.isManagementCompany || isManagementName(hay));
  const name = realPersonName(body.name);
  const businessName = realPersonName(body.businessName) || body.businessName;
  return {
    ...body,
    name,
    businessName,
    name_unknown: !name,
    isManagementCompany: mgmt,
    management: mgmt,
    skipEmailBilling: mgmt || !!body.skipEmailBilling,
    transfer_return: false,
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

function isOfficeDid(phone) {
  const d = digits(phone);
  return !d || d === digits(TWILIO_DID) || d === digits(HELEN_DID);
}

async function resolveCallerId(env, body = {}) {
  try {
    const data = await twilioGet(env, "Calls.json?Status=in-progress&PageSize=20");
    const ins = (data.calls || []).filter(
      (c) => c.to === TWILIO_DID && !isOfficeDid(c.from) && !sameLineAsLevi(c.from),
    );
    ins.sort((a, b) => Date.parse(b.start_time || 0) - Date.parse(a.start_time || 0));
    if (ins[0] && ins[0].from) return `+1${digits(ins[0].from)}`;
  } catch {
    /* fall through */
  }
  let phone = String(body.phone || body.caller_id || body.from || body.phone_number || "").trim();
  if (isOfficeDid(phone)) {
    const live = await getLive(env, phone);
    if (live && live.from && !isOfficeDid(live.from)) phone = live.from;
  }
  const d = digits(phone);
  if (!d || isOfficeDid(d) || sameLineAsLevi(d)) return "";
  return `+1${d}`;
}

async function handleCallerId(body, env) {
  const phone = await resolveCallerId(env, body);
  const spoken = spokenPhone(phone);
  return json({
    ok: true,
    phone,
    caller_id: phone,
    callerId: phone,
    spoken,
    spoken_caller_id: spoken,
    last4: digits(phone).slice(-4),
    message: spoken ? `Incoming caller ID is ${spoken}.` : "No caller ID on this call.",
  });
}

const US_STATE_NAMES = {
  AL: "Alabama", AK: "Alaska", AZ: "Arizona", AR: "Arkansas", CA: "California",
  CO: "Colorado", CT: "Connecticut", DE: "Delaware", DC: "District of Columbia",
  FL: "Florida", GA: "Georgia", HI: "Hawaii", ID: "Idaho", IL: "Illinois",
  IN: "Indiana", IA: "Iowa", KS: "Kansas", KY: "Kentucky", LA: "Louisiana",
  ME: "Maine", MD: "Maryland", MA: "Massachusetts", MI: "Michigan", MN: "Minnesota",
  MS: "Mississippi", MO: "Missouri", MT: "Montana", NE: "Nebraska", NV: "Nevada",
  NH: "New Hampshire", NJ: "New Jersey", NM: "New Mexico", NY: "New York",
  NC: "North Carolina", ND: "North Dakota", OH: "Ohio", OK: "Oklahoma", OR: "Oregon",
  PA: "Pennsylvania", RI: "Rhode Island", SC: "South Carolina", SD: "South Dakota",
  TN: "Tennessee", TX: "Texas", UT: "Utah", VT: "Vermont", VA: "Virginia",
  WA: "Washington", WV: "West Virginia", WI: "Wisconsin", WY: "Wyoming",
};

function isZipCode(s) {
  return /^\d{5}(-\d{4})?$/.test(String(s || "").trim());
}

function parseAddressParts(body = {}) {
  let zip = String(body.zip || body.postal || body.postalcode || body.postal_code || "")
    .replace(/\D/g, "")
    .slice(0, 5);
  let state = String(body.state || "").trim();
  let city = String(body.city || body.borough || "").trim();
  let unit = String(body.unit || body.apt || body.apartment || body.suite || "").trim();
  if (isZipCode(unit)) unit = "";
  let street = String(body.street || body.address || body.q || body.query || body.text || "").trim();
  const extra = [street, city, state, zip].filter(Boolean).join(", ");
  const zipM = extra.match(/\b(\d{5})(?:-\d{4})?\b/);
  if (!zip && zipM) zip = zipM[1];
  const stateKeys = Object.keys(US_STATE_NAMES);
  const stateAbbr = extra.match(new RegExp(`\\b(${stateKeys.join("|")})\\b`, "i"));
  const stateName = extra.match(
    new RegExp(`\\b(${Object.values(US_STATE_NAMES).join("|")})\\b`, "i"),
  );
  if (!state) {
    if (stateAbbr) state = stateAbbr[1].toUpperCase();
    else if (stateName) {
      const hit = Object.entries(US_STATE_NAMES).find(
        ([, n]) => n.toLowerCase() === stateName[1].toLowerCase(),
      );
      if (hit) state = hit[0];
    }
  } else if (state.length > 2) {
    const hit = Object.entries(US_STATE_NAMES).find(
      ([, n]) => n.toLowerCase() === state.toLowerCase(),
    );
    state = hit ? hit[0] : state.slice(0, 2).toUpperCase();
  } else {
    state = state.toUpperCase();
  }
  let work = street;
  if (zip) work = work.replace(new RegExp(`,?\\s*${zip}(?:-\\d{4})?\\b`), "");
  if (state) {
    work = work.replace(new RegExp(`,?\\s*\\b${state}\\b`, "i"), "");
    const stName = US_STATE_NAMES[state] || "";
    if (stName) work = work.replace(new RegExp(`,?\\s*\\b${stName}\\b`, "i"), "");
  }
  work = work.replace(/,+\s*$/, "").trim();
  if (!city && work.includes(",")) {
    const parts = work.split(",").map((p) => p.trim()).filter(Boolean);
    if (parts.length >= 2) {
      city = parts[parts.length - 1];
      work = parts.slice(0, -1).join(", ");
    }
  }
  if (!city) {
    const suf = work.match(
      /^(\d+\s+.+?\b(?:avenue|ave|street|st|place|pl|road|rd|blvd|boulevard|drive|dr|court|ct|lane|ln|way|terrace|ter|parkway|pkwy|circle|cir|highway|hwy)\.?)\s+([A-Za-z][A-Za-z .'-]+)$/i,
    );
    if (suf) {
      work = suf[1].trim();
      city = suf[2].trim();
    }
  }
  const aptM = work.match(/\b(?:apt|apartment|unit|suite|ste)\.?\s*#?\s*([A-Za-z0-9-]+)\b/i);
  if (aptM && !isZipCode(aptM[1])) {
    if (!unit) unit = aptM[1];
    work = work.replace(aptM[0], "").replace(/,\s*,/g, ",").trim();
  }
  street = work.replace(/,+\s*$/, "").replace(/\s+/g, " ").trim();
  city = city.replace(/\s+/g, " ").trim();
  return { street, city, state, zip, unit };
}

function composeAddress(p) {
  const bits = [p.street];
  if (p.unit && !isZipCode(p.unit)) bits.push(`Unit ${p.unit}`);
  if (p.city) bits.push(p.city);
  if (p.state) bits.push(p.state);
  let line = bits.filter(Boolean).join(", ");
  if (p.zip) line = line ? `${line} ${p.zip}` : p.zip;
  return line.replace(/\s+/g, " ").trim();
}

function nycLikely(p) {
  if (p.state && p.state !== "NY") return false;
  if (p.zip && !/^(100|101|102|103|104|111|112|113|114|116)\d{2}$/.test(p.zip)) return false;
  if (p.city && /hillside|newark|jersey|elizabeth|union|teaneck|chantilly|paterson|passaic|hackensack/i.test(p.city)) {
    return false;
  }
  return !p.state || p.state === "NY";
}

async function nycGeosearch(q) {
  const url =
    "https://geosearch.planninglabs.nyc/v2/autocomplete?text=" +
    encodeURIComponent(q) +
    "&size=5";
  let data = {};
  try {
    const r = await fetch(url, { headers: { accept: "application/json" } });
    data = await r.json();
  } catch {
    return null;
  }
  const feats = Array.isArray(data.features) ? data.features : [];
  const hits = feats
    .map((f) => {
      const prop = (f && f.properties) || {};
      const line = String(prop.label || "")
        .replace(/, USA$/i, "")
        .trim();
      const zip = String(prop.postalcode || prop.pad || "").trim();
      const borough = String(prop.borough || prop.neighbourhood || "").trim();
      return {
        line,
        spoken: [line, zip && zip.length === 5 ? zip : ""].filter(Boolean).join(", "),
        borough,
        zip,
        city: borough || "New York",
        state: "NY",
      };
    })
    .filter((h) => h.line);
  return hits[0] || null;
}

async function handleLookupAddress(body) {
  const p = parseAddressParts(flattenBody(body));
  if (!p.street || p.street.replace(/\d/g, "").trim().length < 2) {
    return json({
      ok: false,
      found: false,
      message: "Need a street number and street name.",
    });
  }
  let nyc = null;
  if (nycLikely(p)) {
    nyc = await nycGeosearch(p.street);
    if (
      nyc &&
      p.city &&
      nyc.city &&
      !String(nyc.city).toLowerCase().includes(p.city.toLowerCase()) &&
      !p.city.toLowerCase().includes(String(nyc.borough || "").toLowerCase())
    ) {
      nyc = null;
    }
  }
  if (nyc) {
    return json({
      ok: true,
      found: true,
      address: nyc.line,
      spoken: nyc.spoken,
      zip: nyc.zip,
      city: nyc.city,
      state: "NY",
      unit: p.unit || "",
      message: `Confirm: ${nyc.spoken}`,
    });
  }
  const composed = composeAddress(p);
  if (p.city || p.zip) {
    return json({
      ok: true,
      found: true,
      composed: true,
      address: composed,
      spoken: composed,
      zip: p.zip,
      city: p.city,
      state: p.state,
      unit: p.unit || "",
      message: `Confirm: ${composed}. A 5-digit number is the zip, not a unit. Do not guess a different city.`,
    });
  }
  return json({
    ok: true,
    found: false,
    composed: false,
    address: p.street,
    spoken: p.street,
    zip: p.zip || "",
    city: p.city || "",
    state: p.state || "",
    unit: p.unit || "",
    need_city_zip: true,
    message: `I have ${p.street}. Ask the city, state, and zip. Do not guess a city. A 5-digit number is the zip, not a unit.`,
  });
}

async function handleTool(body, env) {
  const flat = flattenBody(body);
  const op = String(flat.op || flat.action || "").toLowerCase();
  if (op === "lookup" || op === "") {
    let phone = await resolveCallerId(env, flat);
    if (!phone) {
      return json({
        ok: true,
        found: false,
        name: "",
        address: "",
        phone: "",
        caller_id: "",
        callerId: "",
        spoken_caller_id: "",
        spoken_confirm: "",
        name_unknown: true,
        message: "Ask their name. Use the name they say. Do not guess a name. Never say homeowner.",
      });
    }
    flat.phone = phone;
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
        if (!enhanced.issue && invoices[0]) {
          enhanced.issue = invoices[0].spoken || invoices[0].title || invoices[0].address || "";
        }
      } catch {
        /* lookup still useful without docs */
      }
    }
    const d = digits(phone);
    if (env && env.HELEN_XFER && d) {
      try {
        const ctxRaw = await env.HELEN_XFER.get("ctx:" + d);
        const pull = await env.HELEN_XFER.get("pullback:" + d);
        // pullback alone is enough — missing ctx used to skip transfer_return entirely.
        if (pull) {
          let ctx = {};
          if (ctxRaw) {
            try {
              ctx = JSON.parse(ctxRaw) || {};
            } catch {
              ctx = {};
            }
          }
          enhanced.transfer_return = true;
          enhanced.context = ctx;
          if (ctx.issue && !enhanced.issue) enhanced.issue = ctx.issue;
          if (ctx.name && !enhanced.name) enhanced.name = realPersonName(ctx.name);
          if (ctx.address && !enhanced.address) enhanced.address = ctx.address;
          enhanced.message =
            "Same caller, back from a transfer. Do not greet from scratch. Do not say owner. Say: we can't get a hold of him. Can I take a message? Take the message, then SaveCallerNotes or LeaveMessage. Keep talking. Do not hang up.";
          try {
            await env.HELEN_XFER.delete("pullback:" + d);
          } catch {
            /* ignore */
          }
        }
      } catch {
        /* ignore */
      }
    }
    enhanced.caller_id = phone;
    enhanced.callerId = phone;
    enhanced.spoken_caller_id = spokenPhone(phone);
    if (enhanced.transfer_return) {
      enhanced.spoken_confirm = "";
    } else {
      enhanced.spoken_confirm = spokenConfirm({
        found: enhanced.found,
        name: enhanced.name,
        address: enhanced.address,
        callerId: phone,
        byName: !!(flat.name && enhanced.found),
      });
      if (enhanced.found && !enhanced.name) {
        const place = shortAddress(enhanced.address);
        enhanced.message = place
          ? `No name on file. Ask their name first. Then: are you calling regarding ${place}, or is this a new service? Never say homeowner.`
          : "No name on file. Ask their name. Never say homeowner.";
      }
    }
    return json(enhanced, result.status >= 400 ? result.status : 200);
  }
  if (op === "caller_id" || op === "callerid" || op === "from") {
    return handleCallerId(flat, env);
  }
  if (op === "slots" || op === "checkslots") return handleSlots(flat);
  if (op === "leave_message" || op === "takemessage" || op === "message") {
    return handleLeaveMessage(flat, env);
  }
  if (op === "book" || op === "bookappointment" || op === "save" || op === "save_lead" || op === "savelead") {
    const nm = realPersonName(flat.name || flat.customerName || "");
    const ph = digits(flat.phone || flat.phone_number || "");
    if (op.startsWith("book") && (!nm || ph.length !== 10 || ph.startsWith("123"))) {
      return json({
        ok: false,
        booked: false,
        message: "Need a real first and last name and a real 10-digit phone before booking.",
      });
    }
    if (!nm && (op === "save" || op === "save_lead" || op === "savelead")) {
      flat.name = "";
    }
    flat.apt = sanitizeApt(flat.apt);
    if (op.startsWith("book") && env && env.HELEN_XFER) {
      const today = nyParts().ymd;
      const date = parseDateWord(flat.date || "", today) || String(flat.start || "").slice(0, 10);
      const clock = parseClock(flat.time || String(flat.start || "").slice(11, 16));
      const slot = date && clock
        ? `${date}T${String(clock.hour).padStart(2, "0")}:${String(clock.minute).padStart(2, "0")}`
        : "";
      const lockKey = slot ? `book:${ph || "nophone"}:${slot}` : "";
      if (lockKey) {
        try {
          const held = await env.HELEN_XFER.get(lockKey);
          if (held) {
            return json({
              ok: true,
              booked: true,
              duplicate: true,
              jobId: held,
              start: slot,
              message: "Okay, appointment is already put in. Do not book again.",
            });
          }
        } catch {
          /* fall through */
        }
      }
      const result = await helen(op, flat);
      const body = result.body || {};
      if (lockKey && body.booked && body.jobId) {
        try {
          await env.HELEN_XFER.put(lockKey, String(body.jobId), { expirationTtl: 86400 });
        } catch {
          /* ignore */
        }
      }
      await maybeEmailMissedTransfer(env, flat);
      return json(body, result.status >= 400 ? result.status : 200);
    }
    const result = await helen(op, flat);
    await maybeEmailMissedTransfer(env, flat);
    return json(result.body || {}, result.status >= 400 ? result.status : 200);
  }
  if (op === "list" || op === "appointments" || op === "listappointments") return handleList(flat);
  if (op === "edit" || op === "update" || op === "color" || op === "delete" || op === "manage") {
    return handleManage(flat);
  }
  if (op === "lookup_address" || op === "address" || op === "geocode") {
    return handleLookupAddress(flat);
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

function callerRole(from) {
  const d = digits(from);
  if (d === digits(LEVI_DID)) return "levi";
  if (OFFICE_CIDS.has(d)) return "office";
  return "customer";
}

function helenOpeners(from) {
  const role = callerRole(from);
  if (role === "levi") {
    return {
      first_sentence: "Hi Levi, how can I help you?",
      request_data: { caller_role: "levi", known_name: "Levi" },
    };
  }
  if (role === "office") {
    return { first_sentence: "Hi.", request_data: { caller_role: "office" } };
  }
  return { request_data: { caller_role: "customer" } };
}

function twilioAuth(env) {
  return btoa(`${env.TWILIO_ACCOUNT_SID}:${env.TWILIO_AUTH_TOKEN}`);
}

async function twilioForm(env, path, params) {
  const sid = env && env.TWILIO_ACCOUNT_SID;
  if (!sid || !env.TWILIO_AUTH_TOKEN) return { error: "no_twilio_secret" };
  const body = new URLSearchParams();
  for (const [k, v] of Object.entries(params || {})) {
    if (Array.isArray(v)) v.forEach((item) => body.append(k, String(item)));
    else if (v != null && v !== "") body.append(k, String(v));
  }
  const r = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/${path}`, {
    method: "POST",
    headers: {
      Authorization: `Basic ${twilioAuth(env)}`,
      "content-type": "application/x-www-form-urlencoded",
    },
    body,
  });
  return r.json().catch(() => ({}));
}

async function twilioGet(env, path) {
  const sid = env && env.TWILIO_ACCOUNT_SID;
  if (!sid || !env.TWILIO_AUTH_TOKEN) return {};
  const r = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/${path}`, {
    headers: { Authorization: `Basic ${twilioAuth(env)}` },
  });
  return r.json().catch(() => ({}));
}

async function putLive(env, obj) {
  const kv = env && env.HELEN_XFER;
  if (!kv) return;
  const payload = JSON.stringify(obj);
  await kv.put("conf:live", payload, { expirationTtl: 3600 });
  const keys = [obj.from, TWILIO_DID, HELEN_DID].map(digits).filter(Boolean);
  for (const k of [...new Set(keys)]) {
    await kv.put("conf:" + k, payload, { expirationTtl: 3600 });
  }
}

async function getLive(env, phone) {
  const kv = env && env.HELEN_XFER;
  if (!kv) return null;
  const d = digits(phone);
  const raw = (d && (await kv.get("conf:" + d))) || (await kv.get("conf:live"));
  if (!raw) return null;
  try {
    const live = JSON.parse(raw);
    if (d && live && live.from && digits(live.from) && digits(live.from) !== d && d !== digits(TWILIO_DID) && d !== digits(HELEN_DID)) {
      return null;
    }
    return live;
  } catch {
    return null;
  }
}

function conferenceRows(data) {
  return Array.isArray(data && data.conferences) ? data.conferences : [];
}

function conferenceName(c) {
  return String((c && (c.friendly_name || c.friendlyName || c.sid)) || "");
}

async function conferenceByName(env, conf) {
  if (!conf) return null;
  const q = `FriendlyName=${encodeURIComponent(conf)}&Status=in-progress`;
  const liveRows = conferenceRows(await twilioGet(env, `Conferences.json?${q}`));
  const live = liveRows.find((c) => String(c.status) === "in-progress") || liveRows[0];
  if (live) return live;
  const anyRows = conferenceRows(
    await twilioGet(env, `Conferences.json?FriendlyName=${encodeURIComponent(conf)}`),
  );
  return (
    anyRows.find((c) => ["in-progress", "init"].includes(String(c.status || ""))) ||
    anyRows[0] ||
    null
  );
}

async function anyHelenConference(env) {
  const rows = conferenceRows(await twilioGet(env, "Conferences.json?Status=in-progress"));
  return rows.find((c) => /^helen/i.test(conferenceName(c))) || null;
}

async function conferenceLive(env, conf) {
  const c = await conferenceByName(env, conf);
  return !!(c && ["in-progress", "init"].includes(String(c.status || "")));
}

async function dialConference(env, { to, conf, timeout }) {
  const inner = `<Response><Dial timeout="${timeout || 60}"><Conference startConferenceOnEnter="true" endConferenceOnExit="false" beep="false">${xmlEsc(conf)}</Conference></Dial></Response>`;
  return twilioForm(env, "Calls.json", {
    To: to,
    From: TWILIO_DID,
    Twiml: inner,
    Timeout: String(timeout || 60),
  });
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function conferenceParticipantCount(env, conf) {
  const row = await conferenceByName(env, conf);
  const sid = row && row.sid;
  if (!sid) return 0;
  const data = await twilioGet(env, `Conferences/${sid}/Participants.json?PageSize=20`);
  return (data.participants || []).length;
}

async function pickupHelenSoon(env, live) {
  const conf = live && live.conf;
  if (!env || !conf) return;
  let placed = null;
  try {
    placed = await inviteKarenHelen(env, live);
  } catch {
    placed = null;
  }
  const callId =
    (placed && (placed.call_id || placed.callId || placed.c_id || (placed.data && placed.data.call_id))) || "";
  const bad = !placed || placed.status === "error" || placed.errors;
  if (!bad) {
    for (let i = 0; i < 24; i++) {
      await sleep(500);
      if (await conferenceHasTwo(env, conf)) return;
    }
    if (callId) await blandStop(env, callId);
    await sleep(1200);
    if (await conferenceHasTwo(env, conf)) return;
  }
  if (await conferenceHasTwo(env, conf)) return;
  let extraSid = "";
  try {
    const created = await dialConference(env, { to: HELEN_DID, conf, timeout: 60 });
    extraSid = (created && (created.sid || created.call_sid)) || "";
  } catch {
    return;
  }
  for (let i = 0; i < 12; i++) {
    await sleep(400);
    const n = await conferenceParticipantCount(env, conf);
    // Primary Helen already in: kill the backup dial so it cannot join later (dual-Helen).
    if (n >= 2 && extraSid) {
      try {
        await hangupCall(env, extraSid);
      } catch {
        /* ignore */
      }
      return;
    }
    if (n >= 2) return;
  }
  if (extraSid && (await conferenceHasTwo(env, conf))) {
    try {
      await hangupCall(env, extraSid);
    } catch {
      /* ignore */
    }
  }
}

async function conferenceSid(env, conf) {
  const row = await conferenceByName(env, conf);
  return (row && row.sid) || "";
}


async function hangExtraHelenIfDual(env, conf) {
  if (!env || !conf) return;
  const row = await conferenceByName(env, conf);
  const sid = row && row.sid;
  if (!sid) return;
  const data = await twilioGet(env, `Conferences/${sid}/Participants.json?PageSize=20`);
  const parts = data.participants || [];
  if (parts.length < 3) return;
  // Caller + two Helens (or Levi + extras): hang the newest non-customer muted/unmuted Helen-like leg beyond 2 total keep.
  // Prefer hanging callSids that are not the oldest two participants.
  const sorted = [...parts].sort((a, b) => String(a.date_created || "").localeCompare(String(b.date_created || "")));
  for (const p of sorted.slice(2)) {
    const callSid = p.call_sid || p.callSid || p.sid;
    if (callSid) {
      try {
        await hangupCall(env, callSid);
      } catch {
        /* ignore */
      }
    }
  }
}

async function setHelenMuted(env, live, muted) {
  if (!live || !live.conf || !live.helenSid) return;
  const sid = await conferenceSid(env, live.conf);
  if (!sid) return;
  await twilioForm(env, `Conferences/${sid}/Participants/${live.helenSid}.json`, {
    Muted: muted ? "true" : "false",
  });
}

function conferenceWaitTwiml(conf, origin, { endOnExit = true } = {}) {
  if (!conf) return null;
  const wait = `${origin}/twilio/hold?k=${encodeURIComponent(KEY)}`;
  return twiml(
    `<Dial><Conference startConferenceOnEnter="true" endConferenceOnExit="${endOnExit ? "true" : "false"}" beep="false" waitUrl="${xmlEsc(wait)}" waitMethod="GET">${xmlEsc(conf)}</Conference></Dial>`,
  );
}

function resumeConferenceTwiml(live, origin) {
  const conf = (live && (live.xfer || live.conf)) || "";
  return conferenceWaitTwiml(conf, origin, { endOnExit: true });
}

async function liveFromMiss(env, params) {
  const kv = env && env.HELEN_XFER;
  const conf = String((params && params.conf) || "").replace(/[^A-Za-z0-9]/g, "").slice(0, 40);
  const sid = String((params && params.CallSid) || "").trim();
  if (kv && conf) {
    try {
      const raw = await kv.get("xfer:" + conf);
      if (raw) return JSON.parse(raw);
    } catch {
      /* fall through */
    }
  }
  if (kv && sid) {
    try {
      const raw = await kv.get("leg:" + sid);
      if (raw) return JSON.parse(raw);
    } catch {
      /* fall through */
    }
  }
  return (await getLive(env, "")) || (await getLive(env, (params && (params.From || params.from)) || ""));
}

async function markTakeMessage(env, from) {
  const d = digits(from);
  if (!env || !env.HELEN_XFER || !d) return;
  try {
    await env.HELEN_XFER.put("pullback:" + d, "1", { expirationTtl: 180 });
    await env.HELEN_XFER.put("take_msg:" + d, "1", { expirationTtl: 900 });
  } catch {
    /* ignore */
  }
}

async function helenCallLive(env, helenSid) {
  if (!helenSid) return false;
  const c = await twilioGet(env, `Calls/${helenSid}.json`);
  return ["in-progress", "ringing", "queued"].includes(String((c && c.status) || ""));
}

async function getHelenInbound(env) {
  if (helenInboundCache.data && Date.now() - helenInboundCache.at < 60000) return helenInboundCache.data;
  const key = env && env.BLAND_API_KEY;
  if (!key) return null;
  const r = await fetch("https://api.bland.ai/v1/inbound/+13203857608", {
    headers: { authorization: `Bearer ${key}`, "User-Agent": BLAND_UA },
  });
  const data = await r.json().catch(() => null);
  if (data && data.prompt) helenInboundCache = { at: Date.now(), data };
  return data;
}

async function blandStop(env, callId) {
  const key = env && env.BLAND_API_KEY;
  if (!key || !callId) return;
  try {
    await fetch(`https://api.bland.ai/v1/calls/${callId}/stop`, {
      method: "POST",
      headers: { authorization: `Bearer ${key}`, "User-Agent": BLAND_UA },
    });
  } catch {
    /* slot may free on its own */
  }
}

async function conferenceHasTwo(env, conf) {
  const row = await conferenceByName(env, conf);
  const sid = row && row.sid;
  if (!sid) return false;
  const data = await twilioGet(env, `Conferences/${sid}/Participants.json?PageSize=20`);
  return (data.participants || []).length >= 2;
}

async function inviteKarenHelen(env, live) {
  const key = env && env.BLAND_API_KEY;
  if (!key || !live || !live.conf) return null;
  const inbound = await getHelenInbound(env);
  if (!inbound || !inbound.prompt) return null;
  if (env.HELEN_XFER) {
    try {
      await env.HELEN_XFER.put(
        "expect_helen",
        JSON.stringify({
          conf: live.conf,
          customer: digits(live.from),
          parentSid: live.parentSid || "",
        }),
        { expirationTtl: 90 },
      );
    } catch {
      /* join still works via conf:live */
    }
  }
  const open = helenOpeners(live.from);
  const body = {
    phone_number: TWILIO_DID,
    voice: "Karen",
    model: "enhanced",
    task: inbound.prompt,
    tools: inbound.tools || [],
    webhook: inbound.webhook,
    record: true,
    max_duration: inbound.max_duration || 30,
    temperature: inbound.temperature,
    interruption_threshold: inbound.interruption_threshold || 200,
    background_track: inbound.background_track,
    voice_settings: inbound.voice_settings,
    pronunciation_guide: inbound.pronunciation_guide,
    keywords: inbound.keywords,
    language: inbound.language || "en-US",
    timezone: inbound.timezone || "America/New_York",
    wait_for_greeting: false,
    dynamic_data: inbound.dynamic_data,
    request_data: { ...(inbound.request_data || {}), ...open.request_data },
  };
  if (open.first_sentence) body.first_sentence = open.first_sentence;
  const r = await fetch("https://api.bland.ai/v1/calls", {
    method: "POST",
    headers: {
      authorization: `Bearer ${key}`,
      "content-type": "application/json",
      "User-Agent": BLAND_UA,
    },
    body: JSON.stringify(body),
  });
  return r.json().catch(() => ({}));
}

async function ensureHelenInConf(env, live, conf) {
  if (!env || !conf) return live;
  if (live && live.helenSid && (await helenCallLive(env, live.helenSid))) {
    await setHelenMuted(env, live, false);
    return live;
  }
  const next = { ...(live || {}), conf };
  await putLive(env, next);
  try {
    await inviteKarenHelen(env, next);
  } catch {
    await dialConference(env, { to: HELEN_DID, conf, timeout: 60 });
  }
  return next;
}

async function pullParentToHelen(env, live, origin) {
  if (!env) return false;
  let parentSid = live && live.parentSid;
  if (!parentSid) {
    const parent = await findLiveParent(env, (live && live.from) || "");
    parentSid = parent && parent.sid;
  }
  if (!parentSid) return false;
  const kv = env.HELEN_XFER;
  if (kv) {
    try {
      const already = await kv.get("pulled:" + parentSid);
      if (already) return true;
      await kv.put("pulled:" + parentSid, "1", { expirationTtl: 120 });
    } catch {
      /* continue */
    }
  }
  await markTakeMessage(env, live && live.from);
  const parkedIn = (live && live.xfer) || "";
  const conf = parkedIn || (live && live.conf) || "";
  await ensureHelenInConf(env, live, conf);
  if (parkedIn) return true;
  const wait = `${origin}/twilio/hold?k=${encodeURIComponent(KEY)}`;
  const fromRaw = (live && live.from) || TWILIO_DID;
  const inner = conf
    ? `<Dial><Conference startConferenceOnEnter="true" endConferenceOnExit="true" beep="false" waitUrl="${xmlEsc(wait)}" waitMethod="GET">${xmlEsc(conf)}</Conference></Dial>`
    : `<Dial callerId="${xmlEsc(fromRaw)}" timeout="60" answerOnBridge="true"><Number>${HELEN_DID}</Number></Dial>`;
  await twilioForm(env, `Calls/${parentSid}.json`, {
    Twiml: `<?xml version="1.0" encoding="UTF-8"?><Response>${inner}</Response>`,
  });
  return true;
}

async function dropHelenLive(env, from) {
  const live = await getLive(env, from);
  if (live && live.helenSid) await hangupCall(env, live.helenSid);
}

async function addConferenceParticipant(env, { conf, to, from, timeout, amdUrl, statusUrl }) {
  const fromE164 =
    digits(from) && digits(from) !== digits(TWILIO_DID) && digits(from) !== digits(HELEN_DID)
      ? `+1${digits(from)}`
      : "";
  if (!fromE164) return {};
  const confSid = await conferenceSid(env, conf);
  if (!confSid) return {};
  const params = {
    To: to,
    From: fromE164,
    EarlyMedia: "false",
    Timeout: String(timeout || 20),
    Beep: "false",
    StartConferenceOnEnter: "true",
    EndConferenceOnExit: "false",
    MachineDetection: "Enable",
    MachineDetectionTimeout: "5",
    AsyncAmd: "true",
  };
  if (amdUrl) {
    params.AsyncAmdStatusCallback = amdUrl;
    params.AsyncAmdStatusCallbackMethod = "POST";
  }
  if (statusUrl) {
    params.StatusCallback = statusUrl;
    params.StatusCallbackMethod = "POST";
    params.StatusCallbackEvent = ["initiated", "ringing", "answered", "completed"];
  }
  const created = await twilioForm(env, `Conferences/${confSid}/Participants.json`, params);
  if (created && (created.sid || created.call_sid)) return created;
  return {};
}

async function findLiveParent(env, from) {
  const data = await twilioGet(env, "Calls.json?Status=in-progress&PageSize=20");
  const calls = data.calls || [];
  const wantFrom = digits(from);
  return (
    calls.find((c) => c.to === TWILIO_DID && (!wantFrom || digits(c.from) === wantFrom)) ||
    calls.find((c) => c.to === TWILIO_DID) ||
    null
  );
}

async function hangupCall(env, callSid) {
  if (!callSid) return;
  await twilioForm(env, `Calls/${callSid}.json`, { Status: "completed" });
}

async function kickConferenceParticipant(env, conf, callSid) {
  const confSid = await conferenceSid(env, conf);
  if (!confSid || !callSid) return false;
  const sid = env && env.TWILIO_ACCOUNT_SID;
  if (!sid || !env.TWILIO_AUTH_TOKEN) return false;
  const r = await fetch(
    `https://api.twilio.com/2010-04-01/Accounts/${sid}/Conferences/${confSid}/Participants/${callSid}.json`,
    { method: "DELETE", headers: { Authorization: `Basic ${twilioAuth(env)}` } },
  );
  return r.ok || r.status === 204;
}

async function waitHuman(env, callSid, ms = 14000) {
  const start = Date.now();
  let inProgressAt = 0;
  while (Date.now() - start < ms) {
    let amd = "";
    try {
      amd = (env && env.HELEN_XFER && (await env.HELEN_XFER.get("amd:" + callSid))) || "";
    } catch {
      amd = "";
    }
    const c = await twilioGet(env, `Calls/${callSid}.json`);
    const st = String(c.status || "");
    const by = String(c.answered_by || amd || "").toLowerCase();
    if (by.startsWith("machine") || by === "fax" || String(amd).toLowerCase().startsWith("machine")) {
      return { answered: false, status: "machine", by };
    }
    if (["completed", "busy", "failed", "no-answer", "canceled"].includes(st)) {
      return { answered: false, status: st, by };
    }
    if (st === "in-progress") {
      if (!inProgressAt) inProgressAt = Date.now();
      if (by === "human") return { answered: true, status: st, by };
      // AMD usually reports within a few seconds. If still live with no machine, treat as Levi.
      if (Date.now() - inProgressAt >= 6000) return { answered: true, status: st, by: by || "assumed_human" };
    }
    await new Promise((r) => setTimeout(r, 600));
  }
  return { answered: false, status: "timeout" };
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
  if (String(parent.status) !== "in-progress") return { ok: false, error: "parent_not_live" };
  if (sameLineAsLevi(parent.from || from)) return { ok: false, error: "same_line" };
  let callerRaw = parent.from || (wantFrom ? `+1${wantFrom}` : "");
  if (!digits(callerRaw) || digits(callerRaw) === digits(TWILIO_DID) || digits(callerRaw) === digits(HELEN_DID)) {
    callerRaw = wantFrom ? `+1${wantFrom}` : "";
  }
  if (!digits(callerRaw) || digits(callerRaw) === digits(TWILIO_DID) || digits(callerRaw) === digits(HELEN_DID)) {
    return { ok: false, error: "no_real_caller_id" };
  }
  const origin = "https://le-helen-hook.office-108.workers.dev";
  const live = await getLive(env, from);
  await setHelenMuted(env, live, true);
  if (live && live.helenSid) {
    try {
      await hangupCall(env, live.helenSid);
    } catch {
      /* parent Dial still rings 219 */
    }
  }
  const packed = { ...(live || {}), from: callerRaw, parentSid: parent.sid, origin };
  delete packed.xfer;
  await putLive(env, packed);
  // Keep the caller in the Helen conference so waitUrl (the song) plays
  // while 219 rings. Kick+parent-Dial is what leaked 219 ringback. REST
  // From=customer can fail; then kick and Dial with answerOnBridge (silence,
  // original CID) instead of ringback.
  const conf = (live && live.conf) || `helen${String(parent.sid).replace(/[^A-Za-z0-9]/g, "").slice(-24)}`;
  packed.conf = conf;
  packed.helenSid = "";
  await putLive(env, packed);
  const screenUrl = `${origin}/twilio/screen?k=${encodeURIComponent(KEY)}&conf=${encodeURIComponent(conf)}`;
  const statusUrl = `${origin}/twilio/levi-leg?k=${encodeURIComponent(KEY)}&conf=${encodeURIComponent(conf)}`;
  const amdUrl = `${origin}/twilio/amd?k=${encodeURIComponent(KEY)}`;
  const created = await twilioForm(env, "Calls.json", {
    To: LEVI_DID,
    From: callerRaw,
    Url: screenUrl,
    Method: "POST",
    Timeout: "25",
    StatusCallback: statusUrl,
    StatusCallbackEvent: ["initiated", "ringing", "answered", "completed"],
    StatusCallbackMethod: "POST",
    MachineDetection: "Enable",
    MachineDetectionTimeout: "5",
    AsyncAmd: "true",
    AsyncAmdStatusCallback: amdUrl,
    AsyncAmdStatusCallbackMethod: "POST",
  });
  const childSid = (created && (created.sid || created.call_sid)) || "";
  if (childSid) {
    if (env.HELEN_XFER) {
      try {
        await env.HELEN_XFER.put("leg:" + childSid, JSON.stringify({ ...packed, leviSid: childSid }), {
          expirationTtl: 180,
        });
        await env.HELEN_XFER.put("xfer:" + conf, JSON.stringify({ ...packed, leviSid: childSid }), {
          expirationTtl: 180,
        });
      } catch {
        /* ring still works */
      }
    }
    return { ok: true, status: 200, callSid: childSid, via: "conf-hold" };
  }
  const kicked = await kickConferenceParticipant(env, conf, parent.sid);
  if (kicked) return { ok: true, status: 200, callSid: parent.sid, via: "conf-kick" };
  const url = `${origin}/twilio/dial-levi?k=${encodeURIComponent(KEY)}`;
  const upd = await fetch(
    `https://api.twilio.com/2010-04-01/Accounts/${sid}/Calls/${parent.sid}.json`,
    {
      method: "POST",
      headers: {
        Authorization: `Basic ${auth}`,
        "content-type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({ Url: url, Method: "POST" }),
    },
  );
  const updJson = await upd.json().catch(() => ({}));
  if (!upd.ok) {
    return { ok: false, status: upd.status, callSid: parent.sid, error: updJson.message || "dial_failed" };
  }
  return { ok: true, status: 200, callSid: parent.sid, via: "parent-url" };
}

async function helenBackOnMiss(env, params, origin) {
  const from = (params && (params.From || params.from)) || "";
  const live = await liveFromMiss(env, params || {});
  const parentSid = (live && live.parentSid) || "";
  if (env && env.HELEN_XFER && parentSid) {
    try {
      const already = await env.HELEN_XFER.get("pulled:" + parentSid);
      if (already) return { ok: true, via: "already" };
      await env.HELEN_XFER.put("pulled:" + parentSid, "1", { expirationTtl: 120 });
    } catch {
      /* still pull Helen */
    }
  }
  await markTakeMessage(env, (live && live.from) || from);
  const conf =
    (live && live.conf) ||
    String((params && params.conf) || "").replace(/[^A-Za-z0-9]/g, "").slice(0, 40);
  if (!conf) return { ok: false };
  await ensureHelenInConf(env, { ...(live || {}), from: (live && live.from) || from, conf, origin }, conf);
  // After pullback, drop any leftover backup Helen dial so transfer_return is a single Helen.
  try {
    await hangExtraHelenIfDual(env, conf);
  } catch {
    /* single Helen path still works */
  }
  return { ok: true, via: "conf-helen" };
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

function dialLeviScreened(from, origin) {
  if (sameLineAsLevi(from)) return saySameLine();
  const caller = digits(from) ? `+1${digits(from)}` : "";
  if (!caller) return sayLeviBusy();
  const actionUrl = `${origin}/twilio/levi-after?k=${encodeURIComponent(KEY)}`;
  const statusUrl = `${origin}/twilio/levi-leg?k=${encodeURIComponent(KEY)}`;
  const screenUrl = `${origin}/twilio/screen?k=${encodeURIComponent(KEY)}`;
  return twiml(
    `<Dial callerId="${xmlEsc(caller)}" timeout="25" answerOnBridge="true" action="${xmlEsc(actionUrl)}" method="POST"><Number url="${xmlEsc(screenUrl)}" method="POST" statusCallback="${xmlEsc(statusUrl)}" statusCallbackEvent="initiated ringing answered completed" statusCallbackMethod="POST">${LEVI_DID}</Number></Dial>`,
  );
}

function dialLevi(from, origin) {
  if (sameLineAsLevi(from)) return saySameLine();
  const caller = digits(from) ? `+1${digits(from)}` : TWILIO_DID;
  const action = origin ? `${origin}/twilio/levi-after?k=${encodeURIComponent(KEY)}` : "";
  const actionAttr = action ? ` action="${xmlEsc(action)}" method="POST"` : "";
  return twiml(
    `<Play>${TONE_URL}</Play><Dial callerId="${xmlEsc(caller)}" timeout="10" answerOnBridge="true"${actionAttr}><Number>${LEVI_DID}</Number></Dial>`,
  );
}

async function returnToHelen(from, origin, env) {
  const d = digits(from);
  if (env && env.HELEN_XFER && d) {
    try {
      await env.HELEN_XFER.put("pullback:" + d, "1", { expirationTtl: 120 });
    } catch {
      /* ignore */
    }
  }
  const live = await getLive(env, from);
  const conf = (live && live.conf) || "";
  if (conf) {
    try {
      await inviteKarenHelen(env, { ...(live || {}), from, conf, origin });
    } catch {
      /* conference waitUrl holds until she joins */
    }
    const wait = `${origin}/twilio/hold?k=${encodeURIComponent(KEY)}`;
    return twiml(
      `<Say voice="Polly.Joanna">I'll bring you back to the office.</Say><Dial><Conference startConferenceOnEnter="true" endConferenceOnExit="true" beep="false" waitUrl="${xmlEsc(wait)}" waitMethod="GET">${xmlEsc(conf)}</Conference></Dial>`,
    );
  }
  const caller = digits(from) ? `+1${digits(from)}` : TWILIO_DID;
  const action = `${origin}/twilio/after?k=${encodeURIComponent(KEY)}`;
  return twiml(
    `<Say voice="Polly.Joanna">I'll bring you back to the office.</Say><Dial callerId="${xmlEsc(caller)}" timeout="60" answerOnBridge="true" action="${xmlEsc(action)}" method="POST"><Number>${HELEN_DID}</Number></Dial>`,
  );
}

async function twilioScreen(req, env) {
  const params = await readParams(req);
  if (!authorized(req, params)) return json({ ok: false, error: "unauthorized" }, 401);
  const origin = new URL(req.url).origin;
  const conf = String(params.conf || "").replace(/[^A-Za-z0-9]/g, "").slice(0, 40);
  const confQ = conf ? `&conf=${conf}` : "";
  const action = xmlEsc(`${origin}/twilio/screen-result?k=${encodeURIComponent(KEY)}${confQ}`);
  const from = params.From || params.from || "";
  let name = "";
  let place = "";
  let issue = "";
  try {
    const live = await getLive(env, from);
    const d = digits((live && live.from) || from);
    const raw = env && env.HELEN_XFER && d ? await env.HELEN_XFER.get("ctx:" + d) : "";
    if (raw) {
      const ctx = JSON.parse(raw);
      name = realPersonName(ctx.name || "");
      place = shortAddress(ctx.address || "");
      issue = String(ctx.issue || "").replace(/\s+/g, " ").trim().slice(0, 80);
    }
  } catch {
    /* whisper still works without context */
  }
  const bits = [name, place, issue].filter(Boolean);
  const say = bits.length
    ? `${bits.join(". ")}. Press 1 to connect.`
    : "What do you have? Should I connect you? Press 1 to connect.";
  return twiml(
    `<Gather numDigits="1" timeout="8" actionOnEmptyResult="true" action="${action}" method="POST"><Say voice="Polly.Joanna">${xmlEsc(say)}</Say></Gather><Hangup/>`,
  );
}

async function twilioScreenResult(req, env) {
  const params = await readParams(req);
  if (!authorized(req, params)) return json({ ok: false, error: "unauthorized" }, 401);
  const sid = String(params.CallSid || "").trim();
  const digitsIn = String(params.Digits || "").trim();
  const conf = String(params.conf || "").replace(/[^A-Za-z0-9]/g, "").slice(0, 40);
  if (sid && env && env.HELEN_XFER) {
    try {
      await env.HELEN_XFER.put("screen:" + sid, digitsIn === "1" ? "human" : "miss", { expirationTtl: 180 });
    } catch {
      /* ignore */
    }
  }
  if (digitsIn === "1") {
    if (conf) {
      return twiml(
        `<Dial><Conference beep="false" startConferenceOnEnter="true" endConferenceOnExit="true">${xmlEsc(conf)}</Conference></Dial>`,
      );
    }
    return twiml("");
  }
  return twiml("<Hangup/>");
}

async function clearStalePhoneLegs(env, keepSid) {
  const data = await twilioGet(env, "Calls.json?Status=in-progress&PageSize=20");
  const otherInbound = (data.calls || []).some(
    (c) => c.to === TWILIO_DID && c.sid !== keepSid && String(c.status) === "in-progress",
  );
  if (otherInbound) return;
  for (const c of data.calls || []) {
    const sid = c.sid || "";
    if (!sid || sid === keepSid) continue;
    const to = c.to || "";
    const frm = c.from || "";
    if (digits(to) === digits(LEVI_DID) || digits(frm) === digits(LEVI_DID)) continue;
    if (c.to === TWILIO_DID) continue;
    if (digits(to) === digits(HELEN_DID) || digits(frm) === digits(TWILIO_DID)) {
      await hangupCall(env, sid);
    }
  }
}

async function twilioVoice(req, origin, env, ctx) {
  const params = await readParams(req);
  if (!authorized(req, params)) return json({ ok: false, error: "unauthorized" }, 401);
  const from = params.From || params.from || "";
  const callSid = String(params.CallSid || Date.now());
  let expect = null;
  if (env && env.HELEN_XFER) {
    try {
      const raw = await env.HELEN_XFER.get("expect_helen");
      expect = raw ? JSON.parse(raw) : null;
    } catch {
      expect = null;
    }
  }
  const live = await getLive(env, "");
  const helenJoin =
    expect &&
    expect.conf &&
    digits(from) !== String(expect.customer || "") &&
    !sameLineAsLevi(from);
  if (helenJoin) {
    const conf = expect.conf;
    if (await conferenceHasTwo(env, conf)) {
      return twiml("<Hangup/>");
    }
    await putLive(env, { ...(live || {}), conf, helenSid: callSid, origin, parentSid: (live && live.parentSid) || expect.parentSid });
    try {
      await env.HELEN_XFER.delete("expect_helen");
    } catch {
      /* ignore */
    }
    return twiml(
      `<Dial><Conference startConferenceOnEnter="true" endConferenceOnExit="false" beep="false">${xmlEsc(conf)}</Conference></Dial>`,
    );
  }
  const conf = "helen" + callSid.replace(/[^A-Za-z0-9]/g, "").slice(-24);
  if (/^CA[0-9a-f]{32}$/i.test(callSid)) {
    try {
      await clearStalePhoneLegs(env, callSid);
    } catch {
      /* still answer this inbound */
    }
  }
  await putLive(env, { from, conf, parentSid: callSid, helenSid: "", origin });
  const startHelen = async () => {
    await pickupHelenSoon(env, { from, conf, parentSid: callSid, origin });
  };
  const liveTwilio = /^CA[0-9a-f]{32}$/i.test(callSid);
  if (liveTwilio) {
    if (ctx && typeof ctx.waitUntil === "function") ctx.waitUntil(startHelen());
    else await startHelen();
  }
  const next = `${origin}/twilio/voice-next?k=${encodeURIComponent(KEY)}`;
  const waitShort = `${origin}/twilio/wait?k=${encodeURIComponent(KEY)}`;
  return twiml(
    `<Dial action="${xmlEsc(next)}" method="POST"><Conference startConferenceOnEnter="true" endConferenceOnExit="true" beep="false" waitUrl="${xmlEsc(waitShort)}" waitMethod="GET">${xmlEsc(conf)}</Conference></Dial>`,
  );
}

async function twilioVoiceNext(req, env) {
  const params = await readParams(req);
  if (!authorized(req, params)) return json({ ok: false, error: "unauthorized" }, 401);
  const from = params.From || params.from || "";
  const origin = new URL(req.url).origin;
  const wantHuman = await takeConnect(env, from);
  if (wantHuman) return dialLeviScreened(from, origin);
  return twiml("<Hangup/>");
}

async function twilioDialLevi(req, env) {
  const params = await readParams(req);
  if (!authorized(req, params)) return json({ ok: false, error: "unauthorized" }, 401);
  const from = params.From || params.from || "";
  return dialLeviScreened(from, new URL(req.url).origin);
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

async function twilioLeviAfter(req, env) {
  const params = await readParams(req);
  if (!authorized(req, params)) return json({ ok: false, error: "unauthorized" }, 401);
  const status = String(params.DialCallStatus || "").toLowerCase();
  const from = params.From || params.from || "";
  const durationSec = Number(params.DialCallDuration || params.DialCallLength || params.CallDuration || 0);
  const origin = new URL(req.url).origin;
  const childSid = String(params.DialCallSid || "").trim();
  let answeredBy = params.AnsweredBy || params.answered_by || "";
  if (!answeredBy && childSid && env && env.HELEN_XFER) {
    try {
      answeredBy = (await env.HELEN_XFER.get("amd:" + childSid)) || "";
    } catch {
      answeredBy = "";
    }
  }
  const live = (await getLive(env, from)) || (params.conf ? { conf: params.conf, from } : null);
  let screen = "";
  if (childSid && env && env.HELEN_XFER) {
    try {
      screen = (await env.HELEN_XFER.get("screen:" + childSid)) || "";
    } catch {
      screen = "";
    }
  }
  const connected = screen === "human";
  if (!connected) {
    const back = await helenBackOnMiss(env, { ...params, From: from, conf: (live && live.conf) || params.conf }, origin);
    if (back && back.ok) return twiml("");
    await markTakeMessage(env, from);
    return returnToHelen(from, origin, env);
  }
  if (live && live.helenSid) await hangupCall(env, live.helenSid);
  return twiml("<Hangup/>");
}

async function twilioAmd(req, env) {
  const params = await readParams(req);
  if (!authorized(req, params)) return json({ ok: false, error: "unauthorized" }, 401);
  const sid = String(params.CallSid || "").trim();
  const by = String(params.AnsweredBy || params.answered_by || "").toLowerCase();
  if (sid && env && env.HELEN_XFER) {
    try {
      await env.HELEN_XFER.put("amd:" + sid, by || "unknown", { expirationTtl: 120 });
    } catch {
      /* ignore */
    }
  }
  if (sid && (by.startsWith("machine") || by === "fax")) {
    await hangupCall(env, sid);
    await helenBackOnMiss(env, params, "https://le-helen-hook.office-108.workers.dev");
  } else if (sid && by === "human") {
    await dropHelenForLeg(env, sid);
    await dropHelenLive(env, params.From || params.from || "");
  }
  return json({ ok: true, answered_by: by });
}

async function dropHelenForLeg(env, leviSid) {
  if (!leviSid || !env || !env.HELEN_XFER) return;
  try {
    const raw = await env.HELEN_XFER.get("leg:" + leviSid);
    const leg = raw ? JSON.parse(raw) : {};
    if (leg && leg.helenSid) await hangupCall(env, leg.helenSid);
  } catch {
    /* ignore */
  }
}

async function twilioLeviLeg(req, env) {
  const params = await readParams(req);
  if (!authorized(req, params)) return json({ ok: false, error: "unauthorized" }, 401);
  const sid = String(params.CallSid || "").trim();
  const status = String(params.CallStatus || "").toLowerCase();
  if (!sid) return json({ ok: true });
  let amd = "";
  try {
    amd = (env && env.HELEN_XFER && (await env.HELEN_XFER.get("amd:" + sid))) || "";
  } catch {
    amd = "";
  }
  const by = String(amd).toLowerCase();
  if (by.startsWith("machine") || by === "fax") {
    await hangupCall(env, sid);
    const live = await liveFromMiss(env, params);
    await markTakeMessage(env, live && live.from);
    await ensureHelenInConf(env, live, (live && (live.xfer || live.conf)) || "");
    return json({ ok: true, dropped: "machine" });
  }
  if ((status === "in-progress" || status === "answered") && by === "human") {
    await dropHelenForLeg(env, sid);
    await dropHelenLive(env, params.From || params.from || "");
  }
  if (["completed", "busy", "no-answer", "failed", "canceled"].includes(status)) {
    let screen = "";
    try {
      screen = (env && env.HELEN_XFER && (await env.HELEN_XFER.get("screen:" + sid))) || "";
    } catch {
      screen = "";
    }
    if (screen !== "human") {
      const live = await liveFromMiss(env, params);
      let already = false;
      if (env && env.HELEN_XFER && live && live.parentSid) {
        try {
          already = !!(await env.HELEN_XFER.get("pulled:" + live.parentSid));
          if (!already) await env.HELEN_XFER.put("pulled:" + live.parentSid, "1", { expirationTtl: 120 });
        } catch {
          already = false;
        }
      }
      if (!already) {
        await markTakeMessage(env, live && live.from);
        await ensureHelenInConf(env, live, (live && (live.xfer || live.conf)) || "");
      }
    }
  }
  return json({ ok: true, status, amd: by });
}

async function twilioConnect(req, env, workerCtx) {
  const params = await readParams(req);
  if (!authorized(req, params)) return json({ ok: false, error: "unauthorized" }, 401);
  const phone =
    params.phone ||
    params.from ||
    params.From ||
    params.phone_number ||
    (params.input && params.input.phone) ||
    "";
  const live = await getLive(env, phone);
  const realFrom = (live && live.from) || phone;
  if (sameLineAsLevi(realFrom)) {
    return json({
      ok: false,
      answered: false,
      ringing: false,
      error: "same_line",
      message: "Caller is on Levi's phone. Stay on the line. Do not Finish.",
    });
  }
  const xferCtx = {
    name: params.name || "",
    address: params.address || "",
    issue: params.issue || params.notes || "",
    phone: realFrom,
  };
  if (env && env.HELEN_XFER && digits(realFrom)) {
    await env.HELEN_XFER.put("ctx:" + digits(realFrom), JSON.stringify(xferCtx), { expirationTtl: 900 });
  }
  await markConnect(env, realFrom);
  // Mute Helen now so she cannot talk over Levi while hold-then-ring runs.
  try {
    await setHelenMuted(env, live, true);
  } catch {
    /* hangup path still follows */
  }
  const parent = await findLiveParent(env, realFrom);
  if (!parent || String(parent.status) !== "in-progress") {
    return json({
      ok: false,
      answered: false,
      ringing: false,
      queued: false,
      error: "no_live_parent",
      message: "No live call to transfer. Stay on the line and keep helping. You may try ConnectToLevi again. Do not Finish.",
    });
  }
  const stayMsg =
    "Say once: I'll transfer you now. Finish that sentence. Then stay silent. Do not greet again. If the caller comes back, say you tried and take a message. Do not Finish.";
  const job = runTransferHoldThenRing(env, { live, parent, realFrom });
  if (workerCtx && typeof workerCtx.waitUntil === "function") workerCtx.waitUntil(job);
  else job.catch(() => {});
  return json({
    ok: true,
    ringing: true,
    queued: true,
    status: "ringing",
    via: "hold-then-ring",
    message: stayMsg,
  });
}

async function runTransferHoldThenRing(env, { live, parent, realFrom }) {
  const origin = (live && live.origin) || "https://le-helen-hook.office-108.workers.dev";
  const conf = (live && live.conf) || "";
  const packed = { ...(live || {}), from: realFrom, parentSid: parent && parent.sid, origin, conf };
  delete packed.xfer;
  await putLive(env, packed);
  try {
    await setHelenMuted(env, live, true);
  } catch {
    /* continue to hangup */
  }
  await new Promise((r) => setTimeout(r, 2500));
  if (live && live.helenSid) {
    try {
      await hangupCall(env, live.helenSid);
    } catch {
      /* hold music still plays in conference */
    }
  }
  await new Promise((r) => setTimeout(r, 1200));
  if (parent && parent.sid && conf) {
    try {
      await kickConferenceParticipant(env, conf, parent.sid);
    } catch {
      /* customer stays on hold music */
    }
  }
}

function blandHeaders(key) {
  return {
    authorization: `Bearer ${key}`,
    "User-Agent":
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36",
  };
}

function blandTranscript(c) {
  let transcript = (c && (c.concatenated_transcript || c.transcript)) || "";
  if (!transcript && Array.isArray(c && c.transcripts)) {
    transcript = c.transcripts
      .map((t) => (typeof t === "string" ? t : t?.text || t?.content || ""))
      .filter(Boolean)
      .join("\n");
  }
  return String(transcript || "").slice(0, 8000);
}

function officeCors() {
  return {
    "access-control-allow-origin": "*",
    "access-control-allow-headers": "content-type, x-le-key",
  };
}

function officeRecordingHref(origin, callId) {
  if (!callId) return "";
  return `${origin}/office/recording?k=${encodeURIComponent(KEY)}&id=${encodeURIComponent(callId)}`;
}

async function blandCallHistory(req, env) {
  const url = new URL(req.url);
  const k = req.headers.get("x-le-key") || url.searchParams.get("k") || "";
  if (k !== KEY) return json({ ok: false, error: "unauthorized" }, 401);
  const key = env && env.BLAND_API_KEY;
  if (!key) return json({ ok: false, error: "no_bland_key", calls: [] }, 500);
  const r = await fetch("https://api.bland.ai/v1/calls?limit=40", {
    headers: blandHeaders(key),
  });
  const data = await r.json().catch(() => ({}));
  const raw = data.calls || data.data || (Array.isArray(data) ? data : []);
  const line = String(url.searchParams.get("line") || "").replace(/\D/g, "").slice(-10);
  const origin = url.origin;
  const calls = (Array.isArray(raw) ? raw : []).map((c) => {
    const id = c.call_id || c.c_id || c.id;
    const hasRec = !!(c.recording_url || c.recordingUrl);
    return {
      id,
      createdAt: c.created_at || c.start_time || c.started_at || "",
      from: c.from || c.from_number || "",
      to: c.to || c.to_number || c.inbound_number || "",
      inbound: !!(c.inbound || c.queue_status === "inbound"),
      status: c.status || c.queue_status || "",
      duration: c.call_length || c.duration || 0,
      recordingUrl: hasRec ? officeRecordingHref(origin, id) : "",
      transcript: blandTranscript(c),
      summary: String(c.summary || "").slice(0, 800),
    };
  });
  const filtered = line
    ? calls.filter((c) => digits(c.to) === line || digits(c.from) === line)
    : calls;
  return new Response(JSON.stringify({ ok: true, calls: filtered }), {
    status: 200,
    headers: {
      "content-type": "application/json",
      "cache-control": "no-store",
      ...officeCors(),
    },
  });
}

async function blandCallDetail(req, env) {
  const url = new URL(req.url);
  const k = req.headers.get("x-le-key") || url.searchParams.get("k") || "";
  if (k !== KEY) return json({ ok: false, error: "unauthorized" }, 401);
  const id = String(url.searchParams.get("id") || "").trim();
  if (!id) return json({ ok: false, error: "no_id" }, 400);
  const key = env && env.BLAND_API_KEY;
  if (!key) return json({ ok: false, error: "no_bland_key" }, 500);
  const r = await fetch(`https://api.bland.ai/v1/calls/${encodeURIComponent(id)}`, {
    headers: blandHeaders(key),
  });
  const c = await r.json().catch(() => ({}));
  if (!r.ok) {
    return json({ ok: false, error: "bland_call", status: r.status }, r.status >= 400 ? r.status : 502);
  }
  const call = c.call || c.data || c;
  return json({
    ok: true,
    id: call.call_id || call.c_id || call.id || id,
    transcript: blandTranscript(call),
    summary: String(call.summary || "").slice(0, 800),
    recordingUrl: officeRecordingHref(url.origin, call.call_id || call.c_id || call.id || id),
    status: call.status || call.queue_status || "",
  });
}

async function blandRecording(req, env) {
  const url = new URL(req.url);
  const k = req.headers.get("x-le-key") || url.searchParams.get("k") || "";
  if (k !== KEY) return json({ ok: false, error: "unauthorized" }, 401);
  const id = String(url.searchParams.get("id") || "").trim();
  if (!id) return json({ ok: false, error: "no_id" }, 400);
  const key = env && env.BLAND_API_KEY;
  if (!key) return json({ ok: false, error: "no_bland_key" }, 500);
  const r = await fetch(`https://api.bland.ai/v1/recordings/${encodeURIComponent(id)}`, {
    headers: blandHeaders(key),
  });
  if (!r.ok) {
    return json({ ok: false, error: "bland_recording", status: r.status }, r.status >= 400 ? r.status : 502);
  }
  return new Response(r.body, {
    status: 200,
    headers: {
      "content-type": r.headers.get("content-type") || "audio/mpeg",
      "cache-control": "private, max-age=3600",
      ...officeCors(),
    },
  });
}

async function blandWebhook(req, body, env) {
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
  let op = shouldBookFromWebhook(lead) ? "book" : "save";
  if (op === "book" && env && env.HELEN_XFER) {
    const today = nyParts().ymd;
    const date = parseDateWord(lead.date || "", today) || "";
    const clock = parseClock(lead.time || "");
    const slot = date && clock
      ? `${date}T${String(clock.hour).padStart(2, "0")}:${String(clock.minute).padStart(2, "0")}`
      : "";
    const ph = digits(lead.phone);
    const lockKey = slot ? `book:${ph || "nophone"}:${slot}` : "";
    if (lockKey) {
      try {
        const held = await env.HELEN_XFER.get(lockKey);
        if (held) op = "save";
      } catch {
        /* book path still dedupes */
      }
    }
  }
  const result = await helen(op, payload);
  return json({
    ok: !!(result.body && result.body.ok),
    op,
    callId: lead.callId,
    helen: result.body,
  }, result.status >= 400 ? result.status : 200);
}

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    const path = url.pathname.replace(/\/+$/, "") || "/";
    const origin = url.origin;

    if (req.method === "OPTIONS") return json({ ok: true, service: "helen-hook" });
    if (path === "/office/calls") return blandCallHistory(req, env);
    if (path === "/office/call") return blandCallDetail(req, env);
    if (path === "/office/recording") return blandRecording(req, env);
    if (path === "/twilio/voice") return twilioVoice(req, origin, env, ctx);
    if (path === "/twilio/voice-next") return twilioVoiceNext(req, env);
    if (path === "/twilio/dial-levi") return twilioDialLevi(req, env);
    if (path === "/twilio/after") return twilioAfter(req, env);
    if (path === "/twilio/levi-after") return twilioLeviAfter(req, env);
    if (path === "/twilio/amd") return twilioAmd(req, env);
    if (path === "/twilio/hold.mp3" || path === "/twilio/hold-short.mp3") {
      if (!env.HOLD) return json({ ok: false, error: "no_hold_bucket" }, 500);
      const key =
        path === "/twilio/hold-short.mp3"
          ? "helen-hold/pickup-5s.mp3"
          : "helen-hold/everything-can-change.mp3";
      const obj = await env.HOLD.get(key);
      if (!obj) return json({ ok: false, error: "missing_hold_track" }, 404);
      return new Response(obj.body, {
        headers: {
          "content-type": "audio/mpeg",
          "cache-control": "public, max-age=86400",
        },
      });
    }
    if (path === "/twilio/hold") {
      const short = url.searchParams.get("short") === "1";
      if (short) {
        return twiml(
          `<Play>${xmlEsc(origin)}/twilio/hold-short.mp3</Play><Pause length="120"/>`,
        );
      }
      return twiml(`<Play loop="0">${xmlEsc(origin)}/twilio/hold.mp3</Play>`);
    }
    if (path === "/twilio/wait.mp3") {
      if (!env.HOLD) return json({ ok: false, error: "no_hold_bucket" }, 500);
      const obj =
        (await env.HOLD.get("helen-hold/wait-5s.mp3")) ||
        (await env.HOLD.get("helen-hold/pickup-5s.mp3"));
      if (!obj) return json({ ok: false, error: "missing_wait_track" }, 404);
      return new Response(obj.body, {
        headers: {
          "content-type": "audio/mpeg",
          "cache-control": "public, max-age=86400",
        },
      });
    }
    if (path === "/twilio/wait") {
      return twiml(
        `<Play>${xmlEsc(origin)}/twilio/wait.mp3</Play><Pause length="600"/>`,
      );
    }
    if (path === "/twilio/parked") {
      return twiml(
        '<Say voice="Polly.Joanna">This line is reserved for L-E Electrical. Please call back later.</Say><Hangup/>',
      );
    }
    if (path === "/twilio/connect") return twilioConnect(req, env, ctx);
    if (path === "/twilio/levi-leg") return twilioLeviLeg(req, env);
    if (path === "/twilio/screen") return twilioScreen(req, env);
    if (path === "/twilio/screen-result") return twilioScreenResult(req, env);
    if (path === "/calls" && req.method === "GET") return blandCallHistory(req, env);
    if (req.method === "GET") {
      const op = (url.searchParams.get("op") || "").toLowerCase();
      if (TOOL_OPS.has(op)) {
        const k = req.headers.get("x-le-key") || url.searchParams.get("k") || "";
        if (k && k !== KEY) return json({ ok: false, error: "unauthorized" }, 401);
        const handled = await handleTool(Object.fromEntries(url.searchParams.entries()), env);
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
      const handled = await handleTool(body, env);
      if (handled) return handled;
    }
    return blandWebhook(req, body, env);
  },
};
