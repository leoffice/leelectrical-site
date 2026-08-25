import { audit, bad, id, json, readJson, requireUser } from "../_lib/db.js";
import { decodeVin, nycOpenTicketsByPlate, parseLicenseText, parseRegistrationText } from "../_lib/publicData.js";

export async function onRequest(context) {
  const { request, env } = context;
  const user = await requireUser(env, request);
  if (!user) return bad("Sign in first", 401);
  const url = new URL(request.url);
  const action = url.searchParams.get("action") || "";

  if (request.method === "GET" && action === "vin") {
    const vin = url.searchParams.get("vin");
    const result = await decodeVin(vin);
    if (!result.ok) return bad(result.error);
    await audit(env, { actorUserId: user.id, action: "vin_decode", targetType: "vin", targetId: result.vin, detail: result });
    return json({ ok: true, ...result });
  }

  if (request.method === "GET" && action === "nyc_tickets") {
    const plate = url.searchParams.get("plate");
    const state = url.searchParams.get("state") || "NY";
    const result = await nycOpenTicketsByPlate(plate, state);
    if (!result.ok) return bad(result.error);
    await audit(env, {
      actorUserId: user.id,
      action: "nyc_ticket_lookup",
      targetType: "plate",
      targetId: `${result.state}:${result.plate}`,
      detail: { count: result.count, openCount: result.openCount, openBalance: result.openBalance },
    });
    return json(result);
  }

  if (request.method === "POST" && action === "parse_license") {
    const body = await readJson(request);
    const text = body?.text || "";
    const fields = parseLicenseText(text);
    const jobId = id("imp");
    await env.DB.prepare(
      `INSERT INTO import_jobs (id, kind, status, input_json, result_json, created_by)
       VALUES (?, 'license', 'needs_review', ?, ?, ?)`
    )
      .bind(jobId, JSON.stringify({ text }), JSON.stringify(fields), user.id)
      .run();
    return json({ ok: true, importJobId: jobId, fields, status: "needs_review" });
  }

  if (request.method === "POST" && action === "parse_registration") {
    const body = await readJson(request);
    const text = body?.text || "";
    const fields = parseRegistrationText(text);
    if (fields.vin) {
      const decoded = await decodeVin(fields.vin);
      if (decoded.ok) {
        fields.year = fields.year || decoded.year;
        fields.make = fields.make || decoded.make;
        fields.model = fields.model || decoded.model;
        fields.vinDecode = decoded;
      }
    }
    const jobId = id("imp");
    await env.DB.prepare(
      `INSERT INTO import_jobs (id, kind, status, input_json, result_json, created_by)
       VALUES (?, 'registration', 'needs_review', ?, ?, ?)`
    )
      .bind(jobId, JSON.stringify({ text }), JSON.stringify(fields), user.id)
      .run();
    return json({ ok: true, importJobId: jobId, fields, status: "needs_review" });
  }

  if (request.method === "POST" && action === "import_nyc_tickets") {
    const body = await readJson(request);
    const plate = body?.plate;
    const state = body?.state || "NY";
    const vehicleId = body?.vehicleId || null;
    const result = await nycOpenTicketsByPlate(plate, state);
    if (!result.ok) return bad(result.error);

    let imported = 0;
    for (const t of result.tickets) {
      const existing = await env.DB.prepare(
        `SELECT id FROM violations WHERE source = 'nyc_open_data' AND source_ref = ?`
      )
        .bind(String(t.summonsNumber))
        .first();
      if (existing) continue;
      await env.DB.prepare(
        `INSERT INTO violations (
          id, source, source_ref, vehicle_id, plate, plate_state, kind, jurisdiction,
          issued_at, description, fine_amount, penalty_amount, interest_amount, amount_due, status, raw_json
        ) VALUES (?, 'nyc_open_data', ?, ?, ?, ?, ?, 'NYC', ?, ?, ?, ?, ?, ?, ?, ?)`
      )
        .bind(
          id("vio"),
          String(t.summonsNumber),
          vehicleId,
          t.plate,
          t.state,
          /camera|speed|red light/i.test(t.violation || "") ? "camera" : "parking",
          t.issueDate || null,
          t.violation || null,
          t.fineAmount,
          t.penaltyAmount,
          t.interestAmount,
          t.amountDue,
          (t.amountDue || 0) > 0 ? "open" : "paid",
          JSON.stringify(t.raw)
        )
        .run();
      imported += 1;
    }
    await audit(env, {
      actorUserId: user.id,
      action: "import_nyc_tickets",
      targetType: "plate",
      targetId: `${state}:${String(plate).toUpperCase()}`,
      detail: { imported, openCount: result.openCount, openBalance: result.openBalance },
    });
    return json({ ok: true, imported, ...result });
  }

  return bad("Unknown lookup action", 404);
}
