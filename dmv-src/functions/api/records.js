import { audit, bad, id, json, readJson, requireUser } from "../_lib/db.js";

function maskLicense(num) {
  const s = String(num || "").replace(/\s+/g, "");
  if (s.length < 4) return "••••";
  return `${"•".repeat(Math.max(0, s.length - 4))}${s.slice(-4)}`;
}

export async function onRequest(context) {
  const { request, env } = context;
  const user = await requireUser(env, request);
  if (!user) return bad("Sign in first", 401);
  const url = new URL(request.url);
  const action = url.searchParams.get("action") || "";

  if (request.method === "POST" && action === "create_person_from_license") {
    const body = await readJson(request);
    const f = body?.fields || {};
    const name = String(f.fullName || [f.firstName, f.lastName].filter(Boolean).join(" ") || "").trim();
    if (!name) return bad("Name required — confirm OCR fields first");

    const personId = id("per");
    const licenseId = id("lic");
    await env.DB.prepare(
      `INSERT INTO people (id, full_name, dob, notes) VALUES (?, ?, ?, ?)`
    )
      .bind(personId, name, f.dob || null, body?.notes || null)
      .run();

    await env.DB.prepare(
      `INSERT INTO licenses (
        id, person_id, state, number_masked, number_full, class, endorsements, restrictions,
        issue_date, expiry_date, sex, height, eyes, address_line, city, zip, raw_ocr_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(
        licenseId,
        personId,
        (f.state || "NY").toUpperCase(),
        maskLicense(f.licenseNumber),
        f.licenseNumber || null,
        f.class || null,
        f.endorsements || null,
        f.restrictions || null,
        f.issueDate || null,
        f.expiryDate || null,
        f.sex || null,
        f.height || null,
        f.eyes || null,
        f.addressLine || null,
        f.city || null,
        f.zip || null,
        JSON.stringify(f)
      )
      .run();

    if (body?.importJobId) {
      await env.DB.prepare(`UPDATE import_jobs SET status = 'applied', updated_at = datetime('now') WHERE id = ?`)
        .bind(body.importJobId)
        .run();
    }
    await audit(env, {
      actorUserId: user.id,
      action: "create_person_from_license",
      targetType: "person",
      targetId: personId,
      detail: { licenseId },
    });
    return json({ ok: true, personId, licenseId });
  }

  if (request.method === "POST" && action === "create_vehicle") {
    const body = await readJson(request);
    const f = body?.fields || body || {};
    const vehicleId = id("veh");
    await env.DB.prepare(
      `INSERT INTO vehicles (id, year, make, model, color, vin, body_class, notes)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(
        vehicleId,
        f.year || null,
        f.make || null,
        f.model || null,
        f.color || null,
        f.vin ? String(f.vin).toUpperCase() : null,
        f.bodyClass || null,
        f.notes || null
      )
      .run();

    if (f.plate) {
      await env.DB.prepare(
        `INSERT INTO plates (id, vehicle_id, state, plate, plate_type, active)
         VALUES (?, ?, ?, ?, ?, 1)`
      )
        .bind(id("plt"), vehicleId, (f.state || f.plateState || "NY").toUpperCase(), String(f.plate).toUpperCase(), f.plateType || null)
        .run();
    }

    if (f.expiryDate || f.registrantName || f.plate) {
      await env.DB.prepare(
        `INSERT INTO registrations (id, vehicle_id, state, plate, vin, registrant_name, issue_date, expiry_date, class, raw_ocr_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
        .bind(
          id("reg"),
          vehicleId,
          (f.state || f.plateState || "NY").toUpperCase(),
          f.plate ? String(f.plate).toUpperCase() : null,
          f.vin ? String(f.vin).toUpperCase() : null,
          f.registrantName || null,
          f.issueDate || null,
          f.expiryDate || null,
          f.class || null,
          JSON.stringify(f)
        )
        .run();
    }

    if (body?.holding || body?.personId) {
      await env.DB.prepare(
        `INSERT INTO vehicle_assignments (id, vehicle_id, person_id, location, role, from_date)
         VALUES (?, ?, ?, ?, 'holder', date('now'))`
      )
        .bind(id("asn"), vehicleId, body.personId || null, body.holding || null)
        .run();
    }

    if (body?.importJobId) {
      await env.DB.prepare(`UPDATE import_jobs SET status = 'applied', updated_at = datetime('now') WHERE id = ?`)
        .bind(body.importJobId)
        .run();
    }

    await audit(env, { actorUserId: user.id, action: "create_vehicle", targetType: "vehicle", targetId: vehicleId, detail: f });
    return json({ ok: true, vehicleId });
  }

  return bad("Unknown records action", 404);
}
