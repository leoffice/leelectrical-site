/**
 * Bland post-call webhook → live Helen intake (LE Pro job + calendar book).
 * Tools on the inbound number still hit the Pages function directly.
 */
const HELEN = "https://leelectrical.us/.netlify/functions/helen";
const KEY = "le-helen-7391";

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

export default {
  async fetch(req) {
    if (req.method === "OPTIONS" || req.method === "GET") {
      return json({ ok: true, service: "helen-hook" });
    }
    if (req.method !== "POST") return json({ ok: false, error: "method" }, 405);
    let body = {};
    try {
      body = await req.json();
    } catch {
      body = {};
    }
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
  },
};
